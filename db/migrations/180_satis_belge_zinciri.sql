-- 180 Satış belge zinciri: iade, tahsilat, sipariş hesabı, cari firma kapsamı.

ALTER TABLE sales_order_lines ADD COLUMN IF NOT EXISTS line_type varchar(10) DEFAULT 'S';
ALTER TABLE sales_order_lines ADD COLUMN IF NOT EXISTS discount_rate_2 numeric(8,4) DEFAULT 0;
ALTER TABLE sales_order_lines ADD COLUMN IF NOT EXISTS discount_rate_3 numeric(8,4) DEFAULT 0;
ALTER TABLE sales_order_lines ADD COLUMN IF NOT EXISTS discount_amount_2 numeric(18,2) DEFAULT 0;
ALTER TABLE sales_order_lines ADD COLUMN IF NOT EXISTS discount_amount_3 numeric(18,2) DEFAULT 0;
ALTER TABLE sales_order_lines ADD COLUMN IF NOT EXISTS vat_mode varchar(20) DEFAULT 'Haric';
ALTER TABLE sales_order_lines ADD COLUMN IF NOT EXISTS uom_code varchar(20);
ALTER TABLE sales_order_lines ADD COLUMN IF NOT EXISTS region varchar(80);
ALTER TABLE sales_order_lines DROP COLUMN IF EXISTS delivered_quantity_x;

UPDATE sales_order_lines SET uom_code = COALESCE(uom_code, stock_uom) WHERE uom_code IS NULL;

ALTER TABLE sales_order_lines ALTER COLUMN quantity TYPE numeric(18,4);
ALTER TABLE sales_order_lines ALTER COLUMN shipped_quantity TYPE numeric(18,4);
ALTER TABLE sales_order_lines ALTER COLUMN delivered_quantity TYPE numeric(18,4);
ALTER TABLE sales_order_lines ALTER COLUMN invoiced_quantity TYPE numeric(18,4);
ALTER TABLE sales_order_lines ALTER COLUMN unit_price TYPE numeric(18,4);

ALTER TABLE sales_quotations ADD COLUMN IF NOT EXISTS warehouse_id integer;
ALTER TABLE sales_quotations ADD COLUMN IF NOT EXISTS rate_type varchar(20);
ALTER TABLE sales_orders ADD COLUMN IF NOT EXISTS rate_type varchar(20);
ALTER TABLE sales_orders ADD COLUMN IF NOT EXISTS region varchar(80);
ALTER TABLE shipment_orders ADD COLUMN IF NOT EXISTS public_note text;
ALTER TABLE shipment_orders ADD COLUMN IF NOT EXISTS project_code varchar(40);

ALTER TABLE receipts_payments ALTER COLUMN status SET DEFAULT 'Taslak';
ALTER TABLE receipts_payments ADD COLUMN IF NOT EXISTS company_id integer;
ALTER TABLE receipts_payments ADD COLUMN IF NOT EXISTS journal_entry_id integer;

CREATE TABLE IF NOT EXISTS payment_allocations (
  id SERIAL PRIMARY KEY,
  receipt_payment_id integer NOT NULL REFERENCES receipts_payments(id) ON DELETE CASCADE,
  invoice_id integer NOT NULL REFERENCES invoices(id),
  allocated_amount numeric(18,2) NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE partner_ledger_entries ADD COLUMN IF NOT EXISTS company_id integer;

UPDATE partner_ledger_entries h
SET company_id = i.company_id
FROM invoices i
WHERE h.company_id IS NULL
  AND h.document_type ILIKE '%FATURA%'
  AND i.id = h.document_id
  AND i.company_id IS NOT NULL;

UPDATE partner_ledger_entries h
SET company_id = p.company_id
FROM partners p
WHERE h.company_id IS NULL
  AND p.id = h.partner_id
  AND p.company_id IS NOT NULL;

UPDATE partner_ledger_entries
SET company_id = (SELECT id FROM companies ORDER BY id LIMIT 1)
WHERE company_id IS NULL;

ALTER TABLE partner_ledger_entries ALTER COLUMN company_id SET NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'partner_ledger_entries_company_id_fkey') THEN
    ALTER TABLE partner_ledger_entries
      ADD CONSTRAINT partner_ledger_entries_company_id_fkey
      FOREIGN KEY (company_id) REFERENCES companies(id);
  END IF;
END $$;

UPDATE invoices SET payment_due_days = COALESCE(NULLIF(payment_due_days, 0), due_days, payment_due_days)
WHERE due_days IS NOT NULL;
UPDATE invoices SET due_days = COALESCE(due_days, payment_due_days);
UPDATE invoices SET total_withholding = COALESCE(NULLIF(total_withholding, 0), withholding_amount, total_withholding);
UPDATE invoices SET withholding_amount = COALESCE(withholding_amount, total_withholding);
UPDATE invoices SET payable_amount = COALESCE(NULLIF(payable_amount, 0), total_amount, net_amount, payable_amount);

