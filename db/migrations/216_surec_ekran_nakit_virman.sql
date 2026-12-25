-- Nakit virman: karşı banka / kasa hesabı. Mevcut satırlar değişmez.
ALTER TABLE fin_cash_movements
  ADD COLUMN IF NOT EXISTS counter_bank_account_id INT REFERENCES fin_bank_accounts(id),
  ADD COLUMN IF NOT EXISTS counter_cash_account_id INT REFERENCES fin_cash_accounts(id),
  ADD COLUMN IF NOT EXISTS reversed_gl_document_id INT REFERENCES journal_entries(id),
  ADD COLUMN IF NOT EXISTS post_to_gl BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS counter_account_code VARCHAR(40);
