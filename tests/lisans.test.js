const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const express = require('express');
require('dotenv').config();
if (process.env.ERP_AUTH_SOFT == null) process.env.ERP_AUTH_SOFT = '1';
process.env.ERP_AUTH_LOCAL_BYPASS = '0';
process.env.ERP_LOCAL_DEFAULT_USER = '';
process.env.LICENSE_ENFORCE_MODE = 'enforce';

const pool = require('../db');
const { request } = require('./helpers/app');
const { hashParola } = require('../src/utils/parola');
const { verifyLicenseKey, signLicensePayload } = require('../src/services/licenseCryptoService');
const { companyContext } = require('../src/middleware/firmaContext');
require('./helpers/testVeriTemizligi').kur();

function buildApp() {
  const { authOptional, authRequired } = require('../src/middleware/authJwt');
  const { authorizeRequest } = require('../src/middleware/authorize');
  const { errorHandler, notFoundHandler } = require('../src/middleware/errorHandler');
  const app = express();
  app.use(express.json());
  app.use(authOptional);
  app.use(authRequired);
  app.use(companyContext);
  app.use(require('../src/middleware/licenseContext').licenseContext);
  app.use(authorizeRequest);
  app.use('/auth', require('../routes/auth'));
  app.use('/lisanslar', require('../routes/licenses'));
  app.use('/companies', require('../routes/companies'));
  app.use('/users', require('../routes/users'));
  app.post('/sales_orders', (_req, res) => res.status(201).json({ ok: true }));
  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}

