const express = require('express');
const router = express.Router();
const pool = require('../db');
const { withTransaction } = require('../src/utils/withTransaction');
const { gonderBir, yenidenDene } = require('../src/services/epostaService');
const { sendRouteError } = require('../src/middleware/errorHandler');

router.get('/', async (req, res) => {
    try {
        const params = [];
        const where = [];
        if (req.query.status) {
            params.push(req.query.status);
            where.push(`status=$${params.length}`);
        }
        if (req.query.source_type) {
            params.push(req.query.source_type);
            where.push(`source_type=$${params.length}`);
        }
        if (req.query.source_id) {
            params.push(Number(req.query.source_id));
            where.push(`source_id=$${params.length}`);
        }
        const r = await pool.query(
            `
            SELECT * FROM email_dispatches
            ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
            ORDER BY id DESC ${require('../src/utils/listeSiniri').listeKuyruk(req, 'LIMIT 500')}
            `,
            params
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
        const r = await pool.query('SELECT * FROM email_dispatches WHERE id=$1', [req.params.id]);
        if (!r.rows[0]) return res.status(404).json({ hata: 'Kayıt yok.' });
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

router.post('/:id/gonder', async (req, res) => {
    try {
        const result = await withTransaction(pool, async (client) => gonderBir(client, Number(req.params.id)));
        res.json(result);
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

router.post('/:id/yeniden-dene', async (req, res) => {
    try {
        const result = await withTransaction(pool, async (client) => yenidenDene(client, Number(req.params.id)));
        res.json(result);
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
