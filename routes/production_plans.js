const express = require('express');
const router = express.Router();
const pool = require('../db');
const { withTransaction } = require('../src/utils/withTransaction');
const { nextDocumentNo } = require('../src/utils/belgeNo');
const { companyIdFromReq } = require('../src/utils/firmaScope');
const { sendRouteError } = require('../src/middleware/errorHandler');
const { assertPutDurumSabit } = require('../src/utils/putDurum');

async function getPlan(id) {
    const r = await pool.query(
        `
        SELECT up.*,
               (up.status = 'Baslatildi') AS is_started,
               s.item_code, s.item_name, s.uom_code AS stok_birim,
               ue.order_no, iy.plant_code, iy.plant_name,
               f.company_code, f.company_name
        FROM production_plans up
        JOIN items s ON s.id = up.item_id
        LEFT JOIN production_orders ue ON ue.id = up.production_order_id
        LEFT JOIN companies f ON f.id = up.company_id
        LEFT JOIN plants iy ON iy.id = up.plant_id
        WHERE up.id = $1
        `,
        [id]
    );
    return r.rows[0] || null;
}

router.get('/', async (req, res) => {
    try {
        const params = [];
        const where = [];
        const firmaId = companyIdFromReq(req);
        if (firmaId) {
            params.push(firmaId);
            where.push(`up.company_id = $${params.length}`);
        }
        if (req.query.status) {
            params.push(req.query.status);
            where.push(`up.status = $${params.length}`);
        }
        if (req.query.plan_no) {
            params.push(`%${req.query.plan_no}%`);
            where.push(`up.plan_no ILIKE $${params.length}`);
        }
        if (req.query.item_code) {
            params.push(`%${req.query.item_code}%`);
            where.push(`s.item_code ILIKE $${params.length}`);
        }
        if (req.query.plant_id) {
            params.push(Number(req.query.plant_id));
            where.push(`up.plant_id = $${params.length}`);
        }
        const sql = `
            SELECT up.id
            FROM production_plans up
            JOIN items s ON s.id = up.item_id
            ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
            ORDER BY up.id DESC
            ${require('../src/utils/listeSiniri').listeKuyruk(req, 'LIMIT 500')}
        `;
        const liste = await pool.query(sql, params);
        const result = [];
        for (const row of liste.rows) {
            result.push(await getPlan(row.id));
        }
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
        const row = await getPlan(req.params.id);
        if (!row) return res.status(404).json({ hata: 'Üretim planı bulunamadı.' });
        const lines = await pool.query(`SELECT * FROM production_plan_lines WHERE plan_id=$1 ORDER BY id`, [req.params.id]);
        res.json({ ...row, lines: lines.rows });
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
        const {
            plan_no, company_id, item_id, quantity, uom_code,
            planned_start, delivery_date, is_started, is_fixed,
            status, material: malzeme, mrp_result_id, description, plant_id,
        } = req.body || {};
        if (!item_id || quantity == null || Number(quantity) <= 0) {
            return res.status(400).json({ hata: 'item_id ve pozitif miktar zorunlu.' });
        }
        const id = await withTransaction(pool, async (client) => {
            const no = plan_no || (await nextDocumentNo(client, 'URETIM_PLAN'));
            const planCompany = company_id || companyIdFromReq(req) || null;
            let planPlant = plant_id || null;
            if (!planPlant && planCompany) {
                const pl = await client.query(
                    'SELECT id FROM plants WHERE company_id=$1 ORDER BY id LIMIT 1',
                    [planCompany],
                );
                planPlant = pl.rows[0]?.id || null;
            }
            if (!planPlant) throw new Error('Üretim planı için iş yeri zorunlu.');
            const planStatus = status || (is_started ? 'Baslatildi' : 'Acik');
            const r = await client.query(
                `
                INSERT INTO production_plans
                    (plan_no, company_id, plant_id, item_id, quantity, uom_code,
                     planned_start, delivery_date, is_fixed,
                     status, material, mrp_result_id, description)
                VALUES ($1,$2,$3,$4,$5,$6,$7,$8,COALESCE($9,FALSE),
                        COALESCE($10,'Acik'),COALESCE($11,FALSE),$12,$13)
                RETURNING id
                `,
                [
                    no,
                    planCompany,
                    planPlant,
                    item_id,
                    quantity,
                    uom_code || null,
                    planned_start || null,
                    delivery_date || null,
                    typeof is_fixed === 'boolean' ? is_fixed : null,
                    planStatus,
                    typeof malzeme === 'boolean' ? malzeme : null,
                    mrp_result_id || null,
                    description || null,
                ]
            );
            const planId = r.rows[0].id;
            const lineCompany = company_id || companyIdFromReq(req);
            const lines = Array.isArray(req.body.lines) && req.body.lines.length
                ? req.body.lines
                : [{ item_id, quantity, due_date: delivery_date || null, priority: 10 }];
            for (const line of lines) {
                if (!line.item_id || !(Number(line.quantity) > 0) || !lineCompany) continue;
                await client.query(
                    `INSERT INTO production_plan_lines (plan_id, company_id, item_id, due_date, quantity, priority, line_status)
                     VALUES ($1,$2,$3,$4,$5,$6,COALESCE($7,'Acik'))`,
                    [planId, lineCompany, line.item_id, line.due_date || delivery_date || null, line.quantity, line.priority || 10, line.line_status || null],
                );
            }
            return planId;
        });
        const plan = await getPlan(id);
        const lines = await pool.query(`SELECT * FROM production_plan_lines WHERE plan_id=$1 ORDER BY id`, [id]);
        res.status(201).json({ ...plan, lines: lines.rows });
    } catch (err) {
        res.status(400).json({ hata: err.message });
    }
});

