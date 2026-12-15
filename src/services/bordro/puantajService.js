'use strict';

/**
 * Aylık puantaj özeti: günlük PDKS/puantaj + onaylı izinler + tatil takviminden
 * planlanan / gerçekleşen / bordroya esas süreleri ayrı ayrı üretir. Bordro yalnızca ONAYLI özeti okur.
 */
const { round2 } = require('./yuvarla');
const { GECE_AZAMI_DK } = require('./geceCalisma');

const DAY_MS = 86400000;

function d2s(date) {
  return date.toISOString().slice(0, 10);
}
function s2d(s) {
  const [y, m, d] = String(s).slice(0, 10).split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}
function* eachDay(from, to) {
  for (let t = s2d(from).getTime(); t <= s2d(to).getTime(); t += DAY_MS) yield d2s(new Date(t));
}
function maxS(a, b) { return a > b ? a : b; }
function minS(a, b) { return a < b ? a : b; }
function isoWeekKey(s) {
  const d = s2d(s);
  const day = (d.getUTCDay() + 6) % 7; // pazartesi=0
  const monday = new Date(d.getTime() - day * DAY_MS);
  return d2s(monday);
}

function dayType({ dateStr, workDaysPerWeek, holidays }) {
  if (holidays.has(dateStr)) return 'UBGT';
  const wd = s2d(dateStr).getUTCDay();
  if (wd === 0) return 'HaftaTatili';
  if (wd === 6 && workDaysPerWeek <= 5) return 'IsDisi';
  return 'Is';
}

