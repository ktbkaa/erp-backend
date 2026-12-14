'use strict';

/**
 * Bordro çalışmasını veritabanı verisiyle hesaplar (motor saf kalır). Tekrar çalıştırılabilir (idempotent):
 * satırlar silinip aynı girdilerle yeniden yazılır; mahsuplar yalnızca kesinleştirmede işlenir.
 */
const { hesaplaBordro } = require('./motor');
const { netiBruteCevir } = require('./netBrut');
const { loadParamContext } = require('./parametre');
const { round2 } = require('./yuvarla');
const { olusturOzetler, onaylaOzetler } = require('./puantajService');
const { avansBorclariniHazirla, bekleyenTaksitler } = require('./borcService');

const CALC_VERSION = 'bordro-motor/2';
const OZET_DUZENLENEBILIR = ['Hazirlaniyor', 'PuantajBekliyor', 'Hesaplandi', 'KontrolBekliyor'];

function httpErr(status, message, code = null, extra = {}) {
  const e = new Error(message);
  e.status = status;
  if (code) { e.code = code; e.kod = code; }
  Object.assign(e, extra);
  return e;
}

async function olayYaz(client, { runId = null, periodId = null, companyId = null, type, from = null, to = null, userCode = null, note = null, payload = null }) {
  await client.query(
    `INSERT INTO hr_payroll_run_events (run_id, period_id, company_id, event_type, from_status, to_status, user_code, note, payload)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb)`,
    [runId, periodId, companyId, type, from, to, userCode, note, payload ? JSON.stringify(payload) : null],
  );
}

async function bilesenHaritasi(db, companyId, onDate) {
  const rows = (await db.query(
    `SELECT * FROM hr_pay_components
     WHERE is_active=TRUE AND (company_id IS NULL OR company_id=$1)
       AND valid_from <= $2::date AND (valid_to IS NULL OR valid_to >= $2::date)
     ORDER BY company_id NULLS FIRST, valid_from`,
    [companyId, onDate],
  )).rows;
  const map = new Map();
  for (const r of rows) map.set(r.component_code, r);
  return map;
}

function itemFromComponent(comp, amount, quantity = null, extra = {}) {
  return {
    code: comp.component_code, name: comp.component_name, component_id: comp.id,
    amount: round2(amount), quantity,
    sgk: comp.sgk_taxable, income_tax: comp.income_tax_taxable, stamp: comp.stamp_taxable,
    exemption_type: comp.exemption_type, exemption_limit: comp.exemption_limit != null ? Number(comp.exemption_limit) : null,
    ...extra,
  };
}

function aylikEsdeger(sal) {
  const a = Number(sal.gross_amount);
  switch (sal.wage_type) {
    case 'Gunluk': return a * 30;
    case 'Saatlik': return a * 225;
    case 'Aylik': return a;
    default: return null;
  }
}

/** Fazla mesai / tatil çalışması kalemlerini puantajdan üretir. */
function mesaiKalemleri({ ts, aylikBrut, params, bilesenler, endDate }) {
  const items = [];
  if (!aylikBrut || !ts) return items;
  const divisor = params.value('MONTHLY_HOURS_DIVISOR', endDate);
  const monthDays = params.value('MONTH_DAYS', endDate);
  const hourly = aylikBrut / divisor;
  const daily = aylikBrut / monthDays;
  const mk = (code, amount, qty, note) => {
    const comp = bilesenler.get(code);
    if (!comp || amount <= 0) return;
    items.push(itemFromComponent(comp, amount, qty, { note, source: 'Puantaj' }));
  };
  const otMin = Number(ts.overtime_minutes || 0);
  if (otMin > 0) mk('FAZLA_MESAI', (otMin / 60) * hourly * params.value('OVERTIME_MULTIPLIER', endDate), round2(otMin / 60), `${round2(otMin / 60)} saat × saat ücreti ${round2(hourly)} × ${params.value('OVERTIME_MULTIPLIER', endDate)}`);
  const hd = Number(ts.weekly_rest_work_days || 0);
  if (hd > 0) mk('HAFTA_TATILI', hd * daily * params.value('WEEKLY_REST_EXTRA_DAYS', endDate), hd, `${hd} gün × yevmiye ${round2(daily)} × ${params.value('WEEKLY_REST_EXTRA_DAYS', endDate)}`);
  const ud = Number(ts.holiday_work_days || 0);
  if (ud > 0) mk('UBGT', ud * daily * params.value('HOLIDAY_EXTRA_DAYS', endDate), ud, `${ud} gün × yevmiye ${round2(daily)} × ${params.value('HOLIDAY_EXTRA_DAYS', endDate)}`);
  return items;
}

