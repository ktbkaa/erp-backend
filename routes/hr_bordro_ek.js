const express = require('express');

const router = express.Router();
const pool = require('../db');
const { companyIdFromReq } = require('../src/utils/firmaScope');
const { withTransaction } = require('../src/utils/withTransaction');
const { reqUserCode } = require('../src/utils/yetki');
const { sinir, baslik } = require('../src/utils/listeSiniri');
const { sendRouteError } = require('../src/middleware/errorHandler');
const { directSql, recordInScope } = require('../src/middleware/firmaKayitKapsami');
const { hata } = require('../src/services/bordro/http');
const { olusturOzetler, onaylaOzetler } = require('../src/services/bordro/puantajService');
const { olusturBorc } = require('../src/services/bordro/borcService');
const { pusulaVerisi, pusulaPdf } = require('../src/services/bordro/pusulaService');
const rapor = require('../src/services/bordro/raporService');
const { hesaplaTazminatDb } = require('../src/services/bordro/tazminatDb');
const { personelKapsami, andKapsam, hassasGorebilir } = require('../src/services/bordro/yetkiKapsam');
const { round2 } = require('../src/services/bordro/yuvarla');
const { getRun } = require('../src/services/bordro/calismaService');
const sgkBildirge = require('../src/services/bordro/sgkBildirge');

function kapsamKoru(table, col = 'company_id') {
  const spec = { sql: directSql({ table, company: col }) };
  return async (req, res, next) => {
    try {
      const id = Number(req.params.id);
      if (!(id > 0)) return next();
      if (!(await recordInScope(req, spec, id))) return res.status(404).json({ hata: 'Kayıt bulunamadı (firma kapsamı).', kod: 'FIRMA_KAPSAM' });
      return next();
    } catch (err) { return next(err); }
  };
}

function firma(req) { return companyIdFromReq(req) || req.body?.company_id || null; }
function zorunluFirma(req, res) {
  const f = firma(req);
  if (!f) res.status(400).json({ hata: 'Firma seçimi (X-Firma-Id) zorunlu.' });
  return f;
}
const bad = (res, msg) => res.status(400).json({ hata: msg });

// ------------------------------------------------------------------ Kazanç / kesinti tanımları
router.use('/bilesenler/:id', kapsamKoru('hr_pay_components'));
router.get('/bilesenler', async (req, res) => {
  try {
    const f = companyIdFromReq(req);
    const params = [f || null];
    let w = ' WHERE (c.company_id IS NULL OR $1::int IS NULL OR c.company_id=$1)';
    if (req.query.kind) { params.push(req.query.kind); w += ` AND c.kind=$${params.length}`; }
    if (req.query.aktif === '1') w += ' AND c.is_active=TRUE';
    const r = await pool.query(`SELECT c.* FROM hr_pay_components c ${w} ORDER BY c.kind, c.component_code, c.valid_from DESC`, params);
    res.json(r.rows);
  } catch (err) { sendRouteError(res, err); }
});
router.get('/bilesenler/:id', async (req, res) => {
  try {
    const r = await pool.query(`SELECT * FROM hr_pay_components WHERE id=$1`, [req.params.id]);
    if (!r.rows[0]) return res.status(404).json({ hata: 'Tanım bulunamadı.' });
    res.json(r.rows[0]);
  } catch (err) { sendRouteError(res, err); }
});
const BILESEN_ALANLAR = ['component_name', 'kind', 'calc_type', 'amount_basis', 'sgk_taxable', 'income_tax_taxable', 'stamp_taxable', 'exemption_type',
  'exemption_limit', 'recurrence', 'gl_map_key', 'applies_to_group', 'valid_from', 'valid_to', 'is_active', 'description'];
router.post('/bilesenler', async (req, res) => {
  try {
    const b = req.body || {};
    const f = zorunluFirma(req, res);
    if (!f) return undefined;
    if (!b.component_code || !b.component_name || !['Kazanc', 'Kesinti'].includes(b.kind)) return bad(res, 'component_code, component_name ve kind (Kazanc/Kesinti) zorunlu.');
    const r = await pool.query(
      `INSERT INTO hr_pay_components (company_id, country_code, component_code, component_name, kind, calc_type, amount_basis, sgk_taxable, income_tax_taxable, stamp_taxable,
         exemption_type, exemption_limit, recurrence, gl_map_key, applies_to_group, valid_from, valid_to, description)
       VALUES ($1,COALESCE($2,'TR'),$3,$4,$5,COALESCE($6,'Tutar'),COALESCE($7,'Brut'),COALESCE($8,TRUE),COALESCE($9,TRUE),COALESCE($10,TRUE),
               COALESCE($11,'Yok'),$12,COALESCE($13,'Tekrarlayan'),$14,$15,COALESCE($16,DATE '2000-01-01'),$17,$18) RETURNING *`,
      [f, b.country_code, b.component_code, b.component_name, b.kind, b.calc_type, b.amount_basis, b.sgk_taxable, b.income_tax_taxable, b.stamp_taxable,
        b.exemption_type, b.exemption_limit, b.recurrence, b.gl_map_key, b.applies_to_group, b.valid_from, b.valid_to, b.description],
    );
    res.status(201).json(r.rows[0]);
  } catch (err) { hata(res, err); }
});
router.put('/bilesenler/:id', async (req, res) => {
  try {
    const cur = (await pool.query(`SELECT * FROM hr_pay_components WHERE id=$1`, [req.params.id])).rows[0];
    if (!cur) return res.status(404).json({ hata: 'Tanım bulunamadı.' });
    if (cur.company_id == null) return res.status(409).json({ hata: 'Sistem tanımı değiştirilemez; firmaya özel yeni tanım ekleyin.', kod: 'SISTEM_TANIMI' });
    const used = (await pool.query(`SELECT 1 FROM hr_payroll_line_items WHERE component_code=$1 LIMIT 1`, [cur.component_code])).rows[0];
    const vergi = ['sgk_taxable', 'income_tax_taxable', 'stamp_taxable', 'exemption_type', 'exemption_limit', 'kind'];
    if (used && vergi.some((k) => req.body?.[k] !== undefined && String(req.body[k]) !== String(cur[k]))) {
      return res.status(409).json({ hata: 'Bordroda kullanılmış tanımın vergi/SGK bayrakları değiştirilemez; yeni geçerlilik tarihli tanım ekleyin.', kod: 'TANIM_KULLANILMIS' });
    }
    const sets = [];
    const vals = [req.params.id];
    for (const c of BILESEN_ALANLAR) {
      if (req.body?.[c] === undefined) continue;
      vals.push(req.body[c] === '' ? null : req.body[c]);
      sets.push(`${c}=$${vals.length}`);
    }
    if (!sets.length) return bad(res, 'Güncellenecek alan yok.');
    const r = await pool.query(`UPDATE hr_pay_components SET ${sets.join(', ')}, updated_at=CURRENT_TIMESTAMP WHERE id=$1 RETURNING *`, vals);
    res.json(r.rows[0]);
  } catch (err) { hata(res, err); }
});
router.delete('/bilesenler/:id', async (req, res) => {
  try {
    const cur = (await pool.query(`SELECT * FROM hr_pay_components WHERE id=$1`, [req.params.id])).rows[0];
    if (!cur) return res.status(404).json({ hata: 'Tanım bulunamadı.' });
    if (cur.company_id == null) return res.status(409).json({ hata: 'Sistem tanımı silinemez.', kod: 'SISTEM_TANIMI' });
    const used = (await pool.query(`SELECT 1 FROM hr_payroll_line_items WHERE component_code=$1 UNION ALL SELECT 1 FROM hr_employee_components WHERE component_id=$2 LIMIT 1`, [cur.component_code, cur.id])).rows[0];
    if (used) {
      await pool.query(`UPDATE hr_pay_components SET is_active=FALSE WHERE id=$1`, [cur.id]);
      return res.json({ is_deleted: false, pasife_alindi: true, id: cur.id });
    }
    await pool.query(`DELETE FROM hr_pay_components WHERE id=$1`, [cur.id]);
    res.json({ is_deleted: true, id: cur.id });
  } catch (err) { sendRouteError(res, err); }
});

