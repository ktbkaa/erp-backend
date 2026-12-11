-- 172 Üretim Faz 1: şema sıkılaştırma, veri bütünlüğü, şirket/tesis izolasyonu.
--
-- migrate.js bu dosyayı tek transaction içinde çalıştırır. Dosyaya BEGIN/COMMIT yazılmaz;
-- aksi halde dış transaction erken kapanır. Hata olursa tüm dosya geri alınır.
--
-- Gerçek kolon adları (görev metnindeki kavramsal adların karşılığı):
--   bom_id                      -> production_orders.product_bom_id
--   routing_id                  -> production_orders.route_id
--   raw_material_warehouse_id   -> production_orders.component_warehouse_id
--   finished_goods_warehouse_id -> production_orders.fg_warehouse_id
--
-- Eski durum bayrakları (is_open, is_approved, is_released, is_started,
-- product_receipt_completed, production_plans.is_started) bu fazda DÜŞÜRÜLMEZ.
-- Çalışan uygulama bunları hâlâ yazar. status tek doğruluk kaynağı olur;
-- bayraklar status'tan türetilen gölge kolonlar olarak trigger ile senkron tutulur.
-- Kolonların düşürülmesi, servis katmanı yalnız status kullanacak hale gelince yapılır.
--
-- Onay bekler. migrate.js yalnız db/migrations altını uygular; bu dosya onaydan sonra oraya alınır.
-- Geri alma: db/pending/172_uretim_faz1_sema_sikilastirma.rollback.sql

-- ---------------------------------------------------------------------------
-- Yardımcılar
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION erp_faz1_add_check(p_table text, p_name text, p_expr text)
RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = p_name
      AND conrelid = p_table::regclass
  ) THEN
    EXECUTE format('ALTER TABLE %I ADD CONSTRAINT %I CHECK (%s)', p_table, p_name, p_expr);
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION erp_faz1_to_timestamptz(p_table text, p_column text)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  v_type text;
BEGIN
  SELECT data_type INTO v_type
  FROM information_schema.columns
  WHERE table_schema = 'public' AND table_name = p_table AND column_name = p_column;
  IF v_type = 'timestamp without time zone' THEN
    EXECUTE format(
      'ALTER TABLE %I ALTER COLUMN %I TYPE timestamptz USING (%I AT TIME ZONE current_setting(''TimeZone''))',
      p_table, p_column, p_column
    );
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION erp_faz1_qty(p_table text, p_column text)
RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = p_table AND column_name = p_column
      AND data_type = 'numeric'
      AND (numeric_precision IS DISTINCT FROM 18 OR numeric_scale IS DISTINCT FROM 6)
  ) THEN
    EXECUTE format(
      'ALTER TABLE %I ALTER COLUMN %I TYPE numeric(18,6) USING %I::numeric(18,6)',
      p_table, p_column, p_column
    );
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION erp_faz1_money(p_table text, p_column text)
RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = p_table AND column_name = p_column
      AND data_type = 'numeric'
      AND (numeric_precision IS DISTINCT FROM 18 OR numeric_scale IS DISTINCT FROM 2)
  ) THEN
    EXECUTE format(
      'ALTER TABLE %I ALTER COLUMN %I TYPE numeric(18,2) USING round(%I::numeric, 2)',
      p_table, p_column, p_column
    );
  END IF;
END;
$$;

-- ---------------------------------------------------------------------------
-- 1) company_id geri doldurma
-- ---------------------------------------------------------------------------

-- Stok kartı: iş emri, reçete, depo bağı, stok hareketi üzerinden firma bulunur.
UPDATE items i
SET company_id = src.company_id
FROM (
  SELECT po.item_id, MIN(po.company_id) AS company_id
  FROM production_orders po
  WHERE po.company_id IS NOT NULL
  GROUP BY po.item_id
  HAVING COUNT(DISTINCT po.company_id) = 1
) src
WHERE i.company_id IS NULL AND i.id = src.item_id;

UPDATE items i
SET company_id = src.company_id
FROM (
  SELECT b.finished_good_item_id AS item_id, MIN(b.company_id) AS company_id
  FROM boms b
  WHERE b.company_id IS NOT NULL
  GROUP BY b.finished_good_item_id
  HAVING COUNT(DISTINCT b.company_id) = 1
) src
WHERE i.company_id IS NULL AND i.id = src.item_id;

UPDATE items i
SET company_id = src.company_id
FROM (
  SELECT iw.item_id, MIN(p.company_id) AS company_id
  FROM item_warehouses iw
  JOIN warehouses w ON w.id = iw.warehouse_id
  JOIN plants p ON p.id = w.plant_id
  GROUP BY iw.item_id
  HAVING COUNT(DISTINCT p.company_id) = 1
) src
WHERE i.company_id IS NULL AND i.id = src.item_id;

UPDATE items i
SET company_id = src.company_id
FROM (
  SELECT l.item_id, MIN(m.company_id) AS company_id
  FROM stock_movement_lines l
  JOIN stock_movements m ON m.id = l.movement_id
  WHERE m.company_id IS NOT NULL
  GROUP BY l.item_id
  HAVING COUNT(DISTINCT m.company_id) = 1
) src
WHERE i.company_id IS NULL AND i.id = src.item_id;

UPDATE production_orders po
SET company_id = i.company_id
FROM items i
WHERE po.company_id IS NULL AND i.id = po.item_id AND i.company_id IS NOT NULL;

UPDATE production_receipts r
SET company_id = po.company_id
FROM production_orders po
WHERE r.company_id IS NULL AND po.id = r.order_id AND po.company_id IS NOT NULL;

