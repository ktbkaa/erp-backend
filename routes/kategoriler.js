const express = require('express');
const router = express.Router();
const pool = require('../db');
const { withTransaction } = require('../src/utils/withTransaction');
const { nextSequenceCode } = require('../src/utils/kodUretici');
const { sendRouteError } = require('../src/middleware/errorHandler');
const { assertTanimKodSabit, assertTanimKayitKullanilmiyor } = require('../src/utils/tanimKod');

const TIPLER = ['ABC', 'Marka', 'TeminSekli', 'Sektor', 'Bolge', 'Cari'];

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
        const { type, is_active } = req.query;
        const where = [];
        const params = [];
        if (type) {
            params.push(type);
            where.push(`category_type = $${params.length}`);
        }
        if (is_active === 'true') where.push('is_active = TRUE');
        if (is_active === 'false') where.push('is_active = FALSE');
        const sql = `
            SELECT * FROM categories
            ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
            ORDER BY category_type, category_code
        `;
        const result = await pool.query(sql, params);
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
        const result = await pool.query('SELECT * FROM categories WHERE id = $1', [req.params.id]);
        if (!result.rows[0]) return res.status(404).json({ hata: 'Kategori bulunamadı.' });
        res.json(result.rows[0]);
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
        const category_name = trimOrNull(req.body.category_name);
        const category_type = trimOrNull(req.body.category_type);
        if (!category_name) {
            return res.status(400).json({
                hata: 'Kategori adı zorunludur.',
                hatalar: [{ alan: 'category_name', hata: 'Kategori adı zorunludur.' }],
            });
        }
        if (!TIPLER.includes(category_type)) {
            // Dinamik tip: category_types tablosunda varsa kabul
            const tipOk = await pool.query(
                `SELECT 1 FROM category_types WHERE type_code = $1 AND is_active IS DISTINCT FROM FALSE`,
                [category_type]
            ).catch(() => ({ rows: [] }));
            if (!tipOk.rows[0]) {
                return res.status(400).json({
                    hata: `category_type geçersiz. İzinli: ${TIPLER.join(', ')} veya kategori tip tanımı.`,
                    hatalar: [{ alan: 'category_type', hata: 'Geçersiz kategori tipi.' }],
                });
            }
        }

        const row = await withTransaction(pool, async (client) => {
            const kod = trimOrNull(req.body.category_code)
                || (await nextSequenceCode(client, 'KATEGORI'));
            const ins = await client.query(
                `
                INSERT INTO categories
                    (category_code, category_name, category_type, is_active, description)
                VALUES ($1, $2, $3, COALESCE($4, TRUE), $5)
                RETURNING *
                `,
                [
                    kod,
                    category_name,
                    category_type,
                    typeof req.body.is_active === 'boolean' ? req.body.is_active : true,
                    trimOrNull(req.body.description),
                ]
            );
            return ins.rows[0];
        });
        res.status(201).json(row);
    } catch (err) {
        if (err.code === '23505') {
            return res.status(409).json({ hata: 'Bu kategori kodu zaten var.', alan: 'category_code' });
        }
        sendRouteError(res, err);
    }
});

router.put('/:id', async (req, res) => {
    try {
        const category_name = trimOrNull(req.body.category_name);
        if (!category_name) {
            return res.status(400).json({
                hata: 'Kategori adı zorunludur.',
                hatalar: [{ alan: 'category_name', hata: 'Kategori adı zorunludur.' }],
            });
        }
        const mevcutKat = await pool.query('SELECT category_code FROM categories WHERE id=$1', [req.params.id]);
        if (!mevcutKat.rows[0]) return res.status(404).json({ hata: 'Kategori bulunamadı.' });
        assertTanimKodSabit(mevcutKat.rows[0].category_code, trimOrNull(req.body.category_code), 'Kategori kodu');
        const category_type = trimOrNull(req.body.category_type);
        if (category_type && !TIPLER.includes(category_type)) {
            const tipOk = await pool.query(
                `SELECT 1 FROM category_types WHERE type_code = $1 AND is_active IS DISTINCT FROM FALSE`,
                [category_type]
            ).catch(() => ({ rows: [] }));
            if (!tipOk.rows[0]) {
                return res.status(400).json({ hata: 'Geçersiz kategori tipi.', alan: 'category_type' });
            }
        }
        const upd = await pool.query(
            `
            UPDATE categories SET
                category_name = $2,
                category_type = COALESCE($3, category_type),
                is_active = COALESCE($4, is_active),
                description = $5
            WHERE id = $1
            RETURNING *
            `,
            [
                req.params.id,
                category_name,
                category_type,
                typeof req.body.is_active === 'boolean' ? req.body.is_active : null,
                trimOrNull(req.body.description),
            ]
        );
        if (!upd.rows[0]) return res.status(404).json({ hata: 'Kategori bulunamadı.' });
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
        const mevcut = await pool.query('SELECT id, category_code FROM categories WHERE id=$1', [req.params.id]);
        if (!mevcut.rows[0]) return res.status(404).json({ hata: 'Kategori bulunamadı.' });
        await assertTanimKayitKullanilmiyor(pool, {
            table: 'categories',
            id: mevcut.rows[0].id,
            code: mevcut.rows[0].category_code,
            mesaj: 'Kategori kullanımda; silinemez. Pasife alın.',
        });
        const result = await pool.query(
            'DELETE FROM categories WHERE id = $1 RETURNING id',
            [req.params.id]
        );
        if (!result.rows[0]) return res.status(404).json({ hata: 'Kategori bulunamadı.' });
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
