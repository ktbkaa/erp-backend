-- İade irsaliyesi silme mesajı diğer belge silmelerinde is_return alanına bakmaz.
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
