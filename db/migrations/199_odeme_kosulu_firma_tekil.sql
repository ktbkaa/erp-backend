-- Ödeme koşulu kodu firma bazlı tekildir; her firma kendi koşul listesini tutar.
ALTER TABLE payment_terms DROP CONSTRAINT IF EXISTS payment_terms_term_code_key;
CREATE UNIQUE INDEX IF NOT EXISTS uq_payment_terms_company_code ON payment_terms (company_id, term_code);
