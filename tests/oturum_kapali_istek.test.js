/**
 * Sistem tarafından kapatılan (boşta kalan) eski oturum, oturum kimliği taşımayan yeni istekleri engellememeli;
 * oturum kimliğini açıkça gönderen istek ise kapalı oturuma bağlanır ve reddedilir.
 */
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('./helpers/app');
const oturum = require('../src/services/oturumService');
require('./helpers/testVeriTemizligi').kur();

describe('Kapalı oturum ve oturumsuz istek', () => {
  let pool;
  let user;
  let sid;

  before(async () => {
    ({ pool } = createApp());
    await pool.query(`DELETE FROM users WHERE user_code='OT_KAPALI'`);
    user = (await pool.query(
      `INSERT INTO users (first_name,last_name,user_code,username,role,is_active)
       VALUES ('Oturum','Test','OT_KAPALI','OT_KAPALI','Personel',TRUE) RETURNING id, user_code`,
    )).rows[0];
    const s = await pool.query(
      `INSERT INTO user_sessions (user_id, user_code, status, close_reason, closed_by, session_uid, login_at)
       VALUES ($1,$2,'Atildi','Bağlantı koptu ve aktif işlem yok','sistem', gen_random_uuid()::text, now() - interval '1 day')
       RETURNING session_uid`,
      [user.id, user.user_code],
    ).catch(async () => (await pool.query(
      `INSERT INTO user_sessions (user_id, user_code, status, close_reason, closed_by, login_at)
       VALUES ($1,$2,'Atildi','Bağlantı koptu ve aktif işlem yok','sistem', now() - interval '1 day') RETURNING session_uid`,
      [user.id, user.user_code],
    )));
    sid = s.rows[0].session_uid;
  });

  after(async () => {
    await pool.query(`DELETE FROM user_sessions WHERE user_id=$1`, [user.id]);
    await pool.query(`DELETE FROM users WHERE id=$1`, [user.id]);
  });

  const istek = (headers = {}) => ({ user: { id: user?.id }, get: (k) => headers[String(k).toLowerCase()] });

  it('oturum kimliği olmayan istek kapalı eski oturuma bağlanmaz', async () => {
    assert.equal(await oturum.sessionForRequest(istek()), null);
  });

  it('kapalı oturumun kimliğini açıkça gönderen istek o oturuma bağlanır (engellenebilir)', async () => {
    const s = await oturum.sessionForRequest(istek({ 'x-session-id': sid }));
    assert.ok(s);
    assert.equal(s.status, 'Atildi');
  });
});