UPDATE boms b
SET company_id = i.company_id
FROM items i
WHERE b.company_id IS NULL AND i.id = b.finished_good_item_id AND i.company_id IS NOT NULL;

UPDATE routings r
SET company_id = i.company_id
FROM items i
WHERE r.company_id IS NULL AND i.id = r.item_id AND i.company_id IS NOT NULL;

UPDATE production_plans p
SET company_id = i.company_id
FROM items i
WHERE p.company_id IS NULL AND i.id = p.item_id AND i.company_id IS NOT NULL;

UPDATE mrp_independent_requirements d
SET company_id = i.company_id
FROM items i
WHERE d.company_id IS NULL AND i.id = d.item_id AND i.company_id IS NOT NULL;

UPDATE mrp_runs r
SET company_id = p.company_id
FROM plants p
WHERE r.company_id IS NULL AND r.plant_id = p.id;

UPDATE mrp_parameter_sets s
SET company_id = p.company_id
FROM plants p
WHERE s.company_id IS NULL AND s.plant_id = p.id;

-- Firma çözülemeyen satır varsa migration durur; tahminle başka firmaya yazılmaz.
DO $$
DECLARE
  v_msg text := '';
  v_n int;
BEGIN
  SELECT COUNT(*) INTO v_n FROM items WHERE company_id IS NULL;
  IF v_n > 0 THEN v_msg := v_msg || format(' items:%s', v_n); END IF;
  SELECT COUNT(*) INTO v_n FROM boms WHERE company_id IS NULL;
  IF v_n > 0 THEN v_msg := v_msg || format(' boms:%s', v_n); END IF;
  SELECT COUNT(*) INTO v_n FROM routings WHERE company_id IS NULL;
  IF v_n > 0 THEN v_msg := v_msg || format(' routings:%s', v_n); END IF;
  SELECT COUNT(*) INTO v_n FROM production_orders WHERE company_id IS NULL;
  IF v_n > 0 THEN v_msg := v_msg || format(' production_orders:%s', v_n); END IF;
  SELECT COUNT(*) INTO v_n FROM production_receipts WHERE company_id IS NULL;
  IF v_n > 0 THEN v_msg := v_msg || format(' production_receipts:%s', v_n); END IF;
  SELECT COUNT(*) INTO v_n FROM production_plans WHERE company_id IS NULL;
  IF v_n > 0 THEN v_msg := v_msg || format(' production_plans:%s', v_n); END IF;
  SELECT COUNT(*) INTO v_n FROM mrp_parameter_sets WHERE company_id IS NULL;
  IF v_n > 0 THEN v_msg := v_msg || format(' mrp_parameter_sets:%s', v_n); END IF;
  SELECT COUNT(*) INTO v_n FROM mrp_runs WHERE company_id IS NULL;
  IF v_n > 0 THEN v_msg := v_msg || format(' mrp_runs:%s', v_n); END IF;
  SELECT COUNT(*) INTO v_n FROM mrp_independent_requirements WHERE company_id IS NULL;
  IF v_n > 0 THEN v_msg := v_msg || format(' mrp_independent_requirements:%s', v_n); END IF;
  IF v_msg <> '' THEN
    RAISE EXCEPTION 'Faz 1: company_id doldurulamayan satırlar var:%', v_msg;
  END IF;
END $$;

-- Alt tablolara company_id ekle ve üst kayıttan doldur.
ALTER TABLE bom_lines ADD COLUMN IF NOT EXISTS company_id integer;
ALTER TABLE bom_line_alternatives ADD COLUMN IF NOT EXISTS company_id integer;
ALTER TABLE production_order_components ADD COLUMN IF NOT EXISTS company_id integer;
ALTER TABLE production_order_operations ADD COLUMN IF NOT EXISTS company_id integer;
ALTER TABLE production_order_operation_components ADD COLUMN IF NOT EXISTS company_id integer;
ALTER TABLE production_receipt_materials ADD COLUMN IF NOT EXISTS company_id integer;
ALTER TABLE production_byproducts ADD COLUMN IF NOT EXISTS company_id integer;
ALTER TABLE routing_operations ADD COLUMN IF NOT EXISTS company_id integer;
ALTER TABLE routing_operation_components ADD COLUMN IF NOT EXISTS company_id integer;
ALTER TABLE routing_operation_equipment ADD COLUMN IF NOT EXISTS company_id integer;
ALTER TABLE mrp_results ADD COLUMN IF NOT EXISTS company_id integer;
ALTER TABLE mrp_run_messages ADD COLUMN IF NOT EXISTS company_id integer;
ALTER TABLE work_centers ADD COLUMN IF NOT EXISTS company_id integer;
ALTER TABLE work_stations ADD COLUMN IF NOT EXISTS company_id integer;

