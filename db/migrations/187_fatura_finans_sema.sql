-- 187 Fatura, tahsilat ve muhasebe şema standardı.
SELECT set_config('erp.belge_kilit_bypass', 'on', true);

UPDATE invoices SET invoice_type = 'SatisIade' WHERE invoice_type = 'Iade';
UPDATE invoices SET invoice_type = 'Satis' WHERE invoice_type IS NULL OR invoice_type NOT IN ('Satis', 'Alis', 'SatisIade', 'AlisIade');

ALTER TABLE invoices DROP CONSTRAINT IF EXISTS invoices_invoice_type_check;
ALTER TABLE invoices ADD CONSTRAINT invoices_invoice_type_check
  CHECK (invoice_type IN ('Satis', 'Alis', 'SatisIade', 'AlisIade'));

UPDATE invoices SET invoice_category = 'IADE'
WHERE invoice_category IN ('SATIS_IADE', 'ALIS_IADE') OR COALESCE(is_return, FALSE) = TRUE;
UPDATE invoices SET invoice_category = 'ALIS'
WHERE invoice_type IN ('Alis') AND COALESCE(invoice_category, 'SATIS') = 'SATIS';
UPDATE invoices SET invoice_category = 'SATIS'
WHERE invoice_category IS NULL OR invoice_category NOT IN ('SATIS', 'IADE', 'TEVKIFAT', 'ISTISNA', 'ALIS');

ALTER TABLE invoices DROP CONSTRAINT IF EXISTS invoices_invoice_category_check;
ALTER TABLE invoices ADD CONSTRAINT invoices_invoice_category_check
  CHECK (invoice_category IN ('SATIS', 'IADE', 'TEVKIFAT', 'ISTISNA', 'ALIS'));

UPDATE invoices i
SET net_amount = -ABS(COALESCE(net_amount, 0)),
    tax_amount = -ABS(COALESCE(tax_amount, 0)),
    payable_amount = -ABS(COALESCE(payable_amount, 0)),
    total_amount = -ABS(COALESCE(total_amount, 0))
WHERE COALESCE(i.is_return, FALSE) = TRUE OR i.invoice_type IN ('SatisIade', 'AlisIade');

UPDATE invoice_lines l
SET quantity = ABS(l.quantity),
    unit_price = ABS(l.unit_price),
    total_amount = -ABS(COALESCE(l.total_amount, 0)),
    vat_amount = -ABS(COALESCE(l.vat_amount, 0)),
    goods_service_amount = -ABS(COALESCE(l.goods_service_amount, 0))
FROM invoices i
WHERE i.id = l.invoice_id
  AND (COALESCE(i.is_return, FALSE) = TRUE OR i.invoice_type IN ('SatisIade', 'AlisIade'));

ALTER TABLE invoices ALTER COLUMN total_amount TYPE numeric(18,2);
ALTER TABLE invoices ALTER COLUMN net_amount TYPE numeric(18,2);
ALTER TABLE invoices ALTER COLUMN tax_amount TYPE numeric(18,2);
ALTER TABLE invoices ALTER COLUMN payable_amount TYPE numeric(18,2);
ALTER TABLE invoice_lines ALTER COLUMN amount_ex_tax TYPE numeric(18,2);
ALTER TABLE invoice_lines ALTER COLUMN vat_amount TYPE numeric(18,2);
ALTER TABLE invoice_lines ALTER COLUMN total_amount TYPE numeric(18,2);
ALTER TABLE journal_entry_lines ALTER COLUMN debit TYPE numeric(18,2);
ALTER TABLE journal_entry_lines ALTER COLUMN credit TYPE numeric(18,2);
ALTER TABLE invoice_lines ALTER COLUMN quantity TYPE numeric(18,6);
ALTER TABLE invoice_lines ALTER COLUMN unit_price TYPE numeric(18,6);
ALTER TABLE invoice_lines ALTER COLUMN net_unit_price TYPE numeric(18,6);
ALTER TABLE invoice_matches ALTER COLUMN quantity_variance TYPE numeric(18,6);

UPDATE invoices SET payment_due_days = COALESCE(payment_due_days, due_days);
UPDATE invoices SET due_days = COALESCE(due_days, payment_due_days);
UPDATE invoices SET withholding_amount = COALESCE(withholding_amount, total_withholding);
UPDATE invoices SET total_withholding = COALESCE(total_withholding, withholding_amount);
UPDATE invoices SET payable_amount = COALESCE(payable_amount, total_amount);
UPDATE invoices SET total_amount = COALESCE(total_amount, payable_amount);

