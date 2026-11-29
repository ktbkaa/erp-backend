const express = require('express');
const router = express.Router();
const pool = require('../db');
const { kilitBilgisi } = require('../src/services/belgeKilitService');
const { companyIdFromReq } = require('../src/utils/firmaScope');
const { sendRouteError } = require('../src/middleware/errorHandler');

/** GET /belge-kilit/:tablo/:id — form Düzelt öncesi kilit uyarısı için. */
router.get('/:tablo/:id', async (req, res) => {
  try {
    const bilgi = await kilitBilgisi(pool, req.params.tablo, Number(req.params.id));
    const firmaId = companyIdFromReq(req);
    if (!bilgi || (firmaId && bilgi.company_id != null && Number(bilgi.company_id) !== Number(firmaId))) {
      return res.status(404).json({ hata: 'Belge bulunamadı.' });
    }
    const { company_id: _c, ...out } = bilgi;
    res.json(out);
  } catch (err) {
    sendRouteError(res, err);
  }
});

module.exports = router;
