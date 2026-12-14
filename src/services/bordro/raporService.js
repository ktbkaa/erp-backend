'use strict';

/** Bordro raporları: işveren maliyeti, SGK/vergi özeti, dönem karşılaştırma, mutabakat. */
const { round2 } = require('./yuvarla');
const { andKapsam } = require('./yetkiKapsam');

const FINAL = ['Kesin', 'OdemeAktarildi', 'Muhasebelesti'];

function durumFiltre(q, params) {
  if (q.durum === 'hepsi') return ` AND r.status <> 'Iptal'`;
  if (q.durum === 'kesin') { params.push(FINAL); return ` AND r.status = ANY($${params.length}::text[])`; }
  params.push([...FINAL, 'Hesaplandi', 'KontrolBekliyor', 'Onaylandi']);
  return ` AND r.status = ANY($${params.length}::text[])`;
}

async function isverenMaliyet(db, { companyId, kapsam, q }) {
  const params = [companyId];
  let w = ' WHERE r.company_id=$1';
  w += durumFiltre(q, params);
  if (q.year_no) { params.push(Number(q.year_no)); w += ` AND p.year_no=$${params.length}`; }
  if (q.month_no) { params.push(Number(q.month_no)); w += ` AND p.month_no=$${params.length}`; }
  if (q.period_id) { params.push(Number(q.period_id)); w += ` AND p.id=$${params.length}`; }
  if (q.department_id) { params.push(Number(q.department_id)); w += ` AND e.department_id=$${params.length}`; }
  if (q.plant_id) { params.push(Number(q.plant_id)); w += ` AND e.plant_id=$${params.length}`; }
  if (q.employee_id) { params.push(Number(q.employee_id)); w += ` AND e.id=$${params.length}`; }
  if (q.wage_type) { params.push(q.wage_type); w += ` AND l.wage_type=$${params.length}`; }
  w += andKapsam(kapsam, 'e', params);
  const grp = q.grup === 'departman' ? ['d.department_name', 'COALESCE(d.department_name, \'(Departmansız)\')']
    : q.grup === 'is_yeri' ? ['pl.plant_name', 'COALESCE(pl.plant_name, \'(İş yeri yok)\')']
      : q.grup === 'personel' ? ['e.employee_no', "e.employee_no || ' ' || e.first_name || ' ' || e.last_name"]
        : ['p.period_code', 'p.period_code'];
  const rows = (await db.query(
    `SELECT ${grp[1]} AS grup, COUNT(DISTINCT l.employee_id)::int AS personel,
            SUM(l.gross_wage) AS brut, SUM(l.social_security_employer) AS sgk_isveren, SUM(l.unemployment_employer) AS issizlik_isveren,
            SUM(l.employer_incentive_amount) AS teshvik, SUM(l.employer_cost) AS toplam_maliyet, SUM(l.net_wage) AS net
     FROM hr_payroll_lines l
     JOIN hr_payroll_runs r ON r.id=l.run_id
     JOIN hr_payroll_periods p ON p.id=r.period_id
     JOIN hr_employees e ON e.id=l.employee_id
     LEFT JOIN hr_departments d ON d.id=e.department_id
     LEFT JOIN plants pl ON pl.id=e.plant_id
     ${w}
     GROUP BY ${grp[1]} ORDER BY ${grp[1]}`,
    params,
  )).rows;
  const norm = rows.map((r) => ({
    grup: r.grup, personel: r.personel, brut: round2(r.brut), sgk_isveren: round2(r.sgk_isveren), issizlik_isveren: round2(r.issizlik_isveren),
    teshvik: round2(r.teshvik), toplam_maliyet: round2(r.toplam_maliyet), net: round2(r.net),
  }));
  const tot = norm.reduce((a, r) => ({ brut: a.brut + r.brut, sgk_isveren: a.sgk_isveren + r.sgk_isveren, issizlik_isveren: a.issizlik_isveren + r.issizlik_isveren, teshvik: a.teshvik + r.teshvik, toplam_maliyet: a.toplam_maliyet + r.toplam_maliyet, net: a.net + r.net }), { brut: 0, sgk_isveren: 0, issizlik_isveren: 0, teshvik: 0, toplam_maliyet: 0, net: 0 });
  return { satirlar: norm, toplam: Object.fromEntries(Object.entries(tot).map(([k, v]) => [k, round2(v)])) };
}