COMMENT ON COLUMN invoices.due_days IS 'Geriye dönük uyumlu alan. Kaynak değer payment_due_days ile eşitlenir.';
COMMENT ON COLUMN invoices.total_withholding IS 'Geriye dönük uyumlu alan. Kaynak değer withholding_amount ile eşitlenir.';
COMMENT ON COLUMN invoices.total_amount IS 'Geriye dönük uyumlu alan. Ödenecek tutar payable_amount ile izlenir.';

CREATE OR REPLACE FUNCTION erp_invoice_alias_sync() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  NEW.payment_due_days := COALESCE(NEW.payment_due_days, NEW.due_days);
  NEW.due_days := COALESCE(NEW.due_days, NEW.payment_due_days);
  NEW.withholding_amount := COALESCE(NEW.withholding_amount, NEW.total_withholding);
  NEW.total_withholding := COALESCE(NEW.total_withholding, NEW.withholding_amount);
  NEW.payable_amount := COALESCE(NEW.payable_amount, NEW.total_amount);
  NEW.total_amount := COALESCE(NEW.total_amount, NEW.payable_amount);
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_invoice_alias_sync ON invoices;
CREATE TRIGGER trg_invoice_alias_sync
BEFORE INSERT OR UPDATE ON invoices
FOR EACH ROW EXECUTE FUNCTION erp_invoice_alias_sync();

ALTER TABLE invoices ADD COLUMN IF NOT EXISTS direction varchar(20);
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS goods_receipt_return_id integer;
ALTER TABLE partners ADD COLUMN IF NOT EXISTS gl_account_id integer;

UPDATE invoices SET direction = CASE
  WHEN invoice_type IN ('Alis', 'AlisIade') THEN 'Gelen'
  ELSE 'Giden'
END
WHERE direction IS NULL;

UPDATE invoices i
SET company_id = COALESCE(
  i.company_id,
  (SELECT p.company_id FROM partners p WHERE p.id = i.partner_id),
  (SELECT id FROM companies ORDER BY id LIMIT 1)
)
WHERE i.company_id IS NULL;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM invoices WHERE company_id IS NULL) THEN
    ALTER TABLE invoices ALTER COLUMN company_id SET NOT NULL;
  END IF;
END $$;

ALTER TABLE payment_terms ADD COLUMN IF NOT EXISTS company_id integer;
ALTER TABLE payment_terms ADD COLUMN IF NOT EXISTS updated_at timestamptz DEFAULT now();
UPDATE payment_terms SET company_id = (SELECT id FROM companies ORDER BY id LIMIT 1) WHERE company_id IS NULL;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM payment_terms WHERE company_id IS NULL) THEN
    ALTER TABLE payment_terms ALTER COLUMN company_id SET NOT NULL;
  END IF;
END $$;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payment_terms_company_id_fkey') THEN
    ALTER TABLE payment_terms ADD CONSTRAINT payment_terms_company_id_fkey FOREIGN KEY (company_id) REFERENCES companies(id);
  END IF;
END $$;

ALTER TABLE fin_tax_codes ADD COLUMN IF NOT EXISTS company_id integer;
ALTER TABLE fin_tax_codes ADD COLUMN IF NOT EXISTS created_at timestamptz DEFAULT now();
ALTER TABLE fin_tax_codes ADD COLUMN IF NOT EXISTS updated_at timestamptz DEFAULT now();
UPDATE fin_tax_codes SET company_id = (SELECT id FROM companies ORDER BY id LIMIT 1) WHERE company_id IS NULL;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM fin_tax_codes WHERE company_id IS NULL) THEN
    ALTER TABLE fin_tax_codes ALTER COLUMN company_id SET NOT NULL;
  END IF;
END $$;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fin_tax_codes_company_id_fkey') THEN
    ALTER TABLE fin_tax_codes ADD CONSTRAINT fin_tax_codes_company_id_fkey FOREIGN KEY (company_id) REFERENCES companies(id);
  END IF;
END $$;

-- fin_tax_codes ülke+kod tekil olduğu için mevcut tanımlar ilk firmaya bağlanır.

