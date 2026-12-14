-- Bordro parametre teyidi (14.12.2026): [IKINCIL]/[KANUN]/[IÇTIHAT] etiketli değerler resmî kaynaklarla karşılaştırıldı.
-- Satır bazında kaynak URL + doğrulama durumu tutulur; doğrulanamayan değer "Dogrulanmadi" kalır (tarih girilmez).
-- Kayıt: docs/ik-bordro/07_PARAMETRE_TEYIT_RAPORU.md

ALTER TABLE hr_payroll_param_values
  ADD COLUMN IF NOT EXISTS source_url TEXT,
  ADD COLUMN IF NOT EXISTS verification_status VARCHAR(20);

UPDATE hr_payroll_param_values
SET verification_status = CASE WHEN verified_at IS NOT NULL THEN 'Dogrulandi' ELSE 'Dogrulanmadi' END
WHERE verification_status IS NULL;

ALTER TABLE hr_payroll_param_values ALTER COLUMN verification_status SET DEFAULT 'Dogrulanmadi';
ALTER TABLE hr_payroll_param_values ALTER COLUMN verification_status SET NOT NULL;
ALTER TABLE hr_payroll_param_values DROP CONSTRAINT IF EXISTS hr_payroll_param_values_verification_status_check;
ALTER TABLE hr_payroll_param_values
  ADD CONSTRAINT hr_payroll_param_values_verification_status_check
  CHECK (verification_status IN ('Dogrulandi', 'Dogrulanmadi'));

-- 2 puanlık Hazine desteği (imalat dışı): SGK "Güncel Sigorta Primi Teşvik, Destek ve İndirimleri" sayfası.
INSERT INTO hr_payroll_param_values
  (param_set_id, param_key, param_value, description, source_ref, source_url, verified_at, verification_status)
SELECT s.id, 'SGK_INCENTIVE_POINTS_IND2', 2,
  'Hazine desteği — 2 puanlık SGK işveren indirimi (imalat dışı işyerleri; personel teşvik kodu IND2, boş kod da IND2 sayılır)',
  '[RESMI] 5510 md.81/1-ı (7566 s. K. md.23 ile "dört"→"iki"; 01.01.2026): MYÖ işveren hissesinin 2 puanı Hazinece karşılanır. Şartlar: bildirge/belge ve prim yasal sürede, SGK borcu yok (tecil/yapılandırma düzenli ise geçerli), kayıt dışı/sahte sigortalı yok, kamu ihale işi ve SGDP/yurt dışı sigortalı hariç.',
  'https://sgk.gov.tr/Content/Post/c52f99f0-da6c-4029-9b9a-a0d6f96a6a42/Guncel-Sigorta-Primi-Tesvik-Destek-ve-Indirimleri-2026-08-04-10-29-55 https://www.mevzuat.gov.tr/MevzuatMetin/1.5.5510.pdf',
  DATE '2026-12-14', 'Dogrulandi'
FROM hr_payroll_param_sets s
WHERE s.country_code='TR' AND s.set_code='TR-2026'
  AND NOT EXISTS (SELECT 1 FROM hr_payroll_param_values x WHERE x.param_set_id=s.id AND x.param_key='SGK_INCENTIVE_POINTS_IND2' AND x.valid_from IS NULL);

UPDATE hr_payroll_param_values v
SET description = COALESCE(t.descr, v.description),
    source_ref = t.src,
    source_url = t.url,
    verified_at = t.ver::date,
    verification_status = t.st,
    updated_at = CURRENT_TIMESTAMP
