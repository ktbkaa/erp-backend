const express = require('express');

const router = express.Router();
const pool = require('../db');
const { companyIdFromReq } = require('../src/utils/firmaScope');
const { withTransaction } = require('../src/utils/withTransaction');
const { nextSequenceCode } = require('../src/utils/kodUretici');
const { reqUserCode } = require('../src/utils/yetki');
const { sinir, baslik } = require('../src/utils/listeSiniri');
const { registerIdCrud } = require('../src/utils/registerIdCrud');
const { sendRouteError } = require('../src/middleware/errorHandler');
const { directSql, recordInScope } = require('../src/middleware/firmaKayitKapsami');
const { hata } = require('../src/services/bordro/http');
const calisma = require('../src/services/bordro/calismaService');
const { hesaplaBordro } = require('../src/services/bordro/motor');
const { netiBruteCevir } = require('../src/services/bordro/netBrut');
const { loadParamContext } = require('../src/services/bordro/parametre');
const { dogrula } = require('../src/services/bordro/parametreDogrula');
const { olusturBorc } = require('../src/services/bordro/borcService');
const { personelKapsami, andKapsam } = require('../src/services/bordro/yetkiKapsam');

const WAGE_TYPES = ['Aylik', 'Gunluk', 'Saatlik', 'ParcaBasi'];
const KESIN_VE_SONRASI = ['Kesin', 'OdemeAktarildi', 'Muhasebelesti'];

/** /:id uçlarında firma kapsamı (IDOR engeli). */
function kapsamKoru(table) {
  const spec = { sql: directSql({ table, company: 'company_id' }) };
  return async (req, res, next) => {
    try {
      const id = Number(req.params.id);
      if (!(id > 0)) return next();
      if (!(await recordInScope(req, spec, id))) {
        return res.status(404).json({ hata: 'Kayıt bulunamadı (firma kapsamı).', kod: 'FIRMA_KAPSAM' });
      }
      return next();
    } catch (err) {
      return next(err);
    }
  };
}
router.use('/ucretler/:id', kapsamKoru('hr_employee_salaries'));
router.use('/avanslar/:id', kapsamKoru('hr_advances'));
router.use('/donemler/:id', kapsamKoru('hr_payroll_periods'));
router.use('/calismalar/:id', kapsamKoru('hr_payroll_runs'));

// ------------------------------------------------------------------ Parametre setleri
async function getParameterSet(id) {
  const set = await pool.query(`SELECT * FROM hr_payroll_param_sets WHERE id=$1`, [id]);
  if (!set.rows[0]) return null;
  const vals = await pool.query(
    `SELECT id, param_key, param_value, value_text, description, valid_from, valid_to, source_ref, source_url, verified_at, verification_status
     FROM hr_payroll_param_values WHERE param_set_id=$1 ORDER BY param_key, valid_from NULLS FIRST`,
    [id],
  );
  const brackets = await pool.query(
    `SELECT id, line_no, up_to_amount, rate, fixed_amount FROM hr_payroll_tax_brackets WHERE param_set_id=$1 ORDER BY line_no`,
    [id],
  );
  return {
    ...set.rows[0],
    param_values: vals.rows,
    tax_brackets: brackets.rows,
    values: Object.fromEntries(vals.rows.filter((v) => !v.valid_from).map((v) => [v.param_key, Number(v.param_value)])),
    brackets: brackets.rows,
    kontrol: dogrula({ values: vals.rows, brackets: brackets.rows }),
  };
}

