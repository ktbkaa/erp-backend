-- Lisans sözlüğü, kısıtlar, yenileme geçmişi ve oturum kolonları.
-- 097 numarası mevcut migration tarafından kullanıldığı ve user_sessions 192'de
-- oluştuğu için bu dosya 194 olarak uygulanır.

CREATE TABLE IF NOT EXISTS license_modules (
  module_code varchar(60) PRIMARY KEY,
  module_name varchar(120) NOT NULL,
  permission_module varchar(60),
  is_core boolean DEFAULT false,
  sort_order integer DEFAULT 0
);

INSERT INTO license_modules (module_code, module_name, permission_module, is_core, sort_order) VALUES
  ('ANA_VERI', 'Ana Veri', 'ana-veri', true, 10),
  ('CARI', 'Cari', 'cari', true, 20),
  ('STOK', 'Stok', 'stok', false, 30),
  ('DEPO', 'Depo', 'stok', false, 31),
  ('SATINALMA', 'Satınalma', 'satinalma', false, 40),
  ('SATIS', 'Satış', 'satis', false, 50),
  ('URETIM', 'Üretim', 'uretim', false, 60),
  ('MRP', 'MRP', 'uretim', false, 61),
  ('BAKIM', 'Bakım', 'uretim', false, 62),
  ('KALITE', 'Kalite', 'kalite', false, 70),
  ('KALIBRASYON', 'Kalibrasyon', 'kalite', false, 71),
  ('FINANS', 'Finans', 'finans', false, 80),
  ('MUHASEBE', 'Muhasebe', 'finans', false, 81),
  ('CRM', 'CRM', 'crm', false, 90),
  ('PROJE', 'Proje', 'proje', false, 100),
  ('ARGE', 'Ar-Ge', 'proje', false, 101),
  ('IK', 'İnsan Kaynakları', 'insan-kaynaklari', false, 110),
  ('HR', 'İnsan Kaynakları', 'insan-kaynaklari', false, 111),
  ('ONAY', 'Onay', 'onay', false, 120),
  ('SISTEM', 'Sistem', 'sistem', false, 130),
  ('LISANS', 'Lisans', 'sistem', false, 131),
  ('API', 'Harici API', 'api', false, 140)
ON CONFLICT (module_code) DO UPDATE SET
  module_name = EXCLUDED.module_name,
  permission_module = EXCLUDED.permission_module,
  is_core = EXCLUDED.is_core,
  sort_order = EXCLUDED.sort_order;

UPDATE license_module_seats SET module_code = 'IK', module_name = 'İnsan Kaynakları'
WHERE module_code = 'HR'
  AND NOT EXISTS (
    SELECT 1 FROM license_module_seats other
    WHERE other.company_license_id = license_module_seats.company_license_id
      AND other.module_code = 'IK'
  );
DELETE FROM license_module_seats WHERE module_code = 'HR';

ALTER TABLE system_licenses ALTER COLUMN license_key TYPE text;
ALTER TABLE users ADD COLUMN IF NOT EXISTS user_type varchar(20) NOT NULL DEFAULT 'kullanici';

UPDATE system_licenses SET edition = 'Enterprise'
WHERE edition IS NULL OR edition NOT IN ('Standard', 'Professional', 'Enterprise');
UPDATE system_licenses SET max_named_users = 0 WHERE max_named_users < 0;
UPDATE system_licenses SET max_concurrent_users = 0 WHERE max_concurrent_users < 0;
UPDATE system_licenses SET max_companies = 1 WHERE max_companies IS NULL OR max_companies < 1;
UPDATE system_licenses SET valid_until = valid_from
WHERE valid_until IS NOT NULL AND valid_from IS NOT NULL AND valid_until < valid_from;
UPDATE company_licenses SET seat_named = 0 WHERE seat_named < 0;
UPDATE company_licenses SET seat_used = 0 WHERE seat_used < 0;

ALTER TABLE system_licenses DROP CONSTRAINT IF EXISTS system_licenses_valid_chk;
ALTER TABLE system_licenses ADD CONSTRAINT system_licenses_valid_chk
  CHECK (valid_until IS NULL OR valid_until >= valid_from);
ALTER TABLE system_licenses DROP CONSTRAINT IF EXISTS system_licenses_named_chk;
ALTER TABLE system_licenses ADD CONSTRAINT system_licenses_named_chk CHECK (max_named_users >= 0);
ALTER TABLE system_licenses DROP CONSTRAINT IF EXISTS system_licenses_concurrent_chk;
ALTER TABLE system_licenses ADD CONSTRAINT system_licenses_concurrent_chk
  CHECK (max_concurrent_users IS NULL OR max_concurrent_users >= 0);
ALTER TABLE system_licenses DROP CONSTRAINT IF EXISTS system_licenses_companies_chk;
ALTER TABLE system_licenses ADD CONSTRAINT system_licenses_companies_chk CHECK (max_companies >= 1);
ALTER TABLE system_licenses DROP CONSTRAINT IF EXISTS system_licenses_edition_chk;
ALTER TABLE system_licenses ADD CONSTRAINT system_licenses_edition_chk
  CHECK (edition IN ('Standard', 'Professional', 'Enterprise'));

ALTER TABLE company_licenses DROP CONSTRAINT IF EXISTS company_licenses_valid_chk;
ALTER TABLE company_licenses DROP CONSTRAINT IF EXISTS company_licenses_seat_named_chk;
ALTER TABLE company_licenses ADD CONSTRAINT company_licenses_seat_named_chk CHECK (seat_named >= 0);
ALTER TABLE company_licenses DROP CONSTRAINT IF EXISTS company_licenses_seat_used_chk;
ALTER TABLE company_licenses ADD CONSTRAINT company_licenses_seat_used_chk CHECK (seat_used >= 0);

CREATE TABLE IF NOT EXISTS license_renewals (
  id serial PRIMARY KEY,
  system_license_id integer NOT NULL REFERENCES system_licenses(id) ON DELETE CASCADE,
  old_valid_from date,
  old_valid_until date,
  new_valid_from date,
  new_valid_until date,
  order_ref varchar(80),
  notes text,
  renewed_by integer REFERENCES users(id),
  renewed_at timestamp DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS license_renewals_license_idx ON license_renewals (system_license_id, renewed_at DESC);

ALTER TABLE user_sessions ADD COLUMN IF NOT EXISTS token_jti varchar(120);
ALTER TABLE user_sessions ADD COLUMN IF NOT EXISTS expires_at timestamp;
ALTER TABLE user_sessions ADD COLUMN IF NOT EXISTS revoked_at timestamp;
ALTER TABLE user_sessions ADD COLUMN IF NOT EXISTS last_seen_at timestamp DEFAULT CURRENT_TIMESTAMP;
CREATE UNIQUE INDEX IF NOT EXISTS user_sessions_token_jti_uq ON user_sessions (token_jti) WHERE token_jti IS NOT NULL;
CREATE INDEX IF NOT EXISTS user_sessions_company_idx ON user_sessions (company_id);