router.put('/:id', async (req, res) => {
    try {
        const mevcut = await pool.query('SELECT status FROM production_plans WHERE id=$1', [req.params.id]);
        if (!mevcut.rows[0]) return res.status(404).json({ hata: 'Üretim planı bulunamadı.' });
        assertPutDurumSabit(mevcut.rows[0].status, req.body);
        const fields = [
            'company_id', 'plant_id', 'item_id', 'quantity', 'uom_code',
            'planned_start', 'delivery_date', 'is_fixed',
            'material', 'mrp_result_id', 'description',
        ];
        const sets = [];
        const params = [req.params.id];
        for (const f of fields) {
            if (req.body[f] !== undefined) {
                params.push(req.body[f]);
                sets.push(`${f}=$${params.length}`);
            }
        }
        if (!sets.length) return res.status(400).json({ hata: 'Güncellenecek alan yok.' });
        const r = await pool.query(
            `UPDATE production_plans SET ${sets.join(',')} WHERE id=$1 RETURNING id`,
            params
        );
        if (!r.rows[0]) return res.status(404).json({ hata: 'Üretim planı bulunamadı.' });
        res.json(await getPlan(req.params.id));
    } catch (err) {
        sendRouteError(res, err);
    }
});

router.post('/:id/iptal', async (req, res) => {
    try {
        const r = await pool.query(
            `UPDATE production_plans SET status='Iptal'
             WHERE id=$1 AND COALESCE(status,'Acik') IN ('Acik','Baslatildi')
               AND production_order_id IS NULL
             RETURNING id`,
            [req.params.id],
        );
        if (!r.rows[0]) {
            const cur = await pool.query(
                `SELECT status, production_order_id FROM production_plans WHERE id=$1`,
                [req.params.id],
            );
            if (!cur.rows[0]) return res.status(404).json({ hata: 'Üretim planı bulunamadı.' });
            if (cur.rows[0].production_order_id) {
                return res.status(409).json({ hata: 'İş emrine çevrilmiş plan iptal edilemez.', kod: 'PLAN_EMIR_VAR' });
            }
            return res.status(409).json({ hata: `Plan iptal edilemez (durum: ${cur.rows[0].status}).`, kod: 'PLAN_IPTAL_YOK' });
        }
        res.json(await getPlan(r.rows[0].id));
    } catch (err) {
        sendRouteError(res, err);
    }
});

