/**
 * Puantaj özeti (saf hesap) + mevzuat parametre setinin veritabanı doğrulaması.
 */
const { describe, it, after } = require('node:test');
const assert = require('node:assert/strict');
const { hesaplaOzet } = require('../src/services/bordro/puantajService');
const { VALUES_2026, BRACKETS_2026 } = require('./helpers/bordroParam2026');
const { request, createApp } = require('./helpers/app');
const { dogrula } = require('../src/services/bordro/parametreDogrula');
const { loadParamContext } = require('../src/services/bordro/parametre');
require('./helpers/testVeriTemizligi').kur();

const DOGRULANMAMIS_BEKLENEN = ['ICRA_MAX_RATIO'];

const period = { start_date: '2026-04-01', end_date: '2026-04-30' };
const emp = { hire_date: '2020-01-01', termination_date: null };
const att = (rows) => new Map(rows.map((r) => [r.d, { planned_minutes: 480, actual_minutes: 480, late_minutes: 0, early_leave_minutes: 0, overtime_minutes: 0, overtime_approved_minutes: 0, status: 'Hesaplandi', ...r }]));

describe('puantaj özeti hesabı', () => {
  it('PDKS modunda iş gününde kayıt yoksa engelleyici uyarı üretir; istisna modunda yoktur', () => {
    const a = hesaplaOzet({ emp, period, calendar: null, holidays: new Set(), attendance: new Map(), leaves: [], mode: 'PDKS' });
    assert.ok(a.anomalies.some((x) => x.code === 'EKSIK_KAYIT' && x.blocking));
    const b = hesaplaOzet({ emp, period, calendar: null, holidays: new Set(), attendance: new Map(), leaves: [], mode: 'Istisna' });
    assert.equal(b.anomalies.length, 0);
    assert.equal(b.pay_days, 30);
    assert.equal(b.plan_work_days, 22);
  });

  it('onaylanmamış izin engelleyicidir; onaylı ücretsiz izin takvim günü olarak düşer', () => {
    const bekleyen = hesaplaOzet({ emp, period, calendar: null, holidays: new Set(), attendance: new Map(), mode: 'Istisna',
      leaves: [{ start_date: '2026-04-06', end_date: '2026-04-07', status: 'Gonderildi', payroll_category: 'Ucretsiz' }] });
    assert.ok(bekleyen.anomalies.some((x) => x.code === 'IZIN_ONAY_BEKLIYOR' && x.blocking));
    // 3-9 Nisan (Cuma–Perşembe): hafta sonu dahil 7 takvim günü
    const onayli = hesaplaOzet({ emp, period, calendar: null, holidays: new Set(), attendance: new Map(), mode: 'Istisna',
      leaves: [{ start_date: '2026-04-03', end_date: '2026-04-09', status: 'Onaylandi', payroll_category: 'Ucretsiz' }] });
    assert.equal(onayli.unpaid_leave_days, 7);
    assert.equal(onayli.pay_days, 23);
  });

  it('ücretli izin ücreti düşürmez; rapor günleri bordro gününü azaltır', () => {
    const r = hesaplaOzet({ emp, period, calendar: null, holidays: new Set(), attendance: new Map(), mode: 'Istisna',
      leaves: [{ start_date: '2026-04-06', end_date: '2026-04-10', status: 'Onaylandi', payroll_category: 'Ucretli' },
        { start_date: '2026-04-13', end_date: '2026-04-15', status: 'Onaylandi', payroll_category: 'Rapor' }] });
    assert.equal(r.paid_leave_days, 5);
    assert.equal(r.sick_days, 3);
    assert.equal(r.pay_days, 27);
  });

  it('devamsızlık hafta tatili ücretini de düşürür; aynı haftada iki gün tek hafta tatili kaybı', () => {
    const r = hesaplaOzet({ emp, period, calendar: null, holidays: new Set(), mode: 'Istisna', leaves: [],
      attendance: att([{ d: '2026-04-14', actual_minutes: 0 }, { d: '2026-04-15', actual_minutes: 0 }, { d: '2026-04-22', actual_minutes: 0 }]) });
    assert.equal(r.absence_days, 3);
    assert.equal(r.pay_days, 30 - 3 - 2);
  });

  it('onaysız fazla mesai ödenmez; onaylı kısmı ve tatil/hafta tatili çalışması ayrı sayılır', () => {
    const r = hesaplaOzet({ emp, period, calendar: null, holidays: new Set(['2026-04-23']), mode: 'Istisna', leaves: [],
      attendance: att([
        { d: '2026-04-15', actual_minutes: 700, overtime_minutes: 220, overtime_approved_minutes: 100 },
        { d: '2026-04-05', planned_minutes: 0, actual_minutes: 480, overtime_minutes: 480, overtime_approved_minutes: 480 },
        { d: '2026-04-23', planned_minutes: 0, actual_minutes: 300, overtime_minutes: 300, overtime_approved_minutes: 0 },
        { d: '2026-04-12', planned_minutes: 0, actual_minutes: 300, overtime_minutes: 300, overtime_approved_minutes: 300 },
      ]) });
    assert.equal(r.overtime_minutes, 100);
    assert.equal(r.overtime_unapproved_minutes, 120 + 300);
    assert.equal(r.weekly_rest_work_days, 2);
    assert.equal(r.holiday_work_days, 0);
    assert.ok(r.anomalies.some((a) => a.code === 'TATIL_CALISMA_ONAYSIZ'));
  });

  it('cumartesi (5 günlük takvim) çalışması fazla çalışma sayılır, hafta tatili değildir', () => {
    const r = hesaplaOzet({ emp, period, calendar: { work_days_per_week: 5 }, holidays: new Set(), mode: 'Istisna', leaves: [],
      attendance: att([{ d: '2026-04-04', planned_minutes: 0, actual_minutes: 240, overtime_minutes: 240, overtime_approved_minutes: 240 }]) });
    assert.equal(r.overtime_minutes, 240);
    assert.equal(r.weekly_rest_work_days, 0);
  });

  it('işe giriş ve çıkış ay içinde: bordro günü takvim günü; ay boyu çalışan 30 gün', () => {
    const yeni = hesaplaOzet({ emp: { hire_date: '2026-04-11', termination_date: null }, period, calendar: null, holidays: new Set(), attendance: new Map(), leaves: [], mode: 'Istisna' });
    assert.equal(yeni.pay_days, 20);
    const ayrilan = hesaplaOzet({ emp: { hire_date: '2020-01-01', termination_date: '2026-04-12' }, period, calendar: null, holidays: new Set(), attendance: new Map(), leaves: [], mode: 'Istisna' });
    assert.equal(ayrilan.pay_days, 12);
    const subat = hesaplaOzet({ emp, period: { start_date: '2026-02-01', end_date: '2026-02-28' }, calendar: null, holidays: new Set(), attendance: new Map(), leaves: [], mode: 'Istisna' });
    assert.equal(subat.pay_days, 30, 'şubatta tam ay 30 gün');
    const otuzbir = hesaplaOzet({ emp, period: { start_date: '2026-05-01', end_date: '2026-05-31' }, calendar: null, holidays: new Set(), attendance: new Map(), leaves: [], mode: 'Istisna' });
    assert.equal(otuzbir.pay_days, 30);
    assert.equal(hesaplaOzet({ emp: { hire_date: '2026-06-01' }, period, calendar: null, holidays: new Set(), attendance: new Map(), leaves: [], mode: 'Istisna' }), null);
  });
});

