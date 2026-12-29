'use strict';

const pool = require('../../../db');

const GIZLI = /iban|salary|maas|ucret|password|token|secret/i;

function temizIstek(istek) {
  if (!istek || typeof istek !== 'object') return null;
  const kopya = JSON.parse(JSON.stringify(istek));
  const gez = (o) => {
    if (!o || typeof o !== 'object') return;
    for (const k of Object.keys(o)) {
      if (GIZLI.test(k)) o[k] = '[gizli]';
      else gez(o[k]);
    }
  };
  gez(kopya);
  return kopya;
}

async function biDenetimYaz({
  companyId, userCode, action, datasetId, reportId, rowCount, durationMs, cacheHit, status, errorCode, istek,
}) {
  try {
    await pool.query(
      `INSERT INTO bi_query_audit
        (company_id, user_code, action, dataset_id, report_id, row_count, duration_ms, cache_hit, status, error_code, request_json)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb)`,
      [
        companyId || null,
        userCode || null,
        action,
        datasetId || null,
        reportId || null,
        rowCount == null ? null : rowCount,
        durationMs == null ? null : durationMs,
        !!cacheHit,
        status || 'ok',
        errorCode || null,
        JSON.stringify(temizIstek(istek)),
      ],
    );
  } catch (err) {
    console.error('[bi] denetim yazılamadı:', err.message);
  }
}

module.exports = { biDenetimYaz, temizIstek };