async function syncParamChildren(client, setId, paramValues, taxBrackets) {
  if (Array.isArray(paramValues)) {
    await client.query(`DELETE FROM hr_payroll_param_values WHERE param_set_id=$1`, [setId]);
    for (const v of paramValues) {
      if (!v.param_key || v.param_value == null) continue;
      await client.query(
        `INSERT INTO hr_payroll_param_values (param_set_id, param_key, param_value, value_text, description, valid_from, valid_to, source_ref, source_url, verified_at, verification_status)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
        [setId, v.param_key, v.param_value, v.value_text || null, v.description || null, v.valid_from || null, v.valid_to || null, v.source_ref || null, v.source_url || null, v.verified_at || null, v.verified_at ? 'Dogrulandi' : 'Dogrulanmadi'],
      );
    }
  }
  if (Array.isArray(taxBrackets)) {
    await client.query(`DELETE FROM hr_payroll_tax_brackets WHERE param_set_id=$1`, [setId]);
    let line = 10;
    for (const b of taxBrackets) {
      if (b.rate == null) continue;
      await client.query(
        `INSERT INTO hr_payroll_tax_brackets (param_set_id, line_no, up_to_amount, rate, fixed_amount) VALUES ($1,$2,$3,$4,COALESCE($5::numeric,0))`,
        [setId, b.line_no || line, b.up_to_amount ?? null, b.rate, b.fixed_amount],
      );
      line += 10;
    }
  }
}

async function setKullanimda(id) {
  const r = await pool.query(
    `SELECT COUNT(*)::int AS n FROM hr_payroll_runs WHERE param_set_id=$1 AND status = ANY($2::text[])`,
    [id, KESIN_VE_SONRASI],
  );
  return r.rows[0].n > 0;
}

router.get('/parametreler', async (req, res) => {
  try {
    const r = await pool.query(
      `SELECT s.*, (SELECT COUNT(*)::int FROM hr_payroll_param_values v WHERE v.param_set_id=s.id) AS value_count,
              (SELECT COUNT(*)::int FROM hr_payroll_runs r WHERE r.param_set_id=s.id AND r.status <> 'Iptal') AS used_by_runs
       FROM hr_payroll_param_sets s
       WHERE ($1::text IS NULL OR s.country_code=$1)
       ORDER BY s.country_code, s.effective_from DESC, s.id DESC`,
      [req.query.country_code || null],
    );
    res.json(r.rows);
  } catch (err) { sendRouteError(res, err); }
});

router.get('/parametreler/:id', async (req, res) => {
  try {
    const row = await getParameterSet(req.params.id);
    if (!row) return res.status(404).json({ hata: 'Parametre seti bulunamadı.' });
    res.json(row);
  } catch (err) { sendRouteError(res, err); }
});

router.post('/parametreler', async (req, res) => {
  try {
    const b = req.body || {};
    const country = String(b.country_code || 'TR').trim().toUpperCase() || 'TR';
    const effectiveFrom = b.effective_from || new Date().toISOString().slice(0, 10);
    if (!b.set_code || !b.set_name) {
      return res.status(400).json({ hata: 'Set kodu (set_code) ve set adı (set_name) zorunlu. Ülke boşsa TR, geçerlilik başı boşsa bugün kullanılır.' });
    }
    const id = await withTransaction(pool, async (client) => {
      const ins = await client.query(
        `INSERT INTO hr_payroll_param_sets (country_code, set_code, set_name, effective_from, effective_to, source_url, source_note, is_active, status, legal_basis)
         VALUES ($1,$2,$3,$4,$5,$6,$7,COALESCE($8,TRUE),'Taslak',$9) RETURNING id`,
        [country, b.set_code, b.set_name, effectiveFrom, b.effective_to || null, b.source_url || null, b.source_note || null, b.is_active, b.legal_basis || null],
      );
      await syncParamChildren(client, ins.rows[0].id, b.param_values || b.satirlar || null, b.tax_brackets || null);
      return ins.rows[0].id;
    });
    res.status(201).json(await getParameterSet(id));
  } catch (err) { sendRouteError(res, err); }
});

router.post('/parametreler/:id/kopyala', async (req, res) => {
  try {
    const b = req.body || {};
    if (!b.set_code || !b.set_name || !b.effective_from) return res.status(400).json({ hata: 'set_code, set_name, effective_from zorunlu.' });
    const id = await withTransaction(pool, async (client) => {
      const src = (await client.query(`SELECT * FROM hr_payroll_param_sets WHERE id=$1`, [req.params.id])).rows[0];
      if (!src) { const e = new Error('Kaynak set bulunamadı.'); e.status = 404; throw e; }
      const ins = await client.query(
        `INSERT INTO hr_payroll_param_sets (country_code, set_code, set_name, effective_from, effective_to, source_url, source_note, status, version_no, legal_basis)
         VALUES ($1,$2,$3,$4,$5,$6,$7,'Taslak',$8,$9) RETURNING id`,
        [src.country_code, b.set_code, b.set_name, b.effective_from, b.effective_to || null, src.source_url, src.source_note, Number(src.version_no) + 1, src.legal_basis],
      );
      await client.query(
        `INSERT INTO hr_payroll_param_values (param_set_id, param_key, param_value, value_text, description, valid_from, valid_to, source_ref, source_url, verified_at, verification_status)
         SELECT $2, param_key, param_value, value_text, description, valid_from, valid_to, source_ref, source_url, NULL, 'Dogrulanmadi' FROM hr_payroll_param_values WHERE param_set_id=$1`,
        [src.id, ins.rows[0].id],
      );
      await client.query(
        `INSERT INTO hr_payroll_tax_brackets (param_set_id, line_no, up_to_amount, rate, fixed_amount)
         SELECT $2, line_no, up_to_amount, rate, fixed_amount FROM hr_payroll_tax_brackets WHERE param_set_id=$1`,
        [src.id, ins.rows[0].id],
      );
      return ins.rows[0].id;
    });
    res.status(201).json(await getParameterSet(id));
  } catch (err) { hata(res, err); }
});

router.post('/parametreler/:id/onayla', async (req, res) => {
  try {
    const row = await withTransaction(pool, async (client) => {
      const set = (await client.query(`SELECT * FROM hr_payroll_param_sets WHERE id=$1 FOR UPDATE`, [req.params.id])).rows[0];
      if (!set) { const e = new Error('Parametre seti bulunamadı.'); e.status = 404; throw e; }
      const vals = (await client.query(`SELECT * FROM hr_payroll_param_values WHERE param_set_id=$1`, [set.id])).rows;
      const br = (await client.query(`SELECT * FROM hr_payroll_tax_brackets WHERE param_set_id=$1 ORDER BY line_no`, [set.id])).rows;
      const k = dogrula({ values: vals, brackets: br });
      if (!k.gecerli) { const e = new Error('Parametre seti doğrulamadan geçemedi.'); e.status = 422; e.kod = 'PARAM_DOGRULAMA'; e.detay = k; throw e; }
      const cakisan = (await client.query(
        `SELECT set_code FROM hr_payroll_param_sets
         WHERE country_code=$1 AND id<>$2 AND status='Onayli' AND is_active=TRUE
           AND daterange(effective_from, COALESCE(effective_to,'infinity'::date), '[]') && daterange($3::date, COALESCE($4::date,'infinity'::date), '[]')`,
        [set.country_code, set.id, set.effective_from, set.effective_to],
      )).rows;
      if (cakisan.length) { const e = new Error(`Geçerlilik aralığı onaylı başka sette çakışıyor: ${cakisan.map((x) => x.set_code).join(', ')}`); e.status = 409; e.kod = 'PARAM_CAKISMA'; throw e; }
      const u = await client.query(
        `UPDATE hr_payroll_param_sets SET status='Onayli', verified_at=CURRENT_DATE, verified_by=$2, updated_at=CURRENT_TIMESTAMP WHERE id=$1 RETURNING *`,
        [set.id, reqUserCode(req)],
      );
      return { ...u.rows[0], kontrol: k };
    });
    res.json(row);
  } catch (err) { hata(res, err); }
});

router.put('/parametreler/:id', async (req, res) => {
  try {
    const b = req.body || {};
    if (await setKullanimda(req.params.id)) {
      return res.status(409).json({ hata: 'Bu parametre seti kesinleşmiş bordroda kullanılıyor; değiştirilemez. "Kopyala" ile yeni sürüm oluşturun.', kod: 'PARAM_KULLANIMDA' });
    }
    const id = await withTransaction(pool, async (client) => {
      const upd = await client.query(
        `UPDATE hr_payroll_param_sets SET
           set_name = COALESCE($2, set_name), effective_from = COALESCE($3, effective_from), effective_to = COALESCE($4, effective_to),
           source_url = COALESCE($5, source_url), source_note = COALESCE($6, source_note), is_active = COALESCE($7, is_active),
           legal_basis = COALESCE($8, legal_basis), version_no = version_no + 1, updated_at = CURRENT_TIMESTAMP,
           status = CASE WHEN status='Onayli' AND ($9::boolean) THEN 'Taslak' ELSE status END
         WHERE id=$1 RETURNING id`,
        [req.params.id, b.set_name, b.effective_from, b.effective_to, b.source_url, b.source_note, b.is_active, b.legal_basis,
          Boolean(b.param_values || b.satirlar || b.tax_brackets)],
      );
      if (!upd.rows[0]) { const e = new Error('Parametre seti bulunamadı.'); e.status = 404; throw e; }
      await syncParamChildren(client, Number(req.params.id), b.param_values || b.satirlar, b.tax_brackets);
      return Number(req.params.id);
    });
    res.json(await getParameterSet(id));
  } catch (err) { hata(res, err); }
});

router.delete('/parametreler/:id', async (req, res) => {
  try {
    const used = await pool.query(`SELECT 1 FROM hr_payroll_runs WHERE param_set_id=$1 LIMIT 1`, [req.params.id]);
    if (used.rows[0]) {
      await pool.query(`UPDATE hr_payroll_param_sets SET is_active=FALSE WHERE id=$1`, [req.params.id]);
      return res.json({ is_deleted: false, pasife_alindi: true, id: Number(req.params.id) });
    }
    const r = await pool.query(`DELETE FROM hr_payroll_param_sets WHERE id=$1 RETURNING id`, [req.params.id]);
    if (!r.rows[0]) return res.status(404).json({ hata: 'Parametre seti bulunamadı.' });
    res.json({ is_deleted: true, id: Number(req.params.id) });
  } catch (err) { sendRouteError(res, err); }
});

// ------------------------------------------------------------------ Simülasyon (kalıcı kayıt yok)
router.post('/hesapla-sim', async (req, res) => {
  try {
    const b = req.body || {};
    const amount = Number(b.amount ?? b.gross ?? b.net);
    if (!Number.isFinite(amount)) return res.status(400).json({ hata: 'amount (veya gross/net) zorunlu.' });
    const year = Number(b.year || new Date().getFullYear());
    const month = Number(b.month || (new Date().getMonth() + 1));
    const onDate = `${year}-${String(month).padStart(2, '0')}-28`;
    const params = await loadParamContext(pool, { countryCode: b.country_code || 'TR', onDate, paramSetId: b.param_set_id || null });
    const basis = b.wage_basis || (b.net != null ? 'Net' : 'Brut');
    const input = {
      params, year, month,
      insuredType: b.insured_type || 'Normal',
      incentiveCode: b.incentive_code === undefined ? 'IND2' : b.incentive_code,
      paidDays: b.pay_days != null ? Number(b.pay_days) : 30,
      sgkDays: b.sgk_days != null ? Number(b.sgk_days) : undefined,
      wage: { type: b.wage_type || 'Aylik', basis, amount, quantity: b.quantity },
      items: Array.isArray(b.items) ? b.items : [],
      previousCumulativeBase: Number(b.previous_cumulative_base ?? b.previous_cumulative_tax_base ?? 0),
      personalDeductions: Array.isArray(b.deductions) ? b.deductions.map((d) => ({ code: d.code || d.kind, kind: d.kind || 'Diger', requested: Number(d.amount), priority: d.priority })) : [],
    };
    if (b.advance_deduction) input.personalDeductions.push({ code: 'AVANS_MAHSUP', kind: 'Avans', requested: Number(b.advance_deduction), priority: 30 });
    if (basis === 'Net') {
      const s = netiBruteCevir(input);
      return res.json({ ...s.result, net_basis: { target_net: s.target_net, gross_unit: s.gross_unit, gross_total: s.gross_total, net_difference: s.net_difference }, param_set: params.setCode });
    }
    res.json({ ...hesaplaBordro(input), param_set: params.setCode });
  } catch (err) { hata(res, err); }
});

// ------------------------------------------------------------------ Ücretler (tarihçeli)
router.get('/ucretler', async (req, res) => {
  try {
    const firmaId = companyIdFromReq(req);
    const params = [];
    let w = ' WHERE 1=1';
    if (firmaId) { params.push(firmaId); w += ` AND s.company_id=$${params.length}`; }
    if (req.query.employee_id) { params.push(req.query.employee_id); w += ` AND s.employee_id=$${params.length}`; }
    if (req.query.wage_type) { params.push(req.query.wage_type); w += ` AND s.wage_type=$${params.length}`; }
    if (req.query.aktif === '1') w += ` AND s.effective_to IS NULL`;
    w += andKapsam(await personelKapsami(req, firmaId), 'e', params);
    const { tail } = sinir(req);
    const r = await pool.query(
      `SELECT s.*, e.employee_no, e.first_name, e.last_name, COUNT(*) OVER() AS _toplam
       FROM hr_employee_salaries s JOIN hr_employees e ON e.id = s.employee_id
       ${w} ORDER BY e.employee_no, s.effective_from DESC ${tail}`,
      params,
    );
    baslik(res, r.rows);
    res.json(r.rows);
  } catch (err) { sendRouteError(res, err); }
});

router.post('/ucretler', async (req, res) => {
  try {
    const b = req.body || {};
    const firmaId = companyIdFromReq(req) || b.company_id;
    if (!firmaId || !b.employee_id || !(Number(b.gross_amount) > 0) || !b.effective_from) {
      return res.status(400).json({ hata: 'company_id, employee_id, gross_amount (>0), effective_from zorunlu.' });
    }
    const wageType = b.wage_type || 'Aylik';
    const basis = b.wage_basis || 'Brut';
    if (!WAGE_TYPES.includes(wageType)) return res.status(400).json({ hata: `wage_type geçersiz (${WAGE_TYPES.join('/')}).` });
    if (!['Brut', 'Net'].includes(basis)) return res.status(400).json({ hata: 'wage_basis Brut veya Net olmalı.' });
    const out = await withTransaction(pool, async (client) => {
      const emp = (await client.query(`SELECT id, company_id FROM hr_employees WHERE id=$1`, [b.employee_id])).rows[0];
      if (!emp || Number(emp.company_id) !== Number(firmaId)) { const e = new Error('Personel bu firmada bulunamadı.'); e.status = 404; throw e; }
      const later = (await client.query(
        `SELECT id, effective_from FROM hr_employee_salaries WHERE employee_id=$1 AND effective_from >= $2::date ORDER BY effective_from LIMIT 1`,
        [b.employee_id, b.effective_from],
      )).rows[0];
      if (later) {
        const e = new Error(`Aynı veya daha ileri tarihli ücret kaydı var (${String(later.effective_from).slice(0, 10)}); tarihçe yalnızca ileriye doğru eklenir.`);
        e.status = 409; e.kod = 'UCRET_CAKISMA'; throw e;
      }
      await client.query(
        `UPDATE hr_employee_salaries SET effective_to=$2::date - INTERVAL '1 day' WHERE employee_id=$1 AND effective_to IS NULL AND effective_from < $2::date`,
        [b.employee_id, b.effective_from],
      );
      const ins = await client.query(
        `INSERT INTO hr_employee_salaries (employee_id, company_id, effective_from, effective_to, wage_type, wage_basis, gross_amount, currency_code, description, change_reason, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,COALESCE($8,'TRY'),$9,$10,$11) RETURNING *`,
        [b.employee_id, firmaId, b.effective_from, b.effective_to || null, wageType, basis, b.gross_amount, b.currency_code, b.description || null, b.change_reason || null, reqUserCode(req)],
      );
      await client.query(
        `INSERT INTO hr_employment_history (employee_id, company_id, change_type, effective_date, salary_amount, currency_code, description)
         VALUES ($1,$2,'Ucret',$3,$4,COALESCE($5,'TRY'),$6)`,
        [b.employee_id, firmaId, b.effective_from, b.gross_amount, b.currency_code, b.description || b.change_reason || 'Ücret güncelleme'],
      );
      const fin = (await client.query(
        `SELECT p.period_code FROM hr_payroll_runs r JOIN hr_payroll_periods p ON p.id=r.period_id
         WHERE r.company_id=$1 AND r.status = ANY($2::text[]) AND p.end_date >= $3::date`,
        [firmaId, KESIN_VE_SONRASI, b.effective_from],
      )).rows;
      return { ...ins.rows[0], uyarilar: fin.length ? [{ kod: 'GECMIS_DONEM_ETKISI', mesaj: `Yürürlük tarihi kesinleşmiş dönem(ler)i kapsıyor (${fin.map((x) => x.period_code).join(', ')}); geçmiş bordrolar değişmez, gerekirse fark bordrosu açın.` }] : [] };
    });
    res.status(201).json(out);
  } catch (err) { hata(res, err); }
});

router.put('/ucretler/:id', async (req, res) => {
  try {
    const b = req.body || {};
    const used = (await pool.query(
      `SELECT 1 FROM hr_payroll_lines l JOIN hr_payroll_runs r ON r.id=l.run_id
       WHERE r.status <> 'Iptal' AND (l.calc_detail->'wage'->>'salary_id')::int = $1 LIMIT 1`,
      [req.params.id],
    )).rows[0];
    const finansal = ['gross_amount', 'wage_type', 'wage_basis', 'effective_from'].some((k) => b[k] !== undefined);
    if (used && finansal) {
      return res.status(409).json({ hata: 'Bu ücret kaydı bordroda kullanılmış; tutarı/tarihi değiştirilemez. Yeni tarihli ücret kaydı ekleyin.', kod: 'UCRET_KULLANILMIS' });
    }
    const cols = ['gross_amount', 'wage_type', 'wage_basis', 'currency_code', 'effective_from', 'effective_to', 'description', 'change_reason'];
    const sets = [];
    const vals = [req.params.id];
    for (const c of cols) {
      if (b[c] === undefined) continue;
      vals.push(b[c] === '' ? null : b[c]);
      sets.push(`${c}=$${vals.length}`);
    }
    if (!sets.length) return res.status(400).json({ hata: 'Güncellenecek alan yok.' });
    const r = await pool.query(`UPDATE hr_employee_salaries SET ${sets.join(', ')} WHERE id=$1 RETURNING *`, vals);
    if (!r.rows[0]) return res.status(404).json({ hata: 'Ücret kaydı bulunamadı.' });
    res.json(r.rows[0]);
  } catch (err) { hata(res, err); }
});
router.get('/ucretler/:id', async (req, res) => {
  try {
    const r = await pool.query(
      `SELECT s.*, e.employee_no, e.first_name, e.last_name FROM hr_employee_salaries s JOIN hr_employees e ON e.id=s.employee_id WHERE s.id=$1`, [req.params.id],
    );
    if (!r.rows[0]) return res.status(404).json({ hata: 'Ücret kaydı bulunamadı.' });
    res.json(r.rows[0]);
  } catch (err) { sendRouteError(res, err); }
});
router.delete('/ucretler/:id', async (req, res) => {
  try {
    const used = (await pool.query(
      `SELECT 1 FROM hr_payroll_lines l WHERE (l.calc_detail->'wage'->>'salary_id')::int = $1 LIMIT 1`, [req.params.id],
    )).rows[0];
    if (used) return res.status(409).json({ hata: 'Bordroda kullanılmış ücret kaydı silinemez.', kod: 'UCRET_KULLANILMIS' });
    const r = await pool.query(`DELETE FROM hr_employee_salaries WHERE id=$1 RETURNING id`, [req.params.id]);
    if (!r.rows[0]) return res.status(404).json({ hata: 'Ücret kaydı bulunamadı.' });
    res.json({ is_deleted: true, id: Number(req.params.id) });
  } catch (err) { sendRouteError(res, err); }
});

// ------------------------------------------------------------------ Avans
router.get('/avanslar', async (req, res) => {
  try {
    const firmaId = companyIdFromReq(req);
    const params = [];
    let w = ' WHERE 1=1';
    if (firmaId) { params.push(firmaId); w += ` AND a.company_id=$${params.length}`; }
    if (req.query.employee_id) { params.push(req.query.employee_id); w += ` AND a.employee_id=$${params.length}`; }
    if (req.query.status) { params.push(req.query.status); w += ` AND a.status=$${params.length}`; }
    w += andKapsam(await personelKapsami(req, firmaId), 'e', params);
    const { tail } = sinir(req);
    const r = await pool.query(
      `SELECT a.*, e.employee_no, e.first_name, e.last_name, (a.paid_amount - a.deducted_amount) AS remaining_balance, COUNT(*) OVER() AS _toplam
       FROM hr_advances a JOIN hr_employees e ON e.id = a.employee_id ${w} ORDER BY a.id DESC ${tail}`,
      params,
    );
    baslik(res, r.rows);
    res.json(r.rows);
  } catch (err) { sendRouteError(res, err); }
});

router.post('/avanslar', async (req, res) => {
  try {
    const b = req.body || {};
    const firmaId = companyIdFromReq(req) || b.company_id;
    if (!firmaId || !b.employee_id || !(Number(b.amount) > 0)) {
      return res.status(400).json({ hata: 'company_id, employee_id, amount (>0) zorunlu.' });
    }
    const id = await withTransaction(pool, async (client) => {
      const emp = (await client.query(`SELECT company_id FROM hr_employees WHERE id=$1`, [b.employee_id])).rows[0];
      if (!emp || Number(emp.company_id) !== Number(firmaId)) { const e = new Error('Personel bu firmada bulunamadı.'); e.status = 404; throw e; }
      const no = b.advance_no || (await nextSequenceCode(client, 'HR_ADVANCE'));
      const ins = await client.query(
        `INSERT INTO hr_advances (company_id, advance_no, employee_id, request_date, amount, currency_code, status, description, installment_count)
         VALUES ($1,$2,$3,COALESCE($4,CURRENT_DATE),$5,COALESCE($6,'TRY'),COALESCE($7,'Taslak'),$8,$9) RETURNING id`,
        [firmaId, no, b.employee_id, b.request_date, b.amount, b.currency_code, b.status, b.description || null, Math.max(1, Number(b.installment_count) || 1)],
      );
      return ins.rows[0].id;
    });
    res.status(201).json((await pool.query(`SELECT * FROM hr_advances WHERE id=$1`, [id])).rows[0]);
  } catch (err) { hata(res, err); }
});

router.post('/avanslar/:id/onayla', async (req, res) => {
  try {
    const r = await pool.query(
      `UPDATE hr_advances SET status='Onaylandi', approved_by=$2, approved_at=CURRENT_TIMESTAMP WHERE id=$1 AND status IN ('Taslak','OnayBekliyor') RETURNING *`,
      [req.params.id, reqUserCode(req)],
    );
    if (!r.rows[0]) return res.status(400).json({ hata: 'Avans onaylanamadı.' });
    res.json(r.rows[0]);
  } catch (err) { sendRouteError(res, err); }
});

router.post('/avanslar/:id/ode', async (req, res) => {
  try {
    const out = await withTransaction(pool, async (client) => {
      const a = (await client.query(`SELECT * FROM hr_advances WHERE id=$1 FOR UPDATE`, [req.params.id])).rows[0];
      if (!a || a.status !== 'Onaylandi') { const e = new Error('Yalnızca onaylı avans ödenebilir.'); e.status = 400; throw e; }
      const paid = req.body?.paid_amount != null ? Number(req.body.paid_amount) : Number(a.amount);
      if (!(paid > 0) || paid > Number(a.amount) + 0.001) { const e = new Error('Ödenen tutar, avans tutarını aşamaz.'); e.status = 400; throw e; }
      const upd = await client.query(
        `UPDATE hr_advances SET status='Odendi', paid_amount=$2, paid_by=$3, paid_at=CURRENT_TIMESTAMP, installment_count=COALESCE($4, installment_count) WHERE id=$1 RETURNING *`,
        [a.id, paid, reqUserCode(req), req.body?.installment_count ? Math.max(1, Number(req.body.installment_count)) : null],
      );
      const now = new Date();
      await olusturBorc(client, {
        companyId: a.company_id, employeeId: a.employee_id, kind: 'Avans', principal: paid, installmentCount: upd.rows[0].installment_count,
        startYear: Number(req.body?.start_year || now.getFullYear()), startMonth: Number(req.body?.start_month || (now.getMonth() + 1)),
        advanceId: a.id, description: `Avans ${a.advance_no}`, userCode: reqUserCode(req),
      });
      return upd.rows[0];
    });
    res.json(out);
  } catch (err) { hata(res, err); }
});
registerIdCrud(router, pool, {
  path: '/avanslar', table: 'hr_advances', notFound: 'Avans bulunamadı.',
  getSql: `SELECT a.*, e.employee_no, e.first_name, e.last_name, (a.paid_amount - a.deducted_amount) AS remaining_balance
           FROM hr_advances a JOIN hr_employees e ON e.id = a.employee_id WHERE a.id=$1`,
  updatable: ['request_date', 'amount', 'currency_code', 'description'],
  canDelete: async (row) => (['Taslak', 'OnayBekliyor'].includes(row.status) ? true : `Bu durumda avans silinemez (${row.status}).`),
});

// ------------------------------------------------------------------ Dönemler
router.get('/donemler', async (req, res) => {
  try {
    const firmaId = companyIdFromReq(req);
    const r = await pool.query(
      `SELECT p.*, (SELECT r.run_no FROM hr_payroll_runs r WHERE r.period_id=p.id AND r.run_type='Normal' AND r.status<>'Iptal' LIMIT 1) AS run_no,
              (SELECT COUNT(*)::int FROM hr_timesheets t WHERE t.period_id=p.id) AS timesheet_count,
              (SELECT COUNT(*)::int FROM hr_timesheets t WHERE t.period_id=p.id AND t.status='Onaylandi') AS timesheet_approved
       FROM hr_payroll_periods p WHERE ($1::int IS NULL OR p.company_id=$1) ORDER BY p.year_no DESC, p.month_no DESC`,
      [firmaId || null],
    );
    res.json(r.rows);
  } catch (err) { sendRouteError(res, err); }
});

router.post('/donemler', async (req, res) => {
  try {
    const b = req.body || {};
    const firmaId = companyIdFromReq(req) || b.company_id;
    if (!firmaId || !b.year_no || !b.month_no) return res.status(400).json({ hata: 'company_id, year_no, month_no zorunlu.' });
    const y = Number(b.year_no);
    const m = Number(b.month_no);
    if (m < 1 || m > 12) return res.status(400).json({ hata: 'month_no 1-12 olmalı.' });
    const code = b.period_code || `${y}-${String(m).padStart(2, '0')}`;
    const start = b.start_date || `${y}-${String(m).padStart(2, '0')}-01`;
    const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
    const endDate = b.end_date || `${y}-${String(m).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;
    const policy = b.timesheet_policy === 'Otomatik' ? 'Otomatik' : 'Zorunlu';
    const mevcut = await pool.query(`SELECT * FROM hr_payroll_periods WHERE company_id=$1 AND period_code=$2`, [firmaId, code]);
    if (mevcut.rows[0]) return res.status(409).json({ hata: `${code} bordro dönemi zaten açılmış.`, kod: 'ERR-UQ-23505', mevcut: mevcut.rows[0] });
    const params = await loadParamContext(pool, { countryCode: b.country_code || 'TR', onDate: endDate });
    const r = await pool.query(
      `INSERT INTO hr_payroll_periods (company_id, period_code, year_no, month_no, start_date, end_date, status, country_code, param_set_id, timesheet_policy, plant_id)
       VALUES ($1,$2,$3,$4,$5,$6,'Hazirlaniyor',COALESCE($7,'TR'),$8,$9,$10) RETURNING *`,
      [firmaId, code, y, m, start, endDate, b.country_code, params.setId, policy, b.plant_id || null],
    );
    res.status(201).json(r.rows[0]);
  } catch (err) { hata(res, err); }
});

router.post('/donemler/:id/iptal', async (req, res) => {
  try {
    const out = await withTransaction(pool, async (client) => {
      const p = (await client.query(`SELECT * FROM hr_payroll_periods WHERE id=$1 FOR UPDATE`, [req.params.id])).rows[0];
      if (!p) { const e = new Error('Dönem bulunamadı.'); e.status = 404; throw e; }
      const act = (await client.query(`SELECT 1 FROM hr_payroll_runs WHERE period_id=$1 AND status<>'Iptal' LIMIT 1`, [p.id])).rows[0];
      if (act) { const e = new Error('Dönemde iptal edilmemiş bordro çalışması var; önce çalışmayı iptal edin.'); e.status = 409; throw e; }
      const u = await client.query(`UPDATE hr_payroll_periods SET status='Iptal' WHERE id=$1 RETURNING *`, [p.id]);
      await client.query(`INSERT INTO hr_payroll_run_events (period_id, company_id, event_type, from_status, to_status, user_code, note) VALUES ($1,$2,'DONEM_IPTAL',$3,'Iptal',$4,$5)`,
        [p.id, p.company_id, p.status, reqUserCode(req), req.body?.reason || null]);
      return u.rows[0];
    });
    res.json(out);
  } catch (err) { hata(res, err); }
});

registerIdCrud(router, pool, {
  path: '/donemler', table: 'hr_payroll_periods', notFound: 'Bordro dönemi bulunamadı.',
  updatable: ['timesheet_policy'],
  canDelete: async (row) => {
    const used = await pool.query(`SELECT 1 FROM hr_payroll_runs WHERE period_id=$1 LIMIT 1`, [row.id]);
    return used.rows[0] ? 'Döneme bağlı bordro çalışması var; silinemez.' : true;
  },
});

// ------------------------------------------------------------------ Çalışmalar
router.get('/calismalar', async (req, res) => {
  try {
    const firmaId = companyIdFromReq(req);
    const params = [firmaId || null];
    let w = ' WHERE ($1::int IS NULL OR r.company_id=$1)';
    if (req.query.period_id) { params.push(req.query.period_id); w += ` AND r.period_id=$${params.length}`; }
    if (req.query.status) { params.push(req.query.status); w += ` AND r.status=$${params.length}`; }
    const { tail } = sinir(req);
    const r = await pool.query(
      `SELECT r.*, p.period_code, p.year_no, p.month_no, COUNT(*) OVER() AS _toplam
       FROM hr_payroll_runs r JOIN hr_payroll_periods p ON p.id = r.period_id ${w} ORDER BY r.id DESC ${tail}`,
      params,
    );
    baslik(res, r.rows);
    res.json(r.rows.map(({ param_snapshot, ...x }) => x));
  } catch (err) { sendRouteError(res, err); }
});

router.get('/calismalar/:id', async (req, res) => {
  try {
    const run = await pool.query(
      `SELECT r.*, p.period_code, p.year_no, p.month_no, p.start_date, p.end_date, p.timesheet_policy
       FROM hr_payroll_runs r JOIN hr_payroll_periods p ON p.id = r.period_id WHERE r.id=$1`,
      [req.params.id],
    );
    if (!run.rows[0]) return res.status(404).json({ hata: 'Bordro çalışması bulunamadı.' });
    const kapsam = await personelKapsami(req, run.rows[0].company_id);
    const params = [req.params.id];
    const lines = await pool.query(
      `SELECT l.*, e.employee_no, e.first_name, e.last_name FROM hr_payroll_lines l JOIN hr_employees e ON e.id = l.employee_id
       WHERE l.run_id=$1 ${andKapsam(kapsam, 'e', params)} ORDER BY e.employee_no`,
      params,
    );
    const { param_snapshot, ...rest } = run.rows[0];
    res.json({ ...rest, param_set_code: param_snapshot?.set_code || null, lines: lines.rows });
  } catch (err) { sendRouteError(res, err); }
});

router.get('/calismalar/:id/olaylar', async (req, res) => {
  try {
    const r = await pool.query(`SELECT * FROM hr_payroll_run_events WHERE run_id=$1 ORDER BY id`, [req.params.id]);
    res.json(r.rows);
  } catch (err) { sendRouteError(res, err); }
});

router.get('/calismalar/:id/kontrol', async (req, res) => {
  try { res.json(await calisma.kontrolListesi(pool, Number(req.params.id))); } catch (err) { hata(res, err); }
});

router.post('/calismalar', async (req, res) => {
  try {
    const b = req.body || {};
    const firmaId = companyIdFromReq(req) || b.company_id;
    if (!firmaId || !b.period_id) return res.status(400).json({ hata: 'company_id ve period_id zorunlu.' });
    const row = await withTransaction(pool, (client) => calisma.olustur(client, { companyId: firmaId, periodId: b.period_id, userCode: reqUserCode(req), description: b.description || null }));
    res.status(201).json(row);
  } catch (err) { hata(res, err); }
});

router.post('/calismalar/:id/hesapla', async (req, res) => {
  try {
    const out = await withTransaction(pool, (client) => calisma.hesapla(client, Number(req.params.id), { userCode: reqUserCode(req) }));
    const run = (await pool.query(`SELECT * FROM hr_payroll_runs WHERE id=$1`, [req.params.id])).rows[0];
    const { param_snapshot, ...rest } = run;
    res.json({ ...rest, line_count: out.employee_count, atlanan: out.skipped, uyarilar: out.warnings, bekleyen_ek_kalem: out.bekleyen_ek_kalem });
  } catch (err) {
    if (err.code === 'PUANTAJ_ONAYLANMADI') {
      await calisma.puantajBekliyorIsaretle(pool, Number(req.params.id), { userCode: reqUserCode(req), adet: err.detay?.toplam }).catch(() => null);
    }
    hata(res, err);
  }
});

const aksiyon = (fn) => async (req, res) => {
  try {
    const out = await withTransaction(pool, (client) => fn(client, Number(req.params.id), { userCode: reqUserCode(req), ...(req.body || {}) }));
    res.json(out);
  } catch (err) { hata(res, err); }
};
router.post('/calismalar/:id/kontrol-gonder', aksiyon(calisma.kontrolGonder));
router.post('/calismalar/:id/onayla', aksiyon(calisma.onayla));
router.post('/calismalar/:id/geri-al', aksiyon(calisma.geriAl));
router.post('/calismalar/:id/kesinlestir', aksiyon(calisma.kesinlestir));
router.post('/calismalar/:id/iptal', aksiyon(calisma.iptal));
router.post('/calismalar/:id/odeme-listesi', aksiyon((c, id, o) => calisma.odemeListesiOlustur(c, id, { userCode: o.userCode, izinVerEksikIban: o.eksik_iban_izin === true })));
router.post('/calismalar/:id/odeme-tamamla', aksiyon((c, id, o) => calisma.odemeTamamla(c, id, { userCode: o.userCode, paymentIds: o.payment_ids || null })));
router.post('/calismalar/:id/muhasebelestir', aksiyon(calisma.muhasebelestir));
router.post('/calismalar/:id/fark-bordrosu', aksiyon(calisma.farkBordrosuAc));
router.post('/calismalar/:id/ileri-etki', aksiyon(calisma.ileriEtkiUygula));

registerIdCrud(router, pool, {
  path: '/calismalar', table: 'hr_payroll_runs', notFound: 'Bordro çalışması bulunamadı.',
  updatable: ['description'], skipGet: true,
  canDelete: async (row) => {
    if (row.status !== 'Hazirlaniyor' || row.journal_entry_id) return `Yalnızca hazırlanıyor durumundaki çalışma silinebilir (${row.status}); iptal kullanın.`;
    return true;
  },
});

module.exports = router;