/** Bir personelin dönem özeti (saf hesap; veri yükleme dışarıda). */
function hesaplaOzet({ emp, period, calendar, holidays, attendance, leaves, mode }) {
  const periodStart = String(period.start_date).slice(0, 10);
  const periodEnd = String(period.end_date).slice(0, 10);
  const from = maxS(periodStart, emp.hire_date ? String(emp.hire_date).slice(0, 10) : periodStart);
  const to = minS(periodEnd, emp.termination_date ? String(emp.termination_date).slice(0, 10) : periodEnd);
  if (from > to) return null;

  const dim = Math.round((s2d(periodEnd) - s2d(periodStart)) / DAY_MS) + 1;
  const employedDays = Math.round((s2d(to) - s2d(from)) / DAY_MS) + 1;
  const baseDays = employedDays >= dim ? 30 : Math.min(30, employedDays);
  const workDaysPerWeek = Number(calendar?.work_days_per_week || 5);

  const anomalies = [];
  const t = {
    plan_work_days: 0, plan_minutes: 0, act_work_days: 0, act_minutes: 0,
    late_minutes: 0, early_leave_minutes: 0, absence_days: 0,
    paid_leave_days: 0, unpaid_leave_days: 0, sick_days: 0,
    overtime_minutes: 0, overtime_unapproved_minutes: 0,
    weekly_rest_work_days: 0, holiday_work_days: 0, night_minutes: 0, meal_days: 0,
  };

  const leaveByDay = new Map();
  for (const lv of leaves) {
    for (const ds of eachDay(maxS(lv.start_date.slice(0, 10), from), minS(lv.end_date.slice(0, 10), to))) {
      if (lv.status === 'Onaylandi') leaveByDay.set(ds, lv.payroll_category);
      else if (!leaveByDay.has(ds)) anomalies.push({ code: 'IZIN_ONAY_BEKLIYOR', date: ds, blocking: true, text: `İzin talebi onaylanmamış (${lv.status})` });
    }
  }

  const absentWeeks = new Set();
  for (const ds of eachDay(from, to)) {
    const type = dayType({ dateStr: ds, workDaysPerWeek, holidays });
    const row = attendance.get(ds);
    const leaveCat = leaveByDay.get(ds);
    if (leaveCat) {
      if (type === 'Is') t.plan_work_days += 1;
      if (leaveCat === 'Ucretsiz') t.unpaid_leave_days += 1;
      else if (leaveCat === 'Rapor') t.sick_days += 1;
      else if (type === 'Is') t.paid_leave_days += 1;
      continue;
    }
    if (row && row.night_minutes > 0) {
      t.night_minutes += row.night_minutes;
      if (row.night_minutes > GECE_AZAMI_DK) {
        anomalies.push({ code: 'GECE_7_5_SAAT_ASIMI', date: ds, blocking: false, text: `Gece çalışması ${row.night_minutes} dk (4857 md.69: en çok 450 dk; turizm/güvenlik/sağlık/petrol istisnaları hariç)` });
      }
    }
    if (type === 'Is') {
      t.plan_work_days += 1;
      if (row) {
        t.plan_minutes += row.planned_minutes;
        t.act_minutes += row.actual_minutes;
        t.late_minutes += row.late_minutes;
        t.early_leave_minutes += row.early_leave_minutes;
        if (row.status === 'EksikKayit') {
          anomalies.push({ code: 'EKSIK_GIRIS_CIKIS', date: ds, blocking: true, text: 'Eksik giriş/çıkış kaydı' });
        } else if (row.planned_minutes > 0 && row.actual_minutes === 0) {
          t.absence_days += 1;
          absentWeeks.add(isoWeekKey(ds));
        } else {
          t.act_work_days += 1;
          t.meal_days += 1;
        }
        const ot = row.overtime_minutes || 0;
        const approved = Math.min(ot, row.overtime_approved_minutes || 0);
        t.overtime_minutes += approved;
        if (ot > approved) {
          t.overtime_unapproved_minutes += ot - approved;
          anomalies.push({ code: 'FM_ONAYSIZ', date: ds, blocking: false, text: `${ot - approved} dk onaysız fazla mesai (ödenmez)` });
        }
      } else if (mode === 'PDKS') {
        anomalies.push({ code: 'EKSIK_KAYIT', date: ds, blocking: true, text: 'İş gününde puantaj kaydı yok' });
      } else {
        t.act_work_days += 1;
        t.meal_days += 1;
      }
    } else if (row && row.actual_minutes > 0) {
      const ot = row.overtime_minutes || row.actual_minutes;
      const approved = (row.overtime_approved_minutes || 0) > 0;
      if (type === 'IsDisi') {
        const ap = Math.min(ot, row.overtime_approved_minutes || 0);
        t.overtime_minutes += ap;
        if (ot > ap) {
          t.overtime_unapproved_minutes += ot - ap;
          anomalies.push({ code: 'FM_ONAYSIZ', date: ds, blocking: false, text: `Hafta içi tatil günü çalışma onaysız (${ot - ap} dk)` });
        }
      } else if (approved) {
        if (type === 'HaftaTatili') t.weekly_rest_work_days += 1;
        else t.holiday_work_days += 1;
      } else {
        t.overtime_unapproved_minutes += ot;
        anomalies.push({ code: 'TATIL_CALISMA_ONAYSIZ', date: ds, blocking: false, text: `${type} günü çalışma onaysız` });
      }
    }
  }

  const calendarLeaveLost = t.unpaid_leave_days + t.sick_days;
  const restLoss = absentWeeks.size;
  const payDays = Math.max(0, baseDays - calendarLeaveLost - t.absence_days - restLoss);
  for (const w of absentWeeks) {
    anomalies.push({ code: 'HAFTA_TATILI_KAYBI', date: w, blocking: false, text: 'Devamsızlık nedeniyle haftalık tatil ücreti düşüldü (md.46)' });
  }
  return {
    ...Object.fromEntries(Object.entries(t).map(([k, v]) => [k, ['plan_minutes', 'act_minutes', 'late_minutes', 'early_leave_minutes', 'overtime_minutes', 'overtime_unapproved_minutes', 'night_minutes'].includes(k) ? v : round2(v)])),
    pay_days: round2(payDays),
    sgk_days: round2(payDays),
    base_days: baseDays,
    employed_from: from,
    employed_to: to,
    anomalies,
  };
}

