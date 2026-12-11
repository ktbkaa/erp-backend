-- 173 Üretim Faz 2–5 şema: BOM değişiklik günlüğü, kapasite/maliyet kolonları,
-- vardiya takvimi, plan satırları, MRP lot kuralı, duruş ve vardiya/operatör.

ALTER TABLE boms DROP CONSTRAINT IF EXISTS boms_qty_range_chk;
ALTER TABLE boms ADD CONSTRAINT boms_qty_range_chk
  CHECK (max_quantity IS NULL OR min_quantity IS NULL OR max_quantity >= min_quantity);

COMMENT ON COLUMN boms.min_quantity IS 'Reçetenin geçerli olduğu en küçük üretim miktarı. Stok lot takibi değildir.';
COMMENT ON COLUMN boms.max_quantity IS 'Reçetenin geçerli olduğu en büyük üretim miktarı. Stok lot takibi değildir.';

CREATE TABLE IF NOT EXISTS bom_change_logs (
  id SERIAL PRIMARY KEY,
  company_id integer NOT NULL REFERENCES companies(id),
  old_item_id integer REFERENCES items(id),
  new_item_id integer REFERENCES items(id),
  affected_bom_id integer REFERENCES boms(id),
  affected_bom_line_id integer REFERENCES bom_lines(id),
  old_quantity numeric(18,6),
  new_quantity numeric(18,6),
  reason text,
  changed_by varchar(80),
  changed_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS bom_change_logs_company_idx ON bom_change_logs (company_id, changed_at DESC);

ALTER TABLE work_centers ADD COLUMN IF NOT EXISTS setup_time_minutes numeric(18,2) NOT NULL DEFAULT 0;
ALTER TABLE work_centers ADD COLUMN IF NOT EXISTS run_time_per_unit_minutes numeric(18,4) NOT NULL DEFAULT 0;
ALTER TABLE work_centers ADD COLUMN IF NOT EXISTS parallel_machine_count integer NOT NULL DEFAULT 1;
ALTER TABLE work_centers ADD COLUMN IF NOT EXISTS labor_cost_per_hour numeric(18,2) NOT NULL DEFAULT 0;
ALTER TABLE work_centers ADD COLUMN IF NOT EXISTS machine_cost_per_hour numeric(18,2) NOT NULL DEFAULT 0;
ALTER TABLE work_centers ADD COLUMN IF NOT EXISTS overhead_cost_per_hour numeric(18,2) NOT NULL DEFAULT 0;
ALTER TABLE work_centers ADD COLUMN IF NOT EXISTS calendar_id integer;

ALTER TABLE routing_operations ADD COLUMN IF NOT EXISTS setup_time_minutes numeric(18,2);
ALTER TABLE routing_operations ADD COLUMN IF NOT EXISTS run_time_per_unit_minutes numeric(18,4);
ALTER TABLE routing_operations ADD COLUMN IF NOT EXISTS parallel_machine_count integer DEFAULT 1;
ALTER TABLE routing_operations ADD COLUMN IF NOT EXISTS labor_cost_per_hour numeric(18,2);
ALTER TABLE routing_operations ADD COLUMN IF NOT EXISTS machine_cost_per_hour numeric(18,2);
ALTER TABLE routing_operations ADD COLUMN IF NOT EXISTS overhead_cost_per_hour numeric(18,2);

UPDATE routing_operations
SET setup_time_minutes = COALESCE(setup_time_minutes, setup_time, 0),
    run_time_per_unit_minutes = COALESCE(run_time_per_unit_minutes, op_time, 0)
WHERE setup_time_minutes IS NULL OR run_time_per_unit_minutes IS NULL;

CREATE TABLE IF NOT EXISTS work_calendars (
  id SERIAL PRIMARY KEY,
  company_id integer NOT NULL REFERENCES companies(id),
  plant_id integer REFERENCES plants(id),
  calendar_code varchar(40) NOT NULL,
  calendar_name varchar(120) NOT NULL,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (company_id, calendar_code)
);

CREATE TABLE IF NOT EXISTS work_shifts (
  id SERIAL PRIMARY KEY,
  calendar_id integer NOT NULL REFERENCES work_calendars(id) ON DELETE CASCADE,
  company_id integer NOT NULL REFERENCES companies(id),
  shift_code varchar(40) NOT NULL,
  weekday integer NOT NULL CHECK (weekday BETWEEN 1 AND 7),
  start_time time NOT NULL,
  end_time time NOT NULL,
  capacity_minutes numeric(18,2) NOT NULL DEFAULT 480 CHECK (capacity_minutes >= 0),
  UNIQUE (calendar_id, shift_code, weekday)
);

CREATE TABLE IF NOT EXISTS work_calendar_holidays (
  id SERIAL PRIMARY KEY,
  calendar_id integer NOT NULL REFERENCES work_calendars(id) ON DELETE CASCADE,
  holiday_date date NOT NULL,
  name varchar(120),
  UNIQUE (calendar_id, holiday_date)
);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'work_centers_calendar_id_fkey') THEN
    ALTER TABLE work_centers
      ADD CONSTRAINT work_centers_calendar_id_fkey FOREIGN KEY (calendar_id) REFERENCES work_calendars(id);
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS production_cost_variances (
  id SERIAL PRIMARY KEY,
  company_id integer NOT NULL REFERENCES companies(id),
  production_order_id integer NOT NULL REFERENCES production_orders(id),
  standard_cost numeric(18,2) NOT NULL DEFAULT 0,
  actual_material_cost numeric(18,2) NOT NULL DEFAULT 0,
  actual_operation_cost numeric(18,2) NOT NULL DEFAULT 0,
  variance_amount numeric(18,2) NOT NULL DEFAULT 0,
  calculated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS production_plan_lines (
  id SERIAL PRIMARY KEY,
  plan_id integer NOT NULL REFERENCES production_plans(id) ON DELETE CASCADE,
  company_id integer NOT NULL REFERENCES companies(id),
  item_id integer NOT NULL REFERENCES items(id),
  due_date date,
  quantity numeric(18,6) NOT NULL CHECK (quantity >= 0),
  priority integer NOT NULL DEFAULT 10,
  line_status varchar(30) NOT NULL DEFAULT 'Acik',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS production_plan_lines_plan_idx ON production_plan_lines (plan_id);

INSERT INTO production_plan_lines (plan_id, company_id, item_id, due_date, quantity, priority, line_status)
SELECT p.id, p.company_id, p.item_id, p.delivery_date, p.quantity, 10, COALESCE(p.status, 'Acik')
FROM production_plans p
WHERE NOT EXISTS (SELECT 1 FROM production_plan_lines l WHERE l.plan_id = p.id);

ALTER TABLE items ADD COLUMN IF NOT EXISTS min_order_quantity numeric(18,6);

ALTER TABLE mrp_results ADD COLUMN IF NOT EXISTS lot_rule varchar(40);
ALTER TABLE mrp_results ADD COLUMN IF NOT EXISTS run_no varchar(40);

UPDATE mrp_results mr
SET run_no = r.run_no
FROM mrp_runs r
WHERE mr.run_id = r.id AND mr.run_no IS NULL;

ALTER TABLE production_receipts ADD COLUMN IF NOT EXISTS shift_id integer;
ALTER TABLE production_receipts ADD COLUMN IF NOT EXISTS operator_id integer;

CREATE TABLE IF NOT EXISTS production_downtimes (
  id SERIAL PRIMARY KEY,
  company_id integer NOT NULL REFERENCES companies(id),
  plant_id integer REFERENCES plants(id),
  production_order_id integer REFERENCES production_orders(id),
  work_center_id integer REFERENCES work_centers(id),
  shift_id integer REFERENCES work_shifts(id),
  operator_id integer,
  downtime_reason_code varchar(40),
  start_time timestamptz,
  end_time timestamptz,
  duration_minutes numeric(18,2) CHECK (duration_minutes IS NULL OR duration_minutes >= 0),
  notes text
);

UPDATE mrp_parameter_sets
SET start_date = COALESCE(start_date, NULLIF(parameters_json->>'start_date', '')::date),
    end_date = COALESCE(end_date, NULLIF(parameters_json->>'end_date', '')::date)
WHERE start_date IS NULL OR end_date IS NULL;

ALTER TABLE production_parameters ADD COLUMN IF NOT EXISTS auto_create_item_warehouse boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN production_parameters.auto_create_item_warehouse IS
  'Kapalıyken eksik stok-depo bağı onayda hata verir. Açıkken bağ oluşturulmaz; kural gereği bağ kullanıcı veya bilinçli seed ile kurulur.';
