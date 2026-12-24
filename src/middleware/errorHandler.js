/**
 * Merkezi Express hata yakalayıcı (REQ-PLT-020).
 */
function defaultErrorCode(status) {
  if (status === 400) return 'ERR-API-400';
  if (status === 401) return 'ERR-API-401';
  if (status === 403) return 'ERR-API-403';
  if (status === 404) return 'ERR-API-404';
  if (status === 409) return 'ERR-API-409';
  if (status >= 500) return 'ERR-API-500';
  return 'ERR-API-400';
}

function notFoundHandler(req, res) {
  res.status(404).json({
    hata: 'Endpoint bulunamadı.',
    request_path: req.originalUrl,
    kod: 'ERR-API-404',
  });
}

function uniqueViolationMessage(err) {
  const detail = String(err?.detail || '');
  const constraint = String(err?.constraint || '');
  // Key (col)=(val) already exists.
  const m = detail.match(/\(([^)]+)\)=\(([^)]+)\)/);
  if (m) {
    const cols = m[1].split(',').map((s) => s.trim());
    const vals = m[2].split(',').map((s) => s.trim());
    if (cols.length === 1) {
      return `Bu kod zaten kayıtlı (${cols[0]}=${vals[0]}).`;
    }
    return `Bu kayıt zaten var (${cols.join(', ')}).`;
  }
  if (/code|kod|_code/i.test(constraint)) {
    return 'Bu kod zaten kayıtlı.';
  }
  return 'Bu kayıt zaten var (benzersiz alan çakışması).';
}

/**
 * Kullanıcı verisinden kaynaklanan Postgres hatalarını okunur 4xx yanıta çevirir.
 * Kod hatası (eksik kolon/tablo vb.) null döner ve 500 olarak kalır.
 */
function pgErrorResponse(err) {
  if (!err || typeof err.code !== 'string') return null;
  switch (err.code) {
    case '23503':
      return { status: 409, body: {
        hata: 'Kayıt bağlı veriler nedeniyle silinemedi veya güncellenemedi. Önce ilişkili kayıtları kaldırın.',
        kod: 'ERR-FK-23503',
      } };
    case '23505':
      return { status: 409, body: {
        hata: uniqueViolationMessage(err), kod: 'ERR-UQ-23505', constraint: err.constraint || undefined,
      } };
    case '23514':
      return { status: 400, body: {
        hata: `Girilen değer izin verilen değerlerden biri değil${err.constraint ? ` (${err.constraint})` : ''}.`,
        kod: 'ERR-CK-23514', constraint: err.constraint || undefined,
      } };
    case '23502':
      return { status: 400, body: {
        hata: `Zorunlu alan boş bırakılamaz${err.column ? `: ${err.column}` : ''}.`, kod: 'ERR-NN-23502',
      } };
    case '22P02':
    case '22007':
    case '22008':
    case '22003':
    case '22001':
      return { status: 400, body: {
        hata: `Geçersiz veri biçimi (sayı / tarih / uzunluk): ${err.message}`, kod: `ERR-DATA-${err.code}`,
      } };
    default:
      return null;
  }
}

/**
 * Route içi catch bloklarında: veri hatasını 4xx'e çevirir, gerçek sunucu hatasını loglayıp 500 döner.
 */
/** Stok motorunun iş kuralı hataları (err.status taşımaz) kullanıcı hatasıdır. */
const BUSINESS_ERROR_CODES = new Set([
  'YETERSIZ_STOK', 'PARTI_CIKIS_ENGEL', 'PARTI_ZORUNLU', 'PARTI_BULUNAMADI', 'STOK_DEPO_YOK', 'STOK_NEGATIF',
]);

function errorStatus(err) {
  if (err?.status || err?.statusCode) return err.status || err.statusCode;
  if (BUSINESS_ERROR_CODES.has(err?.code)) return 400;
  return 500;
}

function sendRouteError(res, err, req = res.req) {
  if (res.headersSent) return undefined;
  const pg = pgErrorResponse(err);
  if (pg) return res.status(pg.status).json(pg.body);
  const status = errorStatus(err);
  if (status >= 500) console.error('[API]', req?.method, req?.originalUrl, err);
  return res.status(status).json({
    hata: err?.message || 'Sunucu hatası',
    kod: err?.kod || (err?.code && !/^[0-9A-Z]{5}$/.test(String(err.code)) ? err.code : defaultErrorCode(status)),
  });
}

function errorHandler(err, req, res, next) {
  if (res.headersSent) return next(err);
  const pg = pgErrorResponse(err);
  if (pg) return res.status(pg.status).json(pg.body);
  if (err && err.type === 'entity.too.large') {
    return res.status(413).json({
      hata: `İstek gövdesi çok büyük (sınır: ${err.limit != null ? `${Math.round(err.limit / 1024)} KB` : '?'}).`,
      kod: 'ERR-API-413',
    });
  }
  if (err && err.type === 'entity.parse.failed') {
    return res.status(400).json({ hata: 'Geçersiz JSON gövdesi.', kod: 'ERR-API-400' });
  }
  const { kilitHatasiYanit } = require('../services/belgeKilitService');
  if (kilitHatasiYanit(res, err, req)) return undefined;
  const status = errorStatus(err);
  const body = {
    hata: err.message || 'Sunucu hatası',
    kod: err.kod || defaultErrorCode(status),
  };
  if (err.detay) body.detay = err.detay;
  if (status >= 500) {
    console.error('[API]', req.method, req.originalUrl, err);
  }
  res.status(status).json(body);
}

/** Route içinde throw edilen hataları next'e iletmek için sarmalayıcı */
function asyncHandler(fn) {
  return (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
}

module.exports = {
  errorHandler, notFoundHandler, asyncHandler, uniqueViolationMessage, pgErrorResponse, sendRouteError,
};
