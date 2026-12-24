/**
 * Liste uçları için güvenli üst sınır. Varsayılan en yeni 1500 kayıt; `?limit=` (en çok 20000) ve `?offset=` ile
 * sayfalanır. Sorguya `COUNT(*) OVER() AS _toplam` eklenmişse toplam kayıt X-Total-Count başlığında döner
 * (SPA, liste kesildiğinde kullanıcıyı uyarır).
 */
const VARSAYILAN = 1500;
const MAKS = 20000;

function suzgecAktif(req) {
  const { suzgecAnahtarlari } = require('../middleware/listeSuzgec');
  return suzgecAnahtarlari(req?.query).length > 0;
}

function sinir(req, varsayilan = VARSAYILAN) {
  const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || varsayilan, 1), MAKS);
  const offset = Math.max(parseInt(req.query.offset, 10) || 0, 0);
  // Süzgeç varsa LIMIT yanıt aşamasında, süzgeçten sonra uygulanır.
  if (suzgecAktif(req)) return { limit, offset, tail: '', suzgec: true };
  return { limit, offset, tail: ` LIMIT ${limit} OFFSET ${offset}`, suzgec: false };
}

/** Sabit LIMIT kullanan liste uçları: süzgeç varken kuyruğu boş bırakır. */
function listeKuyruk(req, limitSql) {
  if (suzgecAktif(req)) return '';
  return limitSql.startsWith(' ') || limitSql.startsWith('\n') ? limitSql : ` ${limitSql}`;
}

function baslik(res, rows) {
  const toplam = rows && rows[0] ? Number(rows[0]._toplam) : 0;
  if (Number.isFinite(toplam) && toplam > 0) {
    res.setHeader('X-Total-Count', String(toplam));
    res.setHeader('Access-Control-Expose-Headers', 'X-Total-Count');
  }
}

module.exports = { sinir, baslik, listeKuyruk, suzgecAktif, VARSAYILAN, MAKS };
