const express = require('express');
const router = express.Router();
const pool = require('../db');
const { companyIdFromReq } = require('../src/utils/firmaScope');
const { sendRouteError } = require('../src/middleware/errorHandler');
const { buildZpl, buildLabelPdfHtml, resolveLabelPayload } = require('../src/services/etiketService');

function firmaZorunlu(req, res) {
  const companyId = companyIdFromReq(req);
  if (!companyId) {
    res.status(400).json({ hata: 'X-Firma-Id zorunlu.', kod: 'FIRMA_ZORUNLU' });
    return null;
  }
  return Number(companyId);
}

router.post('/onizleme', async (req, res) => {
  try {
    const companyId = firmaZorunlu(req, res);
    if (!companyId) return;
    const b = req.body || {};
    let payload = b.title
      ? { title: b.title, lines: b.lines || [], barcode: b.barcode || null }
      : await resolveLabelPayload(pool, { companyId, kind: b.kind, id: Number(b.id) });
    if (!payload) return res.status(404).json({ hata: 'Etiket kaynağı bulunamadı.' });
    const format = String(b.format || 'both').toLowerCase();
    const out = { ...payload };
    if (format === 'zpl' || format === 'both') out.zpl = buildZpl(payload);
    if (format === 'pdf' || format === 'html' || format === 'both') {
      out.html = buildLabelPdfHtml(payload);
    }
    res.json(out);
  } catch (err) {
    sendRouteError(res, err);
  }
});

router.post('/yazdir', async (req, res) => {
  try {
    const companyId = firmaZorunlu(req, res);
    if (!companyId) return;
    const b = req.body || {};
    let payload = b.title
      ? { title: b.title, lines: b.lines || [], barcode: b.barcode || null }
      : await resolveLabelPayload(pool, { companyId, kind: b.kind, id: Number(b.id) });
    if (!payload) return res.status(404).json({ hata: 'Etiket kaynağı bulunamadı.' });
    const format = String(b.format || 'zpl').toLowerCase();
    if (format === 'zpl') {
      res.setHeader('Content-Type', 'application/zpl');
      res.setHeader('Content-Disposition', 'inline; filename="etiket.zpl"');
      return res.send(buildZpl(payload));
    }
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.send(buildLabelPdfHtml(payload));
  } catch (err) {
    sendRouteError(res, err);
  }
});

module.exports = router;
