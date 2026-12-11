-- 177 Bilinmeyen ölçü birimini FK öncesinde kaydet. Mevcut yazımlar serbest kod kullanabiliyor.

CREATE OR REPLACE FUNCTION erp_register_uom()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  code text;
BEGIN
  code := NULLIF(btrim(COALESCE(NEW.uom_code, '')), '');
  IF code IS NOT NULL AND NOT EXISTS (SELECT 1 FROM units_of_measure WHERE uom_code = code) THEN
    INSERT INTO units_of_measure (uom_code, uom_name, is_active)
    VALUES (code, code, TRUE)
    ON CONFLICT (uom_code) DO NOTHING;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_items_uom ON items;
CREATE TRIGGER trg_items_uom BEFORE INSERT OR UPDATE OF uom_code ON items
FOR EACH ROW EXECUTE FUNCTION erp_register_uom();

DROP TRIGGER IF EXISTS trg_sml_uom ON stock_movement_lines;
CREATE TRIGGER trg_sml_uom BEFORE INSERT OR UPDATE OF uom_code ON stock_movement_lines
FOR EACH ROW EXECUTE FUNCTION erp_register_uom();

DROP TRIGGER IF EXISTS trg_icl_uom ON inventory_count_lines;
CREATE TRIGGER trg_icl_uom BEFORE INSERT OR UPDATE OF uom_code ON inventory_count_lines
FOR EACH ROW EXECUTE FUNCTION erp_register_uom();

DROP TRIGGER IF EXISTS trg_iuc_uom ON item_uom_conversions;
CREATE TRIGGER trg_iuc_uom BEFORE INSERT OR UPDATE OF uom_code ON item_uom_conversions
FOR EACH ROW EXECUTE FUNCTION erp_register_uom();

DROP TRIGGER IF EXISTS trg_ib_uom ON item_barcodes;
CREATE TRIGGER trg_ib_uom BEFORE INSERT OR UPDATE OF uom_code ON item_barcodes
FOR EACH ROW EXECUTE FUNCTION erp_register_uom();

DROP TRIGGER IF EXISTS trg_ir_uom ON item_reservations;
CREATE TRIGGER trg_ir_uom BEFORE INSERT OR UPDATE OF uom_code ON item_reservations
FOR EACH ROW EXECUTE FUNCTION erp_register_uom();

CREATE OR REPLACE FUNCTION erp_register_target_uom()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  code text;
BEGIN
  code := NULLIF(btrim(COALESCE(NEW.target_uom, '')), '');
  IF code IS NOT NULL AND NOT EXISTS (SELECT 1 FROM units_of_measure WHERE uom_code = code) THEN
    INSERT INTO units_of_measure (uom_code, uom_name, is_active)
    VALUES (code, code, TRUE)
    ON CONFLICT (uom_code) DO NOTHING;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_iuc_target_uom ON item_uom_conversions;
CREATE TRIGGER trg_iuc_target_uom BEFORE INSERT OR UPDATE OF target_uom ON item_uom_conversions
FOR EACH ROW EXECUTE FUNCTION erp_register_target_uom();