async function yukleVeri(db, { periodId, employeeIds = null }) {
  const period = (await db.query(`SELECT * FROM hr_payroll_periods WHERE id=$1`, [periodId])).rows[0];
  if (!period) {
    const err = new Error('Bordro dönemi bulunamadı.');
    err.status = 404;
    throw err;
  }
  const params = [period.company_id, period.end_date, period.start_date];
  let empFilter = '';
  if (employeeIds && employeeIds.length) {
    params.push(employeeIds);
    empFilter = `AND e.id = ANY($4::int[])`;
  }
  let emps = (await db.query(
    `SELECT e.id, e.employee_no, e.hire_date, e.termination_date, e.work_calendar_id, e.plant_id, e.department_id
     FROM hr_employees e
     WHERE e.company_id=$1 AND e.hire_date <= $2::date
       AND (e.termination_date IS NULL OR e.termination_date >= $3::date)
       AND e.is_active=TRUE ${empFilter}
     ORDER BY e.employee_no`,
    params,
  )).rows;
  if (period.plant_id) emps = emps.filter((e) => e.plant_id === period.plant_id);
  const ids = emps.map((e) => e.id);
  const calIds = [...new Set(emps.map((e) => e.work_calendar_id).filter(Boolean))];
  const cals = calIds.length
    ? (await db.query(`SELECT id, work_days_per_week FROM hr_work_calendars WHERE id = ANY($1::int[])`, [calIds])).rows
    : [];
  const holidays = new Set((await db.query(
    `SELECT to_char(holiday_date,'YYYY-MM-DD') AS d FROM hr_public_holidays
     WHERE holiday_date BETWEEN $1::date AND $2::date AND (company_id IS NULL OR company_id=$3)
       AND COALESCE(is_half_day, FALSE)=FALSE`,
    [period.start_date, period.end_date, period.company_id],
  )).rows.map((r) => r.d));
  const att = ids.length ? (await db.query(
    `SELECT employee_id, to_char(work_date,'YYYY-MM-DD') AS d, planned_minutes, actual_minutes, late_minutes,
            early_leave_minutes, overtime_minutes, overtime_approved_minutes, night_minutes, status
     FROM hr_attendance_days WHERE employee_id = ANY($1::int[]) AND work_date BETWEEN $2::date AND $3::date`,
    [ids, period.start_date, period.end_date],
  )).rows : [];
  const lv = ids.length ? (await db.query(
    `SELECT r.employee_id, to_char(r.start_date,'YYYY-MM-DD') AS start_date, to_char(r.end_date,'YYYY-MM-DD') AS end_date,
            r.status, COALESCE(t.payroll_category, CASE WHEN t.is_paid THEN 'Ucretli' ELSE 'Ucretsiz' END) AS payroll_category
     FROM hr_leave_requests r JOIN hr_leave_types t ON t.id=r.leave_type_id
     WHERE r.employee_id = ANY($1::int[]) AND r.status IN ('Gonderildi','YoneticiOnay','IkOnay','Onaylandi')
       AND r.end_date >= $2::date AND r.start_date <= $3::date`,
    [ids, period.start_date, period.end_date],
  )).rows : [];
  const attendance = new Map();
  for (const r of att) {
    if (!attendance.has(r.employee_id)) attendance.set(r.employee_id, new Map());
    attendance.get(r.employee_id).set(r.d, r);
  }
  const leaves = new Map();
  for (const r of lv) {
    if (!leaves.has(r.employee_id)) leaves.set(r.employee_id, []);
    leaves.get(r.employee_id).push(r);
  }
  return { period, emps, calendars: new Map(cals.map((c) => [c.id, c])), holidays, attendance, leaves };
}

