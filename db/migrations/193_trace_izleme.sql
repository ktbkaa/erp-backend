-- Merkezi trace oturumları, olaylar, hata kayıtları ve analiz sonuçları.

CREATE TABLE IF NOT EXISTS trace_sessions (
  id SERIAL PRIMARY KEY,
  trace_no varchar(40) NOT NULL UNIQUE,
  user_id integer NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  session_id integer REFERENCES user_sessions(id) ON DELETE SET NULL,
  company_id integer REFERENCES companies(id),
  plant_id integer,
  started_at timestamptz NOT NULL DEFAULT now(),
  ended_at timestamptz,
  status varchar(20) NOT NULL DEFAULT 'AKTIF',
  started_by varchar(80),
  stopped_by varchar(80),
  event_count integer NOT NULL DEFAULT 0,
  error_count integer NOT NULL DEFAULT 0,
  critical_count integer NOT NULL DEFAULT 0,
  result_text varchar(40),
  archived_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS trace_sessions_one_active
  ON trace_sessions (user_id) WHERE status = 'AKTIF';
CREATE INDEX IF NOT EXISTS trace_sessions_user_idx ON trace_sessions (user_id, started_at DESC);
CREATE INDEX IF NOT EXISTS trace_sessions_company_idx ON trace_sessions (company_id, started_at DESC);
CREATE INDEX IF NOT EXISTS trace_sessions_status_idx ON trace_sessions (status, started_at DESC);

CREATE TABLE IF NOT EXISTS trace_events (
  id SERIAL PRIMARY KEY,
  trace_id integer NOT NULL REFERENCES trace_sessions(id) ON DELETE CASCADE,
  seq_no integer NOT NULL,
  event_at timestamptz NOT NULL DEFAULT now(),
  event_type varchar(30) NOT NULL,
  severity varchar(20) NOT NULL DEFAULT 'bilgi',
  user_action varchar(120),
  module_name varchar(80),
  screen_id varchar(80),
  http_method varchar(10),
  endpoint varchar(200),
  controller_name varchar(120),
  service_name varchar(120),
  sql_text text,
  sql_params text,
  sql_command varchar(20),
  sql_duration_ms numeric(12,2),
  row_count integer,
  duration_ms numeric(12,2),
  http_status integer,
  error_code varchar(40),
  error_message text,
  stack_trace text,
  tx_state varchar(20),
  correlation_id varchar(80),
  request_id varchar(80),
  table_name varchar(80),
  is_slow boolean NOT NULL DEFAULT FALSE,
  detail_json jsonb
);

CREATE INDEX IF NOT EXISTS trace_events_trace_seq_idx ON trace_events (trace_id, seq_no);
CREATE INDEX IF NOT EXISTS trace_events_trace_type_idx ON trace_events (trace_id, event_type);
CREATE INDEX IF NOT EXISTS trace_events_trace_sev_idx ON trace_events (trace_id, severity);
CREATE UNIQUE INDEX IF NOT EXISTS trace_events_trace_seq_uq ON trace_events (trace_id, seq_no);

CREATE TABLE IF NOT EXISTS trace_errors (
  id SERIAL PRIMARY KEY,
  trace_id integer NOT NULL REFERENCES trace_sessions(id) ON DELETE CASCADE,
  event_id integer REFERENCES trace_events(id) ON DELETE SET NULL,
  error_code varchar(40),
  severity varchar(20) NOT NULL,
  message text,
  is_root boolean NOT NULL DEFAULT FALSE,
  root_event_id integer,
  correlation_id varchar(80),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS trace_errors_trace_idx ON trace_errors (trace_id, id);

CREATE TABLE IF NOT EXISTS trace_analyses (
  id SERIAL PRIMARY KEY,
  trace_id integer NOT NULL REFERENCES trace_sessions(id) ON DELETE CASCADE,
  summary_text text,
  module_name varchar(80),
  screen_id varchar(80),
  error_at timestamptz,
  technical_text text,
  probable_cause text,
  user_impact text,
  completed boolean,
  tx_outcome varchar(20),
  suggestion text,
  root_error_code varchar(40),
  analysis_json jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS trace_analyses_trace_idx ON trace_analyses (trace_id, id DESC);

CREATE TABLE IF NOT EXISTS trace_error_definitions (
  id SERIAL PRIMARY KEY,
  error_code varchar(40) NOT NULL UNIQUE,
  category varchar(40) NOT NULL,
  severity varchar(20) NOT NULL,
  explanation_tr text NOT NULL,
  suggestion_tr text NOT NULL
);

CREATE TABLE IF NOT EXISTS trace_review_logs (
  id SERIAL PRIMARY KEY,
  trace_id integer NOT NULL REFERENCES trace_sessions(id) ON DELETE CASCADE,
  actor_user_code varchar(80),
  action varchar(30) NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO trace_error_definitions (error_code, category, severity, explanation_tr, suggestion_tr) VALUES
  ('23503', 'foreign_key', 'hata', 'Bu kayıt, başka bir tabloda kullanılan bir veriye bağlı olduğu için silinemedi veya güncellenemedi. İlgili kaydı kullanan bağlantılı kayıtlar kontrol edilmelidir.', 'Bağlı kayıtları bulun, ilişkiyi düzeltin veya işlemi bağlı kayıtlar kaldırıldıktan sonra tekrarlayın.'),
  ('23505', 'unique', 'hata', 'Kaydedilmeye çalışılan bilgi sistemde zaten mevcut. İlgili alanda benzersiz olması gereken bir değer tekrar kullanılmış.', 'Aynı kod veya benzersiz değeri kontrol edin ve farklı bir değer girin.'),
  ('23502', 'not_null', 'hata', 'Zorunlu bir alan boş bırakıldığı için kayıt yazılamadı.', 'Zorunlu alanları doldurup işlemi yeniden kaydedin.'),
  ('23514', 'check', 'hata', 'Girilen değer izin verilen kuralların dışında kaldığı için kayıt reddedildi.', 'Alan değerini izin verilen aralığa veya listeye göre düzeltin.'),
  ('40P01', 'deadlock', 'kritik', 'İki işlem birbirinin kilitlediği kaydı beklediği için veritabanı işlemi durduruldu.', 'İşlemi kısa süre sonra yeniden deneyin. Aynı kayıtlar üzerinde eşzamanlı işlemleri azaltın.'),
  ('57014', 'timeout', 'kritik', 'Sorgu izin verilen sürede tamamlanamadığı için iptal edildi.', 'Filtreleri daraltın ve işlemi yeniden deneyin. Sorgu uzun sürüyorsa sistem yöneticisine bildirin.'),
  ('40001', 'serialization', 'hata', 'Eşzamanlı güncelleme çakışması nedeniyle işlem geri alındı.', 'Kaydı yenileyip işlemi tekrar kaydedin.'),
  ('08006', 'connection', 'kritik', 'Veritabanı bağlantısı işlem sırasında koptu.', 'Bağlantının düzelmesini bekleyip işlemi yeniden deneyin. Sorun sürerse sistem yöneticisine bildirin.'),
  ('08001', 'connection', 'kritik', 'Veritabanına bağlanılamadı.', 'Veritabanı servisinin ayakta olduğunu kontrol edin.'),
  ('53300', 'connection', 'kritik', 'Veritabanı bağlantı limiti dolduğu için işlem başlatılamadı.', 'Açık işlemlerin bitmesini bekleyip yeniden deneyin.'),
  ('42P01', 'sql', 'kritik', 'Sorguda adı geçen tablo bulunamadı.', 'İlgili ekranın veritabanı nesnelerini ve migration durumunu kontrol edin.'),
  ('42703', 'sql', 'kritik', 'Sorguda adı geçen kolon bulunamadı.', 'Ekran ile veritabanı şemasının uyumunu kontrol edin.'),
  ('22P02', 'data', 'hata', 'Girilen değer beklenen sayı, tarih veya veri biçimine uymuyor.', 'Alan biçimini kontrol edip değeri düzeltin.'),
  ('ECONNREFUSED', 'connection', 'kritik', 'Bağlanılmak istenen servis bağlantıyı reddetti.', 'İlgili servisin çalıştığını kontrol edip işlemi yeniden deneyin.'),
  ('ETIMEDOUT', 'timeout', 'kritik', 'İşlem zaman aşımına uğradı.', 'Ağı ve servis yanıt süresini kontrol edip işlemi yeniden deneyin.')
ON CONFLICT (error_code) DO NOTHING;
