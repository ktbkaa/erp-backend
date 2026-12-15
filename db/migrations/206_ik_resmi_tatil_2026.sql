-- 2026 resmî tatil takvimi (ulusal bayram ve genel tatiller; arife günleri yarım gün)
INSERT INTO hr_public_holidays (country_code, company_id, holiday_date, holiday_name, is_half_day, year_no)
SELECT 'TR', NULL, v.d::date, v.n, v.half, 2026
FROM (VALUES
  ('2026-01-01', 'Yılbaşı', FALSE),
  ('2026-03-19', 'Ramazan Bayramı Arifesi (yarım gün)', TRUE),
  ('2026-03-20', 'Ramazan Bayramı 1. Gün', FALSE),
  ('2026-03-21', 'Ramazan Bayramı 2. Gün', FALSE),
  ('2026-03-22', 'Ramazan Bayramı 3. Gün', FALSE),
  ('2026-04-23', 'Ulusal Egemenlik ve Çocuk Bayramı', FALSE),
  ('2026-05-01', 'Emek ve Dayanışma Günü', FALSE),
  ('2026-05-19', 'Atatürk''ü Anma, Gençlik ve Spor Bayramı', FALSE),
  ('2026-05-26', 'Kurban Bayramı Arifesi (yarım gün)', TRUE),
  ('2026-05-27', 'Kurban Bayramı 1. Gün', FALSE),
  ('2026-05-28', 'Kurban Bayramı 2. Gün', FALSE),
  ('2026-05-29', 'Kurban Bayramı 3. Gün', FALSE),
  ('2026-05-30', 'Kurban Bayramı 4. Gün', FALSE),
  ('2026-07-15', 'Demokrasi ve Millî Birlik Günü', FALSE),
  ('2026-08-30', 'Zafer Bayramı', FALSE),
  ('2026-10-28', 'Cumhuriyet Bayramı Arifesi (yarım gün)', TRUE),
  ('2026-10-29', 'Cumhuriyet Bayramı', FALSE)
) AS v(d, n, half)
WHERE NOT EXISTS (
  SELECT 1 FROM hr_public_holidays h WHERE h.company_id IS NULL AND h.country_code='TR' AND h.holiday_date = v.d::date
);
