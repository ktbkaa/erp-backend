-- TR 2026 bordro parametre seti (tarih aralıklı, kaynaklı) + sistem kazanç/kesinti tanımları + çıkış nedenleri.
-- TR-2025 seti yalnızca 2025 için geçerli bırakılır (önceki bordrolar param_set_id ile bağlı kalır, değişmez).

UPDATE hr_payroll_param_sets
SET effective_to = DATE '2025-12-31', updated_at = CURRENT_TIMESTAMP
WHERE country_code='TR' AND set_code='TR-2025' AND (effective_to IS NULL OR effective_to > DATE '2025-12-31');

INSERT INTO hr_payroll_param_sets
  (country_code, set_code, set_name, effective_from, effective_to, source_url, source_note, status, version_no, legal_basis, verified_at, verified_by)
VALUES
  ('TR', 'TR-2026', 'Türkiye 2026 bordro parametreleri', DATE '2026-01-01', DATE '2026-12-31',
   'https://www.csgb.gov.tr/poco-pages/asgari-ucret',
   'Asgari ücret: ÇSGB / Asgari Ücret Tespit Komisyonu (RG 26.12.2025-33119). GV tarifesi: 332 Seri No.lu GVK Genel Tebliği (RG 31.12.2025-33124, 5. mük.). SGK PEK sınırları: 5510 md.82 + SGK Genelgesi 2026/2. Yemek bedeli: SGK Genelgesi 2026/12 (07.05.2026). Her değerin kaynağı ve doğrulama durumu satır bazında tutulur.',
   'Onayli', 1,
   '193 s. GVK md.103; 488 s. DVK; 5510 s. SSK md.80/81/82, geç.14; 4447 s. K md.49; 4857 s. İş K. md.17/41/46/47/53; 1475 s. K md.14; 2004 s. İİK md.83',
   DATE '2026-12-14', 'sistem-aktarim')
ON CONFLICT (country_code, set_code, effective_from) DO NOTHING;

INSERT INTO hr_payroll_tax_brackets (param_set_id, line_no, up_to_amount, rate, fixed_amount)
SELECT s.id, v.line_no, v.up_to, v.rate, v.fixed
FROM hr_payroll_param_sets s
JOIN (VALUES
  (10, 190000::numeric, 0.15::numeric, 0::numeric),
  (20, 400000, 0.20, 28500),
  (30, 1500000, 0.27, 70500),
  (40, 5300000, 0.35, 367500),
  (50, NULL, 0.40, 1697500)
) AS v(line_no, up_to, rate, fixed) ON TRUE
WHERE s.country_code='TR' AND s.set_code='TR-2026'
  AND NOT EXISTS (SELECT 1 FROM hr_payroll_tax_brackets b WHERE b.param_set_id=s.id);

