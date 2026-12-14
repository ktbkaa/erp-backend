-- Ölçek testi veri üretici: MARVEL (company_id=8) üzerine sentetik hacim ekler. YALNIZ ayrı bir ölçek veritabanında çalıştırın.
--   createdb ktb_scale && pg_restore -d ktb_scale --no-owner backups/<son>.dump && DB_NAME=ktb_scale npm run migrate
--   psql ktb_scale -f scripts/sql/olcek-veri.sql
--   DB_NAME=ktb_scale PORT=3100 node index.js &
--   npm run qa:yuk -- --taban=http://127.0.0.1:3100 --firma=8 --istek=30 --es=10 --cikti=/tmp/yuk-olcek.json
-- Tetikleyiciler (stok bakiyesi, belge kilidi) bilinçli olarak kapatılır: amaç liste/rapor uçlarının hacim altındaki yanıtıdır.
SET session_replication_role = replica;
CREATE TEMP TABLE ref AS SELECT
  (SELECT id FROM items WHERE company_id=8 ORDER BY id LIMIT 1) item_id,
  (SELECT id FROM warehouses WHERE company_id=8 ORDER BY id LIMIT 1) wh_id,
  (SELECT id FROM partners WHERE company_id=8 AND partner_type='Musteri' ORDER BY id LIMIT 1) partner_id,
  (SELECT partner_code FROM partners WHERE company_id=8 AND partner_type='Musteri' ORDER BY id LIMIT 1) pcode,
  (SELECT id FROM plants WHERE company_id=8 LIMIT 1) plant_id,
  (SELECT id FROM gl_accounts ORDER BY id LIMIT 1) acc1,
  (SELECT id FROM gl_accounts ORDER BY id OFFSET 1 LIMIT 1) acc2;

INSERT INTO stock_movements (movement_no, movement_type, warehouse_id, plant_id, company_id, movement_date, description)
SELECT 'SCL-'||g, CASE WHEN g%2=0 THEN 'STOK_GIRIS' ELSE 'STOK_CIKIS' END, ref.wh_id, ref.plant_id, 8, DATE '2026-08-17' + (g % 118), 'ölçek testi '||g
  FROM generate_series(1,200000) g, ref;
INSERT INTO stock_movement_lines (movement_id, item_id, quantity, direction)
SELECT m.id, ref.item_id, 1 + (m.id % 9), CASE WHEN m.movement_type='STOK_GIRIS' THEN 1 ELSE -1 END
  FROM stock_movements m, ref WHERE m.movement_no LIKE 'SCL-%';
INSERT INTO invoices (invoice_no, partner_id, company_id, invoice_type, status, invoice_date, total_amount, net_amount, tax_amount, payable_amount, remaining_amount, is_posted)
SELECT 'SCL-F'||g, ref.partner_id, 8, 'Satis', 'Onayli', DATE '2026-08-17' + (g % 118), 1000, 1000, 200, 1200, CASE WHEN g%3=0 THEN 1200 ELSE 0 END, false
  FROM generate_series(1,60000) g, ref;
INSERT INTO sales_orders (order_no, partner_code, order_type, partner_id, company_id, plant_id, order_date, status, total_amount)
SELECT 'SCL-S'||g, ref.pcode, 'SatisSiparis', ref.partner_id, 8, ref.plant_id, DATE '2026-08-17'+(g%118), 'Onayli', 1000 FROM generate_series(1,30000) g, ref;
INSERT INTO production_orders (order_no, item_id, planned_quantity, company_id, plant_id, status, start_date)
SELECT 'SCL-E'||g, ref.item_id, 100, 8, ref.plant_id, 'Kapali', DATE '2026-08-17'+(g%118) FROM generate_series(1,15000) g, ref;
INSERT INTO qc_orders (order_no, direction, item_id, warehouse_id, quantity, company_id, status)
SELECT 'SCL-Q'||g, 'GKK', ref.item_id, ref.wh_id, 10, 8, 'Onayli' FROM generate_series(1,30000) g, ref;
INSERT INTO journal_entries (document_no, document_date, company_id, status, is_locked, journal_number)
SELECT 'SCL-J'||g, DATE '2026-08-17'+(g%118), 8, 'Onayli', true, 1000+g FROM generate_series(1,60000) g;
INSERT INTO journal_entry_lines (document_id, account_id, debit, credit)
SELECT j.id, ref.acc1, 100, 0 FROM journal_entries j, ref WHERE j.document_no LIKE 'SCL-J%'
UNION ALL SELECT j.id, ref.acc2, 0, 100 FROM journal_entries j, ref WHERE j.document_no LIKE 'SCL-J%';
INSERT INTO partner_ledger_entries (movement_no, partner_id, direction, amount, company_id, movement_date, amount_try)
SELECT 'SCL-L'||g, ref.partner_id, CASE WHEN g%2=0 THEN 'Borc' ELSE 'Alacak' END, 100, 8, DATE '2026-08-17'+(g%118), 100 FROM generate_series(1,80000) g, ref;
INSERT INTO audit_logs (table_name, action, user_code, request_path)
SELECT 'api', 'GET', 'owner', '/items?x='||g FROM generate_series(1,300000) g;
ANALYZE;
