-- Mal kabul başlığında partner_id yok; satırda warehouse_id yok. Kilit fonksiyonlarını buna göre düzelt.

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
    IF TG_TABLE_NAME = 'purchase_orders' AND NEW.status IS NOT DISTINCT FROM OLD.status AND (
         NEW.partner_id IS DISTINCT FROM OLD.partner_id
         OR NEW.total_amount IS DISTINCT FROM OLD.total_amount
         OR NEW.warehouse_id IS DISTINCT FROM OLD.warehouse_id
       ) THEN
      PERFORM erp_belge_kilit_hata(
        'Onaylı satınalma siparişinde cari, tutar veya depo değiştirilemez.',
        format('purchase_orders.id=%s', OLD.id),
        'Kritik alan değişikliği kilitlidir.'
      );
    END IF;
    IF TG_TABLE_NAME = 'goods_receipts' AND NEW.status IS NOT DISTINCT FROM OLD.status
       AND NEW.warehouse_id IS DISTINCT FROM OLD.warehouse_id THEN
      PERFORM erp_belge_kilit_hata(
        'Onaylı mal kabulde depo değiştirilemez.',
        format('goods_receipts.id=%s', OLD.id),
        'Kritik alan değişikliği kilitlidir.'
      );
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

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
       AND COALESCE(current_setting('erp.satinalma_miktar_guncelle', true), '') <> 'on' THEN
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
         OR NEW.quantity IS DISTINCT FROM OLD.quantity THEN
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
