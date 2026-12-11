-- 175 Stok bütünlüğü: bakiye özeti, raf, FK, rezervasyon ve ikame kolonları.

CREATE TABLE IF NOT EXISTS warehouse_bins (
  id SERIAL PRIMARY KEY,
  company_id integer NOT NULL REFERENCES companies(id),
  warehouse_id integer NOT NULL REFERENCES warehouses(id),
  bin_code varchar(60) NOT NULL,
  description varchar(160),
  zone_type varchar(40) NOT NULL DEFAULT 'Genel',
  is_active boolean NOT NULL DEFAULT TRUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (warehouse_id, bin_code)
);

ALTER TABLE warehouses ADD COLUMN IF NOT EXISTS allow_negative_stock boolean NOT NULL DEFAULT FALSE;

ALTER TABLE stock_movement_lines ADD COLUMN IF NOT EXISTS bin_id integer REFERENCES warehouse_bins(id);
ALTER TABLE inventory_count_lines ADD COLUMN IF NOT EXISTS bin_id integer REFERENCES warehouse_bins(id);
ALTER TABLE item_reservations ADD COLUMN IF NOT EXISTS bin_id integer REFERENCES warehouse_bins(id);
ALTER TABLE item_reservations ADD COLUMN IF NOT EXISTS lot_id integer REFERENCES item_lots(id);
ALTER TABLE item_reservations ADD COLUMN IF NOT EXISTS uom_code varchar(20);
ALTER TABLE item_reservations ADD COLUMN IF NOT EXISTS expiry_date timestamptz;
ALTER TABLE item_reservations ADD COLUMN IF NOT EXISTS description text;

ALTER TABLE item_substitutes ADD COLUMN IF NOT EXISTS conversion_factor numeric(18,6) NOT NULL DEFAULT 1;
ALTER TABLE item_substitutes ADD COLUMN IF NOT EXISTS is_bidirectional boolean NOT NULL DEFAULT FALSE;

ALTER TABLE movement_codes ADD COLUMN IF NOT EXISTS company_id integer REFERENCES companies(id);
ALTER TABLE movement_codes DROP CONSTRAINT IF EXISTS movement_codes_direction_check;
ALTER TABLE movement_codes ADD CONSTRAINT movement_codes_direction_check
  CHECK (direction IN ('Giris', 'Cikis', 'CiftYonlu', 'Transfer', 'Bilgi'));
UPDATE movement_codes SET direction = 'CiftYonlu' WHERE movement_code IN ('DUZ-01', 'SAY-01');

INSERT INTO units_of_measure (uom_code, uom_name, is_active)
SELECT DISTINCT src.uom_code, src.uom_code, TRUE
FROM (
  SELECT uom_code FROM items WHERE uom_code IS NOT NULL
  UNION SELECT uom_code FROM stock_movement_lines WHERE uom_code IS NOT NULL
  UNION SELECT uom_code FROM inventory_count_lines WHERE uom_code IS NOT NULL
  UNION SELECT uom_code FROM item_uom_conversions WHERE uom_code IS NOT NULL
  UNION SELECT target_uom FROM item_uom_conversions WHERE target_uom IS NOT NULL
  UNION SELECT uom_code FROM item_barcodes WHERE uom_code IS NOT NULL
) src
WHERE NOT EXISTS (SELECT 1 FROM units_of_measure u WHERE u.uom_code = src.uom_code);

INSERT INTO warehouse_bins (company_id, warehouse_id, bin_code, description, zone_type, is_active)
SELECT DISTINCT p.company_id, h.warehouse_id, btrim(l.bin_code), btrim(l.bin_code), 'Genel', TRUE
FROM stock_movement_lines l
JOIN stock_movements h ON h.id = l.movement_id
JOIN warehouses w ON w.id = h.warehouse_id
JOIN plants p ON p.id = w.plant_id
WHERE l.bin_code IS NOT NULL AND btrim(l.bin_code) <> ''
ON CONFLICT (warehouse_id, bin_code) DO NOTHING;

INSERT INTO warehouse_bins (company_id, warehouse_id, bin_code, description, zone_type, is_active)
SELECT DISTINCT p.company_id, c.warehouse_id, btrim(l.bin_code), btrim(l.bin_code), 'Genel', TRUE
FROM inventory_count_lines l
JOIN inventory_counts c ON c.id = l.document_id
JOIN warehouses w ON w.id = c.warehouse_id
JOIN plants p ON p.id = w.plant_id
WHERE l.bin_code IS NOT NULL AND btrim(l.bin_code) <> ''
ON CONFLICT (warehouse_id, bin_code) DO NOTHING;

UPDATE stock_movement_lines l
SET bin_id = b.id
FROM stock_movements h, warehouse_bins b
WHERE h.id = l.movement_id
  AND b.warehouse_id = h.warehouse_id
  AND b.bin_code = btrim(l.bin_code)
  AND l.bin_code IS NOT NULL
  AND l.bin_id IS NULL;