ALTER TABLE receipts_payments ADD COLUMN IF NOT EXISTS gl_document_id integer;
UPDATE receipts_payments SET gl_document_id = journal_entry_id WHERE gl_document_id IS NULL AND journal_entry_id IS NOT NULL;
UPDATE receipts_payments r
SET company_id = COALESCE(
  r.company_id,
  (SELECT p.company_id FROM partners p WHERE p.id = r.partner_id),
  (SELECT id FROM companies ORDER BY id LIMIT 1)
)
WHERE r.company_id IS NULL;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM receipts_payments WHERE company_id IS NULL) THEN
    ALTER TABLE receipts_payments ALTER COLUMN company_id SET NOT NULL;
  END IF;
END $$;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'receipts_payments_company_id_fkey') THEN
    ALTER TABLE receipts_payments ADD CONSTRAINT receipts_payments_company_id_fkey FOREIGN KEY (company_id) REFERENCES companies(id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'receipts_payments_gl_document_id_fkey') THEN
    ALTER TABLE receipts_payments ADD CONSTRAINT receipts_payments_gl_document_id_fkey FOREIGN KEY (gl_document_id) REFERENCES journal_entries(id);
  END IF;
END $$;

ALTER TABLE invoice_matches ADD COLUMN IF NOT EXISTS updated_at timestamptz DEFAULT now();

ALTER TABLE account_determination_rules ADD COLUMN IF NOT EXISTS company_id integer;
ALTER TABLE account_determination_rules ADD COLUMN IF NOT EXISTS tax_account_code varchar(40);
ALTER TABLE account_determination_rules ADD COLUMN IF NOT EXISTS discount_account_code varchar(40);
ALTER TABLE account_determination_rules ADD COLUMN IF NOT EXISTS withholding_account_code varchar(40);
ALTER TABLE account_determination_rules ADD COLUMN IF NOT EXISTS fx_gain_account_code varchar(40);
ALTER TABLE account_determination_rules ADD COLUMN IF NOT EXISTS fx_loss_account_code varchar(40);
UPDATE account_determination_rules
SET company_id = (SELECT id FROM companies ORDER BY id LIMIT 1)
WHERE company_id IS NULL;
INSERT INTO account_determination_rules (
  rule_code, document_type, debit_account_code, credit_account_code, description, is_active, company_id,
  tax_account_code, discount_account_code, withholding_account_code, fx_gain_account_code, fx_loss_account_code
)
SELECT r.rule_code || '_C' || c.id, r.document_type, r.debit_account_code, r.credit_account_code, r.description, r.is_active, c.id,
       r.tax_account_code, r.discount_account_code, r.withholding_account_code, r.fx_gain_account_code, r.fx_loss_account_code
FROM account_determination_rules r
CROSS JOIN companies c
WHERE r.company_id <> c.id
  AND NOT EXISTS (
    SELECT 1 FROM account_determination_rules x
    WHERE x.company_id = c.id AND x.document_type = r.document_type AND x.is_active = TRUE AND r.is_active = TRUE
  );
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM account_determination_rules WHERE company_id IS NULL) THEN
    ALTER TABLE account_determination_rules ALTER COLUMN company_id SET NOT NULL;
  END IF;
END $$;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'account_determination_rules_company_id_fkey') THEN
    ALTER TABLE account_determination_rules ADD CONSTRAINT account_determination_rules_company_id_fkey
      FOREIGN KEY (company_id) REFERENCES companies(id);
  END IF;
END $$;

UPDATE account_determination_rules SET discount_account_code = COALESCE(discount_account_code, '611');
UPDATE account_determination_rules SET withholding_account_code = COALESCE(withholding_account_code, '360');
UPDATE account_determination_rules SET fx_gain_account_code = COALESCE(fx_gain_account_code, '646');
UPDATE account_determination_rules SET fx_loss_account_code = COALESCE(fx_loss_account_code, '656');

UPDATE account_determination_rules r
SET is_active = FALSE
WHERE r.is_active = TRUE
  AND r.id <> (
    SELECT MIN(x.id) FROM account_determination_rules x
    WHERE x.company_id IS NOT DISTINCT FROM r.company_id
      AND x.document_type = r.document_type
      AND x.is_active = TRUE
  );

