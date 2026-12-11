-- company_id boş gelen fatura, vergi ve ödeme koşulu kayıtlarına firma varsayılanı.

CREATE OR REPLACE FUNCTION erp_company_id_default() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.company_id IS NULL THEN
    IF TG_TABLE_NAME = 'invoices' THEN
      SELECT company_id INTO NEW.company_id FROM partners WHERE id = NEW.partner_id;
    END IF;
    IF NEW.company_id IS NULL THEN
      SELECT id INTO NEW.company_id FROM companies ORDER BY id LIMIT 1;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_invoices_company_default ON invoices;
CREATE TRIGGER trg_invoices_company_default
BEFORE INSERT ON invoices
FOR EACH ROW EXECUTE FUNCTION erp_company_id_default();

DROP TRIGGER IF EXISTS trg_fin_tax_codes_company_default ON fin_tax_codes;
CREATE TRIGGER trg_fin_tax_codes_company_default
BEFORE INSERT ON fin_tax_codes
FOR EACH ROW EXECUTE FUNCTION erp_company_id_default();

DROP TRIGGER IF EXISTS trg_payment_terms_company_default ON payment_terms;
CREATE TRIGGER trg_payment_terms_company_default
BEFORE INSERT ON payment_terms
FOR EACH ROW EXECUTE FUNCTION erp_company_id_default();

DROP TRIGGER IF EXISTS trg_receipts_payments_company_default ON receipts_payments;
CREATE TRIGGER trg_receipts_payments_company_default
BEFORE INSERT ON receipts_payments
FOR EACH ROW EXECUTE FUNCTION erp_company_id_default();