async function sgkVergi(db, { companyId, kapsam, q }) {
  const params = [companyId];
  let w = ' WHERE r.company_id=$1';
  w += durumFiltre(q, params);
  if (q.period_id) { params.push(Number(q.period_id)); w += ` AND p.id=$${params.length}`; }
  if (q.year_no) { params.push(Number(q.year_no)); w += ` AND p.year_no=$${params.length}`; }
  if (q.month_no) { params.push(Number(q.month_no)); w += ` AND p.month_no=$${params.length}`; }
  if (q.plant_id) { params.push(Number(q.plant_id)); w += ` AND e.plant_id=$${params.length}`; }
  w += andKapsam(kapsam, 'e', params);
  const rows = (await db.query(
    `SELECT p.period_code, COALESCE(e.sgk_workplace_code,'(iş yeri kodsuz)') AS sgk_is_yeri,
            COUNT(DISTINCT l.employee_id)::int AS personel,
            SUM(l.sgk_days) AS sgk_gunu, SUM(l.sgk_base) AS sgk_matrahi,
            SUM(l.social_security_employee) AS sgk_isci, SUM(l.unemployment_employee) AS issizlik_isci,
            SUM(l.social_security_employer) AS sgk_isveren, SUM(l.unemployment_employer) AS issizlik_isveren,
            SUM(l.income_tax_gross) AS gv_brut_matrah, SUM(l.income_tax_base) AS gv_matrahi,
            SUM(l.income_tax_calculated) AS hesaplanan_gv, SUM(l.income_tax_exemption) AS gv_istisnasi, SUM(l.income_tax) AS gelir_vergisi,
            SUM(l.stamp_tax_base) AS damga_matrahi, SUM(l.stamp_tax) AS damga_vergisi
     FROM hr_payroll_lines l JOIN hr_payroll_runs r ON r.id=l.run_id JOIN hr_payroll_periods p ON p.id=r.period_id
     JOIN hr_employees e ON e.id=l.employee_id
     ${w} GROUP BY p.period_code, COALESCE(e.sgk_workplace_code,'(iş yeri kodsuz)') ORDER BY p.period_code, 2`,
    params,
  )).rows;
  const num = (r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, typeof v === 'string' && /^-?\d+(\.\d+)?$/.test(v) ? round2(v) : v]));
  return { satirlar: rows.map(num) };
}

async function karsilastirma(db, { companyId, kapsam, q }) {
  const params = [companyId, Number(q.year_no || new Date().getFullYear())];
  let w = ` WHERE r.company_id=$1 AND p.year_no=$2 AND r.status = ANY($3::text[])`;
  params.push(q.durum === 'kesin' ? FINAL : [...FINAL, 'Hesaplandi', 'KontrolBekliyor', 'Onaylandi']);
  if (q.department_id) { params.push(Number(q.department_id)); w += ` AND e.department_id=$${params.length}`; }
  if (q.plant_id) { params.push(Number(q.plant_id)); w += ` AND e.plant_id=$${params.length}`; }
  if (q.employee_id) { params.push(Number(q.employee_id)); w += ` AND e.id=$${params.length}`; }
  w += andKapsam(kapsam, 'e', params);
  const rows = (await db.query(
    `SELECT p.month_no, COUNT(DISTINCT l.employee_id)::int AS personel, SUM(l.gross_wage) AS brut, SUM(l.net_wage) AS net,
            SUM(l.employer_cost) AS maliyet, SUM(l.income_tax) AS gelir_vergisi, SUM(l.social_security_employee + l.social_security_employer) AS sgk
     FROM hr_payroll_lines l JOIN hr_payroll_runs r ON r.id=l.run_id JOIN hr_payroll_periods p ON p.id=r.period_id JOIN hr_employees e ON e.id=l.employee_id
     ${w} GROUP BY p.month_no ORDER BY p.month_no`,
    params,
  )).rows;
  let prev = null;
  const aylar = rows.map((r) => {
    const o = { ay: r.month_no, personel: r.personel, brut: round2(r.brut), net: round2(r.net), maliyet: round2(r.maliyet), gelir_vergisi: round2(r.gelir_vergisi), sgk: round2(r.sgk) };
    o.maliyet_degisim_yuzde = prev && prev.maliyet ? round2(((o.maliyet - prev.maliyet) / prev.maliyet) * 100) : null;
    prev = o;
    return o;
  });
  const yil = aylar.reduce((a, o) => ({ brut: a.brut + o.brut, net: a.net + o.net, maliyet: a.maliyet + o.maliyet }), { brut: 0, net: 0, maliyet: 0 });
  return { yil: Number(params[1]), aylar, yillik_toplam: { brut: round2(yil.brut), net: round2(yil.net), maliyet: round2(yil.maliyet) } };
}

