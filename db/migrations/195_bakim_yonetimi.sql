-- 195 Bakım yönetimi (MNT): mevcut maintenance_orders genişletilir, tanımlar eklenir.

ALTER TABLE maintenance_orders ADD COLUMN IF NOT EXISTS roof_id integer;
ALTER TABLE maintenance_orders ADD COLUMN IF NOT EXISTS location_id integer;
ALTER TABLE maintenance_orders ADD COLUMN IF NOT EXISTS equipment_id integer;
ALTER TABLE maintenance_orders ADD COLUMN IF NOT EXISTS order_type_id integer;
ALTER TABLE maintenance_orders ADD COLUMN IF NOT EXISTS document_date date;
ALTER TABLE maintenance_orders ADD COLUMN IF NOT EXISTS team_id integer;
ALTER TABLE maintenance_orders ADD COLUMN IF NOT EXISTS close_reason varchar(240);
ALTER TABLE maintenance_orders ADD COLUMN IF NOT EXISTS planned_start timestamptz;
ALTER TABLE maintenance_orders ADD COLUMN IF NOT EXISTS planned_end timestamptz;
ALTER TABLE maintenance_orders ADD COLUMN IF NOT EXISTS actual_start timestamptz;
ALTER TABLE maintenance_orders ADD COLUMN IF NOT EXISTS actual_end timestamptz;
ALTER TABLE maintenance_orders ADD COLUMN IF NOT EXISTS fault_id integer;
ALTER TABLE maintenance_orders ADD COLUMN IF NOT EXISTS periodic_plan_id integer;
ALTER TABLE maintenance_orders ADD COLUMN IF NOT EXISTS predictive_id integer;
ALTER TABLE maintenance_orders ADD COLUMN IF NOT EXISTS cycle_key varchar(80);
ALTER TABLE maintenance_orders ADD COLUMN IF NOT EXISTS source_kind varchar(40);
ALTER TABLE maintenance_orders ADD COLUMN IF NOT EXISTS early_trigger boolean NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS mnt_number_counters (
  id serial PRIMARY KEY,
  company_id integer NOT NULL REFERENCES companies(id),
  scope_key varchar(80) NOT NULL,
  last_number integer NOT NULL DEFAULT 0,
  UNIQUE (company_id, scope_key)
);

CREATE TABLE IF NOT EXISTS mnt_roofs (
  id serial PRIMARY KEY,
  company_id integer NOT NULL REFERENCES companies(id),
  plant_id integer REFERENCES plants(id),
  roof_code varchar(40) NOT NULL,
  roof_name varchar(160) NOT NULL,
  description text,
  is_active boolean NOT NULL DEFAULT true,
  created_by varchar(80),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (company_id, roof_code)
);

CREATE TABLE IF NOT EXISTS mnt_teams (
  id serial PRIMARY KEY,
  company_id integer NOT NULL REFERENCES companies(id),
  roof_id integer REFERENCES mnt_roofs(id),
  team_code varchar(40) NOT NULL,
  team_name varchar(160) NOT NULL,
  description text,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (company_id, team_code)
);

CREATE TABLE IF NOT EXISTS mnt_team_members (
  id serial PRIMARY KEY,
  company_id integer NOT NULL REFERENCES companies(id),
  team_id integer NOT NULL REFERENCES mnt_teams(id) ON DELETE CASCADE,
  employee_id integer NOT NULL REFERENCES hr_employees(id),
  duty_name varchar(120),
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (team_id, employee_id)
);

CREATE TABLE IF NOT EXISTS mnt_location_types (
  id serial PRIMARY KEY,
  company_id integer NOT NULL REFERENCES companies(id),
  type_code varchar(40) NOT NULL,
  type_name varchar(160) NOT NULL,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (company_id, type_code)
);

