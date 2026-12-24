const express = require('express');
const router = express.Router();
const pool = require('../db');
const { sendRouteError } = require('../src/middleware/errorHandler');
const { assertTanimKodSabit, assertTanimKullanilmiyor } = require('../src/utils/tanimKod');

router.get('/', async (req, res) => {
    try {
        const onlyAktif = req.query.is_active === 'true';
        const result = await pool.query(
            `
            SELECT * FROM crm_activity_types
            ${onlyAktif ? 'WHERE is_active = TRUE' : ''}
            ORDER BY type_code
            `
        );
        res.json(result.rows);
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
        const r = await pool.query('SELECT * FROM crm_activity_types WHERE id=$1', [req.params.id]);
        if (!r.rows[0]) return res.status(404).json({ hata: 'Faaliyet tipi bulunamadı.' });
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
        const { type_code, type_name, is_active } = req.body;
        if (!type_code || !type_name) {
            return res.status(400).json({ hata: 'type_code ve type_name zorunlu.' });
        }
        const r = await pool.query(
            `
            INSERT INTO crm_activity_types (type_code, type_name, is_active)
            VALUES ($1,$2,COALESCE($3,TRUE)) RETURNING *
            `,
            [type_code, type_name, is_active]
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
        const { type_name, is_active } = req.body;
        const mevcut = await pool.query('SELECT type_code FROM crm_activity_types WHERE id=$1', [req.params.id]);
        if (!mevcut.rows[0]) return res.status(404).json({ hata: 'Faaliyet tipi bulunamadı.' });
        assertTanimKodSabit(mevcut.rows[0].type_code, req.body.type_code, 'Faaliyet tipi kodu');
        const r = await pool.query(
            `
            UPDATE crm_activity_types SET
                type_name = COALESCE($2, type_name),
                is_active = COALESCE($3, is_active)
            WHERE id=$1 RETURNING *
            `,
            [req.params.id, type_name || null, is_active]
        );
        if (!r.rows[0]) return res.status(404).json({ hata: 'Faaliyet tipi bulunamadı.' });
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
        await assertTanimKullanilmiyor(
            pool,
            `SELECT 1 FROM (
               SELECT 1 FROM crm_activities WHERE activity_type_id=$1
               UNION ALL
               SELECT 1 FROM crm_activity_plans WHERE activity_type_id=$1
             ) k LIMIT 1`,
            [req.params.id],
            'Faaliyet tipi kullanımda; silinemez. Pasife alın.',
        );
        const r = await pool.query('DELETE FROM crm_activity_types WHERE id=$1 RETURNING id', [req.params.id]);
        if (!r.rows[0]) return res.status(404).json({ hata: 'Faaliyet tipi bulunamadı.' });
        res.json({ is_deleted: true, id: Number(req.params.id) });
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
