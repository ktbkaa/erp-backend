-- 182 Satınalma şema standardı, FK, kilit ve eşleştirme tabloları.

ALTER TABLE invoices ADD COLUMN IF NOT EXISTS purchase_order_id integer;
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS agreement_id integer;
ALTER TABLE invoice_lines ADD COLUMN IF NOT EXISTS purchase_order_line_id integer;
ALTER TABLE invoice_lines ADD COLUMN IF NOT EXISTS goods_receipt_line_id integer;
ALTER TABLE purchase_orders ADD COLUMN IF NOT EXISTS agreement_id integer;
ALTER TABLE purchase_agreement_lines ADD COLUMN IF NOT EXISTS ordered_quantity numeric(18,4) NOT NULL DEFAULT 0;
ALTER TABLE purchase_agreement_lines ADD COLUMN IF NOT EXISTS remaining_quantity numeric(18,4);
ALTER TABLE qc_orders ADD COLUMN IF NOT EXISTS incoming_inspection_id integer;

UPDATE purchase_agreement_lines
SET remaining_quantity = COALESCE(quantity, 0) - COALESCE(ordered_quantity, 0)
WHERE remaining_quantity IS NULL;

UPDATE invoices SET purchase_order_id = sales_order_id
WHERE purchase_order_id IS NULL
  AND sales_order_id IS NOT NULL
  AND invoice_type ILIKE '%Alis%'
  AND EXISTS (SELECT 1 FROM purchase_orders po WHERE po.id = invoices.sales_order_id);

UPDATE invoices SET purchase_order_id = NULL
WHERE purchase_order_id IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM purchase_orders po WHERE po.id = invoices.purchase_order_id);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'invoices_purchase_order_id_fkey') THEN
    ALTER TABLE invoices ADD CONSTRAINT invoices_purchase_order_id_fkey
      FOREIGN KEY (purchase_order_id) REFERENCES purchase_orders(id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'invoices_agreement_id_fkey') THEN
    ALTER TABLE invoices ADD CONSTRAINT invoices_agreement_id_fkey
      FOREIGN KEY (agreement_id) REFERENCES purchase_agreements(id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'invoice_lines_purchase_order_line_id_fkey') THEN
    ALTER TABLE invoice_lines ADD CONSTRAINT invoice_lines_purchase_order_line_id_fkey
      FOREIGN KEY (purchase_order_line_id) REFERENCES purchase_order_lines(id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'invoice_lines_goods_receipt_line_id_fkey') THEN
    ALTER TABLE invoice_lines ADD CONSTRAINT invoice_lines_goods_receipt_line_id_fkey
      FOREIGN KEY (goods_receipt_line_id) REFERENCES goods_receipt_lines(id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'purchase_orders_agreement_id_fkey') THEN
    ALTER TABLE purchase_orders ADD CONSTRAINT purchase_orders_agreement_id_fkey
      FOREIGN KEY (agreement_id) REFERENCES purchase_agreements(id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'qc_orders_incoming_inspection_id_fkey') THEN
    ALTER TABLE qc_orders ADD CONSTRAINT qc_orders_incoming_inspection_id_fkey
      FOREIGN KEY (incoming_inspection_id) REFERENCES incoming_inspections(id);
  END IF;
END $$;

ALTER TABLE purchase_quotations ADD COLUMN IF NOT EXISTS payment_term_code varchar(80);
ALTER TABLE purchase_quotations ADD COLUMN IF NOT EXISTS delivery_term_code varchar(30);
ALTER TABLE purchase_quotations ADD COLUMN IF NOT EXISTS rate_type varchar(40);
ALTER TABLE purchase_quotations ADD COLUMN IF NOT EXISTS public_note text;
ALTER TABLE purchase_quotations ADD COLUMN IF NOT EXISTS internal_note text;
ALTER TABLE purchase_quotations ADD COLUMN IF NOT EXISTS subtotal numeric(18,2) DEFAULT 0;
ALTER TABLE purchase_quotations ADD COLUMN IF NOT EXISTS tax_amount numeric(18,2) DEFAULT 0;
ALTER TABLE purchase_quotations ADD COLUMN IF NOT EXISTS grand_total numeric(18,2) DEFAULT 0;

