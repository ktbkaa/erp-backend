-- Kullanıcı oturumu, lisans kullanımı, işlem takibi ve ekran paylaşımı.

CREATE TABLE IF NOT EXISTS user_sessions (
  id SERIAL PRIMARY KEY,
  session_uid varchar(64) NOT NULL UNIQUE,
  user_id integer NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  user_code varchar(80) NOT NULL,
  company_id integer REFERENCES companies(id),
  plant_id integer,
  login_at timestamptz NOT NULL DEFAULT now(),
  last_activity_at timestamptz NOT NULL DEFAULT now(),
  logout_at timestamptz,
  ip_address varchar(80),
  device_info varchar(200),
  os_name varchar(80),
  browser_name varchar(80),
  user_agent text,
  status varchar(20) NOT NULL DEFAULT 'Aktif',
  token_hash varchar(128),
  refresh_token_hash varchar(128),
  license_held boolean NOT NULL DEFAULT FALSE,
  operations_blocked boolean NOT NULL DEFAULT FALSE,
  close_reason varchar(200),
  closed_by varchar(80),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS user_sessions_status_idx ON user_sessions (status, last_activity_at);
CREATE INDEX IF NOT EXISTS user_sessions_token_idx ON user_sessions (token_hash);

CREATE TABLE IF NOT EXISTS user_session_events (
  id SERIAL PRIMARY KEY,
  session_id integer NOT NULL REFERENCES user_sessions(id) ON DELETE CASCADE,
  event_type varchar(40) NOT NULL,
  detail text,
  actor_user_code varchar(80),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS user_active_operations (
  id SERIAL PRIMARY KEY,
  session_id integer REFERENCES user_sessions(id) ON DELETE SET NULL,
  user_id integer REFERENCES users(id) ON DELETE SET NULL,
  request_path varchar(200),
  method varchar(10),
  backend_pid integer,
  status varchar(20) NOT NULL DEFAULT 'Calisiyor',
  cancel_requested boolean NOT NULL DEFAULT FALSE,
  started_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  result_note text
);

CREATE TABLE IF NOT EXISTS user_session_interventions (
  id SERIAL PRIMARY KEY,
  session_id integer NOT NULL REFERENCES user_sessions(id) ON DELETE CASCADE,
  action varchar(40) NOT NULL,
  actor_user_code varchar(80),
  reason text,
  report_json jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS license_usage_records (
  id SERIAL PRIMARY KEY,
  session_id integer REFERENCES user_sessions(id) ON DELETE SET NULL,
  user_id integer REFERENCES users(id) ON DELETE SET NULL,
  action varchar(20) NOT NULL,
  license_capacity integer,
  active_count integer,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS screen_share_requests (
  id SERIAL PRIMARY KEY,
  session_id integer NOT NULL REFERENCES user_sessions(id) ON DELETE CASCADE,
  requester_user_code varchar(80) NOT NULL,
  status varchar(20) NOT NULL DEFAULT 'Bekliyor',
  offer_sdp text,
  answer_sdp text,
  created_at timestamptz NOT NULL DEFAULT now(),
  responded_at timestamptz,
  ended_at timestamptz
);

CREATE TABLE IF NOT EXISTS screen_share_signals (
  id SERIAL PRIMARY KEY,
  request_id integer NOT NULL REFERENCES screen_share_requests(id) ON DELETE CASCADE,
  sender varchar(20) NOT NULL,
  payload text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
