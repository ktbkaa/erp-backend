const express = require('express');
const router = express.Router();
const pool = require('../db');
const { withTransaction } = require('../src/utils/withTransaction');
const { nextSequenceCode } = require('../src/utils/kodUretici');
const { sendRouteError } = require('../src/middleware/errorHandler');

function trimOrNull(v) {
    if (v === undefined || v === null) return null;
    if (typeof v === 'string') {
        const t = v.trim();
        return t === '' ? null : t;
    }
    return v;
}

router.get('/', async (req, res) => {
    try {
        const { is_active } = req.query;
        const where = [];
        if (is_active === 'true') where.push('is_active = TRUE');
        if (is_active === 'false') where.push('is_active = FALSE');
        const sql = `SELECT * FROM currencies ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY currency_code`;
        res.json((await pool.query(sql)).rows);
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
        const r = await pool.query('SELECT * FROM currencies WHERE id = $1', [req.params.id]);
        if (!r.rows[0]) return res.status(404).json({ hata: 'Para birimi bulunamadı.' });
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
        const currency_name = trimOrNull(req.body.currency_name);
        if (!currency_name) return res.status(400).json({ hata: 'currency_name zorunludur.' });
        const row = await withTransaction(pool, async (client) => {
            const raw = trimOrNull(req.body.currency_code);
            const kod = raw ? raw.toUpperCase() : await nextSequenceCode(client, 'PARA_BIRIM');
            const ins = await client.query(
                `INSERT INTO currencies (currency_code, currency_name, symbol, is_active)
                 VALUES ($1,$2,$3,COALESCE($4,TRUE)) RETURNING *`,
                [
                    kod,
                    currency_name,
                    trimOrNull(req.body.symbol) || kod,
                    typeof req.body.is_active === 'boolean' ? req.body.is_active : true,
                ]
            );
            return ins.rows[0];
        });
        res.status(201).json(row);
    } catch (err) {
        if (err.code === '23505') return res.status(409).json({ hata: 'Para birimi kodu zaten var.' });
        sendRouteError(res, err);
    }
});

router.put('/:id', async (req, res) => {
    try {
        const currency_name = trimOrNull(req.body.currency_name);
        if (!currency_name) return res.status(400).json({ hata: 'currency_name zorunludur.' });
        const mevcut = await pool.query('SELECT currency_code FROM currencies WHERE id=$1', [req.params.id]);
        if (!mevcut.rows[0]) return res.status(404).json({ hata: 'Para birimi bulunamadı.' });
        const gelenKod = trimOrNull(req.body.currency_code);
        if (gelenKod && gelenKod !== mevcut.rows[0].currency_code) {
            return res.status(409).json({ hata: 'Para birimi kodu değiştirilemez.', kod: 'TANIM_KOD_SABIT' });
        }
        const upd = await pool.query(
            `UPDATE currencies SET
                currency_name = $2,
                symbol = COALESCE($3, symbol),
                is_active = COALESCE($4, is_active)
             WHERE id = $1 RETURNING *`,
            [
                req.params.id,
                currency_name,
                trimOrNull(req.body.symbol),
                typeof req.body.is_active === 'boolean' ? req.body.is_active : null,
            ]
        );
        if (!upd.rows[0]) return res.status(404).json({ hata: 'Para birimi bulunamadı.' });
        res.json(upd.rows[0]);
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
        const mevcutPb = await pool.query('SELECT currency_code FROM currencies WHERE id=$1', [req.params.id]);
        if (!mevcutPb.rows[0]) return res.status(404).json({ hata: 'Para birimi bulunamadı.' });
        const bagliKur = await pool.query(
            `SELECT 1 FROM exchange_rates WHERE source_currency=$1 OR target_currency=$1 LIMIT 1`,
            [mevcutPb.rows[0].currency_code],
        ).catch(() => ({ rows: [] }));
        if (bagliKur.rows[0]) {
            return res.status(409).json({ hata: 'Para birimi kurlarda kullanılıyor; silinemez.', kod: 'TANIM_KULLANIMDA' });
        }
        const r = await pool.query('DELETE FROM currencies WHERE id=$1 RETURNING id', [req.params.id]);
        if (!r.rows[0]) return res.status(404).json({ hata: 'Para birimi bulunamadı.' });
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
