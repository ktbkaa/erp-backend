/**
 * GET liste yanıtlarında sorgu süzgeci.
 * SPA `queryParam` süzgeçleri `?alan=deger&alan_op=esit|icerir|esit_degil|arasinda&alan_max=` gönderir.
 * Yalnız dizi yanıtlarda ve satırda bulunan alanlarda uygulanır. Sayfalamadan önce çalışır.
 */
const ATLA = new Set([
  'limit', 'offset', 'page', 'page_size', 'invoice_type',
  'q', 'search', 'sort', 'order', 'include_lines', 'with_lines', 'expand',
]);

function norm(v) {
  return String(v ?? '').trim().toLocaleLowerCase('tr');
}

function esitMi(hucre, deger) {
  if (hucre == null && (deger == null || deger === '')) return true;
  if (typeof hucre === 'boolean') {
    const d = norm(deger);
    return (hucre && ['1', 'true', 'evet', 'aktif'].includes(d))
      || (!hucre && ['0', 'false', 'hayir', 'hayır', 'pasif'].includes(d));
  }
  if (typeof hucre === 'number' || /^-?\d+(\.\d+)?$/.test(String(deger))) {
    return Number(hucre) === Number(deger);
  }
  return norm(hucre) === norm(deger);
}

function karsilastir(hucre, deger, max, op) {
  const islem = op || 'icerir';
  if (islem === 'esit') return esitMi(hucre, deger);
  if (islem === 'esit_degil') return !esitMi(hucre, deger);
  if (islem === 'arasinda') {
    const h = norm(hucre);
    if (deger != null && String(deger).trim() !== '' && h < norm(deger)) return false;
    if (max != null && String(max).trim() !== '' && h > norm(max)) return false;
    return true;
  }
  return !norm(deger) || norm(hucre).includes(norm(deger));
}

function suzgecAnahtarlari(query) {
  return Object.keys(query || {}).filter((k) => {
    if (ATLA.has(k) || k.endsWith('_op') || k.endsWith('_max')) return false;
    const v = query[k];
    return v != null && String(v).trim() !== '';
  });
}

function listeSuz(satirlar, query) {
  if (!Array.isArray(satirlar) || !satirlar.length) return satirlar;
  const anahtarlar = suzgecAnahtarlari(query).filter((k) => satirlar.some((r) => r && Object.prototype.hasOwnProperty.call(r, k)));
  if (!anahtarlar.length) return satirlar;
  return satirlar.filter((row) => anahtarlar.every((k) => {
    // SPA ile aynı: satırda iş yeri/firma boşsa varsayılan kapsam süzgeci kaydı gizlemez
    if ((k === 'plant_id' || k === 'company_id')
      && (row[k] == null || row[k] === '')) {
      return true;
    }
    return karsilastir(
      row[k],
      query[k],
      query[`${k}_max`],
      query[`${k}_op`],
    );
  }));
}

function listeSuzgec(req, res, next) {
  if (req.method !== 'GET') return next();
  const orijinal = res.json.bind(res);
  res.json = (govde) => {
    if (!Array.isArray(govde) || res.statusCode >= 400) return orijinal(govde);
    const anahtarlar = suzgecAnahtarlari(req.query);
    const suzulmus = listeSuz(govde, req.query);
    if (!anahtarlar.length) return orijinal(suzulmus);
    res.setHeader('X-Total-Count', String(suzulmus.length));
    res.setHeader('Access-Control-Expose-Headers', 'X-Total-Count');
    const { MAKS } = require('../utils/listeSiniri');
    if (req.query.limit != null || req.query.offset != null) {
      const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || MAKS, 1), MAKS);
      const offset = Math.max(parseInt(req.query.offset, 10) || 0, 0);
      return orijinal(suzulmus.slice(offset, offset + limit));
    }
    return orijinal(suzulmus);
  };
  return next();
}

module.exports = { listeSuzgec, listeSuz, karsilastir, suzgecAnahtarlari };
