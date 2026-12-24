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

module.exports = { putDurumDegisti, putDurumHatasi, assertPutDurumSabit };
