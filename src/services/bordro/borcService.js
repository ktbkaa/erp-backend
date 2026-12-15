'use strict';

/**
 * Avans ve personel borçları: borç + taksit kayıtları. Bordro mahsubu taksit bazında yapılır;
 * aynı taksit iki kez mahsup edilemez (kesinleştirmede satır kilitlenir, kalan bakiye yeniden doğrulanır).
 */
const { round2 } = require('./yuvarla');
const { nextDocumentNo } = require('../../utils/belgeNo');

function addMonths(year, month, add) {
  const idx = year * 12 + (month - 1) + add;
  return { year: Math.floor(idx / 12), month: (idx % 12) + 1 };
}

function taksitPlani(principal, count, startYear, startMonth) {
  const total = round2(principal);
  const each = round2(total / count);
  const out = [];
  let acc = 0;
  for (let i = 1; i <= count; i += 1) {
    const amt = i === count ? round2(total - acc) : each;
    acc = round2(acc + amt);
    const due = addMonths(startYear, startMonth, i - 1);
    out.push({ installment_no: i, due_year: due.year, due_month: due.month, amount: amt });
  }
  return out;
}

async function olusturBorc(client, {
  companyId, employeeId, kind = 'Borc', principal, installmentCount = 1, startYear, startMonth,
  advanceId = null, creditor = null, description = null, userCode = null,
}) {
  if (!(Number(principal) > 0)) {
    const err = new Error('Borç tutarı sıfırdan büyük olmalı.');
    err.status = 400;
    throw err;
  }
  const count = Math.max(1, Math.min(120, Number(installmentCount) || 1));
  const debtNo = await nextDocumentNo(client, 'HR_DEBT');
  const d = await client.query(
    `INSERT INTO hr_debts (company_id, debt_no, employee_id, kind, advance_id, principal, installment_count,
                           start_year, start_month, creditor, description, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING *`,
    [companyId, debtNo, employeeId, kind, advanceId, round2(principal), count, startYear, startMonth, creditor, description, userCode],
  );
  const debt = d.rows[0];
  for (const t of taksitPlani(principal, count, startYear, startMonth)) {
    await client.query(
      `INSERT INTO hr_debt_installments (debt_id, employee_id, installment_no, due_year, due_month, amount)
       VALUES ($1,$2,$3,$4,$5,$6)`,
      [debt.id, employeeId, t.installment_no, t.due_year, t.due_month, t.amount],
    );
  }
  return debt;
}

/** Ödenmiş ama borç kaydı olmayan (eski) avanslar için tek taksitlik borç üretir (idempotent). */
async function avansBorclariniHazirla(client, { companyId, year, month, userCode = null }) {
  const rows = (await client.query(
    `SELECT a.* FROM hr_advances a
     WHERE a.company_id=$1 AND a.status='Odendi' AND a.paid_amount > a.deducted_amount
       AND NOT EXISTS (SELECT 1 FROM hr_debts d WHERE d.advance_id=a.id)
     ORDER BY a.id FOR UPDATE`,
    [companyId],
  )).rows;
  for (const a of rows) {
    await olusturBorc(client, {
      companyId, employeeId: a.employee_id, kind: 'Avans', principal: round2(Number(a.paid_amount) - Number(a.deducted_amount)),
      installmentCount: 1, startYear: year, startMonth: month, advanceId: a.id,
      description: `Avans ${a.advance_no}`, userCode,
    });
  }
  return rows.length;
}

const ONCELIK = { Icra: 10, Avans: 30, Borc: 40, Diger: 50 };

async function bekleyenTaksitler(client, { employeeIds, year, month }) {
  if (!employeeIds.length) return new Map();
  const rows = (await client.query(
    `SELECT i.id, i.debt_id, i.employee_id, i.installment_no, i.amount, i.deducted_amount,
            d.kind, d.debt_no, d.advance_id, d.installment_count
     FROM hr_debt_installments i JOIN hr_debts d ON d.id=i.debt_id
     WHERE i.employee_id = ANY($1::int[]) AND d.status='Aktif' AND i.status IN ('Bekliyor','Kismi')
       AND (i.due_year*12 + i.due_month) <= $2
     ORDER BY i.due_year, i.due_month, i.installment_no`,
    [employeeIds, year * 12 + month],
  )).rows;
  const map = new Map();
  for (const r of rows) {
    const remaining = round2(Number(r.amount) - Number(r.deducted_amount));
    if (remaining <= 0) continue;
    if (!map.has(r.employee_id)) map.set(r.employee_id, []);
    map.get(r.employee_id).push({
      code: r.kind === 'Avans' ? 'AVANS_MAHSUP' : r.kind === 'Icra' ? 'ICRA' : 'PERSONEL_BORCU',
      name: `${r.kind === 'Avans' ? 'Avans mahsubu' : r.kind === 'Icra' ? 'İcra kesintisi' : 'Personel borcu'} ${r.debt_no} (${r.installment_no}/${r.installment_count})`,
      kind: r.kind,
      requested: remaining,
      priority: ONCELIK[r.kind] ?? 50,
      ref_type: 'DEBT_INST',
      ref_id: r.id,
    });
  }
  return map;
}

