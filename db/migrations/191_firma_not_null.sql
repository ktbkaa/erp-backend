-- Firma bulunan kurulumlarda company_id boşluklarını doldurup zorunlu yapar.
UPDATE payment_terms SET company_id = (SELECT id FROM companies ORDER BY id LIMIT 1)
WHERE company_id IS NULL AND EXISTS (SELECT 1 FROM companies);
UPDATE fin_tax_codes SET company_id = (SELECT id FROM companies ORDER BY id LIMIT 1)
WHERE company_id IS NULL AND EXISTS (SELECT 1 FROM companies);
UPDATE receipts_payments SET company_id = (SELECT id FROM companies ORDER BY id LIMIT 1)
WHERE company_id IS NULL AND EXISTS (SELECT 1 FROM companies);
UPDATE account_determination_rules SET company_id = (SELECT id FROM companies ORDER BY id LIMIT 1)
WHERE company_id IS NULL AND EXISTS (SELECT 1 FROM companies);
UPDATE invoices SET company_id = (SELECT id FROM companies ORDER BY id LIMIT 1)
WHERE company_id IS NULL AND EXISTS (SELECT 1 FROM companies);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM payment_terms WHERE company_id IS NULL) THEN
    ALTER TABLE payment_terms ALTER COLUMN company_id SET NOT NULL;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM fin_tax_codes WHERE company_id IS NULL) THEN
    ALTER TABLE fin_tax_codes ALTER COLUMN company_id SET NOT NULL;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM receipts_payments WHERE company_id IS NULL) THEN
    ALTER TABLE receipts_payments ALTER COLUMN company_id SET NOT NULL;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM account_determination_rules WHERE company_id IS NULL) THEN
    ALTER TABLE account_determination_rules ALTER COLUMN company_id SET NOT NULL;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM invoices WHERE company_id IS NULL) THEN
    ALTER TABLE invoices ALTER COLUMN company_id SET NOT NULL;
  END IF;
END $$;
