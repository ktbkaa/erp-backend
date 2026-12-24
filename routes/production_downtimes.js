const express = require('express');
const router = express.Router();
const pool = require('../db');
const { companyIdFromReq } = require('../src/utils/firmaScope');
const { sendRouteError } = require('../src/middleware/errorHandler');

router.get('/', async (req, res) => {
    try {
        const params = [];
        const where = ['1=1'];
        const firmaId = companyIdFromReq(req);
        if (firmaId) {
            params.push(firmaId);
            where.push(`d.company_id = $${params.length}`);
        }
        const r = await pool.query(
            `SELECT d.* FROM production_downtimes d WHERE ${where.join(' AND ')} ORDER BY d.id DESC ${require('../src/utils/listeSiniri').listeKuyruk(req, 'LIMIT 500')}`,
            params,
        );
        res.json(r.rows);
    } catch (err) {
        sendRouteError(res, err);
    }
});

router.post('/', async (req, res) => {
    try {
        const b = req.body || {};
        const companyId = b.company_id || companyIdFromReq(req);
        if (!companyId) return res.status(400).json({ hata: 'company_id zorunlu.' });
        let duration = b.duration_minutes != null ? Number(b.duration_minutes) : null;
        if (duration == null && b.start_time && b.end_time) {
            duration = (new Date(b.end_time) - new Date(b.start_time)) / 60000;
        }
        if (duration != null && duration < 0) return res.status(400).json({ hata: 'Duruş süresi negatif olamaz.' });
        const r = await pool.query(
            `INSERT INTO production_downtimes
                (company_id, plant_id, production_order_id, work_center_id, shift_id, operator_id,
                 downtime_reason_code, start_time, end_time, duration_minutes, notes)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
             RETURNING *`,
            [
                companyId, b.plant_id || null, b.production_order_id || null, b.work_center_id || null,
                b.shift_id || null, b.operator_id || null, b.downtime_reason_code || null,
                b.start_time || null, b.end_time || null, duration, b.notes || null,
            ],
        );
        res.status(201).json(r.rows[0]);
    } catch (err) {
        sendRouteError(res, err);
    }
});

module.exports = router;