INSERT INTO hr_payroll_param_values (param_set_id, param_key, param_value, value_text, valid_from, valid_to, source_ref, verified_at)
SELECT s.id, v.k, v.val, v.descr, v.vf::date, v.vt::date, v.src, v.ver::date
FROM hr_payroll_param_sets s
JOIN (VALUES
  ('MONTH_DAYS', 30, 'Aylık ücret / SGK gün esası', NULL, NULL, '[KANUN] 5510 SSK ay 30 gün esası; 4857 md.49 aylık ücret 30 gün', NULL),
  ('MIN_WAGE_GROSS', 33030, 'Brüt asgari ücret (aylık)', NULL, NULL, '[RESMI] ÇSGB asgari ücret sayfası; RG 26.12.2025-33119', '2026-12-14'),
  ('SGK_FLOOR_MONTHLY', 33030, 'SGK prime esas kazanç alt sınırı (aylık)', NULL, NULL, '[RESMI] 5510 md.82 (brüt asgari ücret)', '2026-12-14'),
  ('SGK_CEILING_MONTHLY', 297270, 'SGK prime esas kazanç üst sınırı (aylık)', NULL, NULL, '[RESMI] 5510 md.82 (asgari ücretin 9 katı); SGK Genelgesi 2026/2', '2026-12-14'),
  ('SGK_EMPLOYEE_RATE', 0.14, 'SGK işçi payı (MYÖ %9 + GSS %5)', NULL, NULL, '[RESMI] 5510 md.81', '2026-12-14'),
  ('UNEMP_EMPLOYEE_RATE', 0.01, 'İşsizlik sigortası işçi payı', NULL, NULL, '[RESMI] 4447 md.49', '2026-12-14'),
  ('SGK_EMPLOYER_RATE_FULL', 0.2175, 'SGK işveren payı (MYÖ %12 + GSS %7,5 + KV %2,25; indirimsiz)', NULL, NULL, '[RESMI] 5510 md.81 + SGK 2026 prim tablosu', '2026-12-14'),
  ('UNEMP_EMPLOYER_RATE', 0.02, 'İşsizlik sigortası işveren payı', NULL, NULL, '[RESMI] 4447 md.49', '2026-12-14'),
  ('SGK_INCENTIVE_POINTS_IND5', 5, 'Hazine desteği — 5 puanlık SGK işveren indirimi (personel teşvik kodu IND5)', NULL, NULL, '[RESMI] 5510 md.81/1-ı (şartlar işyeri bazında teyit edilmelidir)', '2026-12-14'),
  ('SGDP_EMPLOYEE_RATE', 0.075, 'Emekli çalışan (SGDP) işçi payı', NULL, NULL, '[IKINCIL] 5510 geç.14 + SGK 2026 prim tablosu; birden çok yayın çapraz doğrulandı', '2026-12-14'),
  ('SGDP_EMPLOYER_RATE', 0.2475, 'Emekli çalışan (SGDP) işveren payı (%22,5 + KV %2,25; indirim yok)', NULL, NULL, '[IKINCIL] 5510 geç.14, md.81/1-c, md.81/1-ı; birden çok yayın çapraz doğrulandı', '2026-12-14'),
  ('STAMP_TAX_RATE', 0.00759, 'Damga vergisi oranı (ücret/ihbar/kıdem)', NULL, NULL, '[RESMI] 488 s. DVK (1) sayılı tablo IV-1-b', '2026-12-14'),
  ('MEAL_EXEMPT_DAILY_IT', 300, 'Yemek istisnası günlük tutar (GV/DV)', NULL, NULL, '[RESMI] 193 s. GVK md.23/8 ve 2026 tebliğ güncellemesi', '2026-12-14'),
  ('MEAL_EXEMPT_DAILY_SGK', 300, 'Yemek istisnası günlük tutar (SGK) — 17.04.2026 ve sonrası', '2026-04-17', NULL, '[RESMI] SGK Genelgesi 2026/12 (07.05.2026). 17.04.2026 öncesi için değer tanımlanmadı (doğrulanamadı)', '2026-12-14'),
  ('ICRA_MAX_RATIO', 0.25, 'İcra kesintisi üst sınırı (net ücretin oranı)', NULL, NULL, '[KANUN] 2004 s. İİK md.83 (resmî metinden bu sistemde doğrulanmadı)', NULL),
  ('OVERTIME_MULTIPLIER', 1.5, 'Fazla çalışma saat ücreti çarpanı', NULL, NULL, '[KANUN] 4857 md.41', NULL),
  ('OVERTIME_SHORT_MULTIPLIER', 1.25, 'Fazla sürelerle çalışma çarpanı', NULL, NULL, '[KANUN] 4857 md.41/3', NULL),
  ('HOLIDAY_EXTRA_DAYS', 1, 'Ulusal bayram/genel tatil çalışmasında ilave yevmiye', NULL, NULL, '[KANUN] 4857 md.47 ve md.49 son fıkra', NULL),
  ('WEEKLY_REST_EXTRA_DAYS', 1.5, 'Hafta tatili çalışmasında maaş üstüne ilave yevmiye', NULL, NULL, '[IÇTIHAT] 4857 md.46 + Yargıtay 9. HD yerleşik içtihadı (2,5 yevmiye toplam)', NULL),
  ('MONTHLY_HOURS_DIVISOR', 225, 'Aylık ücretten saat ücretine bölen', NULL, NULL, '[IÇTIHAT] haftalık 45 saat × 7,5 hafta', NULL),
  ('SEVERANCE_DAYS_PER_YEAR', 30, 'Kıdem tazminatı: hizmet yılı başına gün', NULL, NULL, '[KANUN] 1475 md.14', NULL),
  ('SEVERANCE_CEILING', 64948.77, 'Kıdem tazminatı tavanı (01.01.2026–30.06.2026)', '2026-01-01', '2026-06-30', '[IKINCIL] Hazine ve Maliye Bakanlığı duyurusu; bordro/denetim yayınlarıyla çapraz doğrulandı', '2026-12-14'),
  ('SEVERANCE_CEILING', 73729.87, 'Kıdem tazminatı tavanı (01.07.2026–31.12.2026)', '2026-07-01', '2026-12-31', '[IKINCIL] Hazine ve Maliye Bakanlığı duyurusu; bordro/denetim yayınlarıyla çapraz doğrulandı', '2026-12-14')
) AS v(k, val, descr, vf, vt, src, ver) ON TRUE
WHERE s.country_code='TR' AND s.set_code='TR-2026'
  AND NOT EXISTS (
    SELECT 1 FROM hr_payroll_param_values x
    WHERE x.param_set_id=s.id AND x.param_key=v.k AND COALESCE(x.valid_from, DATE '1900-01-01') = COALESCE(v.vf::date, DATE '1900-01-01')
  );

