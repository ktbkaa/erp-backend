-- 213: Stok maliyetleme, WMS raf genişletme, stok işlem defteri, ambalaj/konteyner.
-- Mevcut warehouse_bins / stock_balances (175) ve createStockMovement çekirdeği korunur; genişletilir.

-- ---------------------------------------------------------------------------
-- A) warehouse_bins genişletme (175 zaten var)
-- ---------------------------------------------------------------------------
ALTER TABLE warehouse_bins ADD COLUMN IF NOT EXISTS zone_code varchar(40);
ALTER TABLE warehouse_bins ADD COLUMN IF NOT EXISTS aisle varchar(40);
ALTER TABLE warehouse_bins ADD COLUMN IF NOT EXISTS rack varchar(40);
ALTER TABLE warehouse_bins ADD COLUMN IF NOT EXISTS level varchar(40);
ALTER TABLE warehouse_bins ADD COLUMN IF NOT EXISTS bin_role varchar(30) NOT NULL DEFAULT 'STORAGE';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'warehouse_bins_bin_role_chk'
  ) THEN
    ALTER TABLE warehouse_bins
      ADD CONSTRAINT warehouse_bins_bin_role_chk
      CHECK (bin_role IN ('RECEIVING', 'STORAGE', 'PICKING', 'DISPATCH', 'QUARANTINE'));
  END IF;
END $$;

UPDATE warehouse_bins
SET zone_code = COALESCE(zone_code, NULLIF(zone_type, ''), 'GENEL')
WHERE zone_code IS NULL;

CREATE INDEX IF NOT EXISTS warehouse_bins_company_wh_idx
  ON warehouse_bins (company_id, warehouse_id);

-- ---------------------------------------------------------------------------
-- B) Ambalaj / konteyner
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS container_types (
  id SERIAL PRIMARY KEY,
  company_id integer NOT NULL REFERENCES companies(id),
  type_code varchar(40) NOT NULL,
  type_name varchar(120) NOT NULL,
  category varchar(20) NOT NULL DEFAULT 'BOX',
  tare_weight numeric(18,6) NOT NULL DEFAULT 0,
  max_weight numeric(18,6),
  width_mm numeric(18,3),
  length_mm numeric(18,3),
  height_mm numeric(18,3),
  barcode_prefix varchar(20),
  is_active boolean NOT NULL DEFAULT TRUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT container_types_category_chk CHECK (category IN ('BOX', 'PALLET', 'CRATE')),
  CONSTRAINT container_types_company_code_uq UNIQUE (company_id, type_code)
);

CREATE TABLE IF NOT EXISTS containers (
  id SERIAL PRIMARY KEY,
  company_id integer NOT NULL REFERENCES companies(id),
  container_code varchar(80) NOT NULL,
  barcode varchar(80) NOT NULL,
  container_type_id integer NOT NULL REFERENCES container_types(id),
  parent_container_id integer REFERENCES containers(id),
  warehouse_id integer REFERENCES warehouses(id),
  bin_id integer REFERENCES warehouse_bins(id),
  status varchar(20) NOT NULL DEFAULT 'OPEN',
  description text,
  sealed_at timestamptz,
  shipped_at timestamptz,
  unpacked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT containers_status_chk CHECK (status IN ('OPEN', 'SEALED', 'SHIPPED', 'UNPACKED')),
  CONSTRAINT containers_company_code_uq UNIQUE (company_id, container_code),
  CONSTRAINT containers_company_barcode_uq UNIQUE (company_id, barcode),
  CONSTRAINT containers_no_self_parent_chk CHECK (parent_container_id IS DISTINCT FROM id)
);

CREATE INDEX IF NOT EXISTS containers_parent_idx ON containers (parent_container_id);
CREATE INDEX IF NOT EXISTS containers_wh_bin_idx ON containers (warehouse_id, bin_id);

CREATE TABLE IF NOT EXISTS container_items (
  id SERIAL PRIMARY KEY,
  company_id integer NOT NULL REFERENCES companies(id),
  container_id integer NOT NULL REFERENCES containers(id) ON DELETE CASCADE,
  item_id integer NOT NULL REFERENCES items(id),
  lot_id integer REFERENCES item_lots(id),
  quantity numeric(18,6) NOT NULL,
  uom_code varchar(20),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT container_items_qty_chk CHECK (quantity > 0),
  CONSTRAINT container_items_unique_uq UNIQUE NULLS NOT DISTINCT (container_id, item_id, lot_id)
);

