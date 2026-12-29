-- BI / raporlama altyapısı: semantik görünümler, özet MV, kayıtlı rapor ve pano.
-- Eklemeli migration; mevcut tabloları silmez. Stok bakiyesine yazmaz.

CREATE SCHEMA IF NOT EXISTS bi;

-- ---------------------------------------------------------------------------
-- Semantik görünümler (salt okunur kaynak; firma damgası company_id)
-- ---------------------------------------------------------------------------

CREATE OR REPLACE VIEW bi.v_satis_fatura_satir AS
SELECT
  i.company_id,
  i.id AS fatura_id,
  i.invoice_no AS fatura_no,
  i.invoice_date AS fatura_tarihi,
  to_char(i.invoice_date, 'YYYY-MM') AS ay,
  i.invoice_type AS fatura_tipi,
  i.status AS durum,
  i.partner_id AS cari_id,
  p.partner_code AS cari_kodu,
  COALESCE(NULLIF(i.partner_title, ''), p.partner_name) AS cari_adi,
  l.item_id AS stok_id,
  s.item_code AS stok_kodu,
  s.item_name AS stok_adi,
  l.quantity AS miktar,
  l.unit_price AS birim_fiyat,
  COALESCE(l.amount_ex_tax, l.total_amount, 0) AS net_tutar,
  COALESCE(l.vat_amount, 0) AS kdv_tutar,
  l.unit_cost AS birim_maliyet,
  i.currency_code AS para_birimi
FROM invoices i
JOIN invoice_lines l ON l.invoice_id = i.id
LEFT JOIN partners p ON p.id = i.partner_id
LEFT JOIN items s ON s.id = l.item_id
WHERE COALESCE(i.is_deleted, FALSE) = FALSE
  AND i.invoice_type IN ('Satis', 'SatisIade');

CREATE OR REPLACE VIEW bi.v_satis_siparis AS
SELECT
  s.company_id,
  s.id AS siparis_id,
  s.order_no AS siparis_no,
  s.order_date AS siparis_tarihi,
  to_char(s.order_date, 'YYYY-MM') AS ay,
  s.status AS durum,
  s.partner_id AS cari_id,
  COALESCE(s.partner_code, c.partner_code) AS cari_kodu,
  COALESCE(s.partner_name, c.partner_name) AS cari_adi,
  l.item_id AS stok_id,
  COALESCE(st.item_code, l.item_code) AS stok_kodu,
  COALESCE(st.item_name, l.item_name) AS stok_adi,
  l.quantity AS miktar,
  COALESCE(l.shipped_quantity, 0) AS sevk_miktar,
  l.unit_price AS birim_fiyat,
  COALESCE(l.amount_ex_tax, l.total_amount, 0) AS net_tutar,
  l.unit_cost AS birim_maliyet,
  s.currency_code AS para_birimi,
  s.delivery_date AS termin
FROM sales_orders s
JOIN sales_order_lines l ON l.sales_order_id = s.id
LEFT JOIN partners c ON c.id = s.partner_id
LEFT JOIN items st ON st.id = l.item_id
WHERE COALESCE(s.is_deleted, FALSE) = FALSE;

CREATE OR REPLACE VIEW bi.v_stok_bakiye AS
SELECT
  b.company_id,
  b.warehouse_id AS depo_id,
  w.warehouse_code AS depo_kodu,
  w.warehouse_name AS depo_adi,
  b.item_id AS stok_id,
  i.item_code AS stok_kodu,
  i.item_name AS stok_adi,
  i.item_type AS stok_tipi,
  b.quantity AS miktar,
  COALESCE(b.reserved_quantity, 0) AS rezerve_miktar,
  b.avg_unit_cost AS ortalama_maliyet,
  b.total_cost AS toplam_maliyet,
  b.stock_status AS stok_durumu
FROM stock_balances b
JOIN items i ON i.id = b.item_id
LEFT JOIN warehouses w ON w.id = b.warehouse_id
WHERE COALESCE(i.is_deleted, FALSE) = FALSE;

CREATE OR REPLACE VIEW bi.v_cari_kart AS
SELECT
  c.company_id,
  c.id AS cari_id,
  c.partner_code AS cari_kodu,
  c.partner_name AS cari_adi,
  c.partner_type AS cari_tipi,
  c.province AS il,
  c.district AS ilce,
  c.country AS ulke,
  c.currency_code AS para_birimi,
  c.is_active AS aktif,
  c.payment_due_days AS vade_gun
