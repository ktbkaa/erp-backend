-- Gece çalışması (4857 md.69: 20:00–06:00): günlük puantajda otomatik gece dakikası + saat başı prim kalemi.
ALTER TABLE hr_attendance_days ADD COLUMN IF NOT EXISTS night_minutes INT NOT NULL DEFAULT 0;

-- Gece çalışması için yasal ücret oranı yoktur; prim personel atamasındaki saat başı tutardan hesaplanır.
INSERT INTO hr_pay_components
  (company_id, country_code, component_code, component_name, kind, calc_type, sgk_taxable, income_tax_taxable, stamp_taxable,
   exemption_type, recurrence, system_code, gl_map_key, description)
SELECT NULL, 'TR', 'GECE_CALISMA_PRIMI', 'Gece çalışma primi (saat başı)', 'Kazanc', 'Saat', TRUE, TRUE, TRUE,
       'Yok', 'Tekrarlayan', 'GECE', 'GIDER_UCRET',
       'Personele atanan saat başı tutar × puantajdaki gece (20:00–06:00) çalışma saati. Yasal oran yoktur; tutar sözleşmeden gelir.'
WHERE NOT EXISTS (
  SELECT 1 FROM hr_pay_components c WHERE c.company_id IS NULL AND c.country_code='TR' AND c.component_code='GECE_CALISMA_PRIMI'
);