CREATE INDEX IF NOT EXISTS container_items_item_idx ON container_items (item_id);

-- ---------------------------------------------------------------------------
-- C) stock_balances genişletme + stock_transactions defteri
-- ---------------------------------------------------------------------------
ALTER TABLE stock_balances ADD COLUMN IF NOT EXISTS container_id integer REFERENCES containers(id);
ALTER TABLE stock_balances ADD COLUMN IF NOT EXISTS avg_unit_cost numeric(18,6) NOT NULL DEFAULT 0;
ALTER TABLE stock_balances ADD COLUMN IF NOT EXISTS total_cost numeric(18,6) NOT NULL DEFAULT 0;

ALTER TABLE stock_balances DROP CONSTRAINT IF EXISTS stock_balances_key_uq;
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'stock_balances_key_uq'
  ) THEN
    ALTER TABLE stock_balances
      ADD CONSTRAINT stock_balances_key_uq UNIQUE NULLS NOT DISTINCT
        (company_id, warehouse_id, bin_id, container_id, item_id, lot_id, stock_status);
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS stock_transactions (
  id SERIAL PRIMARY KEY,
  company_id integer NOT NULL REFERENCES companies(id),
  document_no varchar(60) NOT NULL,
  movement_code varchar(40),
  movement_date date NOT NULL DEFAULT CURRENT_DATE,
  movement_type varchar(30) NOT NULL,
  source_warehouse_id integer REFERENCES warehouses(id),
  target_warehouse_id integer REFERENCES warehouses(id),
  source_document_type varchar(60),
  source_document_id integer,
  idempotency_key varchar(120),
  status varchar(20) NOT NULL DEFAULT 'DRAFT',
  description text,
  posted_movement_id integer REFERENCES stock_movements(id),
  posted_target_movement_id integer REFERENCES stock_movements(id),
  created_by varchar(60),
  created_at timestamptz NOT NULL DEFAULT now(),
  approved_at timestamptz,
  cancelled_at timestamptz,
  CONSTRAINT stock_transactions_type_chk CHECK (movement_type IN (
    'TRANSFER', 'PUTAWAY', 'PICKING', 'BIN_MOVE', 'CONVERSION', 'CONTAINER_MOVE', 'COUNT_ADJ'
  )),
  CONSTRAINT stock_transactions_status_chk CHECK (status IN ('DRAFT', 'APPROVED', 'CANCELLED')),
  CONSTRAINT stock_transactions_company_no_uq UNIQUE (company_id, document_no)
);

CREATE UNIQUE INDEX IF NOT EXISTS stock_transactions_idem_uq
  ON stock_transactions (company_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS stock_transactions_source_uq
  ON stock_transactions (company_id, source_document_type, source_document_id)
  WHERE source_document_type IS NOT NULL AND source_document_id IS NOT NULL AND status = 'APPROVED';

CREATE INDEX IF NOT EXISTS stock_transactions_company_date_idx
  ON stock_transactions (company_id, movement_date DESC);

CREATE TABLE IF NOT EXISTS stock_transaction_lines (
  id SERIAL PRIMARY KEY,
  transaction_id integer NOT NULL REFERENCES stock_transactions(id) ON DELETE CASCADE,
  line_no integer NOT NULL DEFAULT 10,
  direction varchar(3) NOT NULL,
  item_id integer NOT NULL REFERENCES items(id),
  lot_id integer REFERENCES item_lots(id),
  container_id integer REFERENCES containers(id),
  source_bin_id integer REFERENCES warehouse_bins(id),
  target_bin_id integer REFERENCES warehouse_bins(id),
  warehouse_id integer REFERENCES warehouses(id),
  quantity numeric(18,6) NOT NULL,
  uom_code varchar(20),
  unit_cost numeric(18,6) NOT NULL DEFAULT 0,
  total_cost numeric(18,6) NOT NULL DEFAULT 0,
  cost_share_pct numeric(9,4),
  CONSTRAINT stock_transaction_lines_dir_chk CHECK (direction IN ('OUT', 'IN')),
  CONSTRAINT stock_transaction_lines_qty_chk CHECK (quantity > 0)
);

CREATE INDEX IF NOT EXISTS stock_transaction_lines_tx_idx
  ON stock_transaction_lines (transaction_id);

-- ---------------------------------------------------------------------------
-- D) FIFO maliyet katmanları + dönemsel maliyet
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS cost_fifo_layers (
  id SERIAL PRIMARY KEY,
  company_id integer NOT NULL REFERENCES companies(id),
  item_id integer NOT NULL REFERENCES items(id),
  warehouse_id integer NOT NULL REFERENCES warehouses(id),
  lot_id integer REFERENCES item_lots(id),
  receipt_date date NOT NULL DEFAULT CURRENT_DATE,
  receipt_movement_id integer REFERENCES stock_movements(id),
  quantity_remaining numeric(18,6) NOT NULL,
  unit_cost numeric(18,6) NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT cost_fifo_layers_qty_chk CHECK (quantity_remaining >= 0)
);

