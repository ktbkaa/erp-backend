const express = require('express');
const router = express.Router();
const pool = require('../db');
const { companyIdFromReq } = require('../src/utils/firmaScope');
const { withTransaction } = require('../src/utils/withTransaction');
const {
  satirlariRezerveEt,
  cancelReservation,
  expireReservations,
} = require('../src/services/rezervasyonService');

async function getReservation(id) {
  const r = await pool.query(
    `
    SELECT r.*,
           s.item_code, s.item_name, s.uom_code AS stok_birim,
           sp.order_no, sp.status AS siparis_durum,
           d.warehouse_code, d.warehouse_name
    FROM item_reservations r
    JOIN items s ON s.id = r.item_id
    LEFT JOIN sales_orders sp ON sp.id = r.sales_order_id
    LEFT JOIN warehouses d ON d.id = r.warehouse_id
    WHERE r.id = $1
    `,
    [id]
  );
  return r.rows[0] || null;
}

router.get('/', async (req, res, next) => {
  try {
    await expireReservations(pool);
    const where = [];
    const params = [];
    if (req.query.sales_order_id) {
      params.push(Number(req.query.sales_order_id));
      where.push(`r.sales_order_id = $${params.length}`);
    }
    if (req.query.item_id) {
      params.push(Number(req.query.item_id));
      where.push(`r.item_id = $${params.length}`);
    }
    if (req.query.warehouse_id) {
      params.push(Number(req.query.warehouse_id));
      where.push(`r.warehouse_id = $${params.length}`);
    }
    if (req.query.item_code) {
      params.push(`%${String(req.query.item_code).trim()}%`);
      where.push(`s.item_code ILIKE $${params.length}`);
    }
    if (req.query.reservation_no) {
      params.push(`%${String(req.query.reservation_no).trim()}%`);
      where.push(`r.reservation_no ILIKE $${params.length}`);
    }
    const firmaId = companyIdFromReq(req);
    if (firmaId) {
      // Kayıt kapsamıyla aynı kural (firmaKayitKapsami): depo → iş yeri firması
      params.push(firmaId);
      where.push(`(SELECT pl.company_id FROM plants pl WHERE pl.id = d.plant_id) = $${params.length}`);
    }
    if (req.query.status) {
      params.push(req.query.status);
      where.push(`r.status = $${params.length}`);
    } else if (req.query.hepsi !== '1' && req.query.all !== '1') {
      where.push(`r.status = 'Aktif'`);
    }
    const r = await pool.query(
      `
      SELECT r.*,
             s.item_code, s.item_name,
             sp.order_no,
             d.warehouse_code, d.warehouse_name
      FROM item_reservations r
      JOIN items s ON s.id = r.item_id
      LEFT JOIN sales_orders sp ON sp.id = r.sales_order_id
      LEFT JOIN warehouses d ON d.id = r.warehouse_id
      ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
      ORDER BY r.id DESC
      ${require('../src/utils/listeSiniri').listeKuyruk(req, 'LIMIT 500')}
      `,
      params
    );
    res.json(r.rows);
  } catch (err) {
    next(err);
  }
});

router.get('/:id', async (req, res, next) => {
  try {
    const row = await getReservation(req.params.id);
    if (!row) return res.status(404).json({ hata: 'Rezervasyon bulunamadı.' });
    res.json({
      ...row,
      satirlar: [{
        item_id: row.item_id,
        item_code: row.item_code,
        item_name: row.item_name,
        sales_order_line_id: row.sales_order_line_id || null,
        quantity: row.quantity,
        warehouse_id: row.warehouse_id,
        lot_id: row.lot_id || null,
        expiry_date: row.expiry_date || null,
        uom_code: row.stok_birim || row.uom_code || null,
        description: row.description || null,
      }],
    });
  } catch (err) {
    next(err);
  }
});

/**
 * Yeni rezervasyon(lar).
 * Body: {
 *   sales_order_id,
 *   warehouse_id?,          // satırda yoksa varsayılan
 *   satirlar: [{ sales_order_line_id?, item_id, warehouse_id?, quantity }]
 * }
 */
router.post('/', async (req, res, next) => {
  try {
    const body = req.body || {};
    const siparisId = Number(body.sales_order_id);
    if (!siparisId) return res.status(400).json({ hata: 'sales_order_id zorunlu.' });
    const satirlar = body.satirlar || body.kalemler || [];
    if (!Array.isArray(satirlar) || !satirlar.length) {
      return res.status(400).json({ hata: 'En az bir stok satırı seçin.' });
    }
    const olusan = await withTransaction(pool, async (client) => satirlariRezerveEt(client, siparisId, {
      depoId: body.warehouse_id ? Number(body.warehouse_id) : null,
      satirlar,
    }));
    const detay = [];
    for (const o of olusan) detay.push(await getReservation(o.id));
    res.status(201).json({
      id: detay[0]?.id,
      rezervasyonlar: detay,
      count: detay.length,
      sales_order_id: siparisId,
      ...detay[0],
    });
  } catch (err) {
    next(err);
  }
});

/** Tek rezervasyon iptal */
router.post('/:id/iptal', async (req, res, next) => {
  try {
    await withTransaction(pool, async (client) => {
      await cancelReservation(client, Number(req.params.id));
    });
    res.json(await getReservation(req.params.id));
  } catch (err) {
    next(err);
  }
});

router.delete('/:id', async (req, res, next) => {
  try {
    await withTransaction(pool, async (client) => {
      await cancelReservation(client, Number(req.params.id));
    });
    res.json({ is_deleted: true, id: Number(req.params.id), iptal: true });
  } catch (err) {
    next(err);
  }
});

router.put('/:id', (req, res) => {
  res.status(409).json({ hata: 'Rezervasyon düzeltilemez. İptal edip yeniden oluşturun.' });
});

module.exports = router;
