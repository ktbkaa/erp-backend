ALTER TABLE payment_terms ALTER COLUMN company_id DROP NOT NULL;
ALTER TABLE fin_tax_codes ALTER COLUMN company_id DROP NOT NULL;
ALTER TABLE receipts_payments ALTER COLUMN company_id DROP NOT NULL;
ALTER TABLE account_determination_rules ALTER COLUMN company_id DROP NOT NULL;
ALTER TABLE invoices ALTER COLUMN company_id DROP NOT NULL;