CREATE INDEX IF NOT EXISTS cost_fifo_layers_consume_idx
  ON cost_fifo_layers (company_id, item_id, warehouse_id, receipt_date, id)
  WHERE quantity_remaining > 0;

CREATE TABLE IF NOT EXISTS cost_movement_rules (
  id SERIAL PRIMARY KEY,
  company_id integer NOT NULL REFERENCES companies(id),
  movement_code varchar(40) NOT NULL,
  movement_name varchar(120),
  cost_effect varchar(30) NOT NULL DEFAULT 'NO_EFFECT',
  inventory_account_code varchar(40),
  cogs_account_code varchar(40),
  variance_account_code varchar(40),
  is_active boolean NOT NULL DEFAULT TRUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT cost_movement_rules_effect_chk CHECK (cost_effect IN (
    'WEIGHTED_AVG_IN', 'MOVING_OUT', 'REVALUATION', 'NO_EFFECT'
  )),
  CONSTRAINT cost_movement_rules_company_code_uq UNIQUE (company_id, movement_code)
);

CREATE TABLE IF NOT EXISTS cost_calculation_runs (
  id SERIAL PRIMARY KEY,
  company_id integer NOT NULL REFERENCES companies(id),
  period_start date NOT NULL,
  period_end date NOT NULL,
  costing_method varchar(20) NOT NULL DEFAULT 'WEIGHTED_AVG',
  status varchar(20) NOT NULL DEFAULT 'CALCULATED',
  total_inventory_value numeric(18,2) NOT NULL DEFAULT 0,
  total_cogs numeric(18,2) NOT NULL DEFAULT 0,
  inventory_gl_voucher_id integer REFERENCES journal_entries(id),
  cogs_gl_voucher_id integer REFERENCES journal_entries(id),
  anomalies_json jsonb NOT NULL DEFAULT '[]'::jsonb,
  calculated_by varchar(60),
  calculated_at timestamptz NOT NULL DEFAULT now(),
  locked_at timestamptz,
  posted_at timestamptz,
  CONSTRAINT cost_calculation_runs_method_chk CHECK (costing_method IN ('WEIGHTED_AVG', 'FIFO')),
  CONSTRAINT cost_calculation_runs_status_chk CHECK (status IN ('CALCULATED', 'LOCKED', 'POSTED_GL')),
  CONSTRAINT cost_calculation_runs_period_chk CHECK (period_end >= period_start)
);

CREATE UNIQUE INDEX IF NOT EXISTS cost_calculation_runs_locked_overlap_idx
  ON cost_calculation_runs (company_id, period_start, period_end)
  WHERE status IN ('LOCKED', 'POSTED_GL');

