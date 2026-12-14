'use strict';

/**
 * Mevzuat parametre bağlamı: tarih aralıklı değerler + gelir vergisi tarifesi.
 * Kodda sabit oran yoktur; eksik parametre sessizce varsayılana düşmez, hata verir.
 */

function toDate(d) {
  if (!d) return null;
  if (d instanceof Date) return d.toISOString().slice(0, 10);
  return String(d).slice(0, 10);
}

function makeParamContext({ setId = null, setCode = 'MEM', countryCode = 'TR', values = {}, rows = null, brackets = [], meta = {} } = {}) {
  const list = [];
  if (rows) {
    for (const r of rows) {
      list.push({
        key: r.param_key || r.key,
        value: r.param_value != null ? Number(r.param_value) : Number(r.value),
        valid_from: toDate(r.valid_from),
        valid_to: toDate(r.valid_to),
        source_ref: r.source_ref || null,
        verified_at: toDate(r.verified_at),
        value_text: r.value_text || null,
      });
    }
  }
  for (const [k, v] of Object.entries(values)) list.push({ key: k, value: Number(v), valid_from: null, valid_to: null });

  const byKey = new Map();
  for (const r of list) {
    if (!byKey.has(r.key)) byKey.set(r.key, []);
    byKey.get(r.key).push(r);
  }
  for (const arr of byKey.values()) {
    arr.sort((a, b) => String(b.valid_from || '0000').localeCompare(String(a.valid_from || '0000')));
  }

  const sortedBrackets = [...brackets]
    .map((b) => ({
      line_no: Number(b.line_no),
      up_to_amount: b.up_to_amount == null ? null : Number(b.up_to_amount),
      rate: Number(b.rate),
      fixed_amount: b.fixed_amount == null ? 0 : Number(b.fixed_amount),
    }))
    .sort((a, b) => a.line_no - b.line_no);

  function pick(key, onDate) {
    const arr = byKey.get(key);
    if (!arr) return null;
    const d = toDate(onDate);
    for (const r of arr) {
      if (d) {
        if (r.valid_from && r.valid_from > d) continue;
        if (r.valid_to && r.valid_to < d) continue;
      }
      return r;
    }
    return null;
  }

  const ctx = {
    setId,
    setCode,
    countryCode,
    meta,
    brackets: sortedBrackets,
    has(key, onDate) {
      return pick(key, onDate) != null;
    },
    value(key, onDate, { required = true, fallback = undefined } = {}) {
      const r = pick(key, onDate);
      if (r) return r.value;
      if (fallback !== undefined) return fallback;
      if (required) {
        const err = new Error(`Bordro parametresi bulunamadı: ${key}${onDate ? ` (${toDate(onDate)})` : ''} — parametre seti ${setCode}`);
        err.status = 422;
        err.code = 'PARAM_YOK';
        throw err;
      }
      return null;
    },
    snapshot(onDate) {
      const out = {};
      for (const [k, arr] of byKey.entries()) {
        out[k] = arr.map((r) => ({ value: r.value, valid_from: r.valid_from, valid_to: r.valid_to, source_ref: r.source_ref, verified_at: r.verified_at }));
      }
      return { set_id: setId, set_code: setCode, country_code: countryCode, on_date: toDate(onDate), values: out, brackets: sortedBrackets };
    },
  };
  return ctx;
}

async function loadParamContext(db, { countryCode = 'TR', onDate, paramSetId = null }) {
  let set;
  if (paramSetId) {
    set = (await db.query(`SELECT * FROM hr_payroll_param_sets WHERE id=$1`, [paramSetId])).rows[0];
  } else {
    const d = toDate(onDate) || new Date().toISOString().slice(0, 10);
    set = (await db.query(
      `SELECT s.* FROM hr_payroll_param_sets s
       WHERE s.country_code=$1 AND s.is_active=TRUE
         AND COALESCE(s.status,'Onayli')='Onayli'
         AND s.effective_from <= $2::date AND (s.effective_to IS NULL OR s.effective_to >= $2::date)
         AND EXISTS (SELECT 1 FROM hr_payroll_param_values v WHERE v.param_set_id=s.id)
       ORDER BY s.effective_from DESC, s.id DESC LIMIT 1`,
      [countryCode, d],
    )).rows[0];
  }
  if (!set) {
    const err = new Error(`${countryCode} için ${toDate(onDate)} tarihinde geçerli, onaylı ve dolu bir bordro parametre seti yok.`);
    err.status = 422;
    err.code = 'PARAM_SETI_YOK';
    throw err;
  }
  const vals = await db.query(
    `SELECT param_key, param_value, value_text, valid_from, valid_to, source_ref, source_url, verified_at, verification_status
     FROM hr_payroll_param_values WHERE param_set_id=$1`,
    [set.id],
  );
  const br = await db.query(
    `SELECT line_no, up_to_amount, rate, fixed_amount FROM hr_payroll_tax_brackets WHERE param_set_id=$1 ORDER BY line_no`,
    [set.id],
  );
  return makeParamContext({
    setId: set.id,
    setCode: set.set_code,
    countryCode: set.country_code,
    rows: vals.rows,
    brackets: br.rows,
    meta: { effective_from: toDate(set.effective_from), effective_to: toDate(set.effective_to), source_url: set.source_url, source_note: set.source_note },
  });
}

module.exports = { makeParamContext, loadParamContext, toDate };
