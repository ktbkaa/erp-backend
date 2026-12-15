'use strict';

const { hesaplaTazminat } = require('./tazminat');
const { loadParamContext } = require('./parametre');

async function hesaplaTazminatDb(db, { emp, body: b }) {
  const term = String(b.termination_date).slice(0, 10);
  const params = await loadParamContext(db, { countryCode: emp.country_code || 'TR', onDate: term });
  const sal = (await db.query(
    `SELECT * FROM hr_employee_salaries WHERE employee_id=$1 AND effective_from <= $2::date AND (effective_to IS NULL OR effective_to >= $2::date) ORDER BY effective_from DESC LIMIT 1`,
    [emp.id, term],
  )).rows[0];
  if (!sal) { const e = new Error('Çıkış tarihinde geçerli ücret tanımı yok.'); e.status = 422; throw e; }
  let bare = Number(sal.gross_amount);
  if (sal.wage_type === 'Gunluk') bare *= 30; else if (sal.wage_type === 'Saatlik') bare *= 225;
  if (sal.wage_basis === 'Net') { if (!b.bare_monthly_gross) { const e = new Error('Net esaslı ücrette tazminat için brüt karşılığı gerekir; bare_monthly_gross verin.'); e.status = 422; throw e; } }
  if (b.bare_monthly_gross) bare = Number(b.bare_monthly_gross);
  const reason = (await db.query(
    `SELECT * FROM hr_termination_reasons WHERE reason_code=$1 AND (company_id IS NULL OR company_id=$2) ORDER BY company_id NULLS LAST LIMIT 1`, [b.reason_code, emp.company_id],
  )).rows[0];
  const [y, m] = term.split('-').map(Number);
  const cum = (await db.query(
    `SELECT COALESCE(SUM(l.income_tax_base),0) AS s FROM hr_payroll_lines l JOIN hr_payroll_runs r ON r.id=l.run_id JOIN hr_payroll_periods p ON p.id=r.period_id
     WHERE l.employee_id=$1 AND p.year_no=$2 AND p.month_no <= $3 AND r.status IN ('Hesaplandi','KontrolBekliyor','Onaylandi','Kesin','OdemeAktarildi','Muhasebelesti')`,
    [emp.id, y, m],
  )).rows[0].s;
  const fringe = Number(b.fringe_monthly || 0);
  const r = hesaplaTazminat({
    hire_date: String(emp.hire_date).slice(0, 10), termination_date: term,
    reason: { code: b.reason_code, severance: reason ? undefined : undefined, notice_payer: reason?.notice_payer || undefined },
    bare_monthly_gross: bare, fringe_monthly: fringe, notice_worked: b.notice_worked === true,
    unused_leave_days: Number(b.unused_leave_days || 0), other_earnings: Number(b.other_earnings || 0), other_deductions: Number(b.other_deductions || 0),
    previous_cumulative_base: Number(cum), params, insured_type: emp.insured_type, incentive_code: emp.sgk_incentive_code || 'IND5',
  });
  r.param_set = params.setCode;
  r.employee = { id: emp.id, employee_no: emp.employee_no, hire_date: emp.hire_date };
  return r;
}


module.exports = { hesaplaTazminatDb };
