'use strict';

const { canScreen, canModule, isFullAccess } = require('../../middleware/authorize');
const { veriKumesi } = require('./katalog');
const { biHata } = require('./hata');
const { companyIdFromReq } = require('../../utils/firmaScope');

async function maliyetGorebilir(req) {
  if (!req.user) return true;
  if (isFullAccess(req.user)) return true;
  return canScreen(req, ['stok-maliyet-izleme', 'stok-maliyetlendirme', 'maliyet-kurallari', 'rapor-stok-degerleme']);
}

async function firmaZorunlu(req) {
  const id = companyIdFromReq(req);
  if (!id) throw biHata(400, 'FIRMA_SECILMEDI', 'BI sorgusu için firma seçilmelidir.');
  return id;
}

async function veriKumesiYetkisi(req, datasetId) {
  const ds = veriKumesi(datasetId);
  if (!ds) throw biHata(400, 'BI_VERI_KUMESI_YOK', `Veri kümesi bulunamadı: ${datasetId}`);
  if (!req.user) return ds;
  if (isFullAccess(req.user)) return ds;
  const ekranOk = await canScreen(req, [ds.ekran, 'bi-pano']);
  const modulOk = await canModule(req, [ds.modul, 'bi']);
  if (!ekranOk && !modulOk) {
    throw biHata(403, 'BI_YETKI', `Bu veri kümesi için yetki yok (${ds.ad}).`);
  }
  return ds;
}

module.exports = { maliyetGorebilir, firmaZorunlu, veriKumesiYetkisi };
