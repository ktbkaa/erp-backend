/**
 * Basit master-detail belge CRUD fabrikası (PUR teklif/anlaşma vb.)
 */
const express = require('express');
const pool = require('../db');
const { withTransaction } = require('../src/utils/withTransaction');
const { nextDocumentNo } = require('../src/utils/belgeNo');
const { companyIdFromReq } = require('../src/utils/firmaScope');
const { directSql, kayitKapsamParam } = require('../src/middleware/firmaKayitKapsami');
const { KURALLAR, belgeGuncellemeKontrol, belgeDurumGecisi, belgeSil, belgeIptal, kilitHatasiYanit } = require('../src/services/belgeKilitService');
const { assertPutDurumSabit } = require('../src/utils/putDurum');
const { sendRouteError } = require('../src/middleware/errorHandler');

function createDocumentRouter(cfg) {
    const router = express.Router();
    const {
        table,
        lineTable,
        fk,
        noField,
        seri,
        notFound,
        defaults = {},
        allowedDurum,
        requireCari = false,
        linePrice = false,
        extraFields = [],
    } = cfg;
    const kilitli = Boolean(KURALLAR[table]);

    // GET/PUT/DELETE /:id ve bu router’a eklenen /:id/* alt aksiyonları
    router.param('id', kayitKapsamParam(cfg.firmaKapsam || {
        sql: directSql({
            table,
            company: 'company_id',
            plant: extraFields.includes('plant_id') ? 'plant_id' : null,
        }),
    }));

    async function fetchById(id) {
        const baslikSql = requireCari
            ? `SELECT t.*, c.partner_code, c.partner_name FROM ${table} t JOIN partners c ON c.id = t.partner_id WHERE t.id = $1`
            : `SELECT * FROM ${table} WHERE id = $1`;
        const t = await pool.query(baslikSql, [id]);
        if (!t.rows[0]) return null;
        const satirlar = await pool.query(
            `
            SELECT ls.*, s.item_code, s.item_name
            FROM ${lineTable} ls
            JOIN items s ON s.id = ls.item_id
            WHERE ls.${fk} = $1
            ORDER BY ls.id
            `,
            [id]
        );
        const row = { ...t.rows[0], satirlar: satirlar.rows };
        if (table === 'purchase_agreements') {
            row.total_amount = satirlar.rows.reduce(
                (sum, line) => sum + Number(line.quantity || 0) * Number(line.unit_price || 0),
                0,
            );
        }
        return row;
    }

    router.get('/', async (req, res) => {
        try {
            const params = [];
            let sql = `SELECT id FROM ${table}`;
            const firmaId = companyIdFromReq(req);
            if (firmaId) {
                params.push(firmaId);
                sql += ` WHERE company_id = $${params.length}`;
            }
            sql += ' ORDER BY id DESC';
            const liste = await pool.query(sql, params);
            const result = [];
            for (const r of liste.rows) result.push(await fetchById(r.id));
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

    router.get('/:id', async (req, res) => {
        try {
            const row = await fetchById(req.params.id);
            if (!row) return res.status(404).json({ hata: notFound });
            res.json(row);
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
            const { partner_id, description, satirlar } = req.body;
            if (requireCari && !partner_id) {
                return res.status(400).json({ hata: 'partner_id zorunludur.' });
            }
            if (!Array.isArray(satirlar) || satirlar.length === 0) {
                return res.status(400).json({ hata: 'satirlar zorunlu.' });
            }

            const id = await withTransaction(pool, async (client) => {
                const no = await nextDocumentNo(client, seri);
                const cols = [noField];
                const vals = [no];
                if (requireCari) {
                    cols.push('partner_id');
                    vals.push(partner_id);
                }
                cols.push('description');
                vals.push(description || null);
                for (const f of extraFields) {
                    if (req.body[f] !== undefined) {
                        cols.push(f);
                        vals.push(req.body[f]);
                    } else if (defaults[f] !== undefined) {
                        cols.push(f);
                        vals.push(defaults[f]);
                    } else if (f === 'company_id' && companyIdFromReq(req)) {
                        cols.push(f);
                        vals.push(companyIdFromReq(req));
                    }
                }
                const ph = cols.map((_, i) => `$${i + 1}`).join(',');
                const baslik = await client.query(
                    `INSERT INTO ${table} (${cols.join(',')}) VALUES (${ph}) RETURNING id`,
                    vals
                );
                const docId = baslik.rows[0].id;
                for (const s of satirlar) {
                    if (!s.item_id || s.quantity == null) throw new Error('Her satırda item_id ve miktar zorunlu.');
                    const stok = await client.query('SELECT id, uom_code FROM items WHERE id=$1', [s.item_id]);
                    if (!stok.rows[0]) throw new Error(`Stok bulunamadı: ${s.item_id}`);
                    if (linePrice) {
                        await client.query(
                            `INSERT INTO ${lineTable} (${fk}, item_id, quantity, unit_price, uom_code)
                             VALUES ($1,$2,$3,$4,$5)`,
                            [docId, s.item_id, s.quantity, s.unit_price ?? 0, s.uom_code || stok.rows[0].uom_code]
                        );
                    } else {
                        await client.query(
                            `INSERT INTO ${lineTable} (${fk}, item_id, quantity, uom_code)
                             VALUES ($1,$2,$3,$4)`,
                            [docId, s.item_id, s.quantity, s.uom_code || stok.rows[0].uom_code]
                        );
                    }
                }
                return docId;
            });
            res.status(201).json(await fetchById(id));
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
            const { description, status, partner_id, satirlar } = req.body;
            if (status && allowedDurum && !allowedDurum.includes(status)) {
                return res.status(400).json({ hata: `Geçersiz durum: ${status}` });
            }
            const id = await withTransaction(pool, async (client) => {
                const mevcut = await client.query(
                    `SELECT id, status FROM ${table} WHERE id=$1 FOR UPDATE`,
                    [req.params.id]
                );
                if (!mevcut.rows[0]) {
                    const e = new Error(notFound);
                    e.status = 404;
                    throw e;
                }
                assertPutDurumSabit(mevcut.rows[0].status, req.body);
                if (kilitli) {
                    const kilit = await belgeGuncellemeKontrol(client, table, Number(req.params.id), req.body, { req });
                    if (kilit.uygulandi) return Number(req.params.id);
                }
                const sets = [];
                const params = [req.params.id];
                const add = (col, val) => {
                    params.push(val);
                    sets.push(`${col}=$${params.length}`);
                };
                if (description !== undefined) add('description', description);
                if (requireCari && partner_id) add('partner_id', partner_id);
                const handled = new Set(['description', 'status', 'partner_id']);
                for (const f of extraFields) {
                    if (handled.has(f)) continue;
                    if (req.body[f] !== undefined) add(f, req.body[f]);
                }
                if (sets.length) {
                    await client.query(`UPDATE ${table} SET ${sets.join(', ')} WHERE id=$1`, params);
                }
                if (Array.isArray(satirlar)) {
                    await client.query(`DELETE FROM ${lineTable} WHERE ${fk}=$1`, [req.params.id]);
                    for (const s of satirlar) {
                        if (!s.item_id || s.quantity == null) continue;
                        const stok = await client.query('SELECT id, uom_code FROM items WHERE id=$1', [s.item_id]);
                        if (!stok.rows[0]) throw new Error(`Stok bulunamadı: ${s.item_id}`);
                        if (linePrice) {
                            await client.query(
                                `INSERT INTO ${lineTable} (${fk}, item_id, quantity, unit_price, uom_code)
                                 VALUES ($1,$2,$3,$4,$5)`,
                                [req.params.id, s.item_id, s.quantity, s.unit_price ?? 0, s.uom_code || stok.rows[0].uom_code]
                            );
                        } else {
                            await client.query(
                                `INSERT INTO ${lineTable} (${fk}, item_id, quantity, uom_code)
                                 VALUES ($1,$2,$3,$4)`,
                                [req.params.id, s.item_id, s.quantity, s.uom_code || stok.rows[0].uom_code]
                            );
                        }
                    }
                }
                return Number(req.params.id);
            });
            res.json(await fetchById(id));
        } catch (err) {
            if (kilitHatasiYanit(res, err, req)) return;
            if (err.code === '23503') {
                        return res.status(409).json({
                            hata: 'Kayıt bağlı veriler nedeniyle silinemedi veya güncellenemedi. Önce ilişkili kayıtları kaldırın.',
                            kod: 'ERR-FK-23503',
                        });
                    }
            sendRouteError(res, err);
        }
    });

    if (cfg.onayKaynak && cfg.onayHedef) {
        router.post('/:id/onayla', async (req, res) => {
            try {
                const id = Number(req.params.id);
                const sonuc = await withTransaction(pool, async (client) => {
                    const mevcut = await client.query(`SELECT * FROM ${table} WHERE id=$1 FOR UPDATE`, [id]);
                    if (!mevcut.rows[0]) return { yok: true };
                    if (!cfg.onayKaynak.includes(String(mevcut.rows[0].status || ''))) {
                        const err = new Error(`${notFound.replace(' bulunamadı.', '')} onaylanamaz (durum: ${mevcut.rows[0].status}).`);
                        err.status = 409;
                        throw err;
                    }
                    if (kilitli) {
                        await belgeDurumGecisi(client, table, id, cfg.onayHedef, { req });
                        return { id };
                    }
                    await client.query(`UPDATE ${table} SET status=$2 WHERE id=$1`, [id, cfg.onayHedef]);
                    return { id };
                });
                if (sonuc.yok) return res.status(404).json({ hata: notFound });
                res.json(await fetchById(sonuc.id));
            } catch (err) {
                if (kilitHatasiYanit(res, err, req)) return;
                sendRouteError(res, err);
            }
        });
    }

    if (kilitli) {
        router.post('/:id/taslak', async (req, res) => {
            try {
                const id = Number(req.params.id);
                const taslakHedef = (cfg.allowedDurum || []).includes('Taslak') ? 'Taslak' : 'Acik';
                const sonuc = await withTransaction(pool, (client) => belgeDurumGecisi(client, table, id, taslakHedef, { req }));
                if (!sonuc) return res.status(404).json({ hata: notFound });
                res.json(await fetchById(id));
            } catch (err) {
                if (kilitHatasiYanit(res, err, req)) return;
                sendRouteError(res, err);
            }
        });
    }

    router.post('/:id/iptal', async (req, res) => {
        try {
            const id = Number(req.params.id);
            if (kilitli) {
                const iptal = await withTransaction(pool, (client) => belgeIptal(client, table, id, { req }));
                if (!iptal) return res.status(404).json({ hata: notFound });
                return res.json(await fetchById(id));
            }
            const mevcut = await pool.query(`SELECT id, status FROM ${table} WHERE id=$1`, [id]);
            if (!mevcut.rows[0]) return res.status(404).json({ hata: notFound });
            if (String(mevcut.rows[0].status) === 'Iptal') {
                return res.status(409).json({ hata: 'Belge zaten iptal.', kod: 'BELGE_IPTAL' });
            }
            if (allowedDurum && !allowedDurum.includes('Iptal')) {
                return res.status(409).json({ hata: 'Bu belge tipi iptal edilemez.' });
            }
            await pool.query(`UPDATE ${table} SET status='Iptal' WHERE id=$1`, [id]);
            res.json(await fetchById(id));
        } catch (err) {
            if (kilitHatasiYanit(res, err, req)) return;
            sendRouteError(res, err);
        }
    });

    router.delete('/:id', async (req, res) => {
        try {
            const silinen = kilitli
                ? await withTransaction(pool, (client) => belgeSil(client, table, Number(req.params.id), { req }))
                : (await pool.query(`DELETE FROM ${table} WHERE id=$1 RETURNING id`, [req.params.id])).rows[0];
            if (!silinen) return res.status(404).json({ hata: notFound });
            res.json({ is_deleted: true, id: Number(req.params.id) });
        } catch (err) {
            if (kilitHatasiYanit(res, err, req)) return;
            if (err.code === '23503') {
                        return res.status(409).json({
                            hata: 'Kayıt bağlı veriler nedeniyle silinemedi veya güncellenemedi. Önce ilişkili kayıtları kaldırın.',
                            kod: 'ERR-FK-23503',
                        });
                    }
            sendRouteError(res, err);
        }
    });

    return router;
}

module.exports = { createDocumentRouter };