async function oncekiKumulatif(client, { employeeIds, year, month, companyId }) {
  const map = new Map();
  if (!employeeIds.length) return map;
  const rows = (await client.query(
    `SELECT l.employee_id, COALESCE(SUM(l.income_tax_base),0) AS base
     FROM hr_payroll_lines l
     JOIN hr_payroll_runs r ON r.id=l.run_id
     JOIN hr_payroll_periods p ON p.id=r.period_id
     WHERE l.employee_id = ANY($1::int[]) AND p.company_id=$2 AND p.year_no=$3 AND p.month_no < $4
       AND r.status IN ('Hesaplandi','KontrolBekliyor','Onaylandi','Kesin','OdemeAktarildi','Muhasebelesti')
     GROUP BY l.employee_id`,
    [employeeIds, companyId, year, month],
  )).rows;
  for (const r of rows) map.set(r.employee_id, Number(r.base));
  const op = (await client.query(
    `SELECT employee_id, cumulative_tax_base FROM hr_employee_ytd_opening WHERE employee_id = ANY($1::int[]) AND year_no=$2`,
    [employeeIds, year],
  )).rows;
  for (const r of op) map.set(r.employee_id, (map.get(r.employee_id) || 0) + Number(r.cumulative_tax_base));
  return map;
}

