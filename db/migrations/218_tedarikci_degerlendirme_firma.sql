-- Tedarikçi değerlendirme kaydına firma damgası. Mevcut satırlar carinin firmasından doldurulur.
ALTER TABLE supplier_evaluations
  ADD COLUMN IF NOT EXISTS company_id integer REFERENCES companies(id);

UPDATE supplier_evaluations t
   SET company_id = c.company_id
  FROM partners c
 WHERE t.partner_id = c.id
   AND t.company_id IS NULL
   AND c.company_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_supplier_evaluations_company
  ON supplier_evaluations (company_id);
