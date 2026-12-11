-- 176 Hareket satırı seri bağları ve transfer raf kolonları.

CREATE TABLE IF NOT EXISTS stock_movement_line_serials (
  id SERIAL PRIMARY KEY,
  line_id integer NOT NULL REFERENCES stock_movement_lines(id) ON DELETE CASCADE,
  series_id integer NOT NULL REFERENCES item_serials(id),
  serial_no varchar(80),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (line_id, series_id)
);

ALTER TABLE transfer_order_lines ADD COLUMN IF NOT EXISTS bin_id integer REFERENCES warehouse_bins(id);
ALTER TABLE transfer_order_lines ADD COLUMN IF NOT EXISTS target_bin_id integer REFERENCES warehouse_bins(id);
ALTER TABLE transfer_order_lines ADD COLUMN IF NOT EXISTS target_bin_code varchar(60);

INSERT INTO units_of_measure (uom_code, uom_name, is_active)
SELECT DISTINCT c.target_uom, c.target_uom, TRUE
FROM item_uom_conversions c
WHERE c.target_uom IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM units_of_measure u WHERE u.uom_code = c.target_uom);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'item_uom_conversions_target_uom_fkey') THEN
    ALTER TABLE item_uom_conversions ADD CONSTRAINT item_uom_conversions_target_uom_fkey
      FOREIGN KEY (target_uom) REFERENCES units_of_measure(uom_code);
  END IF;
END $$;