/** Mutabakat: satır toplamı = çalışma toplamı; ödeme listesi = net; muhasebe fişi dengeli. */
async function mutabakat(db, runId) {
  const r = (await db.query(`SELECT * FROM hr_payroll_runs WHERE id=$1`, [runId])).rows[0];
  if (!r) return null;
  const s = (await db.query(
    `SELECT COALESCE(SUM(gross_wage),0) AS gross, COALESCE(SUM(net_wage),0) AS net, COALESCE(SUM(employer_cost),0) AS cost,
            COALESCE(SUM(social_security_employee+unemployment_employee+income_tax+stamp_tax+total_personal_deductions),0) AS ded,
            COALESCE(SUM(social_security_employer+unemployment_employer),0) AS er
     FROM hr_payroll_lines WHERE run_id=$1`, [runId],
  )).rows[0];
  const pay = (await db.query(`SELECT COALESCE(SUM(amount) FILTER (WHERE status<>'Iptal'),0) AS t, COUNT(*) FILTER (WHERE status<>'Iptal')::int AS n FROM hr_payroll_payments WHERE run_id=$1`, [runId])).rows[0];
  const items = (await db.query(
    `SELECT COALESCE(SUM(amount) FILTER (WHERE kind='Kazanc'),0) AS earn, COALESCE(SUM(amount) FILTER (WHERE kind='Kesinti'),0) AS ded FROM hr_payroll_line_items WHERE run_id=$1`, [runId],
  )).rows[0];
  let fis = null;
  if (r.journal_entry_id) {
    fis = (await db.query(
      `SELECT j.id, j.document_no, COALESCE(SUM(l.debit),0) AS debit, COALESCE(SUM(l.credit),0) AS credit
       FROM journal_entries j JOIN journal_entry_lines l ON l.document_id=j.id WHERE j.id=$1 GROUP BY j.id, j.document_no`, [r.journal_entry_id],
    )).rows[0];
  }
  const kontroller = [
    { ad: 'Satır brüt toplamı = çalışma brüt toplamı', beklenen: round2(r.total_gross), gerceklesen: round2(s.gross) },
    { ad: 'Satır net toplamı = çalışma net toplamı', beklenen: round2(r.total_net), gerceklesen: round2(s.net) },
    { ad: 'Satır işveren maliyeti = çalışma işveren maliyeti', beklenen: round2(r.total_employer_cost), gerceklesen: round2(s.cost) },
    { ad: 'Brüt − tüm kesintiler = net', beklenen: round2(s.net), gerceklesen: round2(Number(s.gross) - Number(s.ded)) },
    { ad: 'Kalem kazançları = brüt toplam', beklenen: round2(s.gross), gerceklesen: round2(items.earn) },
    { ad: 'İşveren maliyeti = brüt + işveren primleri', beklenen: round2(s.cost), gerceklesen: round2(Number(s.gross) + Number(s.er)) },
  ];
  if (pay.n > 0) kontroller.push({ ad: 'Ödeme listesi toplamı = net toplamı', beklenen: round2(s.net), gerceklesen: round2(pay.t) });
  if (fis) kontroller.push({ ad: 'Muhasebe fişi borç = alacak', beklenen: round2(fis.debit), gerceklesen: round2(fis.credit) });
  for (const k of kontroller) k.tamam = Math.abs(k.beklenen - k.gerceklesen) < 0.005;
  return { run_id: runId, run_no: r.run_no, durum: r.status, fis: fis ? { id: fis.id, no: fis.document_no } : null, tamam: kontroller.every((k) => k.tamam), kontroller };
}

module.exports = { isverenMaliyet, sgkVergi, karsilastirma, mutabakat };
