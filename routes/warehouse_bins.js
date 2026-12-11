const express = require('express');
const router = express.Router();
const pool = require('../db');
const { companyIdFromReq } = require('../src/utils/firmaScope');
const { sendRouteError } = require('../src/middleware/errorHandler');

router.get('/', async (req, res) => {
    try {
        const params = [];
        const where = ['b.is_active IS DISTINCT FROM FALSE'];
        const firmaId = companyIdFromReq(req);
        if (firmaId) {
            params.push(firmaId);
            where.push(`b.company_id = $${params.length}`);
        }
        if (req.query.warehouse_id) {
            params.push(Number(req.query.warehouse_id));
            where.push(`b.warehouse_id = $${params.length}`);
        }
        const r = await pool.query(
            `SELECT b.*, d.warehouse_code
             FROM warehouse_bins b
             JOIN warehouses d ON d.id = b.warehouse_id
             WHERE ${where.join(' AND ')}
             ORDER BY d.warehouse_code, b.bin_code`,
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
        if (!companyId || !b.warehouse_id || !b.bin_code) {
            return res.status(400).json({ hata: 'warehouse_id ve bin_code zorunlu.' });
        }
        const r = await pool.query(
            `INSERT INTO warehouse_bins (company_id, warehouse_id, bin_code, description, zone_type, is_active)
             VALUES ($1,$2,$3,$4,COALESCE($5,'Genel'),COALESCE($6,TRUE))
             RETURNING *`,
            [companyId, b.warehouse_id, String(b.bin_code).trim(), b.description || null, b.zone_type || null, b.is_active],
        );
        res.status(201).json(r.rows[0]);
    } catch (err) {
        sendRouteError(res, err);
    }
});

module.exports = router;