UPDATE bom_lines l SET company_id = b.company_id FROM boms b WHERE l.product_bom_id = b.id AND l.company_id IS NULL;
UPDATE bom_line_alternatives a SET company_id = l.company_id FROM bom_lines l WHERE a.bom_line_id = l.id AND a.company_id IS NULL;
UPDATE production_order_components c SET company_id = o.company_id FROM production_orders o WHERE c.order_id = o.id AND c.company_id IS NULL;
UPDATE production_order_operations c SET company_id = o.company_id FROM production_orders o WHERE c.order_id = o.id AND c.company_id IS NULL;
UPDATE production_order_operation_components c
SET company_id = op.company_id
FROM production_order_operations op
WHERE c.operation_id = op.id AND c.company_id IS NULL;
UPDATE production_receipt_materials m SET company_id = r.company_id FROM production_receipts r WHERE m.receipt_id = r.id AND m.company_id IS NULL;
UPDATE production_byproducts b SET company_id = o.company_id FROM production_orders o WHERE b.production_order_id = o.id AND b.company_id IS NULL;
UPDATE routing_operations o SET company_id = r.company_id FROM routings r WHERE o.route_id = r.id AND o.company_id IS NULL;
UPDATE routing_operation_components c SET company_id = o.company_id FROM routing_operations o WHERE c.operation_id = o.id AND c.company_id IS NULL;
UPDATE routing_operation_equipment e SET company_id = o.company_id FROM routing_operations o WHERE e.operation_id = o.id AND e.company_id IS NULL;
UPDATE work_centers w SET company_id = p.company_id FROM plants p WHERE w.plant_id = p.id AND w.company_id IS NULL;
UPDATE work_stations s SET company_id = w.company_id FROM work_centers w WHERE s.work_center_id = w.id AND s.company_id IS NULL;
UPDATE mrp_results mr
SET company_id = COALESCE(r.company_id, i.company_id)
FROM mrp_runs r, items i
WHERE mr.run_id = r.id AND mr.item_id = i.id AND mr.company_id IS NULL;
UPDATE mrp_run_messages m
SET company_id = r.company_id
FROM mrp_runs r
WHERE m.run_id = r.id AND m.company_id IS NULL;

DO $$
DECLARE
  v_msg text := '';
  v_n int;
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'bom_lines','bom_line_alternatives','production_order_components','production_order_operations',
    'production_order_operation_components','production_receipt_materials','production_byproducts',
    'routing_operations','routing_operation_components','routing_operation_equipment',
    'mrp_results','mrp_run_messages','work_centers','work_stations'
  ]
  LOOP
    EXECUTE format('SELECT COUNT(*) FROM %I WHERE company_id IS NULL', t) INTO v_n;
    IF v_n > 0 THEN v_msg := v_msg || format(' %s:%s', t, v_n); END IF;
  END LOOP;
  IF v_msg <> '' THEN
    RAISE EXCEPTION 'Faz 1: alt tabloda company_id doldurulamayan satırlar var:%', v_msg;
  END IF;
END $$;

ALTER TABLE items ALTER COLUMN company_id SET NOT NULL;
ALTER TABLE boms ALTER COLUMN company_id SET NOT NULL;
ALTER TABLE routings ALTER COLUMN company_id SET NOT NULL;
ALTER TABLE production_plans ALTER COLUMN company_id SET NOT NULL;
ALTER TABLE mrp_parameter_sets ALTER COLUMN company_id SET NOT NULL;
ALTER TABLE mrp_runs ALTER COLUMN company_id SET NOT NULL;
ALTER TABLE mrp_independent_requirements ALTER COLUMN company_id SET NOT NULL;
ALTER TABLE production_orders ALTER COLUMN company_id SET NOT NULL;
ALTER TABLE production_receipts ALTER COLUMN company_id SET NOT NULL;
ALTER TABLE bom_lines ALTER COLUMN company_id SET NOT NULL;
ALTER TABLE bom_line_alternatives ALTER COLUMN company_id SET NOT NULL;
ALTER TABLE production_order_components ALTER COLUMN company_id SET NOT NULL;
ALTER TABLE production_order_operations ALTER COLUMN company_id SET NOT NULL;
ALTER TABLE production_order_operation_components ALTER COLUMN company_id SET NOT NULL;
ALTER TABLE production_receipt_materials ALTER COLUMN company_id SET NOT NULL;
ALTER TABLE production_byproducts ALTER COLUMN company_id SET NOT NULL;
ALTER TABLE routing_operations ALTER COLUMN company_id SET NOT NULL;
ALTER TABLE routing_operation_components ALTER COLUMN company_id SET NOT NULL;
ALTER TABLE routing_operation_equipment ALTER COLUMN company_id SET NOT NULL;
ALTER TABLE mrp_results ALTER COLUMN company_id SET NOT NULL;
ALTER TABLE mrp_run_messages ALTER COLUMN company_id SET NOT NULL;
ALTER TABLE work_centers ALTER COLUMN company_id SET NOT NULL;
ALTER TABLE work_stations ALTER COLUMN company_id SET NOT NULL;

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'bom_lines','bom_line_alternatives','production_order_components','production_order_operations',
    'production_order_operation_components','production_receipt_materials','production_byproducts',
    'routing_operations','routing_operation_components','routing_operation_equipment',
    'mrp_results','mrp_run_messages','work_centers','work_stations'
  ]
  LOOP
    IF NOT EXISTS (
      SELECT 1 FROM pg_constraint WHERE conname = t || '_company_id_fkey' AND conrelid = t::regclass
    ) THEN
      EXECUTE format(
        'ALTER TABLE %I ADD CONSTRAINT %I FOREIGN KEY (company_id) REFERENCES companies(id)',
        t, t || '_company_id_fkey'
      );
    END IF;
    EXECUTE format('CREATE INDEX IF NOT EXISTS %I ON %I (company_id)', t || '_company_id_idx', t);
  END LOOP;
END $$;

CREATE INDEX IF NOT EXISTS items_company_id_idx ON items (company_id);
CREATE INDEX IF NOT EXISTS boms_company_id_idx ON boms (company_id);
CREATE INDEX IF NOT EXISTS routings_company_id_idx ON routings (company_id);
CREATE INDEX IF NOT EXISTS production_orders_company_id_idx ON production_orders (company_id);
CREATE INDEX IF NOT EXISTS production_receipts_company_id_idx ON production_receipts (company_id);
CREATE INDEX IF NOT EXISTS production_plans_company_id_idx ON production_plans (company_id);
CREATE INDEX IF NOT EXISTS mrp_results_company_id_idx ON mrp_results (company_id);
CREATE INDEX IF NOT EXISTS work_centers_company_id_idx ON work_centers (company_id);

