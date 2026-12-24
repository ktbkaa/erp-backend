/**
 * SGK e-Bildirge V2 (AYLIKBILDIRGELER) XML ve MPHB giriş tablosu üretimi. Sentetik firma/personel; kendi verisini siler.
 */
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const { request, createApp } = require('./helpers/app');
const sgk = require('../src/services/bordro/sgkBildirge');
require('./helpers/testVeriTemizligi').kur();

const SFX = crypto.randomBytes(3).toString('hex').toUpperCase();
const rnd = (n) => Array.from({ length: n }, () => crypto.randomInt(0, 10)).join('');
const tckn = () => `${crypto.randomInt(1, 10)}${rnd(10)}`;
const SICIL = `${rnd(25)}7`;

describe('SGK bildirim yardımcıları (saf fonksiyonlar)', () => {
  it('26 haneli işyeri sicili XSD uzunluklarına (21+2+3) ve MPHB alanlarına bölünür', () => {
    const b = sgk.isyeriBol('12345678901234567890123456');
    assert.equal(b.isyeriSicil, '123456789012345678901');
    assert.equal(b.kontrolNo, '23');
    assert.equal(b.araciNo, '456');
    assert.equal(b.yeniUnite, '67');
    assert.equal(b.eskiUnite, '89');
    assert.equal(b.siraNo, '0123456');
    assert.equal(b.il, '789');
    assert.equal(b.altIsveren, '456');
    assert.equal(sgk.isyeriBol('123'), null);
    assert.equal(sgk.isyeriBol('1234567890123456789012345A'), null);
  });

  it('giriş/çıkış gün-ay GGAA, taban gün tam ay 30 / kısmi ay fiili gün', () => {
    assert.equal(sgk.gunAy('2026-03-19'), 1903);
    assert.equal(sgk.gunAy('2026-12-01'), 112);
    const donem = { start: '2026-03-01', end: '2026-03-31' };
    assert.equal(sgk.tabanGun({ hire: '2020-01-01', termination: null, ...donem }), 30);
    assert.equal(sgk.tabanGun({ hire: '2026-03-19', termination: null, ...donem }), 13);
    assert.equal(sgk.tabanGun({ hire: '2026-03-17', termination: '2026-03-27', ...donem }), 11);
    assert.equal(sgk.tabanGun({ hire: '2026-04-01', termination: null, ...donem }), 0);
  });

  it('eksik gün nedeni: tek neden kodu, birden fazla 12, belirsiz 13 (uyarılı), kısmi süreli 06', () => {
    assert.deepEqual(sgk.eksikGunNedeni({ rapor: 3 }), { kod: '01', belirsiz: false });
    assert.deepEqual(sgk.eksikGunNedeni({ ucretsiz: 2 }), { kod: '21', belirsiz: false });
    assert.deepEqual(sgk.eksikGunNedeni({ devamsiz: 1 }), { kod: '15', belirsiz: false });
    assert.deepEqual(sgk.eksikGunNedeni({ rapor: 1, ucretsiz: 1 }), { kod: '12', belirsiz: false });
    assert.deepEqual(sgk.eksikGunNedeni({}), { kod: '13', belirsiz: true });
    assert.deepEqual(sgk.eksikGunNedeni({ kismi: true }), { kod: '06', belirsiz: false });
  });

  it('kanun kodu 5 haneye tamamlanır; geçersiz biçim reddedilir', () => {
    assert.equal(sgk.kanunNormalize('5510'), '05510');
    assert.equal(sgk.kanunNormalize('25510'), '25510');
    assert.equal(sgk.kanunNormalize('abc'), null);
    assert.equal(sgk.kanunNormalize('123456'), null);
  });

  it('XSD doğrulaması kural dışı XML\'i reddeder (TCKNO 11 hane, SIRA zorunlu)', async () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?><AYLIKBILDIRGELER>
<ISYERI ISYERISICIL="123456789012345678901" KONTROLNO="22" ISYERIARACINO="456" ISYERIUNVAN="X" ISYERIADRES="Y"/>
<BORDRO DONEMAY="5" DONEMYIL="2026" BELGEMAHIYET="A"/>
<BILDIRGELER BELGETURU="01" KANUN="00000"><SIGORTALILAR><SIGORTALI TCKNO="123" AD="A" SOYAD="B" PEK="1.00" GUN="30"/></SIGORTALILAR></BILDIRGELER>
</AYLIKBILDIRGELER>`;
    const r = await sgk.xmlDogrula(xml);
    assert.equal(r.gecerli, false);
    assert.ok(r.hatalar.length >= 2);
  });
});

describe('SGK bildirge dosyaları (sentetik firma)', () => {
  let app;
  let pool;
  let F;
  let run;
  const E = {};
  const hdr = () => ({ 'X-Firma-Id': String(F), 'x-kullanici-kodu': 'bordro.test' });
  const api = (m, u, body) => request(app, m, u, { body, headers: hdr() });
  const ok = (r, st = 200) => { assert.equal(r.status, st, `${r.status} ${String(r.text).slice(0, 400)}`); return r.json; };
  const URL = () => `/hr-bordro/rapor/sgk-vergi/bildirge/${run.id}`;

  async function emp(kod, { hire = '2024-01-01', term = null, insured = 'Normal', national = tckn(), salary = 40000 } = {}) {
    const r = await pool.query(
      `INSERT INTO hr_employees (company_id, employee_no, first_name, last_name, national_id, hire_date, termination_date, iban, bank_name, insured_type, sgk_workplace_code, cost_center_code)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'Test Banka',$9,$10,'CC-TEST') RETURNING id`,
      [F, `SB${SFX}-${kod}`, `Sentetik${kod}`, 'Personel', national, hire, term, `TR${SFX}${kod}`.padEnd(26, '0'), insured, SICIL],
    );
    E[kod] = r.rows[0].id;
    await pool.query(
      `INSERT INTO hr_employee_salaries (employee_id, company_id, effective_from, wage_type, wage_basis, gross_amount) VALUES ($1,$2,'2020-01-01','Aylik','Brut',$3)`,
      [E[kod], F, salary],
    );
  }

  before(async () => {
    ({ app, pool } = createApp());
    F = (await pool.query(
      `INSERT INTO companies (company_code, company_name, address, tax_id) VALUES ($1,$2,'Sentetik Mah. Test Sk. 1 Istanbul',$3) RETURNING id`,
      [`SB${SFX}`, `Sentetik SGK Bildirge ${SFX} & Ortakları`, rnd(10)],
    )).rows[0].id;
    await emp('A');
    await emp('B', { hire: '2026-05-12' });
    await emp('C', { term: '2026-05-20' });
    await emp('D', { insured: 'EmekliSGDP' });
    await emp('Z', { national: null });
    await pool.query(
      `INSERT INTO hr_terminations (company_id, termination_no, employee_id, last_work_date, termination_date, reason_code, status)
       VALUES ($1,$2,$3,'2026-05-20','2026-05-20','Istifa','Onaylandi')`,
      [F, `TSB${SFX}`, E.C],
    );
  });

  after(async () => {
    await pool.query(`UPDATE hr_payroll_runs SET status='Iptal' WHERE company_id=$1`, [F]);
    const del = async (sql) => pool.query(sql, [F]).catch((e) => { console.error('temizlik:', sql.slice(0, 60), e.message); });
    await del(`DELETE FROM hr_payroll_line_items WHERE run_id IN (SELECT id FROM hr_payroll_runs WHERE company_id=$1)`);
    await del(`DELETE FROM hr_payroll_lines WHERE company_id=$1`);
    await del(`DELETE FROM hr_payroll_run_events WHERE company_id=$1`);
    await del(`DELETE FROM hr_payroll_runs WHERE company_id=$1`);
    await del(`DELETE FROM hr_payroll_entries WHERE company_id=$1`);
    await del(`DELETE FROM hr_timesheets WHERE company_id=$1`);
    await del(`DELETE FROM hr_payroll_periods WHERE company_id=$1`);
    await del(`DELETE FROM hr_employee_components WHERE company_id=$1`);
    await del(`DELETE FROM hr_attendance_days WHERE company_id=$1`);
    await del(`DELETE FROM hr_attendance_raw WHERE company_id=$1`);
    await del(`DELETE FROM hr_leave_balances WHERE company_id=$1`);
    await del(`DELETE FROM hr_employment_history WHERE company_id=$1`);
    await del(`DELETE FROM hr_terminations WHERE company_id=$1`);
    await del(`DELETE FROM hr_employee_salaries WHERE company_id=$1`);
    await del(`DELETE FROM hr_employees WHERE company_id=$1`);
    await del(`DELETE FROM companies WHERE id=$1`);
    await pool.end().catch(() => null);
  });

  it('Mayıs çalışması hesaplanır; kesinleşmeden dosya üretilmez, önizleme TCKN maskeli ve hataları listeler', async () => {
    const per = ok(await api('POST', '/hr-bordro/donemler', { year_no: 2026, month_no: 5, timesheet_policy: 'Otomatik' }), 201);
    const prim = ok(await api('GET', '/hr-bordro/bilesenler?kind=Kazanc')).find((x) => x.component_code === 'PRIM');
    const ek = ok(await api('POST', '/hr-bordro/ek-kalemler', { period_id: per.id, employee_id: E.A, component_id: prim.id, amount: 1000, description: 'Sentetik prim' }), 201);
    ok(await api('POST', `/hr-bordro/ek-kalemler/${ek.id}/onayla`, {}));
    run = ok(await api('POST', '/hr-bordro/calismalar', { period_id: per.id }), 201);
    ok(await api('POST', `/hr-bordro/calismalar/${run.id}/hesapla`));
    ok(await api('POST', `/hr-bordro/calismalar/${run.id}/onayla`));

    const o = ok(await api('GET', URL()));
    assert.equal(o.taslak, true);
    assert.equal(o.hatalar.length, 1, JSON.stringify(o.hatalar));
    assert.equal(o.hatalar[0].kod, 'TCKN_GECERSIZ');
    assert.equal(o.hatalar[0].employee_id, E.Z);
    assert.equal(o.onizleme.personel, 4);
    const a = o.onizleme.satirlar.find((s) => s.employee_id === E.A);
    assert.match(a.tckn, /^•{8}\d{3}$/);
    assert.equal(a.gun, 30);
    assert.ok(!JSON.stringify(o).includes(SICIL), 'tam işyeri sicili önizlemede görünmemeli');

    const x = await api('GET', `${URL()}?bicim=xml`);
    assert.equal(x.status, 409);
    assert.equal(x.json.kod, 'TASLAK_BORDRO');
    ok(await api('POST', `/hr-bordro/calismalar/${run.id}/kesinlestir`));
  });

  it('TCKN eksik personel varken dosya üretilmez (422); düzeltince XSD\'ye uygun XML üretilir', async () => {
    const bad = await api('GET', `${URL()}?bicim=xml`);
    assert.equal(bad.status, 422);
    assert.equal(bad.json.kod, 'SGK_VERI_HATALI');

    await pool.query(`UPDATE hr_employees SET national_id=$2 WHERE id=$1`, [E.Z, tckn()]);
    const r = await api('GET', `${URL()}?bicim=xml`);
    assert.equal(r.status, 200, String(r.text).slice(0, 300));
    const xml = r.text;
    const v = await sgk.xmlDogrula(xml);
    assert.equal(v.gecerli, true, JSON.stringify(v.hatalar));

    assert.match(xml, /ISYERISICIL="[0-9]{21}" KONTROLNO="[0-9]{2}" ISYERIARACINO="[0-9]{3}"/);
    assert.ok(xml.includes(`ISYERISICIL="${SICIL.slice(0, 21)}"`));
    assert.ok(xml.includes('&amp; Ortakları'), 'unvan XML kaçışlı ve 50 karakterle sınırlı');
    assert.match(xml, /<BORDRO DONEMAY="5" DONEMYIL="2026" BELGEMAHIYET="A"\/>/);
    assert.match(xml, /BELGETURU="01" KANUN="00000"/);
    assert.match(xml, /BELGETURU="02" KANUN="00000"/, 'SGDP (emekli) için belge türü 02, kanun seçilemez');

    const sat = (kod) => xml.split('\n').find((l) => l.includes(`AD="Sentetik${kod}"`));
    assert.match(sat('A'), /GUN="30"/);
    assert.match(sat('A'), /PRIM_IKRAMIYE="1000\.00"/);
    assert.doesNotMatch(sat('A'), /GIRISGUN|CIKISGUN|EKSIKGUN/);
    assert.match(sat('B'), /GUN="20" GIRISGUN="1205"/);
    assert.match(sat('C'), /GUN="20" CIKISGUN="2005" ISTENCIKISNEDENI="3"/);
    assert.doesNotMatch(sat('D'), /PRIM_IKRAMIYE/);
    assert.ok(!xml.includes('IBAN') && !/TR${SFX}/.test(xml), 'IBAN dosyada olmamalı');
    const tcSayisi = (xml.match(/TCKNO="/g) || []).length;
    assert.equal(tcSayisi, 5);
  });

  it('kanun eşlemesi, çıkış nedeni geçersiz kodu ve MPHB CSV', async () => {
    const o = ok(await api('GET', URL()));
    assert.ok(o.uyarilar.some((u) => u.kod === 'TESVIK_KANUN_ESLENMEDI'), JSON.stringify(o.uyarilar.map((u) => u.kod)));

    const e = await api('GET', `${URL()}?bicim=xml&kanun=IND2:abc`);
    assert.equal(e.status, 400);
    const c = await api('GET', `${URL()}?bicim=xml&cikis=${E.C}:99`);
    assert.equal(c.status, 422);
    assert.ok(c.json.detay.hatalar.some((h) => h.kod === 'CIKIS_NEDENI_GECERSIZ'));

    const x = await api('GET', `${URL()}?bicim=xml&kanun=IND2:05510`);
    assert.equal(x.status, 200);
    assert.match(x.text, /BELGETURU="01" KANUN="05510"/);
    assert.equal((await sgk.xmlDogrula(x.text)).gecerli, true);

    await pool.query(`UPDATE hr_terminations SET reason_code='Anlasmali' WHERE employee_id=$1`, [E.C]);
    const eslenmez = await api('GET', `${URL()}?bicim=xml`);
    assert.equal(eslenmez.status, 422);
    assert.ok(eslenmez.json.detay.hatalar.some((h) => h.kod === 'ISTEN_CIKIS_NEDENI_ESLENEMEDI'));
    const elle = await api('GET', `${URL()}?bicim=xml&cikis=${E.C}:04`);
    assert.equal(elle.status, 200);
    assert.match(elle.text, /ISTENCIKISNEDENI="4"/);
    await pool.query(`UPDATE hr_terminations SET reason_code='Istifa' WHERE employee_id=$1`, [E.C]);

    const csv = await api('GET', `${URL()}?bicim=mphb-csv`);
    assert.equal(csv.status, 200);
    const lines = csv.text.replace('\ufeff', '').trim().split('\n');
    assert.equal(lines.length, 6);
    assert.ok(lines[0].startsWith('belge_mahiyeti;belge_turu;kanun_no;yeni_unite'));
    const cSatir = lines.find((l) => l.includes(`;Sentetik${'C'};`));
    const alanlar = cSatir.split(';');
    assert.equal(alanlar[0], 'A');
    assert.equal(alanlar[3], SICIL.slice(5, 7));
    assert.equal(alanlar[19], 'A');
    assert.equal(alanlar[15], '2005');
    assert.equal(alanlar[16], '03');
  });

  it('başka firma kapsamında çalışma 404; Fark bordrosu için bildirim 409', async () => {
    const other = await request(app, 'GET', URL(), { headers: { 'X-Firma-Id': '999999999', 'x-kullanici-kodu': 'bordro.test' } });
    assert.ok([403, 404].includes(other.status), String(other.status));
    const fark = ok(await api('POST', `/hr-bordro/calismalar/${run.id}/fark-bordrosu`, {}));
    const r = await api('GET', `/hr-bordro/rapor/sgk-vergi/bildirge/${fark.id}`);
    assert.equal(r.status, 409);
    assert.equal(r.json.kod, 'SGK_FARK_DESTEKLENMIYOR');
  });
});