ALTER TABLE purchase_quotation_lines ADD COLUMN IF NOT EXISTS line_no integer DEFAULT 1;
ALTER TABLE purchase_quotation_lines ADD COLUMN IF NOT EXISTS line_type varchar(10) DEFAULT 'S';
ALTER TABLE purchase_quotation_lines ADD COLUMN IF NOT EXISTS discount_rate numeric(8,2) DEFAULT 0;
ALTER TABLE purchase_quotation_lines ADD COLUMN IF NOT EXISTS discount_rate_2 numeric(8,2) DEFAULT 0;
ALTER TABLE purchase_quotation_lines ADD COLUMN IF NOT EXISTS discount_rate_3 numeric(8,2) DEFAULT 0;
ALTER TABLE purchase_quotation_lines ADD COLUMN IF NOT EXISTS vat_rate numeric(8,2) DEFAULT 20;
ALTER TABLE purchase_quotation_lines ADD COLUMN IF NOT EXISTS vat_mode varchar(20) DEFAULT 'Haric';
ALTER TABLE purchase_quotation_lines ADD COLUMN IF NOT EXISTS delivery_date date;
ALTER TABLE purchase_quotation_lines ADD COLUMN IF NOT EXISTS project_code varchar(40);
ALTER TABLE purchase_quotation_lines ADD COLUMN IF NOT EXISTS region varchar(80);
ALTER TABLE purchase_quotation_lines ADD COLUMN IF NOT EXISTS line_description text;

ALTER TABLE goods_receipt_lines DROP COLUMN IF EXISTS accepted_flag;
ALTER TABLE vendor_delivery_note_lines DROP COLUMN IF EXISTS accepted_flag;

DO $$
DECLARE
  t text;
  c record;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'purchase_requisition_lines', 'rfq_lines', 'purchase_quotation_lines',
    'purchase_agreement_lines', 'purchase_order_lines', 'vendor_delivery_note_lines',
    'goods_receipt_lines', 'incoming_inspection_lines', 'invoice_lines'
  ]
  LOOP
    FOR c IN
      SELECT column_name
      FROM information_schema.columns
      WHERE table_schema = current_schema()
        AND table_name = t
        AND data_type = 'numeric'
        AND (
          column_name = 'quantity'
          OR column_name LIKE '%\_quantity' ESCAPE '\'
          OR column_name LIKE '%\_qty' ESCAPE '\'
        )
    LOOP
      EXECUTE format('ALTER TABLE %I ALTER COLUMN %I TYPE numeric(18,4)', t, c.column_name);
    END LOOP;
    FOR c IN
      SELECT column_name
      FROM information_schema.columns
      WHERE table_schema = current_schema()
        AND table_name = t
        AND data_type = 'numeric'
        AND column_name IN ('unit_price', 'estimated_unit_price', 'net_unit_price')
    LOOP
      EXECUTE format('ALTER TABLE %I ALTER COLUMN %I TYPE numeric(18,6)', t, c.column_name);
    END LOOP;
  END LOOP;
END $$;

ALTER TABLE goods_receipt_lines ADD COLUMN IF NOT EXISTS accepted_flag numeric(18,4)
  GENERATED ALWAYS AS (accepted_quantity) STORED;
ALTER TABLE vendor_delivery_note_lines ADD COLUMN IF NOT EXISTS accepted_flag numeric(18,4)
  GENERATED ALWAYS AS (accepted_quantity) STORED;

ALTER TABLE receipts_payments ADD COLUMN IF NOT EXISTS company_id integer;
UPDATE receipts_payments rp
SET company_id = p.company_id
FROM partners p
WHERE rp.company_id IS NULL AND p.id = rp.partner_id AND p.company_id IS NOT NULL;
UPDATE receipts_payments rp
SET company_id = i.company_id
FROM invoices i
WHERE rp.company_id IS NULL AND i.id = rp.invoice_id AND i.company_id IS NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'receipts_payments_company_id_fkey') THEN
    ALTER TABLE receipts_payments ADD CONSTRAINT receipts_payments_company_id_fkey
      FOREIGN KEY (company_id) REFERENCES companies(id);
  END IF;
END $$;

