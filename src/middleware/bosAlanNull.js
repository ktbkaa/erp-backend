/**
 * Formlar boş tarih ve seçim (lookup) alanlarını "" gönderir. Postgres date/timestamp kolonu ""
 * kabul etmez (22007); Number("") = 0 olduğundan "" kimlik alanı olmayan kayda (id=0) bağlanıp
 * FK hatası verir. Gövdedeki tarih/zaman ve *_id anahtarlarında "" → null (bir seviye satır dizileri dahil).
 */
const BOS_NULL_ANAHTARI = /(^|_)(date|tarih|time|saat)$|_at$|_id$/i;

function temizle(obj) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return;
  for (const [k, v] of Object.entries(obj)) {
    if (v === '' && BOS_NULL_ANAHTARI.test(k)) obj[k] = null;
  }
}

function bosAlanNull(req, res, next) {
  const b = req.body;
  if (b && typeof b === 'object' && !Array.isArray(b)) {
    temizle(b);
    for (const v of Object.values(b)) {
      if (Array.isArray(v)) v.forEach(temizle);
    }
  }
  next();
}

module.exports = { bosAlanNull, BOS_NULL_ANAHTARI };
