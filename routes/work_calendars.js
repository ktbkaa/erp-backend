const express = require('express');
const router = express.Router();
const pool = require('../db');
const { companyIdFromReq } = require('../src/utils/firmaScope');
const { withTransaction } = require('../src/utils/withTransaction');
const { sendRouteError } = require('../src/middleware/errorHandler');

router.get('/', async (req, res) => {
    try {
        const params = [];
        const where = ['1=1'];
        const firmaId = companyIdFromReq(req);
        if (firmaId) {
            params.push(firmaId);
            where.push(`c.company_id = $${params.length}`);
        }
        const r = await pool.query(
            `SELECT c.* FROM work_calendars c WHERE ${where.join(' AND ')} ORDER BY c.calendar_code`,
            params,
        );
        res.json(r.rows);
    } catch (err) {
        sendRouteError(res, err);
    }
});

router.get('/:id', async (req, res) => {
    try {
        const c = await pool.query('SELECT * FROM work_calendars WHERE id=$1', [req.params.id]);
        if (!c.rows[0]) return res.status(404).json({ hata: 'Takvim bulunamadı.' });
        const shifts = await pool.query('SELECT * FROM work_shifts WHERE calendar_id=$1 ORDER BY weekday, start_time', [req.params.id]);
        const holidays = await pool.query('SELECT * FROM work_calendar_holidays WHERE calendar_id=$1 ORDER BY holiday_date', [req.params.id]);
        res.json({ ...c.rows[0], shifts: shifts.rows, holidays: holidays.rows });
    } catch (err) {
        sendRouteError(res, err);
    }
});

router.post('/', async (req, res) => {
    try {
        const b = req.body || {};
        const companyId = b.company_id || companyIdFromReq(req);
        if (!companyId || !b.calendar_code || !b.calendar_name) {
            return res.status(400).json({ hata: 'calendar_code, calendar_name ve firma zorunlu.' });
        }
        const id = await withTransaction(pool, async (client) => {
            const ins = await client.query(
                `INSERT INTO work_calendars (company_id, plant_id, calendar_code, calendar_name, is_active)
                 VALUES ($1,$2,$3,$4,COALESCE($5, TRUE)) RETURNING id`,
                [companyId, b.plant_id || null, String(b.calendar_code).trim(), String(b.calendar_name).trim(), b.is_active],
            );
            const calendarId = ins.rows[0].id;
            for (const s of Array.isArray(b.shifts) ? b.shifts : []) {
                await client.query(
                    `INSERT INTO work_shifts (calendar_id, company_id, shift_code, weekday, start_time, end_time, capacity_minutes)
                     VALUES ($1,$2,$3,$4,$5,$6,COALESCE($7, 480))`,
                    [calendarId, companyId, s.shift_code, s.weekday, s.start_time, s.end_time, s.capacity_minutes],
                );
            }
            for (const h of Array.isArray(b.holidays) ? b.holidays : []) {
                await client.query(
                    `INSERT INTO work_calendar_holidays (calendar_id, holiday_date, name) VALUES ($1,$2,$3)`,
                    [calendarId, h.holiday_date, h.name || null],
                );
            }
            return calendarId;
        });
        const saved = await pool.query('SELECT * FROM work_calendars WHERE id=$1', [id]);
        res.status(201).json(saved.rows[0]);
    } catch (err) {
        sendRouteError(res, err);
    }
});

module.exports = router;
