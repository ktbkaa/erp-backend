-- 178 Depo, kalite, sevk ve fason şema bütünlüğü.

ALTER TABLE warehouses ADD COLUMN IF NOT EXISTS company_id integer;

UPDATE warehouses w
SET company_id = p.company_id
FROM plants p
WHERE p.id = w.plant_id AND w.company_id IS NULL;

UPDATE transfer_orders t
SET company_id = COALESCE(
  (SELECT p.company_id FROM plants p WHERE p.id = t.plant_id),
  (SELECT p.company_id FROM warehouses w JOIN plants p ON p.id = w.plant_id WHERE w.id = t.source_warehouse_id)
)
WHERE t.company_id IS NULL;

UPDATE goods_receipts g
SET company_id = COALESCE(
  (SELECT p.company_id FROM plants p WHERE p.id = g.plant_id),
  (SELECT p.company_id FROM warehouses w JOIN plants p ON p.id = w.plant_id WHERE w.id = g.warehouse_id)
)
WHERE g.company_id IS NULL;

UPDATE incoming_inspections i
SET company_id = COALESCE(
  (SELECT p.company_id FROM plants p WHERE p.id = i.plant_id),
  (SELECT p.company_id FROM warehouses w JOIN plants p ON p.id = w.plant_id WHERE w.id = i.source_warehouse_id)
)
WHERE i.company_id IS NULL;

UPDATE qc_orders q
SET company_id = COALESCE(
  q.company_id,
  (SELECT p.company_id FROM warehouses w JOIN plants p ON p.id = w.plant_id WHERE w.id = q.warehouse_id)
)
WHERE q.company_id IS NULL;

UPDATE shipment_orders s
SET company_id = COALESCE(
  s.company_id,
  (SELECT p.company_id FROM warehouses w JOIN plants p ON p.id = w.plant_id WHERE w.id = s.warehouse_id)
)
WHERE s.company_id IS NULL;

UPDATE delivery_notes d
SET company_id = COALESCE(
  (SELECT p.company_id FROM plants p WHERE p.id = d.plant_id),
  (SELECT p.company_id FROM warehouses w JOIN plants p ON p.id = w.plant_id WHERE w.id = d.warehouse_id)
)
WHERE d.company_id IS NULL;

UPDATE subcontract_shipments s
SET company_id = COALESCE(
  s.company_id,
  (SELECT o.company_id FROM subcontract_orders o WHERE o.id = s.order_id)
)
WHERE s.company_id IS NULL;

UPDATE subcontract_receipts r
SET company_id = COALESCE(
  r.company_id,
  (SELECT o.company_id FROM subcontract_orders o WHERE o.id = r.order_id)
)
WHERE r.company_id IS NULL;

ALTER TABLE shipment_orders ADD COLUMN IF NOT EXISTS plant_id integer REFERENCES plants(id);
ALTER TABLE qc_orders ADD COLUMN IF NOT EXISTS plant_id integer REFERENCES plants(id);

UPDATE shipment_orders s
SET plant_id = w.plant_id
FROM warehouses w
WHERE w.id = s.warehouse_id AND s.plant_id IS NULL;

