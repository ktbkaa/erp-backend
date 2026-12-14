/**
 * Liste uçları için güvenli üst sınır. Varsayılan en yeni 1500 kayıt; `?limit=` (en çok 20000) ve `?offset=` ile
 * sayfalanır. Sorguya `COUNT(*) OVER() AS _toplam` eklenmişse toplam kayıt X-Total-Count başlığında döner
 * (SPA, liste kesildiğinde kullanıcıyı uyarır).
 */
const VARSAYILAN = 1500;
const MAKS = 20000;

function sinir(req, varsayilan = VARSAYILAN) {
  const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || varsayilan, 1), MAKS);
  const offset = Math.max(parseInt(req.query.offset, 10) || 0, 0);
  return { limit, offset, tail: ` LIMIT ${limit} OFFSET ${offset}` };
}

function baslik(res, rows) {
  const toplam = rows && rows[0] ? Number(rows[0]._toplam) : 0;
  if (Number.isFinite(toplam) && toplam > 0) {
    res.setHeader('X-Total-Count', String(toplam));
    res.setHeader('Access-Control-Expose-Headers', 'X-Total-Count');
  }
}

module.exports = { sinir, baslik, VARSAYILAN, MAKS };
