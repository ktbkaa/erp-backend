-- Avans onay/ödeme izi + parça başı ücret miktar kalemi.
ALTER TABLE hr_advances
  ADD COLUMN IF NOT EXISTS approved_by VARCHAR(80),
  ADD COLUMN IF NOT EXISTS approved_at TIMESTAMP WITH TIME ZONE,
  ADD COLUMN IF NOT EXISTS paid_by VARCHAR(80),
  ADD COLUMN IF NOT EXISTS paid_at TIMESTAMP WITH TIME ZONE,
  ADD COLUMN IF NOT EXISTS installment_count INT NOT NULL DEFAULT 1;

INSERT INTO hr_pay_components
  (company_id, country_code, component_code, component_name, kind, calc_type, sgk_taxable, income_tax_taxable, stamp_taxable,
   exemption_type, recurrence, system_code, gl_map_key, description)
SELECT NULL, 'TR', 'PARCA_ADET', 'Parça başı üretim adedi', 'Kazanc', 'Adet', TRUE, TRUE, TRUE, 'Yok', 'TekSeferlik', 'PARCA', 'GIDER_UCRET',
       'Parça başı ücretli personelin dönem adedi (miktar kalemi; tutar ücret tanımındaki birim fiyatla hesaplanır)'
WHERE NOT EXISTS (SELECT 1 FROM hr_pay_components c WHERE c.company_id IS NULL AND c.country_code='TR' AND c.component_code='PARCA_ADET');
