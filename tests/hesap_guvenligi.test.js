/**
 * Hesap güvenliği: TOTP (RFC 6238 vektörü), parola karmaşıklığı, başarısız girişte hesap kilidi,
 * iki adımlı doğrulama (MFA) kurulumu/girişi ve yönetici kilit açma.
 */
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
process.env.AUTH_RATE_LIMIT_DISABLED = '1';
const { createApp, request } = require('./helpers/app');
const { hashParola } = require('../src/utils/parola');
const g = require('../src/services/hesapGuvenlikService');
require('./helpers/testVeriTemizligi').kur();

const P = 'Guvenli-Parola-1';

describe('TOTP birim', () => {
  it('RFC 6238 SHA1 test vektörü (t=59 → son 6 hane 287082)', () => {
    const secret = g.base32Encode(Buffer.from('12345678901234567890'));
    assert.equal(g.totpUret(secret, 59 * 1000), '287082');
    assert.equal(g.totpUret(secret, 1111111109 * 1000), '081804');
    assert.equal(g.totpUret(secret, 2000000000 * 1000), '279037');
  });

  it('±1 adım toleransı vardır, ötesi reddedilir; format hatalı kod reddedilir', () => {
    const secret = g.yeniMfaSecret();
    const t = 1700000000000;
    const kod = g.totpUret(secret, t);
    assert.ok(g.totpDogrula(secret, kod, { atMs: t }));
    assert.ok(g.totpDogrula(secret, kod, { atMs: t + 30000 }));
    assert.ok(!g.totpDogrula(secret, kod, { atMs: t + 90000 }));
    assert.ok(!g.totpDogrula(secret, '12345', { atMs: t }));
    assert.ok(!g.totpDogrula(secret, 'abcdef', { atMs: t }));
  });

  it('base32 gidiş-dönüş', () => {
    const buf = Buffer.from([1, 2, 3, 250, 251, 252, 0, 77]);
    assert.deepEqual(g.base32Decode(g.base32Encode(buf)), buf);
  });
});