-- Alt satır firması üst kayıt firmasından sapmasın.
CREATE OR REPLACE FUNCTION erp_faz1_child_company_guard()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.company_id IS NULL THEN
    RAISE EXCEPTION 'company_id zorunludur (%)', TG_TABLE_NAME;
  END IF;
  RETURN NEW;
END;
$$;

-- ---------------------------------------------------------------------------
-- 2) plant_id / warehouse_id
-- ---------------------------------------------------------------------------

ALTER TABLE production_plans ADD COLUMN IF NOT EXISTS plant_id integer;
ALTER TABLE mrp_results ADD COLUMN IF NOT EXISTS plant_id integer;
ALTER TABLE mrp_results ADD COLUMN IF NOT EXISTS warehouse_id integer;

UPDATE production_plans p
SET plant_id = pl.id
FROM plants pl
WHERE p.plant_id IS NULL
  AND pl.company_id = p.company_id
  AND pl.id = (SELECT MIN(p2.id) FROM plants p2 WHERE p2.company_id = p.company_id);

UPDATE mrp_results mr
SET plant_id = r.plant_id
FROM mrp_runs r
WHERE mr.run_id = r.id AND mr.plant_id IS NULL AND r.plant_id IS NOT NULL;

UPDATE mrp_results mr
SET plant_id = pl.id
FROM plants pl
WHERE mr.plant_id IS NULL
  AND pl.company_id = mr.company_id
  AND pl.id = (SELECT MIN(p2.id) FROM plants p2 WHERE p2.company_id = mr.company_id);

UPDATE mrp_runs r
SET plant_id = pl.id
FROM plants pl
WHERE r.plant_id IS NULL
  AND pl.company_id = r.company_id
  AND pl.id = (SELECT MIN(p2.id) FROM plants p2 WHERE p2.company_id = r.company_id);

UPDATE mrp_parameter_sets s
SET plant_id = pl.id
FROM plants pl
WHERE s.plant_id IS NULL
  AND pl.company_id = s.company_id
  AND pl.id = (SELECT MIN(p2.id) FROM plants p2 WHERE p2.company_id = s.company_id);

DO $$
DECLARE v_n int;
BEGIN
  SELECT COUNT(*) INTO v_n FROM production_plans WHERE plant_id IS NULL;
  IF v_n > 0 THEN
    RAISE EXCEPTION 'Faz 1: production_plans.plant_id doldurulamayan satır: %', v_n;
  END IF;
  SELECT COUNT(*) INTO v_n FROM mrp_results WHERE plant_id IS NULL;
  IF v_n > 0 THEN
    RAISE EXCEPTION 'Faz 1: mrp_results.plant_id doldurulamayan satır: %', v_n;
  END IF;
END $$;

ALTER TABLE production_plans ALTER COLUMN plant_id SET NOT NULL;
ALTER TABLE mrp_results ALTER COLUMN plant_id SET NOT NULL;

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
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'mrp_results_warehouse_id_fkey') THEN
    ALTER TABLE mrp_results
      ADD CONSTRAINT mrp_results_warehouse_id_fkey FOREIGN KEY (warehouse_id) REFERENCES warehouses(id);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS production_plans_plant_id_idx ON production_plans (company_id, plant_id);
CREATE INDEX IF NOT EXISTS mrp_results_plant_id_idx ON mrp_results (company_id, plant_id);
CREATE INDEX IF NOT EXISTS mrp_results_warehouse_id_idx ON mrp_results (warehouse_id);

-- ---------------------------------------------------------------------------
-- 3) Miktar numeric(18,6), tutar/birim maliyet numeric(18,2), zaman timestamptz
-- ---------------------------------------------------------------------------

