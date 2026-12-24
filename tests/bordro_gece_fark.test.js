/**
 * Gece çalışması otomatik hesabı (4857 md.69: 20:00–06:00) ve kesinleşen fark bordrosunun sonraki aylara
 * kümülatif vergi etkisi. Sentetik firma/personel; her çalıştırma kendi verisini kurar ve siler.
 */
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const { request, createApp } = require('./helpers/app');
const { params2026 } = require('./helpers/bordroParam2026');
const { hesaplaBordro } = require('../src/services/bordro/motor');
const { round2 } = require('../src/services/bordro/yuvarla');
const { geceDakikasi, gunlukGeceDakikasi } = require('../src/services/bordro/geceCalisma');
require('./helpers/testVeriTemizligi').kur();

const SFX = crypto.randomBytes(3).toString('hex').toUpperCase();
const t = (s) => new Date(s);

describe('Gece dakikası (4857 md.69, 20:00–06:00)', () => {
  it('gece vardiyası, gündüz, akşam kısmi ve sabah kısmi aralıklar', () => {
    assert.equal(geceDakikasi(t('2026-04-06T22:00:00'), t('2026-04-07T06:00:00')), 480);
    assert.equal(geceDakikasi(t('2026-04-06T08:00:00'), t('2026-04-06T17:00:00')), 0);
    assert.equal(geceDakikasi(t('2026-04-06T14:00:00'), t('2026-04-06T23:00:00')), 180);
    assert.equal(geceDakikasi(t('2026-04-06T04:00:00'), t('2026-04-06T12:00:00')), 120);
    assert.equal(geceDakikasi(t('2026-04-06T18:00:00'), t('2026-04-07T08:00:00')), 600);
  });

  it('gün atlayan ve çok günlü aralıklar; ters/boş girdi sıfır', () => {
    assert.equal(geceDakikasi(t('2026-04-06T19:00:00'), t('2026-04-08T07:00:00')), 2 * 600);
    assert.equal(geceDakikasi(t('2026-04-07T06:00:00'), t('2026-04-06T22:00:00')), 0);
    assert.equal(geceDakikasi('geçersiz', t('2026-04-06T22:00:00')), 0);
    assert.equal(gunlukGeceDakikasi({ giris: null, cikis: null, actualMinutes: 0 }), 0);
  });

  it('günlük gece dakikası fiili çalışmayı aşamaz (ara dinlenme düşülmüş)', () => {
    assert.equal(gunlukGeceDakikasi({ giris: t('2026-04-06T22:00:00'), cikis: t('2026-04-07T06:00:00'), actualMinutes: 420 }), 420);
    assert.equal(gunlukGeceDakikasi({ giris: t('2026-04-06T14:00:00'), cikis: t('2026-04-06T23:00:00'), actualMinutes: 480 }), 180);
  });
});

