const { createDocumentRouter } = require('./_belgeCrud');
const pool = require('../db');

const router = createDocumentRouter({
    table: 'rfqs',
    lineTable: 'rfq_lines',
    fk: 'rfq_id',
    noField: 'rfq_no',
    seri: 'SATINALMA_TEKLIF_ISTEK',
    notFound: 'Teklif isteği bulunamadı.',
    allowedDurum: ['Acik', 'Onayli', 'TeklifeDonustu', 'Iptal', 'Kapali'],
    requireCari: false,
    linePrice: false,
    extraFields: ['plant_id', 'company_id', 'status'],
    onayKaynak: ['Acik'],
    onayHedef: 'Onayli',
});

router.get('/:id/tedarikciler', async (req, res, next) => {
  try {
    const r = await pool.query(
      `SELECT s.*, p.partner_code, p.partner_name
       FROM rfq_suppliers s
       JOIN partners p ON p.id = s.partner_id
       WHERE s.rfq_id = $1
       ORDER BY s.id`,
      [req.params.id],
    );
    res.json(r.rows);
  } catch (err) {
    next(err);
  }
});

router.post('/:id/tedarikciler', async (req, res, next) => {
  try {
    const ids = Array.isArray(req.body?.partner_ids) ? req.body.partner_ids : [req.body?.partner_id];
    const eklenen = [];
    for (const partnerId of ids) {
      if (!partnerId) continue;
      const r = await pool.query(
        `INSERT INTO rfq_suppliers (rfq_id, partner_id, sent_at)
         VALUES ($1,$2,NOW())
         ON CONFLICT (rfq_id, partner_id) DO UPDATE SET sent_at = NOW()
         RETURNING *`,
        [req.params.id, partnerId],
      );
      eklenen.push(r.rows[0]);
    }
    res.status(201).json(eklenen);
  } catch (err) {
    next(err);
  }
});

router.get('/:id/karsilastirma', async (req, res, next) => {
  try {
    const r = await pool.query(
      `SELECT q.id, q.quotation_no, q.partner_id, c.partner_name, q.status,
              q.payment_term_code, q.valid_date, q.grand_total, q.currency_code,
              COALESCE(SUM(l.quantity * l.unit_price), 0) AS satir_toplam,
              MIN(l.delivery_date) AS teslim_tarihi,
              MIN(l.unit_price) AS birim_fiyat
       FROM purchase_quotations q
       JOIN partners c ON c.id = q.partner_id
       LEFT JOIN purchase_quotation_lines l ON l.quotation_id = q.id
       WHERE q.rfq_id = $1
       GROUP BY q.id, c.partner_name
       ORDER BY COALESCE(q.grand_total, SUM(l.quantity * l.unit_price)), q.id`,
      [req.params.id],
    );
    res.json(r.rows);
  } catch (err) {
    next(err);
  }
});

module.exports = router;