describe('Hesap güvenliği API', () => {
  let app;
  let pool;
  let prevSoft;
  let prevReq;
  const ids = {};
  const KODLAR = ['HG_ADMIN', 'HG_KULLANICI', 'HG_MFA'];

  async function kullaniciOlustur(kod, { group = null } = {}) {
    await pool.query(`DELETE FROM users WHERE user_code=$1 OR username=$1`, [kod]);
    const r = await pool.query(
      `INSERT INTO users (first_name, last_name, user_code, username, group_code, role, is_active, password_hash)
       VALUES ('Guvenlik','Test',$1,$1,$2,'Personel',TRUE,$3) RETURNING id`,
      [kod, group, hashParola(P)],
    );
    ids[kod] = r.rows[0].id;
  }

  const giris = (kod, parola = P, extra = {}) => request(app, 'POST', '/auth/login', { body: { username: kod, parola, ...extra } });

  before(async () => {
    ({ app, pool } = createApp());
    prevSoft = process.env.ERP_AUTH_SOFT;
    prevReq = process.env.ERP_AUTH_REQUIRED;
    delete process.env.ERP_AUTH_SOFT;
    process.env.ERP_AUTH_REQUIRED = 'true';
    await kullaniciOlustur('HG_ADMIN', { group: 'ADMIN' });
    await kullaniciOlustur('HG_KULLANICI');
    await kullaniciOlustur('HG_MFA');
  });

  after(async () => {
    await pool.query(`DELETE FROM users WHERE user_code = ANY($1::text[])`, [KODLAR]);
    if (prevSoft == null) delete process.env.ERP_AUTH_SOFT; else process.env.ERP_AUTH_SOFT = prevSoft;
    if (prevReq == null) delete process.env.ERP_AUTH_REQUIRED; else process.env.ERP_AUTH_REQUIRED = prevReq;
  });

  it('parola politikası: kısa, rakamsız ve harfsiz parolalar reddedilir', async () => {
    const adm = (await giris('HG_ADMIN')).json.access_token;
    for (const zayif of ['kisa1', 'sadeceharfler', '1234567890']) {
      const r = await request(app, 'POST', '/auth/parola-ayarla', {
        headers: { Authorization: `Bearer ${adm}` },
        body: { user_code: 'HG_KULLANICI', yeni_parola: zayif },
      });
      assert.equal(r.status, 400, zayif);
      assert.ok(['PAROLA_KISA', 'PAROLA_ZAYIF'].includes(r.json.kod), `${zayif}: ${r.json.kod}`);
    }
    const iyi = await request(app, 'POST', '/auth/parola-ayarla', {
      headers: { Authorization: `Bearer ${adm}` },
      body: { user_code: 'HG_KULLANICI', yeni_parola: P },
    });
    assert.equal(iyi.status, 200);
  });

  it('5 hatalı denemeden sonra hesap kilitlenir; doğru parola da kilitliyken reddedilir', async () => {
    let son;
    for (let i = 0; i < 5; i += 1) son = await giris('HG_KULLANICI', 'yanlis-Parola-9');
    assert.equal(son.status, 423, JSON.stringify(son.json));
    assert.equal(son.json.kod, 'HESAP_KILITLI');
    const dogru = await giris('HG_KULLANICI');
    assert.equal(dogru.status, 423);
    assert.ok(dogru.json.kalan_dakika > 0);
  });

  it('yönetici kilidi açar; kullanıcı tekrar girebilir ve sayaç sıfırlanır', async () => {
    const adm = (await giris('HG_ADMIN')).json.access_token;
    const yetkisiz = await request(app, 'POST', '/auth/hesap-kilidi-ac', { body: { user_code: 'HG_KULLANICI' } });
    assert.equal(yetkisiz.status, 401);
    const ac = await request(app, 'POST', '/auth/hesap-kilidi-ac', {
      headers: { Authorization: `Bearer ${adm}` }, body: { user_code: 'HG_KULLANICI' },
    });
    assert.equal(ac.status, 200);
    const r = await giris('HG_KULLANICI');
    assert.equal(r.status, 200);
    const u = await pool.query(`SELECT failed_login_count, locked_until FROM users WHERE id=$1`, [ids.HG_KULLANICI]);
    assert.equal(u.rows[0].failed_login_count, 0);
    assert.equal(u.rows[0].locked_until, null);
  });

  it('kilit süresi dolunca giriş yeniden mümkün olur', async () => {
    await pool.query(`UPDATE users SET failed_login_count=5, locked_until = now() - interval '1 minute' WHERE id=$1`, [ids.HG_KULLANICI]);
    const r = await giris('HG_KULLANICI');
    assert.equal(r.status, 200);
  });

  it('yönetici olmayan kullanıcı kilit açamaz', async () => {
    const tok = (await giris('HG_KULLANICI')).json.access_token;
    const r = await request(app, 'POST', '/auth/hesap-kilidi-ac', {
      headers: { Authorization: `Bearer ${tok}` }, body: { user_code: 'HG_MFA' },
    });
    assert.equal(r.status, 403);
  });

  it('MFA: kurulum → etkinleştirme → kodsuz giriş reddedilir, yanlış kod reddedilir, doğru kod girer', async () => {
    const tok = (await giris('HG_MFA')).json.access_token;
    const H = { Authorization: `Bearer ${tok}` };
    const kur = await request(app, 'POST', '/auth/mfa/kur', { headers: H, body: {} });
    assert.equal(kur.status, 200);
    assert.match(kur.json.otpauth_url, /^otpauth:\/\/totp\//);

    const hatali = await request(app, 'POST', '/auth/mfa/etkinlestir', { headers: H, body: { kod: '000000' } });
    assert.equal(hatali.status, 400);
    const ok = await request(app, 'POST', '/auth/mfa/etkinlestir', { headers: H, body: { kod: g.totpUret(kur.json.secret) } });
    assert.equal(ok.status, 200);

    const kodsuz = await giris('HG_MFA');
    assert.equal(kodsuz.status, 401);
    assert.equal(kodsuz.json.kod, 'MFA_GEREKLI');
    const yanlis = await giris('HG_MFA', P, { totp: '000000' });
    assert.equal(yanlis.status, 401);
    assert.equal(yanlis.json.kod, 'MFA_HATALI');
    const dogru = await giris('HG_MFA', P, { totp: g.totpUret(kur.json.secret) });
    assert.equal(dogru.status, 200, JSON.stringify(dogru.json));
  });

  it('MFA kapatmak için parola ve geçerli kod gerekir; yönetici sıfırlayabilir', async () => {
    const secret = (await pool.query(`SELECT mfa_secret FROM users WHERE id=$1`, [ids.HG_MFA])).rows[0].mfa_secret;
    const tok = (await giris('HG_MFA', P, { totp: g.totpUret(secret) })).json.access_token;
    const H = { Authorization: `Bearer ${tok}` };
    const red = await request(app, 'POST', '/auth/mfa/kapat', { headers: H, body: { parola: P, kod: '000000' } });
    assert.equal(red.status, 403);
    const adm = (await giris('HG_ADMIN')).json.access_token;
    const sifirla = await request(app, 'POST', '/auth/mfa/sifirla', {
      headers: { Authorization: `Bearer ${adm}` }, body: { user_code: 'HG_MFA' },
    });
    assert.equal(sifirla.status, 200);
    const r = await giris('HG_MFA');
    assert.equal(r.status, 200, 'MFA sıfırlanınca yalnız parola yeterli');
  });
});