FROM partners c
WHERE COALESCE(c.is_deleted, FALSE) = FALSE;

CREATE OR REPLACE VIEW bi.v_satinalma_siparis AS
SELECT
  s.company_id,
  s.id AS siparis_id,
  s.order_no AS siparis_no,
  s.order_date AS siparis_tarihi,
  to_char(s.order_date, 'YYYY-MM') AS ay,
  s.status AS durum,
  s.partner_id AS cari_id,
  c.partner_code AS cari_kodu,
  c.partner_name AS cari_adi,
  l.item_id AS stok_id,
  COALESCE(st.item_code, l.item_code) AS stok_kodu,
  COALESCE(st.item_name, l.item_name) AS stok_adi,
  l.quantity AS miktar,
  COALESCE(l.received_quantity, 0) AS teslim_miktar,
  l.unit_price AS birim_fiyat,
  COALESCE(l.amount_ex_tax, l.quantity * l.unit_price, 0) AS net_tutar,
  s.currency_code AS para_birimi,
  s.delivery_date AS termin
FROM purchase_orders s
JOIN purchase_order_lines l ON l.purchase_order_id = s.id
LEFT JOIN partners c ON c.id = s.partner_id
LEFT JOIN items st ON st.id = l.item_id
WHERE COALESCE(s.is_deleted, FALSE) = FALSE;

CREATE OR REPLACE VIEW bi.v_uretim_emri AS
SELECT
  e.company_id,
  e.id AS emir_id,
  e.order_no AS emir_no,
  COALESCE(e.order_date, e.start_date) AS emir_tarihi,
  to_char(COALESCE(e.order_date, e.start_date), 'YYYY-MM') AS ay,
  e.status AS durum,
  e.item_id AS stok_id,
  i.item_code AS stok_kodu,
  i.item_name AS stok_adi,
  e.planned_quantity AS plan_miktar,
  COALESCE(e.produced_quantity, 0) AS uretilen_miktar,
  GREATEST(COALESCE(e.planned_quantity, 0) - COALESCE(e.produced_quantity, 0), 0) AS kalan_miktar,
  e.start_date AS baslangic,
  e.plant_id AS is_yeri_id
FROM production_orders e
LEFT JOIN items i ON i.id = e.item_id
WHERE COALESCE(e.is_deleted, FALSE) = FALSE;

CREATE OR REPLACE VIEW bi.v_finans_yevmiye_satir AS
SELECT
  j.company_id,
  j.id AS fis_id,
  j.document_no AS fis_no,
  j.document_date AS fis_tarihi,
  to_char(j.document_date, 'YYYY-MM') AS ay,
  j.status AS durum,
  j.voucher_type AS fis_tipi,
  a.account_code AS hesap_kodu,
  a.account_name AS hesap_adi,
  l.debit AS borc,
  l.credit AS alacak,
  COALESCE(l.debit, 0) - COALESCE(l.credit, 0) AS net,
  l.cost_center AS maliyet_merkezi,
  l.project_code AS proje_kodu
FROM journal_entries j
JOIN journal_entry_lines l ON l.document_id = j.id
LEFT JOIN gl_accounts a ON a.id = l.account_id;

-- Ağır özet: satış faturaları aylık. CONCURRENTLY yenileme için tekil indeks şart.
CREATE MATERIALIZED VIEW IF NOT EXISTS bi.mv_satis_aylik AS
SELECT
  company_id,
  ay,
  COUNT(DISTINCT fatura_id)::int AS fatura_adet,
  COALESCE(SUM(miktar), 0) AS miktar,
  COALESCE(SUM(net_tutar), 0) AS net_tutar,
  COALESCE(SUM(kdv_tutar), 0) AS kdv_tutar
FROM bi.v_satis_fatura_satir
WHERE durum IS DISTINCT FROM 'Iptal'
GROUP BY company_id, ay
WITH NO DATA;

CREATE UNIQUE INDEX IF NOT EXISTS mv_satis_aylik_uidx
  ON bi.mv_satis_aylik (company_id, ay);