describe('mevzuat parametre seti (veritabanı)', () => {
  let app; let pool;
  const temizlik = [];
  ({ app, pool } = createApp());
  after(async () => {
    for (const id of temizlik) {
      await pool.query(`DELETE FROM hr_payroll_runs WHERE param_set_id=$1`, [id]).catch(() => null);
      await pool.query(`DELETE FROM hr_payroll_periods WHERE param_set_id=$1`, [id]).catch(() => null);
      await pool.query(`DELETE FROM hr_payroll_param_sets WHERE id=$1`, [id]).catch(() => null);
    }
  });

  it('TR-2026 seti doğrulamadan geçer; DB değerleri resmî 2026 sabitleriyle aynı', async () => {
    const set = (await pool.query(`SELECT * FROM hr_payroll_param_sets WHERE country_code='TR' AND set_code='TR-2026'`)).rows[0];
    assert.ok(set);
    assert.equal(set.status, 'Onayli');
    assert.equal(String(set.effective_from).slice(0, 10), '2026-01-01');
    const vals = (await pool.query(`SELECT * FROM hr_payroll_param_values WHERE param_set_id=$1`, [set.id])).rows;
    const br = (await pool.query(`SELECT * FROM hr_payroll_tax_brackets WHERE param_set_id=$1 ORDER BY line_no`, [set.id])).rows;
    const k = dogrula({ values: vals, brackets: br });
    assert.equal(k.gecerli, true, JSON.stringify(k.hatalar));
    const ctx = await loadParamContext(pool, { countryCode: 'TR', onDate: '2026-09-30' });
    assert.equal(ctx.setCode, 'TR-2026');
    for (const [key, v] of Object.entries(VALUES_2026)) {
      if (key === 'MEAL_EXEMPT_DAILY_SGK') continue;
      assert.equal(ctx.value(key, '2026-09-30'), v, key);
    }
    assert.equal(ctx.value('MEAL_EXEMPT_DAILY_SGK', '2026-09-30'), 300);
    assert.throws(() => ctx.value('MEAL_EXEMPT_DAILY_SGK', '2026-03-31'), /bulunamadı/);
    assert.equal(ctx.value('SEVERANCE_CEILING', '2026-06-30'), 64948.77);
    assert.equal(ctx.value('SEVERANCE_CEILING', '2026-07-01'), 73729.87);
    assert.deepEqual(ctx.brackets.map((b) => [b.up_to_amount, b.rate]), BRACKETS_2026.map((b) => [b.up_to_amount, b.rate]));
  });

  it('her parametre kaynak etiketi taşır; doğrulanan satırda URL + tarih var, doğrulanamayan açıkça işaretli', async () => {
    const set = (await pool.query(`SELECT id FROM hr_payroll_param_sets WHERE set_code='TR-2026'`)).rows[0];
    const vals = (await pool.query(
      `SELECT param_key, source_ref, source_url, verified_at, verification_status FROM hr_payroll_param_values WHERE param_set_id=$1`, [set.id],
    )).rows;
    assert.ok(vals.length >= 23);
    assert.ok(vals.every((v) => /^\[(RESMI|IKINCIL|KANUN|IÇTIHAT)\]/.test(v.source_ref || '')), 'kaynak etiketi eksik');
    for (const v of vals.filter((x) => x.verification_status === 'Dogrulandi')) {
      assert.ok(v.verified_at, `${v.param_key}: doğrulandı ama tarih yok`);
    }
    for (const k of ['SGDP_EMPLOYEE_RATE', 'SGDP_EMPLOYER_RATE', 'SEVERANCE_CEILING', 'OVERTIME_MULTIPLIER', 'MONTHLY_HOURS_DIVISOR',
      'SGK_INCENTIVE_POINTS_IND2', 'SGK_INCENTIVE_POINTS_IND5']) {
      for (const v of vals.filter((x) => x.param_key === k)) {
        assert.equal(v.verification_status, 'Dogrulandi', k);
        assert.match(v.source_url || '', /^https:\/\//, `${k}: kaynak URL yok`);
      }
    }
    const dogrulanmamis = vals.filter((v) => v.verification_status !== 'Dogrulandi').map((v) => v.param_key).sort();
    assert.deepEqual(dogrulanmamis, DOGRULANMAMIS_BEKLENEN);
    assert.ok(vals.filter((v) => v.verification_status !== 'Dogrulandi').every((v) => !v.verified_at), 'doğrulanmamış satıra tarih girilmemeli');
  });

  it('boş veya taslak set hiçbir zaman seçilmez; sonraki tarihli boş set 2026 hesabını bozmaz', async () => {
    const ins = (await pool.query(
      `INSERT INTO hr_payroll_param_sets (country_code, set_code, set_name, effective_from, status) VALUES ('TR',$1,'boş test seti',DATE '2026-10-01','Onayli') RETURNING id`, [`ZZ-BOS-${Date.now()}`],
    )).rows[0].id;
    temizlik.push(ins);
    const ctx = await loadParamContext(pool, { countryCode: 'TR', onDate: '2026-11-30' });
    assert.equal(ctx.setCode, 'TR-2026');
    await pool.query(`INSERT INTO hr_payroll_param_values (param_set_id, param_key, param_value) VALUES ($1,'MIN_WAGE_GROSS',1)`, [ins]);
    await pool.query(`UPDATE hr_payroll_param_sets SET status='Taslak' WHERE id=$1`, [ins]);
    assert.equal((await loadParamContext(pool, { countryCode: 'TR', onDate: '2026-11-30' })).setCode, 'TR-2026');
    await assert.rejects(loadParamContext(pool, { countryCode: 'XX', onDate: '2026-11-30' }), /parametre seti yok/);
  });

  it('yeni sürüm kopyalanır (Taslak); eksik anahtar/çakışma onayı engeller; kullanılan set değiştirilemez', async () => {
    const src = (await pool.query(`SELECT id FROM hr_payroll_param_sets WHERE set_code='TR-2026'`)).rows[0].id;
    const kod = `ZZ-T-${Date.now()}`;
    const kopya = await request(app, 'POST', `/hr-bordro/parametreler/${src}/kopyala`, { body: { set_code: kod, set_name: 'Test sürüm', effective_from: '2026-01-01', effective_to: '2026-12-31' } });
    assert.equal(kopya.status, 201, kopya.text);
    temizlik.push(kopya.json.id);
    assert.equal(kopya.json.status, 'Taslak');
    assert.equal(kopya.json.param_values.length >= 22, true);
    // 2026'da onaylı TR-2026 ile çakıştığı için onay reddedilir
    const cak = await request(app, 'POST', `/hr-bordro/parametreler/${kopya.json.id}/onayla`, { body: {} });
    assert.equal(cak.status, 409);
    assert.equal(cak.json.kod, 'PARAM_CAKISMA');
    // eksik anahtar
    await pool.query(`DELETE FROM hr_payroll_param_values WHERE param_set_id=$1 AND param_key='STAMP_TAX_RATE'`, [kopya.json.id]);
    await pool.query(`UPDATE hr_payroll_param_sets SET effective_from='2027-01-01', effective_to='2027-12-31' WHERE id=$1`, [kopya.json.id]);
    const eksik = await request(app, 'POST', `/hr-bordro/parametreler/${kopya.json.id}/onayla`, { body: {} });
    assert.equal(eksik.status, 422);
    assert.equal(eksik.json.kod, 'PARAM_DOGRULAMA');
    assert.match(JSON.stringify(eksik.json.detay), /STAMP_TAX_RATE/);
    await pool.query(`INSERT INTO hr_payroll_param_values (param_set_id, param_key, param_value, source_ref) VALUES ($1,'STAMP_TAX_RATE',0.00759,'[RESMI] test')`, [kopya.json.id]);
    const ok = await request(app, 'POST', `/hr-bordro/parametreler/${kopya.json.id}/onayla`, { body: {} });
    assert.equal(ok.status, 200, ok.text);
    assert.equal(ok.json.status, 'Onayli');
    // kesinleşmiş bordroda kullanılan set değiştirilemez
    const f = (await pool.query(`SELECT id FROM companies ORDER BY id LIMIT 1`)).rows[0].id;
    const per = (await pool.query(`INSERT INTO hr_payroll_periods (company_id, period_code, year_no, month_no, start_date, end_date, status, param_set_id) VALUES ($1,$2,2027,1,'2027-01-01','2027-01-31','Kesin',$3) RETURNING id`, [f, `ZZ${Date.now() % 100000}`, kopya.json.id])).rows[0].id;
    await pool.query(`INSERT INTO hr_payroll_runs (company_id, period_id, run_no, status, param_set_id) VALUES ($1,$2,$3,'Kesin',$4)`, [f, per, `ZZR${Date.now() % 100000}`, kopya.json.id]);
    const put = await request(app, 'PUT', `/hr-bordro/parametreler/${kopya.json.id}`, { body: { set_name: 'değiştirildi' } });
    assert.equal(put.status, 409);
    assert.equal(put.json.kod, 'PARAM_KULLANIMDA');
  });
});
