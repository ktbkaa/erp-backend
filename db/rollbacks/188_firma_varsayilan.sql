DROP TRIGGER IF EXISTS trg_invoices_company_default ON invoices;
DROP TRIGGER IF EXISTS trg_fin_tax_codes_company_default ON fin_tax_codes;
DROP TRIGGER IF EXISTS trg_payment_terms_company_default ON payment_terms;
DROP TRIGGER IF EXISTS trg_receipts_payments_company_default ON receipts_payments;
DROP FUNCTION IF EXISTS erp_company_id_default();