UPDATE inventory_count_lines l
SET bin_id = b.id
FROM inventory_counts c, warehouse_bins b
WHERE c.id = l.document_id
  AND b.warehouse_id = c.warehouse_id
  AND b.bin_code = btrim(l.bin_code)
  AND l.bin_code IS NOT NULL
  AND l.bin_id IS NULL;

UPDATE stock_movement_lines l
SET lot_id = p.id
FROM item_lots p
WHERE l.lot_id IS NULL
  AND l.lot_no IS NOT NULL
  AND p.item_id = l.item_id
  AND p.lot_no = l.lot_no;

UPDATE stock_movement_lines l
SET series_id = s.id
FROM item_serials s
WHERE l.series_id IS NULL
  AND l.serial_no IS NOT NULL
  AND s.item_id = l.item_id
  AND s.serial_no = l.serial_no;

CREATE TABLE IF NOT EXISTS stock_balances (
  id SERIAL PRIMARY KEY,
  company_id integer NOT NULL REFERENCES companies(id),
  warehouse_id integer NOT NULL REFERENCES warehouses(id),
  bin_id integer REFERENCES warehouse_bins(id),
  item_id integer NOT NULL REFERENCES items(id),
  lot_id integer REFERENCES item_lots(id),
  stock_status varchar(30) NOT NULL DEFAULT 'Kullanilabilir',
  quantity numeric(18,6) NOT NULL DEFAULT 0,
  reserved_quantity numeric(18,6) NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT stock_balances_reserved_nonneg CHECK (reserved_quantity >= 0),
  CONSTRAINT stock_balances_key_uq UNIQUE NULLS NOT DISTINCT
    (company_id, warehouse_id, bin_id, item_id, lot_id, stock_status)
);

INSERT INTO stock_balances (company_id, warehouse_id, bin_id, item_id, lot_id, stock_status, quantity, updated_at)
SELECT COALESCE(h.company_id, i.company_id), h.warehouse_id, l.bin_id, l.item_id, l.lot_id,
       COALESCE(l.stock_status, 'Kullanilabilir'),
       COALESCE(SUM(l.quantity * l.direction), 0),
       now()
FROM stock_movement_lines l
JOIN stock_movements h ON h.id = l.movement_id
JOIN items i ON i.id = l.item_id
WHERE COALESCE(h.company_id, i.company_id) IS NOT NULL
GROUP BY COALESCE(h.company_id, i.company_id), h.warehouse_id, l.bin_id, l.item_id, l.lot_id,
         COALESCE(l.stock_status, 'Kullanilabilir')
ON CONFLICT ON CONSTRAINT stock_balances_key_uq DO UPDATE
SET quantity = EXCLUDED.quantity, updated_at = now();

UPDATE stock_balances b
SET reserved_quantity = x.reserved
FROM (
  SELECT i.company_id, r.warehouse_id, r.item_id,
         COALESCE(SUM(r.remaining_quantity), 0)::numeric AS reserved
  FROM item_reservations r
  JOIN items i ON i.id = r.item_id
  WHERE r.status = 'Aktif' AND r.warehouse_id IS NOT NULL
  GROUP BY i.company_id, r.warehouse_id, r.item_id
) x
WHERE b.company_id = x.company_id
  AND b.warehouse_id = x.warehouse_id
  AND b.item_id = x.item_id
  AND b.lot_id IS NULL
  AND b.bin_id IS NULL
  AND b.stock_status = 'Kullanilabilir';

CREATE OR REPLACE FUNCTION erp_stock_balance_guard()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  allow_neg boolean;
BEGIN
  SELECT COALESCE(allow_negative_stock, FALSE) INTO allow_neg
  FROM warehouses WHERE id = NEW.warehouse_id;
  IF NEW.quantity < 0 AND NOT COALESCE(allow_neg, FALSE) THEN
    RAISE EXCEPTION 'Negatif stok bu depoda kapalı: warehouse_id=% item_id=%', NEW.warehouse_id, NEW.item_id
      USING ERRCODE = 'check_violation';
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_stock_balance_guard ON stock_balances;
CREATE TRIGGER trg_stock_balance_guard
BEFORE INSERT OR UPDATE ON stock_balances
FOR EACH ROW EXECUTE FUNCTION erp_stock_balance_guard();

UPDATE item_warehouses iw
SET is_default_receipt = TRUE
FROM items i
WHERE i.id = iw.item_id
  AND i.default_receipt_warehouse_id = iw.warehouse_id;

UPDATE item_warehouses iw
SET is_default_issue = TRUE
FROM items i
WHERE i.id = iw.item_id
  AND i.default_issue_warehouse_id = iw.warehouse_id;

INSERT INTO item_barcodes (item_id, barcode, uom_code, is_default)
SELECT DISTINCT ON (i.barcode) i.id, i.barcode, i.uom_code, TRUE
FROM items i
WHERE i.barcode IS NOT NULL AND btrim(i.barcode) <> ''
  AND NOT EXISTS (SELECT 1 FROM item_barcodes b WHERE b.barcode = i.barcode)
