ALTER TABLE shipment_orders ADD COLUMN IF NOT EXISTS region varchar(80);
ALTER TABLE shipment_order_lines ADD COLUMN IF NOT EXISTS project_code varchar(40);
ALTER TABLE shipment_order_lines ADD COLUMN IF NOT EXISTS region varchar(80);