/** Kesinleşen bordro satırındaki mahsupları taksitlere işler (bir kez; kalan bakiye yeniden doğrulanır). */
async function mahsuplariUygula(client, { runId }) {
  const items = (await client.query(
    `SELECT ref_id, SUM(amount)::numeric AS amount FROM hr_payroll_line_items
     WHERE run_id=$1 AND ref_type='DEBT_INST' AND amount > 0 GROUP BY ref_id`,
    [runId],
  )).rows;
  for (const it of items) {
    const inst = (await client.query(`SELECT * FROM hr_debt_installments WHERE id=$1 FOR UPDATE`, [it.ref_id])).rows[0];
    if (!inst) continue;
    const remaining = round2(Number(inst.amount) - Number(inst.deducted_amount));
    const apply = round2(Number(it.amount));
    if (apply > remaining + 0.001) {
      const err = new Error(`Taksit ${inst.id} için kalan bakiye (${remaining}) mahsup tutarından (${apply}) küçük — mükerrer mahsup engellendi. Çalışmayı yeniden hesaplayın.`);
      err.status = 409;
      err.code = 'MUKERRER_MAHSUP';
      throw err;
    }
    const newDed = round2(Number(inst.deducted_amount) + apply);
    const st = newDed >= Number(inst.amount) - 0.001 ? 'Mahsup' : 'Kismi';
    await client.query(`UPDATE hr_debt_installments SET deducted_amount=$2, status=$3, run_id=$4 WHERE id=$1`, [inst.id, newDed, st, runId]);
    await senkronBorc(client, inst.debt_id);
  }
}

async function mahsuplariGeriAl(client, { runId }) {
  const items = (await client.query(
    `SELECT ref_id, SUM(amount)::numeric AS amount FROM hr_payroll_line_items
     WHERE run_id=$1 AND ref_type='DEBT_INST' AND amount > 0 GROUP BY ref_id`,
    [runId],
  )).rows;
  for (const it of items) {
    const inst = (await client.query(`SELECT * FROM hr_debt_installments WHERE id=$1 FOR UPDATE`, [it.ref_id])).rows[0];
    if (!inst) continue;
    const newDed = Math.max(0, round2(Number(inst.deducted_amount) - Number(it.amount)));
    const st = newDed <= 0 ? 'Bekliyor' : (newDed >= Number(inst.amount) - 0.001 ? 'Mahsup' : 'Kismi');
    await client.query(`UPDATE hr_debt_installments SET deducted_amount=$2, status=$3, run_id=NULL WHERE id=$1`, [inst.id, newDed, st]);
    await senkronBorc(client, inst.debt_id);
  }
}

async function senkronBorc(client, debtId) {
  const agg = (await client.query(
    `SELECT COALESCE(SUM(deducted_amount),0) AS ded, COALESCE(SUM(amount),0) AS tot,
            COUNT(*) FILTER (WHERE status NOT IN ('Mahsup','Iptal')) AS open_n
     FROM hr_debt_installments WHERE debt_id=$1`,
    [debtId],
  )).rows[0];
  const debt = (await client.query(`SELECT * FROM hr_debts WHERE id=$1`, [debtId])).rows[0];
  const closed = Number(agg.open_n) === 0;
  await client.query(
    `UPDATE hr_debts SET deducted_total=$2, status=CASE WHEN status='Iptal' THEN status WHEN $3 THEN 'Kapandi' ELSE 'Aktif' END WHERE id=$1`,
    [debtId, round2(agg.ded), closed],
  );
  if (debt?.advance_id) {
    const adv = (await client.query(`SELECT * FROM hr_advances WHERE id=$1 FOR UPDATE`, [debt.advance_id])).rows[0];
    if (adv) {
      const ded = round2(Math.min(Number(agg.ded), Number(adv.paid_amount)));
      const st = ded >= Number(adv.paid_amount) - 0.001 ? 'Mahsup' : 'Odendi';
      await client.query(`UPDATE hr_advances SET deducted_amount=$2, status=$3 WHERE id=$1`, [adv.id, ded, st]);
    }
  }
}

module.exports = { olusturBorc, taksitPlani, avansBorclariniHazirla, bekleyenTaksitler, mahsuplariUygula, mahsuplariGeriAl, addMonths };
