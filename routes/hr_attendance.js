const express = require('express');
const router = express.Router();
const pool = require('../db');
const { companyIdFromReq, kayitFirmaEslesir } = require('../src/utils/firmaScope');
const { withTransaction } = require('../src/utils/withTransaction');
const { getUser, reqUserCode } = require('../src/utils/yetki');
const { sendRouteError } = require('../src/middleware/errorHandler');
const { gunlukGeceDakikasi } = require('../src/services/bordro/geceCalisma');

function dakikaFarki(start, end) {
  return Math.round((new Date(end) - new Date(start)) / 60000);
}

router.get('/ham', async (req, res) => {
  try {
    const firmaId = companyIdFromReq(req);
    const params = [];
    const where = [];
    if (firmaId) {
      params.push(firmaId);
      where.push(`r.company_id=$${params.length}`);
    }
    if (req.query.employee_id) {
      params.push(req.query.employee_id);
      where.push(`r.employee_id=$${params.length}`);
    }
    const r = await pool.query(
      `SELECT r.*, e.employee_no, e.first_name, e.last_name
       FROM hr_attendance_raw r
       LEFT JOIN hr_employees e ON e.id = r.employee_id
       ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
       ORDER BY r.event_time DESC ${require('../src/utils/listeSiniri').listeKuyruk(req, 'LIMIT 1000')}`,
      params,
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

router.post('/ham', async (req, res) => {
  try {
    const b = req.body || {};
    const firmaId = companyIdFromReq(req) || b.company_id;
    if (!firmaId || !b.event_time || !b.event_type) {
      return res.status(400).json({ hata: 'company_id, event_time, event_type zorunlu.' });
    }
    if (b.source_record_id) {
      const dup = await pool.query(
        `SELECT id FROM hr_attendance_raw WHERE company_id=$1 AND source_system=$2 AND source_record_id=$3`,
        [firmaId, b.source_system || 'MANUAL', b.source_record_id],
      );
      if (dup.rows[0]) {
        return res.status(409).json({ hata: 'Mükerrer PDKS kaydı.', id: dup.rows[0].id });
      }
    }
    const r = await pool.query(
      `INSERT INTO hr_attendance_raw (
         company_id, employee_id, device_code, source_system, source_record_id,
         event_time, event_type, raw_payload, is_duplicate
       ) VALUES ($1,$2,$3,COALESCE($4,'MANUAL'),$5,$6,$7,$8,FALSE)
       RETURNING *`,
      [
        firmaId, b.employee_id || null, b.device_code || null, b.source_system,
        b.source_record_id || null, b.event_time, b.event_type,
        b.raw_payload ? JSON.stringify(b.raw_payload) : null,
      ],
    );
    res.status(201).json(r.rows[0]);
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

router.get('/gunluk/:id', async (req, res) => {
  try {
    const firmaId = companyIdFromReq(req);
    const r = await pool.query(
      `SELECT d.*, e.employee_no, e.first_name, e.last_name
       FROM hr_attendance_days d
       JOIN hr_employees e ON e.id = d.employee_id
       WHERE d.id=$1`,
      [req.params.id],
    );
    if (!r.rows[0]) return res.status(404).json({ hata: 'Puantaj günü bulunamadı.' });
    if (firmaId && Number(r.rows[0].company_id) !== Number(firmaId)) {
      return res.status(404).json({ hata: 'Kayıt bulunamadı (firma kapsamı).', kod: 'FIRMA_KAPSAM' });
    }
    res.json(r.rows[0]);
  } catch (err) {
    sendRouteError(res, err);
  }
});

router.get('/gunluk', async (req, res) => {
  try {
    const firmaId = companyIdFromReq(req);
    const params = [];
    const where = [];
    if (firmaId) {
      params.push(firmaId);
      where.push(`d.company_id=$${params.length}`);
    }
    if (req.query.employee_id) {
      params.push(req.query.employee_id);
      where.push(`d.employee_id=$${params.length}`);
    }
    if (req.query.from) {
      params.push(req.query.from);
      where.push(`d.work_date>=$${params.length}`);
    }
    if (req.query.to) {
      params.push(req.query.to);
      where.push(`d.work_date<=$${params.length}`);
    }
    const r = await pool.query(
      `SELECT d.*, e.employee_no, e.first_name, e.last_name
       FROM hr_attendance_days d
       JOIN hr_employees e ON e.id = d.employee_id
       ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
       ORDER BY d.work_date DESC, e.employee_no
       ${require('../src/utils/listeSiniri').listeKuyruk(req, 'LIMIT 1000')}`,
      params,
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

/**
 * Ham giriş/çıkışlardan günlük puantaj üret.
 * Planlanan süre personel takviminden; gerçekleşen giriş-çıkış farkından (ara dinlenme düşülerek).
 */
router.post('/isle', async (req, res) => {
  try {
    const b = req.body || {};
    const firmaId = companyIdFromReq(req) || b.company_id;
    const employeeId = b.employee_id;
    const workDate = b.work_date;
    if (!firmaId || !employeeId || !workDate) {
      return res.status(400).json({ hata: 'company_id, employee_id, work_date zorunlu.' });
    }
    const out = await withTransaction(pool, async (client) => {
      const emp = await client.query(`SELECT * FROM hr_employees WHERE id=$1`, [employeeId]);
      if (!emp.rows[0]) {
        const err = new Error('Personel bulunamadı.');
        err.status = 404;
        throw err;
      }
      const vardiya = emp.rows[0].shift_id
        ? (await client.query(`SELECT start_time, end_time, crosses_midnight FROM hr_shifts WHERE id=$1`, [emp.rows[0].shift_id])).rows[0]
        : null;
      const sonrakiGun = new Date(Date.parse(`${workDate}T00:00:00Z`) + 86400000).toISOString().slice(0, 10);
      const dayStart = vardiya?.crosses_midnight ? `${workDate} 12:00:00` : `${workDate} 00:00:00`;
      const dayEnd = vardiya?.crosses_midnight ? `${sonrakiGun} 11:59:59` : `${workDate} 23:59:59`;
      const raw = await client.query(
        `SELECT * FROM hr_attendance_raw
         WHERE company_id=$1 AND employee_id=$2
           AND event_time >= $3::timestamp AND event_time <= $4::timestamp
           AND COALESCE(is_duplicate,FALSE)=FALSE
         ORDER BY event_time`,
        [firmaId, employeeId, dayStart, dayEnd],
      );
      const giris = raw.rows.find((x) => x.event_type === 'Giris');
      const cikis = [...raw.rows].reverse().find((x) => x.event_type === 'Cikis');

      let planned = 480;
      let breakMin = 60;
      if (emp.rows[0].work_calendar_id) {
        const cal = await client.query(`SELECT * FROM hr_work_calendars WHERE id=$1`, [emp.rows[0].work_calendar_id]);
        if (cal.rows[0]) {
          breakMin = Number(cal.rows[0].break_minutes || 60);
          planned = Math.round(Number(cal.rows[0].daily_net_hours || 8) * 60);
        }
      }
      // Hafta tatili / resmi tatil
      const wd = new Date(workDate + 'T12:00:00').getDay();
      const workDays = emp.rows[0].work_calendar_id
        ? Number((await client.query(`SELECT work_days_per_week FROM hr_work_calendars WHERE id=$1`, [emp.rows[0].work_calendar_id])).rows[0]?.work_days_per_week || 5)
        : 5;
      const isWeekend = workDays <= 5 ? (wd === 0 || wd === 6) : (wd === 0);
      const holiday = await client.query(
        `SELECT 1 FROM hr_public_holidays
         WHERE holiday_date=$1::date AND (company_id IS NULL OR company_id=$2) LIMIT 1`,
        [workDate, firmaId],
      );
      if (isWeekend || holiday.rows[0]) planned = 0;

      let actual = 0;
      let missing = false;
      if (giris && cikis) {
        actual = Math.max(0, dakikaFarki(giris.event_time, cikis.event_time) - breakMin);
      } else if (!giris && !cikis && planned === 0) {
        actual = 0;
      } else {
        missing = true;
      }
      const overtime = Math.max(0, actual - planned);
      let late = 0;
      let early = 0;
      if (emp.rows[0].shift_id && giris && cikis && planned > 0) {
        const sh = vardiya;
        if (sh && !sh.crosses_midnight) {
          const dk = (t) => { const [h, m] = String(t).split(':').map(Number); return h * 60 + m; };
          const girisDk = new Date(giris.event_time).getHours() * 60 + new Date(giris.event_time).getMinutes();
          const cikisDk = new Date(cikis.event_time).getHours() * 60 + new Date(cikis.event_time).getMinutes();
          late = Math.max(0, girisDk - dk(sh.start_time));
          early = Math.max(0, dk(sh.end_time) - cikisDk);
        }
      }

      const night = gunlukGeceDakikasi({ giris: giris?.event_time, cikis: cikis?.event_time, actualMinutes: actual });

      const existing = await client.query(
        `SELECT id FROM hr_attendance_days WHERE employee_id=$1 AND work_date=$2`,
        [employeeId, workDate],
      );
      const status = missing ? 'EksikKayit' : 'Hesaplandi';
      const desc = b.description || (missing ? 'Eksik giriş/çıkış' : null);
      let row;
      if (existing.rows[0]) {
        const upd = await client.query(
          `UPDATE hr_attendance_days SET
             planned_minutes=$2, actual_minutes=$3, break_minutes=$4,
             late_minutes=$5, early_leave_minutes=$6, overtime_minutes=$7,
             status=$8, description=$9, night_minutes=$10
           WHERE id=$1 RETURNING *`,
          [existing.rows[0].id, planned, actual, breakMin, late, early, overtime, status, desc, night],
        );
        row = upd.rows[0];
      } else {
        const ins = await client.query(
          `INSERT INTO hr_attendance_days (
             company_id, employee_id, work_date,
             planned_minutes, actual_minutes, break_minutes,
             late_minutes, early_leave_minutes, overtime_minutes,
             status, description, night_minutes
           ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
           RETURNING *`,
          [firmaId, employeeId, workDate, planned, actual, breakMin, late, early, overtime, status, desc, night],
        );
        row = ins.rows[0];
      }
      row.undertime_minutes = Math.max(0, planned - actual);
      row.first_in = giris?.event_time || null;
      row.last_out = cikis?.event_time || null;
      return row;
    });
    res.json(out);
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

/** Manuel puantaj düzeltmesi — ham PDKS kayıtları silinmez; gerekçe description'da tutulur */
router.post('/gunluk/:id/duzelt', async (req, res) => {
  try {
    const b = req.body || {};
    const firmaId = companyIdFromReq(req);
    const mevcut = await pool.query(`SELECT id, company_id FROM hr_attendance_days WHERE id=$1`, [req.params.id]);
    if (!mevcut.rows[0]) return res.status(404).json({ hata: 'Puantaj günü bulunamadı.' });
    if (!kayitFirmaEslesir(firmaId, mevcut.rows[0].company_id)) {
      return res.status(404).json({ hata: 'Kayıt bulunamadı (firma kapsamı).', kod: 'FIRMA_KAPSAM' });
    }
    const user = await getUser(pool, reqUserCode(req));
    const reason = b.correction_reason || b.reason || 'Manuel düzeltme';
    const who = user?.user_code || user?.username || 'sistem';
    const r = await pool.query(
      `UPDATE hr_attendance_days SET
         actual_minutes = COALESCE($2, actual_minutes),
         overtime_minutes = COALESCE($3, overtime_minutes),
         late_minutes = COALESCE($4, late_minutes),
         early_leave_minutes = COALESCE($5, early_leave_minutes),
         leave_minutes = COALESCE($6, leave_minutes),
         status='ManuelDuzeltme',
         description = $7
       WHERE id=$1 RETURNING *`,
      [
        req.params.id,
        b.actual_minutes, b.overtime_minutes, b.late_minutes,
        b.early_leave_minutes, b.leave_minutes,
        `${reason} | düzelten=${who}`,
      ],
    );
    if (!r.rows[0]) return res.status(404).json({ hata: 'Puantaj günü bulunamadı.' });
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

module.exports = router;