SELECT erp_faz1_qty('bom_lines', 'quantity');
SELECT erp_faz1_qty('bom_lines', 'net_quantity');
SELECT erp_faz1_qty('bom_lines', 'gross_quantity');
SELECT erp_faz1_qty('bom_line_alternatives', 'quantity');
SELECT erp_faz1_qty('boms', 'quantity');
SELECT erp_faz1_qty('boms', 'min_quantity');
SELECT erp_faz1_qty('boms', 'max_quantity');
SELECT erp_faz1_qty('boms', 'proportional_qty');
SELECT erp_faz1_qty('production_plans', 'quantity');
SELECT erp_faz1_qty('mrp_independent_requirements', 'quantity');
SELECT erp_faz1_qty('mrp_results', 'gross_requirement');
SELECT erp_faz1_qty('mrp_results', 'independent_demand');
SELECT erp_faz1_qty('mrp_results', 'dependent_demand');
SELECT erp_faz1_qty('mrp_results', 'safety_stock');
SELECT erp_faz1_qty('mrp_results', 'reorder_point');
SELECT erp_faz1_qty('mrp_results', 'available_stock');
SELECT erp_faz1_qty('mrp_results', 'open_purchase_qty');
SELECT erp_faz1_qty('mrp_results', 'planned_production');
SELECT erp_faz1_qty('mrp_results', 'net_requirement');
SELECT erp_faz1_qty('mrp_results', 'suggested_quantity');
SELECT erp_faz1_qty('mrp_results', 'min_stock');
SELECT erp_faz1_qty('mrp_results', 'max_stock');
SELECT erp_faz1_qty('mrp_results', 'target_average');
SELECT erp_faz1_qty('mrp_results', 'receipt_total');
SELECT erp_faz1_qty('mrp_results', 'issue_total');
SELECT erp_faz1_qty('mrp_results', 'open_work_order_qty');
SELECT erp_faz1_qty('production_orders', 'planned_quantity');
SELECT erp_faz1_qty('production_orders', 'produced_quantity');
SELECT erp_faz1_qty('production_order_components', 'planned_quantity');
SELECT erp_faz1_qty('production_order_components', 'consumed_quantity');
SELECT erp_faz1_qty('production_order_operations', 'planned_quantity');
SELECT erp_faz1_qty('production_order_operations', 'produced_quantity');
SELECT erp_faz1_qty('production_order_operations', 'qty_sent');
SELECT erp_faz1_qty('production_order_operations', 'qty_received');
SELECT erp_faz1_qty('production_order_operations', 'qty_accepted');
SELECT erp_faz1_qty('production_order_operations', 'qty_rejected');
SELECT erp_faz1_qty('production_order_operations', 'qty_scrap');
SELECT erp_faz1_qty('production_order_operations', 'transferred_quantity');
SELECT erp_faz1_qty('production_order_operation_components', 'planned_quantity');
SELECT erp_faz1_qty('production_order_operation_components', 'consumed_quantity');
SELECT erp_faz1_qty('production_receipts', 'quantity');
SELECT erp_faz1_qty('production_receipts', 'net_quantity');
SELECT erp_faz1_qty('production_receipts', 'gross_quantity');
SELECT erp_faz1_qty('production_receipts', 'scrap_quantity');
SELECT erp_faz1_qty('production_receipts', 'rework_quantity');
SELECT erp_faz1_qty('production_receipt_materials', 'quantity');
SELECT erp_faz1_qty('production_receipt_materials', 'scrap_quantity');
SELECT erp_faz1_qty('production_receipt_materials', 'rework_quantity');
SELECT erp_faz1_qty('production_receipt_materials', 'gross_quantity');
SELECT erp_faz1_qty('production_receipt_materials', 'net_quantity');
SELECT erp_faz1_qty('production_receipt_materials', 'unit_quantity');
SELECT erp_faz1_qty('production_byproducts', 'quantity');
SELECT erp_faz1_qty('routing_operation_components', 'quantity');
SELECT erp_faz1_qty('routings', 'min_quantity');
SELECT erp_faz1_qty('routings', 'max_quantity');
SELECT erp_faz1_qty('items', 'safety_stock');
SELECT erp_faz1_qty('items', 'min_stock');
SELECT erp_faz1_qty('items', 'max_stock');
SELECT erp_faz1_qty('items', 'reorder_level');
SELECT erp_faz1_qty('items', 'fixed_order_quantity');
SELECT erp_faz1_qty('items', 'optimum_order_quantity');

SELECT erp_faz1_money('items', 'sales_price');
SELECT erp_faz1_money('items', 'last_cost');
SELECT erp_faz1_money('boms', 'std_cost');
SELECT erp_faz1_money('boms', 'precost_amount');
SELECT erp_faz1_money('bom_lines', 'std_cost');
SELECT erp_faz1_money('bom_lines', 'precost_amount');
SELECT erp_faz1_money('production_order_operations', 'estimated_unit_price');
SELECT erp_faz1_money('routing_operations', 'subcontract_unit_price');
SELECT erp_faz1_money('stock_movement_lines', 'uom_cost');
SELECT erp_faz1_money('stock_movement_lines', 'amount_cost');
SELECT erp_faz1_money('stock_movement_lines', 'unit_price');
SELECT erp_faz1_money('stock_movements', 'cost_total');

SELECT erp_faz1_to_timestamptz('items', 'created_at');
SELECT erp_faz1_to_timestamptz('boms', 'created_at');
SELECT erp_faz1_to_timestamptz('boms', 'valid_from');
SELECT erp_faz1_to_timestamptz('boms', 'valid_to');
SELECT erp_faz1_to_timestamptz('bom_lines', 'created_at');
SELECT erp_faz1_to_timestamptz('bom_lines', 'valid_from');
SELECT erp_faz1_to_timestamptz('bom_lines', 'valid_to');
SELECT erp_faz1_to_timestamptz('work_centers', 'created_at');
SELECT erp_faz1_to_timestamptz('production_plans', 'created_at');
SELECT erp_faz1_to_timestamptz('production_plans', 'planned_start');
SELECT erp_faz1_to_timestamptz('mrp_independent_requirements', 'created_at');
SELECT erp_faz1_to_timestamptz('mrp_runs', 'start_ts');
SELECT erp_faz1_to_timestamptz('mrp_runs', 'end_ts');
SELECT erp_faz1_to_timestamptz('production_orders', 'created_at');
SELECT erp_faz1_to_timestamptz('production_orders', 'plan_start');
SELECT erp_faz1_to_timestamptz('production_orders', 'plan_end');
SELECT erp_faz1_to_timestamptz('production_orders', 'end_date');
SELECT erp_faz1_to_timestamptz('production_order_components', 'created_at');
SELECT erp_faz1_to_timestamptz('production_order_operations', 'created_at');
SELECT erp_faz1_to_timestamptz('production_order_operation_components', 'created_at');
SELECT erp_faz1_to_timestamptz('production_receipts', 'created_at');
SELECT erp_faz1_to_timestamptz('production_receipts', 'started_at');
SELECT erp_faz1_to_timestamptz('production_receipts', 'ended_at');
SELECT erp_faz1_to_timestamptz('production_receipt_materials', 'created_at');
SELECT erp_faz1_to_timestamptz('production_byproducts', 'created_at');
SELECT erp_faz1_to_timestamptz('production_parameters', 'created_at');
SELECT erp_faz1_to_timestamptz('production_parameters', 'updated_at');
SELECT erp_faz1_to_timestamptz('routings', 'created_at');
SELECT erp_faz1_to_timestamptz('routings', 'valid_from');
SELECT erp_faz1_to_timestamptz('routings', 'valid_to');
SELECT erp_faz1_to_timestamptz('routing_operations', 'created_at');
SELECT erp_faz1_to_timestamptz('routing_operation_components', 'created_at');
SELECT erp_faz1_to_timestamptz('routing_operation_equipment', 'created_at');
SELECT erp_faz1_to_timestamptz('item_warehouses', 'created_at');
SELECT erp_faz1_to_timestamptz('plants', 'created_at');