describe('lisans yönetimi', () => {
  const app = buildApp();
  const stamp = Date.now();
  let admin;
  let token;
  let sessionId;
  let companyId;
  let licenseId;
  const createdLicenses = [];
  const createdCompanies = [];

  function headers(extra = {}) {
    return {
      authorization: `Bearer ${token}`,
      'x-session-id': sessionId,
      'x-kullanici-kodu': admin.user_code,
      ...extra,
    };
  }

  before(async () => {
    const u = await pool.query(
      `INSERT INTO users (user_code, username, first_name, last_name, role, group_code, is_active, password_hash)
       VALUES ($1,$1,'Lisans','Admin','Yonetici','ADMIN',TRUE,$2) RETURNING id, user_code, role, group_code`,
      [`licadm${stamp}`, hashParola('Test1234!')],
    );
    admin = u.rows[0];
    const login = await request(app, 'POST', '/auth/login', {
      body: { user_code: admin.user_code, parola: 'Test1234!' },
    });
    assert.equal(login.status, 200, login.text);
    token = login.json.access_token;
    sessionId = login.json.session_id;
    const c = await pool.query(
      `INSERT INTO companies (company_code, company_name) VALUES ($1,$2) RETURNING id`,
      [`LIC${stamp}`.slice(0, 20), 'Lisans Test Firma'],
    );
    companyId = c.rows[0].id;
    createdCompanies.push(companyId);
  });

  after(async () => {
    if (createdLicenses.length) {
      await pool.query(`DELETE FROM system_licenses WHERE id = ANY($1::int[])`, [createdLicenses]).catch(() => null);
    }
    await pool.query(`DELETE FROM company_licenses WHERE company_id = ANY($1::int[])`, [createdCompanies]).catch(() => null);
    await pool.query(`DELETE FROM companies WHERE id = ANY($1::int[])`, [createdCompanies]).catch(() => null);
    await pool.query(`DELETE FROM user_sessions WHERE user_id=$1`, [admin.id]).catch(() => null);
    await pool.query(`DELETE FROM users WHERE id=$1`, [admin.id]).catch(() => null);
    await pool.end();
  });

  it('zorunlu alan, tarih sırası, negatif limit ve mükerrer kodu reddeder', async () => {
    const missing = await request(app, 'POST', '/lisanslar', { headers: headers(), body: { license_name: 'Eksik' } });
    assert.equal(missing.status, 400, missing.text);
    const order = await request(app, 'POST', '/lisanslar', {
      headers: headers(),
      body: {
        license_code: `LICA${stamp}`,
        license_name: 'Tarih',
        valid_from: '2026-05-10',
        valid_until: '2026-05-01',
        max_named_users: 5,
        max_companies: 2,
      },
    });
    assert.equal(order.status, 400, order.text);
    assert.match(order.json.hata, /bitiş tarihi/i);
    const negative = await request(app, 'POST', '/lisanslar', {
      headers: headers(),
      body: {
        license_code: `LICB${stamp}`,
        license_name: 'Negatif',
        max_named_users: -1,
        max_companies: 1,
      },
    });
    assert.equal(negative.status, 400, negative.text);
    const created = await request(app, 'POST', '/lisanslar', {
      headers: headers(),
      body: {
        license_code: `LICC${stamp}`,
        license_name: 'Geçerli',
        edition: 'Professional',
        max_named_users: 8,
        max_companies: 3,
        valid_from: '2026-03-01',
        valid_until: '2026-12-31',
        license_key: 'SECRETKEY99',
      },
    });
    assert.equal(created.status, 201, created.text);
    licenseId = created.json.id;
    createdLicenses.push(licenseId);
    assert.equal(created.json.valid_from, '2026-03-01');
    const dup = await request(app, 'POST', '/lisanslar', {
      headers: headers(),
      body: { license_code: `LICC${stamp}`, license_name: 'Tekrar', max_named_users: 2, max_companies: 1 },
    });
    assert.equal(dup.status, 409, dup.text);
    assert.equal(dup.json.hata, 'Bu lisans kodu zaten kayıtlı.');
    assert.equal(String(dup.json.hata).includes('duplicate'), false);
  });

  it('tarih alanını bir gün geri kaydırmaz ve anahtarı maskeler', async () => {
    const got = await request(app, 'GET', `/lisanslar/${licenseId}`, { headers: headers() });
    assert.equal(got.status, 200, got.text);
    assert.equal(got.json.valid_from, '2026-03-01');
    assert.equal(got.json.valid_until, '2026-12-31');
    assert.equal(String(got.json.license_key).endsWith('EY99'), true);
    assert.equal(String(got.json.license_key).includes('SECRET'), false);
    const upd = await request(app, 'PUT', `/lisanslar/${licenseId}`, {
      headers: headers(),
      body: { valid_from: '2026-03-01', valid_until: '2027-01-15', license_name: 'Geçerli' },
    });
    assert.equal(upd.status, 200, upd.text);
    assert.equal(upd.json.valid_from, '2026-03-01');
    assert.equal(upd.json.valid_until, '2027-01-15');
    const renew = await pool.query(`SELECT * FROM license_renewals WHERE system_license_id=$1`, [licenseId]);
    assert.ok(renew.rows.length >= 1);
    const audit = await pool.query(
      `SELECT table_name, old_value, new_value FROM audit_logs
       WHERE table_name='system_licenses' AND record_id=$1 ORDER BY id DESC LIMIT 1`,
      [licenseId],
    );
    assert.equal(audit.rows[0]?.table_name, 'system_licenses');
    assert.ok(audit.rows[0].old_value);
    assert.ok(audit.rows[0].new_value);
  });

  it('kullanım özeti yazmaz ve admin kullanıcıyı koltuktan saymaz', async () => {
    await pool.query(
      `INSERT INTO company_licenses (company_id, system_license_id, seat_named, seat_used, is_active)
       VALUES ($1,$2,5,0,TRUE)`,
      [companyId, licenseId],
    );
    const worker = await pool.query(
      `INSERT INTO users (user_code, username, first_name, last_name, role, group_code, is_active, password_hash, user_type)
       VALUES ($1,$1,'Isci','Kullanici','Personel',NULL,TRUE,$2,'kullanici') RETURNING id`,
      [`licwrk${stamp}`, hashParola('Test1234!')],
    );
    const passive = await pool.query(
      `INSERT INTO users (user_code, username, first_name, last_name, role, group_code, is_active, password_hash)
       VALUES ($1,$1,'Pasif','Kullanici','Personel',NULL,FALSE,$2) RETURNING id`,
      [`licpas${stamp}`, hashParola('Test1234!')],
    );
    await pool.query(`INSERT INTO user_company_permissions (user_id, company_id) VALUES ($1,$3),($2,$3),($4,$3)`, [
      worker.rows[0].id, passive.rows[0].id, companyId, admin.id,
    ]);
    const before = await pool.query(`SELECT seat_used FROM company_licenses WHERE company_id=$1`, [companyId]);
    const summary = await request(app, 'GET', `/lisanslar/ozet/kullanim?company_id=${companyId}`, {
      headers: headers({ 'x-firma-id': String(companyId) }),
    });
    assert.equal(summary.status, 200, summary.text);
    assert.equal(summary.json.seat_used, 1);
    const after = await pool.query(`SELECT seat_used FROM company_licenses WHERE company_id=$1`, [companyId]);
    assert.equal(after.rows[0].seat_used, before.rows[0].seat_used);
    await pool.query(`DELETE FROM user_company_permissions WHERE user_id = ANY($1::int[])`, [[worker.rows[0].id, passive.rows[0].id, admin.id]]);
    await pool.query(`DELETE FROM users WHERE id = ANY($1::int[])`, [[worker.rows[0].id, passive.rows[0].id]]);
  });

  it('süresi dolmuş lisans, kapalı modül, koltuk ve firma limitini engeller', async () => {
    await pool.query(`UPDATE system_licenses SET valid_until = CURRENT_DATE - 40, valid_from = CURRENT_DATE - 80 WHERE id=$1`, [licenseId]);
    const expired = await request(app, 'POST', '/sales_orders', {
      headers: headers({ 'x-firma-id': String(companyId) }),
      body: {},
    });
    assert.equal(expired.status, 402, expired.text);
    assert.equal(expired.json.kod, 'LISANS_GECERSIZ');

    await pool.query(`UPDATE system_licenses SET valid_until = CURRENT_DATE + 30, valid_from = CURRENT_DATE - 1 WHERE id=$1`, [licenseId]);
    const cl = await pool.query(`SELECT id FROM company_licenses WHERE company_id=$1`, [companyId]);
    await pool.query(`DELETE FROM license_module_seats WHERE company_license_id=$1`, [cl.rows[0].id]);
    await pool.query(
      `INSERT INTO license_module_seats (company_license_id, module_code, module_name, enabled, max_users)
       VALUES ($1,'SATIS','Satış',FALSE,1)`,
      [cl.rows[0].id],
    );
    const closed = await request(app, 'POST', '/sales_orders', {
      headers: headers({ 'x-firma-id': String(companyId) }),
      body: {},
    });
    assert.equal(closed.status, 403, closed.text);
    assert.equal(closed.json.kod, 'LISANS_MODUL_YOK');

    await pool.query(`UPDATE company_licenses SET seat_named=0 WHERE id=$1`, [cl.rows[0].id]);
    const seatUser = await pool.query(
      `INSERT INTO users (user_code, username, first_name, last_name, role, is_active, password_hash)
       VALUES ($1,$1,'Koltuk','Test','Personel',TRUE,$2) RETURNING id`,
      [`licseat${stamp}`, hashParola('Test1234!')],
    );
    await pool.query(`UPDATE company_licenses SET seat_named=1 WHERE id=$1`, [cl.rows[0].id]);
    const filler = await pool.query(
      `INSERT INTO users (user_code, username, first_name, last_name, role, is_active, password_hash)
       VALUES ($1,$1,'Dolu','Test','Personel',TRUE,$2) RETURNING id`,
      [`licfill${stamp}`, hashParola('Test1234!')],
    );
    await pool.query(`INSERT INTO user_company_permissions (user_id, company_id) VALUES ($1,$2)`, [filler.rows[0].id, companyId]);
    const seat = await request(app, 'PUT', `/users/${seatUser.rows[0].id}`, {
      headers: headers(),
      body: {
        first_name: 'Koltuk',
        last_name: 'Test',
        user_code: `licseat${stamp}`,
        username: `licseat${stamp}`,
        firma_yetkileri: [{ company_id: companyId }],
      },
    });
    assert.equal(seat.status, 409, seat.text);
    assert.equal(seat.json.kod, 'LISANS_KOLTUK_DOLU', seat.text);
    await pool.query(`DELETE FROM user_company_permissions WHERE user_id = ANY($1::int[])`, [[seatUser.rows[0].id, filler.rows[0].id]]);
    await pool.query(`DELETE FROM users WHERE id = ANY($1::int[])`, [[seatUser.rows[0].id, filler.rows[0].id]]);

    const limitCo = await request(app, 'POST', '/companies', {
      headers: headers(),
      body: { company_name: `Limit ${stamp}`, company_code: `LM${stamp}`.slice(0, 20) },
    });
    assert.equal(limitCo.status, 409, limitCo.text);
    assert.equal(limitCo.json.kod, 'LISANS_FIRMA_LIMITI');
  });

  it('Ed25519 imzasını doğrular', () => {
    const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
    process.env.LICENSE_PUBLIC_KEY = publicKey.export({ type: 'spki', format: 'pem' });
    const payload = {
      license_code: 'SIG1',
      edition: 'Enterprise',
      max_named_users: 10,
      max_concurrent_users: 5,
      max_companies: 2,
      valid_from: '2026-01-01',
      valid_until: '2026-12-31',
      modules: ['SATIS'],
    };
    const key = signLicensePayload(payload, privateKey);
    const ok = verifyLicenseKey(key, { ...payload, modules_json: ['SATIS'] });
    assert.equal(ok.signature_valid, true);
    const bad = verifyLicenseKey(`${key}x`, payload);
    assert.equal(bad.signature_valid, false);
    const unsigned = verifyLicenseKey('PLAIN-KEY', payload);
    assert.equal(unsigned.signature_valid, false);
  });
});
