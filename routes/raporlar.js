'use strict';

const express = require('express');
const router = express.Router();
const pool = require('../db');
const { sendRouteError } = require('../src/middleware/errorHandler');
const { ctx } = require('../src/services/raporlar/sql');
const { KATALOG } = require('../src/services/raporlar/katalog');
const { PANO_KODLARI, panoCalistir } = require('../src/services/raporlar/pano');

router.get('/', (req, res) => {
  res.json(Object.entries(KATALOG).map(([kod, t]) => ({ kod, ekran: t.ekran, modul: t.modul })));
});

router.get('/:kod/pano', async (req, res) => {
  try {
    if (!PANO_KODLARI.has(req.params.kod)) {
      return res.status(404).json({ hata: 'Bu rapor için pano yok.', kod: 'PANO_YOK' });
    }
    const c = ctx(req);
    if (!c.firmaId) {
      return res.status(400).json({ hata: 'Rapor için firma seçilmelidir.', kod: 'FIRMA_SECILMEDI' });
    }
    const data = await panoCalistir(pool, req.params.kod, c);
    res.json(data);
  } catch (err) {
    sendRouteError(res, err);
  }
});

router.get('/:kod', async (req, res) => {
  try {
    const tanim = KATALOG[req.params.kod];
    if (!tanim) return res.status(404).json({ hata: 'Rapor bulunamadı.', kod: 'RAPOR_YOK' });
    const c = ctx(req);
    if (!c.firmaId) {
      return res.status(400).json({ hata: 'Rapor için firma seçilmelidir.', kod: 'FIRMA_SECILMEDI' });
    }
    const rows = await tanim.calistir(pool, c);
    res.json(rows);
  } catch (err) {
    sendRouteError(res, err);
  }
});

module.exports = router;