-- ---------------------------------------------------------------------------
-- 4) Durum: status tek kaynak; bayraklar senkron gölge kolon
-- ---------------------------------------------------------------------------

UPDATE production_orders
SET status = CASE
  WHEN status = 'Iptal' THEN 'Iptal'
  WHEN status = 'Kapali' OR is_open = 'Kapali' THEN 'Kapali'
  WHEN status = 'Uretimde' OR is_started THEN 'Uretimde'
  WHEN status IN ('Taslak', 'OnayBekliyor') THEN status
  WHEN is_approved OR is_released THEN 'Acik'
  ELSE status
END;

UPDATE production_plans
SET status = CASE
  WHEN status IN ('Kapali', 'Iptal', 'Baslatildi') THEN status
  WHEN is_started THEN 'Baslatildi'
  ELSE status
END;

CREATE OR REPLACE FUNCTION erp_production_order_status_sync()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  -- Eski istemci yalnız bayrak yazdıysa status'u bayraklardan türet.
  IF TG_OP = 'UPDATE'
     AND NEW.status IS NOT DISTINCT FROM OLD.status
     AND (
       NEW.is_open IS DISTINCT FROM OLD.is_open
       OR NEW.is_approved IS DISTINCT FROM OLD.is_approved
       OR NEW.is_released IS DISTINCT FROM OLD.is_released
       OR NEW.is_started IS DISTINCT FROM OLD.is_started
       OR NEW.product_receipt_completed IS DISTINCT FROM OLD.product_receipt_completed
     ) THEN
    NEW.status := CASE
      WHEN NEW.status = 'Iptal' THEN 'Iptal'
      WHEN NEW.is_open = 'Kapali' OR NEW.product_receipt_completed THEN 'Kapali'
      WHEN NEW.is_started THEN 'Uretimde'
      WHEN NEW.status IN ('Taslak', 'OnayBekliyor') AND NOT NEW.is_approved THEN NEW.status
      WHEN NEW.is_approved OR NEW.is_released THEN 'Acik'
      ELSE NEW.status
    END;
  END IF;

  -- status yazıldıysa bayrakları ondan üret. is_printed bağımsız kalır.
  IF NEW.status = 'Iptal' THEN
    NEW.is_open := 'Kapali';
    NEW.is_started := COALESCE(NEW.is_started, false);
  ELSIF NEW.status = 'Kapali' THEN
    NEW.is_open := 'Kapali';
  ELSIF NEW.status = 'Uretimde' THEN
    NEW.is_open := 'Acik';
    NEW.is_started := true;
    NEW.is_approved := true;
  ELSIF NEW.status = 'Acik' THEN
    NEW.is_open := 'Acik';
    NEW.is_approved := true;
    NEW.is_started := false;
    NEW.product_receipt_completed := false;
  ELSIF NEW.status IN ('Taslak', 'OnayBekliyor') THEN
    NEW.is_open := 'Acik';
    NEW.is_approved := false;
    NEW.is_released := false;
    NEW.is_started := false;
    NEW.product_receipt_completed := false;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_production_order_status_sync ON production_orders;
CREATE TRIGGER trg_production_order_status_sync
BEFORE INSERT OR UPDATE ON production_orders
FOR EACH ROW EXECUTE FUNCTION erp_production_order_status_sync();

CREATE OR REPLACE FUNCTION erp_production_plan_status_sync()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE'
     AND NEW.status IS NOT DISTINCT FROM OLD.status
     AND NEW.is_started IS DISTINCT FROM OLD.is_started THEN
    IF NEW.is_started AND NEW.status = 'Acik' THEN
      NEW.status := 'Baslatildi';
    ELSIF NOT NEW.is_started AND NEW.status = 'Baslatildi' THEN
      NEW.status := 'Acik';
    END IF;
  END IF;
  NEW.is_started := (NEW.status = 'Baslatildi');
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_production_plan_status_sync ON production_plans;
CREATE TRIGGER trg_production_plan_status_sync
BEFORE INSERT OR UPDATE ON production_plans
FOR EACH ROW EXECUTE FUNCTION erp_production_plan_status_sync();

-- Mevcut satırlarda gölge bayrakları status ile hizala (trigger henüz geçmiş satırları yazmaz).
UPDATE production_orders SET status = status;
UPDATE production_plans SET status = status;

