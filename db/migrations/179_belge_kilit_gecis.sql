-- 179 Kilitli belgede durum geçişi ve onay hareket bağları güncellenebilir.

CREATE OR REPLACE FUNCTION erp_belge_kilit_guard()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  locked boolean;
  oldj jsonb;
  newj jsonb;
BEGIN
  IF erp_belge_kilit_bypass() THEN
    RETURN COALESCE(NEW, OLD);
  END IF;
  locked := COALESCE(OLD.status, '') IN ('Onayli', 'Tamamlandi', 'IrsaliyeDonustu', 'FaturayaDonustu');
  IF TG_OP = 'DELETE' THEN
    IF locked THEN
      PERFORM erp_belge_kilit_hata(
        format('%s silinemez: belge kilitli (durum: %s).', TG_TABLE_NAME, OLD.status),
        format('%s.id=%s', TG_TABLE_NAME, OLD.id),
        'Kilitli belge silinemez.'
      );
    END IF;
    RETURN OLD;
  END IF;
  IF locked AND NEW.status IS NOT DISTINCT FROM OLD.status THEN
    oldj := to_jsonb(OLD) - 'status' - 'updated_at' - 'approved_at' - 'approved_by' - 'approved_by_user_id'
      - 'source_movement_id' - 'target_movement_id' - 'item_movement_id' - 'transfer_movement_id'
      - 'stock_movement_id' - 'qc_order_id';
    newj := to_jsonb(NEW) - 'status' - 'updated_at' - 'approved_at' - 'approved_by' - 'approved_by_user_id'
      - 'source_movement_id' - 'target_movement_id' - 'item_movement_id' - 'transfer_movement_id'
      - 'stock_movement_id' - 'qc_order_id';
    IF oldj IS DISTINCT FROM newj THEN
      PERFORM erp_belge_kilit_hata(
        format('%s kilitli: onaylı veya tamamlanmış belgenin kritik alanları değiştirilemez (durum: %s).', TG_TABLE_NAME, OLD.status),
        format('%s.id=%s', TG_TABLE_NAME, OLD.id),
        'Kilitli belgede yalnız durum geçişi yapılabilir.'
      );
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
