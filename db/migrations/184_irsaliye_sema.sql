-- 184 İrsaliye şeması: firma kapsamı, KDV, şoför alanları ve iade silme mesajı.

ALTER TABLE number_series ADD COLUMN IF NOT EXISTS company_id integer;
ALTER TABLE document_types ADD COLUMN IF NOT EXISTS company_id integer;
ALTER TABLE movement_codes ADD COLUMN IF NOT EXISTS company_id integer;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'number_series_company_id_fkey') THEN
    ALTER TABLE number_series ADD CONSTRAINT number_series_company_id_fkey
      FOREIGN KEY (company_id) REFERENCES companies(id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'document_types_company_id_fkey') THEN
    ALTER TABLE document_types ADD CONSTRAINT document_types_company_id_fkey
      FOREIGN KEY (company_id) REFERENCES companies(id);
  END IF;
END $$;

ALTER TABLE number_series DROP CONSTRAINT IF EXISTS number_series_prefix_key;
CREATE UNIQUE INDEX IF NOT EXISTS number_series_company_prefix_key
  ON number_series (COALESCE(company_id, 0), prefix)
  WHERE prefix IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS number_series_company_series_key
  ON number_series (COALESCE(company_id, 0), series_code);

ALTER TABLE vendor_delivery_note_lines ADD COLUMN IF NOT EXISTS vat_rate numeric(8,2) DEFAULT 20;
ALTER TABLE vendor_delivery_note_lines ADD COLUMN IF NOT EXISTS vat_amount numeric(18,2) DEFAULT 0;
ALTER TABLE vendor_delivery_note_lines ADD COLUMN IF NOT EXISTS discount_rate numeric(8,2) DEFAULT 0;
ALTER TABLE goods_receipt_lines ADD COLUMN IF NOT EXISTS vat_rate numeric(8,2) DEFAULT 20;
ALTER TABLE goods_receipt_lines ADD COLUMN IF NOT EXISTS vat_amount numeric(18,2) DEFAULT 0;
ALTER TABLE goods_receipt_lines ADD COLUMN IF NOT EXISTS discount_rate numeric(8,2) DEFAULT 0;

ALTER TABLE vendor_delivery_notes ADD COLUMN IF NOT EXISTS subtotal numeric(18,2) DEFAULT 0;
ALTER TABLE vendor_delivery_notes ADD COLUMN IF NOT EXISTS tax_amount numeric(18,2) DEFAULT 0;
ALTER TABLE vendor_delivery_notes ADD COLUMN IF NOT EXISTS grand_total numeric(18,2) DEFAULT 0;
ALTER TABLE goods_receipts ADD COLUMN IF NOT EXISTS subtotal numeric(18,2) DEFAULT 0;
ALTER TABLE goods_receipts ADD COLUMN IF NOT EXISTS tax_amount numeric(18,2) DEFAULT 0;
ALTER TABLE goods_receipts ADD COLUMN IF NOT EXISTS grand_total numeric(18,2) DEFAULT 0;

ALTER TABLE shipment_orders ADD COLUMN IF NOT EXISTS driver_last_name varchar(150);
ALTER TABLE shipment_orders ADD COLUMN IF NOT EXISTS driver_national_id varchar(20);
ALTER TABLE shipment_orders ADD COLUMN IF NOT EXISTS driver_mobile varchar(40);
UPDATE shipment_orders SET driver_mobile = COALESCE(driver_mobile, driver_phone) WHERE driver_mobile IS NULL;

COMMENT ON COLUMN delivery_notes.carrier IS 'Deprecated. Kaynak alan carrier_title.';
COMMENT ON COLUMN delivery_notes.carrier_company IS 'Deprecated. Kaynak alan carrier_title.';
COMMENT ON COLUMN goods_receipt_lines.accepted_flag IS 'Geriye dönük alias. Kaynak alan accepted_quantity.';
COMMENT ON COLUMN vendor_delivery_note_lines.accepted_flag IS 'Geriye dönük alias. Kaynak alan accepted_quantity.';

CREATE OR REPLACE FUNCTION trg_belge_silme_kilit() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  v_kilitli boolean := FALSE;
  v_etiket text;
  v_no text;
  v_mesaj text;
BEGIN
  IF erp_belge_kilit_bypass() THEN
    RETURN OLD;
  END IF;

  IF TG_TABLE_NAME = 'sales_orders' THEN
    v_etiket := 'Satış siparişi';
    v_no := OLD.order_no;
    v_kilitli := COALESCE(NULLIF(OLD.status, ''), 'Taslak') <> 'Taslak';
  ELSIF TG_TABLE_NAME = 'purchase_orders' THEN
    v_etiket := 'Satınalma siparişi';
    v_no := OLD.order_no;
    v_kilitli := COALESCE(NULLIF(OLD.status, ''), 'Taslak') <> 'Taslak';
  ELSIF TG_TABLE_NAME = 'goods_receipts' THEN
    v_etiket := 'Mal kabul';
    v_no := OLD.receipt_no;
    v_kilitli := OLD.item_movement_id IS NOT NULL
      OR COALESCE(NULLIF(OLD.status, ''), 'Taslak') <> 'Taslak';
  ELSIF TG_TABLE_NAME = 'delivery_notes' THEN
    v_etiket := 'İrsaliye';
    v_no := OLD.delivery_note_no;
    v_kilitli := OLD.item_movement_id IS NOT NULL
      OR COALESCE(OLD.status, '') IN ('Onayli', 'FaturayaDonustu', 'Kapali')
      OR COALESCE(OLD.e_document_status, '') IN ('Kuyrukta', 'Gonderildi');
  ELSIF TG_TABLE_NAME = 'production_orders' THEN
    v_etiket := 'Üretim emri';
    v_no := OLD.order_no;
    v_kilitli := COALESCE(OLD.status, '') IN ('Uretimde', 'Kapali', 'Iptal')
      OR COALESCE(OLD.is_started, FALSE)
      OR COALESCE(OLD.is_approved, FALSE)
      OR COALESCE(OLD.produced_quantity, 0) > 0;
  END IF;

  IF v_kilitli THEN
    IF TG_TABLE_NAME = 'delivery_notes' AND COALESCE((to_jsonb(OLD)->>'is_return')::boolean, FALSE) THEN
      v_mesaj := format('İrsaliye %s silinemez: iade stok girişi yapılmış onaylı belge değiştirilemez/silinemez.', v_no);
    ELSE
      v_mesaj := format('%s %s silinemez: belge onaylı, işlenmiş veya kapalı (durum: %s).', v_etiket, v_no, COALESCE(OLD.status, '-'));
    END IF;
    PERFORM erp_belge_kilit_hata(
      v_mesaj,
      format('%s.id=%s', TG_TABLE_NAME, OLD.id),
      'Silme yerine iptal veya iade akışını kullanın.'
    );
  END IF;
  RETURN OLD;
END;
$$;

UPDATE delivery_notes
SET scenario = 'TEMELIRSALIYE'
WHERE scenario = 'TICARIIRSALIYE';
