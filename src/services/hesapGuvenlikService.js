/**
 * Hesap güvenliği: parola karmaşıklığı, başarısız giriş sonrası hesap kilitleme ve TOTP tabanlı iki adımlı doğrulama (MFA).
 * Harici bağımlılık yoktur (RFC 6238 / RFC 4226, yalnızca node:crypto).
 */
const crypto = require('crypto');
const { parametreAl } = require('../utils/yetki');

const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

function base32Encode(buf) {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += BASE32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += BASE32[(value << (5 - bits)) & 31];
  return out;
}

function base32Decode(str) {
  const clean = String(str || '').toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = 0;
  let value = 0;
  const out = [];
  for (const ch of clean) {
    value = (value << 5) | BASE32.indexOf(ch);
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

function hotp(secretBuf, counter, digits = 6) {
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(counter));
  const h = crypto.createHmac('sha1', secretBuf).update(msg).digest();
  const off = h[h.length - 1] & 0xf;
  const code = ((h[off] & 0x7f) << 24) | (h[off + 1] << 16) | (h[off + 2] << 8) | h[off + 3];
  return String(code % 10 ** digits).padStart(digits, '0');
}

function totpUret(secretB32, atMs = Date.now(), stepSec = 30) {
  return hotp(base32Decode(secretB32), Math.floor(atMs / 1000 / stepSec));
}

/** ±1 adım (30 sn) saat farkı toleransı ile doğrular. */
function totpDogrula(secretB32, kod, { atMs = Date.now(), pencere = 1, stepSec = 30 } = {}) {
  const girilen = String(kod || '').replace(/\s/g, '');
  if (!/^\d{6}$/.test(girilen) || !secretB32) return false;
  const key = base32Decode(secretB32);
  const sayac = Math.floor(atMs / 1000 / stepSec);
  for (let d = -pencere; d <= pencere; d += 1) {
    const aday = hotp(key, sayac + d);
    if (crypto.timingSafeEqual(Buffer.from(aday), Buffer.from(girilen))) return true;
  }
  return false;
}

function yeniMfaSecret() {
  return base32Encode(crypto.randomBytes(20));
}

function otpauthUrl({ userCode, secret, issuer = 'KTB ERP' }) {
  const label = encodeURIComponent(`${issuer}:${userCode}`);
  return `otpauth://totp/${label}?secret=${secret}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=6&period=30`;
}

/** Parola politikası: uzunluk (PAROLA_MIN_UZUNLUK, vars. 8) + en az bir harf ve bir rakam (PAROLA_KARMASIK=0 ile kapanır). */
async function parolaPolitikasiHata(pool, parola) {
  const p = String(parola || '');
  const minLen = Number(await parametreAl(pool, 'PAROLA_MIN_UZUNLUK', '8')) || 8;
  if (p.length < minLen) return { hata: `Parola en az ${minLen} karakter olmalı.`, kod: 'PAROLA_KISA' };
  const karmasik = String(await parametreAl(pool, 'PAROLA_KARMASIK', '1')) !== '0';
  if (karmasik && !(/[A-Za-zÇĞİÖŞÜçğıöşü]/.test(p) && /\d/.test(p))) {
    return { hata: 'Parola en az bir harf ve bir rakam içermeli.', kod: 'PAROLA_ZAYIF' };
  }
  return null;
}

async function kilitAyarlari(pool) {
  const maks = Number(await parametreAl(pool, 'GIRIS_MAKS_HATA', process.env.ERP_LOGIN_MAX_FAIL || '5')) || 5;
  const dakika = Number(await parametreAl(pool, 'GIRIS_KILIT_DK', process.env.ERP_LOGIN_LOCK_MIN || '15')) || 15;
  return { maks, dakika };
}

/** Kilitliyse kalan dakikayı, değilse 0 döner. */
function kalanKilitDakika(user, now = new Date()) {
  if (!user?.locked_until) return 0;
  const ms = new Date(user.locked_until).getTime() - now.getTime();
  return ms > 0 ? Math.ceil(ms / 60000) : 0;
}

async function basarisizGirisKaydet(pool, userId) {
  const { maks, dakika } = await kilitAyarlari(pool);
  const r = await pool.query(
    `UPDATE users
        SET failed_login_count = CASE WHEN locked_until IS NOT NULL AND locked_until <= now() THEN 1 ELSE COALESCE(failed_login_count, 0) + 1 END,
            locked_until = CASE
              WHEN (CASE WHEN locked_until IS NOT NULL AND locked_until <= now() THEN 1 ELSE COALESCE(failed_login_count, 0) + 1 END) >= $2
                THEN now() + ($3::text || ' minutes')::interval
              ELSE locked_until END
      WHERE id = $1
  RETURNING failed_login_count, locked_until`,
    [userId, maks, String(dakika)],
  );
  const row = r.rows[0] || {};
  return { sayac: row.failed_login_count || 0, kilitli: Boolean(row.locked_until && new Date(row.locked_until) > new Date()), maks, kilit_bitis: row.locked_until || null };
}

async function girisBasariliSifirla(pool, userId) {
  await pool.query(`UPDATE users SET failed_login_count = 0, locked_until = NULL WHERE id = $1`, [userId]);
}

module.exports = {
  base32Encode,
  base32Decode,
  totpUret,
  totpDogrula,
  yeniMfaSecret,
  otpauthUrl,
  parolaPolitikasiHata,
  kalanKilitDakika,
  basarisizGirisKaydet,
  girisBasariliSifirla,
  kilitAyarlari,
};
