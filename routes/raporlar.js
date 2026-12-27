'use strict';

const express = require('express');
const router = express.Router();
const pool = require('../db');
const { sendRouteError } = require('../src/middleware/errorHandler');
const { ctx } = require('../src/services/raporlar/sql');
const { KATALOG } = require('../src/services/raporlar/katalog');

router.get('/', (req, res) => {
  res.json(Object.entries(KATALOG).map(([kod, t]) => ({ kod, ekran: t.ekran, modul: t.modul })));
});

router.get('/:kod', async (req, res) => {
  try {
    const tanim = KATALOG[req.params.kod];
    if (!tanim) return res.status(404).json({ hata: 'Rapor bulunamadı.', kod: 'RAPOR_YOK' });
    const rows = await tanim.calistir(pool, ctx(req));
    res.json(rows);
  } catch (err) {
    sendRouteError(res, err);
  }
});

module.exports = router;
