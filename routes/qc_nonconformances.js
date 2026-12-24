const express = require('express');
const router = express.Router();
const pool = require('../db');
const { companyIdFromReq } = require('../src/utils/firmaScope');
const { sendRouteError } = require('../src/middleware/errorHandler');
const { durumGecis, assertPutDurumSabit } = require('../src/utils/durumGecis');

const NCR_GECIS = { Kapali: ['Acik'], Iptal: ['Acik'] };

router.get('/', async (req, res, next) => {
  try {
    const params = [];
    const where = [];
    const firmaId = companyIdFromReq(req) || Number(req.query.company_id) || null;
    if (firmaId) {
      params.push(firmaId);
      where.push(`COALESCE(u.company_id, e.company_id) = $${params.length}`);
    }
    if (req.query.order_id) {
      params.push(Number(req.query.order_id));
      where.push(`u.order_id = $${params.length}`);
    }
    if (req.query.status) {
      params.push(req.query.status);
      where.push(`u.status = $${params.length}`);
    }
    const sql = `
      SELECT u.*, e.order_no, e.direction, s.item_code, s.item_name,
             r.reason_code AS ret_kodu, r.reason_name AS ret_adi
      FROM qc_nonconformances u
      JOIN qc_orders e ON e.id = u.order_id
      LEFT JOIN items s ON s.id = e.item_id
      LEFT JOIN qc_rejection_reasons r ON r.id = u.rejection_reason_id
      ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
      ORDER BY u.id DESC
    `;
    const r = await pool.query(sql, params);
    res.json(r.rows);
  } catch (err) {
    next(err);
  }
});

router.post('/', async (req, res, next) => {
  try {
    const { order_id, rejection_reason_id, quantity, description, corrective_action } = req.body || {};
    if (!order_id) return res.status(400).json({ hata: 'order_id zorunlu.' });
    const emir = await pool.query('SELECT company_id FROM qc_orders WHERE id=$1', [order_id]);
    if (!emir.rows[0]) return res.status(404).json({ hata: 'Kalite emri bulunamadı.' });
    const firmaId = emir.rows[0].company_id || companyIdFromReq(req) || req.body?.company_id || null;
    const r = await pool.query(
      `INSERT INTO qc_nonconformances (order_id, rejection_reason_id, quantity, description, corrective_action, status, company_id)
       VALUES ($1,$2,$3,$4,$5,'Acik',$6) RETURNING *`,
      [order_id, rejection_reason_id || null, quantity || null, description || null, corrective_action || null, firmaId]
    );
    res.status(201).json(r.rows[0]);
  } catch (err) {
    next(err);
  }
});

router.put('/:id', async (req, res, next) => {
  try {
    const mevcut = await pool.query('SELECT status FROM qc_nonconformances WHERE id=$1', [req.params.id]);
    if (!mevcut.rows[0]) return res.status(404).json({ hata: 'Uygunsuzluk bulunamadı.' });
    assertPutDurumSabit(mevcut.rows[0].status, req.body);
    if (['Kapali', 'Iptal'].includes(String(mevcut.rows[0].status))) {
      return res.status(409).json({ hata: 'Kapanmış uygunsuzluk düzeltilemez.', kod: 'BELGE_KILITLI' });
    }
    const { rejection_reason_id, quantity, description, corrective_action } = req.body || {};
    const r = await pool.query(
      `UPDATE qc_nonconformances SET
         rejection_reason_id = COALESCE($2, rejection_reason_id),
         quantity = COALESCE($3, quantity),
         description = COALESCE($4, description),
         corrective_action = COALESCE($5, corrective_action)
       WHERE id=$1 RETURNING *`,
      [req.params.id, rejection_reason_id, quantity, description, corrective_action]
    );
    if (!r.rows[0]) return res.status(404).json({ hata: 'Uygunsuzluk bulunamadı.' });
    res.json(r.rows[0]);
  } catch (err) {
    next(err);
  }
});

async function ncrGecis(req, res, hedef) {
  try {
    const row = await durumGecis(pool, {
      table: 'qc_nonconformances', id: req.params.id, hedef, izin: NCR_GECIS, notFound: 'Uygunsuzluk bulunamadı.',
    });
    res.json(row);
  } catch (err) {
    sendRouteError(res, err);
  }
}

router.post('/:id/kapat', (req, res) => ncrGecis(req, res, 'Kapali'));
router.post('/:id/iptal', (req, res) => ncrGecis(req, res, 'Iptal'));

const { registerIdCrud } = require('../src/utils/registerIdCrud');
registerIdCrud(router, pool, {
  path: '',
  table: 'qc_nonconformances',
  notFound: 'Uygunsuzluk bulunamadı.',
  skipPut: true,
});

module.exports = router;