-- Sistem kazanç / kesinti tanımları (tüm firmalar için ortak, company_id NULL)
INSERT INTO hr_pay_components
  (company_id, country_code, component_code, component_name, kind, calc_type, sgk_taxable, income_tax_taxable, stamp_taxable,
   exemption_type, recurrence, system_code, gl_map_key, description)
SELECT NULL, 'TR', v.code, v.name, v.kind, v.calc, v.sgk, v.it, v.stamp, v.exm, v.rec, v.sys, v.gl, v.descr
FROM (VALUES
  ('FAZLA_MESAI', 'Fazla mesai', 'Kazanc', 'Saat', TRUE, TRUE, TRUE, 'Yok', 'TekSeferlik', 'FAZLA_MESAI', 'GIDER_UCRET', 'Haftalık 45 saati aşan çalışma (md.41)'),
  ('HAFTA_TATILI', 'Hafta tatili çalışması', 'Kazanc', 'Gun', TRUE, TRUE, TRUE, 'Yok', 'TekSeferlik', 'HAFTA_TATILI', 'GIDER_UCRET', 'Hafta tatilinde çalışma ilave yevmiyesi'),
  ('UBGT', 'Ulusal bayram / genel tatil çalışması', 'Kazanc', 'Gun', TRUE, TRUE, TRUE, 'Yok', 'TekSeferlik', 'UBGT', 'GIDER_UCRET', 'Bayram ve genel tatil çalışması ilave yevmiyesi (md.47)'),
  ('PRIM', 'Prim / performans', 'Kazanc', 'Tutar', TRUE, TRUE, TRUE, 'Yok', 'TekSeferlik', NULL, 'GIDER_UCRET', 'Prim ve performans ödemesi'),
  ('IKRAMIYE', 'İkramiye', 'Kazanc', 'Tutar', TRUE, TRUE, TRUE, 'Yok', 'TekSeferlik', NULL, 'GIDER_UCRET', 'İkramiye / bayram harçlığı'),
  ('URETIM_PRIMI', 'Üretim primi', 'Kazanc', 'Tutar', TRUE, TRUE, TRUE, 'Yok', 'TekSeferlik', NULL, 'GIDER_UCRET', 'Üretim / vardiya primi'),
  ('GECE_VARDIYA', 'Gece / vardiya primi', 'Kazanc', 'Tutar', TRUE, TRUE, TRUE, 'Yok', 'Tekrarlayan', NULL, 'GIDER_UCRET', 'Gece çalışması / vardiya farkı'),
  ('YEMEK', 'Yemek yardımı (nakdi/kartlı)', 'Kazanc', 'Gun', TRUE, TRUE, TRUE, 'YemekGunluk', 'Tekrarlayan', 'YEMEK', 'GIDER_UCRET', 'Günlük istisna tutarına kadar GV/DV/SGK istisnası; fiilen çalışılan gün × tutar'),
  ('YOL', 'Yol yardımı (nakdi)', 'Kazanc', 'Tutar', TRUE, TRUE, TRUE, 'Yok', 'Tekrarlayan', NULL, 'GIDER_UCRET', 'Nakdi yol yardımı vergiye/SGK''ya tabidir; servis ile sağlanan ayrı değerlendirilir'),
  ('GERIYE_DONUK_FARK', 'Geriye dönük ücret farkı', 'Kazanc', 'Tutar', TRUE, TRUE, TRUE, 'Yok', 'TekSeferlik', NULL, 'GIDER_UCRET', 'Önceki dönemlere ait ücret farkı'),
  ('YAN_HAK_ISTISNALI', 'İstisnalı yan hak', 'Kazanc', 'Tutar', FALSE, FALSE, FALSE, 'Tam', 'Tekrarlayan', NULL, 'GIDER_DIGER', 'Vergi ve SGK dışı yan hak'),
  ('AVANS_MAHSUP', 'Avans mahsubu', 'Kesinti', 'Tutar', FALSE, FALSE, FALSE, 'Yok', 'TekSeferlik', 'AVANS_MAHSUP', 'AVANS', 'Ödenmiş avansın bordrodan mahsubu'),
  ('PERSONEL_BORCU', 'Personel borcu kesintisi', 'Kesinti', 'Tutar', FALSE, FALSE, FALSE, 'Yok', 'TekSeferlik', 'PERSONEL_BORCU', 'PERSONEL_BORC', 'Taksitli personel borcu kesintisi'),
  ('ICRA', 'İcra kesintisi', 'Kesinti', 'Tutar', FALSE, FALSE, FALSE, 'Yok', 'TekSeferlik', 'ICRA', 'ICRA', 'İcra dairesine ödenecek kesinti (net ücretin en çok 1/4''ü)'),
  ('DIGER_KESINTI', 'Diğer kesinti', 'Kesinti', 'Tutar', FALSE, FALSE, FALSE, 'Yok', 'TekSeferlik', NULL, 'DIGER_KESINTI', 'Diğer net kesintiler')
) AS v(code, name, kind, calc, sgk, it, stamp, exm, rec, sys, gl, descr)
WHERE NOT EXISTS (
  SELECT 1 FROM hr_pay_components c
  WHERE c.company_id IS NULL AND c.country_code='TR' AND c.component_code=v.code
);

