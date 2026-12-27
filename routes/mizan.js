const express = require('express');
const router = express.Router();
const pool = require('../db');
const { sendRouteError } = require('../src/middleware/errorHandler');
const { companyIdFromReq } = require('../src/utils/firmaScope');

/** FINT62 — onaylı belgelerden mizan: açılış, dönem, kapanış */
router.get('/', async (req, res) => {
    try {
        const { baslangic, bitis } = req.query;
        const firmaId = companyIdFromReq(req);
        const params = [];
        const add = (v) => { params.push(v); return `$${params.length}`; };
        const basP = baslangic ? add(baslangic) : null;
        const bitP = bitis ? add(bitis) : null;
        const firmaP = firmaId ? add(firmaId) : null;
        const firmaSql = firmaP ? ` AND (b.company_id = ${firmaP} OR b.company_id IS NULL)` : '';
        const donemKosul = [
            basP ? `b.document_date >= ${basP}::date` : 'TRUE',
            bitP ? `b.document_date <= ${bitP}::date` : 'TRUE',
        ].join(' AND ');
        const acilisKosul = basP ? `b.document_date < ${basP}::date` : 'FALSE';
        const result = await pool.query(
            `
            SELECT h.id AS account_id, h.account_code, h.account_name, h.account_type,
                   COALESCE(SUM(k.debit) FILTER (WHERE b.id IS NOT NULL AND ${acilisKosul}),0) AS acilis_borc,
                   COALESCE(SUM(k.credit) FILTER (WHERE b.id IS NOT NULL AND ${acilisKosul}),0) AS acilis_alacak,
                   COALESCE(SUM(k.debit) FILTER (WHERE b.id IS NOT NULL AND ${donemKosul}),0) AS debit,
                   COALESCE(SUM(k.credit) FILTER (WHERE b.id IS NOT NULL AND ${donemKosul}),0) AS credit
            FROM gl_accounts h
            LEFT JOIN journal_entry_lines k ON k.account_id = h.id
            LEFT JOIN journal_entries b ON b.id = k.document_id AND b.status = 'Onayli' ${firmaSql}
            WHERE h.is_active = TRUE AND h.account_type = 'Dogrudan'
            GROUP BY h.id, h.account_code, h.account_name, h.account_type
            ORDER BY h.account_code
            `,
            params
        );
        const rows = result.rows.map((r) => {
            const acilis = Number(r.acilis_borc) - Number(r.acilis_alacak);
            const debit = Number(r.debit);
            const credit = Number(r.credit);
            const bakiye = acilis + debit - credit;
            return {
                ...r,
                acilis,
                debit,
                credit,
                bakiye,
                kapanis: bakiye,
                mizan_kodu: r.account_code,
                description: r.account_name,
            };
        });
        res.json(rows);
    } catch (err) {
        sendRouteError(res, err);
    }
});

module.exports = router;
