DROP TABLE IF EXISTS receipt_payment_allocations;
DROP TABLE IF EXISTS goods_receipt_returns;
DROP INDEX IF EXISTS account_determination_rules_company_doc_active;
ALTER TABLE invoices DROP CONSTRAINT IF EXISTS invoices_invoice_type_check;
ALTER TABLE invoices DROP CONSTRAINT IF EXISTS invoices_invoice_category_check;
ALTER TABLE invoices ALTER COLUMN company_id DROP NOT NULL;
DROP TRIGGER IF EXISTS trg_invoice_alias_sync ON invoices;
