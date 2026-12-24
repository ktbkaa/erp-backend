const { assertPutDurumSabit } = require('./putDurum');

/**
 * Basit kayıt durum geçişi. Tablo adı yalnız çağıran rotadan gelir.
 * izin: { Hedef: ['Kaynak', ...] }
 */
async function durumGecis(db, { table, id, hedef, izin, notFound = 'Kayıt bulunamadı.' }) {
  const cur = await db.query(`SELECT * FROM ${table} WHERE id = $1`, [id]);
  if (!cur.rows[0]) {
    const err = new Error(notFound);
    err.status = 404;
    throw err;
  }
  const mevcut = String(cur.rows[0].status || '');
  if (mevcut === String(hedef)) return cur.rows[0];
  const kaynak = izin[hedef] || [];
  if (!kaynak.includes(mevcut)) {
    const err = new Error(`Durum geçişi yapılamaz: ${mevcut || '—'} → ${hedef}.`);
    err.status = 409;
    err.code = 'BELGE_DURUM_GECISI';
    throw err;
  }
  const upd = await db.query(
    `UPDATE ${table} SET status = $2 WHERE id = $1 RETURNING *`,
    [id, hedef],
  );
  return upd.rows[0];
}

async function mevcutDurum(db, table, id) {
  const cur = await db.query(`SELECT status FROM ${table} WHERE id = $1`, [id]);
  return cur.rows[0] || null;
}

module.exports = { durumGecis, mevcutDurum, assertPutDurumSabit };