CREATE TABLE IF NOT EXISTS cost_calculation_lines (
  id SERIAL PRIMARY KEY,
  run_id integer NOT NULL REFERENCES cost_calculation_runs(id) ON DELETE CASCADE,
  item_id integer NOT NULL REFERENCES items(id),
  warehouse_id integer REFERENCES warehouses(id),
  opening_qty numeric(18,6) NOT NULL DEFAULT 0,
  opening_cost numeric(18,6) NOT NULL DEFAULT 0,
  in_qty numeric(18,6) NOT NULL DEFAULT 0,
  in_cost numeric(18,6) NOT NULL DEFAULT 0,
  out_qty numeric(18,6) NOT NULL DEFAULT 0,
  out_cogs_cost numeric(18,6) NOT NULL DEFAULT 0,
  closing_qty numeric(18,6) NOT NULL DEFAULT 0,
  closing_unit_cost numeric(18,6) NOT NULL DEFAULT 0,
  closing_total_cost numeric(18,6) NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS cost_calculation_lines_run_idx
  ON cost_calculation_lines (run_id);

-- Putaway / picking kuyrukları (WMS saha)
CREATE TABLE IF NOT EXISTS wms_putaway_tasks (
  id SERIAL PRIMARY KEY,
  company_id integer NOT NULL REFERENCES companies(id),
  warehouse_id integer NOT NULL REFERENCES warehouses(id),
  source_bin_id integer REFERENCES warehouse_bins(id),
  target_bin_id integer REFERENCES warehouse_bins(id),
  item_id integer NOT NULL REFERENCES items(id),
  lot_id integer REFERENCES item_lots(id),
  quantity numeric(18,6) NOT NULL,
  remaining_quantity numeric(18,6) NOT NULL,
  status varchar(20) NOT NULL DEFAULT 'OPEN',
  source_document_type varchar(60),
  source_document_id integer,
  created_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  CONSTRAINT wms_putaway_tasks_qty_chk CHECK (quantity > 0 AND remaining_quantity >= 0),
  CONSTRAINT wms_putaway_tasks_status_chk CHECK (status IN ('OPEN', 'DONE', 'CANCELLED'))
);

CREATE TABLE IF NOT EXISTS wms_picking_tasks (
  id SERIAL PRIMARY KEY,
  company_id integer NOT NULL REFERENCES companies(id),
  warehouse_id integer NOT NULL REFERENCES warehouses(id),
  source_bin_id integer REFERENCES warehouse_bins(id),
  target_bin_id integer REFERENCES warehouse_bins(id),
  item_id integer NOT NULL REFERENCES items(id),
  lot_id integer REFERENCES item_lots(id),
  quantity numeric(18,6) NOT NULL,
  remaining_quantity numeric(18,6) NOT NULL,
  status varchar(20) NOT NULL DEFAULT 'OPEN',
  source_document_type varchar(60),
  source_document_id integer,
  suggested_strategy varchar(10) NOT NULL DEFAULT 'FIFO',
  created_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  CONSTRAINT wms_picking_tasks_qty_chk CHECK (quantity > 0 AND remaining_quantity >= 0),
  CONSTRAINT wms_picking_tasks_status_chk CHECK (status IN ('OPEN', 'DONE', 'CANCELLED')),
  CONSTRAINT wms_picking_tasks_strategy_chk CHECK (suggested_strategy IN ('FIFO', 'FEFO'))
);

INSERT INTO number_series (series_code, prefix, description, last_number, screen_code, screen_name, is_active)
SELECT v.series_code, v.prefix, v.description, 0, v.screen_code, v.screen_name, TRUE
FROM (VALUES
  ('STOK_ISLEM', 'STI', 'Stok işlem fişi', 'stok-transfer', 'Stok İşlemleri'),
  ('STOK_DONUSUM', 'SDN', 'Stok dönüştürme', 'stok-donusturme', 'Stok Dönüştürme'),
  ('WMS_TX', 'WMS', 'WMS hareket fişi', 'saha-depo-operasyon', 'Saha Depo Operasyon'),
  ('CONTAINER', 'SSC', 'Konteyner / SSCC', 'palet-yonetimi', 'Palet Yönetimi'),
  ('COST_RUN', 'CST', 'Maliyet çalıştırma', 'stok-maliyetlendirme', 'Stok Maliyetlendirme')
) AS v(series_code, prefix, description, screen_code, screen_name)
WHERE NOT EXISTS (SELECT 1 FROM number_series n WHERE n.series_code = v.series_code);
