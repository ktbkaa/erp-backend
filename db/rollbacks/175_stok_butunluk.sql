DROP TRIGGER IF EXISTS trg_stock_balance_guard ON stock_balances;
DROP FUNCTION IF EXISTS erp_stock_balance_guard();
DROP TABLE IF EXISTS stock_balances;

ALTER TABLE stock_movement_lines DROP COLUMN IF EXISTS bin_id;
ALTER TABLE inventory_count_lines DROP COLUMN IF EXISTS bin_id;
ALTER TABLE item_reservations DROP COLUMN IF EXISTS bin_id;
ALTER TABLE item_reservations DROP COLUMN IF EXISTS lot_id;
ALTER TABLE item_reservations DROP COLUMN IF EXISTS uom_code;
ALTER TABLE item_reservations DROP COLUMN IF EXISTS expiry_date;
DROP TABLE IF EXISTS warehouse_bins;

ALTER TABLE item_substitutes DROP COLUMN IF EXISTS conversion_factor;
ALTER TABLE item_substitutes DROP COLUMN IF EXISTS is_bidirectional;
ALTER TABLE movement_codes DROP COLUMN IF EXISTS company_id;
ALTER TABLE warehouses DROP COLUMN IF EXISTS allow_negative_stock;

UPDATE movement_codes SET direction = 'Giris' WHERE movement_code IN ('DUZ-01', 'SAY-01');
ALTER TABLE movement_codes DROP CONSTRAINT IF EXISTS movement_codes_direction_check;
ALTER TABLE movement_codes ADD CONSTRAINT movement_codes_direction_check
  CHECK (direction IN ('Giris', 'Cikis', 'Transfer', 'Bilgi'));