describe('Gece primi ve fark bordrosu ileri etkisi (sentetik firma)', () => {
  let app;
  let pool;
  let F;
  const E = {};
  const hdr = () => ({ 'X-Firma-Id': String(F), 'x-kullanici-kodu': 'bordro.test' });
  const api = (m, u, body) => request(app, m, u, { body, headers: hdr() });
  const ok = (r, st = 200) => { assert.equal(r.status, st, `${r.status} ${r.text.slice(0, 400)}`); return r.json; };
  const P = params2026();
  const acc = {};

  async function emp(kod, salary) {
    const r = await pool.query(
      `INSERT INTO hr_employees (company_id, employee_no, first_name, last_name, hire_date, iban, bank_name, insured_type, cost_center_code, plant_id)
       VALUES ($1,$2,$3,'Personel','2024-01-01',$4,'Test Banka','Normal','CC-TEST',$5) RETURNING id`,
      [F, `GF${SFX}-${kod}`, `Sentetik${kod}`, `TR${SFX}${kod}`.padEnd(26, '0'), acc.plant],
    );
    E[kod] = r.rows[0].id;
    await pool.query(
      `INSERT INTO hr_employee_salaries (employee_id, company_id, effective_from, wage_type, wage_basis, gross_amount) VALUES ($1,$2,'2020-01-01','Aylik','Brut',$3)`,
      [E[kod], F, salary],
    );
  }

  async function calis(periodId) {
    const run = ok(await api('POST', '/hr-bordro/calismalar', { period_id: periodId }), 201);
    ok(await api('POST', `/hr-bordro/calismalar/${run.id}/hesapla`));
    ok(await api('POST', `/hr-bordro/calismalar/${run.id}/onayla`));
    return run;
  }

  before(async () => {
    ({ app, pool } = createApp());
    F = (await pool.query(`INSERT INTO companies (company_code, company_name) VALUES ($1,$2) RETURNING id`, [`GF${SFX}`, `Sentetik Gece Fark ${SFX}`])).rows[0].id;
    acc.plant = (await pool.query(`INSERT INTO plants (company_id, plant_code, plant_name) VALUES ($1,$2,'Test İş Yeri') RETURNING id`, [F, `GFP${SFX}`])).rows[0].id;
    await emp('X', 100000);
    await emp('Y', 60000);
    await emp('N', 60000);
    await emp('M', 60000);
  });

  after(async () => {
    await pool.query(`UPDATE hr_payroll_runs SET status='Iptal' WHERE company_id=$1`, [F]);
    const del = async (sql) => pool.query(sql, [F]).catch((e) => { console.error('temizlik:', sql.slice(0, 60), e.message); });
    await del(`DELETE FROM hr_payroll_line_items WHERE run_id IN (SELECT id FROM hr_payroll_runs WHERE company_id=$1)`);
    await del(`DELETE FROM hr_payroll_lines WHERE company_id=$1`);
    await del(`DELETE FROM hr_payroll_run_events WHERE company_id=$1`);
    await del(`DELETE FROM hr_payroll_runs WHERE company_id=$1 AND run_type<>'Normal'`);
    await del(`DELETE FROM hr_payroll_runs WHERE company_id=$1`);
    await del(`DELETE FROM hr_payroll_entries WHERE company_id=$1`);
    await del(`DELETE FROM hr_timesheets WHERE company_id=$1`);
    await del(`DELETE FROM hr_employee_components WHERE company_id=$1`);
    await del(`DELETE FROM hr_payroll_periods WHERE company_id=$1`);
    await del(`DELETE FROM hr_attendance_days WHERE company_id=$1`);
    await del(`DELETE FROM hr_attendance_raw WHERE company_id=$1`);
    await del(`DELETE FROM hr_leave_balances WHERE company_id=$1`);
    await del(`DELETE FROM hr_employment_history WHERE company_id=$1`);
    await del(`DELETE FROM hr_employee_salaries WHERE company_id=$1`);
    await pool.query(`UPDATE hr_employees SET shift_id=NULL WHERE company_id=$1`, [F]).catch(() => null);
    await del(`DELETE FROM hr_shifts WHERE company_id=$1`);
    await del(`DELETE FROM hr_employees WHERE company_id=$1`);
    await del(`DELETE FROM plants WHERE company_id=$1`);
    await del(`DELETE FROM companies WHERE id=$1`);
    await pool.end().catch(() => null);
  });

  it('gece vardiyası ham giriş/çıkıştan gece dakikası üretir; prim atanmış personele saat × tutar, atanmamışa uyarı', async () => {
    const sh = (await pool.query(
      `INSERT INTO hr_shifts (company_id, shift_code, shift_name, start_time, end_time, break_minutes, crosses_midnight)
       VALUES ($1,$2,'Gece','22:00','06:00',60,TRUE) RETURNING id`, [F, `GFS${SFX}`],
    )).rows[0].id;
    await pool.query(`UPDATE hr_employees SET shift_id=$2 WHERE id=$1`, [E.N, sh]);
    await pool.query(
      `INSERT INTO hr_attendance_raw (company_id, employee_id, event_time, event_type)
       VALUES ($1,$2,'2026-04-06 22:00:00','Giris'), ($1,$2,'2026-04-07 06:00:00','Cikis')`, [F, E.N],
    );
    const gun = ok(await api('POST', '/hr-puantaj/isle', { employee_id: E.N, work_date: '2026-04-06' }));
    assert.equal(gun.actual_minutes, 420);
    assert.equal(gun.night_minutes, 420);
    // vardiyası olmayan M için doğrudan günlük kayıt: prim ataması yok
    await pool.query(
      `INSERT INTO hr_attendance_days (company_id, employee_id, work_date, planned_minutes, actual_minutes, night_minutes, status)
       VALUES ($1,$2,'2026-04-08',480,480,300,'Hesaplandi')`, [F, E.M],
    );

    const bil = ok(await api('GET', '/hr-bordro/bilesenler?kind=Kazanc')).find((x) => x.component_code === 'GECE_CALISMA_PRIMI');
    assert.ok(bil, 'GECE_CALISMA_PRIMI tanımı yok');
    assert.equal(bil.system_code, 'GECE');
    ok(await api('POST', '/hr-bordro/personel-bilesenleri', { employee_id: E.N, component_id: bil.id, amount: 100, start_date: '2026-04-01' }), 201);

    acc.per4 = ok(await api('POST', '/hr-bordro/donemler', { year_no: 2026, month_no: 4 }), 201);
    ok(await api('POST', '/hr-bordro/puantaj-ozet/uret', { period_id: acc.per4.id, mode: 'Istisna' }));
    const tsN = (await pool.query(`SELECT night_minutes FROM hr_timesheets WHERE period_id=$1 AND employee_id=$2`, [acc.per4.id, E.N])).rows[0];
    assert.equal(tsN.night_minutes, 420);
    ok(await api('POST', '/hr-bordro/puantaj-ozet/onayla', { period_id: acc.per4.id }));

    const run = ok(await api('POST', '/hr-bordro/calismalar', { period_id: acc.per4.id }), 201);
    const h = ok(await api('POST', `/hr-bordro/calismalar/${run.id}/hesapla`));
    const kalem = (await pool.query(
      `SELECT i.amount, i.quantity FROM hr_payroll_line_items i WHERE i.run_id=$1 AND i.employee_id=$2 AND i.component_code='GECE_CALISMA_PRIMI'`,
      [run.id, E.N],
    )).rows[0];
    assert.equal(Number(kalem.quantity), 7);
    assert.equal(Number(kalem.amount), 700);
    const uyariM = h.uyarilar.find((w) => w.employee_id === E.M);
    assert.ok(uyariM && uyariM.warnings.includes('GECE_CALISMA_PRIM_TANIMSIZ'), JSON.stringify(h.uyarilar));
    ok(await api('POST', `/hr-bordro/calismalar/${run.id}/onayla`));
    ok(await api('POST', `/hr-bordro/calismalar/${run.id}/kesinlestir`));
    acc.run4 = run;
  });

  it('Nisan fark bordrosu kesinleşince sonraki kesin aylara otomatik fark çalışması açılır; etkisiz ay iptal edilir', async () => {
    const per5 = ok(await api('POST', '/hr-bordro/donemler', { year_no: 2026, month_no: 5, timesheet_policy: 'Otomatik' }), 201);
    const per6 = ok(await api('POST', '/hr-bordro/donemler', { year_no: 2026, month_no: 6, timesheet_policy: 'Otomatik' }), 201);
    const run5 = await calis(per5.id);
    ok(await api('POST', `/hr-bordro/calismalar/${run5.id}/kesinlestir`));
    const run6 = await calis(per6.id);
    ok(await api('POST', `/hr-bordro/calismalar/${run6.id}/kesinlestir`));

    const fark = ok(await api('POST', `/hr-bordro/calismalar/${acc.run4.id}/fark-bordrosu`, {}), 200);
    const prim = ok(await api('GET', '/hr-bordro/bilesenler?kind=Kazanc')).find((x) => x.component_code === 'PRIM');
    const en = ok(await api('POST', '/hr-bordro/ek-kalemler', { period_id: acc.per4.id, employee_id: E.X, component_id: prim.id, amount: 1000, description: 'Geriye dönük prim' }), 201);
    ok(await api('POST', `/hr-bordro/ek-kalemler/${en.id}/onayla`, {}));
    ok(await api('POST', `/hr-bordro/calismalar/${fark.id}/hesapla`));
    ok(await api('POST', `/hr-bordro/calismalar/${fark.id}/onayla`));
    const k = ok(await api('POST', `/hr-bordro/calismalar/${fark.id}/kesinlestir`));
    assert.equal(k.status, 'Kesin');
    assert.ok(k.ileri_etki, 'kesinleştirme yanıtında ileri etki yok');
    assert.equal(k.ileri_etki.hata, undefined, JSON.stringify(k.ileri_etki));

    assert.deepEqual(k.ileri_etki.etkisiz.map((x) => x.period_code), [per5.period_code], 'Mayıs: eşik aşılmadığı için etkisiz');
    assert.equal(k.ileri_etki.acilan.length, 1);
    const haz = k.ileri_etki.acilan[0];
    assert.equal(haz.period_code, per6.period_code);
    assert.equal(haz.parent_run_no, run6.run_no);

    const nisanFark = (await pool.query(`SELECT income_tax_base FROM hr_payroll_lines WHERE run_id=$1 AND employee_id=$2`, [fark.id, E.X])).rows[0];
    const beklenen = hesaplaBordro({
      params: P, year: 2026, month: 6, incentiveCode: 'IND2', paidDays: 30, wage: { type: 'Aylik', basis: 'Brut', amount: 100000 },
      previousCumulativeBase: round2(170000 + Number(nisanFark.income_tax_base)),
    });
    const eski = hesaplaBordro({
      params: P, year: 2026, month: 6, incentiveCode: 'IND2', paidDays: 30, wage: { type: 'Aylik', basis: 'Brut', amount: 100000 },
      previousCumulativeBase: 170000,
    });
    const hazFark = (await pool.query(`SELECT * FROM hr_payroll_lines WHERE run_id=$1`, [haz.fark_run_id])).rows;
    assert.equal(hazFark.length, 1, 'yalnız etkilenen personel (X)');
    assert.equal(hazFark[0].employee_id, E.X);
    assert.equal(Number(hazFark[0].income_tax), round2(beklenen.income_tax - eski.income_tax));
    assert.ok(Number(hazFark[0].income_tax) > 0);
    assert.equal(Number(hazFark[0].gross_wage), 0);
    assert.equal(Number(hazFark[0].net_wage), -round2(beklenen.income_tax - eski.income_tax));
    const durum = (await pool.query(`SELECT status, run_type, parent_run_id FROM hr_payroll_runs WHERE id=$1`, [haz.fark_run_id])).rows[0];
    assert.equal(durum.status, 'Hesaplandi');
    assert.equal(durum.parent_run_id, run6.id);
    const mayisFark = (await pool.query(`SELECT status FROM hr_payroll_runs WHERE parent_run_id=$1`, [run5.id])).rows;
    assert.deepEqual(mayisFark.map((r) => r.status), ['Iptal']);

    // ikinci çağrı: Haziran'da açık fark çalışması var → çift sayım olmaz; Mayıs için yeni etkisiz çalışma açılıp iptal edilir
    const tekrar = ok(await api('POST', `/hr-bordro/calismalar/${fark.id}/ileri-etki`, {}));
    assert.equal(tekrar.acilan.length, 0);
    assert.deepEqual(tekrar.atlanan.map((x) => x.period_code), [per6.period_code]);
    assert.equal(tekrar.atlanan[0].neden, 'FARK_CALISMASI_VAR');

    // normal fark olmayan çalışma için ileri etki hesaplanamaz
    const bad = await api('POST', `/hr-bordro/calismalar/${run5.id}/ileri-etki`, {});
    assert.equal(bad.status, 409);
    assert.equal(bad.json.kod, 'ILERI_ETKI_UYGUN_DEGIL');
  });
});