CREATE UNIQUE INDEX IF NOT EXISTS account_determination_rules_company_doc_active
  ON account_determination_rules (company_id, document_type)
  WHERE is_active = TRUE;

CREATE TABLE IF NOT EXISTS receipt_payment_allocations (
  id SERIAL PRIMARY KEY,
  receipt_payment_id integer NOT NULL REFERENCES receipts_payments(id) ON DELETE CASCADE,
  invoice_id integer NOT NULL REFERENCES invoices(id),
  allocated_amount numeric(18,2) NOT NULL,
  currency_code varchar(10),
  exchange_rate numeric(18,6),
  realized_fx_gain_loss numeric(18,2) DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO receipt_payment_allocations (receipt_payment_id, invoice_id, allocated_amount, created_at)
SELECT a.receipt_payment_id, a.invoice_id, a.allocated_amount, a.created_at
FROM payment_allocations a
WHERE NOT EXISTS (
  SELECT 1 FROM receipt_payment_allocations x
  WHERE x.receipt_payment_id = a.receipt_payment_id AND x.invoice_id = a.invoice_id
);

CREATE TABLE IF NOT EXISTS goods_receipt_returns (
  id SERIAL PRIMARY KEY,
  goods_receipt_id integer NOT NULL REFERENCES goods_receipts(id),
  stock_movement_id integer,
  company_id integer REFERENCES companies(id),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE OR REPLACE FUNCTION trg_invoices_belge_kilit() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  v_izin text[] := ARRAY[
    'paid_amount', 'remaining_amount', 'payment_status', 'e_document_status',
    'gib_number', 'portal_sent_date', 'is_printed', 'updated_at',
    'internal_note', 'public_note', 'is_posted', 'gl_document_id',
    'exchange_rate', 'exchange_rate_date', 'net_amount_try', 'tax_amount_try', 'payable_amount_try'
  ];
  v_eski jsonb;
  v_yeni jsonb;
BEGIN
  IF erp_belge_kilit_bypass() THEN
    RETURN COALESCE(NEW, OLD);
  END IF;

  IF TG_OP = 'DELETE' THEN
    IF erp_fatura_finansal_kilitli(OLD) OR COALESCE(NULLIF(OLD.status, ''), 'Taslak') <> 'Taslak' THEN
      PERFORM erp_belge_kilit_hata(
        format('Fatura %s silinemez: belge %s.', OLD.invoice_no,
          CASE WHEN erp_fatura_finansal_kilitli(OLD) THEN 'muhasebeleşmiş veya e-belge olarak gönderilmiş'
               ELSE 'durumu ' || OLD.status END),
        format('invoices.id=%s', OLD.id),
        'Silme yerine iptal (ters kayıt) veya iade faturası kullanın.'
      );
    END IF;
    RETURN OLD;
  END IF;

  IF COALESCE(OLD.status, '') = 'Onayli' OR erp_fatura_finansal_kilitli(OLD) THEN
    v_eski := to_jsonb(OLD) - v_izin;
    v_yeni := to_jsonb(NEW) - v_izin;
    IF COALESCE(OLD.status, '') = 'Onayli' AND NEW.status IS DISTINCT FROM OLD.status THEN
      v_eski := v_eski - 'status';
      v_yeni := v_yeni - 'status';
    END IF;
    IF v_eski IS DISTINCT FROM v_yeni THEN
      PERFORM erp_belge_kilit_hata(
        format('Fatura %s onaylı; ticari ve mali alanlar değiştirilemez.', OLD.invoice_no),
        format('invoices.id=%s', OLD.id),
        'Yalnız ödeme ve e-belge durum alanları güncellenebilir.'
      );
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

UPDATE receipts_payments r
SET document_date = i.invoice_date
FROM invoices i
WHERE r.invoice_id = i.id
  AND i.invoice_date IS NOT NULL
  AND r.document_date < i.invoice_date;

UPDATE invoices i
SET due_date = COALESCE(i.invoice_date, CURRENT_DATE) + COALESCE(pt.due_days, i.payment_due_days, i.due_days, 0)
FROM payment_terms pt
WHERE i.due_date IS NULL
  AND pt.term_code = i.payment_term_code;

UPDATE invoices
SET due_date = COALESCE(invoice_date, CURRENT_DATE) + COALESCE(payment_due_days, due_days, 0)
WHERE due_date IS NULL;
