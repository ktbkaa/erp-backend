const express = require('express');
const router = express.Router();
const pool = require('../db');
const { sendRouteError } = require('../src/middleware/errorHandler');
const { companyIdFromReq } = require('../src/utils/firmaScope');

router.get('/', async (req, res) => {
  try {
    const onlyActive = req.query.is_active === 'true';
    const firmaId = companyIdFromReq(req);
    const r = await pool.query(
      `SELECT * FROM document_types
       WHERE ($1::boolean IS NOT TRUE OR is_active IS DISTINCT FROM FALSE)
         AND ($2::int IS NULL OR company_id IS NULL OR company_id = $2)
       ORDER BY module, document_type_code`,
      [onlyActive || null, firmaId],
    );
    res.json(r.rows);
  } catch (err) {
    if (err.code === '23503') {
                return res.status(409).json({
                    hata: 'Kayıt bağlı veriler nedeniyle silinemedi veya güncellenemedi. Önce ilişkili kayıtları kaldırın.',
                    kod: 'ERR-FK-23503',
                });
            }
    sendRouteError(res, err);
  }
});

router.get('/:id', async (req, res) => {
  try {
    const byId = /^\d+$/.test(String(req.params.id));
    const r = await pool.query(
      byId
        ? `SELECT * FROM document_types WHERE id=$1`
        : `SELECT * FROM document_types WHERE document_type_code=$1`,
      [req.params.id],
    );
    if (!r.rows[0]) return res.status(404).json({ hata: 'Belge tipi bulunamadı.' });
    res.json(r.rows[0]);
  } catch (err) {
    if (err.code === '23503') {
                return res.status(409).json({
                    hata: 'Kayıt bağlı veriler nedeniyle silinemedi veya güncellenemedi. Önce ilişkili kayıtları kaldırın.',
                    kod: 'ERR-FK-23503',
                });
            }
    sendRouteError(res, err);
  }
});

router.post('/', async (req, res) => {
  try {
    const b = req.body || {};
    if (!b.document_type_code || !b.document_type_name) {
      return res.status(400).json({ hata: 'document_type_code ve document_type_name zorunlu.' });
    }
    const r = await pool.query(
      `INSERT INTO document_types (
         document_type_code, document_type_name, module, affects_stock, is_active, company_id
       ) VALUES ($1,$2,$3,COALESCE($4,FALSE),COALESCE($5,TRUE),$6)
       RETURNING *`,
      [b.document_type_code, b.document_type_name, b.module || null, b.affects_stock, b.is_active, companyIdFromReq(req)],
    );
    res.status(201).json(r.rows[0]);
  } catch (err) {
    if (err.code === '23503') {
                return res.status(409).json({
                    hata: 'Kayıt bağlı veriler nedeniyle silinemedi veya güncellenemedi. Önce ilişkili kayıtları kaldırın.',
                    kod: 'ERR-FK-23503',
                });
            }
    sendRouteError(res, err);
  }
});

router.put('/:id', async (req, res) => {
  try {
    const b = req.body || {};
    const mevcut = await pool.query('SELECT document_type_code FROM document_types WHERE id=$1', [req.params.id]);
    if (!mevcut.rows[0]) return res.status(404).json({ hata: 'Belge tipi bulunamadı.' });
    require('../src/utils/tanimKod').assertTanimKodSabit(
      mevcut.rows[0].document_type_code, b.document_type_code, 'Belge tipi kodu',
    );
    const r = await pool.query(
      `UPDATE document_types SET
         document_type_name = COALESCE($2, document_type_name),
         module = COALESCE($3, module),
         affects_stock = COALESCE($4, affects_stock),
         is_active = COALESCE($5, is_active)
       WHERE id=$1 RETURNING *`,
      [req.params.id, b.document_type_name, b.module, b.affects_stock, b.is_active],
    );
    if (!r.rows[0]) return res.status(404).json({ hata: 'Belge tipi bulunamadı.' });
    res.json(r.rows[0]);
  } catch (err) {
    if (err.code === '23503') {
                return res.status(409).json({
                    hata: 'Kayıt bağlı veriler nedeniyle silinemedi veya güncellenemedi. Önce ilişkili kayıtları kaldırın.',
                    kod: 'ERR-FK-23503',
                });
            }
    sendRouteError(res, err);
  }
});

router.delete('/:id', async (req, res) => {
  try {
    const mevcut = await pool.query('SELECT id, document_type_code FROM document_types WHERE id=$1', [req.params.id]);
    if (!mevcut.rows[0]) return res.status(404).json({ hata: 'Belge tipi bulunamadı.' });
    await require('../src/utils/tanimKod').assertTanimKayitKullanilmiyor(pool, {
      table: 'document_types',
      id: mevcut.rows[0].id,
      code: mevcut.rows[0].document_type_code,
      mesaj: 'Belge tipi kullanımda; silinemez. Pasife alın.',
    });
    const r = await pool.query(
      `UPDATE document_types SET is_active=FALSE WHERE id=$1 RETURNING *`,
      [req.params.id],
    );
    if (!r.rows[0]) return res.status(404).json({ hata: 'Belge tipi bulunamadı.' });
    res.json({ is_deleted: false, pasife_alindi: true, ...r.rows[0] });
  } catch (err) {
    if (err.code === '23503') {
                return res.status(409).json({
                    hata: 'Kayıt bağlı veriler nedeniyle silinemedi veya güncellenemedi. Önce ilişkili kayıtları kaldırın.',
                    kod: 'ERR-FK-23503',
                });
            }
    sendRouteError(res, err);
  }
});

module.exports = router;
