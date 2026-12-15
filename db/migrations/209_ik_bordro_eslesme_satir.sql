-- Hesap eşleme satırları firma başına anahtar listesiyle önceden açılır; hesap sonradan seçilir.
ALTER TABLE hr_payroll_account_map ALTER COLUMN account_id DROP NOT NULL;