UPDATE qc_orders q
SET plant_id = w.plant_id
FROM warehouses w
WHERE w.id = q.warehouse_id AND q.plant_id IS NULL;

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'warehouses','transfer_orders','goods_receipts','incoming_inspections','qc_orders',
    'shipment_orders','delivery_notes','subcontract_shipments','subcontract_receipts'
  ]
  LOOP
    EXECUTE format('UPDATE %I SET company_id = (SELECT id FROM companies ORDER BY id LIMIT 1) WHERE company_id IS NULL', t);
    EXECUTE format('ALTER TABLE %I ALTER COLUMN company_id SET NOT NULL', t);
    IF NOT EXISTS (
      SELECT 1 FROM pg_constraint WHERE conname = t || '_company_id_fkey'
    ) THEN
      EXECUTE format('ALTER TABLE %I ADD CONSTRAINT %I FOREIGN KEY (company_id) REFERENCES companies(id)', t, t || '_company_id_fkey');
    END IF;
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION erp_fill_company_id()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.company_id IS NULL AND TG_TABLE_NAME = 'warehouses' THEN
    SELECT company_id INTO NEW.company_id FROM plants WHERE id = NEW.plant_id;
  ELSIF NEW.company_id IS NULL AND TG_TABLE_NAME = 'transfer_orders' THEN
    SELECT COALESCE(
      (SELECT company_id FROM plants WHERE id = NEW.plant_id),
      (SELECT p.company_id FROM warehouses w JOIN plants p ON p.id = w.plant_id WHERE w.id = NEW.source_warehouse_id)
    ) INTO NEW.company_id;
  ELSIF NEW.company_id IS NULL THEN
    BEGIN
      SELECT p.company_id INTO NEW.company_id
      FROM warehouses w JOIN plants p ON p.id = w.plant_id
      WHERE w.id = NEW.warehouse_id;
    EXCEPTION WHEN undefined_column THEN
      NEW.company_id := NULL;
    END;
  END IF;
  IF NEW.company_id IS NULL AND TG_TABLE_NAME IN ('subcontract_shipments', 'subcontract_receipts') THEN
    SELECT company_id INTO NEW.company_id FROM subcontract_orders WHERE id = NEW.order_id;
  END IF;
  RETURN NEW;
END;
$$;

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'warehouses','transfer_orders','goods_receipts','incoming_inspections','qc_orders',
    'shipment_orders','delivery_notes','subcontract_shipments','subcontract_receipts'
  ]
  LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS trg_%s_company_fill ON %I', t, t);
    EXECUTE format('CREATE TRIGGER trg_%s_company_fill BEFORE INSERT OR UPDATE OF company_id ON %I FOR EACH ROW EXECUTE FUNCTION erp_fill_company_id()', t, t);
  END LOOP;
END $$;

ALTER TABLE items DROP CONSTRAINT IF EXISTS items_item_code_key;
DROP INDEX IF EXISTS items_item_code_key;
CREATE UNIQUE INDEX IF NOT EXISTS items_company_item_code_uidx ON items (company_id, item_code);

ALTER TABLE goods_receipt_lines ALTER COLUMN quantity TYPE numeric(18,4);
ALTER TABLE shipment_order_lines ALTER COLUMN quantity TYPE numeric(18,4);
ALTER TABLE delivery_note_lines ALTER COLUMN quantity TYPE numeric(18,4);

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_name='goods_receipt_lines' AND column_name='accepted_flag'
  ) THEN
    ALTER TABLE goods_receipt_lines RENAME COLUMN accepted_flag TO accepted_quantity;
  END IF;
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_name='vendor_delivery_note_lines' AND column_name='accepted_flag'
  ) THEN
    ALTER TABLE vendor_delivery_note_lines RENAME COLUMN accepted_flag TO accepted_quantity;
  END IF;
END $$;

ALTER TABLE goods_receipt_lines ADD COLUMN IF NOT EXISTS accepted_flag numeric(18,4)
  GENERATED ALWAYS AS (accepted_quantity) STORED;
ALTER TABLE vendor_delivery_note_lines ADD COLUMN IF NOT EXISTS accepted_flag numeric(18,4)
  GENERATED ALWAYS AS (accepted_quantity) STORED;

ALTER TABLE qc_measurements ADD COLUMN IF NOT EXISTS numeric_value numeric(18,6);
UPDATE qc_measurements
SET numeric_value = measured_value::numeric
WHERE numeric_value IS NULL
  AND measured_value ~ '^-?[0-9]+([.][0-9]+)?$';

DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT table_name, column_name
    FROM information_schema.columns
    WHERE table_schema='public'
      AND column_name IN ('created_at', 'updated_at')
      AND data_type = 'timestamp without time zone'
  LOOP
    EXECUTE format(
      'ALTER TABLE %I ALTER COLUMN %I TYPE timestamptz USING %I AT TIME ZONE ''UTC''',
      r.table_name, r.column_name, r.column_name
    );
  END LOOP;
END $$;

UPDATE delivery_notes
SET carrier_title = COALESCE(NULLIF(carrier_title, ''), carrier_company, carrier)
WHERE carrier_title IS NULL OR carrier_title = '';