ORDER BY i.barcode, i.id;

UPDATE items i
SET barcode = b.barcode
FROM item_barcodes b
WHERE b.item_id = i.id AND b.is_default = TRUE
  AND (i.barcode IS NULL OR i.barcode <> b.barcode);

ALTER TABLE items ALTER COLUMN sales_price TYPE numeric(18,6);
ALTER TABLE items ALTER COLUMN safety_stock TYPE numeric(18,6);
ALTER TABLE items ALTER COLUMN min_stock TYPE numeric(18,6);
ALTER TABLE items ALTER COLUMN max_stock TYPE numeric(18,6);
ALTER TABLE items ALTER COLUMN reorder_level TYPE numeric(18,6);
ALTER TABLE items ALTER COLUMN fixed_order_quantity TYPE numeric(18,6);
ALTER TABLE item_company_params ALTER COLUMN sales_price TYPE numeric(18,6);
ALTER TABLE item_company_params ALTER COLUMN safety_stock TYPE numeric(18,6);
ALTER TABLE item_company_params ALTER COLUMN min_stock TYPE numeric(18,6);
ALTER TABLE item_company_params ALTER COLUMN max_stock TYPE numeric(18,6);
ALTER TABLE item_company_params ALTER COLUMN reorder_level TYPE numeric(18,6);
ALTER TABLE item_company_params ALTER COLUMN fixed_order_quantity TYPE numeric(18,6);
ALTER TABLE item_reservations ALTER COLUMN quantity TYPE numeric(18,6);
ALTER TABLE item_reservations ALTER COLUMN remaining_quantity TYPE numeric(18,6);
-- system_quantity / counted_quantity, üretilmiş variance_quantity tarafından kullanıldığı için tip değişimi atlanır.

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'items_uom_code_fkey') THEN
    ALTER TABLE items ADD CONSTRAINT items_uom_code_fkey
      FOREIGN KEY (uom_code) REFERENCES units_of_measure(uom_code);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'stock_movement_lines_uom_code_fkey') THEN
    ALTER TABLE stock_movement_lines ADD CONSTRAINT stock_movement_lines_uom_code_fkey
      FOREIGN KEY (uom_code) REFERENCES units_of_measure(uom_code);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'inventory_count_lines_uom_code_fkey') THEN
    ALTER TABLE inventory_count_lines ADD CONSTRAINT inventory_count_lines_uom_code_fkey
      FOREIGN KEY (uom_code) REFERENCES units_of_measure(uom_code);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'item_uom_conversions_uom_code_fkey') THEN
    ALTER TABLE item_uom_conversions ADD CONSTRAINT item_uom_conversions_uom_code_fkey
      FOREIGN KEY (uom_code) REFERENCES units_of_measure(uom_code);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'item_barcodes_uom_code_fkey') THEN
    ALTER TABLE item_barcodes ADD CONSTRAINT item_barcodes_uom_code_fkey
      FOREIGN KEY (uom_code) REFERENCES units_of_measure(uom_code);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'item_reservations_uom_code_fkey') THEN
    ALTER TABLE item_reservations ADD CONSTRAINT item_reservations_uom_code_fkey
      FOREIGN KEY (uom_code) REFERENCES units_of_measure(uom_code);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'items_class_code_fkey') THEN
    ALTER TABLE items ADD CONSTRAINT items_class_code_fkey
      FOREIGN KEY (class_code) REFERENCES item_classes(class_code);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'inventory_counts_movement_id_fkey') THEN
    ALTER TABLE inventory_counts ADD CONSTRAINT inventory_counts_movement_id_fkey
      FOREIGN KEY (movement_id) REFERENCES stock_movements(id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'inventory_count_lines_lot_id_fkey') THEN
    ALTER TABLE inventory_count_lines ADD CONSTRAINT inventory_count_lines_lot_id_fkey
      FOREIGN KEY (lot_id) REFERENCES item_lots(id);
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS item_uom_conversions_item_uom_uidx
  ON item_uom_conversions (item_id, uom_code);
CREATE UNIQUE INDEX IF NOT EXISTS item_languages_item_lang_uidx
  ON item_languages (item_id, language_code);

COMMENT ON COLUMN stock_movement_lines.lot_no IS 'Tarihsel parti numarası anlık görüntüsü. Esas bağ lot_id.';
COMMENT ON COLUMN stock_movement_lines.serial_no IS 'Tarihsel seri numarası anlık görüntüsü. Esas bağ series_id.';
COMMENT ON COLUMN items.default_receipt_warehouse_id IS 'Uyumluluk kolonu. Varsayılan giriş deposu item_warehouses.is_default_receipt ile yönetilir.';
COMMENT ON COLUMN items.default_issue_warehouse_id IS 'Uyumluluk kolonu. Varsayılan çıkış deposu item_warehouses.is_default_issue ile yönetilir.';
COMMENT ON TABLE stock_balances IS 'Anlık stok bakiyesi. Hareket motoru satırı FOR UPDATE ile kilitler.';
