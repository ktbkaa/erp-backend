DROP TRIGGER IF EXISTS trg_items_uom ON items;
DROP TRIGGER IF EXISTS trg_sml_uom ON stock_movement_lines;
DROP TRIGGER IF EXISTS trg_icl_uom ON inventory_count_lines;
DROP TRIGGER IF EXISTS trg_iuc_uom ON item_uom_conversions;
DROP TRIGGER IF EXISTS trg_ib_uom ON item_barcodes;
DROP TRIGGER IF EXISTS trg_ir_uom ON item_reservations;
DROP TRIGGER IF EXISTS trg_iuc_target_uom ON item_uom_conversions;
DROP FUNCTION IF EXISTS erp_register_uom();
DROP FUNCTION IF EXISTS erp_register_target_uom();