// ------------------------------------------------------------------ Personele atanan sürekli kalemler
router.use('/personel-bilesenleri/:id', kapsamKoru('hr_employee_components'));
router.get('/personel-bilesenleri', async (req, res) => {
  try {
    const f = companyIdFromReq(req);
    const params = [f || null];
    let w = ' WHERE ($1::int IS NULL OR ec.company_id=$1)';
    if (req.query.employee_id) { params.push(req.query.employee_id); w += ` AND ec.employee_id=$${params.length}`; }
    w += andKapsam(await personelKapsami(req, f), 'e', params);
    const { tail } = sinir(req);
    const r = await pool.query(
      `SELECT ec.*, e.employee_no, e.first_name, e.last_name, c.component_code, c.component_name, c.kind, COUNT(*) OVER() AS _toplam
       FROM hr_employee_components ec JOIN hr_employees e ON e.id=ec.employee_id JOIN hr_pay_components c ON c.id=ec.component_id
       ${w} ORDER BY e.employee_no, ec.start_date DESC ${tail}`,
      params,
    );
    baslik(res, r.rows);
    res.json(r.rows);
  } catch (err) { sendRouteError(res, err); }
});
router.post('/personel-bilesenleri', async (req, res) => {
  try {
    const b = req.body || {};
    const f = zorunluFirma(req, res);
    if (!f) return undefined;
    if (!b.employee_id || !b.component_id || b.amount == null || !b.start_date) return bad(res, 'employee_id, component_id, amount, start_date zorunlu.');
    const chk = (await pool.query(
      `SELECT e.company_id AS ec, c.company_id AS cc, c.kind FROM hr_employees e, hr_pay_components c WHERE e.id=$1 AND c.id=$2`, [b.employee_id, b.component_id],
    )).rows[0];
    if (!chk || Number(chk.ec) !== Number(f) || (chk.cc != null && Number(chk.cc) !== Number(f))) return res.status(404).json({ hata: 'Personel veya tanım bu firmada bulunamadı.' });
    if (chk.kind !== 'Kazanc') return bad(res, 'Yalnızca kazanç tanımları personele sürekli atanabilir; kesintiler borç/avans/ek kalem ile girilir.');
    const grp = (await pool.query(
      `SELECT c.applies_to_group, e.payroll_group_code, e.collar_type FROM hr_pay_components c, hr_employees e WHERE c.id=$1 AND e.id=$2`, [b.component_id, b.employee_id],
    )).rows[0];
    if (grp.applies_to_group && ![grp.payroll_group_code, grp.collar_type].includes(grp.applies_to_group)) {
      return res.status(409).json({ hata: `Bu kalem yalnızca "${grp.applies_to_group}" grubundaki personele uygulanır.`, kod: 'KALEM_GRUP_UYUMSUZ' });
    }
    const r = await pool.query(
      `INSERT INTO hr_employee_components (company_id, employee_id, component_id, amount, quantity, start_date, end_date, description, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
      [f, b.employee_id, b.component_id, b.amount, b.quantity ?? null, b.start_date, b.end_date || null, b.description || null, reqUserCode(req)],
    );
    res.status(201).json(r.rows[0]);
  } catch (err) { hata(res, err); }
});
router.put('/personel-bilesenleri/:id', async (req, res) => {
  try {
    const sets = [];
    const vals = [req.params.id];
    for (const c of ['amount', 'quantity', 'start_date', 'end_date', 'description', 'is_active']) {
      if (req.body?.[c] === undefined) continue;
      vals.push(req.body[c] === '' ? null : req.body[c]);
      sets.push(`${c}=$${vals.length}`);
    }
    if (!sets.length) return bad(res, 'Güncellenecek alan yok.');
    const r = await pool.query(`UPDATE hr_employee_components SET ${sets.join(', ')} WHERE id=$1 RETURNING *`, vals);
    if (!r.rows[0]) return res.status(404).json({ hata: 'Kayıt bulunamadı.' });
    res.json(r.rows[0]);
  } catch (err) { hata(res, err); }
});
router.delete('/personel-bilesenleri/:id', async (req, res) => {
  try {
    const used = (await pool.query(
      `SELECT 1 FROM hr_payroll_line_items i JOIN hr_employee_components ec ON ec.employee_id=i.employee_id
       JOIN hr_pay_components c ON c.id=ec.component_id AND c.component_code=i.component_code WHERE ec.id=$1 LIMIT 1`, [req.params.id],
    )).rows[0];
    if (used) {
      await pool.query(`UPDATE hr_employee_components SET is_active=FALSE, end_date=COALESCE(end_date, CURRENT_DATE) WHERE id=$1`, [req.params.id]);
      return res.json({ is_deleted: false, pasife_alindi: true, id: Number(req.params.id) });
    }
    const r = await pool.query(`DELETE FROM hr_employee_components WHERE id=$1 RETURNING id`, [req.params.id]);
    if (!r.rows[0]) return res.status(404).json({ hata: 'Kayıt bulunamadı.' });
    res.json({ is_deleted: true, id: r.rows[0].id });
  } catch (err) { sendRouteError(res, err); }
});

// ------------------------------------------------------------------ Dönem ek kalemleri (tek seferlik)
router.use('/ek-kalemler/:id', kapsamKoru('hr_payroll_entries'));
router.get('/ek-kalemler', async (req, res) => {
  try {
    const f = companyIdFromReq(req);
    const params = [f || null];
    let w = ' WHERE ($1::int IS NULL OR en.company_id=$1)';
    if (req.query.period_id) { params.push(req.query.period_id); w += ` AND en.period_id=$${params.length}`; }
    if (req.query.employee_id) { params.push(req.query.employee_id); w += ` AND en.employee_id=$${params.length}`; }
    if (req.query.status) { params.push(req.query.status); w += ` AND en.status=$${params.length}`; }
    w += andKapsam(await personelKapsami(req, f), 'e', params);
    const { tail } = sinir(req);
    const r = await pool.query(
      `SELECT en.*, e.employee_no, e.first_name, e.last_name, c.component_code, c.component_name, c.kind, p.period_code, COUNT(*) OVER() AS _toplam
       FROM hr_payroll_entries en JOIN hr_employees e ON e.id=en.employee_id JOIN hr_pay_components c ON c.id=en.component_id
       JOIN hr_payroll_periods p ON p.id=en.period_id ${w} ORDER BY en.id DESC ${tail}`,
      params,
    );
    baslik(res, r.rows);
    res.json(r.rows);
  } catch (err) { sendRouteError(res, err); }
});
router.post('/ek-kalemler', async (req, res) => {
  try {
    const b = req.body || {};
    const f = zorunluFirma(req, res);
    if (!f) return undefined;
    if (!b.period_id || !b.employee_id || !b.component_id || b.amount == null) return bad(res, 'period_id, employee_id, component_id, amount zorunlu.');
    const chk = (await pool.query(
      `SELECT p.company_id AS pc, p.status AS ps, e.company_id AS ec, c.company_id AS cc FROM hr_payroll_periods p, hr_employees e, hr_pay_components c
       WHERE p.id=$1 AND e.id=$2 AND c.id=$3`, [b.period_id, b.employee_id, b.component_id],
    )).rows[0];
    if (!chk || Number(chk.pc) !== Number(f) || Number(chk.ec) !== Number(f) || (chk.cc != null && Number(chk.cc) !== Number(f))) return res.status(404).json({ hata: 'Dönem/personel/tanım bu firmada bulunamadı.' });
    if (chk.ps === 'Iptal') return res.status(409).json({ hata: 'İptal edilmiş döneme ek kalem eklenemez.', kod: 'DONEM_KILITLI' });
    if (['Kesin', 'OdemeAktarildi', 'Muhasebelesti'].includes(chk.ps)) {
      const fark = (await pool.query(
        `SELECT 1 FROM hr_payroll_runs WHERE period_id=$1 AND run_type<>'Normal' AND status IN ('Hazirlaniyor','PuantajBekliyor','Hesaplandi','KontrolBekliyor') LIMIT 1`, [b.period_id],
      )).rows[0];
      if (!fark) return res.status(409).json({ hata: `Kesinleşmiş döneme ek kalem yalnızca açık bir fark bordrosu varken eklenebilir (${chk.ps}).`, kod: 'DONEM_KILITLI' });
    }
    const r = await pool.query(
      `INSERT INTO hr_payroll_entries (company_id, period_id, employee_id, component_id, quantity, amount, description, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
      [f, b.period_id, b.employee_id, b.component_id, b.quantity ?? null, b.amount, b.description || null, reqUserCode(req)],
    );
    res.status(201).json(r.rows[0]);
  } catch (err) { hata(res, err); }
});
router.post('/ek-kalemler/:id/onayla', async (req, res) => {
  try {
    const r = await pool.query(
      `UPDATE hr_payroll_entries SET status='Onaylandi', approved_by=$2 WHERE id=$1 AND status='Bekliyor' RETURNING *`, [req.params.id, reqUserCode(req)],
    );
    if (!r.rows[0]) return bad(res, 'Yalnızca bekleyen kalem onaylanabilir.');
    res.json(r.rows[0]);
  } catch (err) { sendRouteError(res, err); }
});
router.delete('/ek-kalemler/:id', async (req, res) => {
  try {
    const cur = (await pool.query(
      `SELECT en.status, p.status AS ps FROM hr_payroll_entries en JOIN hr_payroll_periods p ON p.id=en.period_id WHERE en.id=$1`, [req.params.id],
    )).rows[0];
    if (!cur) return res.status(404).json({ hata: 'Kayıt bulunamadı.' });
    if (['Kesin', 'OdemeAktarildi', 'Muhasebelesti'].includes(cur.ps)) return res.status(409).json({ hata: 'Kesinleşmiş döneme ait kalem silinemez.', kod: 'DONEM_KILITLI' });
    await pool.query(`UPDATE hr_payroll_entries SET status='Iptal' WHERE id=$1`, [req.params.id]);
    res.json({ is_deleted: true, id: Number(req.params.id), iptal: true });
  } catch (err) { sendRouteError(res, err); }
});

// ------------------------------------------------------------------ Puantaj özeti
router.use('/puantaj-ozet/:id', kapsamKoru('hr_timesheets'));
router.get('/puantaj-ozet', async (req, res) => {
  try {
    const f = companyIdFromReq(req);
    const params = [f || null];
    let w = ' WHERE ($1::int IS NULL OR t.company_id=$1)';
    for (const [q, col] of [['period_id', 't.period_id'], ['employee_id', 't.employee_id'], ['status', 't.status']]) {
      if (req.query[q]) { params.push(req.query[q]); w += ` AND ${col}=$${params.length}`; }
    }
    if (req.query.department_id) { params.push(req.query.department_id); w += ` AND e.department_id=$${params.length}`; }
    if (req.query.anomali === '1') w += ` AND jsonb_array_length(t.anomalies) > 0`;
    w += andKapsam(await personelKapsami(req, f), 'e', params);
    const { tail } = sinir(req);
    const r = await pool.query(
      `SELECT t.*, e.employee_no, e.first_name, e.last_name, p.period_code, jsonb_array_length(t.anomalies) AS anomaly_count, COUNT(*) OVER() AS _toplam
       FROM hr_timesheets t JOIN hr_employees e ON e.id=t.employee_id JOIN hr_payroll_periods p ON p.id=t.period_id
       ${w} ORDER BY e.employee_no ${tail}`,
      params,
    );
    baslik(res, r.rows);
    res.json(r.rows);
  } catch (err) { sendRouteError(res, err); }
});
router.get('/puantaj-ozet/:id', async (req, res) => {
  try {
    const r = await pool.query(
      `SELECT t.*, e.employee_no, e.first_name, e.last_name, p.period_code
       FROM hr_timesheets t
       JOIN hr_employees e ON e.id=t.employee_id
       JOIN hr_payroll_periods p ON p.id=t.period_id
       WHERE t.id=$1`, [req.params.id],
    );
    if (!r.rows[0]) return res.status(404).json({ hata: 'Puantaj özeti bulunamadı.' });
    res.json(r.rows[0]);
  } catch (err) { sendRouteError(res, err); }
});
router.post('/puantaj-ozet/uret', async (req, res) => {
  try {
    const b = req.body || {};
    const f = zorunluFirma(req, res);
    if (!f) return undefined;
    if (!b.period_id) return bad(res, 'period_id zorunlu.');
    const out = await withTransaction(pool, async (client) => {
      const p = (await client.query(`SELECT company_id FROM hr_payroll_periods WHERE id=$1`, [b.period_id])).rows[0];
      if (!p || Number(p.company_id) !== Number(f)) { const e = new Error('Dönem bulunamadı.'); e.status = 404; throw e; }
      return olusturOzetler(client, { periodId: b.period_id, mode: b.mode === 'PDKS' ? 'PDKS' : 'Istisna', yenile: b.yenile === true, employeeIds: b.employee_ids || null, userCode: reqUserCode(req) });
    });
    res.json(out);
  } catch (err) { hata(res, err); }
});
router.post('/puantaj-ozet/onayla', async (req, res) => {
  try {
    const b = req.body || {};
    const f = zorunluFirma(req, res);
    if (!f) return undefined;
    if (!b.period_id) return bad(res, 'period_id zorunlu.');
    const out = await withTransaction(pool, async (client) => {
      const p = (await client.query(`SELECT company_id, status FROM hr_payroll_periods WHERE id=$1`, [b.period_id])).rows[0];
      if (!p || Number(p.company_id) !== Number(f)) { const e = new Error('Dönem bulunamadı.'); e.status = 404; throw e; }
      if (['Kesin', 'OdemeAktarildi', 'Muhasebelesti', 'Iptal'].includes(p.status)) { const e = new Error(`Dönem durumunda puantaj onaylanamaz: ${p.status}`); e.status = 409; throw e; }
      return onaylaOzetler(client, { periodId: b.period_id, employeeIds: b.employee_ids || null, userCode: reqUserCode(req), force: b.force === true, note: b.note || null });
    });
    res.json(out);
  } catch (err) { hata(res, err); }
});
router.post('/puantaj-ozet/:id/onayla', async (req, res) => {
  try {
    const f = zorunluFirma(req, res);
    if (!f) return undefined;
    const cur = (await pool.query(
      `SELECT t.id, t.period_id, t.employee_id, t.status, p.company_id, p.status AS ps
       FROM hr_timesheets t JOIN hr_payroll_periods p ON p.id=t.period_id WHERE t.id=$1`,
      [req.params.id],
    )).rows[0];
    if (!cur) return res.status(404).json({ hata: 'Puantaj özeti bulunamadı.' });
    if (Number(cur.company_id) !== Number(f)) return res.status(404).json({ hata: 'Puantaj özeti bulunamadı.' });
    if (['Kesin', 'OdemeAktarildi', 'Muhasebelesti', 'Iptal'].includes(cur.ps)) {
      return res.status(409).json({ hata: `Dönem durumunda puantaj onaylanamaz: ${cur.ps}` });
    }
    const out = await withTransaction(pool, async (client) => onaylaOzetler(client, {
      periodId: cur.period_id,
      employeeIds: [cur.employee_id],
      userCode: reqUserCode(req),
      force: req.body?.force === true,
      note: req.body?.note || null,
    }));
    const row = (await pool.query(
      `SELECT t.*, e.employee_no, e.first_name, e.last_name, p.period_code
       FROM hr_timesheets t
       JOIN hr_employees e ON e.id=t.employee_id
       JOIN hr_payroll_periods p ON p.id=t.period_id
       WHERE t.id=$1`,
      [req.params.id],
    )).rows[0];
    res.json({ ...row, ...out });
  } catch (err) { hata(res, err); }
});

router.put('/puantaj-ozet/:id', async (req, res) => {
  try {
    const b = req.body || {};
    if (b.status != null && b.status !== '') {
      const mevcut = (await pool.query(`SELECT status FROM hr_timesheets WHERE id=$1`, [req.params.id])).rows[0];
      if (mevcut && String(b.status) !== String(mevcut.status)) {
        return res.status(409).json({ hata: 'Puantaj durumu PUT ile değiştirilemez. Onay işlemini kullanın.', kod: 'BELGE_DURUM_GECISI' });
      }
    }
    if (!b.override_note) return bad(res, 'Elle düzeltme için override_note (gerekçe) zorunlu.');
    const cols = ['pay_days', 'sgk_days', 'overtime_minutes', 'weekly_rest_work_days', 'holiday_work_days', 'meal_days', 'night_minutes', 'absence_days', 'unpaid_leave_days', 'sick_days'];
    const sets = [];
    const vals = [req.params.id];
    for (const c of cols) {
      if (b[c] === undefined) continue;
      if (!(Number(b[c]) >= 0)) return bad(res, `${c} negatif olamaz.`);
      vals.push(b[c]);
      sets.push(`${c}=$${vals.length}`);
    }
    if (!sets.length) return bad(res, 'Düzeltilecek alan yok.');
    vals.push(b.override_note);
    const cur = (await pool.query(`SELECT t.status, p.status AS ps FROM hr_timesheets t JOIN hr_payroll_periods p ON p.id=t.period_id WHERE t.id=$1`, [req.params.id])).rows[0];
    if (!cur) return res.status(404).json({ hata: 'Puantaj özeti bulunamadı.' });
    if (['Kesin', 'OdemeAktarildi', 'Muhasebelesti'].includes(cur.ps)) return res.status(409).json({ hata: 'Kesinleşmiş dönemin puantajı düzeltilemez.', kod: 'DONEM_KILITLI' });
    const r = await pool.query(
      `UPDATE hr_timesheets SET ${sets.join(', ')}, manual_override=TRUE, override_note=$${vals.length}, status='Taslak', approved_by=NULL, approved_at=NULL, updated_at=CURRENT_TIMESTAMP WHERE id=$1 RETURNING *`, vals,
    );
    res.json(r.rows[0]);
  } catch (err) { hata(res, err); }
});

// Fazla mesai onayı (günlük puantaj satırı)
router.post('/puantaj-ozet/fazla-mesai-onayla', async (req, res) => {
  try {
    const b = req.body || {};
    const f = zorunluFirma(req, res);
    if (!f) return undefined;
    if (!b.employee_id || !b.work_date) return bad(res, 'employee_id ve work_date zorunlu.');
    const r = await pool.query(
      `UPDATE hr_attendance_days SET overtime_approved_minutes = LEAST(COALESCE($3::int, GREATEST(overtime_minutes, actual_minutes)), GREATEST(overtime_minutes, actual_minutes)),
         overtime_approved_by=$4, overtime_approved_at=CURRENT_TIMESTAMP
       WHERE company_id=$1 AND employee_id=$2 AND work_date=$5::date RETURNING *`,
      [f, b.employee_id, b.minutes ?? null, reqUserCode(req), b.work_date],
    );
    if (!r.rows[0]) return res.status(404).json({ hata: 'Günlük puantaj kaydı bulunamadı.' });
    res.json(r.rows[0]);
  } catch (err) { hata(res, err); }
});

// ------------------------------------------------------------------ Borçlar
router.use('/borclar/:id', kapsamKoru('hr_debts'));
router.get('/borclar', async (req, res) => {
  try {
    const f = companyIdFromReq(req);
    const params = [f || null];
    let w = ' WHERE ($1::int IS NULL OR d.company_id=$1)';
    if (req.query.employee_id) { params.push(req.query.employee_id); w += ` AND d.employee_id=$${params.length}`; }
    if (req.query.status) { params.push(req.query.status); w += ` AND d.status=$${params.length}`; }
    if (req.query.kind) { params.push(req.query.kind); w += ` AND d.kind=$${params.length}`; }
    w += andKapsam(await personelKapsami(req, f), 'e', params);
    const { tail } = sinir(req);
    const r = await pool.query(
      `SELECT d.*, e.employee_no, e.first_name, e.last_name, (d.principal - d.deducted_total) AS remaining_balance, COUNT(*) OVER() AS _toplam
       FROM hr_debts d JOIN hr_employees e ON e.id=d.employee_id ${w} ORDER BY d.id DESC ${tail}`,
      params,
    );
    baslik(res, r.rows);
    res.json(r.rows);
  } catch (err) { sendRouteError(res, err); }
});
router.get('/borclar/:id', async (req, res) => {
  try {
    const d = (await pool.query(
      `SELECT d.*, e.employee_no, e.first_name, e.last_name, (d.principal - d.deducted_total) AS remaining_balance
       FROM hr_debts d JOIN hr_employees e ON e.id=d.employee_id WHERE d.id=$1`, [req.params.id],
    )).rows[0];
    if (!d) return res.status(404).json({ hata: 'Borç bulunamadı.' });
    const t = (await pool.query(`SELECT * FROM hr_debt_installments WHERE debt_id=$1 ORDER BY installment_no`, [d.id])).rows;
    res.json({ ...d, taksitler: t });
  } catch (err) { sendRouteError(res, err); }
});
router.post('/borclar', async (req, res) => {
  try {
    const b = req.body || {};
    const f = zorunluFirma(req, res);
    if (!f) return undefined;
    if (!b.employee_id || !(Number(b.principal) > 0)) return bad(res, 'employee_id ve principal (>0) zorunlu.');
    if (!['Borc', 'Icra', 'Diger'].includes(b.kind || 'Borc')) return bad(res, 'kind Borc/Icra/Diger olmalı (avans, avans ekranından açılır).');
    const out = await withTransaction(pool, async (client) => {
      const e = (await client.query(`SELECT company_id FROM hr_employees WHERE id=$1`, [b.employee_id])).rows[0];
      if (!e || Number(e.company_id) !== Number(f)) { const er = new Error('Personel bu firmada bulunamadı.'); er.status = 404; throw er; }
      const now = new Date();
      return olusturBorc(client, {
        companyId: f, employeeId: b.employee_id, kind: b.kind || 'Borc', principal: b.principal, installmentCount: b.installment_count || 1,
        startYear: Number(b.start_year || now.getFullYear()), startMonth: Number(b.start_month || (now.getMonth() + 1)),
        creditor: b.creditor || null, description: b.description || null, userCode: reqUserCode(req),
      });
    });
    res.status(201).json(out);
  } catch (err) { hata(res, err); }
});
router.post('/borclar/:id/iptal', async (req, res) => {
  try {
    const out = await withTransaction(pool, async (client) => {
      const d = (await client.query(`SELECT * FROM hr_debts WHERE id=$1 FOR UPDATE`, [req.params.id])).rows[0];
      if (!d) { const e = new Error('Borç bulunamadı.'); e.status = 404; throw e; }
      if (d.advance_id) { const e = new Error('Avansa bağlı borç, avans ekranından yönetilir.'); e.status = 409; throw e; }
      const ded = (await client.query(`SELECT COALESCE(SUM(deducted_amount),0) AS n FROM hr_debt_installments WHERE debt_id=$1`, [d.id])).rows[0].n;
      if (Number(ded) > 0) { const e = new Error('Kısmen/tamamen mahsup edilmiş borç iptal edilemez.'); e.status = 409; throw e; }
      await client.query(`UPDATE hr_debt_installments SET status='Iptal' WHERE debt_id=$1`, [d.id]);
      return (await client.query(`UPDATE hr_debts SET status='Iptal' WHERE id=$1 RETURNING *`, [d.id])).rows[0];
    });
    res.json(out);
  } catch (err) { hata(res, err); }
});

// ------------------------------------------------------------------ Ödeme listeleri
router.get('/odeme-listeleri', async (req, res) => {
  try {
    const f = companyIdFromReq(req);
    const params = [f || null];
    let w = ' WHERE ($1::int IS NULL OR pm.company_id=$1)';
    if (req.query.run_id) { params.push(req.query.run_id); w += ` AND pm.run_id=$${params.length}`; }
    if (req.query.batch) { params.push(req.query.batch); w += ` AND pm.payment_batch_no=$${params.length}`; }
    if (req.query.status) { params.push(req.query.status); w += ` AND pm.status=$${params.length}`; }
    w += andKapsam(await personelKapsami(req, f), 'e', params);
    const gor = await hassasGorebilir(req);
    const { tail } = sinir(req);
    const r = await pool.query(
      `SELECT pm.*, e.employee_no, e.first_name, e.last_name, r.run_no, COUNT(*) OVER() AS _toplam
       FROM hr_payroll_payments pm JOIN hr_employees e ON e.id=pm.employee_id JOIN hr_payroll_runs r ON r.id=pm.run_id
       ${w} ORDER BY pm.payment_batch_no, e.employee_no ${tail}`,
      params,
    );
    baslik(res, r.rows);
    const { maskeleIban } = require('../src/services/bordro/yetkiKapsam');
    res.json(gor ? r.rows : r.rows.map((x) => ({ ...x, iban: maskeleIban(x.iban) })));
  } catch (err) { sendRouteError(res, err); }
});
router.get('/odeme-listeleri/csv', async (req, res) => {
  try {
    const f = zorunluFirma(req, res);
    if (!f) return undefined;
    if (!req.query.run_id && !req.query.batch) return bad(res, 'run_id veya batch zorunlu.');
    const params = [f];
    let w = ` WHERE pm.company_id=$1 AND pm.status<>'Iptal'`;
    if (req.query.run_id) { params.push(req.query.run_id); w += ` AND pm.run_id=$${params.length}`; }
    if (req.query.batch) { params.push(req.query.batch); w += ` AND pm.payment_batch_no=$${params.length}`; }
    w += andKapsam(await personelKapsami(req, f), 'e', params);
    const gor = await hassasGorebilir(req);
    if (!gor) return res.status(403).json({ hata: 'Banka ödeme dosyası için İK hassas veri yetkisi gerekir.', kod: 'YETKI_YOK' });
    const r = await pool.query(
      `SELECT pm.payment_batch_no, e.employee_no, e.first_name, e.last_name, pm.iban, pm.bank_name, pm.amount, pm.currency_code
       FROM hr_payroll_payments pm JOIN hr_employees e ON e.id=pm.employee_id ${w} ORDER BY e.employee_no`, params,
    );
    const esc = (v) => { const t = v == null ? '' : String(v); return /[";\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; };
    const satirlar = ['liste_no;sicil;ad_soyad;iban;banka;tutar;para_birimi',
      ...r.rows.map((x) => [x.payment_batch_no, x.employee_no, `${x.first_name} ${x.last_name}`, x.iban, x.bank_name, Number(x.amount).toFixed(2), x.currency_code].map(esc).join(';'))];
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="maas-odeme-listesi.csv"');
    res.send(`\ufeff${satirlar.join('\n')}\n`);
  } catch (err) { sendRouteError(res, err); }
});
router.get('/odeme-listeleri/toplam', async (req, res) => {
  try {
    const f = zorunluFirma(req, res);
    if (!f) return undefined;
    const r = await pool.query(
      `SELECT payment_batch_no, COUNT(*)::int AS adet, SUM(amount) AS toplam, SUM(amount) FILTER (WHERE status='Odendi') AS odenen
       FROM hr_payroll_payments WHERE company_id=$1 AND ($2::int IS NULL OR run_id=$2) AND status<>'Iptal' GROUP BY 1 ORDER BY 1`,
      [f, req.query.run_id || null],
    );
    res.json(r.rows.map((x) => ({ ...x, toplam: round2(x.toplam), odenen: round2(x.odenen || 0) })));
  } catch (err) { sendRouteError(res, err); }
});

// ------------------------------------------------------------------ Bordro pusulası
router.get('/pusulalar', async (req, res) => {
  try {
    const f = companyIdFromReq(req);
    const params = [f || null];
    let w = ` WHERE ($1::int IS NULL OR l.company_id=$1) AND r.status <> 'Iptal'`;
    if (req.query.period_id) { params.push(req.query.period_id); w += ` AND r.period_id=$${params.length}`; }
    if (req.query.run_id) { params.push(req.query.run_id); w += ` AND l.run_id=$${params.length}`; }
    if (req.query.employee_id) { params.push(req.query.employee_id); w += ` AND l.employee_id=$${params.length}`; }
    if (req.query.department_id) { params.push(req.query.department_id); w += ` AND e.department_id=$${params.length}`; }
    if (req.query.plant_id) { params.push(req.query.plant_id); w += ` AND e.plant_id=$${params.length}`; }
    w += andKapsam(await personelKapsami(req, f), 'e', params);
    const { tail } = sinir(req);
    const r = await pool.query(
      `SELECT l.id, l.run_id, l.employee_id, r.run_no, r.status AS run_status, p.period_code, e.employee_no, e.first_name, e.last_name,
              l.gross_wage, l.net_wage, l.employer_cost, COUNT(*) OVER() AS _toplam
       FROM hr_payroll_lines l JOIN hr_payroll_runs r ON r.id=l.run_id JOIN hr_payroll_periods p ON p.id=r.period_id JOIN hr_employees e ON e.id=l.employee_id
       ${w} ORDER BY p.year_no DESC, p.month_no DESC, e.employee_no ${tail}`,
      params,
    );
    baslik(res, r.rows);
    res.json(r.rows);
  } catch (err) { sendRouteError(res, err); }
});
router.use('/pusula/:id', kapsamKoru('hr_payroll_lines'));
async function pusulaYetki(req, res, lineId) {
  const v = await pusulaVerisi(pool, lineId, { hassas: await hassasGorebilir(req) });
  if (!v) { res.status(404).json({ hata: 'Bordro satırı bulunamadı.' }); return null; }
  const emp = (await pool.query(`SELECT e.plant_id, e.department_id FROM hr_employees e WHERE e.id=$1`, [v.personel.id])).rows[0];
  const k = await personelKapsami(req, null);
  if (k.kisitli && !k.tamPlant && !((emp.plant_id && k.plants.includes(emp.plant_id)) || (emp.department_id && k.depts.includes(emp.department_id)))) {
    res.status(404).json({ hata: 'Kayıt bulunamadı (personel kapsamı).', kod: 'PERSONEL_KAPSAM' });
    return null;
  }
  return v;
}
router.get('/pusula/:id', async (req, res) => {
  try {
    const v = await pusulaYetki(req, res, req.params.id);
    if (v) res.json(v);
  } catch (err) { sendRouteError(res, err); }
});
router.get('/pusula/:id/pdf', async (req, res) => {
  try {
    const v = await pusulaYetki(req, res, req.params.id);
    if (!v) return;
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="pusula-${v.personel.sicil}-${v.donem.kod}.pdf"`);
    const doc = pusulaPdf(v);
    doc.pipe(res);
    doc.end();
  } catch (err) { sendRouteError(res, err); }
});

// ------------------------------------------------------------------ Raporlar
router.get('/rapor/isveren-maliyet', async (req, res) => {
  try {
    const f = zorunluFirma(req, res);
    if (!f) return undefined;
    res.json(await rapor.isverenMaliyet(pool, { companyId: f, kapsam: await personelKapsami(req, f), q: req.query }));
  } catch (err) { sendRouteError(res, err); }
});
router.get('/rapor/sgk-vergi', async (req, res) => {
  try {
    const f = zorunluFirma(req, res);
    if (!f) return undefined;
    res.json(await rapor.sgkVergi(pool, { companyId: f, kapsam: await personelKapsami(req, f), q: req.query }));
  } catch (err) { sendRouteError(res, err); }
});
router.get('/rapor/karsilastirma', async (req, res) => {
  try {
    const f = zorunluFirma(req, res);
    if (!f) return undefined;
    res.json(await rapor.karsilastirma(pool, { companyId: f, kapsam: await personelKapsami(req, f), q: req.query }));
  } catch (err) { sendRouteError(res, err); }
});
router.get('/rapor/isveren-maliyet/liste', async (req, res) => {
  try {
    const f = zorunluFirma(req, res);
    if (!f) return undefined;
    const r = await rapor.isverenMaliyet(pool, { companyId: f, kapsam: await personelKapsami(req, f), q: req.query });
    res.json([...r.satirlar.map((x, i) => ({ id: i + 1, ...x })), { id: 0, grup: 'TOPLAM', ...r.toplam }]);
  } catch (err) { sendRouteError(res, err); }
});
router.get('/rapor/sgk-vergi/liste', async (req, res) => {
  try {
    const f = zorunluFirma(req, res);
    if (!f) return undefined;
    const r = await rapor.sgkVergi(pool, { companyId: f, kapsam: await personelKapsami(req, f), q: req.query });
    res.json(r.satirlar.map((x, i) => ({ id: i + 1, ...x })));
  } catch (err) { sendRouteError(res, err); }
});
router.get('/rapor/sgk-vergi/bildirge/:runId', async (req, res) => {
  try {
    const f = zorunluFirma(req, res);
    if (!f) return undefined;
    const bicim = String(req.query.bicim || 'onizleme');
    if (!['onizleme', 'xml', 'mphb-csv'].includes(bicim)) return bad(res, 'bicim: onizleme | xml | mphb-csv');
    const kanunEsleme = sgkBildirge.eslemeParse(req.query.kanun, (k, v) => sgkBildirge.kanunNormalize(v) != null);
    const cikisNedeni = sgkBildirge.eslemeParse(req.query.cikis, (k, v) => /^\d{1,2}$/.test(v));
    const h = await sgkBildirge.hazirla(pool, {
      companyId: f, runId: Number(req.params.runId), kapsam: await personelKapsami(req, f), kanunEsleme, cikisNedeni,
    });
    const isyerleri = [...h.gruplar.values()];
    let grup = null;
    if (req.query.is_yeri) {
      grup = h.gruplar.get(String(req.query.is_yeri).replace(/\s+/g, '')) || null;
      if (!grup) return res.status(404).json({ hata: 'Bu SGK işyeri sicili için bildirim satırı yok.', kod: 'ISYERI_YOK' });
    } else if (isyerleri.length === 1) {
      [grup] = isyerleri;
    } else if (isyerleri.length > 1) {
      return res.status(409).json({
        hata: 'Birden fazla SGK işyeri sicili var; is_yeri parametresi ile birini seçin.', kod: 'ISYERI_SECIMI_GEREKLI',
        detay: { isyerleri: isyerleri.map((g) => ({ sicil_maskeli: `${'•'.repeat(18)}${g.isyeri.tam.slice(-8)}`, personel: g.satirlar.length })) },
      });
    }
    const hassas = await hassasGorebilir(req);
    const taslak = !sgkBildirge.NIHAI_DURUMLAR.includes(h.run.status);
    if (bicim === 'onizleme') {
      return res.json({
        run_id: h.run.id, donem: h.run.period_code, durum: h.run.status, taslak,
        hatalar: h.hatalar, uyarilar: h.uyarilar,
        isyeri_sayisi: isyerleri.length, ...(grup ? { onizleme: sgkBildirge.onizleme({ run: h.run, grup, hassas }) } : {}),
      });
    }
    if (!hassas) return res.status(403).json({ hata: 'SGK bildirim dosyası için İK hassas veri yetkisi gerekir.', kod: 'YETKI_YOK' });
    if (taslak) return res.status(409).json({ hata: 'Bildirim dosyası yalnız kesinleşmiş bordro çalışmasından üretilir.', kod: 'TASLAK_BORDRO' });
    if (h.hatalar.length) return res.status(422).json({ hata: 'Bildirim verisinde düzeltilmesi gereken kayıtlar var; dosya üretilmedi.', kod: 'SGK_VERI_HATALI', detay: { hatalar: h.hatalar } });
    if (!grup) return res.status(422).json({ hata: 'Bildirime alınacak personel yok.', kod: 'BILDIRIM_SATIRI_YOK' });
    res.setHeader('X-Uyari-Sayisi', String(h.uyarilar.length));
    const donem = `${h.run.year_no}${String(h.run.month_no).padStart(2, '0')}`;
    if (bicim === 'mphb-csv') {
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="mphb-sgk-bildirimleri-${donem}.csv"`);
      return res.send(sgkBildirge.mphbCsv({ run: h.run, grup }));
    }
    const { xml } = sgkBildirge.xmlUret({ run: h.run, firma: h.firma, grup });
    const dogru = await sgkBildirge.xmlDogrula(xml);
    if (!dogru.gecerli) return res.status(422).json({ hata: 'Üretilen XML SGK şemasına uymuyor; dosya verilmedi.', kod: 'SGK_XSD_HATASI', detay: { hatalar: dogru.hatalar.slice(0, 20) } });
    res.setHeader('Content-Type', 'application/xml; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="AYLIKBILDIRGELER-${donem}.xml"`);
    return res.send(xml);
  } catch (err) { return hata(res, err); }
});
router.get('/rapor/karsilastirma/liste', async (req, res) => {
  try {
    const f = zorunluFirma(req, res);
    if (!f) return undefined;
    const r = await rapor.karsilastirma(pool, { companyId: f, kapsam: await personelKapsami(req, f), q: req.query });
    res.json([...r.aylar.map((x) => ({ id: x.ay, ...x })), { id: 0, ay: 'YIL', ...r.yillik_toplam }]);
  } catch (err) { sendRouteError(res, err); }
});
router.get('/rapor/mutabakat/:runId', async (req, res) => {
  try {
    const f = zorunluFirma(req, res);
    if (!f) return undefined;
    const run = await getRun(pool, Number(req.params.runId), { lock: false });
    if (Number(run.company_id) !== Number(f)) return res.status(404).json({ hata: 'Kayıt bulunamadı (firma kapsamı).', kod: 'FIRMA_KAPSAM' });
    res.json(await rapor.mutabakat(pool, run.id));
  } catch (err) { hata(res, err); }
});

// ------------------------------------------------------------------ Muhasebe hesap eşleme
const MAP_ANAHTARLAR = [
  ['GIDER_UCRET', 'Ücret gideri (borç)'], ['GIDER_ISVEREN_SGK', 'İşveren SGK/işsizlik gideri (borç)'],
  ['SGK_ODENECEK', 'Ödenecek SGK primleri (alacak)'], ['GELIR_VERGISI_ODENECEK', 'Ödenecek gelir vergisi (alacak)'],
  ['DAMGA_ODENECEK', 'Ödenecek damga vergisi (alacak, boşsa gelir vergisi hesabı)'], ['PERSONEL_BORC', 'Personele borçlar — net ücret (alacak)'],
  ['AVANS', 'Personel avansları (alacak)'], ['PERSONEL_BORC_KESINTI', 'Personelden alacaklar — borç kesintisi (alacak)'], ['ICRA', 'İcra ile ödenecek kesintiler (alacak)'],
];
router.use('/muhasebe-eslesme/:id', kapsamKoru('hr_payroll_account_map'));
router.get('/muhasebe-eslesme', async (req, res) => {
  try {
    const f = zorunluFirma(req, res);
    if (!f) return undefined;
    await pool.query(
      `INSERT INTO hr_payroll_account_map (company_id, map_key) SELECT $1, k FROM unnest($2::text[]) AS k ON CONFLICT (company_id, map_key) DO NOTHING`,
      [f, MAP_ANAHTARLAR.map(([k]) => k)],
    );
    const r = await pool.query(
      `SELECT m.id, m.company_id, m.map_key, m.account_id, a.account_code, a.account_name
       FROM hr_payroll_account_map m LEFT JOIN gl_accounts a ON a.id=m.account_id WHERE m.company_id=$1`, [f],
    );
    const by = new Map(r.rows.map((x) => [x.map_key, x]));
    res.json(MAP_ANAHTARLAR.map(([k, ad]) => ({ ...by.get(k), aciklama: ad })));
  } catch (err) { sendRouteError(res, err); }
});
router.get('/muhasebe-eslesme/:id', async (req, res) => {
  try {
    const r = await pool.query(`SELECT m.*, a.account_code, a.account_name FROM hr_payroll_account_map m LEFT JOIN gl_accounts a ON a.id=m.account_id WHERE m.id=$1`, [req.params.id]);
    if (!r.rows[0]) return res.status(404).json({ hata: 'Eşleme bulunamadı.' });
    res.json({ ...r.rows[0], aciklama: (MAP_ANAHTARLAR.find(([k]) => k === r.rows[0].map_key) || [])[1] });
  } catch (err) { sendRouteError(res, err); }
});
router.put('/muhasebe-eslesme/:id', async (req, res) => {
  try {
    const cur = (await pool.query(`SELECT * FROM hr_payroll_account_map WHERE id=$1`, [req.params.id])).rows[0];
    if (!cur) return res.status(404).json({ hata: 'Eşleme bulunamadı.' });
    const b = req.body || {};
    const code = b.account_code;
    const acc = b.account_id ? await pool.query(`SELECT id, company_id, account_type FROM gl_accounts WHERE id=$1`, [b.account_id])
      : await pool.query(`SELECT id, company_id, account_type FROM gl_accounts WHERE account_code=$1 AND (company_id IS NULL OR company_id=$2) ORDER BY company_id NULLS LAST LIMIT 1`, [code, cur.company_id]);
    const a = acc.rows[0];
    if (!a || (a.company_id != null && Number(a.company_id) !== Number(cur.company_id))) return res.status(404).json({ hata: 'Hesap bu firmada bulunamadı.' });
    if (a.account_type !== 'Dogrudan') return res.status(400).json({ hata: 'Yalnızca Doğrudan (yaprak) hesaplar eşlenebilir.' });
    const r = await pool.query(`UPDATE hr_payroll_account_map SET account_id=$2 WHERE id=$1 RETURNING *`, [cur.id, a.id]);
    res.json(r.rows[0]);
  } catch (err) { hata(res, err); }
});
router.put('/muhasebe-eslesme', async (req, res) => {
  try {
    const f = zorunluFirma(req, res);
    if (!f) return undefined;
    const rows = Array.isArray(req.body?.eslesmeler) ? req.body.eslesmeler : [req.body];
    await withTransaction(pool, async (client) => {
      for (const x of rows) {
        if (!x.map_key || !MAP_ANAHTARLAR.some(([k]) => k === x.map_key)) { const e = new Error(`Geçersiz map_key: ${x.map_key}`); e.status = 400; throw e; }
        const acc = x.account_id ? { rows: [{ id: x.account_id }] } : await client.query(`SELECT id FROM gl_accounts WHERE account_code=$1 AND (company_id IS NULL OR company_id=$2) ORDER BY company_id NULLS LAST LIMIT 1`, [x.account_code, f]);
        const own = await client.query(`SELECT company_id, account_type FROM gl_accounts WHERE id=$1`, [acc.rows[0]?.id]);
        if (!own.rows[0] || (own.rows[0].company_id != null && Number(own.rows[0].company_id) !== Number(f))) { const e = new Error('Hesap bu firmada bulunamadı.'); e.status = 404; throw e; }
        if (own.rows[0].account_type !== 'Dogrudan') { const e = new Error('Yalnızca Doğrudan (yaprak) hesaplar eşlenebilir.'); e.status = 400; throw e; }
        await client.query(
          `INSERT INTO hr_payroll_account_map (company_id, map_key, account_id) VALUES ($1,$2,$3)
           ON CONFLICT (company_id, map_key) DO UPDATE SET account_id=EXCLUDED.account_id`,
          [f, x.map_key, acc.rows[0].id],
        );
      }
    });
    res.json({ tamam: true, adet: rows.length });
  } catch (err) { hata(res, err); }
});

// ------------------------------------------------------------------ Kıdem / ihbar / izin ücreti hesabı (önizleme)
router.post('/tazminat/hesapla', async (req, res) => {
  try {
    const b = req.body || {};
    const f = zorunluFirma(req, res);
    if (!f) return undefined;
    if (!b.employee_id || !b.termination_date || !b.reason_code) return bad(res, 'employee_id, termination_date, reason_code zorunlu.');
    const emp = (await pool.query(`SELECT * FROM hr_employees WHERE id=$1 AND company_id=$2`, [b.employee_id, f])).rows[0];
    if (!emp) return res.status(404).json({ hata: 'Personel bu firmada bulunamadı.' });
    const out = await hesaplaTazminatDb(pool, { emp, body: b });
    res.json(out);
  } catch (err) { hata(res, err); }
});

// ------------------------------------------------------------------ Yıl içi devir matrahı
router.use('/ytd-devir/:id', kapsamKoru('hr_employee_ytd_opening'));
router.get('/ytd-devir', async (req, res) => {
  try {
    const f = companyIdFromReq(req);
    const params = [f || null];
    let w = ' WHERE ($1::int IS NULL OR o.company_id=$1)';
    w += andKapsam(await personelKapsami(req, f), 'e', params);
    const r = await pool.query(
      `SELECT o.*, e.employee_no, e.first_name, e.last_name FROM hr_employee_ytd_opening o JOIN hr_employees e ON e.id=o.employee_id ${w} ORDER BY o.year_no DESC, e.employee_no`, params,
    );
    res.json(r.rows);
  } catch (err) { sendRouteError(res, err); }
});
router.post('/ytd-devir', async (req, res) => {
  try {
    const b = req.body || {};
    const f = zorunluFirma(req, res);
    if (!f) return undefined;
    if (!b.employee_id || !b.year_no || b.cumulative_tax_base == null) return bad(res, 'employee_id, year_no, cumulative_tax_base zorunlu.');
    const e = (await pool.query(`SELECT company_id FROM hr_employees WHERE id=$1`, [b.employee_id])).rows[0];
    if (!e || Number(e.company_id) !== Number(f)) return res.status(404).json({ hata: 'Personel bu firmada bulunamadı.' });
    const done = (await pool.query(
      `SELECT 1 FROM hr_payroll_lines l JOIN hr_payroll_runs r ON r.id=l.run_id JOIN hr_payroll_periods p ON p.id=r.period_id
       WHERE l.employee_id=$1 AND p.year_no=$2 AND r.status = ANY($3::text[]) LIMIT 1`, [b.employee_id, b.year_no, ['Kesin', 'OdemeAktarildi', 'Muhasebelesti']],
    )).rows[0];
    if (done) return res.status(409).json({ hata: 'Bu personelin o yıl için kesinleşmiş bordrosu var; devir matrahı değiştirilemez.', kod: 'DEVIR_KILITLI' });
    const r = await pool.query(
      `INSERT INTO hr_employee_ytd_opening (employee_id, company_id, year_no, cumulative_tax_base, cumulative_gross, source_note, created_by)
       VALUES ($1,$2,$3,$4,COALESCE($5,0),$6,$7)
       ON CONFLICT (employee_id, year_no) DO UPDATE SET cumulative_tax_base=EXCLUDED.cumulative_tax_base, cumulative_gross=EXCLUDED.cumulative_gross, source_note=EXCLUDED.source_note
       RETURNING *`,
      [b.employee_id, f, b.year_no, b.cumulative_tax_base, b.cumulative_gross, b.source_note || null, reqUserCode(req)],
    );
    res.status(201).json(r.rows[0]);
  } catch (err) { hata(res, err); }
});
router.delete('/ytd-devir/:id', async (req, res) => {
  try {
    const r = await pool.query(`DELETE FROM hr_employee_ytd_opening WHERE id=$1 RETURNING id`, [req.params.id]);
    if (!r.rows[0]) return res.status(404).json({ hata: 'Kayıt bulunamadı.' });
    res.json({ is_deleted: true, id: r.rows[0].id });
  } catch (err) { sendRouteError(res, err); }
});


// ------------------------------------------------------------------ İş akışı bekleyen listeleri
async function runDetay(req, res) {
  try {
    const run = await pool.query(
      `SELECT r.*, p.period_code, p.year_no, p.month_no, p.start_date, p.end_date FROM hr_payroll_runs r JOIN hr_payroll_periods p ON p.id=r.period_id WHERE r.id=$1`, [req.params.id],
    );
    if (!run.rows[0]) return res.status(404).json({ hata: 'Bordro çalışması bulunamadı.' });
    const f = companyIdFromReq(req);
    if (f && Number(run.rows[0].company_id) !== Number(f)) return res.status(404).json({ hata: 'Kayıt bulunamadı (firma kapsamı).', kod: 'FIRMA_KAPSAM' });
    const params = [req.params.id];
    const lines = await pool.query(
      `SELECT l.*, e.employee_no, e.first_name, e.last_name FROM hr_payroll_lines l JOIN hr_employees e ON e.id=l.employee_id
       WHERE l.run_id=$1 ${andKapsam(await personelKapsami(req, run.rows[0].company_id), 'e', params)} ORDER BY e.employee_no`, params,
    );
    const { param_snapshot, ...rest } = run.rows[0];
    res.json({ ...rest, lines: lines.rows });
  } catch (err) { sendRouteError(res, err); }
}
function bekleyenListe(statuses, { odemeYok = false, fisYok = false } = {}) {
  return async (req, res) => {
    try {
      const f = companyIdFromReq(req);
      const params = [f || null, statuses];
      let w = ' WHERE ($1::int IS NULL OR r.company_id=$1) AND r.status = ANY($2::text[])';
      if (fisYok) w += ' AND r.journal_entry_id IS NULL';
      if (odemeYok) w += ` AND NOT EXISTS (SELECT 1 FROM hr_payroll_payments pm WHERE pm.run_id=r.id AND pm.status<>'Iptal')`;
      const r = await pool.query(
        `SELECT r.id, r.run_no, r.run_type, r.status, r.employee_count, r.total_gross, r.total_net, r.total_employer_cost, r.calculated_at, r.approved_by, r.approved_at,
                p.period_code
         FROM hr_payroll_runs r JOIN hr_payroll_periods p ON p.id=r.period_id ${w} ORDER BY r.id DESC ${require('../src/utils/listeSiniri').listeKuyruk(req, 'LIMIT 500')}`,
        params,
      );
      res.json(r.rows);
    } catch (err) { sendRouteError(res, err); }
  };
}
router.get('/onay-bekleyenler', bekleyenListe(['Hesaplandi', 'KontrolBekliyor']));
router.get('/kesinlestirme-bekleyenler', bekleyenListe(['Onaylandi']));
router.get('/odeme-bekleyenler', bekleyenListe(['Kesin', 'Muhasebelesti'], { odemeYok: true }));
router.get('/muhasebe-bekleyenler', bekleyenListe(['Kesin', 'OdemeAktarildi'], { fisYok: true }));
router.get('/onay-bekleyenler/:id', runDetay);
router.get('/kesinlestirme-bekleyenler/:id', runDetay);
router.get('/odeme-bekleyenler/:id', runDetay);
router.get('/muhasebe-bekleyenler/:id', runDetay);
router.get('/parametre-onay-bekleyenler', async (req, res) => {
  try {
    const r = await pool.query(
      `SELECT s.id, s.country_code, s.set_code, s.set_name, s.effective_from, s.effective_to, s.status, s.version_no,
              (SELECT COUNT(*)::int FROM hr_payroll_param_values v WHERE v.param_set_id=s.id) AS value_count
       FROM hr_payroll_param_sets s WHERE s.status='Taslak' AND s.is_active=TRUE
         AND EXISTS (SELECT 1 FROM hr_payroll_param_values v WHERE v.param_set_id=s.id) ORDER BY s.id DESC`,
    );
    res.json(r.rows);
  } catch (err) { sendRouteError(res, err); }
});

router.get('/parametre-onay-bekleyenler/:id', async (req, res) => {
  try {
    const set = (await pool.query(`SELECT * FROM hr_payroll_param_sets WHERE id=$1`, [req.params.id])).rows[0];
    if (!set) return res.status(404).json({ hata: 'Parametre seti bulunamadı.' });
    const vals = (await pool.query(`SELECT * FROM hr_payroll_param_values WHERE param_set_id=$1 ORDER BY param_key, valid_from NULLS FIRST`, [set.id])).rows;
    const br = (await pool.query(`SELECT * FROM hr_payroll_tax_brackets WHERE param_set_id=$1 ORDER BY line_no`, [set.id])).rows;
    const { dogrula } = require('../src/services/bordro/parametreDogrula');
    const k = dogrula({ values: vals, brackets: br });
    res.json({ ...set, param_values: vals, tax_brackets: br, kontrol_ozet: k.gecerli ? 'Doğrulama geçti' : k.hatalar.map((h) => h.mesaj).join(' | ') });
  } catch (err) { sendRouteError(res, err); }
});

// Hassas veri (maaş/IBAN/kimlik) erişimi olan kullanıcılar — yönetici denetimi
router.get('/hassas-erisim', async (req, res) => {
  try {
    const r = await pool.query(
      `SELECT u.id, u.user_code, u.first_name, u.last_name, u.group_code, u.role, u.is_active,
              CASE WHEN u.group_code='ADMIN' OR LOWER(COALESCE(u.role,''))='yonetici' THEN 'Yönetici' WHEN p.screen_id IS NOT NULL THEN 'Açık yetki' ELSE 'Tam modül yetkisi (*)' END AS erisim_kaynagi
       FROM users u
       LEFT JOIN user_groups g ON g.group_code=u.group_code
       LEFT JOIN user_screen_permissions p ON p.user_id=u.id AND p.screen_id='hr-hassas-veri' AND p.erisim IS NOT FALSE
       WHERE u.is_active IS NOT FALSE AND (u.group_code='ADMIN' OR LOWER(COALESCE(u.role,''))='yonetici' OR p.screen_id IS NOT NULL
              OR (g.module_permissions::text LIKE '%"*"%'))
       ORDER BY u.user_code`,
    );
    res.json(r.rows);
  } catch (err) { sendRouteError(res, err); }
});

// Çıkış tazminatı döküm listesi (hr_terminations içindeki hesap ayrıntısından)
router.get('/tazminat', async (req, res) => {
  try {
    const f = companyIdFromReq(req);
    const params = [f || null];
    let w = ' WHERE ($1::int IS NULL OR t.company_id=$1)';
    w += andKapsam(await personelKapsami(req, f), 'e', params);
    const r = await pool.query(
      `SELECT t.id, t.termination_no, t.status, t.termination_date, t.reason_code, e.employee_no, e.first_name, e.last_name, e.hire_date,
              (t.calc_detail->'service'->>'years')::int AS hizmet_yil, (t.calc_detail->'service'->>'months')::int AS hizmet_ay, (t.calc_detail->'service'->>'days')::int AS hizmet_gun,
              (t.calc_detail->'wage_basis'->>'dressed_monthly_gross')::numeric AS giydirilmis_brut,
              (t.calc_detail->'severance'->>'ceiling')::numeric AS kidem_tavani, t.severance_amount AS kidem_brut, t.severance_stamp_tax AS kidem_damga,
              (t.calc_detail->'severance'->>'net')::numeric AS kidem_net,
              (t.calc_detail->'notice'->>'weeks')::int AS ihbar_hafta, t.notice_amount AS ihbar_brut, t.notice_income_tax AS ihbar_gv, t.notice_stamp_tax AS ihbar_damga,
              (t.calc_detail->'notice'->>'net')::numeric AS ihbar_net, t.unused_leave_days AS izin_gun, t.unused_leave_amount AS izin_brut,
              t.deduction_amount AS kesinti, t.net_settlement AS net_odenecek, t.calc_version
       FROM hr_terminations t JOIN hr_employees e ON e.id=t.employee_id ${w} ORDER BY t.id DESC ${require('../src/utils/listeSiniri').listeKuyruk(req, 'LIMIT 1500')}`,
      params,
    );
    res.json(r.rows);
  } catch (err) { sendRouteError(res, err); }
});

// ------------------------------------------------------------------ Olay günlüğü (dönem bazlı)
router.get('/olaylar', async (req, res) => {
  try {
    const f = zorunluFirma(req, res);
    if (!f) return undefined;
    const params = [f];
    let w = ' WHERE company_id=$1';
    if (req.query.period_id) { params.push(req.query.period_id); w += ` AND period_id=$${params.length}`; }
    if (req.query.run_id) { params.push(req.query.run_id); w += ` AND run_id=$${params.length}`; }
    const { tail } = sinir(req, 500);
    const r = await pool.query(`SELECT *, COUNT(*) OVER() AS _toplam FROM hr_payroll_run_events ${w} ORDER BY id DESC ${tail}`, params);
    baslik(res, r.rows);
    res.json(r.rows);
  } catch (err) { sendRouteError(res, err); }
});

module.exports = router;
