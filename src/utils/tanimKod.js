/**
 * Tanım kartı: kod PUT ile değişmez; kullanımda silme 409.
 */

function tanimHata(mesaj, kod) {
  const err = new Error(mesaj);
  err.status = 409;
  err.code = kod;
  err.kod = kod;
  return err;
}

function assertTanimKodSabit(mevcutKod, gelenKod, ad = 'Tanım kodu') {
  if (gelenKod == null || String(gelenKod).trim() === '') return;
  if (String(gelenKod).trim() !== String(mevcutKod == null ? '' : mevcutKod)) {
    throw tanimHata(`${ad} değiştirilemez.`, 'TANIM_KOD_SABIT');
  }
}

async function assertTanimKullanilmiyor(db, sql, params, mesaj) {
  const r = await db.query(sql, params);
  if (r.rows[0]) throw tanimHata(mesaj, 'TANIM_KULLANIMDA');
}

module.exports = { assertTanimKodSabit, assertTanimKullanilmiyor, tanimHata };
