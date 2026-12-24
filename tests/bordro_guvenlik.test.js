/**
 * İK/bordro güvenliği: rol ayrımı (İK / bordro / onay / finans), hassas alan maskeleme, iş yeri kapsamı,
 * firma izolasyonu, yetkisiz denemelerin kaydı ve günlüklerde maaş/IBAN değerinin bulunmaması.
 * Sentetik firma ve kullanıcılarla çalışır; kendi verisini siler.
 */
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const express = require('express');
process.env.AUTH_RATE_LIMIT_DISABLED = '1';
const { request } = require('./helpers/app');
const { hashParola } = require('../src/utils/parola');
const { signAccess } = require('../src/utils/jwt');
require('./helpers/testVeriTemizligi').kur();

const SFX = crypto.randomBytes(3).toString('hex').toUpperCase();
const GERCEK_IBAN = `TR33${SFX}0006100519786457841326`.slice(0, 26);
const GERCEK_TC = '12345678901';

describe('İK / bordro güvenliği', () => {
  let app; let pool; let prevSoft; let prevReq;
  const tok = {}; const uid = {}; const D = {};

  const H = (k, firma) => ({ Authorization: `Bearer ${tok[k]}`, ...(firma ? { 'X-Firma-Id': String(firma) } : {}) });
  const api = (k, m, u, body, firma = D.c1) => request(app, m, u, { body, headers: H(k, firma) });

  async function kullanici(kod, { group = 'BRD_GRP', role = 'Personel', rows = [], firmalar = [D.c1] } = {}) {
    await pool.query(`DELETE FROM users WHERE user_code=$1`, [kod]);
    const r = await pool.query(
      `INSERT INTO users (first_name,last_name,user_code,username,group_code,role,is_active,password_hash)
       VALUES ('Brd','Test',$1,$1,$2,$3,TRUE,$4) RETURNING id`,
      [kod, group, role, hashParola('Bordro-Test-12')],
    );
    uid[kod] = r.rows[0].id;
    tok[kod] = signAccess({ user_code: kod, id: uid[kod] }, 60);
    for (const [screen, flags = {}] of rows) {
      await pool.query(
        `INSERT INTO user_screen_permissions (user_id, screen_id, erisim, can_create, incele, duzelt, kopyala, sil)
         VALUES ($1,$2,TRUE,$3,$4,$5,FALSE,$6)`,
        [uid[kod], screen, !!flags.yeni, flags.incele !== false, !!flags.duzelt, !!flags.sil],
      );
    }
    for (const f of firmalar) await pool.query(`INSERT INTO user_company_permissions (user_id, company_id) VALUES ($1,$2)`, [uid[kod], f]);
  }

  before(async () => {
    pool = require('../db');
    prevSoft = process.env.ERP_AUTH_SOFT;
    prevReq = process.env.ERP_AUTH_REQUIRED;
    delete process.env.ERP_AUTH_SOFT;
    process.env.ERP_AUTH_REQUIRED = 'true';
    const { authOptional, authRequired } = require('../src/middleware/authJwt');
    const { authorizeRequest } = require('../src/middleware/authorize');
    const { auditMiddleware } = require('../src/services/auditService');
    app = express();
    app.use(express.json());
    app.use(authOptional);
    app.use(auditMiddleware(pool));
    app.use(authRequired);
    app.use(authorizeRequest);
    app.use(require('../src/middleware/firmaContext').companyContext);
    app.use('/hr-personel', require('../routes/hr_employees'));
    app.use('/hr-bordro', require('../routes/hr_payroll'));
    app.use('/hr-bordro', require('../routes/hr_bordro_ek'));
    app.use(require('../src/middleware/errorHandler').errorHandler);

    await pool.query(
      `INSERT INTO user_groups (group_code, group_name, is_active, module_permissions, warehouse_permissions)
       VALUES ('BRD_GRP','BRD_GRP',TRUE,'["insan-kaynaklari"]','["*"]')
       ON CONFLICT (group_code) DO UPDATE SET module_permissions='["insan-kaynaklari"]', is_active=TRUE`,
    );
    D.c1 = (await pool.query(`INSERT INTO companies (company_code, company_name) VALUES ($1,'Güvenlik Test 1') RETURNING id`, [`ZG1${SFX}`])).rows[0].id;
    D.c2 = (await pool.query(`INSERT INTO companies (company_code, company_name) VALUES ($1,'Güvenlik Test 2') RETURNING id`, [`ZG2${SFX}`])).rows[0].id;
    D.p1 = (await pool.query(`INSERT INTO plants (company_id, plant_code, plant_name) VALUES ($1,$2,'İş yeri A') RETURNING id`, [D.c1, `ZGA${SFX}`])).rows[0].id;
    D.p2 = (await pool.query(`INSERT INTO plants (company_id, plant_code, plant_name) VALUES ($1,$2,'İş yeri B') RETURNING id`, [D.c1, `ZGB${SFX}`])).rows[0].id;
    const emp = async (no, firma, plant, iban) => (await pool.query(
      `INSERT INTO hr_employees (company_id, employee_no, first_name, last_name, hire_date, iban, national_id, social_security_no, plant_id)
       VALUES ($1,$2,'Güvenlik',$2,'2024-01-01',$3,$4,'1234567890',$5) RETURNING id`, [firma, `ZG${SFX}-${no}`, iban, GERCEK_TC, plant],
    )).rows[0].id;
    D.e1 = await emp('A', D.c1, D.p1, GERCEK_IBAN);
    D.e2 = await emp('B', D.c1, D.p2, GERCEK_IBAN);
    D.e3 = await emp('C', D.c2, null, GERCEK_IBAN);
    for (const e of [D.e1, D.e2, D.e3]) {
      await pool.query(`INSERT INTO hr_employee_salaries (employee_id, company_id, effective_from, gross_amount) VALUES ($1,(SELECT company_id FROM hr_employees WHERE id=$1),'2024-01-01',77777.77)`, [e]);
    }
    for (const [firma, key] of [[D.c1, 'r1'], [D.c2, 'r2']]) {
      const per = (await pool.query(
        `INSERT INTO hr_payroll_periods (company_id, period_code, year_no, month_no, start_date, end_date, status) VALUES ($1,'2026-05',2026,5,'2026-05-01','2026-05-31','Hesaplandi') RETURNING id`, [firma],
      )).rows[0].id;
      D[key] = (await pool.query(
        `INSERT INTO hr_payroll_runs (company_id, period_id, run_no, status, employee_count, total_gross, total_net) VALUES ($1,$2,$3,'Hesaplandi',1,77777.77,60000) RETURNING id`, [firma, per, `ZGR${SFX}${key}`],
      )).rows[0].id;
    }
    for (const [run, firma, e] of [[D.r1, D.c1, D.e1], [D.r1, D.c1, D.e2], [D.r2, D.c2, D.e3]]) {
      await pool.query(`INSERT INTO hr_payroll_lines (run_id, employee_id, company_id, gross_wage, net_wage, plant_id) VALUES ($1,$2,$3,77777.77,60000,(SELECT plant_id FROM hr_employees WHERE id=$2))`, [run, e, firma]);
    }

    await kullanici('BRD_ADMIN', { group: 'ADMIN', role: 'Yonetici' });
    await kullanici('BRD_IK', { rows: [['hr-personel'], ['hr-puantaj-ozet'], ['hr-bordro-donemleri']] });
    await kullanici('BRD_BORDRO', { rows: [['hr-personel'], ['hr-ucretler', { yeni: true, duzelt: true }], ['hr-bordro-calismalari', { yeni: true, duzelt: true }], ['hr-bordro-pusula'], ['hr-rapor-isveren-maliyet']] });
    await kullanici('BRD_ONAY', { rows: [['hr-bordro-calismalari'], ['hr-bordro-onay', { yeni: true, duzelt: true }]] });
    await kullanici('BRD_FINANS', { rows: [['hr-bordro-calismalari'], ['hr-bordro-odeme', { yeni: true }], ['hr-bordro-muhasebe', { yeni: true }]] });
    await kullanici('BRD_HASSAS', { rows: [['hr-personel'], ['hr-hassas-veri']] });
    await kullanici('BRD_KAPSAM', { rows: [['hr-personel'], ['hr-bordro-pusula'], ['hr-bordro-calismalari']] });
    await pool.query(`INSERT INTO hr_user_scopes (user_id, company_id, plant_id) VALUES ($1,$2,$3)`, [uid.BRD_KAPSAM, D.c1, D.p1]);
    await kullanici('BRD_TEKFIRMA', { rows: [['hr-bordro-calismalari']], firmalar: [D.c1] });
  });

  after(async () => {
    await pool.query(`DELETE FROM hr_user_scopes WHERE user_id = ANY($1::int[])`, [Object.values(uid)]).catch(() => null);
    await pool.query(`DELETE FROM hr_payroll_run_events WHERE company_id = ANY($1::int[])`, [[D.c1, D.c2]]).catch(() => null);
    await pool.query(`DELETE FROM hr_payroll_lines WHERE company_id = ANY($1::int[])`, [[D.c1, D.c2]]).catch(() => null);
    await pool.query(`DELETE FROM hr_payroll_runs WHERE company_id = ANY($1::int[])`, [[D.c1, D.c2]]).catch(() => null);
    await pool.query(`DELETE FROM hr_payroll_periods WHERE company_id = ANY($1::int[])`, [[D.c1, D.c2]]).catch(() => null);
    await pool.query(`DELETE FROM hr_employment_history WHERE company_id = ANY($1::int[])`, [[D.c1, D.c2]]).catch(() => null);
    await pool.query(`DELETE FROM hr_employee_salaries WHERE company_id = ANY($1::int[])`, [[D.c1, D.c2]]).catch(() => null);
    await pool.query(`DELETE FROM hr_employees WHERE company_id = ANY($1::int[])`, [[D.c1, D.c2]]).catch(() => null);
    await pool.query(`DELETE FROM plants WHERE company_id = ANY($1::int[])`, [[D.c1, D.c2]]).catch(() => null);
    await pool.query(`DELETE FROM user_company_permissions WHERE user_id = ANY($1::int[])`, [Object.values(uid)]).catch(() => null);
    await pool.query(`DELETE FROM user_screen_permissions WHERE user_id = ANY($1::int[])`, [Object.values(uid)]).catch(() => null);
    await pool.query(`DELETE FROM users WHERE user_code LIKE 'BRD\\_%'`).catch(() => null);
    await pool.query(`DELETE FROM user_groups WHERE group_code='BRD_GRP'`).catch(() => null);
    await pool.query(`DELETE FROM companies WHERE id = ANY($1::int[])`, [[D.c1, D.c2]]).catch(() => null);
    if (prevSoft == null) delete process.env.ERP_AUTH_SOFT; else process.env.ERP_AUTH_SOFT = prevSoft;
    if (prevReq == null) delete process.env.ERP_AUTH_REQUIRED; else process.env.ERP_AUTH_REQUIRED = prevReq;
  });

  it('İK kullanıcısı maaş, bordro, rapor ve pusula uçlarına giremez (403)', async () => {
    for (const url of ['/hr-bordro/ucretler', '/hr-bordro/calismalar', `/hr-bordro/calismalar/${D.r1}`, '/hr-bordro/pusulalar',
      '/hr-bordro/rapor/isveren-maliyet', '/hr-bordro/odeme-listeleri', '/hr-bordro/borclar', '/hr-bordro/ek-kalemler']) {
      const r = await api('BRD_IK', 'GET', url);
      assert.equal(r.status, 403, `${url}: ${r.status}`);
      assert.equal(r.json.kod, 'YETKI_YOK');
    }
  });

  it('kişisel kimlik/IBAN ve ücret alanları API düzeyinde maskelenir; yetkili tam görür', async () => {
    const gizli = (await api('BRD_IK', 'GET', `/hr-personel/${D.e1}`)).json;
    assert.notEqual(gizli.iban, GERCEK_IBAN);
    assert.ok(String(gizli.iban).includes('•'));
    assert.ok(String(gizli.national_id).includes('•'));
    assert.ok(String(gizli.social_security_no).includes('•'));
    assert.deepEqual(gizli.salaries, []);
    assert.equal(gizli.hassas_alanlar_gizli, true);
    const metin = JSON.stringify(gizli);
    assert.ok(!metin.includes('77777.77') && !metin.includes(GERCEK_TC) && !metin.includes(GERCEK_IBAN), 'ham değer sızmamalı');
    for (const k of ['BRD_ADMIN', 'BRD_HASSAS']) {
      const tam = (await api(k, 'GET', `/hr-personel/${D.e1}`)).json;
      assert.equal(tam.iban, GERCEK_IBAN, k);
      assert.equal(tam.national_id, GERCEK_TC);
      assert.equal(tam.salaries.length, 1);
    }
    // personel listesi ücret alanı içermez
    const liste = (await api('BRD_IK', 'GET', '/hr-personel')).json;
    assert.ok(!JSON.stringify(liste).includes('77777'));
  });

  it('maskeli değer kaydedilince gerçek IBAN/TC silinmez', async () => {
    const gizli = (await api('BRD_IK', 'GET', `/hr-personel/${D.e1}`)).json;
    const r = await api('BRD_ADMIN', 'PUT', `/hr-personel/${D.e1}`, { iban: gizli.iban, national_id: gizli.national_id, bank_name: 'Test' });
    assert.equal(r.status, 200, r.text);
    const db = (await pool.query(`SELECT iban, national_id FROM hr_employees WHERE id=$1`, [D.e1])).rows[0];
    assert.equal(db.iban, GERCEK_IBAN);
    assert.equal(db.national_id, GERCEK_TC);
  });

  it('hesaplama, onay, kesinleştirme, ödeme ve muhasebe yetkileri ayrıdır', async () => {
    const ok403 = (r) => assert.equal(r.status, 403, `${r.status} ${r.text.slice(0, 120)}`);
    const degil403 = (r) => assert.notEqual(r.status, 403, `${r.status} ${r.text.slice(0, 160)}`);
    // bordro uzmanı hesaplayabilir ama onaylayamaz/kesinleştiremez
    degil403(await api('BRD_BORDRO', 'POST', `/hr-bordro/calismalar/${D.r1}/hesapla`, {}));
    ok403(await api('BRD_BORDRO', 'POST', `/hr-bordro/calismalar/${D.r1}/onayla`, {}));
    ok403(await api('BRD_BORDRO', 'POST', `/hr-bordro/calismalar/${D.r1}/kesinlestir`, {}));
    ok403(await api('BRD_BORDRO', 'POST', `/hr-bordro/calismalar/${D.r1}/muhasebelestir`, {}));
    // onaycı onaylar (iş kuralı hatası 409 olsa da yetki geçer) ama kesinleştiremez, hesaplayamaz
    degil403(await api('BRD_ONAY', 'POST', `/hr-bordro/calismalar/${D.r1}/onayla`, {}));
    ok403(await api('BRD_ONAY', 'POST', `/hr-bordro/calismalar/${D.r1}/kesinlestir`, {}));
    ok403(await api('BRD_ONAY', 'POST', `/hr-bordro/calismalar/${D.r1}/muhasebelestir`, {}));
    // finans ödeme + muhasebe yapar ama onaylayamaz
    degil403(await api('BRD_FINANS', 'POST', `/hr-bordro/calismalar/${D.r1}/muhasebelestir`, {}));
    degil403(await api('BRD_FINANS', 'POST', `/hr-bordro/calismalar/${D.r1}/odeme-listesi`, {}));
    ok403(await api('BRD_FINANS', 'POST', `/hr-bordro/calismalar/${D.r1}/onayla`, {}));
    ok403(await api('BRD_FINANS', 'POST', `/hr-bordro/calismalar/${D.r1}/hesapla`, {}));
    // parametre onayı ayrı yetki
    ok403(await api('BRD_BORDRO', 'POST', '/hr-bordro/parametreler/1/onayla', {}));
  });

  it('yetkisiz deneme denetim kaydı bırakır', async () => {
    await api('BRD_IK', 'GET', '/hr-bordro/ucretler');
    await new Promise((r) => setTimeout(r, 400));
    const r = await pool.query(`SELECT action, user_code, request_path FROM audit_logs WHERE user_code='BRD_IK' AND request_path LIKE '%/hr-bordro/ucretler%' ORDER BY id DESC LIMIT 1`);
    assert.ok(r.rows[0], 'denetim kaydı yok');
  });

  it('günlüklerde maaş tutarı, IBAN ve kimlik değeri bulunmaz', async () => {
    const yeni = await api('BRD_BORDRO', 'POST', '/hr-bordro/ucretler', { employee_id: D.e2, effective_from: '2026-06-01', gross_amount: 91919.19, wage_type: 'Aylik' });
    assert.equal(yeni.status, 201, yeni.text);
    await api('BRD_ADMIN', 'PUT', `/hr-personel/${D.e2}`, { iban: 'TR99999999999999999999999', bank_name: 'X' });
    await new Promise((r) => setTimeout(r, 600));
    const log = (await pool.query(
      `SELECT COALESCE(old_values::text,'') || COALESCE(new_values::text,'') AS blob FROM audit_logs WHERE request_path LIKE '%/hr-%' AND created_at > now() - interval '2 minutes'`,
    ).catch(async () => pool.query(`SELECT row_to_json(a)::text AS blob FROM audit_logs a WHERE request_path LIKE '%/hr-%' ORDER BY id DESC LIMIT 20`))).rows.map((x) => x.blob).join('\n');
    assert.ok(!log.includes('91919.19'), 'ücret tutarı günlüğe yazılmış');
    assert.ok(!log.includes('TR99999999999999999999999'), 'IBAN günlüğe yazılmış');
    assert.ok(!log.includes(GERCEK_TC), 'T.C. kimlik günlüğe yazılmış');
  });

  it('iş yeri kapsamı: kapsamdaki kullanıcı yalnız kendi iş yerinin personelini/pusulasını görür', async () => {
    const liste = (await api('BRD_KAPSAM', 'GET', '/hr-personel')).json;
    const nolar = liste.map((x) => x.employee_no);
    assert.ok(nolar.some((n) => n.endsWith('-A')));
    assert.ok(!nolar.some((n) => n.endsWith('-B')), 'diğer iş yeri personeli görünmemeli');
    const pus = (await api('BRD_KAPSAM', 'GET', `/hr-bordro/pusulalar?run_id=${D.r1}`)).json;
    assert.deepEqual(pus.map((x) => x.employee_id).sort(), [D.e1]);
    const diger = (await pool.query(`SELECT id FROM hr_payroll_lines WHERE run_id=$1 AND employee_id=$2`, [D.r1, D.e2])).rows[0];
    const r = await api('BRD_KAPSAM', 'GET', `/hr-bordro/pusula/${diger.id}`);
    assert.equal(r.status, 404);
    assert.equal(r.json.kod, 'PERSONEL_KAPSAM');
    const calisma = (await api('BRD_KAPSAM', 'GET', `/hr-bordro/calismalar/${D.r1}`)).json;
    assert.deepEqual(calisma.lines.map((l) => l.employee_id), [D.e1]);
    const tam = (await api('BRD_ADMIN', 'GET', `/hr-bordro/calismalar/${D.r1}`)).json;
    assert.equal(tam.lines.length, 2);
  });

  it('firma izolasyonu: başka firmanın bordro kaydı ve satırı görünmez', async () => {
    const r = await api('BRD_TEKFIRMA', 'GET', `/hr-bordro/calismalar/${D.r2}`);
    assert.equal(r.status, 404);
    assert.equal(r.json.kod, 'FIRMA_KAPSAM');
    const liste = (await api('BRD_TEKFIRMA', 'GET', '/hr-bordro/calismalar')).json;
    assert.ok(liste.every((x) => Number(x.company_id) === D.c1));
    const baska = await api('BRD_TEKFIRMA', 'GET', '/hr-bordro/calismalar', null, D.c2);
    assert.equal(baska.status, 403);
    assert.equal(baska.json.kod, 'FIRMA_YETKI_YOK');
    const hesap = await api('BRD_ADMIN', 'POST', `/hr-bordro/calismalar/${D.r2}/hesapla`, {}, D.c1);
    assert.equal(hesap.status, 404, 'başka firmanın çalışması seçili firma bağlamında hesaplanamaz');
  });

  it('hassas erişim listesi yalnız yöneticiye açıktır', async () => {
    assert.equal((await api('BRD_HASSAS', 'GET', '/hr-bordro/hassas-erisim')).status, 403);
    const r = await api('BRD_ADMIN', 'GET', '/hr-bordro/hassas-erisim');
    assert.equal(r.status, 200, r.text);
    assert.ok(r.json.some((u) => u.user_code === 'BRD_HASSAS' && u.erisim_kaynagi === 'Açık yetki'));
  });
});