-- Çıkış nedenleri: tazminat matrisi için eksik nedenler + ihbar ödeyeni
UPDATE hr_termination_reasons SET notice_payer = CASE reason_code
  WHEN 'IsverenFeshi' THEN 'Isveren'
  WHEN 'Istifa' THEN 'Isci'
  ELSE 'Yok' END
WHERE notice_payer IS NULL;

INSERT INTO hr_termination_reasons (company_id, country_code, reason_code, reason_name, severance_default, notice_default, notice_payer, description)
SELECT NULL, 'TR', v.code, v.name, v.sev, FALSE, 'Yok', v.descr
FROM (VALUES
  ('IsciHakliFesih', 'İşçinin haklı nedenle feshi', TRUE, '4857 md.24 — kıdem tazminatı hakkı doğar; ihbar yok'),
  ('IsverenHakliFesih', 'İşverenin haklı nedenle feshi', FALSE, '4857 md.25/II — kıdem ve ihbar yok'),
  ('Askerlik', 'Askerlik nedeniyle ayrılış', TRUE, '1475 md.14 — kıdem hakkı'),
  ('Evlilik', 'Evlilik nedeniyle ayrılış (kadın işçi)', TRUE, '1475 md.14 — evlilikten itibaren 1 yıl içinde'),
  ('Olum', 'İşçinin ölümü', TRUE, '1475 md.14 — mirasçılara'),
  ('DenemeSuresi', 'Deneme süresi içinde fesih', FALSE, '4857 md.15 — kıdem/ihbar yok')
) AS v(code, name, sev, descr)
WHERE NOT EXISTS (
  SELECT 1 FROM hr_termination_reasons t WHERE t.company_id IS NULL AND t.country_code='TR' AND t.reason_code=v.code
);