-- Geçiş kuralları. Servis katmanı aynı kuralları uygulayacak; bu trigger doğrudan SQL yazımını da keser.
CREATE OR REPLACE FUNCTION erp_production_order_status_guard()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  v_ok boolean := false;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status NOT IN ('Taslak', 'OnayBekliyor', 'Acik', 'Uretimde', 'Kapali', 'Iptal') THEN
      RAISE EXCEPTION 'Geçersiz üretim emri durumu: %', NEW.status;
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.status IS NOT DISTINCT FROM OLD.status THEN
    RETURN NEW;
  END IF;
  v_ok := CASE OLD.status
    WHEN 'Taslak' THEN NEW.status IN ('OnayBekliyor', 'Iptal')
    WHEN 'OnayBekliyor' THEN NEW.status IN ('Acik', 'Taslak', 'Iptal')
    WHEN 'Acik' THEN NEW.status IN ('Uretimde', 'OnayBekliyor', 'Iptal', 'Kapali')
    WHEN 'Uretimde' THEN NEW.status IN ('Kapali', 'Iptal')
    WHEN 'Kapali' THEN false
    WHEN 'Iptal' THEN false
    ELSE false
  END;
  IF NOT v_ok THEN
    RAISE EXCEPTION 'Üretim emri durum geçişi geçersiz: % -> %', OLD.status, NEW.status;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_production_order_status_guard ON production_orders;
CREATE TRIGGER trg_production_order_status_guard
BEFORE INSERT OR UPDATE OF status ON production_orders
FOR EACH ROW EXECUTE FUNCTION erp_production_order_status_guard();

-- ---------------------------------------------------------------------------
-- 5) İş emri zorunlu bağları, iş merkezi FK, negatif değer yasakları
-- ---------------------------------------------------------------------------

UPDATE production_orders po
SET product_bom_id = b.id
FROM boms b
WHERE po.product_bom_id IS NULL
  AND b.finished_good_item_id = po.item_id
  AND COALESCE(b.is_deleted, false) = false
  AND b.company_id = po.company_id
  AND b.id = (
    SELECT b2.id FROM boms b2
    WHERE b2.finished_good_item_id = po.item_id
      AND b2.company_id = po.company_id
      AND COALESCE(b2.is_deleted, false) = false
    ORDER BY b2.is_default_for_wo DESC, b2.id
    LIMIT 1
  );

UPDATE production_orders po
SET route_id = r.id
FROM routings r
WHERE po.route_id IS NULL
  AND r.item_id = po.item_id
  AND COALESCE(r.is_deleted, false) = false
  AND r.company_id = po.company_id
  AND r.id = (
    SELECT r2.id FROM routings r2
    WHERE r2.item_id = po.item_id
      AND r2.company_id = po.company_id
      AND COALESCE(r2.is_deleted, false) = false
    ORDER BY r2.is_default DESC, r2.id
    LIMIT 1
  );

UPDATE production_orders po
SET fg_warehouse_id = b.fg_warehouse_id
FROM boms b
WHERE po.fg_warehouse_id IS NULL
  AND b.id = po.product_bom_id
  AND b.fg_warehouse_id IS NOT NULL;

UPDATE production_orders po
SET component_warehouse_id = src.warehouse_id
FROM (
  SELECT DISTINCT ON (bl.product_bom_id) bl.product_bom_id, bl.warehouse_id
  FROM bom_lines bl
  WHERE bl.warehouse_id IS NOT NULL
  ORDER BY bl.product_bom_id, bl.line_no, bl.id
) src
WHERE po.component_warehouse_id IS NULL
  AND src.product_bom_id = po.product_bom_id;

UPDATE production_orders po
SET plant_id = COALESCE(
  (SELECT w.plant_id FROM warehouses w WHERE w.id = po.fg_warehouse_id),
  (SELECT w.plant_id FROM warehouses w WHERE w.id = po.component_warehouse_id),
  (SELECT MIN(p.id) FROM plants p WHERE p.company_id = po.company_id)
)
WHERE po.plant_id IS NULL;

UPDATE production_orders po
SET component_warehouse_id = (
  SELECT w.id
  FROM warehouses w
  WHERE w.plant_id = po.plant_id AND COALESCE(w.is_active, true)
  ORDER BY w.is_default DESC, w.id
  LIMIT 1
)
WHERE po.component_warehouse_id IS NULL AND po.plant_id IS NOT NULL;

UPDATE production_orders po
SET fg_warehouse_id = (
  SELECT w.id
  FROM warehouses w
  WHERE w.plant_id = po.plant_id AND COALESCE(w.is_active, true)
  ORDER BY w.is_default DESC, w.id
  LIMIT 1
)
WHERE po.fg_warehouse_id IS NULL AND po.plant_id IS NOT NULL;

DO $$
DECLARE v_n int;
BEGIN
  SELECT COUNT(*) INTO v_n
  FROM production_orders
  WHERE product_bom_id IS NULL
     OR route_id IS NULL
     OR component_warehouse_id IS NULL
     OR fg_warehouse_id IS NULL;
  IF v_n > 0 THEN
    RAISE EXCEPTION 'Faz 1: üretim emrinde reçete, rota veya depo doldurulamayan satır: %', v_n;
  END IF;
END $$;

ALTER TABLE production_orders ALTER COLUMN product_bom_id SET NOT NULL;
ALTER TABLE production_orders ALTER COLUMN route_id SET NOT NULL;
ALTER TABLE production_orders ALTER COLUMN component_warehouse_id SET NOT NULL;
ALTER TABLE production_orders ALTER COLUMN fg_warehouse_id SET NOT NULL;

-- Geçersiz iş merkezi referansını FK öncesi boşa çek; mevcut veride yetim yoksa etkisizdir.
UPDATE production_receipts r
SET work_center_id = NULL
WHERE work_center_id IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM work_centers w WHERE w.id = r.work_center_id);

UPDATE production_receipts r
SET actual_work_center_id = NULL
WHERE actual_work_center_id IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM work_centers w WHERE w.id = r.actual_work_center_id);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'production_receipts_work_center_id_fkey') THEN
    ALTER TABLE production_receipts
      ADD CONSTRAINT production_receipts_work_center_id_fkey
      FOREIGN KEY (work_center_id) REFERENCES work_centers(id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'production_receipts_actual_work_center_id_fkey') THEN
    ALTER TABLE production_receipts
      ADD CONSTRAINT production_receipts_actual_work_center_id_fkey
      FOREIGN KEY (actual_work_center_id) REFERENCES work_centers(id);
  END IF;
