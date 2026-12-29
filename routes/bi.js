'use strict';

const express = require('express');
const router = express.Router();
const { sendRouteError } = require('../src/middleware/errorHandler');
const { katalogOzet, registrySenkron } = require('../src/services/bi/katalog');
const { maliyetGorebilir, firmaZorunlu } = require('../src/services/bi/yetki');
const { sorguCalistir } = require('../src/services/bi/calistir');
const kayit = require('../src/services/bi/kayitService');
const { disaAktar, chromiumDurumu } = require('../src/services/bi/cikti');
const { satisAylikYenile } = require('../src/services/bi/mv');
const kuyruk = require('../src/services/bi/kuyruk');
const { biDenetimYaz } = require('../src/services/bi/denetim');
const pool = require('../db');
const { isAdminUser } = require('../src/utils/yetki');

router.get('/katalog', async (req, res) => {
  try {
    await firmaZorunlu(req);
    const maliyet = await maliyetGorebilir(req);
    res.json({ veri_kumeleri: katalogOzet({ maliyetGorebilir: maliyet }) });
  } catch (err) {
    sendRouteError(res, err);
  }
});

router.get('/durum', async (req, res) => {
  try {
    const chrome = chromiumDurumu();
    const k = await kuyruk.kuyrukDurumu();
    res.json({
      chromium: { hazir: chrome.hazir, kod: chrome.kod || null, mesaj: chrome.mesaj || null },
      kuyruk: k,
    });
  } catch (err) {
    sendRouteError(res, err);
  }
});

router.post('/sorgu', async (req, res) => {
  try {
    const sonuc = await sorguCalistir(req, req.body || {});
    res.json(sonuc);
  } catch (err) {
    await biDenetimYaz({
      companyId: req.firmaId,
      userCode: req.user?.user_code,
      action: 'sorgu',
      datasetId: req.body?.veri_kumesi,
      status: 'hata',
      errorCode: err.kod,
      istek: req.body,
    });
    sendRouteError(res, err);
  }
});

router.post('/disa-aktar', async (req, res) => {
  try {
    const body = req.body || {};
    const sonuc = body.rapor_id
      ? await kayit.raporCalistir(req, Number(body.rapor_id))
      : await sorguCalistir(req, body.sorgu || body, { action: 'disa-aktar' });
    const cikti = await disaAktar({
      format: body.format || 'xlsx',
      sonuc,
      baslik: body.baslik || 'BI rapor',
      grafikTuru: body.grafik_turu,
    });
    await biDenetimYaz({
      companyId: req.firmaId,
      userCode: req.user?.user_code,
      action: 'disa-aktar',
      datasetId: sonuc.veri_kumesi,
      reportId: body.rapor_id || null,
      rowCount: sonuc.satir_sayisi,
      status: 'ok',
      istek: { format: body.format, veri_kumesi: sonuc.veri_kumesi },
    });
    res.setHeader('Content-Type', cikti.mime);
    res.setHeader('Content-Disposition', `attachment; filename="bi-rapor.${cikti.uzanti}"`);
    res.send(cikti.buffer);
  } catch (err) {
    sendRouteError(res, err);
  }
});

router.get('/raporlar', async (req, res) => {
  try { res.json(await kayit.raporListe(req)); } catch (err) { sendRouteError(res, err); }
});

router.post('/raporlar', async (req, res) => {
  try { res.status(201).json(await kayit.raporKaydet(req, req.body || {})); } catch (err) { sendRouteError(res, err); }
});

router.get('/raporlar/:id', async (req, res) => {
  try { res.json(await kayit.raporGetir(req, Number(req.params.id))); } catch (err) { sendRouteError(res, err); }
});

router.put('/raporlar/:id', async (req, res) => {
  try { res.json(await kayit.raporKaydet(req, req.body || {}, Number(req.params.id))); } catch (err) { sendRouteError(res, err); }
});

router.post('/raporlar/:id/calistir', async (req, res) => {
  try { res.json(await kayit.raporCalistir(req, Number(req.params.id))); } catch (err) { sendRouteError(res, err); }
});

router.post('/raporlar/:id/paylas', async (req, res) => {
  try { res.json(await kayit.raporPaylas(req, Number(req.params.id), req.body || {})); } catch (err) { sendRouteError(res, err); }
});

router.get('/panolar', async (req, res) => {
  try { res.json(await kayit.panoListe(req)); } catch (err) { sendRouteError(res, err); }
});

router.post('/panolar', async (req, res) => {
  try { res.status(201).json(await kayit.panoKaydet(req, req.body || {})); } catch (err) { sendRouteError(res, err); }
});

router.put('/panolar/:id', async (req, res) => {
  try { res.json(await kayit.panoKaydet(req, req.body || {}, Number(req.params.id))); } catch (err) { sendRouteError(res, err); }
});

router.post('/ozet/yenile', async (req, res) => {
  try {
    await firmaZorunlu(req);
    if (req.user && !isAdminUser(req.user) && req.user.role !== 'Yönetici') {
      const err = new Error('Özet yenileme yönetici ister.');
      err.status = 403;
      err.kod = 'YETKI_YOK';
      throw err;
    }
    res.json(await satisAylikYenile());
  } catch (err) {
    sendRouteError(res, err);
  }
});

router.post('/isler', async (req, res) => {
  try {
    req.firmaId = await firmaZorunlu(req);
    const body = req.body || {};
    let sorgu = body.sorgu;
    if (body.rapor_id) {
      const rapor = await kayit.raporGetir(req, Number(body.rapor_id));
      sorgu = rapor.query_json;
    }
    const is = await kuyruk.isEkle(req, {
      tur: body.tur || 'cikti',
      sorgu,
      format: body.format || 'xlsx',
      baslik: body.baslik,
      grafik_turu: body.grafik_turu,
      report_id: body.rapor_id || null,
    });
    res.status(202).json(is);
  } catch (err) {
    sendRouteError(res, err);
  }
});

router.get('/isler/:id', async (req, res) => {
  try {
    req.firmaId = await firmaZorunlu(req);
    res.json(await kuyruk.isGetir(req, Number(req.params.id)));
  } catch (err) {
    sendRouteError(res, err);
  }
});

router.post('/katalog/senkron', async (req, res) => {
  try {
    if (req.user && !isAdminUser(req.user)) {
      const err = new Error('Katalog senkronu yönetici ister.');
      err.status = 403;
      err.kod = 'YETKI_YOK';
      throw err;
    }
    await registrySenkron(pool);
    res.json({ ok: true });
  } catch (err) {
    sendRouteError(res, err);
  }
});

module.exports = router;
