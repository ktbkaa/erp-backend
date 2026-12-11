-- 174 MRP şema: firma zorunluluğu, timestamptz, miktar numeric(18,6),
-- mükerrer açık iş emri kolonu, plan durumu, kısmi dönüşüm.

UPDATE purchase_requisitions pr
SET company_id = p.company_id
FROM plants p
WHERE pr.company_id IS NULL AND pr.plant_id = p.id;

UPDATE purchase_requisitions
SET company_id = (SELECT MIN(id) FROM companies)
WHERE company_id IS NULL
  AND EXISTS (SELECT 1 FROM companies);

DO $$
DECLARE
  v_n integer;
BEGIN
  SELECT COUNT(*) INTO v_n FROM purchase_requisitions WHERE company_id IS NULL;
  IF v_n > 0 THEN
    RAISE EXCEPTION 'purchase_requisitions.company_id doldurulamayan satır: %', v_n;
  END IF;
END $$;

ALTER TABLE mrp_parameter_sets ALTER COLUMN company_id SET NOT NULL;
ALTER TABLE mrp_independent_requirements ALTER COLUMN company_id SET NOT NULL;
ALTER TABLE mrp_runs ALTER COLUMN company_id SET NOT NULL;
ALTER TABLE production_plans ALTER COLUMN company_id SET NOT NULL;
ALTER TABLE purchase_requisitions ALTER COLUMN company_id SET NOT NULL;

ALTER TABLE production_plans ADD COLUMN IF NOT EXISTS plant_id integer;
ALTER TABLE mrp_results ADD COLUMN IF NOT EXISTS plant_id integer;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'production_plans_plant_id_fkey') THEN
    ALTER TABLE production_plans
      ADD CONSTRAINT production_plans_plant_id_fkey FOREIGN KEY (plant_id) REFERENCES plants(id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'mrp_results_plant_id_fkey') THEN
    ALTER TABLE mrp_results
      ADD CONSTRAINT mrp_results_plant_id_fkey FOREIGN KEY (plant_id) REFERENCES plants(id);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS production_plans_plant_id_idx ON production_plans (company_id, plant_id);

-- Oturum saat dilimi UTC; saat dilimsiz değerler UTC anı olarak saklanmış kabul edilir.
DO $$
DECLARE
  rec record;
BEGIN
  FOR rec IN
    SELECT * FROM (VALUES
      ('mrp_independent_requirements', 'created_at'),
      ('mrp_runs', 'start_ts'),
      ('mrp_runs', 'end_ts'),
      ('production_plans', 'planned_start'),
      ('production_plans', 'created_at'),
      ('purchase_requisitions', 'created_at'),
      ('purchase_requisitions', 'approved_at')
    ) AS t(table_name, column_name)
  LOOP
    IF EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public'
        AND table_name = rec.table_name
        AND column_name = rec.column_name
        AND data_type = 'timestamp without time zone'
    ) THEN
      EXECUTE format(
        'ALTER TABLE %I ALTER COLUMN %I TYPE timestamptz USING %I AT TIME ZONE %L',
        rec.table_name, rec.column_name, rec.column_name, 'UTC'
      );
    END IF;
  END LOOP;
END $$;

ALTER TABLE mrp_independent_requirements ALTER COLUMN quantity TYPE numeric(18,6);
ALTER TABLE production_plans ALTER COLUMN quantity TYPE numeric(18,6);
ALTER TABLE boms ALTER COLUMN quantity TYPE numeric(18,6);
ALTER TABLE bom_lines ALTER COLUMN quantity TYPE numeric(18,6);
ALTER TABLE stock_movement_lines ALTER COLUMN quantity TYPE numeric(18,6);
ALTER TABLE purchase_requisition_lines ALTER COLUMN quantity TYPE numeric(18,6);

ALTER TABLE mrp_results ALTER COLUMN gross_requirement TYPE numeric(18,6);
ALTER TABLE mrp_results ALTER COLUMN independent_demand TYPE numeric(18,6);
ALTER TABLE mrp_results ALTER COLUMN dependent_demand TYPE numeric(18,6);
ALTER TABLE mrp_results ALTER COLUMN safety_stock TYPE numeric(18,6);
ALTER TABLE mrp_results ALTER COLUMN reorder_point TYPE numeric(18,6);
ALTER TABLE mrp_results ALTER COLUMN available_stock TYPE numeric(18,6);
ALTER TABLE mrp_results ALTER COLUMN open_purchase_qty TYPE numeric(18,6);
ALTER TABLE mrp_results ALTER COLUMN planned_production TYPE numeric(18,6);
ALTER TABLE mrp_results ALTER COLUMN net_requirement TYPE numeric(18,6);
ALTER TABLE mrp_results ALTER COLUMN suggested_quantity TYPE numeric(18,6);

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_name = 'mrp_results' AND column_name = 'open_work_order_qty'
  ) THEN
    UPDATE mrp_results
    SET planned_production = open_work_order_qty
    WHERE COALESCE(planned_production, 0) = 0
      AND COALESCE(open_work_order_qty, 0) <> 0;
    ALTER TABLE mrp_results DROP COLUMN open_work_order_qty;
  END IF;
END $$;

ALTER TABLE mrp_results ADD COLUMN IF NOT EXISTS converted_quantity numeric(18,6) NOT NULL DEFAULT 0;
ALTER TABLE mrp_results ADD COLUMN IF NOT EXISTS lot_rounding_qty numeric(18,6) NOT NULL DEFAULT 0;

UPDATE mrp_results
SET converted_quantity = suggested_quantity
WHERE COALESCE(donusturuldu, FALSE) = TRUE
  AND converted_quantity = 0;

UPDATE production_plans
SET status = CASE
  WHEN status IN ('Kapali', 'Iptal', 'Baslatildi') THEN status
  WHEN is_started THEN 'Baslatildi'
  ELSE COALESCE(status, 'Acik')
END
WHERE EXISTS (
  SELECT 1 FROM information_schema.columns
  WHERE table_name = 'production_plans' AND column_name = 'is_started'
);

DROP TRIGGER IF EXISTS trg_production_plan_status_sync ON production_plans;
DROP FUNCTION IF EXISTS erp_production_plan_status_sync();

ALTER TABLE production_plans DROP COLUMN IF EXISTS is_started;

COMMENT ON COLUMN mrp_results.converted_quantity IS 'Belgeye dönüştürülen miktar. Kalan = önerilen - converted_quantity.';
COMMENT ON COLUMN mrp_results.planned_production IS 'Açık iş emri arzı. Açık iş emri okumaları bu kolondan yapılır.';
COMMENT ON COLUMN production_plans.status IS 'Plan durumu: Acik, Baslatildi, Kapali, Iptal.';
COMMENT ON COLUMN production_plans.plant_id IS 'Üretim planı iş yeri. Liste filtresi bu kolonu kullanır.';
