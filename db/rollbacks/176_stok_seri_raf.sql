ALTER TABLE item_uom_conversions DROP CONSTRAINT IF EXISTS item_uom_conversions_target_uom_fkey;
ALTER TABLE transfer_order_lines DROP COLUMN IF EXISTS target_bin_code;
ALTER TABLE transfer_order_lines DROP COLUMN IF EXISTS target_bin_id;
ALTER TABLE transfer_order_lines DROP COLUMN IF EXISTS bin_id;
DROP TABLE IF EXISTS stock_movement_line_serials;
