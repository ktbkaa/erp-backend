ALTER TABLE shipment_order_lines DROP COLUMN IF EXISTS region;
ALTER TABLE shipment_order_lines DROP COLUMN IF EXISTS project_code;
ALTER TABLE shipment_orders DROP COLUMN IF EXISTS region;
