const express = require('express');
const router = express.Router();
const pool = require('../db');
const { withTransaction } = require('../src/utils/withTransaction');
const { companyIdFromReq } = require('../src/utils/firmaScope');
const { reqUserCode } = require('../src/utils/yetki');
const { donemKapat, donemYenidenAc } = require('../src/services/muhasebeMotorService');
const { registerIdCrud } = require('../src/utils/registerIdCrud');

router.get('/mali-yillar', async (req, res, next) => {
  try {
    const firmaId = companyIdFromReq(req);
    const r = await pool.query(
      `
      SELECT * FROM fiscal_years
      WHERE company_id IS NULL OR company_id=$1
      ORDER BY year DESC
      `,
      [firmaId]
    );
    res.json(r.rows);
  } catch (err) {
    next(err);
  }
});

router.get('/mali-yillar/:id', async (req, res, next) => {
  try {
    const r = await pool.query(`SELECT * FROM fiscal_years WHERE id=$1`, [req.params.id]);
    if (!r.rows[0]) return res.status(404).json({ hata: 'Mali yıl bulunamadı.' });
    res.json(r.rows[0]);
  } catch (err) {
    next(err);
  }
});

router.post('/mali-yillar', async (req, res, next) => {
  try {
    const b = req.body || {};
    const firmaId = companyIdFromReq(req) || b.company_id;
    if (!firmaId || !b.year) {
      return res.status(400).json({ hata: 'company_id ve year zorunlu.' });
    }
    const year = Number(b.year);
    const start = b.start_date || `${year}-01-01`;
    const end = b.end_date || `${year}-12-31`;
    const r = await pool.query(
      `INSERT INTO fiscal_years (company_id, year, start_date, end_date, status)
       VALUES ($1,$2,$3,$4,COALESCE($5,'Acik'))
       RETURNING *`,
      [firmaId, year, start, end, b.status],
    );
    res.status(201).json(r.rows[0]);
  } catch (err) {
    next(err);
  }
});

router.put('/mali-yillar/:id', async (req, res, next) => {
  try {
    const b = req.body || {};
    const r = await pool.query(
      `UPDATE fiscal_years SET
         start_date = COALESCE($2, start_date),
         end_date = COALESCE($3, end_date)
       WHERE id=$1 RETURNING *`,
      [req.params.id, b.start_date, b.end_date],
    );
    if (!r.rows[0]) return res.status(404).json({ hata: 'Mali yıl bulunamadı.' });
    res.json(r.rows[0]);
  } catch (err) {
    next(err);
  }
});

router.post('/mali-yillar/:id/kapat', async (req, res, next) => {
  try {
    const acikDonem = await pool.query(
      `SELECT 1 FROM accounting_periods
       WHERE fiscal_year_id=$1 AND COALESCE(status,'Acik') NOT IN ('Kapali') LIMIT 1`,
      [req.params.id],
    );
    if (acikDonem.rows[0]) {
      return res.status(409).json({ hata: 'Mali yılda açık dönem var; önce dönemleri kapatın.', kod: 'MALI_YIL_ACIK_DONEM' });
    }
    const r = await pool.query(
      `UPDATE fiscal_years SET status='Kapali' WHERE id=$1 AND COALESCE(status,'Acik')='Acik' RETURNING *`,
      [req.params.id],
    );
    if (!r.rows[0]) {
      const cur = await pool.query(`SELECT status FROM fiscal_years WHERE id=$1`, [req.params.id]);
      if (!cur.rows[0]) return res.status(404).json({ hata: 'Mali yıl bulunamadı.' });
      return res.status(409).json({ hata: `Mali yıl kapatılamaz (durum: ${cur.rows[0].status}).` });
    }
    res.json(r.rows[0]);
  } catch (err) {
    next(err);
  }
});

router.get('/', async (req, res, next) => {
  try {
    const firmaId = companyIdFromReq(req);
    const r = await pool.query(
      `
      SELECT d.*, y.year AS mali_yil
      FROM accounting_periods d
      JOIN fiscal_years y ON y.id = d.fiscal_year_id
      WHERE d.company_id IS NULL OR d.company_id=$1
      ORDER BY d.start_date DESC
      `,
      [firmaId]
    );
    res.json(r.rows);
  } catch (err) {
    next(err);
  }
});

router.get('/:id', async (req, res, next) => {
  try {
    const r = await pool.query(
      `SELECT d.*, y.year AS mali_yil FROM accounting_periods d
       JOIN fiscal_years y ON y.id=d.fiscal_year_id WHERE d.id=$1`,
      [req.params.id]
    );
    if (!r.rows[0]) return res.status(404).json({ hata: 'Dönem bulunamadı.' });
    res.json(r.rows[0]);
  } catch (err) {
    next(err);
  }
});

router.post('/:id/kapat', async (req, res, next) => {
  try {
    const row = await withTransaction(pool, (client) =>
      donemKapat(client, Number(req.params.id), { kullaniciKodu: reqUserCode(req) })
    );
    res.json({
      ...row,
      message: 'Dönem kapatıldı. Bu tarih aralığına yeni kesin fiş yazılamaz.',
    });
  } catch (err) {
    res.status(err.status || 500).json({ hata: err.message, kod: err.kod });
  }
});

router.post('/:id/yeniden-ac', async (req, res, next) => {
  try {
    const row = await withTransaction(pool, (client) =>
      donemYenidenAc(client, Number(req.params.id), { kullaniciKodu: reqUserCode(req) })
    );
    res.json({
      ...row,
      message: 'Dönem yeniden açıldı (YenidenAcik). İşlemler audit ile izlenir.',
    });
  } catch (err) {
    res.status(err.status || 500).json({ hata: err.message, kod: err.kod });
  }
});

registerIdCrud(router, pool, {
  path: '/mali-yillar',
  table: 'fiscal_years',
  notFound: 'Mali yıl bulunamadı.',
  skipGet: true,
  skipPut: true,
  canDelete: async (row) => {
    const used = await pool.query('SELECT 1 FROM accounting_periods WHERE fiscal_year_id=$1 LIMIT 1', [row.id]);
    if (used.rows[0]) return 'Mali yıla bağlı dönemler var; silinemez.';
    return true;
  },
});

module.exports = router;
