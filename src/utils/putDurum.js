/**
 * Belge durumu PUT gövdesinden değiştirilemez. Aynı değer gelirse yok sayılır.
 */
function putDurumDegisti(mevcutDurum, body) {
  if (!body || body.status == null || body.status === '') return false;
  return String(body.status) !== String(mevcutDurum == null || mevcutDurum === '' ? '' : mevcutDurum);
}

function putDurumHatasi(mevcutDurum) {
  const err = new Error(`Durum PUT ile değiştirilemez (şu an: ${mevcutDurum || '—'}). Onay, iptal veya kapat işlemini kullanın.`);
  err.status = 409;
  err.code = 'BELGE_DURUM_GECISI';
  err.kod = 'BELGE_DURUM_GECISI';
  return err;
}

function assertPutDurumSabit(mevcutDurum, body) {
  if (putDurumDegisti(mevcutDurum, body)) throw putDurumHatasi(mevcutDurum);
}

function assertPutAlanSabit(mevcut, body, alan, etiket) {
  if (!body || !Object.prototype.hasOwnProperty.call(body, alan)) return;
  if (body[alan] == null || body[alan] === '') return;
  if (String(body[alan]) === String(mevcut == null ? '' : mevcut)) return;
  const err = new Error(`${etiket || alan} PUT ile değiştirilemez (şu an: ${mevcut || '—'}). İş akışı işlemini kullanın.`);
  err.status = 409;
  err.code = 'BELGE_DURUM_GECISI';
  err.kod = 'BELGE_DURUM_GECISI';
  throw err;
}

module.exports = { putDurumDegisti, putDurumHatasi, assertPutDurumSabit, assertPutAlanSabit };