router.delete('/:id', async (req, res) => {
    try {
        const r = await pool.query(
            `DELETE FROM production_plans WHERE id=$1 RETURNING id`,
            [req.params.id]
        );
        if (!r.rows[0]) return res.status(404).json({ hata: 'Üretim planı bulunamadı.' });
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

/**
 * Plan → üretim emri (minimal: varsayılan BOM/rota/depo).
 * Body opsiyonel: product_bom_id, route_id, component_warehouse_id, fg_warehouse_id, plant_id, order_type_id
 */
router.post('/:id/cevir', async (req, res) => {
    try {
        const planId = Number(req.params.id);
        const body = req.body || {};
        const result = await withTransaction(pool, async (client) => {
            const planRes = await client.query(
                'SELECT * FROM production_plans WHERE id=$1 FOR UPDATE',
                [planId]
            );
            const plan = planRes.rows[0];
            if (!plan) throw new Error('Üretim planı bulunamadı.');
            if (plan.production_order_id) throw new Error('Plan zaten iş emrine çevrilmiş.');
            if (plan.status === 'Iptal' || plan.status === 'Kapali') {
                throw new Error(`Plan durumu çevrilemez: ${plan.status}`);
            }

            let isYeriId = body.plant_id || plan.plant_id || null;
            let hmDepo = body.component_warehouse_id || null;
            let mamDepo = body.fg_warehouse_id || null;
            let agacId = body.product_bom_id || null;
            let rotaId = body.route_id || null;

            if (!agacId) {
                const bom = await client.query(
                    `SELECT id FROM boms
                     WHERE finished_good_item_id=$1 AND is_active IS DISTINCT FROM FALSE
                     ORDER BY id LIMIT 1`,
                    [plan.item_id]
                );
                agacId = bom.rows[0]?.id || null;
            }
            if (!rotaId) {
                const rota = await client.query(
                    `SELECT id FROM routings
                     WHERE item_id=$1 AND is_active IS DISTINCT FROM FALSE
                     ORDER BY id LIMIT 1`,
                    [plan.item_id]
                );
                rotaId = rota.rows[0]?.id || null;
            }
            if (!agacId || !rotaId) {
                throw new Error('Stok için ürün ağacı veya rota bulunamadı.');
            }

            if (!isYeriId) {
                const iy = await client.query('SELECT id FROM plants ORDER BY id LIMIT 1');
                isYeriId = iy.rows[0]?.id || null;
            }
            if (!hmDepo || !mamDepo) {
                const d = await client.query(
                    `SELECT id, warehouse_code FROM warehouses
                     WHERE ($1::int IS NULL OR plant_id = $1)
                     ORDER BY id LIMIT 10`,
                    [isYeriId]
                );
                const rows = d.rows;
                if (!hmDepo) {
                    hmDepo = rows.find((x) => /HMD|HAM/i.test(x.warehouse_code))?.id || rows[0]?.id;
                }
                if (!mamDepo) {
                    mamDepo = rows.find((x) => /MAM/i.test(x.warehouse_code))?.id
                        || rows[rows.length - 1]?.id
                        || rows[0]?.id;
                }
            }
            if (!hmDepo || !mamDepo) {
                throw new Error('Hammadde/mamul depo bulunamadı.');
            }

            const no = await nextDocumentNo(client, 'URETIM_EMRI');
            const emir = await client.query(
                `
                INSERT INTO production_orders
                    (order_no, item_id, product_bom_id, route_id, plant_id,
                     component_warehouse_id, fg_warehouse_id, planned_quantity, status, planned_firm,
                     source_document_type, source_document_id)
                VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'Acik','Planli','UretimPlan',$9)
                RETURNING id, order_no
                `,
                [no, plan.item_id, agacId, rotaId, isYeriId, hmDepo, mamDepo, plan.quantity, planId]
            );

            await client.query(
                `
                UPDATE production_plans SET
                    production_order_id = $2,
                    status = 'Baslatildi'
                WHERE id = $1
                `,
                [planId, emir.rows[0].id]
            );

            return emir.rows[0];
        });
        const plan = await getPlan(planId);
        res.status(201).json({ ...plan, olusan_emir: result });
    } catch (err) {
        res.status(400).json({ hata: err.message });
    }
});

module.exports = router;
