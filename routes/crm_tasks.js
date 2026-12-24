const express = require('express');
const router = express.Router();
const pool = require('../db');
const { withTransaction } = require('../src/utils/withTransaction');
const { nextSequenceCode } = require('../src/utils/kodUretici');
const { companyIdFromReq } = require('../src/utils/firmaScope');
const { sendRouteError } = require('../src/middleware/errorHandler');
const { durumGecis, assertPutDurumSabit } = require('../src/utils/durumGecis');

async function getTask(id) {
    const r = await pool.query(
        `
        SELECT g.*,
               TRIM(CONCAT(COALESCE(k.first_name,''),' ',COALESCE(k.last_name,''))) AS sorumlu_adi,
               c.partner_code, c.partner_name,
               a.lead_code, a.lead_name,
               f.opportunity_code, f.opportunity_name,
               fy.activity_code
        FROM crm_tasks g
        LEFT JOIN users k ON k.id = g.owner_id
        LEFT JOIN partners c ON c.id = g.partner_id
        LEFT JOIN crm_leads a ON a.id = g.lead_id
        LEFT JOIN crm_opportunities f ON f.id = g.opportunity_id
        LEFT JOIN crm_activities fy ON fy.id = g.activity_id
        WHERE g.id = $1
        `,
        [id]
    );
    return r.rows[0] || null;
}

router.get('/', async (req, res) => {
    try {
        const { status, owner_id, opportunity_id, partner_id } = req.query;
        const params = [];
        const where = [];
        if (status) { params.push(status); where.push(`g.status=$${params.length}`); }
        if (owner_id) { params.push(Number(owner_id)); where.push(`g.owner_id=$${params.length}`); }
        if (opportunity_id) { params.push(Number(opportunity_id)); where.push(`g.opportunity_id=$${params.length}`); }
        if (partner_id) { params.push(Number(partner_id)); where.push(`g.partner_id=$${params.length}`); }
        const firmaId = companyIdFromReq(req);
        if (firmaId) {
            params.push(firmaId);
            where.push(`g.company_id = $${params.length}`);
        }
        const liste = await pool.query(
            `
            SELECT g.*,
                   TRIM(CONCAT(COALESCE(k.first_name,''),' ',COALESCE(k.last_name,''))) AS sorumlu_adi,
                   c.partner_name, a.lead_name, f.opportunity_code
            FROM crm_tasks g
            LEFT JOIN users k ON k.id = g.owner_id
            LEFT JOIN partners c ON c.id = g.partner_id
            LEFT JOIN crm_leads a ON a.id = g.lead_id
            LEFT JOIN crm_opportunities f ON f.id = g.opportunity_id
            ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
            ORDER BY
                CASE g.status WHEN 'Acik' THEN 0 WHEN 'Devam' THEN 1 ELSE 2 END,
                g.due_date NULLS LAST, g.id DESC
            `,
            params
        );
        res.json(liste.rows);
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
        const row = await getTask(req.params.id);
        if (!row) return res.status(404).json({ hata: 'Görev bulunamadı.' });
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
        const b = req.body;
        if (!b.title) return res.status(400).json({ hata: 'baslik zorunlu.' });
        const id = await withTransaction(pool, async (client) => {
            const kod = b.task_code || (await nextSequenceCode(client, 'CRM_GOREV'));
            const firmaId = b.company_id || companyIdFromReq(req) || null;
            const r = await client.query(
                `
                INSERT INTO crm_tasks
                    (task_code, title, description, owner_id, partner_id, lead_id, opportunity_id,
                     activity_id, priority, status, due_date, company_id)
                VALUES ($1,$2,$3,$4,$5,$6,$7,$8,COALESCE($9,'Normal'),COALESCE($10,'Acik'),$11,$12)
                RETURNING id
                `,
                [
                    kod, b.title, b.description || null, b.owner_id || null, b.partner_id || null,
                    b.lead_id || null, b.opportunity_id || null, b.activity_id || null,
                    b.priority || null, b.status || null, b.due_date || null, firmaId,
                ]
            );
            return r.rows[0].id;
        });
        res.status(201).json(await getTask(id));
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
        const b = req.body;
        const mevcut = await pool.query('SELECT status FROM crm_tasks WHERE id=$1', [req.params.id]);
        if (!mevcut.rows[0]) return res.status(404).json({ hata: 'Görev bulunamadı.' });
        assertPutDurumSabit(mevcut.rows[0].status, b);
        const r = await pool.query(
            `
            UPDATE crm_tasks SET
                title = COALESCE($2, title),
                description = COALESCE($3, description),
                owner_id = COALESCE($4, owner_id),
                partner_id = COALESCE($5, partner_id),
                lead_id = COALESCE($6, lead_id),
                opportunity_id = COALESCE($7, opportunity_id),
                activity_id = COALESCE($8, activity_id),
                priority = COALESCE($9, priority),
                due_date = COALESCE($10::date, due_date)
            WHERE id=$1 RETURNING id
            `,
            [
                req.params.id, b.title || null, b.description ?? null, b.owner_id || null,
                b.partner_id || null, b.lead_id || null, b.opportunity_id || null, b.activity_id || null,
                b.priority || null, b.due_date || null,
            ]
        );
        if (!r.rows[0]) return res.status(404).json({ hata: 'Görev bulunamadı.' });
        res.json(await getTask(r.rows[0].id));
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

router.post('/:id/tamamla', async (req, res) => {
    try {
        const r = await pool.query(
            `
            UPDATE crm_tasks SET
                status='Tamamlandi', completed_date=CURRENT_TIMESTAMP
            WHERE id=$1 AND status IN ('Acik','Devam')
            RETURNING id
            `,
            [req.params.id]
        );
        if (!r.rows[0]) {
            return res.status(400).json({ hata: 'Görev tamamlanamadı (bulunamadı veya uygun değil).' });
        }
        res.json(await getTask(r.rows[0].id));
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

router.post('/:id/iptal', async (req, res) => {
    try {
        await durumGecis(pool, {
            table: 'crm_tasks',
            id: req.params.id,
            hedef: 'Iptal',
            izin: { Iptal: ['Acik', 'Devam'] },
            notFound: 'Görev bulunamadı.',
        });
        res.json(await getTask(req.params.id));
    } catch (err) {
        sendRouteError(res, err);
    }
});

router.delete('/:id', async (req, res) => {
    try {
        const r = await pool.query('DELETE FROM crm_tasks WHERE id=$1 RETURNING id', [req.params.id]);
        if (!r.rows[0]) return res.status(404).json({ hata: 'Görev bulunamadı.' });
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
