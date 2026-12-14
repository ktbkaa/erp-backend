/**
 * Genel sayfalama: GET liste uçlarında `?page_size=N&page=M` (page 1'den başlar) verilirse JSON dizi yanıtı
 * dilimlenir ve X-Total-Count, X-Page, X-Page-Size başlıkları eklenir. Parametre verilmezse yanıt değişmez
 * (geriye uyumlu). Kendi `limit/offset` mantığı olan uçlarla çakışmasın diye ayrı parametre adları kullanılır.
 * Not: dilimleme yanıt aşamasındadır; ağ ve istemci yükünü azaltır, veritabanı sorgusunu daraltmaz.
 */
const MAX_PAGE_SIZE = 1000;

function sayfalama(req, res, next) {
  if (req.method !== 'GET' || req.query.page_size == null) return next();
  const boyut = Math.min(Math.max(parseInt(req.query.page_size, 10) || 0, 1), MAX_PAGE_SIZE);
  const sayfa = Math.max(parseInt(req.query.page, 10) || 1, 1);
  const orijinal = res.json.bind(res);
  res.json = (govde) => {
    if (!Array.isArray(govde) || res.statusCode >= 400) return orijinal(govde);
    res.setHeader('X-Total-Count', String(govde.length));
    res.setHeader('X-Page', String(sayfa));
    res.setHeader('X-Page-Size', String(boyut));
    res.setHeader('Access-Control-Expose-Headers', 'X-Total-Count, X-Page, X-Page-Size');
    return orijinal(govde.slice((sayfa - 1) * boyut, sayfa * boyut));
  };
  return next();
}

module.exports = { sayfalama, MAX_PAGE_SIZE };
