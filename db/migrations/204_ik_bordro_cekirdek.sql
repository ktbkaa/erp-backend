-- İK / Bordro çekirdeği: mevzuat parametre sürümleme, kazanç-kesinti tanımları, puantaj özeti,
-- ücret tarihçesi, borç/taksit, bordro durum makinesi + olay günlüğü, ödeme listesi, muhasebe eşleme.
-- Mevcut veri silinmez; yalnızca eklenir / kısıtlar genişletilir.

-- ---------------------------------------------------------------- Parametre sürümleme
ALTER TABLE hr_payroll_param_sets
  ADD COLUMN IF NOT EXISTS status VARCHAR(20) NOT NULL DEFAULT 'Onayli',
  ADD COLUMN IF NOT EXISTS version_no INT NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS legal_basis TEXT,
  ADD COLUMN IF NOT EXISTS verified_at DATE,
  ADD COLUMN IF NOT EXISTS verified_by VARCHAR(120),
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP;
ALTER TABLE hr_payroll_param_sets DROP CONSTRAINT IF EXISTS hr_payroll_param_sets_status_check;
ALTER TABLE hr_payroll_param_sets
  ADD CONSTRAINT hr_payroll_param_sets_status_check CHECK (status IN ('Taslak','Onayli','Pasif'));

-- Testlerden kalan boş setler bordro hesabında seçilmesin (silinmez, taslak yapılır).
UPDATE hr_payroll_param_sets s SET status='Taslak'
WHERE NOT EXISTS (SELECT 1 FROM hr_payroll_param_values v WHERE v.param_set_id=s.id)
  AND status='Onayli';

ALTER TABLE hr_payroll_param_values
  ADD COLUMN IF NOT EXISTS valid_from DATE,
  ADD COLUMN IF NOT EXISTS valid_to DATE,
  ADD COLUMN IF NOT EXISTS source_ref TEXT,
  ADD COLUMN IF NOT EXISTS verified_at DATE,
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP;
ALTER TABLE hr_payroll_param_values DROP CONSTRAINT IF EXISTS hr_payroll_param_values_param_set_id_param_key_key;
CREATE UNIQUE INDEX IF NOT EXISTS uq_hr_param_values_key_from
  ON hr_payroll_param_values (param_set_id, param_key, COALESCE(valid_from, DATE '1900-01-01'));

-- ---------------------------------------------------------------- Personel alanları
ALTER TABLE hr_employees
  ADD COLUMN IF NOT EXISTS insured_type VARCHAR(20) NOT NULL DEFAULT 'Normal',
  ADD COLUMN IF NOT EXISTS sgk_workplace_code VARCHAR(40),
  ADD COLUMN IF NOT EXISTS sgk_incentive_code VARCHAR(20),
  ADD COLUMN IF NOT EXISTS work_type VARCHAR(20) NOT NULL DEFAULT 'TamZamanli';
ALTER TABLE hr_employees DROP CONSTRAINT IF EXISTS hr_employees_insured_type_check;
ALTER TABLE hr_employees ADD CONSTRAINT hr_employees_insured_type_check
  CHECK (insured_type IN ('Normal','EmekliSGDP'));
ALTER TABLE hr_employees DROP CONSTRAINT IF EXISTS hr_employees_work_type_check;
ALTER TABLE hr_employees ADD CONSTRAINT hr_employees_work_type_check
  CHECK (work_type IN ('TamZamanli','KismiZamanli','Cagri','Uzaktan'));

-- Önceki işverenden devreden / yıl ortası girişte kümülatif GV matrahı
CREATE TABLE IF NOT EXISTS hr_employee_ytd_opening (
  id SERIAL PRIMARY KEY,
  employee_id INT NOT NULL REFERENCES hr_employees(id) ON DELETE CASCADE,
  company_id INT NOT NULL REFERENCES companies(id),
  year_no INT NOT NULL,
  cumulative_tax_base NUMERIC(18,2) NOT NULL DEFAULT 0,
  cumulative_gross NUMERIC(18,2) NOT NULL DEFAULT 0,
  source_note TEXT,
  created_by VARCHAR(80),
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (employee_id, year_no)
);

