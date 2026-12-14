const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
require('dotenv').config();
if (process.env.ERP_AUTH_SOFT == null) process.env.ERP_AUTH_SOFT = '1';
process.env.ERP_AUTH_LOCAL_BYPASS = '0';
process.env.ERP_LOCAL_DEFAULT_USER = '';

const pool = require('../db');
const { request } = require('./helpers/app');
const { hashParola } = require('../src/utils/parola');
const oturum = require('../src/services/oturumService');
require('./helpers/testVeriTemizligi').kur();

function buildApp() {
  const { authOptional, authRequired } = require('../src/middleware/authJwt');
  const { authorizeRequest } = require('../src/middleware/authorize');
  const { errorHandler, notFoundHandler } = require('../src/middleware/errorHandler');
  const app = express();
  app.use(express.json());
  app.use(authOptional);
  app.use(authRequired);
  app.use(authorizeRequest);
  app.use(require('../src/middleware/oturumTakip').oturumTakip);
  app.use('/auth', require('../routes/auth'));
  app.use('/kullanici-takip', require('../routes/kullanici_takip'));
  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}

describe('kullanıcı takip ve lisans', () => {
  const app = buildApp();
  const stamp = Date.now();
  let admin;
  let user;
  let other;

  before(async () => {
    const mk = async (code, role, group) => {
      const r = await pool.query(
        `INSERT INTO users (user_code, username, first_name, last_name, role, group_code, is_active, password_hash)
         VALUES ($1,$1,'Test','Kullanici',$2,$3,TRUE,$4) RETURNING id, user_code, role, group_code`,
        [code, role, group, hashParola('Test1234!')],
      );
      return r.rows[0];
    };
    admin = await mk(`adm${stamp}`, 'Yonetici', 'ADMIN');
    user = await mk(`usr${stamp}`, 'Kullanici', null);
    other = await mk(`oth${stamp}`, 'Kullanici', null);
  });

  after(async () => {
    const ids = [admin.id, user.id, other.id];
    await pool.query(`DELETE FROM license_usage_records WHERE user_id = ANY($1::int[])`, [ids]).catch(() => null);
    await pool.query(`DELETE FROM user_sessions WHERE user_id = ANY($1::int[])`, [ids]).catch(() => null);
    await pool.query(`DELETE FROM users WHERE id = ANY($1::int[])`, [ids]).catch(() => null);
    await pool.end();
  });

  async function login(code, ua = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/120.0.0.0') {
    return request(app, 'POST', '/auth/login', {
      headers: { 'user-agent': ua, 'x-forwarded-for': '203.0.113.10' },
      body: { user_code: code, parola: 'Test1234!' },
    });
  }

  it('giriş oturum açar, listede görünür ve lisansı artırır', async () => {
    const before = await oturum.summary();
    const res = await login(user.user_code);
    assert.equal(res.status, 200, res.text);
    assert.ok(res.json.session_id);
    const list = await oturum.listSessions();
    const row = list.find((r) => r.session_uid === res.json.session_id);
    assert.ok(row);
    assert.equal(row.ip_address, '203.0.113.10');
    assert.equal(row.os_name, 'Windows');
    assert.equal(row.browser_name, 'Chrome');
    const after = await oturum.summary();
    assert.equal(after.lisans_kullanilan, before.lisans_kullanilan + 1);
  });

  it('çıkış lisansı serbest bırakır', async () => {
    const res = await login(other.user_code);
    assert.equal(res.status, 200, res.text);
    const before = await oturum.summary();
    const out = await request(app, 'POST', '/auth/logout', {
      headers: { authorization: `Bearer ${res.json.access_token}` },
      body: { refresh_token: res.json.refresh_token },
    });
    assert.equal(out.status, 200, out.text);
    const after = await oturum.summary();
    assert.ok(after.lisans_kullanilan <= before.lisans_kullanilan - 1);
  });

  it('yönetici oturumu sonlandırınca kullanıcı yeni işlem yapamaz', async () => {
    const adminLogin = await login(admin.user_code);
    const userLogin = await login(user.user_code);
    const session = await pool.query(`SELECT id FROM user_sessions WHERE session_uid=$1`, [userLogin.json.session_id]);
    const kick = await request(app, 'POST', `/kullanici-takip/${session.rows[0].id}/at`, {
      headers: {
        authorization: `Bearer ${adminLogin.json.access_token}`,
        'x-session-id': adminLogin.json.session_id,
        'x-kullanici-kodu': admin.user_code,
      },
      body: { reason: 'test' },
    });
    assert.equal(kick.status, 200, kick.text);
    const blocked = await request(app, 'POST', '/kullanici-takip/heartbeat', {
      headers: {
        authorization: `Bearer ${userLogin.json.access_token}`,
        'x-session-id': userLogin.json.session_id,
      },
      body: {},
    });
    assert.equal(blocked.status, 401, blocked.text);
  });

  it('işlem durdurma oturumu açık tutar ve izin yeniden verilir', async () => {
    const adminLogin = await login(admin.user_code);
    const userLogin = await login(user.user_code);
    const session = await pool.query(`SELECT id FROM user_sessions WHERE session_uid=$1`, [userLogin.json.session_id]);
    const headers = {
      authorization: `Bearer ${adminLogin.json.access_token}`,
      'x-session-id': adminLogin.json.session_id,
    };
    const stop = await request(app, 'POST', `/kullanici-takip/${session.rows[0].id}/islemleri-durdur`, {
      headers, body: {},
    });
    assert.equal(stop.status, 200, stop.text);
    const row = await pool.query(`SELECT status, operations_blocked, license_held FROM user_sessions WHERE id=$1`, [session.rows[0].id]);
    assert.equal(row.rows[0].operations_blocked, true);
    assert.equal(row.rows[0].license_held, true);
    const blocked = await request(app, 'POST', '/kullanici-takip/heartbeat', {
      headers: {
        authorization: `Bearer ${userLogin.json.access_token}`,
        'x-session-id': userLogin.json.session_id,
      },
      body: {},
    });
    assert.equal(blocked.status, 200, blocked.text);
    const allow = await request(app, 'POST', `/kullanici-takip/${session.rows[0].id}/izin-ver`, {
      headers, body: {},
    });
    assert.equal(allow.status, 200, allow.text);
    const again = await pool.query(`SELECT operations_blocked FROM user_sessions WHERE id=$1`, [session.rows[0].id]);
    assert.equal(again.rows[0].operations_blocked, false);
  });

  it('açık transaction yönetici durdurunca geri alınır', async () => {
    const adminLogin = await login(admin.user_code);
    const userLogin = await login(user.user_code);
    const session = await pool.query(`SELECT id FROM user_sessions WHERE session_uid=$1`, [userLogin.json.session_id]);
    const client = await pool.connect();
    client.on('error', () => {});
    try {
      await client.query('BEGIN');
      const marker = `KT${stamp}`;
      await client.query(
        `INSERT INTO user_session_events (session_id, event_type, detail) VALUES ($1,'TEST',$2)`,
        [session.rows[0].id, marker],
      );
      const op = await pool.query(
        `INSERT INTO user_active_operations (session_id, user_id, request_path, method, backend_pid, status)
         VALUES ($1,$2,'/test','POST',$3,'Calisiyor') RETURNING id`,
        [session.rows[0].id, user.id, client.processID],
      );
      const report = await oturum.stopOperations(session.rows[0].id, { keepSession: true });
      assert.ok(report.length >= 1);
      await new Promise((r) => setTimeout(r, 400));
      const left = await pool.query(`SELECT 1 FROM user_session_events WHERE detail=$1`, [marker]);
      assert.equal(left.rowCount, 0);
      assert.ok(op.rows[0].id);
    } finally {
      try { await client.query('ROLLBACK'); } catch (_) { /* bağlantı sonlandı */ }
      client.release();
    }
  });

  it('kopan oturum işaretlenir ve boşta kalınca kapanır', async () => {
    const res = await login(user.user_code);
    const session = await pool.query(`SELECT id FROM user_sessions WHERE session_uid=$1`, [res.json.session_id]);
    await pool.query(`UPDATE user_sessions SET last_activity_at = now() - interval '2 minutes' WHERE id=$1`, [session.rows[0].id]);
    await oturum.sweepSessions(new Date());
    const mid = await pool.query(`SELECT status FROM user_sessions WHERE id=$1`, [session.rows[0].id]);
    assert.equal(mid.rows[0].status, 'Koptu');
    await pool.query(`UPDATE user_sessions SET last_activity_at = now() - interval '6 minutes', status='Koptu' WHERE id=$1`, [session.rows[0].id]);
    await oturum.sweepSessions(new Date());
    const end = await pool.query(`SELECT status, license_held FROM user_sessions WHERE id=$1`, [session.rows[0].id]);
    assert.equal(end.rows[0].status, 'Atildi');
    assert.equal(end.rows[0].license_held, false);
  });

  it('eşzamanlı girişlerde lisans sınırı aşılmaz', async () => {
    const before = await pool.query(`SELECT id, max_concurrent_users FROM system_licenses WHERE is_active IS DISTINCT FROM FALSE`);
    const used = await pool.query(`SELECT COUNT(*)::int AS n FROM user_sessions WHERE license_held=TRUE AND status IN ('Aktif','Pasif','Askida','Koptu')`);
    const target = used.rows[0].n + 1;
    const extras = [];
    let createdLicenseId = null;
    try {
      if (!before.rows.length) {
        const created = await pool.query(
          `INSERT INTO system_licenses (license_code, license_name, edition, max_named_users, max_concurrent_users, max_companies, is_active)
           VALUES ($1,'CI lisans','Enterprise',50,$2,1,TRUE) RETURNING id`,
          [`LICCAP${stamp}`, target],
        );
        createdLicenseId = created.rows[0].id;
      }
      await pool.query(`UPDATE system_licenses SET max_concurrent_users=$1 WHERE is_active IS DISTINCT FROM FALSE`, [target]);
      for (let i = 0; i < 3; i += 1) {
        const code = `lic${stamp}${i}`;
        const r = await pool.query(
          `INSERT INTO users (user_code, username, first_name, last_name, role, group_code, is_active, password_hash)
           VALUES ($1,$1,'Test','Lisans','Kullanici',NULL,TRUE,$2) RETURNING id, user_code`,
          [code, hashParola('Test1234!')],
        );
        extras.push(r.rows[0]);
      }
      const results = await Promise.all(extras.map((u, i) => login(u.user_code, `Mozilla/5.0 (X11; Linux x86_64) Firefox/${120 + i}.0`)));
      const ok = results.filter((r) => r.status === 200);
      const full = results.filter((r) => r.status === 409);
      assert.ok(results.every((r) => r.status === 200 || r.status === 409), results.map((r) => `${r.status}:${r.text}`).join(' | '));
      assert.ok(ok.length <= 1, results.map((r) => r.status).join(','));
      assert.ok(full.length >= 2, results.map((r) => `${r.status}:${r.text}`).join(' | '));
      assert.ok(full.every((r) => r.json.kod === 'LISANS_DOLU' || r.json.kod === 'LISANS_ESZAMANLI_LIMIT'));
      const after = await pool.query(`SELECT COUNT(*)::int AS n FROM user_sessions WHERE license_held=TRUE AND status IN ('Aktif','Pasif','Askida','Koptu')`);
      assert.ok(after.rows[0].n <= target);
    } finally {
      for (const row of before.rows) {
        await pool.query(`UPDATE system_licenses SET max_concurrent_users=$2 WHERE id=$1`, [row.id, row.max_concurrent_users]);
      }
      if (createdLicenseId) await pool.query(`DELETE FROM system_licenses WHERE id=$1`, [createdLicenseId]);
      const ids = extras.map((u) => u.id);
      if (ids.length) {
        await pool.query(`DELETE FROM license_usage_records WHERE user_id = ANY($1::int[])`, [ids]);
        await pool.query(`DELETE FROM user_sessions WHERE user_id = ANY($1::int[])`, [ids]);
        await pool.query(`DELETE FROM users WHERE id = ANY($1::int[])`, [ids]);
      }
    }
  });

  it('ekran paylaşımı kabul ve ret kaydı tutar', async () => {
    const adminLogin = await login(admin.user_code);
    const userLogin = await login(user.user_code);
    const session = await pool.query(`SELECT id FROM user_sessions WHERE session_uid=$1`, [userLogin.json.session_id]);
    const created = await request(app, 'POST', `/kullanici-takip/${session.rows[0].id}/ekran-paylasim`, {
      headers: {
        authorization: `Bearer ${adminLogin.json.access_token}`,
        'x-session-id': adminLogin.json.session_id,
      },
      body: {},
    });
    assert.equal(created.status, 201, created.text);
    const reject = await request(app, 'POST', `/kullanici-takip/paylasim/${created.json.id}/yanit`, {
      headers: {
        authorization: `Bearer ${userLogin.json.access_token}`,
        'x-session-id': userLogin.json.session_id,
      },
      body: { kabul: false },
    });
    assert.equal(reject.status, 200, reject.text);
    assert.equal(reject.json.status, 'Red');
    const created2 = await request(app, 'POST', `/kullanici-takip/${session.rows[0].id}/ekran-paylasim`, {
      headers: {
        authorization: `Bearer ${adminLogin.json.access_token}`,
        'x-session-id': adminLogin.json.session_id,
      },
      body: {},
    });
    const accept = await request(app, 'POST', `/kullanici-takip/paylasim/${created2.json.id}/yanit`, {
      headers: {
        authorization: `Bearer ${userLogin.json.access_token}`,
        'x-session-id': userLogin.json.session_id,
      },
      body: { kabul: true },
    });
    assert.equal(accept.status, 200, accept.text);
    assert.equal(accept.json.status, 'Kabul');
  });

  it('yetkisiz kullanıcı yönetim işlemi yapamaz', async () => {
    const userLogin = await login(user.user_code);
    const denied = await request(app, 'GET', '/kullanici-takip', {
      headers: {
        authorization: `Bearer ${userLogin.json.access_token}`,
        'x-session-id': userLogin.json.session_id,
      },
    });
    assert.equal(denied.status, 403, denied.text);
  });
});