async function hesaplaCalisma(client, runId, { userCode = null } = {}) {
  const run = (await client.query(
    `SELECT r.*, p.start_date, p.end_date, p.country_code, p.year_no, p.month_no, p.timesheet_policy, p.plant_id AS period_plant_id, p.id AS pid
     FROM hr_payroll_runs r JOIN hr_payroll_periods p ON p.id=r.period_id WHERE r.id=$1 FOR UPDATE OF r`,
    [runId],
  )).rows[0];
  if (!run) throw httpErr(404, 'Bordro çalışması bulunamadı.');
  if (!OZET_DUZENLENEBILIR.includes(run.status)) {
    throw httpErr(409, `Bu durumda hesaplama yapılamaz: ${run.status}`, 'DURUM_UYGUN_DEGIL');
  }
  const endStr = String(run.end_date).slice(0, 10);

  const paramSetId = run.run_type !== 'Normal' && run.parent_run_id
    ? (await client.query(`SELECT param_set_id FROM hr_payroll_runs WHERE id=$1`, [run.parent_run_id])).rows[0]?.param_set_id || null
    : null;
  const params = await loadParamContext(client, { countryCode: run.country_code || 'TR', onDate: endStr, paramSetId });
  const bilesenler = await bilesenHaritasi(client, run.company_id, endStr);

  // Puantaj özeti: otomatik politika ise üret + sistem onayı; zorunluysa onaylı olmalı.
  // Fark çalışması kesinleşmiş dönemin mevcut (onaylı) puantajını kullanır; yeniden üretmez.
  if (run.timesheet_policy === 'Otomatik' && run.run_type === 'Normal') {
    await olusturOzetler(client, { periodId: run.period_id, mode: 'Istisna', userCode: 'sistem:otomatik' });
    await onaylaOzetler(client, { periodId: run.period_id, userCode: 'sistem:otomatik', force: true, note: 'Otomatik politika' });
  }

  let emps = (await client.query(
    `SELECT e.* FROM hr_employees e
     WHERE e.company_id=$1 AND e.is_active=TRUE AND e.hire_date <= $2::date
       AND (e.termination_date IS NULL OR e.termination_date >= $3::date)
       ${run.period_plant_id ? 'AND e.plant_id = $4' : ''}
     ORDER BY e.employee_no`,
    run.period_plant_id ? [run.company_id, endStr, run.start_date, run.period_plant_id] : [run.company_id, endStr, run.start_date],
  )).rows;
  let ids = emps.map((e) => e.id);
  let farkParent = null;
  const farkDeds = new Map();
  if (run.run_type !== 'Normal' && run.parent_run_id) {
    farkParent = new Map((await client.query(`SELECT * FROM hr_payroll_lines WHERE run_id=$1`, [run.parent_run_id])).rows.map((l) => [l.employee_id, l]));
    emps = emps.filter((e) => farkParent.has(e.id));
    ids = emps.map((e) => e.id);
    const pi = (await client.query(
      `SELECT employee_id, component_code, component_name, amount, ref_type, ref_id FROM hr_payroll_line_items
       WHERE run_id=$1 AND kind='Kesinti' AND ref_type IN ('DEBT_INST','ENTRY') AND amount > 0`, [run.parent_run_id],
    )).rows;
    for (const r of pi) {
      if (!farkDeds.has(r.employee_id)) farkDeds.set(r.employee_id, []);
      farkDeds.get(r.employee_id).push({
        code: r.component_code, name: r.component_name, requested: Number(r.amount), ref_type: null, ref_id: null, parent_ref: `${r.ref_type}:${r.ref_id}`,
        kind: r.component_code === 'AVANS_MAHSUP' ? 'Avans' : r.component_code === 'ICRA' ? 'Icra' : 'Borc',
        priority: r.component_code === 'ICRA' ? 10 : r.component_code === 'AVANS_MAHSUP' ? 30 : 40,
      });
    }
  }

  const tsRows = ids.length ? (await client.query(
    `SELECT * FROM hr_timesheets WHERE period_id=$1 AND employee_id = ANY($2::int[])`, [run.period_id, ids],
  )).rows : [];
  const tsMap = new Map(tsRows.map((t) => [t.employee_id, t]));
  const eksikPuantaj = emps.filter((e) => !tsMap.has(e.id) || tsMap.get(e.id).status !== 'Onaylandi');
  if (eksikPuantaj.length) {
    throw httpErr(409, `${eksikPuantaj.length} personelin puantajı onaylanmamış veya üretilmemiş.`, 'PUANTAJ_ONAYLANMADI', {
      detay: { eksik_personel: eksikPuantaj.slice(0, 50).map((e) => ({ employee_id: e.id, employee_no: e.employee_no })), toplam: eksikPuantaj.length },
    });
  }

  const sals = ids.length ? (await client.query(
    `SELECT DISTINCT ON (employee_id) * FROM hr_employee_salaries
     WHERE employee_id = ANY($1::int[]) AND effective_from <= $2::date AND (effective_to IS NULL OR effective_to >= $2::date)
     ORDER BY employee_id, effective_from DESC, id DESC`,
    [ids, endStr],
  )).rows : [];
  const salMap = new Map(sals.map((s) => [s.employee_id, s]));

  const assigns = ids.length ? (await client.query(
    `SELECT ec.*, c.component_code FROM hr_employee_components ec
     JOIN hr_pay_components c ON c.id=ec.component_id
     WHERE ec.employee_id = ANY($1::int[]) AND ec.is_active=TRUE AND ec.start_date <= $2::date
       AND (ec.end_date IS NULL OR ec.end_date >= $3::date) AND c.kind='Kazanc'`,
    [ids, endStr, run.start_date],
  )).rows : [];
  const assignMap = new Map();
  for (const a of assigns) {
    if (!assignMap.has(a.employee_id)) assignMap.set(a.employee_id, []);
    assignMap.get(a.employee_id).push(a);
  }
  const entries = ids.length ? (await client.query(
    `SELECT en.*, c.component_code, c.kind FROM hr_payroll_entries en JOIN hr_pay_components c ON c.id=en.component_id
     WHERE en.period_id=$1 AND en.employee_id = ANY($2::int[]) AND en.status <> 'Iptal'`,
    [run.period_id, ids],
  )).rows : [];
  const entryMap = new Map();
  for (const en of entries) {
    if (!entryMap.has(en.employee_id)) entryMap.set(en.employee_id, []);
    entryMap.get(en.employee_id).push(en);
  }
  const bekleyenEntry = entries.filter((e) => e.status === 'Bekliyor').length;

  await avansBorclariniHazirla(client, { companyId: run.company_id, year: run.year_no, month: run.month_no, userCode });
  const borcMap = run.run_type === 'Normal'
    ? await bekleyenTaksitler(client, { employeeIds: ids, year: run.year_no, month: run.month_no })
    : new Map();
  const cumMap = await oncekiKumulatif(client, { employeeIds: ids, year: run.year_no, month: run.month_no, companyId: run.company_id });

  await client.query(`DELETE FROM hr_payroll_lines WHERE run_id=$1`, [run.id]);

  const totals = { gross: 0, net: 0, employer: 0, sgkEr: 0, tax: 0, stamp: 0 };
  const skipped = [];
  const warnings = [];
  let count = 0;

  for (const emp of emps) {
    const sal = salMap.get(emp.id);
    if (!sal) { skipped.push({ employee_id: emp.id, employee_no: emp.employee_no, neden: 'UCRET_TANIMI_YOK' }); continue; }
    const ts = tsMap.get(emp.id);
    const payDays = Number(ts.pay_days);
    const sgkDays = Number(ts.sgk_days);

    const items = [];
    let geceAtandi = false;
    for (const a of assignMap.get(emp.id) || []) {
      const comp = [...bilesenler.values()].find((c) => c.id === a.component_id);
      if (!comp) continue;
      if (comp.system_code === 'YEMEK') {
        const days = a.quantity != null ? Number(a.quantity) : Number(ts.meal_days);
        items.push(itemFromComponent(comp, Number(a.amount) * days, days, { source: 'Atama', note: `${days} gün × ${a.amount}` }));
      } else if (comp.system_code === 'GECE') {
        const saat = a.quantity != null ? Number(a.quantity) : round2(Number(ts.night_minutes || 0) / 60);
        geceAtandi = true;
        items.push(itemFromComponent(comp, round2(Number(a.amount) * saat), saat, { source: 'Atama', note: `${saat} saat gece × ${a.amount}` }));
      } else {
        const q = a.quantity != null ? Number(a.quantity) : null;
        items.push(itemFromComponent(comp, q != null ? Number(a.amount) * q : Number(a.amount), q, { source: 'Atama' }));
      }
    }
    const manualDeductions = [];
    let pieceQty = 0;
    for (const en of entryMap.get(emp.id) || []) {
      if (en.status !== 'Onaylandi') continue;
      const comp = [...bilesenler.values()].find((c) => c.id === en.component_id);
      if (!comp) continue;
      if (comp.system_code === 'PARCA') { pieceQty += Number(en.quantity || 0); continue; }
      if (comp.kind === 'Kesinti') {
        manualDeductions.push({ code: comp.component_code, name: comp.component_name, kind: 'Diger', requested: Number(en.amount), priority: 60, ref_type: 'ENTRY', ref_id: en.id });
      } else {
        items.push(itemFromComponent(comp, Number(en.amount), en.quantity != null ? Number(en.quantity) : null, { source: 'Manuel', note: en.description }));
      }
    }

    const wage = { type: sal.wage_type, basis: sal.wage_basis || 'Brut', amount: Number(sal.gross_amount) };
    if (sal.wage_type === 'Gunluk') wage.quantity = payDays;
    if (sal.wage_type === 'Saatlik') wage.quantity = round2(payDays * 7.5);
    if (sal.wage_type === 'ParcaBasi') wage.quantity = pieceQty;

    const prevCum = cumMap.get(emp.id) || 0;
    const base = {
      params, year: run.year_no, month: run.month_no,
      insuredType: emp.insured_type || 'Normal',
      incentiveCode: emp.sgk_incentive_code || 'IND2',
      paidDays: payDays, sgkDays,
      previousCumulativeBase: prevCum,
      personalDeductions: farkParent
        ? [...(farkDeds.get(emp.id) || []), ...manualDeductions.filter((m) => !(farkDeds.get(emp.id) || []).some((d) => d.parent_ref === `ENTRY:${m.ref_id}`)).map((m) => ({ ...m, ref_type: null, ref_id: null }))]
        : [...(borcMap.get(emp.id) || []), ...manualDeductions],
    };

    let aylikBrut = aylikEsdeger(sal);
    let netInfo = null;
    if (wage.basis === 'Net') {
      const pre = netiBruteCevir({ ...base, wage, items });
      aylikBrut = sal.wage_type === 'Aylik' ? pre.gross_unit : sal.wage_type === 'Gunluk' ? pre.gross_unit * 30 : pre.gross_unit * 225;
    }
    const allItems = [...items, ...mesaiKalemleri({ ts, aylikBrut, params, bilesenler, endDate: endStr })];

    let calc;
    if (wage.basis === 'Net') {
      const sol = netiBruteCevir({ ...base, wage, items: allItems });
      calc = sol.result;
      netInfo = { target_net: sol.target_net, gross_unit: sol.gross_unit, net_difference: sol.net_difference };
    } else {
      calc = hesaplaBordro({ ...base, wage, items: allItems });
    }

    if (Number(ts.night_minutes || 0) > 0 && !geceAtandi) calc.warnings.push('GECE_CALISMA_PRIM_TANIMSIZ');

    const advanceDed = round2(calc.personal_deductions.filter((p) => p.kind === 'Avans').reduce((s, p) => s + p.applied, 0));
    const otherDed = round2(calc.personal_deductions_total - advanceDed);
    const otherEarn = round2(calc.gross_total - calc.base_wage);
    const detail = { ...calc.calc_detail, net_basis: netInfo, pay_days: payDays, sgk_days: sgkDays, wage: { type: sal.wage_type, basis: wage.basis, amount: Number(sal.gross_amount), salary_id: sal.id } };

    const ins = await client.query(
      `INSERT INTO hr_payroll_lines (
         run_id, employee_id, company_id, plant_id,
         gross_wage, social_security_employee, unemployment_employee, income_tax_base, cumulative_tax_base,
         income_tax, income_tax_exemption, stamp_tax, stamp_tax_exemption,
         other_deductions, advance_deduction, net_wage,
         social_security_employer, unemployment_employer, employer_cost, calc_detail,
         wage_type, wage_basis, base_wage, pay_days, sgk_days, other_earnings, sgk_base, income_tax_gross, stamp_tax_base,
         income_tax_calculated, legal_deductions, net_legal, total_personal_deductions, employer_incentive_amount,
         insured_type, previous_cumulative_base, warnings)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20::jsonb,
               $21,$22,$23,$24,$25,$26,$27,$28,$29,$30,$31,$32,$33,$34,$35,$36,$37::jsonb)
       RETURNING id`,
      [run.id, emp.id, run.company_id, emp.plant_id,
        calc.gross_total, calc.social_security_employee, calc.unemployment_employee, calc.income_tax_base, calc.cumulative_tax_base,
        calc.income_tax, calc.income_tax_exemption, calc.stamp_tax, calc.stamp_tax_exemption,
        otherDed, advanceDed, calc.net_wage,
        calc.social_security_employer, calc.unemployment_employer, calc.employer_cost, JSON.stringify(detail),
        sal.wage_type, wage.basis, calc.base_wage, payDays, sgkDays, otherEarn, calc.sgk_base, calc.income_tax_gross, calc.stamp_tax_base,
        calc.income_tax_calculated, calc.legal_deductions, calc.net_legal, calc.personal_deductions_total, calc.employer_incentive_amount,
        calc.insured_type, calc.previous_cumulative_base, JSON.stringify(calc.warnings)],
    );
    const lineId = ins.rows[0].id;

    const rowsI = [];
    for (const e of calc.earnings) {
      rowsI.push([lineId, run.id, emp.id, 'Kazanc', e.code, e.name, e.quantity, e.amount, e.sgk_amount, e.income_tax_amount, e.stamp_amount, e.exempt_amount, 0, null, null, e.note]);
    }
    const legal = [
      ['SGK_ISCI', 'SGK işçi primi', calc.social_security_employee],
      ['ISSIZLIK_ISCI', 'İşsizlik sigortası işçi primi', calc.unemployment_employee],
      ['GELIR_VERGISI', 'Gelir vergisi', calc.income_tax],
      ['DAMGA_VERGISI', 'Damga vergisi', calc.stamp_tax],
    ];
    for (const [c, n, a] of legal) rowsI.push([lineId, run.id, emp.id, 'Kesinti', c, n, null, a, 0, 0, 0, 0, 0, 'YASAL', null, null]);
    for (const p of calc.personal_deductions) {
      rowsI.push([lineId, run.id, emp.id, 'Kesinti', p.code, p.name, null, p.applied, 0, 0, 0, 0, p.deferred, p.ref_type || null, p.ref_id || null, null]);
    }
    for (const r of rowsI) {
      await client.query(
        `INSERT INTO hr_payroll_line_items (line_id, run_id, employee_id, kind, component_code, component_name, quantity, amount,
           sgk_amount, income_tax_amount, stamp_amount, exempt_amount, deferred_amount, ref_type, ref_id, note)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)`,
        r,
      );
    }
    if (calc.warnings.length) warnings.push({ employee_id: emp.id, employee_no: emp.employee_no, warnings: calc.warnings });
    totals.gross = round2(totals.gross + calc.gross_total);
    totals.net = round2(totals.net + calc.net_wage);
    totals.employer = round2(totals.employer + calc.employer_cost);
    totals.sgkEr = round2(totals.sgkEr + calc.social_security_employer + calc.unemployment_employer);
    totals.tax = round2(totals.tax + calc.income_tax);
    totals.stamp = round2(totals.stamp + calc.stamp_tax);
    count += 1;
  }

  if (farkParent) {
    const cols = ['gross_wage', 'social_security_employee', 'unemployment_employee', 'income_tax_base', 'cumulative_tax_base', 'income_tax',
      'income_tax_exemption', 'stamp_tax', 'stamp_tax_exemption', 'other_deductions', 'advance_deduction', 'net_wage',
      'social_security_employer', 'unemployment_employer', 'employer_cost', 'base_wage', 'other_earnings', 'sgk_base',
      'income_tax_gross', 'stamp_tax_base', 'income_tax_calculated', 'legal_deductions', 'net_legal', 'total_personal_deductions',
      'employer_incentive_amount'];
    const newLines = (await client.query(`SELECT * FROM hr_payroll_lines WHERE run_id=$1`, [run.id])).rows;
    const parentItems = (await client.query(
      `SELECT employee_id, kind, component_code, MAX(component_name) AS component_name, SUM(amount) AS amount, SUM(sgk_amount) AS sgk_amount,
              SUM(income_tax_amount) AS income_tax_amount, SUM(stamp_amount) AS stamp_amount, SUM(exempt_amount) AS exempt_amount, SUM(deferred_amount) AS deferred_amount
       FROM hr_payroll_line_items WHERE run_id=$1 GROUP BY employee_id, kind, component_code`, [run.parent_run_id],
    )).rows;
    const parentItemMap = new Map(parentItems.map((i) => [`${i.employee_id}|${i.kind}|${i.component_code}`, i]));
    for (const nl of newLines) {
      const pl = farkParent.get(nl.employee_id);
      const sets = cols.map((c, i) => `${c} = ${c} - $${i + 2}`).join(', ');
      const vals = cols.map((c) => Number(pl[c] || 0));
      const nonZero = cols.some((c) => c !== 'cumulative_tax_base' && round2(Number(nl[c]) - Number(pl[c] || 0)) !== 0);
      const newItems = (await client.query(`SELECT * FROM hr_payroll_line_items WHERE line_id=$1`, [nl.id])).rows;
      await client.query(`DELETE FROM hr_payroll_line_items WHERE line_id=$1`, [nl.id]);
      if (nonZero) {
        for (const it of newItems) {
          const pi = parentItemMap.get(`${nl.employee_id}|${it.kind}|${it.component_code}`);
          const d = (k) => round2(Number(it[k] || 0) - Number(pi?.[k] || 0));
          const delta = { amount: d('amount'), sgk_amount: d('sgk_amount'), income_tax_amount: d('income_tax_amount'), stamp_amount: d('stamp_amount'), exempt_amount: d('exempt_amount'), deferred_amount: d('deferred_amount') };
          if (Object.values(delta).every((v) => v === 0)) continue;
          await client.query(
            `INSERT INTO hr_payroll_line_items (line_id, run_id, employee_id, kind, component_code, component_name, quantity, amount, sgk_amount, income_tax_amount, stamp_amount, exempt_amount, deferred_amount, ref_type, note)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,'Fark bordrosu farkı')`,
            [nl.id, run.id, nl.employee_id, it.kind, it.component_code, it.component_name, it.quantity, delta.amount, delta.sgk_amount, delta.income_tax_amount, delta.stamp_amount, delta.exempt_amount, delta.deferred_amount, it.ref_type === 'YASAL' ? 'YASAL' : null],
          );
        }
      }
      if (!nonZero) {
        await client.query(`DELETE FROM hr_payroll_lines WHERE id=$1`, [nl.id]);
      } else {
        await client.query(`UPDATE hr_payroll_lines SET ${sets}, calc_detail = COALESCE(calc_detail,'{}'::jsonb) || $${cols.length + 2}::jsonb WHERE id=$1`,
          [nl.id, ...vals, JSON.stringify({ fark_bordrosu: true, parent_run_id: run.parent_run_id })]);
      }
    }
  }
  const agg = (await client.query(
    `SELECT COUNT(*)::int AS n, COALESCE(SUM(gross_wage),0) AS gross, COALESCE(SUM(net_wage),0) AS net,
            COALESCE(SUM(employer_cost),0) AS employer, COALESCE(SUM(social_security_employer + unemployment_employer),0) AS sgk_er,
            COALESCE(SUM(income_tax),0) AS tax, COALESCE(SUM(stamp_tax),0) AS stamp
     FROM hr_payroll_lines WHERE run_id=$1`,
    [run.id],
  )).rows[0];
  count = agg.n;
  totals.gross = round2(agg.gross); totals.net = round2(agg.net); totals.employer = round2(agg.employer);
  totals.sgkEr = round2(agg.sgk_er); totals.tax = round2(agg.tax); totals.stamp = round2(agg.stamp);

  const snapshot = params.snapshot(endStr);
  await client.query(
    `UPDATE hr_payroll_runs SET status='Hesaplandi', employee_count=$2, total_gross=$3, total_net=$4, total_employer_cost=$5,
       total_sgk_employer=$6, total_income_tax=$7, total_stamp_tax=$8, param_set_id=$9, param_snapshot=$10::jsonb,
       calc_version=$11, calculated_at=CURRENT_TIMESTAMP WHERE id=$1`,
    [run.id, count, totals.gross, totals.net, totals.employer, totals.sgkEr, totals.tax, totals.stamp, params.setId, JSON.stringify(snapshot), CALC_VERSION],
  );
  await client.query(`UPDATE hr_payroll_periods SET status='Hesaplandi', param_set_id=$2 WHERE id=$1 AND status NOT IN ('Kesin','OdemeAktarildi','Muhasebelesti')`, [run.period_id, params.setId]);
  await olayYaz(client, {
    runId: run.id, periodId: run.period_id, companyId: run.company_id, type: 'HESAPLANDI', from: run.status, to: 'Hesaplandi', userCode,
    payload: { personel: count, atlanan: skipped.length, uyari: warnings.length, brut: totals.gross, net: totals.net, param_set: params.setCode },
  });
  return { run_id: run.id, employee_count: count, skipped, warnings, bekleyen_ek_kalem: bekleyenEntry, totals };
}

module.exports = { hesaplaCalisma, olayYaz, bilesenHaritasi, oncekiKumulatif, CALC_VERSION, httpErr };