FROM hr_payroll_param_sets s,
(VALUES
  ('SGK_INCENTIVE_POINTS_IND5', NULL::date, 'Hazine desteği — 5 puanlık SGK işveren indirimi YALNIZ imalat sektörü işyerleri için (personel teşvik kodu IND5); 31.12.2026 sonuna kadar',
   '[RESMI] 5510 geç.108 (7538 s. K.): 81/1-ı bendindeki "iki" puan, imalat sektöründe 5 puan uygulanır; SGK sayfası: "imalat sektöründe faaliyet gösteren işyerleri için 2026 yılı sonuna kadar 5 puan". İmalat dışı işyerinde 2 puan (IND2). 5 puanın 2027 için uzatılması Cumhurbaşkanı kararına bağlıdır; uzatma kararı doğrulanmadan 2027 için değer girilmez. İşletmenin imalat (NACE C) olması ve prim borcu/bildirge şartları sistem tarafından denetlenmez.',
   'https://sgk.gov.tr/Content/Post/c52f99f0-da6c-4029-9b9a-a0d6f96a6a42/Guncel-Sigorta-Primi-Tesvik-Destek-ve-Indirimleri-2026-08-04-10-29-55 https://www.mevzuat.gov.tr/MevzuatMetin/1.5.5510.pdf',
   '2026-12-14', 'Dogrulandi'),
  ('SGDP_EMPLOYEE_RATE', NULL, NULL,
   '[RESMI] 5510 geç.14/a: SGDP oranı = md.81/1-c oranına %30 eklenmesiyle bulunur; %30''un 1/4''ü sigortalı hissesi = %7,5. SGK İşveren Prim Oranları tablosu: SGDP çalışan payı %7,5.',
   'https://www.mevzuat.gov.tr/MevzuatMetin/1.5.5510.pdf https://sgk.gov.tr/Content/Post/c7812ea8-5087-413f-aeb5-d3c1d153e11a/Isveren-Prim-Oranlari-2026-01-13-04-52-38',
   '2026-12-14', 'Dogrulandi'),
  ('SGDP_EMPLOYER_RATE', NULL, 'Emekli çalışan (SGDP) işveren payı (%22,5 + KVSK %2,25 = %24,75; Hazine indirimi ve işsizlik primi yok)',
   '[RESMI] 5510 geç.14/a: %30''un 3/4''ü işveren hissesi = %22,5; md.81/1-c kısa vadeli sigorta kolları %2,25 (toplam %24,75). SGK tablosu: "22,5 + 2,25 (KVSK)". md.81/1-ı Hazine indirimi SGDP''ye uygulanmaz (md.81/1-ı son cümleler; SGK teşvik sayfası notu).',
   'https://www.mevzuat.gov.tr/MevzuatMetin/1.5.5510.pdf https://sgk.gov.tr/Content/Post/c7812ea8-5087-413f-aeb5-d3c1d153e11a/Isveren-Prim-Oranlari-2026-01-13-04-52-38',
   '2026-12-14', 'Dogrulandi'),
  ('SEVERANCE_CEILING', DATE '2026-01-01', NULL,
   '[RESMI] Hazine ve Maliye Bakanlığı Mali ve Sosyal Haklar Genelgesi (06/01/2026, Sıra No:1) md.3: 01/01/2026''dan itibaren kıdem tazminatı yıllık tavanı 64.948,77 TL (PDF görüntü tabanlı; metin OCR ile okundu).',
   'https://ms.hmb.gov.tr/uploads/2026/01/2026-Yili-Ocak-Ayina-Ait-Mali-ve-Sosyal-Haklara-Iliskin-Genelge-f65182d63c880a4c.pdf',
   '2026-12-14', 'Dogrulandi'),
  ('SEVERANCE_CEILING', DATE '2026-07-01', NULL,
   '[RESMI] Hazine ve Maliye Bakanlığı Mali ve Sosyal Haklar Genelgesi (02/07/2026, Sıra No:5) md.2: 01/07/2026''dan itibaren kıdem tazminatı yıllık tavanı 73.729,87 TL (PDF görüntü tabanlı; metin OCR ile okundu).',
   'https://ms.hmb.gov.tr/uploads/2026/07/2026-Yili-Temmuz-Ayina-Ait-Mali-ve-Sosyal-Haklara-Iliskin-Genelge-9b5304ed658d77cb.pdf',
   '2026-12-14', 'Dogrulandi'),
  ('SEVERANCE_DAYS_PER_YEAR', NULL, NULL,
   '[RESMI] 1475 s. K. md.14 (yürürlükte): her tam hizmet yılı için 30 günlük ücret tutarında kıdem tazminatı; ÇSGB SSS ile de teyit.',
   'https://www.mevzuat.gov.tr/MevzuatMetin/1.5.1475.htm https://csgb.gov.tr/sikca-sorulan-sorular/calisma-genel-mudurlugu/%C4%B1s-kanunu',
   '2026-12-14', 'Dogrulandi'),
  ('OVERTIME_MULTIPLIER', NULL, NULL,
   '[RESMI] 4857 s. İş K. md.41/1: haftalık 45 saati aşan her saat için saat ücreti %50 yükseltilerek ödenir (çarpan 1,5); Fazla Çalışma ve Fazla Sürelerle Çalışma Yönetmeliği md.4/1.',
   'https://www.mevzuat.gov.tr/MevzuatMetin/1.5.4857.pdf https://www.mevzuat.gov.tr/MevzuatMetin/yonetmelik/7.5.6249.htm',
   '2026-12-14', 'Dogrulandi'),
  ('OVERTIME_SHORT_MULTIPLIER', NULL, NULL,
   '[RESMI] 4857 s. İş K. md.41/3: fazla sürelerle çalışmada saat ücreti %25 yükseltilerek ödenir (çarpan 1,25); Yönetmelik md.4/2.',
   'https://www.mevzuat.gov.tr/MevzuatMetin/1.5.4857.pdf https://www.mevzuat.gov.tr/MevzuatMetin/yonetmelik/7.5.6249.htm',
   '2026-12-14', 'Dogrulandi'),
  ('HOLIDAY_EXTRA_DAYS', NULL, NULL,
   '[RESMI] 4857 s. İş K. md.47: ulusal bayram/genel tatilde çalışılırsa çalışılan her gün için ayrıca bir günlük ücret ödenir (çarpan: ilave 1 yevmiye).',
   'https://www.mevzuat.gov.tr/MevzuatMetin/1.5.4857.pdf',
   '2026-12-14', 'Dogrulandi'),
  ('WEEKLY_REST_EXTRA_DAYS', NULL, 'Hafta tatili çalışmasında aylık ücretliye ilave yevmiye (aylık ücret içindeki 1 yevmiye hariç)',
   '[IÇTIHAT] 4857 md.46 çalışma ücretinin oranını düzenlemez; Yargıtay 9. HD içtihadı (2016/7708 E., 2019/18054 K.): hafta tatilinde çalışma %50 zamlı ücrete tabidir; aylık ücretliye çalışmadan ödenen 1 yevmiye aylık ücrette olduğundan ilave ödeme 1,5 yevmiyedir (2,5 hesap hatalı). Günlük ücretli için oran farklıdır; bu parametre aylık ücretliye uygulanır.',
   'https://mevzuat.adalet.gov.tr/ictihat/553071400',
   '2026-12-14', 'Dogrulandi'),
  ('MONTHLY_HOURS_DIVISOR', NULL, 'Aylık ücretten saat ücretine bölen (haftalık 45 saat, haftada 6 iş günü: 30 × 7,5)',
   '[IÇTIHAT] Yargıtay 9. HD 2025/3595 E., 2025/4600 K.: haftalık 45 saat çalışan işçinin saat ücreti aylık ücretin 225''e bölünmesiyle bulunur (yeraltı maden 187,5). Kanun metninde sabit bölen yoktur; haftalık süresi 45 saatten farklı işçide uygulanmaz.',
   'https://mevzuat.adalet.gov.tr/ictihat/1173323000',
   '2026-12-14', 'Dogrulandi'),
  ('MONTH_DAYS', NULL, 'Aylık ücret / SGK gün esası (ay = 30 gün)',
   '[RESMI] 5510 s. K. md.3/14: "Ay ... otuz gün olarak değerlendirilen süre". Ücret günlüğe çevirmede 30 gün esası bu tanım ve 1475 md.14 (30 günlük ücret) ile uyumludur; 4857 md.49 30 günü yazmaz.',
   'https://www.mevzuat.gov.tr/MevzuatMetin/1.5.5510.pdf',
   '2026-12-14', 'Dogrulandi'),
  ('ICRA_MAX_RATIO', NULL, 'İcra kesintisi oranı (varsayılan 1/4). Yasal 1/4, ALT sınırdır; üst sınır olarak doğrulanmadı',
   '[KANUN] 2004 s. İİK md.83: maaş/ücret, borçlu ve ailesinin geçimi için icra memurunca takdir edilen miktar düşüldükten sonra haczedilir; "haczolunacak miktar bunların dörtte birinden az olamaz". 1/4 oranı alt sınırdır, yasada net ücretin 1/4''ü üst sınır olarak geçmez; icra dairesi tutarı/oranı yazıyla bildirir. Bu parametrenin "üst sınır" anlamı doğrulanmadı (doğrulama tarihi bilerek boş).',
   'https://www.mevzuat.gov.tr/MevzuatMetin/1.3.2004.pdf',
   NULL, 'Dogrulanmadi')
) AS t(k, vf, descr, src, url, ver, st)
WHERE v.param_set_id = s.id AND s.country_code='TR' AND s.set_code='TR-2026'
  AND v.param_key = t.k
  AND COALESCE(v.valid_from, DATE '1900-01-01') = COALESCE(t.vf, DATE '1900-01-01');