DELETE FROM invoice_matches a
USING invoice_matches b
WHERE a.invoice_id = b.invoice_id AND a.id > b.id;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'invoice_matches_invoice_id_key') THEN
    ALTER TABLE invoice_matches ADD CONSTRAINT invoice_matches_invoice_id_key UNIQUE (invoice_id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'invoices_status_check') THEN
    ALTER TABLE invoices ADD CONSTRAINT invoices_status_check
      CHECK (status IS NULL OR status IN ('Taslak', 'Onayli', 'Iptal', 'Kapali', 'OnayBekliyor', 'FaturayaDonustu'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'invoices_invoice_type_check') THEN
    ALTER TABLE invoices ADD CONSTRAINT invoices_invoice_type_check
      CHECK (invoice_type IS NULL OR invoice_type IN ('Satis', 'Alis', 'SatisIade', 'AlisIade', 'Iade'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'invoices_invoice_category_check') THEN
    ALTER TABLE invoices ADD CONSTRAINT invoices_invoice_category_check
      CHECK (invoice_category IS NULL OR invoice_category IN ('SATIS', 'ALIS', 'IADE', 'SATIS_IADE', 'ALIS_IADE'));
  END IF;
END $$;

ALTER TABLE companies ADD COLUMN IF NOT EXISTS three_way_price_tolerance_pct numeric(8,4) DEFAULT 0;
ALTER TABLE companies ADD COLUMN IF NOT EXISTS three_way_qty_tolerance_pct numeric(8,4) DEFAULT 0;

CREATE TABLE IF NOT EXISTS rfq_suppliers (
  id SERIAL PRIMARY KEY,
  rfq_id integer NOT NULL REFERENCES rfqs(id) ON DELETE CASCADE,
  partner_id integer NOT NULL REFERENCES partners(id),
  sent_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (rfq_id, partner_id)
);

CREATE TABLE IF NOT EXISTS invoice_match_lines (
  id SERIAL PRIMARY KEY,
  invoice_match_id integer NOT NULL REFERENCES invoice_matches(id) ON DELETE CASCADE,
  invoice_line_id integer REFERENCES invoice_lines(id),
  item_id integer,
  invoice_quantity numeric(18,4),
  compared_quantity numeric(18,4),
  quantity_variance numeric(18,4),
  invoice_unit_price numeric(18,6),
  order_unit_price numeric(18,6),
  price_variance numeric(18,2),
  result varchar(30),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE OR REPLACE FUNCTION trg_satinalma_belge_kilit() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF erp_belge_kilit_bypass() THEN
    RETURN COALESCE(NEW, OLD);
  END IF;
  IF TG_OP = 'DELETE' THEN
    IF COALESCE(NULLIF(OLD.status, ''), 'Taslak') IN ('Onayli', 'KismiTeslim', 'Kapali') THEN
      PERFORM erp_belge_kilit_hata(
        format('%s silinemez: belge durumu %s.', TG_TABLE_NAME, OLD.status),
        format('%s.id=%s', TG_TABLE_NAME, OLD.id),
        'Onaylı belge silinemez.'
      );
    END IF;
    RETURN OLD;
  END IF;
  IF COALESCE(NULLIF(OLD.status, ''), 'Taslak') IN ('Onayli', 'KismiTeslim', 'Kapali') THEN
    IF NEW.partner_id IS DISTINCT FROM OLD.partner_id
       OR NEW.status IS DISTINCT FROM OLD.status AND NEW.status NOT IN ('Onayli', 'KismiTeslim', 'Kapali', 'Iptal')
    THEN
      PERFORM erp_belge_kilit_hata(
        format('%s onaylı; cari alanı doğrudan değiştirilemez.', TG_TABLE_NAME),
        format('%s.id=%s', TG_TABLE_NAME, OLD.id),
        'Kritik alan değişikliği kilitlidir.'
      );
    END IF;
    IF TG_TABLE_NAME = 'purchase_orders' AND (
         NEW.partner_id IS DISTINCT FROM OLD.partner_id
         OR NEW.total_amount IS DISTINCT FROM OLD.total_amount
         OR NEW.warehouse_id IS DISTINCT FROM OLD.warehouse_id
       ) AND NEW.status IS NOT DISTINCT FROM OLD.status THEN
      PERFORM erp_belge_kilit_hata(
        'Onaylı satınalma siparişinde cari, tutar veya depo değiştirilemez.',
        format('purchase_orders.id=%s', OLD.id),
        'Kritik alan değişikliği kilitlidir.'
      );
    END IF;
    IF TG_TABLE_NAME = 'goods_receipts' AND (
         NEW.partner_id IS DISTINCT FROM OLD.partner_id
         OR NEW.warehouse_id IS DISTINCT FROM OLD.warehouse_id
       ) AND NEW.status IS NOT DISTINCT FROM OLD.status THEN
      PERFORM erp_belge_kilit_hata(
        'Onaylı mal kabulde cari veya depo değiştirilemez.',
        format('goods_receipts.id=%s', OLD.id),
        'Kritik alan değişikliği kilitlidir.'
      );
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_purchase_orders_silme_kilit ON purchase_orders;
DROP TRIGGER IF EXISTS trg_goods_receipts_silme_kilit ON goods_receipts;
DROP TRIGGER IF EXISTS trg_purchase_orders_belge_kilit ON purchase_orders;
DROP TRIGGER IF EXISTS trg_goods_receipts_belge_kilit ON goods_receipts;

CREATE TRIGGER trg_purchase_orders_belge_kilit
  BEFORE UPDATE OR DELETE ON purchase_orders
  FOR EACH ROW EXECUTE FUNCTION trg_satinalma_belge_kilit();
CREATE TRIGGER trg_goods_receipts_belge_kilit
  BEFORE UPDATE OR DELETE ON goods_receipts
  FOR EACH ROW EXECUTE FUNCTION trg_satinalma_belge_kilit();

CREATE OR REPLACE FUNCTION trg_satinalma_satir_kilit() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  durum text;
  siparis_id integer;
  kabul_id integer;
BEGIN
  IF erp_belge_kilit_bypass() THEN
    RETURN COALESCE(NEW, OLD);
  END IF;
  IF TG_TABLE_NAME = 'purchase_order_lines' THEN
    siparis_id := COALESCE(NEW.purchase_order_id, OLD.purchase_order_id);
    SELECT status INTO durum FROM purchase_orders WHERE id = siparis_id;
    IF COALESCE(durum, '') IN ('Onayli', 'KismiTeslim', 'Kapali')
       AND TG_OP IN ('UPDATE', 'DELETE')
       AND current_setting('erp.satinalma_miktar_guncelle', true) IS DISTINCT FROM 'on' THEN
      IF TG_OP = 'DELETE' OR NEW.item_id IS DISTINCT FROM OLD.item_id
         OR NEW.quantity IS DISTINCT FROM OLD.quantity
         OR NEW.unit_price IS DISTINCT FROM OLD.unit_price THEN
        PERFORM erp_belge_kilit_hata(
          'Onaylı satınalma sipariş kalemleri değiştirilemez.',
          format('purchase_order_lines.id=%s', OLD.id),
          'Kritik alan değişikliği kilitlidir.'
        );
      END IF;
    END IF;
  ELSIF TG_TABLE_NAME = 'goods_receipt_lines' THEN
    kabul_id := COALESCE(NEW.receipt_id, OLD.receipt_id);
    SELECT status INTO durum FROM goods_receipts WHERE id = kabul_id;
    IF COALESCE(durum, '') IN ('Onayli', 'KismiTeslim', 'Kapali')
       AND TG_OP IN ('UPDATE', 'DELETE') THEN
      IF TG_OP = 'DELETE' OR NEW.item_id IS DISTINCT FROM OLD.item_id
         OR NEW.quantity IS DISTINCT FROM OLD.quantity
         OR NEW.warehouse_id IS DISTINCT FROM OLD.warehouse_id THEN
        PERFORM erp_belge_kilit_hata(
          'Onaylı mal kabul kalemleri değiştirilemez.',
          format('goods_receipt_lines.id=%s', OLD.id),
          'Kritik alan değişikliği kilitlidir.'
        );
      END IF;
    END IF;
  END IF;
  RETURN COALESCE(NEW, OLD);
END;
$$;

DROP TRIGGER IF EXISTS trg_purchase_order_lines_belge_kilit ON purchase_order_lines;
DROP TRIGGER IF EXISTS trg_goods_receipt_lines_belge_kilit ON goods_receipt_lines;
CREATE TRIGGER trg_purchase_order_lines_belge_kilit
  BEFORE UPDATE OR DELETE ON purchase_order_lines
  FOR EACH ROW EXECUTE FUNCTION trg_satinalma_satir_kilit();
CREATE TRIGGER trg_goods_receipt_lines_belge_kilit
  BEFORE UPDATE OR DELETE ON goods_receipt_lines
  FOR EACH ROW EXECUTE FUNCTION trg_satinalma_satir_kilit();

INSERT INTO gl_accounts (account_code, account_name, account_type, parent_account_code, currency_code)
SELECT v.code, v.name, 'Dogrudan', v.parent, 'TRY'
FROM (VALUES
  ('101.01.001', 'Alınan Çekler', '101'),
  ('103.01.001', 'Verilen Çekler', '103'),
  ('150.01.001', 'İlk Madde ve Malzeme', '150'),
  ('360.01.001', 'Sorumlu Sıfatıyla Ödenecek KDV', '360'),
  ('770.01.001', 'Genel Yönetim Giderleri', '770')
) AS v(code, name, parent)
WHERE NOT EXISTS (SELECT 1 FROM gl_accounts g WHERE g.account_code = v.code);

UPDATE invoices SET invoice_category = 'IADE'
WHERE invoice_type = 'AlisIade' AND COALESCE(invoice_category, 'SATIS') IN ('SATIS', 'ALIS_IADE');