CREATE TABLE IF NOT EXISTS mnt_locations (
  id serial PRIMARY KEY,
  company_id integer NOT NULL REFERENCES companies(id),
  plant_id integer REFERENCES plants(id),
  location_code varchar(40) NOT NULL,
  location_name varchar(160) NOT NULL,
  location_type_id integer REFERENCES mnt_location_types(id),
  address1 varchar(200),
  address2 varchar(200),
  country_id integer REFERENCES countries(id),
  city_id integer REFERENCES cities(id),
  district_id integer REFERENCES districts(id),
  latitude numeric(12,7),
  longitude numeric(12,7),
  description text,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (company_id, location_code)
);

CREATE TABLE IF NOT EXISTS mnt_roof_locations (
  id serial PRIMARY KEY,
  company_id integer NOT NULL REFERENCES companies(id),
  plant_id integer REFERENCES plants(id),
  roof_id integer NOT NULL REFERENCES mnt_roofs(id),
  location_id integer REFERENCES mnt_locations(id),
  group_code varchar(40) NOT NULL,
  group_name varchar(160) NOT NULL,
  work_kind varchar(80),
  address text,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (company_id, roof_id, group_code)
);

CREATE TABLE IF NOT EXISTS mnt_equipment_types (
  id serial PRIMARY KEY,
  company_id integer NOT NULL REFERENCES companies(id),
  type_code varchar(8) NOT NULL,
  type_name varchar(160) NOT NULL,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (company_id, type_code)
);

CREATE TABLE IF NOT EXISTS mnt_equipment (
  id serial PRIMARY KEY,
  company_id integer NOT NULL REFERENCES companies(id),
  plant_id integer REFERENCES plants(id),
  equipment_type_id integer REFERENCES mnt_equipment_types(id),
  equipment_code varchar(40) NOT NULL,
  equipment_name varchar(160) NOT NULL,
  serial_no varchar(80),
  warranty_start date,
  warranty_end date,
  item_id integer REFERENCES items(id),
  work_station_id integer REFERENCES work_stations(id),
  description text,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (company_id, equipment_code)
);

CREATE TABLE IF NOT EXISTS mnt_location_equipment (
  id serial PRIMARY KEY,
  company_id integer NOT NULL REFERENCES companies(id),
  plant_id integer REFERENCES plants(id),
  location_id integer NOT NULL REFERENCES mnt_locations(id),
  equipment_id integer NOT NULL REFERENCES mnt_equipment(id),
  roof_location_id integer REFERENCES mnt_roof_locations(id),
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (location_id, equipment_id)
);

CREATE TABLE IF NOT EXISTS mnt_location_category_defs (
  id serial PRIMARY KEY,
  company_id integer NOT NULL REFERENCES companies(id),
  field_no integer NOT NULL,
  field_code varchar(40) NOT NULL,
  field_name varchar(120) NOT NULL,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (company_id, field_code)
);

CREATE TABLE IF NOT EXISTS mnt_equipment_category_defs (
  id serial PRIMARY KEY,
  company_id integer NOT NULL REFERENCES companies(id),
  field_no integer NOT NULL,
  field_code varchar(40) NOT NULL,
  field_name varchar(120) NOT NULL,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (company_id, field_code)
);

CREATE TABLE IF NOT EXISTS mnt_location_category_values (
  id serial PRIMARY KEY,
  company_id integer NOT NULL REFERENCES companies(id),
  location_id integer NOT NULL REFERENCES mnt_locations(id) ON DELETE CASCADE,
  def_id integer NOT NULL REFERENCES mnt_location_category_defs(id),
  value_text varchar(200),
  UNIQUE (location_id, def_id)
);

CREATE TABLE IF NOT EXISTS mnt_equipment_category_values (
  id serial PRIMARY KEY,
  company_id integer NOT NULL REFERENCES companies(id),
  equipment_id integer NOT NULL REFERENCES mnt_equipment(id) ON DELETE CASCADE,
  def_id integer NOT NULL REFERENCES mnt_equipment_category_defs(id),
  value_text varchar(200),
  UNIQUE (equipment_id, def_id)
);

CREATE TABLE IF NOT EXISTS mnt_measurements (
  id serial PRIMARY KEY,
  company_id integer NOT NULL REFERENCES companies(id),
  roof_id integer REFERENCES mnt_roofs(id),
  measure_code varchar(40) NOT NULL,
  measure_name varchar(160) NOT NULL,
  description text,
  measure_type varchar(30) NOT NULL,
  unit_id integer REFERENCES units_of_measure(id),
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (company_id, measure_code),
  CHECK (measure_type IN ('ARTAN_DEGER', 'OLCULEN_DEGER', 'NITELIK'))
);