-- İlk doldurma (boş DB'de de güvenli)
REFRESH MATERIALIZED VIEW bi.mv_satis_aylik;

CREATE OR REPLACE VIEW bi.v_satis_aylik_ozet AS
SELECT company_id, ay, fatura_adet, miktar, net_tutar, kdv_tutar
FROM bi.mv_satis_aylik;

-- ---------------------------------------------------------------------------
-- Katalog kaydı (kod kataloğunun DB yansıması; tasarımcı keşfi için)
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS bi_dataset_registry (
  dataset_id VARCHAR(80) PRIMARY KEY,
  title_tr VARCHAR(160) NOT NULL,
  module_code VARCHAR(40) NOT NULL,
  source_name VARCHAR(120) NOT NULL,
  source_kind VARCHAR(20) NOT NULL DEFAULT 'view',
  catalog_json JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ---------------------------------------------------------------------------
-- Kayıtlı rapor / pano (sürümlü)
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS bi_reports (
  id SERIAL PRIMARY KEY,
  company_id INTEGER NOT NULL REFERENCES companies(id),
  owner_user_id INTEGER REFERENCES users(id),
  owner_user_code VARCHAR(40),
  title VARCHAR(200) NOT NULL,
  description TEXT,
  current_version INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS bi_report_versions (
  id SERIAL PRIMARY KEY,
  report_id INTEGER NOT NULL REFERENCES bi_reports(id) ON DELETE CASCADE,
  version_no INTEGER NOT NULL,
  query_json JSONB NOT NULL,
  chart_type VARCHAR(40),
  chart_json JSONB,
  created_by VARCHAR(40),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (report_id, version_no)
);

CREATE TABLE IF NOT EXISTS bi_dashboards (
  id SERIAL PRIMARY KEY,
  company_id INTEGER NOT NULL REFERENCES companies(id),
  owner_user_id INTEGER REFERENCES users(id),
  owner_user_code VARCHAR(40),
  title VARCHAR(200) NOT NULL,
  description TEXT,
  current_version INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS bi_dashboard_versions (
  id SERIAL PRIMARY KEY,
  dashboard_id INTEGER NOT NULL REFERENCES bi_dashboards(id) ON DELETE CASCADE,
  version_no INTEGER NOT NULL,
  layout_json JSONB NOT NULL,
  created_by VARCHAR(40),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (dashboard_id, version_no)
);

CREATE TABLE IF NOT EXISTS bi_shares (
  id SERIAL PRIMARY KEY,
  company_id INTEGER NOT NULL REFERENCES companies(id),
  resource_type VARCHAR(20) NOT NULL CHECK (resource_type IN ('rapor', 'pano')),
  resource_id INTEGER NOT NULL,
  grantee_user_id INTEGER REFERENCES users(id),
  grantee_user_code VARCHAR(40),
  created_by VARCHAR(40),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_bi_reports_company ON bi_reports (company_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_bi_dashboards_company ON bi_dashboards (company_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_bi_shares_res ON bi_shares (resource_type, resource_id);
CREATE INDEX IF NOT EXISTS idx_bi_shares_user ON bi_shares (company_id, grantee_user_id);

-- Çalıştırma / dışa aktarma denetimi (tutar/IBAN yazılmaz)
CREATE TABLE IF NOT EXISTS bi_query_audit (
  id SERIAL PRIMARY KEY,
  company_id INTEGER,
  user_code VARCHAR(40),
  action VARCHAR(40) NOT NULL,
  dataset_id VARCHAR(80),
  report_id INTEGER,
  row_count INTEGER,
  duration_ms INTEGER,
  cache_hit BOOLEAN NOT NULL DEFAULT FALSE,
  status VARCHAR(20) NOT NULL DEFAULT 'ok',
  error_code VARCHAR(60),
  request_json JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_bi_query_audit_company ON bi_query_audit (company_id, created_at DESC);

-- Arka plan iş çıktıları (pg-boss kuyruğuna ek iz)
CREATE TABLE IF NOT EXISTS bi_jobs (
  id SERIAL PRIMARY KEY,
  company_id INTEGER NOT NULL REFERENCES companies(id),
  user_id INTEGER REFERENCES users(id),
  user_code VARCHAR(40),
  job_type VARCHAR(40) NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'bekliyor',
  payload_json JSONB,
  result_path TEXT,
  error_text TEXT,
  boss_job_id VARCHAR(80),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  finished_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_bi_jobs_company ON bi_jobs (company_id, created_at DESC);

CREATE TABLE IF NOT EXISTS bi_mv_refresh_log (
  id SERIAL PRIMARY KEY,
  view_name VARCHAR(80) NOT NULL,
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  finished_at TIMESTAMPTZ,
  ok BOOLEAN,
  error_text TEXT
);
