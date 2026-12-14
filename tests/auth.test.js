const { describe, it, before } = require('node:test');
const assert = require('node:assert/strict');
const { createApp, request } = require('./helpers/app');
require('./helpers/testVeriTemizligi').kur();

describe('auth JWT', () => {
  let app, pool;
  before(() => {
    ({ app, pool } = createApp());
  });

  it('login access_token döner', async () => {
    // En az bir kullanıcı
    await pool.query(
      `INSERT INTO users (first_name, last_name, user_code, is_active)
       VALUES ('Test','User','TEST_AUTH',TRUE)
       ON CONFLICT DO NOTHING`
    ).catch(async () => {
      await pool.query(
        `UPDATE users SET is_active=TRUE WHERE user_code='TEST_AUTH'`
      ).catch(() => {});
    });
    // user_code unique olmayabilir — upsert manuel
    const u = await pool.query(`SELECT id FROM users WHERE user_code='TEST_AUTH'`);
    if (!u.rows[0]) {
      await pool.query(
        `INSERT INTO users (first_name, last_name, user_code, is_active) VALUES ('Test','User','TEST_AUTH',TRUE)`
      );
    }

    const res = await request(app, 'POST', '/auth/login', {
      body: { user_code: 'TEST_AUTH' },
    });
    assert.equal(res.status, 200);
    assert.ok(res.json.access_token, 'access_token olmalı');
    assert.ok(res.json.refresh_token, 'refresh_token olmalı');
  });

  it('AUTH_ZORUNLU iken header spoof 401', async () => {
    const prevSoft = process.env.ERP_AUTH_SOFT;
    const prevReq = process.env.ERP_AUTH_REQUIRED;
    delete process.env.ERP_AUTH_SOFT;
    process.env.ERP_AUTH_REQUIRED = 'true';
    await pool.query(
      `UPDATE system_parameters SET value='Evet' WHERE parameter_code='AUTH_ZORUNLU'`
    );
    try {
      const res = await request(app, 'GET', '/kokpit/ozet', {
        headers: { 'X-Kullanici-Kodu': 'TEST_AUTH' },
      });
      assert.ok(res.status === 401 || res.status === 403, `beklenen 401/403, gelen ${res.status}`);
    } finally {
      if (prevSoft == null) delete process.env.ERP_AUTH_SOFT;
      else process.env.ERP_AUTH_SOFT = prevSoft;
      if (prevReq == null) delete process.env.ERP_AUTH_REQUIRED;
      else process.env.ERP_AUTH_REQUIRED = prevReq;
      await pool.query(
        `UPDATE system_parameters SET value='Evet' WHERE parameter_code='AUTH_ZORUNLU'`
      );
    }
  });

  it('JWT ile kokpit 200', async () => {
    const login = await request(app, 'POST', '/auth/login', {
      body: { user_code: 'TEST_AUTH' },
    });
    const res = await request(app, 'GET', '/kokpit/ozet', {
      headers: { Authorization: `Bearer ${login.json.access_token}` },
    });
    assert.equal(res.status, 200);
    assert.equal(typeof res.json.acik_satis_siparis, 'number');
  });
});
