'use strict';

const crypto = require('crypto');
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const http = require('http');
const https = require('https');

const ROOT = path.join(__dirname, '..', '..', 'uploads', 'documents');

function fail(message, status = 400) {
  const err = new Error(message);
  err.status = status;
  return err;
}

function safePart(value) {
  return String(value || 'GEN').replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 80);
}

function localPath(rel) {
  const full = path.resolve(ROOT, rel);
  if (!full.startsWith(path.resolve(ROOT))) throw fail('Geçersiz dosya yolu.');
  return full;
}

function useS3() {
  return String(process.env.DOC_STORAGE || '').toLowerCase() === 's3';
}

function s3Config() {
  const bucket = process.env.DOC_S3_BUCKET || process.env.BACKUP_S3_BUCKET;
  const accessKeyId = process.env.DOC_S3_ACCESS_KEY_ID || process.env.BACKUP_S3_ACCESS_KEY_ID || process.env.AWS_ACCESS_KEY_ID;
  const secretAccessKey = process.env.DOC_S3_SECRET_ACCESS_KEY || process.env.BACKUP_S3_SECRET_ACCESS_KEY || process.env.AWS_SECRET_ACCESS_KEY;
  if (!bucket || !accessKeyId || !secretAccessKey) throw fail('S3 depolama yapılandırması eksik.', 500);
  return {
    bucket,
    accessKeyId,
    secretAccessKey,
    region: process.env.DOC_S3_REGION || process.env.BACKUP_S3_REGION || 'us-east-1',
    endpoint: process.env.DOC_S3_ENDPOINT || process.env.BACKUP_S3_ENDPOINT || null,
  };
}

function hmac(key, data) {
  return crypto.createHmac('sha256', key).update(data).digest();
}

function sha256Hex(data) {
  return crypto.createHash('sha256').update(data).digest('hex');
}

async function s3Request(method, key, body, query = {}) {
  const cfg = s3Config();
  const encoded = key.split('/').map(encodeURIComponent).join('/');
  let url;
  if (cfg.endpoint) {
    const ep = new URL(cfg.endpoint);
    url = new URL(`${ep.protocol}//${ep.host}/${cfg.bucket}/${encoded}`);
  } else {
    url = new URL(`https://${cfg.bucket}.s3.${cfg.region}.amazonaws.com/${encoded}`);
  }
  const qs = Object.keys(query).sort().map((k) => `${encodeURIComponent(k)}=${encodeURIComponent(query[k])}`).join('&');
  if (qs) url.search = qs;
  const payload = body || Buffer.alloc(0);
  const payloadHash = sha256Hex(payload);
  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const dateStamp = amzDate.slice(0, 8);
  const headers = {
    host: url.host,
    'x-amz-content-sha256': payloadHash,
    'x-amz-date': amzDate,
  };
  const signedHeaders = Object.keys(headers).sort().map((k) => `${k}:${headers[k]}`).join('\n');
  const canonical = [method, url.pathname, qs, `${signedHeaders}\n`, Object.keys(headers).sort().join(';'), payloadHash].join('\n');
  const scope = `${dateStamp}/${cfg.region}/s3/aws4_request`;
  const stringToSign = ['AWS4-HMAC-SHA256', amzDate, scope, sha256Hex(canonical)].join('\n');
  const signing = hmac(hmac(hmac(hmac(`AWS4${cfg.secretAccessKey}`, dateStamp), cfg.region), 's3'), 'aws4_request');
  const signature = crypto.createHmac('sha256', signing).update(stringToSign).digest('hex');
  headers.authorization = `AWS4-HMAC-SHA256 Credential=${cfg.accessKeyId}/${scope}, SignedHeaders=${Object.keys(headers).sort().join(';')}, Signature=${signature}`;
  const mod = url.protocol === 'http:' ? http : https;
  const res = await new Promise((resolve, reject) => {
    const req = mod.request(url, { method, headers }, resolve);
    req.on('error', reject);
    req.end(payload);
  });
  const chunks = [];
  for await (const c of res) chunks.push(c);
  const buf = Buffer.concat(chunks);
  if (res.statusCode < 200 || res.statusCode >= 300) throw fail(`S3 işlemi başarısız: ${res.statusCode}`, 502);
  return buf;
}

function buildKey(firmaKodu, tip, fileName) {
  return `${safePart(firmaKodu)}/${safePart(tip)}/${Date.now()}-${crypto.randomBytes(6).toString('hex')}-${safePart(fileName)}`;
}

async function put(key, buffer) {
  if (useS3()) {
    await s3Request('PUT', key, buffer);
    return key;
  }
  const full = localPath(key);
  await fsp.mkdir(path.dirname(full), { recursive: true });
  const tmp = `${full}.tmp`;
  await fsp.writeFile(tmp, buffer);
  await fsp.rename(tmp, full);
  return key;
}

async function get(key) {
  if (useS3()) return s3Request('GET', key);
  return fsp.readFile(localPath(key));
}

async function remove(key) {
  if (!key) return;
  if (useS3()) {
    await s3Request('DELETE', key).catch(() => null);
    return;
  }
  await fsp.unlink(localPath(key)).catch(() => null);
}

async function move(from, to) {
  const buf = await get(from);
  await put(to, buf);
  await remove(from);
  return to;
}

async function exists(key) {
  if (useS3()) {
    try { await s3Request('HEAD', key); return true; } catch (_) { return false; }
  }
  try { await fsp.access(localPath(key)); return true; } catch (_) { return false; }
}

function signSecret() {
  return process.env.DOC_SIGN_SECRET || process.env.JWT_SECRET || 'doc-local-sign';
}

function signedUrl(docId, ttlSec = 120) {
  const exp = Math.floor(Date.now() / 1000) + Math.min(Math.max(Number(ttlSec) || 120, 30), 600);
  const sig = crypto.createHmac('sha256', signSecret()).update(`${docId}.${exp}`).digest('hex');
  return { url: `/api/dokumanlar/${docId}/indir?son=${exp}&imza=${sig}`, son: exp, sure_saniye: exp - Math.floor(Date.now() / 1000) };
}

function verifySigned(docId, exp, sig) {
  if (!exp || !sig) return false;
  if (Number(exp) < Math.floor(Date.now() / 1000)) return false;
  const expected = crypto.createHmac('sha256', signSecret()).update(`${docId}.${exp}`).digest('hex');
  const a = Buffer.from(expected);
  const b = Buffer.from(String(sig));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function fileKey(firmaKodu, tip) {
  const raw = process.env.DOC_FILE_KEY || process.env.JWT_SECRET || 'doc-file-key';
  return crypto.createHash('sha256').update(`${raw}:${firmaKodu}:${tip}`).digest();
}

function encryptBuffer(buffer, firmaKodu, tip) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', fileKey(firmaKodu, tip), iv);
  const enc = Buffer.concat([cipher.update(buffer), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), enc]);
}

function decryptBuffer(buffer, firmaKodu, tip) {
  const iv = buffer.subarray(0, 12);
  const tag = buffer.subarray(12, 28);
  const data = buffer.subarray(28);
  const decipher = crypto.createDecipheriv('aes-256-gcm', fileKey(firmaKodu, tip), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]);
}

module.exports = {
  ROOT,
  buildKey,
  put,
  get,
  remove,
  move,
  exists,
  signedUrl,
  verifySigned,
  encryptBuffer,
  decryptBuffer,
  useS3,
  fs,
};
