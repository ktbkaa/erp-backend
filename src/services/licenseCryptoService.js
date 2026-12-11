const crypto = require('crypto');

function b64urlToBuf(value) {
  const pad = value.length % 4 === 0 ? '' : '='.repeat(4 - (value.length % 4));
  return Buffer.from(String(value).replace(/-/g, '+').replace(/_/g, '/') + pad, 'base64');
}

function publicKey() {
  const raw = String(process.env.LICENSE_PUBLIC_KEY || '').trim();
  if (!raw) return null;
  if (raw.includes('BEGIN')) return crypto.createPublicKey(raw);
  return crypto.createPublicKey({
    key: Buffer.from(raw, 'base64'),
    format: 'der',
    type: 'spki',
  });
}

function sameDate(a, b) {
  if (a == null && b == null) return true;
  return String(a || '').slice(0, 10) === String(b || '').slice(0, 10);
}

function payloadMatches(payload, record) {
  if (!record) return false;
  const fields = ['license_code', 'edition', 'max_named_users', 'max_concurrent_users', 'max_companies'];
  for (const key of fields) {
    if (payload[key] == null && record[key] == null) continue;
    if (String(payload[key] ?? '') !== String(record[key] ?? '')) return false;
  }
  if (!sameDate(payload.valid_from, record.valid_from)) return false;
  if (!sameDate(payload.valid_until, record.valid_until)) return false;
  if (payload.modules != null) {
    const expected = Array.isArray(record.modules_json) ? record.modules_json : [];
    const left = (Array.isArray(payload.modules) ? payload.modules : []).map((m) => (typeof m === 'string' ? m : m.module_code || m.code)).sort();
    const right = expected.map((m) => (typeof m === 'string' ? m : m.module_code || m.code)).sort();
    if (JSON.stringify(left) !== JSON.stringify(right)) return false;
  }
  return true;
}

function verifyLicenseKey(licenseKey, record = null) {
  const key = String(licenseKey || '').trim();
  if (!key) {
    return { signature_valid: false, signed: false, reason: 'Lisans anahtarı boş.' };
  }
  if (!key.startsWith('KTB1.')) {
    return { signature_valid: false, signed: false, reason: 'Lisans anahtarı imzalı değil.' };
  }
  const parts = key.split('.');
  if (parts.length !== 3) {
    return { signature_valid: false, signed: true, reason: 'Lisans anahtarı biçimi bozuk.' };
  }
  try {
    const pub = publicKey();
    if (!pub) return { signature_valid: false, signed: true, reason: 'Lisans genel anahtarı tanımlı değil.' };
    const payloadBuf = b64urlToBuf(parts[1]);
    const sig = b64urlToBuf(parts[2]);
    const ok = crypto.verify(null, Buffer.from(parts[1]), pub, sig)
      || crypto.verify(null, payloadBuf, pub, sig);
    if (!ok) return { signature_valid: false, signed: true, reason: 'Lisans imzası doğrulanamadı.' };
    const payload = JSON.parse(payloadBuf.toString('utf8'));
    if (record && !payloadMatches(payload, record)) {
      return { signature_valid: false, signed: true, payload, reason: 'Lisans anahtarı kayıt ile uyuşmuyor.' };
    }
    return { signature_valid: true, signed: true, payload };
  } catch (err) {
    return { signature_valid: false, signed: true, reason: 'Lisans anahtarı okunamadı.' };
  }
}

function assertLicenseKey(licenseKey, record, mode = process.env.LICENSE_ENFORCE_MODE || 'enforce') {
  const result = verifyLicenseKey(licenseKey, record);
  if (String(mode).toLowerCase() === 'enforce' && String(licenseKey || '').startsWith('KTB1.') && !result.signature_valid) {
    const err = new Error(result.reason || 'Lisans anahtarı geçersiz.');
    err.status = 400;
    err.code = 'LISANS_IMZA_GECERSIZ';
    err.signature = result;
    throw err;
  }
  return result;
}

function signLicensePayload(payload, privateKey) {
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto.sign(null, Buffer.from(body), privateKey).toString('base64url');
  return `KTB1.${body}.${sig}`;
}

module.exports = { verifyLicenseKey, assertLicenseKey, signLicensePayload, payloadMatches };