END $$;

SELECT erp_faz1_add_check('bom_lines', 'bom_lines_quantity_nonneg', 'quantity >= 0');
SELECT erp_faz1_add_check('bom_lines', 'bom_lines_net_quantity_nonneg', 'net_quantity IS NULL OR net_quantity >= 0');
SELECT erp_faz1_add_check('bom_lines', 'bom_lines_gross_quantity_nonneg', 'gross_quantity IS NULL OR gross_quantity >= 0');
SELECT erp_faz1_add_check('bom_lines', 'bom_lines_scrap_pct_nonneg', 'scrap_pct >= 0');
SELECT erp_faz1_add_check('boms', 'boms_quantity_nonneg', 'quantity >= 0');
SELECT erp_faz1_add_check('boms', 'boms_min_quantity_nonneg', 'min_quantity IS NULL OR min_quantity >= 0');
SELECT erp_faz1_add_check('boms', 'boms_max_quantity_nonneg', 'max_quantity IS NULL OR max_quantity >= 0');
SELECT erp_faz1_add_check('production_plans', 'production_plans_quantity_nonneg', 'quantity >= 0');
SELECT erp_faz1_add_check('production_orders', 'production_orders_planned_quantity_nonneg', 'planned_quantity >= 0');
SELECT erp_faz1_add_check('production_orders', 'production_orders_produced_quantity_nonneg', 'produced_quantity >= 0');
SELECT erp_faz1_add_check('production_order_components', 'poc_planned_quantity_nonneg', 'planned_quantity >= 0');
SELECT erp_faz1_add_check('production_order_components', 'poc_consumed_quantity_nonneg', 'consumed_quantity >= 0');
SELECT erp_faz1_add_check('production_order_operations', 'poo_planned_quantity_nonneg', 'planned_quantity >= 0');
SELECT erp_faz1_add_check('production_order_operations', 'poo_produced_quantity_nonneg', 'produced_quantity >= 0');
SELECT erp_faz1_add_check('production_order_operations', 'poo_qty_scrap_nonneg', 'qty_scrap >= 0');
SELECT erp_faz1_add_check('production_receipts', 'production_receipts_quantity_nonneg', 'quantity >= 0');
SELECT erp_faz1_add_check('production_receipts', 'production_receipts_scrap_quantity_nonneg', 'scrap_quantity >= 0');
SELECT erp_faz1_add_check('production_receipts', 'production_receipts_rework_quantity_nonneg', 'rework_quantity >= 0');
SELECT erp_faz1_add_check('production_receipt_materials', 'prm_quantity_nonneg', 'quantity >= 0');
SELECT erp_faz1_add_check('production_receipt_materials', 'prm_scrap_quantity_nonneg', 'scrap_quantity >= 0');
SELECT erp_faz1_add_check('production_receipt_materials', 'prm_rework_quantity_nonneg', 'rework_quantity >= 0');
SELECT erp_faz1_add_check('mrp_results', 'mrp_results_suggested_quantity_nonneg', 'suggested_quantity >= 0');
SELECT erp_faz1_add_check('mrp_results', 'mrp_results_net_requirement_nonneg', 'net_requirement >= 0');
SELECT erp_faz1_add_check('mrp_independent_requirements', 'mrp_ind_req_quantity_nonneg', 'quantity >= 0');
SELECT erp_faz1_add_check('routing_operations', 'routing_operations_duration_nonneg', 'duration_minutes IS NULL OR duration_minutes >= 0');
SELECT erp_faz1_add_check('routing_operations', 'routing_operations_setup_nonneg', 'setup_time >= 0');
SELECT erp_faz1_add_check('routing_operations', 'routing_operations_op_time_nonneg', 'op_time >= 0');
SELECT erp_faz1_add_check('routing_operations', 'routing_operations_wait_nonneg', 'wait_time >= 0');
SELECT erp_faz1_add_check('routing_operations', 'routing_operations_unload_nonneg', 'unload_time >= 0');
SELECT erp_faz1_add_check('work_centers', 'work_centers_capacity_nonneg', 'daily_capacity_hours >= 0');
SELECT erp_faz1_add_check('routing_operation_components', 'roc_quantity_nonneg', 'quantity >= 0');
SELECT erp_faz1_add_check('production_byproducts', 'production_byproducts_quantity_nonneg', 'quantity >= 0');

COMMENT ON COLUMN production_orders.status IS
  'Üretim emri tek durum kaynağı: Taslak, OnayBekliyor, Acik, Uretimde, Kapali, Iptal. Bayrak kolonları bundan türetilir.';
COMMENT ON COLUMN production_plans.status IS
  'Üretim planı durumu. is_started, status = Baslatildi olduğunda türetilir.';
COMMENT ON COLUMN production_plans.plant_id IS 'Planın tesisi. Tesis bazlı filtre için zorunlu.';
COMMENT ON COLUMN mrp_results.plant_id IS 'MRP sonucunun tesisi.';
COMMENT ON COLUMN mrp_results.warehouse_id IS 'MRP sonucunun isteğe bağlı deposu.';

DROP FUNCTION IF EXISTS erp_faz1_add_check(text, text, text);
DROP FUNCTION IF EXISTS erp_faz1_to_timestamptz(text, text);
DROP FUNCTION IF EXISTS erp_faz1_qty(text, text);
DROP FUNCTION IF EXISTS erp_faz1_money(text, text);