UPDATE delivery_notes
SET due_date = COALESCE(due_date, fin_due_date),
    fin_due_date = COALESCE(fin_due_date, due_date)
WHERE due_date IS NULL OR fin_due_date IS NULL;

UPDATE delivery_notes
SET total_withholding = COALESCE(total_withholding, withholding_amount),
    withholding_amount = COALESCE(withholding_amount, total_withholding)
WHERE total_withholding IS NULL OR withholding_amount IS NULL;

COMMENT ON COLUMN delivery_notes.carrier IS 'Deprecated. Kaynak alan carrier_title ile senkron tutulur.';
COMMENT ON COLUMN delivery_notes.carrier_company IS 'Deprecated. Kaynak alan carrier_title ile senkron tutulur.';
COMMENT ON COLUMN delivery_notes.fin_due_date IS 'Deprecated. Kaynak alan due_date ile senkron tutulur.';
COMMENT ON COLUMN delivery_notes.withholding_amount IS 'Deprecated. Kaynak alan total_withholding ile senkron tutulur.';

CREATE OR REPLACE FUNCTION erp_delivery_note_alias_sync()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.carrier_title := COALESCE(NULLIF(NEW.carrier_title, ''), NEW.carrier_company, NEW.carrier);
  NEW.carrier := COALESCE(NEW.carrier, NEW.carrier_title);
  NEW.carrier_company := COALESCE(NEW.carrier_company, NEW.carrier_title);
  NEW.due_date := COALESCE(NEW.due_date, NEW.fin_due_date);
  NEW.fin_due_date := COALESCE(NEW.fin_due_date, NEW.due_date);
  NEW.total_withholding := COALESCE(NEW.total_withholding, NEW.withholding_amount);
  NEW.withholding_amount := COALESCE(NEW.withholding_amount, NEW.total_withholding);
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_delivery_note_alias_sync ON delivery_notes;
CREATE TRIGGER trg_delivery_note_alias_sync
BEFORE INSERT OR UPDATE ON delivery_notes
FOR EACH ROW EXECUTE FUNCTION erp_delivery_note_alias_sync();

ALTER TABLE incoming_inspection_lines ADD COLUMN IF NOT EXISTS lot_id integer REFERENCES item_lots(id);

CREATE OR REPLACE FUNCTION erp_belge_kilit_guard()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  locked boolean;
  oldj jsonb;
  newj jsonb;
BEGIN
  IF erp_belge_kilit_bypass() THEN
    RETURN COALESCE(NEW, OLD);
  END IF;
  locked := COALESCE(OLD.status, '') IN ('Onayli', 'Tamamlandi', 'IrsaliyeDonustu', 'FaturayaDonustu');
  IF TG_OP = 'DELETE' THEN
    IF locked THEN
      PERFORM erp_belge_kilit_hata(
        format('%s silinemez: belge kilitli (durum: %s).', TG_TABLE_NAME, OLD.status),
        format('%s.id=%s', TG_TABLE_NAME, OLD.id),
        'Kilitli belge silinemez.'
      );
    END IF;
    RETURN OLD;
  END IF;
  IF locked THEN
    oldj := to_jsonb(OLD) - 'status' - 'updated_at' - 'approved_at' - 'approved_by' - 'approved_by_user_id';
    newj := to_jsonb(NEW) - 'status' - 'updated_at' - 'approved_at' - 'approved_by' - 'approved_by_user_id';
    IF oldj IS DISTINCT FROM newj THEN
      PERFORM erp_belge_kilit_hata(
        format('%s kilitli: onaylı veya tamamlanmış belgenin kritik alanları değiştirilemez (durum: %s).', TG_TABLE_NAME, OLD.status),
        format('%s.id=%s', TG_TABLE_NAME, OLD.id),
        'Kilitli belgede yalnız durum geçişi yapılabilir.'
      );
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'transfer_orders','incoming_inspections','qc_orders','shipment_orders',
    'subcontract_shipments','subcontract_receipts'
  ]
  LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS trg_%s_belge_kilit ON %I', t, t);
    EXECUTE format(
      'CREATE TRIGGER trg_%s_belge_kilit BEFORE UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION erp_belge_kilit_guard()',
      t, t
    );
  END LOOP;
END $$;
