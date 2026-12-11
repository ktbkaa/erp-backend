-- 174 geri alma. Miktar hassasiyeti numeric(18,6) olarak kalır; daraltma veri kaybettirir.

ALTER TABLE production_plans ADD COLUMN IF NOT EXISTS is_started boolean NOT NULL DEFAULT false;
UPDATE production_plans SET is_started = (status = 'Baslatildi');

ALTER TABLE mrp_results ADD COLUMN IF NOT EXISTS open_work_order_qty numeric(18,6) NOT NULL DEFAULT 0;
UPDATE mrp_results SET open_work_order_qty = planned_production;

ALTER TABLE mrp_results DROP COLUMN IF EXISTS converted_quantity;
ALTER TABLE mrp_results DROP COLUMN IF EXISTS lot_rounding_qty;

ALTER TABLE purchase_requisitions ALTER COLUMN company_id DROP NOT NULL;

ALTER TABLE purchase_requisitions
  ALTER COLUMN created_at TYPE timestamp without time zone
  USING created_at AT TIME ZONE 'UTC';
ALTER TABLE purchase_requisitions
  ALTER COLUMN approved_at TYPE timestamp without time zone
  USING approved_at AT TIME ZONE 'UTC';
