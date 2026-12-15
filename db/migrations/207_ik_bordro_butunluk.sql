-- Bordro bütünlüğü: avans → tek borç kaydı, kesinleşmiş bordro satırı değiştirilemez, kayıt başına tekil ödeme.

CREATE UNIQUE INDEX IF NOT EXISTS uq_hr_debts_advance ON hr_debts (advance_id) WHERE advance_id IS NOT NULL;

CREATE OR REPLACE FUNCTION hr_guard_payroll_lines() RETURNS trigger AS $$
DECLARE
  st TEXT;
  rid INT;
BEGIN
  IF TG_OP = 'DELETE' THEN rid := OLD.run_id; ELSE rid := NEW.run_id; END IF;
  SELECT status INTO st FROM hr_payroll_runs WHERE id = rid;
  IF st IN ('Kesin','OdemeAktarildi','Muhasebelesti') THEN
    RAISE EXCEPTION 'KESIN_BORDRO_DEGISTIRILEMEZ: % durumundaki bordro satırı değiştirilemez (iptal / düzeltme bordrosu kullanın)', st
      USING ERRCODE = 'P0001';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_hr_guard_payroll_lines ON hr_payroll_lines;
CREATE TRIGGER trg_hr_guard_payroll_lines
  BEFORE INSERT OR UPDATE OR DELETE ON hr_payroll_lines
  FOR EACH ROW EXECUTE FUNCTION hr_guard_payroll_lines();

DROP TRIGGER IF EXISTS trg_hr_guard_payroll_line_items ON hr_payroll_line_items;
CREATE TRIGGER trg_hr_guard_payroll_line_items
  BEFORE INSERT OR UPDATE OR DELETE ON hr_payroll_line_items
  FOR EACH ROW EXECUTE FUNCTION hr_guard_payroll_lines();
