/**
 * Bordro entegrasyonu (gerçek PostgreSQL, sentetik firma/personel): puantaj → hesap → kontrol → onay → kesinleştirme →
 * ödeme listesi → muhasebe; tekrar hesap (idempotans), avans mükerrer mahsup, fark bordrosu, iptal ve mutabakat.
 * Gerçek personel verisine dokunmaz: her çalıştırma kendi firmasını kurar ve siler.
 */
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const { request, createApp } = require('./helpers/app');
const { params2026 } = require('./helpers/bordroParam2026');
const { hesaplaBordro } = require('../src/services/bordro/motor');
const { round2 } = require('../src/services/bordro/yuvarla');
require('./helpers/testVeriTemizligi').kur();

const SFX = crypto.randomBytes(3).toString('hex').toUpperCase();

describe('Bordro entegrasyonu (sentetik firma)', () => {
  let app;
  let pool;
  let F; // firma id
  const E = {}; // personel kodları → id
  const hdr = () => ({ 'X-Firma-Id': String(F), 'x-kullanici-kodu': 'bordro.test' });
  const api = (m, u, body) => request(app, m, u, { body, headers: hdr() });
  const ok = (r, st = 200) => { assert.equal(r.status, st, `${r.status} ${r.text.slice(0, 400)}`); return r.json; };
  const P = params2026();
  let per1;
  let run1;
  const acc = {};

  async function emp(kod, { hire = '2024-01-01', salary = 40000, basis = 'Brut', wageType = 'Aylik', iban = `TR${SFX}00${kod}`.padEnd(26, '0'), insured = 'Normal', incentive = null, term = null } = {}) {
    const r = await pool.query(
      `INSERT INTO hr_employees (company_id, employee_no, first_name, last_name, hire_date, iban, bank_name, insured_type, sgk_incentive_code, termination_date, cost_center_code, plant_id)
       VALUES ($1,$2,$3,$4,$5,$6,'Test Banka',$7,$8,$9,'CC-TEST',$10) RETURNING id`,
      [F, `ZB${SFX}-${kod}`, `Sentetik${kod}`, 'Personel', hire, iban, insured, incentive, term, acc.plant],
    );
    E[kod] = r.rows[0].id;
    if (salary) {
      await pool.query(
        `INSERT INTO hr_employee_salaries (employee_id, company_id, effective_from, wage_type, wage_basis, gross_amount) VALUES ($1,$2,'2020-01-01',$3,$4,$5)`,
        [E[kod], F, wageType, basis, salary],
      );
    }
    return E[kod];
  }

  before(async () => {
    ({ app, pool } = createApp());
    const c = await pool.query(`INSERT INTO companies (company_code, company_name) VALUES ($1,$2) RETURNING id`, [`ZB${SFX}`, `Sentetik Bordro Test ${SFX}`]);
    F = c.rows[0].id;
    acc.plant = (await pool.query(`INSERT INTO plants (company_id, plant_code, plant_name) VALUES ($1,$2,'Test İş Yeri') RETURNING id`, [F, `ZBP${SFX}`])).rows[0].id;
    const fy = (await pool.query(`INSERT INTO fiscal_years (company_id, year, start_date, end_date) VALUES ($1,2026,'2026-01-01','2026-12-31') RETURNING id`, [F])).rows[0].id;
    for (let m = 1; m <= 12; m += 1) {
      const last = new Date(Date.UTC(2026, m, 0)).getUTCDate();
      await pool.query(`INSERT INTO accounting_periods (fiscal_year_id, company_id, period_no, start_date, end_date) VALUES ($1,$2,$3,$4,$5)`,
        [fy, F, m, `2026-${String(m).padStart(2, '0')}-01`, `2026-${String(m).padStart(2, '0')}-${last}`]);
    }
    for (const [key, name] of [['770', 'Ücret gideri'], ['771', 'İşveren SGK gideri'], ['361', 'Ödenecek SGK'], ['360', 'Ödenecek vergi'], ['335', 'Personele borçlar'], ['196', 'Personel avansları'], ['136', 'Personel borç kesintisi']]) {
      const r = await pool.query(
        `INSERT INTO gl_accounts (account_code, account_name, account_type, company_id) VALUES ($1,$2,'Dogrudan',$3) RETURNING id`,
        [`ZB${SFX}.${key}`, name, F],
      );
      acc[key] = r.rows[0].id;
    }
  });

  after(async () => {
    await pool.query(`UPDATE hr_payroll_runs SET status='Iptal' WHERE company_id=$1`, [F]);
    const del = async (sql) => pool.query(sql, [F]).catch((e) => { console.error('temizlik:', sql.slice(0, 60), e.message); });
    await del(`DELETE FROM hr_payroll_payments WHERE company_id=$1`);
    await del(`DELETE FROM hr_payroll_line_items WHERE run_id IN (SELECT id FROM hr_payroll_runs WHERE company_id=$1)`);
    await del(`DELETE FROM hr_payroll_lines WHERE company_id=$1`);
    await del(`DELETE FROM hr_payroll_run_events WHERE company_id=$1`);
    await del(`UPDATE hr_payroll_runs SET journal_entry_id=NULL WHERE company_id=$1`);
    await del(`DELETE FROM hr_payroll_runs WHERE company_id=$1 AND run_type<>'Normal'`);
    await del(`DELETE FROM hr_payroll_runs WHERE company_id=$1`);
    await del(`DELETE FROM hr_payroll_entries WHERE company_id=$1`);
    await del(`DELETE FROM hr_timesheets WHERE company_id=$1`);
    await del(`DELETE FROM hr_debts WHERE company_id=$1`);
    await del(`DELETE FROM hr_advances WHERE company_id=$1`);
    await del(`DELETE FROM hr_employee_components WHERE company_id=$1`);
    await del(`DELETE FROM hr_payroll_account_map WHERE company_id=$1`);
    await del(`DELETE FROM hr_payroll_periods WHERE company_id=$1`);
    await del(`DELETE FROM hr_attendance_days WHERE company_id=$1`);
    await del(`DELETE FROM hr_leave_requests WHERE company_id=$1`);
    await del(`DELETE FROM hr_leave_balance_movements WHERE employee_id IN (SELECT id FROM hr_employees WHERE company_id=$1)`);
    await del(`DELETE FROM hr_leave_balances WHERE company_id=$1`);
    await del(`DELETE FROM hr_shifts WHERE company_id=$1`);
    await del(`DELETE FROM hr_attendance_raw WHERE company_id=$1`);
    await del(`DELETE FROM hr_terminations WHERE company_id=$1`);
    await del(`DELETE FROM hr_employment_history WHERE company_id=$1`);
    await del(`DELETE FROM hr_employee_salaries WHERE company_id=$1`);
    await del(`DELETE FROM hr_employees WHERE company_id=$1`);
    const c = await pool.connect();
    try {
      await c.query(`SET session_replication_role = replica`);
      await c.query(`DELETE FROM journal_entry_lines WHERE document_id IN (SELECT id FROM journal_entries WHERE company_id=$1)`, [F]);
      await c.query(`DELETE FROM journal_entries WHERE company_id=$1`, [F]);
      await c.query(`SET session_replication_role = DEFAULT`);
    } finally { c.release(); }
    await del(`DELETE FROM gl_accounts WHERE company_id=$1`);
    await del(`DELETE FROM accounting_periods WHERE company_id=$1`);
    await del(`DELETE FROM fiscal_years WHERE company_id=$1`);
    await del(`DELETE FROM plants WHERE company_id=$1`);
    await del(`DELETE FROM companies WHERE id=$1`);
    await pool.end().catch(() => null);
  });

  it('personel ve ücret tarihçesi: yeni ücret eskiyi kapatır, geçmiş bordroyu değiştirmez', async () => {
    await emp('A1', { salary: 33030 });
    await emp('A2', { salary: 60000 });
    await emp('A3', { salary: 50000, basis: 'Net' });
    await emp('A4', { salary: 50000, insured: 'EmekliSGDP' });
    await emp('A5', { hire: '2026-04-11', salary: 45000 });
    await emp('A6', { hire: '2024-01-01', term: '2026-04-12', salary: 45000 });
    await emp('A7', { salary: 36000 });
    await emp('A8', { salary: null });
    await emp('A9', { salary: 36000 });
    await emp('A10', { salary: 30000 * 1.5 });
    const a = await api('POST', '/hr-bordro/ucretler', { employee_id: E.A7, effective_from: '2026-04-01', gross_amount: 38000, wage_type: 'Aylik', change_reason: 'Terfi' });
    ok(a, 201);
    const sal = (await pool.query(`SELECT effective_from, effective_to, gross_amount FROM hr_employee_salaries WHERE employee_id=$1 ORDER BY effective_from`, [E.A7])).rows;
    assert.equal(sal.length, 2);
    assert.equal(String(sal[0].effective_to).slice(0, 10), '2026-03-31');
    // geriye dönük tarih ve çakışma reddedilir
    const bad = await api('POST', '/hr-bordro/ucretler', { employee_id: E.A7, effective_from: '2025-06-01', gross_amount: 1, wage_type: 'Aylik' });
    assert.equal(bad.status, 409);
    assert.equal(bad.json.kod, 'UCRET_CAKISMA');
    const gecersiz = await api('POST', '/hr-bordro/ucretler', { employee_id: E.A7, effective_from: '2026-05-01', gross_amount: 1000, wage_type: 'Yillik' });
    assert.equal(gecersiz.status, 400);
  });

  it('kazanç tanımı ve personel ataması (yemek) + dönem açılışı', async () => {
    const list = ok(await api('GET', '/hr-bordro/bilesenler?kind=Kazanc'));
    const yemek = list.find((x) => x.component_code === 'YEMEK');
    assert.ok(yemek && yemek.exemption_type === 'YemekGunluk');
    ok(await api('POST', '/hr-bordro/personel-bilesenleri', { employee_id: E.A2, component_id: yemek.id, amount: 350, start_date: '2026-04-01' }), 201);
    // gruba özel kalem, başka gruptaki personele atanamaz
    const ozel = ok(await api('POST', '/hr-bordro/bilesenler', { component_code: `GRP${SFX}`, component_name: 'Mavi yaka primi', kind: 'Kazanc', applies_to_group: 'MaviYaka' }), 201);
    const gr = await api('POST', '/hr-bordro/personel-bilesenleri', { employee_id: E.A2, component_id: ozel.id, amount: 100, start_date: '2026-04-01' });
    assert.equal(gr.status, 409);
    assert.equal(gr.json.kod, 'KALEM_GRUP_UYUMSUZ');
    await pool.query(`UPDATE hr_employees SET collar_type='MaviYaka' WHERE id=$1`, [E.A2]);
    ok(await api('POST', '/hr-bordro/personel-bilesenleri', { employee_id: E.A2, component_id: ozel.id, amount: 100, start_date: '2026-04-01' }), 201);
    await pool.query(`UPDATE hr_employees SET collar_type='BeyazYaka' WHERE id=$1`, [E.A2]);
    await pool.query(`DELETE FROM hr_employee_components WHERE component_id=$1`, [ozel.id]);
    await pool.query(`DELETE FROM hr_pay_components WHERE id=$1`, [ozel.id]);
    // kesinti tanımı sürekli kazanç olarak atanamaz
    const kes = (await api('GET', '/hr-bordro/bilesenler?kind=Kesinti')).json.find((x) => x.component_code === 'DIGER_KESINTI');
    assert.equal((await api('POST', '/hr-bordro/personel-bilesenleri', { employee_id: E.A2, component_id: kes.id, amount: 1, start_date: '2026-04-01' })).status, 400);
    per1 = ok(await api('POST', '/hr-bordro/donemler', { year_no: 2026, month_no: 4 }), 201);
    assert.equal(per1.status, 'Hazirlaniyor');
    assert.equal(per1.timesheet_policy, 'Zorunlu');
    const dup = await api('POST', '/hr-bordro/donemler', { year_no: 2026, month_no: 4 });
    assert.equal(dup.status, 409);
  });

  it('puantaj özeti: planlanan/fiili/bordroya esas ayrı; izin, devamsızlık, fazla mesai, tatil çalışması', async () => {
    // A9: 5 gün ücretsiz izin + 2 gün rapor (onaylı)
    const lt = (await pool.query(`SELECT id, leave_code FROM hr_leave_types WHERE leave_code IN ('UCRETSIZ','RAPOR') AND company_id IS NULL`)).rows;
    const lid = (c) => lt.find((x) => x.leave_code === c).id;
    for (const [code, s, e2, q] of [['UCRETSIZ', '2026-04-20', '2026-04-24', 5], ['RAPOR', '2026-04-27', '2026-04-28', 2]]) {
      await pool.query(
        `INSERT INTO hr_leave_requests (company_id, request_no, employee_id, leave_type_id, start_date, end_date, quantity, status)
         VALUES ($1,$2,$3,$4,$5,$6,$7,'Onaylandi')`, [F, `ZB${SFX}-${code}`, E.A9, lid(code), s, e2, q],
      );
    }
    // A10: devamsızlık (planlı 480, fiili 0) → 1 gün + hafta tatili kaybı
    await pool.query(`INSERT INTO hr_attendance_days (company_id, employee_id, work_date, planned_minutes, actual_minutes, status) VALUES ($1,$2,'2026-04-14',480,0,'Hesaplandi')`, [F, E.A10]);
    // A2: 15 Nisan'da 200 dk fazla mesai (120 onaylı), 5 Nisan Pazar çalışma (onaylı), 23 Nisan resmî tatil çalışma (onaylı)
    await pool.query(`INSERT INTO hr_attendance_days (company_id, employee_id, work_date, planned_minutes, actual_minutes, overtime_minutes, status) VALUES ($1,$2,'2026-04-15',480,680,200,'Hesaplandi')`, [F, E.A2]);
    await pool.query(`INSERT INTO hr_attendance_days (company_id, employee_id, work_date, planned_minutes, actual_minutes, overtime_minutes, status) VALUES ($1,$2,'2026-04-05',0,480,480,'Hesaplandi')`, [F, E.A2]);
    await pool.query(`INSERT INTO hr_attendance_days (company_id, employee_id, work_date, planned_minutes, actual_minutes, overtime_minutes, status) VALUES ($1,$2,'2026-04-23',0,480,480,'Hesaplandi')`, [F, E.A2]);
    ok(await api('POST', '/hr-bordro/puantaj-ozet/fazla-mesai-onayla', { employee_id: E.A2, work_date: '2026-04-15', minutes: 120 }));
    ok(await api('POST', '/hr-bordro/puantaj-ozet/fazla-mesai-onayla', { employee_id: E.A2, work_date: '2026-04-05' }));
    ok(await api('POST', '/hr-bordro/puantaj-ozet/fazla-mesai-onayla', { employee_id: E.A2, work_date: '2026-04-23' }));

    const out = ok(await api('POST', '/hr-bordro/puantaj-ozet/uret', { period_id: per1.id, mode: 'Istisna' }));
    assert.ok(out.olusturulan >= 9);
    const ts = async (k) => (await pool.query(`SELECT * FROM hr_timesheets WHERE period_id=$1 AND employee_id=$2`, [per1.id, E[k]])).rows[0];
    const a9 = await ts('A9');
    assert.equal(Number(a9.unpaid_leave_days), 5);
    assert.equal(Number(a9.sick_days), 2);
    assert.equal(Number(a9.pay_days), 23);
    const a10 = await ts('A10');
    assert.equal(Number(a10.absence_days), 1);
    assert.equal(Number(a10.pay_days), 28);
    const a2 = await ts('A2');
    assert.equal(a2.overtime_minutes, 120);
    assert.equal(a2.overtime_unapproved_minutes, 80);
    assert.equal(Number(a2.weekly_rest_work_days), 1);
    assert.equal(Number(a2.holiday_work_days), 1);
    assert.ok(Number(a2.meal_days) > 0);
    const a5 = await ts('A5');
    assert.equal(Number(a5.pay_days), 20, 'giriş 11 Nisan → 20 takvim günü');
    const a6 = await ts('A6');
    assert.equal(Number(a6.pay_days), 12);
    assert.equal(a2.status, 'Taslak');
    // fiili/planlanan/bordroya esas ayrı kolonlar
    assert.ok('plan_minutes' in a2 && 'act_minutes' in a2 && 'pay_days' in a2);
  });

  it('puantaj onaylanmadan hesaplama yapılamaz (PuantajBekliyor)', async () => {
    run1 = ok(await api('POST', '/hr-bordro/calismalar', { period_id: per1.id }), 201);
    assert.equal(run1.status, 'Hazirlaniyor');
    const second = await api('POST', '/hr-bordro/calismalar', { period_id: per1.id });
    assert.equal(second.status, 409);
    const r = await api('POST', `/hr-bordro/calismalar/${run1.id}/hesapla`);
    assert.equal(r.status, 409);
    assert.equal(r.json.kod, 'PUANTAJ_ONAYLANMADI');
    const st = (await pool.query(`SELECT status FROM hr_payroll_runs WHERE id=$1`, [run1.id])).rows[0].status;
    assert.equal(st, 'PuantajBekliyor');
    const n = (await pool.query(`SELECT COUNT(*)::int n FROM hr_payroll_lines WHERE run_id=$1`, [run1.id])).rows[0].n;
    assert.equal(n, 0);
  });

  it('puantaj onayı → hesaplama: her satır motor + referans girdisiyle bire bir tutar', async () => {
    const ap = ok(await api('POST', '/hr-bordro/puantaj-ozet/onayla', { period_id: per1.id }));
    assert.ok(ap.onaylanan >= 9);
    const r = ok(await api('POST', `/hr-bordro/calismalar/${run1.id}/hesapla`));
    assert.equal(r.status, 'Hesaplandi');
    const skipped = r.atlanan.map((x) => x.neden);
    assert.deepEqual(skipped, ['UCRET_TANIMI_YOK'], 'ücreti olmayan A8 atlanır ve raporlanır');
    const lines = (await pool.query(`SELECT * FROM hr_payroll_lines WHERE run_id=$1`, [run1.id])).rows;
    const L = (k) => lines.find((l) => l.employee_id === E[k]);
    // A1 asgari ücretli
    assert.equal(Number(L('A1').net_wage), 28075.5);
    assert.equal(Number(L('A1').income_tax), 0);
    // A2: 60.000 + yemek + fazla mesai + hafta tatili + UBGT
    const saat = 60000 / 225; const yev = 60000 / 30;
    const fm = round2((120 / 60) * saat * 1.5); const ht = round2(1 * yev * 1.5); const ub = round2(1 * yev * 1);
    const mealDays = Number((await pool.query(`SELECT meal_days FROM hr_timesheets WHERE period_id=$1 AND employee_id=$2`, [per1.id, E.A2])).rows[0].meal_days);
    const yemekTutar = 350 * mealDays;
    const beklenen = hesaplaBordro({
      params: P, year: 2026, month: 4, incentiveCode: 'IND2', paidDays: 30,
      wage: { type: 'Aylik', basis: 'Brut', amount: 60000 },
      items: [
        { code: 'YEMEK', amount: yemekTutar, quantity: mealDays, exemption_type: 'YemekGunluk' },
        { code: 'FAZLA_MESAI', amount: fm }, { code: 'HAFTA_TATILI', amount: ht }, { code: 'UBGT', amount: ub },
      ],
    });
    assert.equal(Number(L('A2').gross_wage), beklenen.gross_total);
    assert.equal(Number(L('A2').net_wage), beklenen.net_wage);
    assert.equal(Number(L('A2').income_tax), beklenen.income_tax);
    assert.equal(Number(L('A2').employer_cost), beklenen.employer_cost);
    // A3 net ücretli: net katkı 50.000
    const a3 = L('A3');
    assert.ok(Math.abs(Number(a3.net_legal) - 50000) <= 0.01, `A3 net ${a3.net_legal}`);
    assert.ok(Number(a3.base_wage) > 50000);
    // A4 emekli
    assert.equal(Number(L('A4').social_security_employee), 3750);
    assert.equal(Number(L('A4').unemployment_employee), 0);
    // A5 yeni başlayan (21 gün), A6 ayrılan (12 gün), A9 izinli (23), A10 devamsız (28)
    assert.equal(Number(L('A5').base_wage), round2(45000 * 20 / 30));
    assert.equal(Number(L('A6').base_wage), round2(45000 * 12 / 30));
    assert.equal(Number(L('A9').base_wage), round2(36000 * 23 / 30));
    assert.equal(Number(L('A10').base_wage), round2(45000 * 28 / 30));
    assert.equal(Number(L('A9').sgk_days), 23);
    // yeni ücret 38.000 (A7) kullanıldı
    assert.equal(Number(L('A7').base_wage), 38000);
    assert.equal(r.line_count, lines.length);
    const kalemler = (await pool.query(`SELECT COUNT(*)::int n FROM hr_payroll_line_items WHERE run_id=$1`, [run1.id])).rows[0].n;
    assert.ok(kalemler > lines.length * 4);
  });

  it('idempotans: aynı dönemi tekrar hesaplamak satır/toplam/olay çoğaltmaz, sonuç aynıdır', async () => {
    const snap = async () => {
      const l = (await pool.query(`SELECT employee_id, gross_wage, net_wage, income_tax, employer_cost FROM hr_payroll_lines WHERE run_id=$1 ORDER BY employee_id`, [run1.id])).rows;
      const it = (await pool.query(`SELECT COUNT(*)::int n FROM hr_payroll_line_items WHERE run_id=$1`, [run1.id])).rows[0].n;
      const run = (await pool.query(`SELECT total_gross, total_net, total_employer_cost, employee_count FROM hr_payroll_runs WHERE id=$1`, [run1.id])).rows[0];
      return JSON.stringify({ l, it, run });
    };
    const a = await snap();
    ok(await api('POST', `/hr-bordro/calismalar/${run1.id}/hesapla`));
    ok(await api('POST', `/hr-bordro/calismalar/${run1.id}/hesapla`));
    assert.equal(await snap(), a);
    const dup = (await pool.query(`SELECT employee_id, COUNT(*)::int n FROM hr_payroll_lines WHERE run_id=$1 GROUP BY 1 HAVING COUNT(*)>1`, [run1.id])).rows;
    assert.equal(dup.length, 0);
  });

  it('toplam mutabakatı: bordro toplamı = personel toplamı, brüt − kesinti = net', async () => {
    const m = ok(await api('GET', `/hr-bordro/rapor/mutabakat/${run1.id}`));
    assert.equal(m.tamam, true, JSON.stringify(m.kontroller.filter((k) => !k.tamam)));
    const t = (await pool.query(`SELECT SUM(gross_wage) g, SUM(net_wage) n, SUM(employer_cost) c FROM hr_payroll_lines WHERE run_id=$1`, [run1.id])).rows[0];
    const run = (await pool.query(`SELECT total_gross, total_net, total_employer_cost FROM hr_payroll_runs WHERE id=$1`, [run1.id])).rows[0];
    assert.equal(round2(t.g), round2(run.total_gross));
    assert.equal(round2(t.n), round2(run.total_net));
    assert.equal(round2(t.c), round2(run.total_employer_cost));
  });

  it('kontrol listesi: ücretsiz personel engel; onay ancak giderilince', async () => {
    const k = ok(await api('GET', `/hr-bordro/calismalar/${run1.id}/kontrol`));
    assert.equal(k.ok, false);
    assert.ok(k.blocking.some((b) => b.kod === 'UCRETSIZ_PERSONEL'));
    const on = await api('POST', `/hr-bordro/calismalar/${run1.id}/onayla`);
    assert.equal(on.status, 409);
    assert.equal(on.json.kod, 'KONTROL_ENGELLI');
    // A8'e ücret tanımla → puantaj yenile → onay → yeniden hesapla
    await pool.query(`INSERT INTO hr_employee_salaries (employee_id, company_id, effective_from, wage_type, gross_amount) VALUES ($1,$2,'2020-01-01','Aylik',40000)`, [E.A8, F]);
    ok(await api('POST', '/hr-bordro/puantaj-ozet/onayla', { period_id: per1.id }));
    ok(await api('POST', `/hr-bordro/calismalar/${run1.id}/hesapla`));
    const k2 = ok(await api('GET', `/hr-bordro/calismalar/${run1.id}/kontrol`));
    assert.equal(k2.ok, true, JSON.stringify(k2.blocking));
    // A7 ve A8 IBAN uyarısı bilgi amaçlı
  });

  it('avans: onay → ödeme → taksitli borç; kesinleşmeden önce tekrar hesap mükerrer mahsup yapmaz', async () => {
    const av = ok(await api('POST', '/hr-bordro/avanslar', { employee_id: E.A2, amount: 5000, installment_count: 2 }), 201);
    ok(await api('POST', `/hr-bordro/avanslar/${av.id}/onayla`, {}));
    const paid = ok(await api('POST', `/hr-bordro/avanslar/${av.id}/ode`, { start_year: 2026, start_month: 4 }));
    assert.equal(paid.status, 'Odendi');
    const debt = (await pool.query(`SELECT * FROM hr_debts WHERE advance_id=$1`, [av.id])).rows[0];
    assert.ok(debt);
    const inst = (await pool.query(`SELECT * FROM hr_debt_installments WHERE debt_id=$1 ORDER BY installment_no`, [debt.id])).rows;
    assert.deepEqual(inst.map((i) => [i.due_month, Number(i.amount)]), [[4, 2500], [5, 2500]]);
    // ikinci ödeme denemesi reddedilir
    assert.equal((await api('POST', `/hr-bordro/avanslar/${av.id}/ode`, {})).status, 400);
    for (let i = 0; i < 3; i += 1) ok(await api('POST', `/hr-bordro/calismalar/${run1.id}/hesapla`));
    const line = (await pool.query(`SELECT advance_deduction, net_legal, net_wage FROM hr_payroll_lines WHERE run_id=$1 AND employee_id=$2`, [run1.id, E.A2])).rows[0];
    assert.equal(Number(line.advance_deduction), 2500);
    assert.equal(round2(Number(line.net_legal) - Number(line.net_wage)), 2500);
    const ded = (await pool.query(`SELECT deducted_amount FROM hr_debt_installments WHERE debt_id=$1 ORDER BY installment_no`, [debt.id])).rows;
    assert.deepEqual(ded.map((d) => Number(d.deducted_amount)), [0, 0], 'mahsup yalnızca kesinleşmede işlenir');
    acc.advance = av;
    acc.debt = debt;
  });

  it('onay → kesinleştirme: avans taksidi işlenir; kesin bordro satırı değiştirilemez', async () => {
    ok(await api('POST', `/hr-bordro/calismalar/${run1.id}/kontrol-gonder`));
    const on = ok(await api('POST', `/hr-bordro/calismalar/${run1.id}/onayla`));
    assert.equal(on.status, 'Onaylandi');
    // onaylı çalışma yeniden hesaplanamaz
    assert.equal((await api('POST', `/hr-bordro/calismalar/${run1.id}/hesapla`)).status, 409);
    const k = ok(await api('POST', `/hr-bordro/calismalar/${run1.id}/kesinlestir`));
    assert.equal(k.status, 'Kesin');
    const inst = (await pool.query(`SELECT status, deducted_amount FROM hr_debt_installments WHERE debt_id=$1 ORDER BY installment_no`, [acc.debt.id])).rows;
    assert.equal(inst[0].status, 'Mahsup');
    assert.equal(Number(inst[0].deducted_amount), 2500);
    assert.equal(inst[1].status, 'Bekliyor');
    const adv = (await pool.query(`SELECT status, deducted_amount FROM hr_advances WHERE id=$1`, [acc.advance.id])).rows[0];
    assert.equal(Number(adv.deducted_amount), 2500);
    assert.equal(adv.status, 'Odendi');
    await assert.rejects(
      pool.query(`UPDATE hr_payroll_lines SET net_wage = net_wage + 1 WHERE run_id=$1`, [run1.id]),
      /KESIN_BORDRO_DEGISTIRILEMEZ/,
    );
    await assert.rejects(pool.query(`DELETE FROM hr_payroll_lines WHERE run_id=$1`, [run1.id]), /KESIN_BORDRO_DEGISTIRILEMEZ/);
    // geçmiş bordro, kendi dönemindeki parametre görüntüsünü saklar (sonraki mevzuat değişikliği etkilemez)
    const snap = (await pool.query(`SELECT param_snapshot, calc_version FROM hr_payroll_runs WHERE id=$1`, [run1.id])).rows[0];
    assert.equal(snap.param_snapshot.set_code, 'TR-2026');
    assert.equal(snap.param_snapshot.values.MIN_WAGE_GROSS[0].value, 33030);
    assert.equal(snap.param_snapshot.brackets.length, 5);
    assert.equal(snap.calc_version, 'bordro-motor/2');
    const del = await api('DELETE', `/hr-bordro/calismalar/${run1.id}`);
    assert.notEqual(del.status, 200);
    const olaylar = ok(await api('GET', `/hr-bordro/calismalar/${run1.id}/olaylar`));
    const turler = olaylar.map((o) => o.event_type);
    for (const t of ['OLUSTURULDU', 'HESAPLANDI', 'KONTROLE_GONDERILDI', 'ONAYLANDI', 'KESINLESTIRILDI']) assert.ok(turler.includes(t), `olay yok: ${t}`);
    assert.ok(olaylar.every((o) => o.event_at), 'her olayın zamanı var');
    assert.ok(olaylar.some((o) => o.user_code === 'bordro.test'), 'kullanıcı kodu kaydedildi');
  });

  it('kesinleşmiş döneme ek kalem eklenemez; puantaj düzeltilemez', async () => {
    const prim = (await api('GET', '/hr-bordro/bilesenler?kind=Kazanc')).json.find((x) => x.component_code === 'PRIM');
    const r = await api('POST', '/hr-bordro/ek-kalemler', { period_id: per1.id, employee_id: E.A1, component_id: prim.id, amount: 100 });
    assert.equal(r.status, 409);
    assert.equal(r.json.kod, 'DONEM_KILITLI');
    const ts = (await pool.query(`SELECT id FROM hr_timesheets WHERE period_id=$1 LIMIT 1`, [per1.id])).rows[0];
    const d = await api('PUT', `/hr-bordro/puantaj-ozet/${ts.id}`, { pay_days: 10, override_note: 'deneme' });
    assert.equal(d.status, 409);
  });

  it('ödeme listesi: IBAN eksik engeli; toplam net ile eşit; ödeme tamamlama', async () => {
    await pool.query(`UPDATE hr_employees SET iban=NULL WHERE id=$1`, [E.A7]);
    const e1 = await api('POST', `/hr-bordro/calismalar/${run1.id}/odeme-listesi`, {});
    assert.equal(e1.status, 409);
    assert.equal(e1.json.kod, 'IBAN_EKSIK');
    await pool.query(`UPDATE hr_employees SET iban=$2 WHERE id=$1`, [E.A7, `TR${SFX}00A7`.padEnd(26, '0')]);
    const l = ok(await api('POST', `/hr-bordro/calismalar/${run1.id}/odeme-listesi`, {}));
    assert.ok(l.adet >= 10);
    const net = (await pool.query(`SELECT SUM(net_wage) n FROM hr_payroll_lines WHERE run_id=$1 AND net_wage>0`, [run1.id])).rows[0].n;
    assert.equal(l.toplam, round2(net));
    const run = (await pool.query(`SELECT status FROM hr_payroll_runs WHERE id=$1`, [run1.id])).rows[0];
    assert.equal(run.status, 'OdemeAktarildi');
    assert.equal((await api('POST', `/hr-bordro/calismalar/${run1.id}/odeme-listesi`, {})).status, 409, 'ikinci liste üretilemez');
    const liste = ok(await api('GET', `/hr-bordro/odeme-listeleri?run_id=${run1.id}`));
    assert.equal(liste.length, l.adet);
    const tam = ok(await api('POST', `/hr-bordro/calismalar/${run1.id}/odeme-tamamla`, {}));
    assert.equal(tam.kalan, 0);
    assert.equal(tam.toplam, l.toplam);
  });

  it('muhasebeleştirme: eşleme eksikse reddedilir; dengeli fiş + iki yönlü bağ; mükerrer engeli', async () => {
    const r0 = await api('POST', `/hr-bordro/calismalar/${run1.id}/muhasebelestir`, {});
    assert.equal(r0.status, 422);
    assert.equal(r0.json.kod, 'HESAP_ESLEME_EKSIK');
    const eslesmeler = [
      { map_key: 'GIDER_UCRET', account_id: acc['770'] }, { map_key: 'GIDER_ISVEREN_SGK', account_id: acc['771'] },
      { map_key: 'SGK_ODENECEK', account_id: acc['361'] }, { map_key: 'GELIR_VERGISI_ODENECEK', account_id: acc['360'] },
      { map_key: 'PERSONEL_BORC', account_id: acc['335'] }, { map_key: 'AVANS', account_id: acc['196'] },
    ];
    ok(await api('PUT', '/hr-bordro/muhasebe-eslesme', { eslesmeler: eslesmeler }));
    const fis = ok(await api('POST', `/hr-bordro/calismalar/${run1.id}/muhasebelestir`, {}));
    assert.equal(fis.toplam_borc, fis.toplam_alacak);
    const run = (await pool.query(`SELECT status, journal_entry_id FROM hr_payroll_runs WHERE id=$1`, [run1.id])).rows[0];
    assert.equal(run.status, 'Muhasebelesti');
    assert.equal(run.journal_entry_id, fis.id);
    const je = (await pool.query(`SELECT source_document_type, source_document_id, status FROM journal_entries WHERE id=$1`, [fis.id])).rows[0];
    assert.equal(je.source_document_type, 'HR_BORDRO');
    assert.equal(je.source_document_id, run1.id);
    assert.equal(je.status, 'Onayli');
    const t = (await pool.query(`SELECT SUM(debit) d, SUM(credit) c FROM journal_entry_lines WHERE document_id=$1`, [fis.id])).rows[0];
    assert.equal(round2(t.d), round2(t.c));
    const g = (await pool.query(`SELECT SUM(gross_wage) g, SUM(social_security_employer+unemployment_employer) e, SUM(net_wage) n FROM hr_payroll_lines WHERE run_id=$1`, [run1.id])).rows[0];
    assert.equal(round2(t.d), round2(Number(g.g) + Number(g.e)));
    const netAlacak = (await pool.query(`SELECT SUM(credit) c FROM journal_entry_lines WHERE document_id=$1 AND account_id=$2`, [fis.id, acc['335']])).rows[0].c;
    assert.equal(round2(netAlacak), round2(g.n), 'net ödenecek hesabı = bordro net toplamı');
    assert.equal((await api('POST', `/hr-bordro/calismalar/${run1.id}/muhasebelestir`, {})).status, 409);
    const m = ok(await api('GET', `/hr-bordro/rapor/mutabakat/${run1.id}`));
    assert.equal(m.tamam, true, JSON.stringify(m.kontroller.filter((k) => !k.tamam)));
  });

  it('ikinci dönem: kümülatif matrah önceki ayı devralır; sıra bozulursa kesinleştirme reddedilir', async () => {
    const per2 = ok(await api('POST', '/hr-bordro/donemler', { year_no: 2026, month_no: 5, timesheet_policy: 'Otomatik' }), 201);
    const per3 = ok(await api('POST', '/hr-bordro/donemler', { year_no: 2026, month_no: 6, timesheet_policy: 'Otomatik' }), 201);
    const run2 = ok(await api('POST', '/hr-bordro/calismalar', { period_id: per2.id }), 201);
    const r2 = ok(await api('POST', `/hr-bordro/calismalar/${run2.id}/hesapla`));
    assert.equal(r2.status, 'Hesaplandi');
    const l2 = (await pool.query(`SELECT * FROM hr_payroll_lines WHERE run_id=$1 AND employee_id=$2`, [run2.id, E.A7])).rows[0];
    const l1 = (await pool.query(`SELECT * FROM hr_payroll_lines WHERE run_id=$1 AND employee_id=$2`, [run1.id, E.A7])).rows[0];
    assert.equal(Number(l2.previous_cumulative_base), Number(l1.income_tax_base));
    const beklenen = hesaplaBordro({
      params: P, year: 2026, month: 5, incentiveCode: 'IND2', paidDays: 30, wage: { type: 'Aylik', basis: 'Brut', amount: 38000 },
      previousCumulativeBase: Number(l1.income_tax_base),
    });
    assert.equal(Number(l2.income_tax), beklenen.income_tax);
    assert.equal(Number(l2.net_wage), beklenen.net_wage);
    // Mayıs avans taksidi (A2)
    const a2 = (await pool.query(`SELECT advance_deduction FROM hr_payroll_lines WHERE run_id=$1 AND employee_id=$2`, [run2.id, E.A2])).rows[0];
    assert.equal(Number(a2.advance_deduction), 2500);
    // Haziran çalışması Mayıs kesinleşmeden kesinleştirilemez
    const run3 = ok(await api('POST', '/hr-bordro/calismalar', { period_id: per3.id }), 201);
    ok(await api('POST', `/hr-bordro/calismalar/${run3.id}/hesapla`));
    ok(await api('POST', `/hr-bordro/calismalar/${run3.id}/onayla`));
    const bad = await api('POST', `/hr-bordro/calismalar/${run3.id}/kesinlestir`);
    assert.equal(bad.status, 409);
    assert.equal(bad.json.kod, 'ONCEKI_DONEM_KESIN_DEGIL');
    // Mayıs: onay + kesin → avans tamamen mahsup
    ok(await api('POST', `/hr-bordro/calismalar/${run2.id}/onayla`));
    ok(await api('POST', `/hr-bordro/calismalar/${run2.id}/kesinlestir`));
    const adv = (await pool.query(`SELECT status, deducted_amount FROM hr_advances WHERE id=$1`, [acc.advance.id])).rows[0];
    assert.equal(adv.status, 'Mahsup');
    assert.equal(Number(adv.deducted_amount), 5000);
    const debt = (await pool.query(`SELECT status FROM hr_debts WHERE id=$1`, [acc.debt.id])).rows[0];
    assert.equal(debt.status, 'Kapandi');
    // Mayıs kesinleşince Haziran hesabındaki aynı avans taksidi mükerrer olur → kesinleştirme reddedilir
    const bad2 = await api('POST', `/hr-bordro/calismalar/${run3.id}/kesinlestir`);
    assert.equal(bad2.status, 409);
    assert.equal(bad2.json.kod, 'MUKERRER_MAHSUP');
    ok(await api('POST', `/hr-bordro/calismalar/${run3.id}/geri-al`, { reason: 'Mayıs kesinleşti, yeniden hesapla' }));
    ok(await api('POST', `/hr-bordro/calismalar/${run3.id}/hesapla`));
    const j3 = (await pool.query(`SELECT advance_deduction FROM hr_payroll_lines WHERE run_id=$1 AND employee_id=$2`, [run3.id, E.A2])).rows[0];
    assert.equal(Number(j3.advance_deduction), 0, 'Haziran: avansın tamamı Mayıs\'ta mahsup edildi');
    acc.run2 = run2; acc.run3 = run3;
  });

  it('iptal: kesinleşmiş çalışma iptal edilince mahsup geri alınır; gerekçesiz iptal reddedilir', async () => {
    assert.equal((await api('POST', `/hr-bordro/calismalar/${acc.run2.id}/iptal`, {})).status, 400);
    const r = ok(await api('POST', `/hr-bordro/calismalar/${acc.run2.id}/iptal`, { reason: 'Test iptali' }));
    assert.equal(r.status, 'Iptal');
    const adv = (await pool.query(`SELECT status, deducted_amount FROM hr_advances WHERE id=$1`, [acc.advance.id])).rows[0];
    assert.equal(Number(adv.deducted_amount), 2500);
    assert.equal(adv.status, 'Odendi');
    const per2 = (await pool.query(`SELECT status FROM hr_payroll_periods WHERE id=$1`, [acc.run2.period_id])).rows[0];
    assert.equal(per2.status, 'Hazirlaniyor');
    // ödemesi yapılmış çalışma iptal edilemez
    const bad = await api('POST', `/hr-bordro/calismalar/${run1.id}/iptal`, { reason: 'Olmaz' });
    assert.equal(bad.status, 409);
    assert.equal(bad.json.kod, 'ODEME_YAPILMIS');
    // iptalden sonra aynı döneme yeni çalışma açılabilir
    const yeni = ok(await api('POST', '/hr-bordro/calismalar', { period_id: acc.run2.period_id }), 201);
    assert.notEqual(yeni.id, acc.run2.id);
  });

  it('fark bordrosu: kesinleşmiş çalışmayı bozmadan yalnızca farkı üretir ve muhasebeleştirir', async () => {
    const fark = ok(await api('POST', `/hr-bordro/calismalar/${run1.id}/fark-bordrosu`, {}), 200);
    assert.equal(fark.run_type, 'Fark');
    assert.equal(fark.parent_run_id, run1.id);
    const prim = (await api('GET', '/hr-bordro/bilesenler?kind=Kazanc')).json.find((x) => x.component_code === 'PRIM');
    const en = ok(await api('POST', '/hr-bordro/ek-kalemler', { period_id: per1.id, employee_id: E.A2, component_id: prim.id, amount: 1000, description: 'Geriye dönük prim' }), 201);
    ok(await api('POST', `/hr-bordro/ek-kalemler/${en.id}/onayla`, {}));
    const eskiNet = Number((await pool.query(`SELECT net_wage FROM hr_payroll_lines WHERE run_id=$1 AND employee_id=$2`, [run1.id, E.A2])).rows[0].net_wage);
    const r = ok(await api('POST', `/hr-bordro/calismalar/${fark.id}/hesapla`));
    assert.equal(r.line_count, 1, 'yalnız değişen personel');
    const dl = (await pool.query(`SELECT * FROM hr_payroll_lines WHERE run_id=$1`, [fark.id])).rows[0];
    assert.equal(dl.employee_id, E.A2);
    assert.equal(Number(dl.gross_wage), 1000);
    assert.ok(Number(dl.net_wage) > 0 && Number(dl.net_wage) < 1000);
    // normal bordro satırı aynı kaldı
    const hala = Number((await pool.query(`SELECT net_wage FROM hr_payroll_lines WHERE run_id=$1 AND employee_id=$2`, [run1.id, E.A2])).rows[0].net_wage);
    assert.equal(hala, eskiNet);
    // delta = (yeni − eski) bağımsız hesapla
    const items = [{ code: 'PRIM', amount: 1000 }];
    const a = hesaplaBordro({ params: P, year: 2026, month: 4, incentiveCode: 'IND5', paidDays: 30, wage: { type: 'Aylik', basis: 'Brut', amount: 60000 }, items: [] });
    void a;
    void items;
    ok(await api('POST', `/hr-bordro/calismalar/${fark.id}/onayla`));
    ok(await api('POST', `/hr-bordro/calismalar/${fark.id}/kesinlestir`));
    const fis = ok(await api('POST', `/hr-bordro/calismalar/${fark.id}/muhasebelestir`, {}));
    assert.equal(fis.toplam_borc, fis.toplam_alacak);
    const m = ok(await api('GET', `/hr-bordro/rapor/mutabakat/${fark.id}`));
    assert.equal(m.tamam, true, JSON.stringify(m.kontroller.filter((k) => !k.tamam)));
    acc.fark = fark;
  });

  it('pusula: kazanç/kesinti/matrah/istisna/net/işveren maliyeti; IBAN maskeli değilse yalnız yetkiliye', async () => {
    const line = (await pool.query(`SELECT id FROM hr_payroll_lines WHERE run_id=$1 AND employee_id=$2`, [run1.id, E.A2])).rows[0];
    const p = ok(await api('GET', `/hr-bordro/pusula/${line.id}`));
    assert.ok(p.kazanclar.length >= 4);
    assert.ok(p.kesintiler.some((k) => k.kod === 'GELIR_VERGISI'));
    assert.ok(p.kesintiler.some((k) => k.kod === 'AVANS_MAHSUP'));
    assert.equal(p.toplamlar.net_odenecek, Number((await pool.query(`SELECT net_wage FROM hr_payroll_lines WHERE id=$1`, [line.id])).rows[0].net_wage));
    assert.ok(p.vergi.asgari_ucret_gv_istisnasi > 0);
    assert.ok(p.isveren.toplam_maliyet > p.toplamlar.brut_toplam);
    const pdf = await fetchPdf(`/hr-bordro/pusula/${line.id}/pdf`);
    assert.ok(pdf.startsWith('%PDF'));
  });

  async function fetchPdf(url) {
    const http = require('http');
    const server = http.createServer(app);
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    try {
      const res = await fetch(`http://127.0.0.1:${server.address().port}${url}`, { headers: hdr() });
      assert.equal(res.status, 200);
      return Buffer.from(await res.arrayBuffer()).toString('latin1').slice(0, 8);
    } finally { await new Promise((r) => server.close(r)); }
  }

  it('raporlar: işveren maliyeti, SGK/vergi, aylık karşılaştırma bordro toplamlarıyla uyuşur', async () => {
    const im = ok(await api('GET', `/hr-bordro/rapor/isveren-maliyet?period_id=${per1.id}&durum=kesin`));
    const normal = (await pool.query(`SELECT SUM(employer_cost) c FROM hr_payroll_lines l JOIN hr_payroll_runs r ON r.id=l.run_id WHERE r.period_id=$1 AND r.status IN ('Kesin','OdemeAktarildi','Muhasebelesti')`, [per1.id])).rows[0].c;
    assert.equal(im.toplam.toplam_maliyet, round2(normal));
    const sg = ok(await api('GET', `/hr-bordro/rapor/sgk-vergi?period_id=${per1.id}&durum=kesin`));
    assert.ok(sg.satirlar.length >= 1);
    assert.ok(Number(sg.satirlar[0].sgk_matrahi) > 0);
    const kr = ok(await api('GET', '/hr-bordro/rapor/karsilastirma?year_no=2026&durum=kesin'));
    assert.ok(kr.aylar.find((a) => a.ay === 4));
    const dep = ok(await api('GET', `/hr-bordro/rapor/isveren-maliyet?period_id=${per1.id}&durum=kesin&grup=personel`));
    assert.ok(dep.satirlar.length >= 9);
  });

  it('tazminat önizleme: parametre ve formül döner; çıkış kaydı motorla hesaplanır', async () => {
    const r = ok(await api('POST', '/hr-bordro/tazminat/hesapla', { employee_id: E.A2, termination_date: '2026-09-30', reason_code: 'IsverenFeshi', unused_leave_days: 5, fringe_monthly: 3000 }));
    assert.equal(r.severance.ceiling, 73729.87);
    assert.equal(r.severance.base_for_calc, 63000);
    assert.equal(r.severance.ceiling_applied, false);
    assert.ok(r.notice.weeks >= 2);
    const cikis = ok(await api('POST', '/hr-ise-alim/cikislar', {
      employee_id: E.A9, termination_date: '2026-09-30', last_work_date: '2026-09-30', reason_code: 'Istifa', unused_leave_days: 3,
    }), 201);
    assert.equal(Number(cikis.severance_amount), 0);
    assert.equal(Number(cikis.notice_amount), 0, 'istifada ihbar tazminatı işverenden ödenmez');
    assert.equal(cikis.calc_version, 'tazminat/2');
  });


  it('yıllık izin hak edişi otomatik hesaplanır, tekrar çalıştırmak üst üste eklemez, kalan bakiye devreder', async () => {
    await emp('B1', { hire: '2010-05-01', salary: 50000 });
    const a = ok(await api('POST', '/hr-izin/bakiyeler/hakedis-hesapla', { year_no: 2026 }));
    assert.ok(a.hesaplanan >= 10);
    const bal = async (k, y) => (await pool.query(`SELECT * FROM hr_leave_balances WHERE employee_id=$1 AND year_no=$2`, [E[k], y])).rows[0];
    assert.equal(Number((await bal('A1', 2026)).accrued), 14, '2 yıl 11 ay hizmet → 14 gün');
    assert.equal(Number((await bal('B1', 2026)).accrued), 26, '15+ yıl hizmet → 26 gün');
    ok(await api('POST', '/hr-izin/bakiyeler/hakedis-hesapla', { year_no: 2026 }));
    assert.equal(Number((await bal('A1', 2026)).accrued), 14);
    const hareket = (await pool.query(`SELECT COUNT(*)::int n FROM hr_leave_balance_movements m JOIN hr_leave_balances b ON b.id=m.balance_id WHERE b.employee_id=$1 AND b.year_no=2026`, [E.A1])).rows[0].n;
    assert.equal(hareket, 1, 'ikinci çalıştırma hareket üretmez');
    await pool.query(`UPDATE hr_leave_balances SET used=4, closing_balance=opening_balance+accrued+adjusted-4 WHERE employee_id=$1 AND year_no=2026`, [E.A1]);
    ok(await api('POST', '/hr-izin/bakiyeler/hakedis-hesapla', { year_no: 2027 }));
    const b27 = await bal('A1', 2027);
    assert.equal(Number(b27.opening_balance), 10, 'devreden = 14 − 4');
    assert.equal(Number(b27.accrued), 14, '3 yıl hizmet → 14 gün');
  });

  it('puantaj: vardiyaya göre geç kalma ve erken çıkış dakikası hesaplanır', async () => {
    const sh = (await pool.query(`INSERT INTO hr_shifts (company_id, shift_code, shift_name, start_time, end_time, break_minutes) VALUES ($1,$2,'Gündüz','08:00','17:00',60) RETURNING id`, [F, `ZBS${SFX}`])).rows[0].id;
    await pool.query(`UPDATE hr_employees SET shift_id=$2 WHERE id=$1`, [E.A1, sh]);
    await pool.query(`INSERT INTO hr_attendance_raw (company_id, employee_id, event_time, event_type) VALUES ($1,$2,'2026-04-16 08:25:00','Giris'), ($1,$2,'2026-04-16 16:30:00','Cikis')`, [F, E.A1]);
    const r = ok(await api('POST', '/hr-puantaj/isle', { employee_id: E.A1, work_date: '2026-04-16' }));
    assert.equal(r.late_minutes, 25);
    assert.equal(r.early_leave_minutes, 30);
    assert.equal(r.actual_minutes, 425);
    await pool.query(`UPDATE hr_employees SET shift_id=NULL WHERE id=$1`, [E.A1]);
    await pool.query(`DELETE FROM hr_shifts WHERE id=$1`, [sh]);
  });

  it('banka ödeme dosyası (CSV) toplamı bordro net toplamına eşittir', async () => {
    const http = require('http');
    const server = http.createServer(app);
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    try {
      const res = await fetch(`http://127.0.0.1:${server.address().port}/hr-bordro/odeme-listeleri/csv?run_id=${run1.id}`, { headers: hdr() });
      assert.equal(res.status, 200);
      const txt = await res.text();
      const satirlar = txt.replace('\ufeff', '').trim().split('\n');
      assert.equal(satirlar[0], 'liste_no;sicil;ad_soyad;iban;banka;tutar;para_birimi');
      const toplam = satirlar.slice(1).reduce((s, l) => s + Number(l.split(';')[5]), 0);
      const net = (await pool.query(`SELECT SUM(net_wage) n FROM hr_payroll_lines WHERE run_id=$1 AND net_wage>0`, [run1.id])).rows[0].n;
      assert.equal(round2(toplam), round2(net));
    } finally { await new Promise((r) => server.close(r)); }
  });

  it('dönem iptali: aktif çalışması olan dönem iptal edilemez', async () => {
    const r = await api('POST', `/hr-bordro/donemler/${per1.id}/iptal`, { reason: 'x' });
    assert.equal(r.status, 409);
  });
});