CREATE TABLE IF NOT EXISTS mnt_devices (
  id serial PRIMARY KEY,
  company_id integer NOT NULL REFERENCES companies(id),
  roof_id integer REFERENCES mnt_roofs(id),
  location_id integer REFERENCES mnt_locations(id),
  equipment_id integer REFERENCES mnt_equipment(id),
  measure_id integer REFERENCES mnt_measurements(id),
  device_code varchar(80) NOT NULL,
  device_name varchar(160) NOT NULL,
  api_key_hash varchar(128) NOT NULL,
  protocol varchar(30) NOT NULL DEFAULT 'HTTP',
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (company_id, device_code)
);

CREATE TABLE IF NOT EXISTS mnt_measurement_readings (
  id serial PRIMARY KEY,
  company_id integer NOT NULL REFERENCES companies(id),
  measure_id integer NOT NULL REFERENCES mnt_measurements(id),
  equipment_id integer REFERENCES mnt_equipment(id),
  device_id integer REFERENCES mnt_devices(id),
  reading_at timestamptz NOT NULL DEFAULT now(),
  numeric_value numeric(18,4),
  text_value varchar(80),
  unit_id integer REFERENCES units_of_measure(id),
  source_kind varchar(30) NOT NULL DEFAULT 'MANUEL',
  source_ref varchar(120),
  idempotency_key varchar(120),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_mnt_reading_idem
  ON mnt_measurement_readings (company_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

CREATE TABLE IF NOT EXISTS mnt_order_types (
  id serial PRIMARY KEY,
  company_id integer NOT NULL REFERENCES companies(id),
  type_code varchar(40) NOT NULL,
  type_name varchar(160) NOT NULL,
  process_kind varchar(30) NOT NULL DEFAULT 'Ariza',
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (company_id, type_code)
);

CREATE TABLE IF NOT EXISTS mnt_fault_types (
  id serial PRIMARY KEY,
  company_id integer NOT NULL REFERENCES companies(id),
  type_code varchar(40) NOT NULL,
  type_name varchar(160) NOT NULL,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (company_id, type_code)
);

CREATE TABLE IF NOT EXISTS mnt_faults (
  id serial PRIMARY KEY,
  company_id integer NOT NULL REFERENCES companies(id),
  plant_id integer REFERENCES plants(id),
  roof_id integer REFERENCES mnt_roofs(id),
  location_id integer REFERENCES mnt_locations(id),
  equipment_id integer REFERENCES mnt_equipment(id),
  fault_type_id integer REFERENCES mnt_fault_types(id),
  order_type_id integer REFERENCES mnt_order_types(id),
  document_no varchar(40) NOT NULL,
  document_date date NOT NULL DEFAULT CURRENT_DATE,
  fault_start timestamptz,
  fault_end timestamptz,
  team_id integer REFERENCES mnt_teams(id),
  description text,
  maintenance_order_id integer REFERENCES maintenance_orders(id),
  batch_id integer,
  created_by varchar(80),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (company_id, document_no)
);

CREATE TABLE IF NOT EXISTS mnt_fault_batches (
  id serial PRIMARY KEY,
  company_id integer NOT NULL REFERENCES companies(id),
  plant_id integer REFERENCES plants(id),
  roof_id integer REFERENCES mnt_roofs(id),
  fault_type_id integer REFERENCES mnt_fault_types(id),
  order_type_id integer REFERENCES mnt_order_types(id),
  document_date date NOT NULL DEFAULT CURRENT_DATE,
  fault_start timestamptz,
  team_id integer REFERENCES mnt_teams(id),
  description text,
  success_count integer NOT NULL DEFAULT 0,
  fail_count integer NOT NULL DEFAULT 0,
  created_by varchar(80),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS mnt_fault_batch_lines (
  id serial PRIMARY KEY,
  company_id integer NOT NULL REFERENCES companies(id),
  batch_id integer NOT NULL REFERENCES mnt_fault_batches(id) ON DELETE CASCADE,
  location_id integer REFERENCES mnt_locations(id),
  equipment_id integer REFERENCES mnt_equipment(id),
  fault_id integer REFERENCES mnt_faults(id),
  maintenance_order_id integer REFERENCES maintenance_orders(id),
  status varchar(20) NOT NULL,
  error_text text
);

ALTER TABLE work_calendars ADD COLUMN IF NOT EXISTS work_days varchar(20) NOT NULL DEFAULT '1,2,3,4,5';
ALTER TABLE work_calendars ADD COLUMN IF NOT EXISTS holiday_rule varchar(20) NOT NULL DEFAULT 'sonraki';
ALTER TABLE work_calendars ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

CREATE TABLE IF NOT EXISTS mnt_calendar_assignments (
  id serial PRIMARY KEY,
  company_id integer NOT NULL REFERENCES companies(id),
  plant_id integer REFERENCES plants(id),
  calendar_id integer NOT NULL REFERENCES work_calendars(id),
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (company_id, plant_id, calendar_id)
);

CREATE TABLE IF NOT EXISTS mnt_periodic_plans (
  id serial PRIMARY KEY,
  company_id integer NOT NULL REFERENCES companies(id),
  plant_id integer REFERENCES plants(id),
  roof_id integer REFERENCES mnt_roofs(id),
  location_id integer REFERENCES mnt_locations(id),
  equipment_id integer REFERENCES mnt_equipment(id),
  order_type_id integer REFERENCES mnt_order_types(id),
  plan_no varchar(40) NOT NULL,
  team_id integer REFERENCES mnt_teams(id),
  calendar_id integer REFERENCES work_calendars(id),
  last_order_date date,
  next_order_date date,
  order_count integer NOT NULL DEFAULT 0,
  cycle_seq integer NOT NULL DEFAULT 1,
  last_cycle_key varchar(80),
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (company_id, plan_no)
);

CREATE TABLE IF NOT EXISTS mnt_periodic_calendar (
  id serial PRIMARY KEY,
  company_id integer NOT NULL REFERENCES companies(id),
  plan_id integer NOT NULL REFERENCES mnt_periodic_plans(id) ON DELETE CASCADE,
  cycle_value integer NOT NULL CHECK (cycle_value > 0),
  cycle_unit varchar(10) NOT NULL CHECK (cycle_unit IN ('Gun', 'Hafta', 'Ay', 'Yil')),
  last_order_date date,
  next_order_date date,
  calendar_id integer REFERENCES work_calendars(id),
  holiday_rule varchar(20) NOT NULL DEFAULT 'sonraki',
  is_active boolean NOT NULL DEFAULT true,
  UNIQUE (plan_id)
);

CREATE TABLE IF NOT EXISTS mnt_periodic_measure (
  id serial PRIMARY KEY,
  company_id integer NOT NULL REFERENCES companies(id),
  plan_id integer NOT NULL REFERENCES mnt_periodic_plans(id) ON DELETE CASCADE,
  measure_id integer NOT NULL REFERENCES mnt_measurements(id),
  measure_type varchar(30),
  cycle_value numeric(18,4) NOT NULL CHECK (cycle_value > 0),
  last_value numeric(18,4) NOT NULL DEFAULT 0,
  current_value numeric(18,4) NOT NULL DEFAULT 0,
  next_value numeric(18,4),
  completion_pct numeric(8,2) NOT NULL DEFAULT 0,
  is_active boolean NOT NULL DEFAULT true,
  UNIQUE (plan_id)
);

CREATE TABLE IF NOT EXISTS mnt_predictive (
  id serial PRIMARY KEY,
  company_id integer NOT NULL REFERENCES companies(id),
  plant_id integer REFERENCES plants(id),
  roof_id integer REFERENCES mnt_roofs(id),
  predictive_code varchar(40) NOT NULL,
  predictive_name varchar(160) NOT NULL,
  location_id integer REFERENCES mnt_locations(id),
  equipment_id integer REFERENCES mnt_equipment(id),
  order_type_id integer REFERENCES mnt_order_types(id),
  team_id integer REFERENCES mnt_teams(id),
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (company_id, predictive_code)
);

CREATE TABLE IF NOT EXISTS mnt_predictive_limits (
  id serial PRIMARY KEY,
  company_id integer NOT NULL REFERENCES companies(id),
  predictive_id integer NOT NULL REFERENCES mnt_predictive(id) ON DELETE CASCADE,
  measure_id integer NOT NULL REFERENCES mnt_measurements(id),
  measure_type varchar(30),
  periodic_plan_id integer REFERENCES mnt_periodic_plans(id),
  lower_limit numeric(18,4),
  upper_limit numeric(18,4),
  last_value numeric(18,4),
  last_text varchar(80),
  last_reading_at timestamptz,
  status varchar(30) NOT NULL DEFAULT 'Normal',
  action_kind varchar(20) NOT NULL DEFAULT 'UYARI',
  is_active boolean NOT NULL DEFAULT true
);

CREATE TABLE IF NOT EXISTS mnt_notes (
  id serial PRIMARY KEY,
  company_id integer NOT NULL REFERENCES companies(id),
  owner_kind varchar(30) NOT NULL,
  owner_id integer NOT NULL,
  note_text text NOT NULL,
  created_by varchar(80),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS mnt_history (
  id serial PRIMARY KEY,
  company_id integer NOT NULL REFERENCES companies(id),
  event_kind varchar(40) NOT NULL,
  entity_kind varchar(40) NOT NULL,
  entity_id integer NOT NULL,
  from_status varchar(40),
  to_status varchar(40),
  detail text,
  created_by varchar(80),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS mnt_order_labor (
  id serial PRIMARY KEY,
  company_id integer NOT NULL REFERENCES companies(id),
  order_id integer NOT NULL REFERENCES maintenance_orders(id) ON DELETE CASCADE,
  task_name varchar(160),
  description text,
  position_id integer REFERENCES hr_positions(id),
  skill_level varchar(40),
  employee_id integer REFERENCES hr_employees(id),
  person_count numeric(12,2) NOT NULL DEFAULT 1,
  work_hours numeric(12,2) NOT NULL DEFAULT 0,
  unit_price numeric(18,4) NOT NULL DEFAULT 0,
  currency_code varchar(8) NOT NULL DEFAULT 'TRY',
  exchange_rate numeric(18,6) NOT NULL DEFAULT 1,
  line_total numeric(18,4) NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS mnt_order_parts (
  id serial PRIMARY KEY,
  company_id integer NOT NULL REFERENCES companies(id),
  order_id integer NOT NULL REFERENCES maintenance_orders(id) ON DELETE CASCADE,
  task_name varchar(160),
  description text,
  warehouse_id integer REFERENCES warehouses(id),
  item_id integer REFERENCES items(id),
  quantity numeric(18,4) NOT NULL DEFAULT 0,
  uom_code varchar(20),
  lot_no varchar(80),
  revision_no varchar(40),
  brand_name varchar(80),
  attributes text,
  issued boolean NOT NULL DEFAULT false,
  movement_id integer REFERENCES stock_movements(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS mnt_order_services (
  id serial PRIMARY KEY,
  company_id integer NOT NULL REFERENCES companies(id),
  order_id integer NOT NULL REFERENCES maintenance_orders(id) ON DELETE CASCADE,
  task_name varchar(160),
  description text,
  partner_id integer REFERENCES partners(id),
  item_id integer REFERENCES items(id),
  quantity numeric(18,4) NOT NULL DEFAULT 0,
  uom_code varchar(20),
  unit_price numeric(18,4) NOT NULL DEFAULT 0,
  currency_code varchar(8) NOT NULL DEFAULT 'TRY',
  exchange_rate numeric(18,6) NOT NULL DEFAULT 1,
  line_total numeric(18,4) NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS mnt_order_tools (
  id serial PRIMARY KEY,
  company_id integer NOT NULL REFERENCES companies(id),
  order_id integer NOT NULL REFERENCES maintenance_orders(id) ON DELETE CASCADE,
  task_name varchar(160),
  description text,
  tool_name varchar(160) NOT NULL,
  work_hours numeric(12,2) NOT NULL DEFAULT 0,
  quantity numeric(18,4) NOT NULL DEFAULT 1,
  unit_price numeric(18,4) NOT NULL DEFAULT 0,
  currency_code varchar(8) NOT NULL DEFAULT 'TRY',
  exchange_rate numeric(18,6) NOT NULL DEFAULT 1,
  line_total numeric(18,4) NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_mnt_roofs_company ON mnt_roofs (company_id, is_active);
CREATE INDEX IF NOT EXISTS idx_mnt_locations_company ON mnt_locations (company_id, plant_id, is_active);
CREATE INDEX IF NOT EXISTS idx_mnt_equipment_company ON mnt_equipment (company_id, is_active);
CREATE INDEX IF NOT EXISTS idx_mnt_loc_eq ON mnt_location_equipment (location_id, equipment_id);
CREATE INDEX IF NOT EXISTS idx_mnt_readings_measure ON mnt_measurement_readings (measure_id, reading_at);
CREATE INDEX IF NOT EXISTS idx_mnt_faults_company ON mnt_faults (company_id, equipment_id);
CREATE INDEX IF NOT EXISTS idx_mnt_plans_due ON mnt_periodic_plans (company_id, next_order_date, is_active);
CREATE INDEX IF NOT EXISTS idx_mnt_history_entity ON mnt_history (entity_kind, entity_id);
CREATE INDEX IF NOT EXISTS idx_mnt_orders_cycle ON maintenance_orders (periodic_plan_id, cycle_key);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'maintenance_orders_roof_id_fkey') THEN
    ALTER TABLE maintenance_orders ADD CONSTRAINT maintenance_orders_roof_id_fkey FOREIGN KEY (roof_id) REFERENCES mnt_roofs(id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'maintenance_orders_location_id_fkey') THEN
    ALTER TABLE maintenance_orders ADD CONSTRAINT maintenance_orders_location_id_fkey FOREIGN KEY (location_id) REFERENCES mnt_locations(id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'maintenance_orders_equipment_id_fkey') THEN
    ALTER TABLE maintenance_orders ADD CONSTRAINT maintenance_orders_equipment_id_fkey FOREIGN KEY (equipment_id) REFERENCES mnt_equipment(id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'maintenance_orders_order_type_id_fkey') THEN
    ALTER TABLE maintenance_orders ADD CONSTRAINT maintenance_orders_order_type_id_fkey FOREIGN KEY (order_type_id) REFERENCES mnt_order_types(id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'maintenance_orders_team_id_fkey') THEN
    ALTER TABLE maintenance_orders ADD CONSTRAINT maintenance_orders_team_id_fkey FOREIGN KEY (team_id) REFERENCES mnt_teams(id);
  END IF;
END $$;

INSERT INTO number_series (series_code, prefix, description, last_number, is_active)
SELECT 'BAKIM_EMIR', 'BK', 'Bakım iş emri', 0, true
WHERE NOT EXISTS (SELECT 1 FROM number_series WHERE series_code = 'BAKIM_EMIR');

INSERT INTO mnt_location_category_defs (company_id, field_no, field_code, field_name)
SELECT c.id, n, 'LKAT' || lpad(n::text, 2, '0'), 'Lokasyon kategori ' || n
FROM companies c
CROSS JOIN generate_series(1, 20) AS n
WHERE NOT EXISTS (
  SELECT 1 FROM mnt_location_category_defs d WHERE d.company_id = c.id AND d.field_no = n
);

INSERT INTO mnt_equipment_category_defs (company_id, field_no, field_code, field_name)
SELECT c.id, n, 'EKAT' || lpad(n::text, 2, '0'), 'Ekipman kategori ' || n
FROM companies c
CROSS JOIN generate_series(1, 20) AS n
WHERE NOT EXISTS (
  SELECT 1 FROM mnt_equipment_category_defs d WHERE d.company_id = c.id AND d.field_no = n
);