-- ---------------------------------------------------------------- Ücret tarihçesi
ALTER TABLE hr_employee_salaries
  ADD COLUMN IF NOT EXISTS wage_basis VARCHAR(10) NOT NULL DEFAULT 'Brut',
  ADD COLUMN IF NOT EXISTS change_reason VARCHAR(200),
  ADD COLUMN IF NOT EXISTS created_by VARCHAR(80);
ALTER TABLE hr_employee_salaries DROP CONSTRAINT IF EXISTS hr_employee_salaries_wage_type_check;
ALTER TABLE hr_employee_salaries ADD CONSTRAINT hr_employee_salaries_wage_type_check
  CHECK (wage_type IN ('Aylik','Gunluk','Saatlik','ParcaBasi'));
ALTER TABLE hr_employee_salaries DROP CONSTRAINT IF EXISTS hr_employee_salaries_wage_basis_check;
ALTER TABLE hr_employee_salaries ADD CONSTRAINT hr_employee_salaries_wage_basis_check
  CHECK (wage_basis IN ('Brut','Net'));
CREATE INDEX IF NOT EXISTS ix_hr_salaries_emp_from ON hr_employee_salaries (employee_id, effective_from DESC);

-- ---------------------------------------------------------------- Kazanç / kesinti tanımları
CREATE TABLE IF NOT EXISTS hr_pay_components (
  id SERIAL PRIMARY KEY,
  company_id INT REFERENCES companies(id),
  country_code VARCHAR(10) NOT NULL DEFAULT 'TR',
  component_code VARCHAR(40) NOT NULL,
  component_name VARCHAR(160) NOT NULL,
  kind VARCHAR(10) NOT NULL CHECK (kind IN ('Kazanc','Kesinti')),
  calc_type VARCHAR(20) NOT NULL DEFAULT 'Tutar' CHECK (calc_type IN ('Tutar','Saat','Gun','Adet')),
  amount_basis VARCHAR(10) NOT NULL DEFAULT 'Brut' CHECK (amount_basis IN ('Brut','Net')),
  sgk_taxable BOOLEAN NOT NULL DEFAULT TRUE,
  income_tax_taxable BOOLEAN NOT NULL DEFAULT TRUE,
  stamp_taxable BOOLEAN NOT NULL DEFAULT TRUE,
  exemption_type VARCHAR(20) NOT NULL DEFAULT 'Yok' CHECK (exemption_type IN ('Yok','YemekGunluk','SabitLimit','Tam')),
  exemption_limit NUMERIC(18,2),
  recurrence VARCHAR(20) NOT NULL DEFAULT 'Tekrarlayan' CHECK (recurrence IN ('Tekrarlayan','TekSeferlik')),
  system_code VARCHAR(30),
  gl_map_key VARCHAR(40),
  applies_to_group VARCHAR(40),
  valid_from DATE NOT NULL DEFAULT DATE '2000-01-01',
  valid_to DATE,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  description TEXT,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_hr_pay_components
  ON hr_pay_components (COALESCE(company_id, 0), country_code, component_code, valid_from);

CREATE TABLE IF NOT EXISTS hr_employee_components (
  id SERIAL PRIMARY KEY,
  company_id INT NOT NULL REFERENCES companies(id),
  employee_id INT NOT NULL REFERENCES hr_employees(id) ON DELETE CASCADE,
  component_id INT NOT NULL REFERENCES hr_pay_components(id),
  amount NUMERIC(18,2) NOT NULL DEFAULT 0,
  quantity NUMERIC(12,2),
  start_date DATE NOT NULL,
  end_date DATE,
  description TEXT,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_by VARCHAR(80),
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS ix_hr_emp_components ON hr_employee_components (employee_id, start_date);

-- Dönem bazlı tek seferlik / manuel kalemler
CREATE TABLE IF NOT EXISTS hr_payroll_entries (
  id SERIAL PRIMARY KEY,
  company_id INT NOT NULL REFERENCES companies(id),
  period_id INT NOT NULL REFERENCES hr_payroll_periods(id),
  employee_id INT NOT NULL REFERENCES hr_employees(id),
  component_id INT NOT NULL REFERENCES hr_pay_components(id),
  quantity NUMERIC(12,2),
  amount NUMERIC(18,2) NOT NULL,
  source VARCHAR(20) NOT NULL DEFAULT 'Manuel' CHECK (source IN ('Manuel','Puantaj','Import')),
  description TEXT,
  status VARCHAR(20) NOT NULL DEFAULT 'Bekliyor' CHECK (status IN ('Bekliyor','Onaylandi','Iptal')),
  created_by VARCHAR(80),
  approved_by VARCHAR(80),
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS ix_hr_payroll_entries ON hr_payroll_entries (period_id, employee_id);

-- ---------------------------------------------------------------- Puantaj: onay + özet
ALTER TABLE hr_leave_types
  ADD COLUMN IF NOT EXISTS payroll_category VARCHAR(12);
UPDATE hr_leave_types SET payroll_category = CASE
  WHEN leave_code = 'RAPOR' OR leave_name ILIKE '%rapor%' THEN 'Rapor'
  WHEN is_paid = FALSE THEN 'Ucretsiz'
  ELSE 'Ucretli' END
WHERE payroll_category IS NULL;
ALTER TABLE hr_leave_types ALTER COLUMN payroll_category SET DEFAULT 'Ucretli';
ALTER TABLE hr_leave_types DROP CONSTRAINT IF EXISTS hr_leave_types_payroll_category_check;
ALTER TABLE hr_leave_types ADD CONSTRAINT hr_leave_types_payroll_category_check
  CHECK (payroll_category IN ('Ucretli','Ucretsiz','Rapor'));

ALTER TABLE hr_attendance_days
  ADD COLUMN IF NOT EXISTS day_type VARCHAR(12),
  ADD COLUMN IF NOT EXISTS overtime_approved_minutes INT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS overtime_approved_by VARCHAR(80),
  ADD COLUMN IF NOT EXISTS overtime_approved_at TIMESTAMP WITH TIME ZONE;

CREATE TABLE IF NOT EXISTS hr_timesheets (
  id SERIAL PRIMARY KEY,
  company_id INT NOT NULL REFERENCES companies(id),
  period_id INT NOT NULL REFERENCES hr_payroll_periods(id),
  employee_id INT NOT NULL REFERENCES hr_employees(id),
  plan_work_days NUMERIC(6,2) NOT NULL DEFAULT 0,
  plan_minutes INT NOT NULL DEFAULT 0,
  act_work_days NUMERIC(6,2) NOT NULL DEFAULT 0,
  act_minutes INT NOT NULL DEFAULT 0,
  late_minutes INT NOT NULL DEFAULT 0,
  early_leave_minutes INT NOT NULL DEFAULT 0,
  absence_days NUMERIC(6,2) NOT NULL DEFAULT 0,
  paid_leave_days NUMERIC(6,2) NOT NULL DEFAULT 0,
  unpaid_leave_days NUMERIC(6,2) NOT NULL DEFAULT 0,
  sick_days NUMERIC(6,2) NOT NULL DEFAULT 0,
  overtime_minutes INT NOT NULL DEFAULT 0,
  overtime_unapproved_minutes INT NOT NULL DEFAULT 0,
  weekly_rest_work_days NUMERIC(6,2) NOT NULL DEFAULT 0,
  holiday_work_days NUMERIC(6,2) NOT NULL DEFAULT 0,
  night_minutes INT NOT NULL DEFAULT 0,
  pay_days NUMERIC(6,2) NOT NULL DEFAULT 30,
  sgk_days NUMERIC(6,2) NOT NULL DEFAULT 30,
  meal_days NUMERIC(6,2) NOT NULL DEFAULT 0,
  anomalies JSONB NOT NULL DEFAULT '[]'::jsonb,
  status VARCHAR(20) NOT NULL DEFAULT 'Taslak' CHECK (status IN ('Taslak','Kontrol','Onaylandi')),
  manual_override BOOLEAN NOT NULL DEFAULT FALSE,
  override_note TEXT,
  approved_by VARCHAR(80),
  approved_at TIMESTAMP WITH TIME ZONE,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (period_id, employee_id)
);

-- ---------------------------------------------------------------- Borç / avans taksitleri
CREATE TABLE IF NOT EXISTS hr_debts (
  id SERIAL PRIMARY KEY,
  company_id INT NOT NULL REFERENCES companies(id),
  debt_no VARCHAR(40) NOT NULL,
  employee_id INT NOT NULL REFERENCES hr_employees(id),
  kind VARCHAR(20) NOT NULL DEFAULT 'Borc' CHECK (kind IN ('Avans','Borc','Icra','Diger')),
  advance_id INT REFERENCES hr_advances(id),
  principal NUMERIC(18,2) NOT NULL CHECK (principal > 0),
  installment_count INT NOT NULL DEFAULT 1 CHECK (installment_count >= 1),
  start_year INT NOT NULL,
  start_month INT NOT NULL CHECK (start_month BETWEEN 1 AND 12),
  deducted_total NUMERIC(18,2) NOT NULL DEFAULT 0,
  status VARCHAR(20) NOT NULL DEFAULT 'Aktif' CHECK (status IN ('Aktif','Kapandi','Iptal')),
  creditor VARCHAR(160),
  description TEXT,
  created_by VARCHAR(80),
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (company_id, debt_no)
);
CREATE TABLE IF NOT EXISTS hr_debt_installments (
  id SERIAL PRIMARY KEY,
  debt_id INT NOT NULL REFERENCES hr_debts(id) ON DELETE CASCADE,
  employee_id INT NOT NULL REFERENCES hr_employees(id),
  installment_no INT NOT NULL,
  due_year INT NOT NULL,
  due_month INT NOT NULL CHECK (due_month BETWEEN 1 AND 12),
  amount NUMERIC(18,2) NOT NULL CHECK (amount > 0),
  deducted_amount NUMERIC(18,2) NOT NULL DEFAULT 0,
  status VARCHAR(20) NOT NULL DEFAULT 'Bekliyor' CHECK (status IN ('Bekliyor','Mahsup','Kismi','Iptal')),
  run_id INT,
  UNIQUE (debt_id, installment_no)
);
CREATE INDEX IF NOT EXISTS ix_hr_debt_inst_due ON hr_debt_installments (employee_id, due_year, due_month);

-- ---------------------------------------------------------------- Bordro durum makinesi
ALTER TABLE hr_payroll_periods DROP CONSTRAINT IF EXISTS hr_payroll_periods_status_check;
UPDATE hr_payroll_periods SET status = CASE status
  WHEN 'Acik' THEN 'Hazirlaniyor'
  WHEN 'Hesaplama' THEN 'Hesaplandi'
  WHEN 'Kontrol' THEN 'KontrolBekliyor'
  WHEN 'Onay' THEN 'Onaylandi'
  ELSE status END
WHERE status IN ('Acik','Hesaplama','Kontrol','Onay');
ALTER TABLE hr_payroll_periods ALTER COLUMN status SET DEFAULT 'Hazirlaniyor';
ALTER TABLE hr_payroll_periods ADD CONSTRAINT hr_payroll_periods_status_check
  CHECK (status IN ('Hazirlaniyor','PuantajBekliyor','Hesaplandi','KontrolBekliyor','Onaylandi','Kesin','OdemeAktarildi','Muhasebelesti','Iptal'));
ALTER TABLE hr_payroll_periods
  ADD COLUMN IF NOT EXISTS timesheet_policy VARCHAR(12) NOT NULL DEFAULT 'Zorunlu',
  ADD COLUMN IF NOT EXISTS plant_id INT;
ALTER TABLE hr_payroll_periods DROP CONSTRAINT IF EXISTS hr_payroll_periods_timesheet_policy_check;
ALTER TABLE hr_payroll_periods ADD CONSTRAINT hr_payroll_periods_timesheet_policy_check
  CHECK (timesheet_policy IN ('Zorunlu','Otomatik'));

ALTER TABLE hr_payroll_runs DROP CONSTRAINT IF EXISTS hr_payroll_runs_status_check;
UPDATE hr_payroll_runs SET status='Hazirlaniyor' WHERE status='Taslak';
ALTER TABLE hr_payroll_runs ALTER COLUMN status SET DEFAULT 'Hazirlaniyor';
ALTER TABLE hr_payroll_runs ADD CONSTRAINT hr_payroll_runs_status_check
  CHECK (status IN ('Hazirlaniyor','PuantajBekliyor','Hesaplandi','KontrolBekliyor','Onaylandi','Kesin','OdemeAktarildi','Muhasebelesti','Iptal'));
ALTER TABLE hr_payroll_runs
  ADD COLUMN IF NOT EXISTS run_type VARCHAR(12) NOT NULL DEFAULT 'Normal',
  ADD COLUMN IF NOT EXISTS parent_run_id INT REFERENCES hr_payroll_runs(id),
  ADD COLUMN IF NOT EXISTS param_snapshot JSONB,
  ADD COLUMN IF NOT EXISTS calc_version VARCHAR(30),
  ADD COLUMN IF NOT EXISTS approved_by VARCHAR(80),
  ADD COLUMN IF NOT EXISTS approved_at TIMESTAMP WITH TIME ZONE,
  ADD COLUMN IF NOT EXISTS finalized_by VARCHAR(80),
  ADD COLUMN IF NOT EXISTS paid_at TIMESTAMP WITH TIME ZONE,
  ADD COLUMN IF NOT EXISTS accounted_at TIMESTAMP WITH TIME ZONE,
  ADD COLUMN IF NOT EXISTS cancelled_at TIMESTAMP WITH TIME ZONE,
  ADD COLUMN IF NOT EXISTS cancel_reason TEXT,
  ADD COLUMN IF NOT EXISTS total_sgk_employer NUMERIC(18,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS total_income_tax NUMERIC(18,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS total_stamp_tax NUMERIC(18,2) NOT NULL DEFAULT 0;
ALTER TABLE hr_payroll_runs DROP CONSTRAINT IF EXISTS hr_payroll_runs_run_type_check;
ALTER TABLE hr_payroll_runs ADD CONSTRAINT hr_payroll_runs_run_type_check CHECK (run_type IN ('Normal','Fark','Duzeltme'));
CREATE UNIQUE INDEX IF NOT EXISTS uq_hr_payroll_run_active_normal
  ON hr_payroll_runs (period_id) WHERE run_type='Normal' AND status <> 'Iptal';

ALTER TABLE hr_payroll_lines
  ADD COLUMN IF NOT EXISTS wage_type VARCHAR(20),
  ADD COLUMN IF NOT EXISTS wage_basis VARCHAR(10),
  ADD COLUMN IF NOT EXISTS base_wage NUMERIC(18,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS pay_days NUMERIC(6,2),
  ADD COLUMN IF NOT EXISTS sgk_days NUMERIC(6,2),
  ADD COLUMN IF NOT EXISTS other_earnings NUMERIC(18,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS sgk_base NUMERIC(18,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS income_tax_gross NUMERIC(18,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS stamp_tax_base NUMERIC(18,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS income_tax_calculated NUMERIC(18,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS legal_deductions NUMERIC(18,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS net_legal NUMERIC(18,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS total_personal_deductions NUMERIC(18,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS employer_incentive_amount NUMERIC(18,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS insured_type VARCHAR(20),
  ADD COLUMN IF NOT EXISTS previous_cumulative_base NUMERIC(18,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS warnings JSONB,
  ADD COLUMN IF NOT EXISTS plant_id INT;

CREATE TABLE IF NOT EXISTS hr_payroll_line_items (
  id SERIAL PRIMARY KEY,
  line_id INT NOT NULL REFERENCES hr_payroll_lines(id) ON DELETE CASCADE,
  run_id INT NOT NULL REFERENCES hr_payroll_runs(id) ON DELETE CASCADE,
  employee_id INT NOT NULL REFERENCES hr_employees(id),
  kind VARCHAR(10) NOT NULL CHECK (kind IN ('Kazanc','Kesinti')),
  component_code VARCHAR(40) NOT NULL,
  component_name VARCHAR(160),
  quantity NUMERIC(12,2),
  amount NUMERIC(18,2) NOT NULL,
  sgk_amount NUMERIC(18,2) NOT NULL DEFAULT 0,
  income_tax_amount NUMERIC(18,2) NOT NULL DEFAULT 0,
  stamp_amount NUMERIC(18,2) NOT NULL DEFAULT 0,
  exempt_amount NUMERIC(18,2) NOT NULL DEFAULT 0,
  deferred_amount NUMERIC(18,2) NOT NULL DEFAULT 0,
  ref_type VARCHAR(20),
  ref_id INT,
  note TEXT
);
CREATE INDEX IF NOT EXISTS ix_hr_line_items_line ON hr_payroll_line_items (line_id);
CREATE INDEX IF NOT EXISTS ix_hr_line_items_run ON hr_payroll_line_items (run_id);

CREATE TABLE IF NOT EXISTS hr_payroll_run_events (
  id BIGSERIAL PRIMARY KEY,
  run_id INT REFERENCES hr_payroll_runs(id) ON DELETE CASCADE,
  period_id INT REFERENCES hr_payroll_periods(id),
  company_id INT REFERENCES companies(id),
  event_type VARCHAR(40) NOT NULL,
  from_status VARCHAR(30),
  to_status VARCHAR(30),
  user_code VARCHAR(80),
  event_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
  note TEXT,
  payload JSONB
);
CREATE INDEX IF NOT EXISTS ix_hr_run_events_run ON hr_payroll_run_events (run_id, event_at);

-- ---------------------------------------------------------------- Ödeme listesi + muhasebe eşleme
CREATE TABLE IF NOT EXISTS hr_payroll_payments (
  id SERIAL PRIMARY KEY,
  company_id INT NOT NULL REFERENCES companies(id),
  run_id INT NOT NULL REFERENCES hr_payroll_runs(id) ON DELETE CASCADE,
  line_id INT REFERENCES hr_payroll_lines(id) ON DELETE SET NULL,
  employee_id INT NOT NULL REFERENCES hr_employees(id),
  payment_batch_no VARCHAR(40) NOT NULL,
  iban VARCHAR(40),
  bank_name VARCHAR(120),
  amount NUMERIC(18,2) NOT NULL,
  currency_code VARCHAR(10) NOT NULL DEFAULT 'TRY',
  status VARCHAR(20) NOT NULL DEFAULT 'Bekliyor' CHECK (status IN ('Bekliyor','Odendi','Iptal')),
  paid_at TIMESTAMP WITH TIME ZONE,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (run_id, employee_id)
);

CREATE TABLE IF NOT EXISTS hr_payroll_account_map (
  id SERIAL PRIMARY KEY,
  company_id INT NOT NULL REFERENCES companies(id),
  map_key VARCHAR(40) NOT NULL,
  account_id INT NOT NULL REFERENCES gl_accounts(id),
  description TEXT,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (company_id, map_key)
);

-- İş yeri / departman bazlı personel kapsamı (yönetici dışı kullanıcılar için)
CREATE TABLE IF NOT EXISTS hr_user_scopes (
  id SERIAL PRIMARY KEY,
  user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  company_id INT NOT NULL REFERENCES companies(id),
  plant_id INT,
  department_id INT REFERENCES hr_departments(id),
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS ix_hr_user_scopes ON hr_user_scopes (user_id, company_id);

-- ---------------------------------------------------------------- İşten çıkış (tazminat) genişletme
ALTER TABLE hr_termination_reasons
  ADD COLUMN IF NOT EXISTS notice_payer VARCHAR(10);
ALTER TABLE hr_terminations
  ADD COLUMN IF NOT EXISTS notice_worked BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS fringe_monthly NUMERIC(18,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS severance_stamp_tax NUMERIC(18,2),
  ADD COLUMN IF NOT EXISTS notice_income_tax NUMERIC(18,2),
  ADD COLUMN IF NOT EXISTS notice_stamp_tax NUMERIC(18,2),
  ADD COLUMN IF NOT EXISTS calc_version VARCHAR(30),
  ADD COLUMN IF NOT EXISTS param_set_id INT REFERENCES hr_payroll_param_sets(id);

-- ---------------------------------------------------------------- Numaratör serileri
INSERT INTO number_series (series_code, prefix, description, last_number, screen_code, screen_name, is_active)
SELECT v.series_code, v.prefix, v.description, 0, v.screen_code, v.screen_name, TRUE
FROM (VALUES
  ('HR_DEBT', 'HB', 'İK Personel Borcu', 'hr-borclar', 'Personel Borçları'),
  ('HR_PAY_BATCH', 'HO', 'İK Maaş Ödeme Listesi', 'hr-odeme-listeleri', 'Maaş Ödeme Listeleri')
) AS v(series_code, prefix, description, screen_code, screen_name)
WHERE NOT EXISTS (SELECT 1 FROM number_series n WHERE n.series_code = v.series_code)
  AND NOT EXISTS (SELECT 1 FROM number_series n WHERE n.prefix = v.prefix AND n.company_id IS NULL);
