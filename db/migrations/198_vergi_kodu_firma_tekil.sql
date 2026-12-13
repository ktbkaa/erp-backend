-- Vergi kodu tekilliği firma bazlıdır: aynı ülke ve kod (ör. TR/KDV20) her firmada ayrı tanımlanabilir.
ALTER TABLE fin_tax_codes DROP CONSTRAINT IF EXISTS fin_tax_codes_country_code_tax_code_key;
CREATE UNIQUE INDEX IF NOT EXISTS uq_fin_tax_codes_company_country_code
  ON fin_tax_codes (company_id, country_code, tax_code);