COMMENT ON COLUMN invoices.due_days IS 'Deprecated. Kaynak alan payment_due_days.';
COMMENT ON COLUMN invoices.withholding_amount IS 'Deprecated. Kaynak alan total_withholding.';
COMMENT ON COLUMN invoices.total_amount IS 'Belge toplamı. payable_amount ödenecek tutardır.';
COMMENT ON COLUMN delivery_notes.carrier IS 'Deprecated. Kaynak alan carrier_title.';
COMMENT ON COLUMN delivery_notes.carrier_company IS 'Deprecated. Kaynak alan carrier_title.';
COMMENT ON COLUMN delivery_notes.ship_date IS 'Sevk tarihi. actual_ship_date fiili sevk tarihidir.';

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['sales_quotations','sales_orders','shipment_orders','delivery_notes','invoices','receipts_payments']
  LOOP
    EXECUTE format('ALTER TABLE %I ADD COLUMN IF NOT EXISTS created_by_user_id integer', t);
    EXECUTE format('ALTER TABLE %I ADD COLUMN IF NOT EXISTS approved_by_user_id integer', t);
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = t || '_created_by_user_id_fkey') THEN
      EXECUTE format('ALTER TABLE %I ADD CONSTRAINT %I FOREIGN KEY (created_by_user_id) REFERENCES users(id)', t, t || '_created_by_user_id_fkey');
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = t || '_approved_by_user_id_fkey') THEN
      EXECUTE format('ALTER TABLE %I ADD CONSTRAINT %I FOREIGN KEY (approved_by_user_id) REFERENCES users(id)', t, t || '_approved_by_user_id_fkey');
    END IF;
  END LOOP;
END $$;

UPDATE invoices i SET invoice_source_id = NULL
WHERE invoice_source_id IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM invoices s WHERE s.id = i.invoice_source_id);

UPDATE sales_quotation_lines l SET warehouse_id = NULL
WHERE warehouse_id IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM warehouses w WHERE w.id = l.warehouse_id);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'invoices_invoice_source_id_fkey') THEN
    ALTER TABLE invoices ADD CONSTRAINT invoices_invoice_source_id_fkey
      FOREIGN KEY (invoice_source_id) REFERENCES invoices(id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'sales_quotation_lines_warehouse_id_fkey') THEN
    ALTER TABLE sales_quotation_lines ADD CONSTRAINT sales_quotation_lines_warehouse_id_fkey
      FOREIGN KEY (warehouse_id) REFERENCES warehouses(id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'sales_quotations_warehouse_id_fkey') THEN
    ALTER TABLE sales_quotations ADD CONSTRAINT sales_quotations_warehouse_id_fkey
      FOREIGN KEY (warehouse_id) REFERENCES warehouses(id);
  END IF;
END $$;

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['sales_quotations','sales_orders','shipment_orders','delivery_notes','invoices','receipts_payments']
  LOOP
    IF EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_name = t AND column_name = 'company_id'
    ) AND NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = t || '_company_id_sales_fkey') THEN
      EXECUTE format(
        'UPDATE %I x SET company_id = NULL WHERE company_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM companies c WHERE c.id = x.company_id)',
        t
      );
      EXECUTE format('ALTER TABLE %I ADD CONSTRAINT %I FOREIGN KEY (company_id) REFERENCES companies(id)', t, t || '_company_id_sales_fkey');
    END IF;
    IF EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_name = t AND column_name = 'plant_id'
    ) AND NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = t || '_plant_id_sales_fkey') THEN
      EXECUTE format(
        'UPDATE %I x SET plant_id = NULL WHERE plant_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM plants p WHERE p.id = x.plant_id)',
        t
      );
      EXECUTE format('ALTER TABLE %I ADD CONSTRAINT %I FOREIGN KEY (plant_id) REFERENCES plants(id)', t, t || '_plant_id_sales_fkey');
    END IF;
  END LOOP;
END $$;

UPDATE sales_orders o
SET tax_amount = x.kdv,
    grand_total = x.ara + x.kdv,
    subtotal = COALESCE(NULLIF(o.subtotal, 0), x.ara)
FROM (
  SELECT sales_order_id,
         COALESCE(SUM(COALESCE(amount_ex_tax, quantity * unit_price)), 0) AS ara,
         COALESCE(SUM(COALESCE(vat_amount, COALESCE(amount_ex_tax, quantity * unit_price) * COALESCE(vat_rate, 0) / 100)), 0) AS kdv
  FROM sales_order_lines
  GROUP BY sales_order_id
) x
WHERE o.id = x.sales_order_id
  AND COALESCE(o.tax_amount, 0) = 0;
