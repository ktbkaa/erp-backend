-- Yükseltme onarımı: #167 (firma izolasyonu) ve #169 (RBAC) öncesi kurulumlarda
-- mevcut kullanıcıların gördüğü firmaların / yönetim ekranlarının kaybolmaması.
-- Veri silmez; mevcut user_company_permissions satırlarına dokunmaz.
--
-- Kesim anı: 120_firma_yetki_gecis.sql’in uygulandığı an (aynı koşuda uygulanıyorsa şimdi).
-- Yalnız bu andan ÖNCE oluşturulmuş kullanıcılar onarılır; yükseltmeden sonra açılan
-- (bilinçli olarak firma yetkisiz bırakılan) kullanıcılar kısıtlı kalır.
--
-- 1) Hiç firma yetkisi olmayan, yönetici olmayan eski kullanıcılar: eski SPA profil seçicisi
--    bu kullanıcılara tüm profil firmalarını (profil yoksa tüm firmaları) gösteriyor ve
--    backend firma süzmüyordu; eski açılış heal’i de her açılışta aynı yetkiyi yazıyordu.
--    Kesim anından önce var olan profil firmaları (profil yoksa tüm firmalar) yetki olarak yazılır.
-- 2) Hiç aktif yönetici yoksa (110 owner’ı yükseltemediyse) yönetim ekranları (kullanıcı /
--    firma yetkisi / parametre) kimseye açılmaz. Eskiden modül '*' tam yetkili kullanıcı bunları
--    yönetebiliyordu: en eski aktif tam yetkili kullanıcı ADMIN grubuna (grubu boşsa) veya
--    Yonetici rolüne alınır. Tek kullanıcıdır; diğerleri değişmez.

CREATE TEMP TABLE _yukseltme_kesim ON COMMIT DROP AS
SELECT COALESCE(
  (SELECT applied_at FROM schema_migrations WHERE filename = '120_firma_yetki_gecis.sql'),
  CURRENT_TIMESTAMP::timestamp
) AS kesim;

WITH eski_firma AS (
  SELECT c.id, COALESCE(c.is_profile, FALSE) AS profil
  FROM companies c, _yukseltme_kesim k
  WHERE c.created_at IS NULL OR c.created_at <= k.kesim
),
hedef_firma AS (
  SELECT id FROM eski_firma
  WHERE profil OR NOT EXISTS (SELECT 1 FROM eski_firma WHERE profil)
),
eski_kullanici AS (
  SELECT u.id
  FROM users u, _yukseltme_kesim k
  WHERE COALESCE(u.is_active, TRUE) = TRUE
    AND u.created_at <= k.kesim
    AND UPPER(COALESCE(u.group_code, '')) <> 'ADMIN'
    AND LOWER(COALESCE(u.role, '')) NOT IN ('admin', 'yonetici', 'administrator')
    AND LOWER(COALESCE(u.user_code, '')) <> 'owner'
    AND NOT EXISTS (SELECT 1 FROM user_company_permissions p WHERE p.user_id = u.id)
)
INSERT INTO user_company_permissions (user_id, company_id)
SELECT e.id, f.id
FROM eski_kullanici e CROSS JOIN hedef_firma f
ON CONFLICT DO NOTHING;

DO $$
DECLARE
  aday RECORD;
BEGIN
  IF EXISTS (
    SELECT 1 FROM users
    WHERE is_active IS DISTINCT FROM FALSE
      AND (UPPER(COALESCE(group_code, '')) = 'ADMIN'
           OR LOWER(COALESCE(role, '')) IN ('yonetici', 'admin', 'administrator'))
  ) THEN
    RETURN;
  END IF;

  SELECT u.id, u.user_code, u.group_code INTO aday
  FROM users u
  LEFT JOIN user_groups g ON g.group_code = u.group_code AND g.is_active = TRUE
  WHERE u.is_active IS DISTINCT FROM FALSE
    AND (
      u.group_code IS NULL OR btrim(u.group_code) = ''
      OR g.group_code IS NULL
      OR g.module_permissions IS NULL
      OR g.module_permissions::text LIKE '%"*"%'
    )
  ORDER BY u.created_at, u.id
  LIMIT 1;

  IF aday.id IS NULL THEN
    RETURN;
  END IF;

  IF aday.group_code IS NULL OR btrim(aday.group_code) = '' THEN
    UPDATE users SET group_code = 'ADMIN' WHERE id = aday.id;
  ELSE
    UPDATE users SET role = 'Yonetici' WHERE id = aday.id;
  END IF;
  RAISE NOTICE 'Aktif yönetici yoktu; % yönetici yapıldı (yetki:admin-ata ile değiştirilebilir).', aday.user_code;
END $$;
