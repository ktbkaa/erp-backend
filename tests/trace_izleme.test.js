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
const { runWithRequest } = require('../src/infra/istekBaglami');
const trace = require('../src/services/traceService');
const { classifyError, analyzeTrace } = require('../src/services/traceAnaliz');
require('./helpers/testVeriTemizligi').kur();

function buildApp() {
  const { authOptional, authRequired } = require('../src/middleware/authJwt');
  const { authorizeRequest } = require('../src/middleware/authorize');
  const { errorHandler, notFoundHandler } = require('../src/middleware/errorHandler');
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.id = req.get('x-request-id') || `req-${Date.now()}`;
    next();
  });
  app.use(authOptional);
  app.use(authRequired);
  app.use(authorizeRequest);
  app.use(require('../src/middleware/oturumTakip').oturumTakip);
  app.use(require('../src/middleware/traceIzle').traceIzle);
  app.use('/auth', require('../routes/auth'));
  app.use('/trace', require('../routes/trace'));
  app.use('/companies', require('../routes/companies'));
  app.post('/items', (_req, res) => {
    res.status(400).json({ hata: 'Stok adı zorunludur.', kod: 'STOK_AD_ZORUNLU' });
  });
  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}

describe('trace izleme ve hata analizi', () => {
  const app = buildApp();
  const stamp = Date.now();
  let admin;
  let user;
  let other;
  let userToken;
  let adminToken;
  let otherToken;
  let traceRow;

  async function login(code) {
    const res = await request(app, 'POST', '/auth/login', {
      body: { user_code: code, parola: 'Test1234!' },
    });
    assert.equal(res.status, 200, res.text);
    return res.json;
  }

  function auth(token, sessionId) {
    return {
      authorization: `Bearer ${token}`,
      'x-session-id': sessionId,
      'x-request-id': `req-${stamp}`,
      'x-screen-id': 'trace-izleme',
    };
  }

  before(async () => {
    const mk = async (code, role, group) => {
      const r = await pool.query(
        `INSERT INTO users (user_code, username, first_name, last_name, role, group_code, is_active, password_hash)
         VALUES ($1,$1,'Trace','Kullanici',$2,$3,TRUE,$4) RETURNING id, user_code, role, group_code`,
        [code, role, group, hashParola('Test1234!')],
      );
      return r.rows[0];
    };
    admin = await mk(`tradm${stamp}`, 'Yonetici', 'ADMIN');
    user = await mk(`trusr${stamp}`, 'Kullanici', null);
    other = await mk(`troth${stamp}`, 'Kullanici', null);
    const u = await login(user.user_code);
    userToken = u.access_token;
    user.session_id = u.session_id;
    const a = await login(admin.user_code);
    adminToken = a.access_token;
    admin.session_id = a.session_id;
    const o = await login(other.user_code);
    otherToken = o.access_token;
    other.session_id = o.session_id;
  });

  after(async () => {
    const ids = [admin.id, user.id, other.id];
    await pool.query(`DELETE FROM trace_sessions WHERE user_id = ANY($1::int[])`, [ids]).catch(() => null);
    await pool.query(`DELETE FROM user_sessions WHERE user_id = ANY($1::int[])`, [ids]).catch(() => null);
    await pool.query(`DELETE FROM users WHERE id = ANY($1::int[])`, [ids]).catch(() => null);
    await pool.end();
  });

  it('trace başlatınca benzersiz numara üretir ve ikinci trace açılmaz', async () => {
    const started = await request(app, 'POST', '/trace/baslat', {
      headers: auth(userToken, user.session_id),
      body: {},
    });
    assert.equal(started.status, 201, started.text);
    assert.match(started.json.trace_no, /^TRC-\d{8}-[A-F0-9]{6}$/);
    traceRow = started.json;
    const again = await request(app, 'POST', '/trace/baslat', {
      headers: auth(userToken, user.session_id),
      body: {},
    });
    assert.equal(again.status, 409, again.text);
    const otherStart = await request(app, 'POST', '/trace/baslat', {
      headers: auth(otherToken, other.session_id),
      body: {},
    });
    assert.equal(otherStart.status, 201, otherStart.text);
    assert.notEqual(otherStart.json.trace_no, traceRow.trace_no);
    await request(app, 'POST', '/trace/durdur', {
      headers: auth(otherToken, other.session_id),
      body: {},
    });
  });

  it('ekran geçişi, API, SQL, yazma ve transaction olaylarını kaydeder', async () => {
    const ui = await request(app, 'POST', '/trace/olay', {
      headers: auth(userToken, user.session_id),
      body: { user_action: 'Ekran açma: items', screen_id: 'stok-kartlari', module_name: 'stok' },
    });
    assert.equal(ui.status, 200, ui.text);
    const listed = await request(app, 'GET', '/companies', {
      headers: auth(userToken, user.session_id),
    });
    assert.ok(listed.status < 500, listed.text);
    await runWithRequest({ userId: user.id, requestId: `req-${stamp}`, correlationId: `cor-${stamp}`, screenId: 'stok-kartlari' }, async () => {
      await pool.query('SELECT $1::text AS password', ['gizli-parola']);
      await pool.query(
        `INSERT INTO audit_logs (table_name, record_id, action, user_code) VALUES ('trace_test', $1, 'TEST', $2)`,
        [traceRow.id, user.user_code],
      );
      await pool.query(`UPDATE audit_logs SET action='TEST' WHERE table_name='trace_test' AND record_id=$1`, [traceRow.id]);
      await pool.query(`DELETE FROM audit_logs WHERE table_name='trace_test' AND record_id=$1`, [traceRow.id]);
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        await client.query('SELECT 1');
        await client.query('COMMIT');
        await client.query('BEGIN');
        await client.query('ROLLBACK');
      } finally {
        client.release();
      }
      await pool.query(
        `INSERT INTO user_sessions (session_uid, user_id, user_code) VALUES ($1, -1, 'trace-fk')`,
        [`fk-${stamp}`],
      ).catch(() => null);
    });
    await new Promise((resolve) => setTimeout(resolve, 250));
    await trace.flushQueue();
    await trace.flushQueue();
    const events = await pool.query(
      `SELECT * FROM trace_events WHERE trace_id=$1 ORDER BY seq_no`,
      [traceRow.id],
    );
    const types = events.rows.map((r) => r.event_type);
    const actions = events.rows.map((r) => r.user_action).join(' | ');
    assert.ok(actions.includes('Ekran açma: items'), actions);
    assert.ok(types.includes('SAYFA') || types.includes('API') || types.includes('SERVICE'), types.join(','));
    assert.ok(types.includes('SQL'), types.join(','));
    assert.ok(events.rows.some((r) => r.sql_command === 'SELECT' && r.sql_duration_ms != null));
    assert.ok(events.rows.some((r) => r.sql_command === 'INSERT'));
    assert.ok(events.rows.some((r) => r.sql_command === 'UPDATE'));
    assert.ok(events.rows.some((r) => r.sql_command === 'DELETE'));
    assert.ok(types.includes('TX_BEGIN'), types.join(','));
    assert.ok(types.includes('TX_COMMIT'), types.join(','));
    assert.ok(types.includes('TX_ROLLBACK'), types.join(','));
    const secret = events.rows.find((r) => String(r.sql_text || '').includes('password'));
    assert.ok(secret);
    assert.equal(String(secret.sql_params || '').includes('gizli-parola'), false);
    const seq = events.rows.map((r) => r.seq_no);
    assert.deepEqual(seq, [...seq].sort((a, b) => a - b));
  });

  it('PostgreSQL hatasını sınıflandırır ve Türkçe özet üretir', () => {
    const fk = classifyError({ error_code: '23503' });
    assert.match(fk.aciklama, /bağlı/);
    const uq = classifyError({ error_code: '23505' });
    assert.match(uq.aciklama, /zaten mevcut/);
    assert.equal(classifyError({ error_code: '23502' }).kategori, 'not_null');
    assert.equal(classifyError({ error_code: '40P01' }).kategori, 'deadlock');
    assert.equal(classifyError({ error_code: '57014' }).kategori, 'timeout');
    assert.equal(classifyError({ error_code: '08006' }).kategori, 'connection');
    const analysis = analyzeTrace([
      { seq_no: 1, event_type: 'API', user_action: 'POST /uretim', correlation_id: 'c1' },
      { seq_no: 2, event_type: 'SQL', sql_text: 'insert into production_orders', error_code: '23503', error_message: 'fk', severity: 'hata', correlation_id: 'c1', table_name: 'production_orders' },
      { seq_no: 3, event_type: 'API', http_status: 409, error_code: '409', error_message: 'HTTP 409', severity: 'hata', correlation_id: 'c1' },
      { seq_no: 4, event_type: 'TX_ROLLBACK', tx_state: 'ROLLBACK', correlation_id: 'c1' },
      { seq_no: 5, event_type: 'SQL', error_code: '23503', error_message: 'fk', severity: 'hata', correlation_id: 'c1' },
    ]);
    assert.match(analysis.summary_text, /bağlı|hata/i);
    assert.equal(analysis.tx_outcome, 'ROLLBACK');
    assert.equal(analysis.analysis_json.zincirler[0].root_seq, 2);
    assert.ok(analysis.analysis_json.ikincil.includes(3));
    assert.ok(analysis.analysis_json.tekrarlar.length >= 1);
  });

  it('trace durunca tamamlanır ve aktif kayıt sayfa yenilemesinden sonra durur', async () => {
    const active = await request(app, 'GET', '/trace/aktif', {
      headers: auth(userToken, user.session_id),
    });
    assert.equal(active.status, 200, active.text);
    assert.equal(active.json.trace_no, traceRow.trace_no);
    const stopped = await request(app, 'POST', '/trace/durdur', {
      headers: auth(userToken, user.session_id),
      body: {},
    });
    assert.equal(stopped.status, 200, stopped.text);
    assert.equal(stopped.json.status, 'TAMAMLANDI');
    assert.ok(stopped.json.ended_at);
    assert.equal(stopped.json.trace_no, traceRow.trace_no);
    const after = await request(app, 'GET', '/trace/aktif', {
      headers: auth(userToken, user.session_id),
    });
    assert.equal(after.json, null);
    const detail = await request(app, 'GET', `/trace/${traceRow.id}`, {
      headers: auth(userToken, user.session_id),
    });
    assert.equal(detail.status, 200, detail.text);
    assert.ok(detail.json.analiz);
    const fk = await pool.query(
      `SELECT * FROM trace_events WHERE trace_id=$1 AND error_code='23503' ORDER BY seq_no LIMIT 1`,
      [traceRow.id],
    );
    assert.ok(fk.rows[0], 'foreign key hatası kaydedilmedi');
    const around = await request(app, 'GET', `/trace/${traceRow.id}/olaylar/${fk.rows[0].id}/cevre`, {
      headers: auth(userToken, user.session_id),
    });
    assert.equal(around.status, 200, around.text);
    assert.ok(around.json.length >= 1);
  });

  it('yetkisiz kullanıcı başka trace detayını göremez ve kayıt silinemez', async () => {
    const denied = await request(app, 'GET', `/trace/${traceRow.id}`, {
      headers: auth(otherToken, other.session_id),
    });
    assert.equal(denied.status, 403, denied.text);
    const adminOk = await request(app, 'GET', `/trace/${traceRow.id}`, {
      headers: auth(adminToken, admin.session_id),
    });
    assert.equal(adminOk.status, 200, adminOk.text);
    const del = await request(app, 'DELETE', `/trace/${traceRow.id}`, {
      headers: auth(adminToken, admin.session_id),
    });
    assert.equal(del.status, 405, del.text);
  });

  it('yüksek hacimli olayları sayfalar', async () => {
    const started = await request(app, 'POST', '/trace/baslat', {
      headers: auth(userToken, user.session_id),
      body: {},
    });
    assert.equal(started.status, 201, started.text);
    await runWithRequest({ userId: user.id, requestId: 'bulk', correlationId: 'bulk' }, async () => {
      for (let i = 0; i < 120; i += 1) {
        await trace.recordForCurrent({ event_type: 'UI', user_action: `Toplu ${i}`, severity: 'bilgi' });
      }
    });
    await new Promise((resolve) => setTimeout(resolve, 250));
    await trace.flushQueue();
    await trace.flushQueue();
    const t0 = Date.now();
    const page = await request(app, 'GET', `/trace/${started.json.id}/olaylar?limit=50&page=2`, {
      headers: auth(userToken, user.session_id),
    });
    assert.equal(page.status, 200, page.text);
    assert.equal(page.json.kayitlar.length, 50);
    assert.ok(page.json.toplam >= 120);
    assert.ok(Date.now() - t0 < 2000);
    await request(app, 'POST', '/trace/durdur', {
      headers: auth(userToken, user.session_id),
      body: {},
    });
  });

  it('hatalı işlem gerçek hata metnini kaydeder, sayfa açılışından ayrılır ve senaryo üretir', async () => {
    const started = await request(app, 'POST', '/trace/baslat', {
      headers: auth(adminToken, admin.session_id),
      body: {},
    });
    assert.equal(started.status, 201, started.text);
    const ui = await request(app, 'POST', '/trace/olay', {
      headers: auth(adminToken, admin.session_id),
      body: { user_action: 'Ekran açma: stok-karti', screen_id: 'stok-karti', olay_sinifi: 'sayfa' },
    });
    assert.equal(ui.status, 200, ui.text);
    const listed = await request(app, 'GET', '/companies', {
      headers: { ...auth(adminToken, admin.session_id), 'x-screen-id': 'stok-karti' },
    });
    assert.ok(listed.status < 500, listed.text);
    const failed = await request(app, 'POST', '/items', {
      headers: { ...auth(adminToken, admin.session_id), 'x-screen-id': 'stok-karti' },
      body: {},
    });
    assert.equal(failed.status, 400, failed.text);
    await new Promise((resolve) => setTimeout(resolve, 250));
    await trace.flushQueue();
    await trace.flushQueue();
    const hatalar = await request(app, 'GET', `/trace/${started.json.id}/olaylar?grup=hata&limit=50&page=1`, {
      headers: auth(adminToken, admin.session_id),
    });
    assert.equal(hatalar.status, 200, hatalar.text);
    const hataMetin = (hatalar.json.kayitlar || []).map((e) => `${e.error_message || ''} ${e.user_action || ''}`).join(' | ');
    assert.match(hataMetin, /Stok adı zorunludur/, hataMetin);
    const islem = await request(app, 'GET', `/trace/${started.json.id}/olaylar?grup=islem&limit=50&page=1`, {
      headers: auth(adminToken, admin.session_id),
    });
    assert.equal(islem.status, 200, islem.text);
    const islemText = (islem.json.kayitlar || []).map((e) => e.user_action || '').join(' | ');
    assert.match(islemText, /İşlem hata: Stok adı zorunludur|POST \/items/, islemText);
    assert.equal(islemText.includes('Ekran açma: stok-karti'), false, islemText);
    const sayfa = await request(app, 'GET', `/trace/${started.json.id}/olaylar?grup=sayfa&limit=50&page=1`, {
      headers: auth(adminToken, admin.session_id),
    });
    assert.equal(sayfa.status, 200, sayfa.text);
    const sayfaText = (sayfa.json.kayitlar || []).map((e) => e.user_action || '').join(' | ');
    assert.match(sayfaText, /Ekran açma: stok-karti|Sayfa/, sayfaText);
    const senaryo = await request(app, 'GET', `/trace/${started.json.id}/senaryo`, {
      headers: auth(adminToken, admin.session_id),
    });
    assert.equal(senaryo.status, 200, senaryo.text);
    assert.ok(senaryo.json.olay_sayisi >= 3, senaryo.text);
    assert.match(senaryo.json.script, /Stok adı zorunludur/);
    assert.match(senaryo.json.script, /Ekran açma: stok-karti/);
    await request(app, 'POST', '/trace/durdur', {
      headers: auth(adminToken, admin.session_id),
      body: {},
    });
  });

  it('yönetici başka kullanıcı için trace başlatıp durdurabilir', async () => {
    const started = await request(app, 'POST', '/trace/baslat', {
      headers: auth(adminToken, admin.session_id),
      body: { user_id: other.id },
    });
    assert.equal(started.status, 201, started.text);
    assert.equal(started.json.user_id, other.id);
    const stopped = await request(app, 'POST', '/trace/durdur', {
      headers: auth(adminToken, admin.session_id),
      body: { user_id: other.id },
    });
    assert.equal(stopped.status, 200, stopped.text);
    assert.equal(stopped.json.status, 'TAMAMLANDI');
  });
});