/** Dönem için tüm aktif personelin puantaj özetini üretir/günceller (onaylı olanlara dokunmaz). */
async function olusturOzetler(client, { periodId, mode = 'Istisna', employeeIds = null, yenile = false, userCode = null }) {
  const data = await yukleVeri(client, { periodId, employeeIds });
  const { period } = data;
  if (['Kesin', 'OdemeAktarildi', 'Muhasebelesti', 'Iptal'].includes(period.status)) {
    const err = new Error(`Bu dönem durumunda puantaj özeti değiştirilemez: ${period.status}`);
    err.status = 409;
    throw err;
  }
  const existing = new Map((await client.query(
    `SELECT employee_id, status, manual_override FROM hr_timesheets WHERE period_id=$1`, [periodId],
  )).rows.map((r) => [r.employee_id, r]));
  const summary = { olusturulan: 0, guncellenen: 0, atlanan_onayli: 0, kontrol: 0, taslak: 0 };
  for (const emp of data.emps) {
    const ex = existing.get(emp.id);
    if (ex && (ex.status === 'Onaylandi' || ex.manual_override) && !yenile) {
      summary.atlanan_onayli += 1;
      continue;
    }
    const cal = emp.work_calendar_id ? data.calendars.get(emp.work_calendar_id) : null;
    const o = hesaplaOzet({
      emp, period, calendar: cal, holidays: data.holidays,
      attendance: data.attendance.get(emp.id) || new Map(),
      leaves: data.leaves.get(emp.id) || [],
      mode,
    });
    if (!o) continue;
    const blocking = o.anomalies.some((a) => a.blocking);
    const status = blocking ? 'Kontrol' : 'Taslak';
    await client.query(
      `INSERT INTO hr_timesheets (
         company_id, period_id, employee_id, plan_work_days, plan_minutes, act_work_days, act_minutes,
         late_minutes, early_leave_minutes, absence_days, paid_leave_days, unpaid_leave_days, sick_days,
         overtime_minutes, overtime_unapproved_minutes, weekly_rest_work_days, holiday_work_days, night_minutes,
         pay_days, sgk_days, meal_days, anomalies, status, manual_override, override_note, approved_by, approved_at, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22::jsonb,$23,FALSE,NULL,NULL,NULL,CURRENT_TIMESTAMP)
       ON CONFLICT (period_id, employee_id) DO UPDATE SET
         plan_work_days=EXCLUDED.plan_work_days, plan_minutes=EXCLUDED.plan_minutes,
         act_work_days=EXCLUDED.act_work_days, act_minutes=EXCLUDED.act_minutes,
         late_minutes=EXCLUDED.late_minutes, early_leave_minutes=EXCLUDED.early_leave_minutes,
         absence_days=EXCLUDED.absence_days, paid_leave_days=EXCLUDED.paid_leave_days,
         unpaid_leave_days=EXCLUDED.unpaid_leave_days, sick_days=EXCLUDED.sick_days,
         overtime_minutes=EXCLUDED.overtime_minutes, overtime_unapproved_minutes=EXCLUDED.overtime_unapproved_minutes,
         weekly_rest_work_days=EXCLUDED.weekly_rest_work_days, holiday_work_days=EXCLUDED.holiday_work_days,
         night_minutes=EXCLUDED.night_minutes, pay_days=EXCLUDED.pay_days, sgk_days=EXCLUDED.sgk_days,
         meal_days=EXCLUDED.meal_days, anomalies=EXCLUDED.anomalies, status=EXCLUDED.status,
         manual_override=FALSE, override_note=NULL, approved_by=NULL, approved_at=NULL, updated_at=CURRENT_TIMESTAMP`,
      [period.company_id, periodId, emp.id, o.plan_work_days, o.plan_minutes, o.act_work_days, o.act_minutes,
        o.late_minutes, o.early_leave_minutes, o.absence_days, o.paid_leave_days, o.unpaid_leave_days, o.sick_days,
        o.overtime_minutes, o.overtime_unapproved_minutes, o.weekly_rest_work_days, o.holiday_work_days, o.night_minutes,
        o.pay_days, o.sgk_days, o.meal_days, JSON.stringify(o.anomalies), status],
    );
    if (ex) summary.guncellenen += 1; else summary.olusturulan += 1;
    if (status === 'Kontrol') summary.kontrol += 1; else summary.taslak += 1;
  }
  await client.query(
    `INSERT INTO hr_payroll_run_events (period_id, company_id, event_type, user_code, note, payload)
     VALUES ($1,$2,'PUANTAJ_OZET_URETILDI',$3,$4,$5::jsonb)`,
    [periodId, period.company_id, userCode, `mod=${mode}`, JSON.stringify(summary)],
  );
  return summary;
}

async function onaylaOzetler(client, { periodId, employeeIds = null, userCode, force = false, note = null }) {
  const params = [periodId];
  let filter = '';
  if (employeeIds && employeeIds.length) {
    params.push(employeeIds);
    filter = 'AND employee_id = ANY($2::int[])';
  }
  const rows = (await client.query(
    `SELECT id, employee_id, status, anomalies FROM hr_timesheets WHERE period_id=$1 ${filter}`,
    params,
  )).rows;
  let approved = 0;
  const blocked = [];
  for (const r of rows) {
    const hasBlocking = (r.anomalies || []).some((a) => a.blocking);
    if (hasBlocking && !force) {
      blocked.push({ employee_id: r.employee_id, anomalies: (r.anomalies || []).filter((a) => a.blocking) });
      continue;
    }
    const forced = hasBlocking && force;
    await client.query(
      `UPDATE hr_timesheets SET status='Onaylandi', approved_by=$2, approved_at=CURRENT_TIMESTAMP,
         manual_override = manual_override OR $3::boolean, override_note = COALESCE($4, override_note), updated_at=CURRENT_TIMESTAMP
       WHERE id=$1`,
      [r.id, userCode, forced, forced ? (note || 'Zorunlu onay (engelleyen uyarılara rağmen)') : note],
    );
    approved += 1;
  }
  return { onaylanan: approved, engellenen: blocked };
}

module.exports = { hesaplaOzet, olusturOzetler, onaylaOzetler, dayType, eachDay, isoWeekKey };
