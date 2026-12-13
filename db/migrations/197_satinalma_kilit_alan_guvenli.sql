-- Mal kabul güncellemesinde "record new has no field partner_id" hatasını giderir.
-- PL/pgSQL, TG_TABLE_NAME ile ayrılmış olsa bile NEW.<alan> başvurusunu ifade çözümlenirken doğrular;
-- alanı olmayan tabloda (goods_receipts) tetikleyici bu yüzden düşüyordu. Alanlar jsonb üzerinden okunur.

CREATE OR REPLACE FUNCTION trg_satinalma_belge_kilit() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  yeni jsonb;
  eski jsonb;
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
    yeni := to_jsonb(NEW);
    eski := to_jsonb(OLD);
    IF TG_TABLE_NAME = 'purchase_orders' AND NEW.status IS NOT DISTINCT FROM OLD.status AND (
         (yeni->>'partner_id') IS DISTINCT FROM (eski->>'partner_id')
         OR (yeni->>'total_amount') IS DISTINCT FROM (eski->>'total_amount')
         OR (yeni->>'warehouse_id') IS DISTINCT FROM (eski->>'warehouse_id')
       ) THEN
      PERFORM erp_belge_kilit_hata(
        'Onaylı satınalma siparişinde cari, tutar veya depo değiştirilemez.',
        format('purchase_orders.id=%s', OLD.id),
        'Kritik alan değişikliği kilitlidir.'
      );
    END IF;
    IF TG_TABLE_NAME = 'goods_receipts' AND NEW.status IS NOT DISTINCT FROM OLD.status
       AND (yeni->>'warehouse_id') IS DISTINCT FROM (eski->>'warehouse_id') THEN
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
