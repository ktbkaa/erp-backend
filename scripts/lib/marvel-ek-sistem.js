'use strict';

/**
 * MARVEL — Sistem: kullanıcı oturumları, trace izleri (başarılı ve hatalı), lisans kullanım kayıtları.
 */
const { BASE_URL, log } = require('./marvel-common');
const { demoPassword } = require('./demoCredentials');
const { addDays, START, ts, step, pool, get, post } = require('./marvel-ek-common');

const CIHAZLAR = [
  ['Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36', 'Windows'],
  ['Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15', 'macOS'],
  ['Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0 Safari/537.36', 'Linux'],
  ['Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:127.0) Gecko/20100101 Firefox/127.0', 'Windows'],
];

async function call(token, method, path, body, firmaId, ua) {
  const res = await fetch(BASE_URL + path, {
    method,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, 'X-Firma-Id': String(firmaId), 'User-Agent': ua },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch (_) { data = { raw: text }; }
  return { status: res.status, data };
}

async function login(username, ua, firmaId) {
  const res = await fetch(`${BASE_URL}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'User-Agent': ua, 'X-Firma-Id': String(firmaId) },
    body: JSON.stringify({ username, password: demoPassword() }),
  });
  const data = await res.json().catch(() => ({}));
  if (!data.access_token) throw new Error(`${username} girişi başarısız: ${data.hata || res.status}`);
  return data;
}

async function seedSistem(ctx) {
  log('\n=== Sistem: oturum, trace, lisans ===');
  const f = ctx.firma;
  const out = { trace: 0, oturum: 0 };
  const kullanicilar = ['marvel.satis', 'marvel.sa', 'marvel.planlama', 'marvel.uretim.dokum', 'marvel.uretim.cnc', 'marvel.kalite', 'marvel.depo', 'marvel.finans'];

  // Geçmiş oturumlar: giriş-çıkış ve süre aşımı
  for (const [i, u] of kullanicilar.entries()) {
    const [ua] = CIHAZLAR[i % CIHAZLAR.length];
    const ses = await step(`giriş ${u}`, () => login(u, ua, f.id));
    if (!ses) continue;
    out.oturum += 1;
    if (i % 3 === 0) {
      await step(`çıkış ${u}`, () => call(ses.access_token, 'POST', '/auth/logout', {}, f.id, ua));
    }
    await pool.query(
      `UPDATE user_sessions SET login_at=$2::timestamptz, created_at=$2::timestamptz,
         last_activity_at=CASE WHEN status IN ('Aktif','Pasif') THEN now() - ($3 || ' minutes')::interval ELSE $2::timestamptz + interval '6 hours' END,
         logout_at=CASE WHEN status='Kapali' THEN $2::timestamptz + interval '8 hours' ELSE logout_at END
       WHERE user_code=$1 AND id=(SELECT max(id) FROM user_sessions WHERE user_code=$1)`,
      [u, ts(addDays(START, 20 + i * 11), '08:15'), String(i * 4 + 1)],
    );
    if (i === 2) {
      await step(`işlemleri durdur ${u}`, async () => {
        const s = (await pool.query(`SELECT id FROM user_sessions WHERE user_code=$1 ORDER BY id DESC LIMIT 1`, [u])).rows[0];
        await pool.query(`UPDATE user_sessions SET operations_blocked=TRUE WHERE id=$1`, [s.id]);
        await pool.query(`UPDATE user_sessions SET operations_blocked=FALSE WHERE id=$1`, [s.id]);
      });
    }
  }

  // Trace: başarılı, yavaş ve hatalı akışlar
  const senaryolar = [
    ['marvel.satis', 'Satış siparişi listeleme', async (t, ua) => { await call(t, 'GET', '/sales_orders', null, f.id, ua); await call(t, 'GET', '/partners', null, f.id, ua); }],
    ['marvel.planlama', 'MRP ve üretim emri inceleme', async (t, ua) => { await call(t, 'GET', '/uretim-emirleri', null, f.id, ua); await call(t, 'GET', '/mrp/bagimsiz-ihtiyaclar', null, f.id, ua); }],
    ['marvel.depo', 'Stok bakiyesi ve hareket sorgusu', async (t, ua) => { await call(t, 'GET', '/stok-bakiyeleri', null, f.id, ua); await call(t, 'GET', '/stok-hareketleri', null, f.id, ua); }],
    ['marvel.kalite', 'Hatalı istek: olmayan kayıt ve yetkisiz uç', async (t, ua) => {
      await call(t, 'GET', '/kk-emirleri/99999999', null, f.id, ua);
      await call(t, 'POST', '/bakim/is-emirleri/99999999/durum', { status: 'Planlandi' }, f.id, ua);
      await call(t, 'GET', '/sistem-parametreleri', null, f.id, ua);
    }],
    ['marvel.finans', 'Hatalı istek: geçersiz tahsilat tarihi', async (t, ua) => {
      await call(t, 'POST', '/tahsilat-odemeler', { type: 'Tahsilat', partner_id: 1, amount: 100, document_date: '2020-01-01' }, f.id, ua);
      await call(t, 'GET', '/invoices', null, f.id, ua);
    }],
    ['marvel.uretim.dokum', 'Bakım arıza bildirimi', async (t, ua) => { await call(t, 'GET', '/bakim/ekipmanlar', null, f.id, ua); await call(t, 'GET', '/bakim/is-emirleri', null, f.id, ua); }],
  ];
  for (const [i, [u, ad, islem]] of senaryolar.entries()) {
    const [ua] = CIHAZLAR[(i + 1) % CIHAZLAR.length];
    const ses = await step(`trace girişi ${u}`, () => login(u, ua, f.id));
    if (!ses) continue;
    const bas = await step(`trace başlat ${u}`, async () => call(ses.access_token, 'POST', '/trace/baslat', { company_id: f.id }, f.id, ua));
    if (!bas || bas.status >= 400) {
      await step(`trace hata ${u}`, async () => { throw new Error(JSON.stringify(bas?.data || {})); });
      continue;
    }
    await step(`trace senaryo ${ad}`, () => islem(ses.access_token, ua));
    await step(`trace olay ${u}`, () => call(ses.access_token, 'POST', '/trace/olay', { user_action: `Buton: ${ad}`, screen_id: 'ana-sayfa', event_type: 'UI', severity: 'bilgi' }, f.id, ua));
    await step(`trace durdur ${u}`, () => call(ses.access_token, 'POST', '/trace/durdur', {}, f.id, ua));
    out.trace += 1;
    const tarih = addDays(START, 25 + i * 17);
    const izler = (await pool.query(`SELECT id FROM trace_sessions WHERE user_id=(SELECT id FROM users WHERE user_code=$1) ORDER BY id DESC LIMIT 1`, [u])).rows[0];
    if (izler) {
      await pool.query(
        `UPDATE trace_sessions SET started_at=$2::timestamptz, ended_at=$2::timestamptz + interval '2 minutes', created_at=$2::timestamptz WHERE id=$1`,
        [izler.id, ts(tarih, '09:40')],
      );
      await pool.query(`UPDATE trace_events SET event_at=$2::timestamptz + (seq_no * interval '170 milliseconds') WHERE trace_id=$1`, [izler.id, ts(tarih, '09:40')]);
    }
    await call(ses.access_token, 'POST', '/auth/logout', {}, f.id, ua);
  }

  // Lisans kullanım özeti
  await step('lisans özeti', () => get(ctx, '/kullanici-takip/ozet'));
  log(`  sistem: ${out.oturum} oturum, ${out.trace} trace`);
  return out;
}

module.exports = { seedSistem };
