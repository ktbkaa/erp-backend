const crypto = require('crypto');
const pool = require('../../db');
const { currentRequest } = require('../infra/istekBaglami');
const { analyzeTrace, classifyError, tableFromSql } = require('./traceAnaliz');
const { auditYaz } = require('./auditService');
const { isAdminUser } = require('../utils/yetki');

const SENSITIVE = /(password|parola|sifre|token|secret|authorization|api[_-]?key|refresh|cookie|session|tckn|kimlik)/i;
const SLOW_SQL_MS = 500;
const SLOW_REQ_MS = 2000;
const RETENTION_DAYS = Number(process.env.TRACE_RETENTION_DAYS || 90);

const rawQuery = pool.query.bind(pool);
const rawConnect = pool.connect.bind(pool);

const activeByUser = new Map();
const seqByTrace = new Map();
const queue = [];
const pendingRecords = [];
let flushTimer = null;
let installed = false;
let writing = false;

function maskScalar(key, value) {
  if (value == null) return value;
  if (SENSITIVE.test(String(key || ''))) return '***';
  if (typeof value === 'string') {
    if (SENSITIVE.test(value) && value.length > 12) return '***';
    if (value.includes('@') && /email|mail/i.test(String(key || ''))) {
      return value.replace(/^(.).*(@.*)$/, '$1***$2');
    }
    if (/phone|telefon|gsm/i.test(String(key || ''))) return `***${value.slice(-2)}`;
  }
  return value;
}

function maskParams(sql, params) {
  if (params == null) return null;
  const sensitiveSql = SENSITIVE.test(String(sql || ''));
  const walk = (value, key) => {
    if (Array.isArray(value)) return value.map((v, i) => walk(v, sensitiveSql ? 'password' : String(i)));
    if (value && typeof value === 'object') {
      const out = {};
      for (const [k, v] of Object.entries(value)) out[k] = walk(v, k);
      return out;
    }
    return maskScalar(key, value);
  };
  try {
    return JSON.stringify(walk(params, sensitiveSql ? 'password' : 'p')).slice(0, 2000);
  } catch (_) {
    return null;
  }
}

function sqlCommand(sql) {
  const m = String(sql || '').trim().match(/^([a-z]+)/i);
  return m ? m[1].toUpperCase() : null;
}

function callerName() {
  const stack = String(new Error().stack || '').split('\n').slice(3, 8).join(' | ');
  const m = stack.match(/src\/services\/([A-Za-z0-9_]+)/);
  return m ? m[1] : null;
}

function scheduleFlush() {
  if (flushTimer) return;
  flushTimer = setTimeout(() => {
    flushTimer = null;
    flushQueue().catch(() => {});
  }, 200);
  if (flushTimer.unref) flushTimer.unref();
}

async function flushQueue() {
  if (pendingRecords.length) {
    const wait = pendingRecords.splice(0, pendingRecords.length);
    await Promise.allSettled(wait);
  }
  if (writing) {
    await new Promise((resolve) => setTimeout(resolve, 30));
    if (writing) await new Promise((resolve) => setTimeout(resolve, 80));
  }
  if (writing || !queue.length) return;
  writing = true;
  const batch = queue.splice(0, 80);
  try {
    for (const ev of batch) {
      const ins = await rawQuery(
        `INSERT INTO trace_events
          (trace_id, seq_no, event_at, event_type, severity, user_action, module_name, screen_id,
           http_method, endpoint, controller_name, service_name, sql_text, sql_params, sql_command,
           sql_duration_ms, row_count, duration_ms, http_status, error_code, error_message, stack_trace,
           tx_state, correlation_id, request_id, table_name, is_slow, detail_json)
         VALUES ($1,$2,COALESCE($3, now()),$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27,$28::jsonb)
         ON CONFLICT (trace_id, seq_no) DO NOTHING
         RETURNING id`,
        [
          ev.trace_id, ev.seq_no, ev.event_at || null, ev.event_type, ev.severity || 'bilgi',
          ev.user_action || null, ev.module_name || null, ev.screen_id || null,
          ev.http_method || null, ev.endpoint || null, ev.controller_name || null, ev.service_name || null,
          ev.sql_text || null, ev.sql_params || null, ev.sql_command || null,
          ev.sql_duration_ms ?? null, ev.row_count ?? null, ev.duration_ms ?? null,
          ev.http_status ?? null, ev.error_code || null, ev.error_message || null, ev.stack_trace || null,
          ev.tx_state || null, ev.correlation_id || null, ev.request_id || null, ev.table_name || null,
          Boolean(ev.is_slow), JSON.stringify(ev.detail_json || {}),
        ],
      );
      const isErr = ev.severity === 'hata' || ev.severity === 'kritik' || ev.error_code || Number(ev.http_status) >= 400;
      if (isErr && ins.rows[0]) {
        await rawQuery(
          `INSERT INTO trace_errors (trace_id, event_id, error_code, severity, message, correlation_id)
           VALUES ($1,$2,$3,$4,$5,$6)`,
          [ev.trace_id, ins.rows[0].id, ev.error_code || null, ev.severity || 'hata', ev.error_message || null, ev.correlation_id || null],
        );
      }
    }
    const ids = [...new Set(batch.map((e) => e.trace_id))];
    for (const id of ids) {
      await rawQuery(
        `UPDATE trace_sessions SET
           event_count = (SELECT COUNT(*) FROM trace_events WHERE trace_id=$1),
           error_count = (SELECT COUNT(*) FROM trace_events WHERE trace_id=$1 AND (severity IN ('hata','kritik') OR error_code IS NOT NULL OR http_status >= 400)),
           critical_count = (SELECT COUNT(*) FROM trace_events WHERE trace_id=$1 AND severity='kritik')
         WHERE id=$1`,
        [id],
      );
    }
  } catch (_) {
    // Trace yazımı ana işlemi durdurmaz.
  } finally {
    writing = false;
    if (queue.length) scheduleFlush();
  }
}

async function activeTrace(userId) {
  if (!userId) return null;
  if (activeByUser.has(userId)) return activeByUser.get(userId);
  try {
    const r = await rawQuery(
      `SELECT * FROM trace_sessions WHERE user_id=$1 AND status='AKTIF' ORDER BY id DESC LIMIT 1`,
      [userId],
    );
    const row = r.rows[0] || null;
    activeByUser.set(userId, row);
    if (row && !seqByTrace.has(row.id)) {
      const mx = await rawQuery(`SELECT COALESCE(MAX(seq_no),0)::int AS n FROM trace_events WHERE trace_id=$1`, [row.id]);
      seqByTrace.set(row.id, mx.rows[0].n);
    }
    return row;
  } catch (_) {
    return null;
  }
}

function enqueue(trace, partial) {
  if (!trace) return;
  const seq = (seqByTrace.get(trace.id) || 0) + 1;
  seqByTrace.set(trace.id, seq);
  queue.push({ trace_id: trace.id, seq_no: seq, event_at: new Date().toISOString(), ...partial });
  if (queue.length >= 40) flushQueue().catch(() => {});
  else scheduleFlush();
}

async function recordForCurrent(partial) {
  try {
    const ctx = currentRequest();
    if (!ctx?.userId) return;
    if (partial.endpoint && String(partial.endpoint).startsWith('/trace')) return;
    const trace = await activeTrace(ctx.userId);
    if (!trace) return;
    const sinif = partial.detail_json?.olay_sinifi || ctx.olaySinifi || null;
    enqueue(trace, {
      screen_id: ctx.screenId || null,
      module_name: ctx.moduleName || null,
      correlation_id: ctx.correlationId || ctx.requestId || null,
      request_id: ctx.requestId || null,
      http_method: partial.http_method || ctx.httpMethod || null,
      endpoint: partial.endpoint || ctx.endpoint || null,
      ...partial,
      detail_json: { ...(partial.detail_json || {}), ...(sinif ? { olay_sinifi: sinif } : {}) },
    });
  } catch (_) { /* izleme ana akışı bozmaz */ }
}

function recordSql(sql, params, started, err, result) {
  const text = String(sql || '');
  if (/trace_(events|sessions|errors|analyses|review_logs)/i.test(text)) return;
  const ms = Number(process.hrtime.bigint() - started) / 1e6;
  const cmd = sqlCommand(text);
  const tx = cmd === 'BEGIN' ? 'BEGIN' : cmd === 'COMMIT' ? 'COMMIT' : cmd === 'ROLLBACK' ? 'ROLLBACK' : null;
  const classified = err ? classifyError({ error_code: err.code, message: err.message }) : null;
  const slow = ms >= SLOW_SQL_MS;
  const ctx = currentRequest() || {};
  pendingRecords.push(recordForCurrent({
    event_type: tx ? `TX_${tx}` : 'SQL',
    severity: err ? classified.onem : slow ? 'uyari' : 'bilgi',
    user_action: tx ? `Transaction ${tx}` : `${cmd || 'SQL'} sorgusu`,
    detail_json: { olay_sinifi: ctx.olaySinifi || 'sql' },
    service_name: callerName(),
    sql_text: text.slice(0, 4000),
    sql_params: maskParams(text, params),
    sql_command: cmd,
    sql_duration_ms: Math.round(ms * 100) / 100,
    duration_ms: Math.round(ms * 100) / 100,
    row_count: result?.rowCount ?? null,
    error_code: err?.code || null,
    error_message: err ? String(err.message || '').slice(0, 500) : null,
    stack_trace: err?.stack ? String(err.stack).slice(0, 2000) : null,
    tx_state: tx,
    table_name: tableFromSql(text),
    is_slow: slow,
  }).catch(() => {}));
}

function wrapQuery(orig) {
  return function tracedQuery(...args) {
    const started = process.hrtime.bigint();
    const sql = typeof args[0] === 'string' ? args[0] : args[0]?.text;
    const params = typeof args[0] === 'string' ? args[1] : args[0]?.values;
    const last = args[args.length - 1];
    if (typeof last === 'function') {
      args[args.length - 1] = function onDone(err, result) {
        recordSql(sql, params, started, err, result);
        return last(err, result);
      };
      return orig.apply(this, args);
    }
    let pending;
    try {
      pending = orig.apply(this, args);
    } catch (err) {
      recordSql(sql, params, started, err, null);
      throw err;
    }
    if (pending && typeof pending.then === 'function') {
      return pending.then(
        (result) => {
          recordSql(sql, params, started, null, result);
          return result;
        },
        (err) => {
          recordSql(sql, params, started, err, null);
          throw err;
        },
      );
    }
    return pending;
  };
}

function installSqlTrace() {
  if (installed) return;
  installed = true;
  pool.query = wrapQuery(rawQuery);
  pool.connect = function tracedConnect(...args) {
    const last = args[args.length - 1];
    const attach = (client) => {
      if (client && !client.__traceWrapped) {
        client.__traceWrapped = true;
        client.query = wrapQuery(client.query.bind(client));
      }
      return client;
    };
    if (typeof last === 'function') {
      args[args.length - 1] = (err, client, release) => {
        if (!err) attach(client);
        last(err, client, release);
      };
      return rawConnect(...args);
    }
    return Promise.resolve(rawConnect(...args)).then(attach);
  };
}

function traceNo() {
  const d = new Date();
  const ymd = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
  return `TRC-${ymd}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
}

async function startTrace({ user, sessionId, companyId, plantId, actor, targetUserId }) {
  const userId = targetUserId || user.id;
  const existing = await rawQuery(
    `SELECT id, trace_no FROM trace_sessions WHERE user_id=$1 AND status='AKTIF' LIMIT 1`,
    [userId],
  );
  if (existing.rows[0]) {
    const err = new Error(`Bu kullanıcı için açık bir trace var (${existing.rows[0].trace_no}). Önce onu durdurun.`);
    err.status = 409;
    err.code = 'TRACE_AKTIF';
    throw err;
  }
  let row;
  for (let i = 0; i < 5; i += 1) {
    try {
      const ins = await rawQuery(
        `INSERT INTO trace_sessions
          (trace_no, user_id, session_id, company_id, plant_id, status, started_by)
         VALUES ($1,$2,$3,$4,$5,'AKTIF',$6)
         RETURNING *`,
        [traceNo(), userId, sessionId || null, companyId || null, plantId || null, actor || user.user_code],
      );
      row = ins.rows[0];
      break;
    } catch (err) {
      if (err.code === '23505' && i < 4) continue;
      if (err.code === '23505') {
        const e = new Error('Bu kullanıcı için açık bir trace var. Önce onu durdurun.');
        e.status = 409;
        e.code = 'TRACE_AKTIF';
        throw e;
      }
      throw err;
    }
  }
  activeByUser.set(userId, row);
  seqByTrace.set(row.id, 0);
  enqueue(row, {
    event_type: 'UI',
    user_action: 'Trace başlatıldı',
    severity: 'bilgi',
    detail_json: { trace_no: row.trace_no },
  });
  await flushQueue();
  return row;
}

async function persistAnalysis(traceId) {
  const events = await rawQuery(`SELECT * FROM trace_events WHERE trace_id=$1 ORDER BY seq_no`, [traceId]);
  const analysis = analyzeTrace(events.rows);
  await rawQuery(`DELETE FROM trace_analyses WHERE trace_id=$1`, [traceId]);
  await rawQuery(
    `INSERT INTO trace_analyses
      (trace_id, summary_text, module_name, screen_id, error_at, technical_text, probable_cause,
       user_impact, completed, tx_outcome, suggestion, root_error_code, analysis_json)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13::jsonb)`,
    [
      traceId, analysis.summary_text, analysis.module_name, analysis.screen_id, analysis.error_at,
      analysis.technical_text, analysis.probable_cause, analysis.user_impact, analysis.completed,
      analysis.tx_outcome, analysis.suggestion, analysis.root_error_code, JSON.stringify(analysis.analysis_json),
    ],
  );
  const roots = analysis.analysis_json.zincirler || [];
  for (const z of roots) {
    await rawQuery(
      `UPDATE trace_errors SET is_root=TRUE WHERE trace_id=$1 AND event_id IN (
         SELECT id FROM trace_events WHERE trace_id=$1 AND seq_no=$2
       )`,
      [traceId, z.root_seq],
    );
  }
  await rawQuery(
    `UPDATE trace_sessions SET result_text=$2, error_count=$3, critical_count=$4 WHERE id=$1`,
    [traceId, analysis.completed ? 'BASARILI' : 'HATALI', analysis.error_count, analysis.critical_count],
  );
  return analysis;
}

async function stopTrace(trace, actor) {
  await flushQueue();
  const upd = await rawQuery(
    `UPDATE trace_sessions
     SET status='TAMAMLANDI', ended_at=now(), stopped_by=$2
     WHERE id=$1 AND status='AKTIF'
     RETURNING *`,
    [trace.id, actor || null],
  );
  const row = upd.rows[0] || trace;
  activeByUser.set(trace.user_id, null);
  enqueue(row, { event_type: 'UI', user_action: 'Trace durduruldu', severity: 'bilgi' });
  await flushQueue();
  await persistAnalysis(row.id);
  const fresh = await rawQuery(`SELECT * FROM trace_sessions WHERE id=$1`, [row.id]);
  return fresh.rows[0];
}

async function archiveOld() {
  try {
    await rawQuery(
      `UPDATE trace_sessions
       SET status='ARSIV', archived_at=now()
       WHERE status='TAMAMLANDI' AND ended_at < now() - ($1::int * interval '1 day')`,
      [RETENTION_DAYS],
    );
    await rawQuery(
      `DELETE FROM trace_events
       WHERE trace_id IN (
         SELECT id FROM trace_sessions
         WHERE status='ARSIV' AND archived_at < now() - interval '90 days'
       )`,
    );
  } catch (_) { /* saklama bakımı ana işlemi durdurmaz */ }
}

async function listTraces(filter, scope) {
  await flushQueue();
  await archiveOld();
  const where = ['1=1'];
  const params = [];
  const add = (sql, val) => {
    params.push(val);
    where.push(sql.replace('?', `$${params.length}`));
  };
  if (scope.ownUserId) add('s.user_id = ?', scope.ownUserId);
  if (Array.isArray(scope.companyIds)) {
    params.push(scope.companyIds);
    where.push(`(s.company_id IS NULL OR s.company_id = ANY($${params.length}::int[]))`);
  }
  if (filter.trace_no) add('s.trace_no ILIKE ?', `%${filter.trace_no}%`);
  if (filter.kullanici) add('(u.username ILIKE ? OR u.user_code ILIKE ?)', `%${filter.kullanici}%`);
  if (filter.kullanici) {
    // second placeholder for OR
    params.push(`%${filter.kullanici}%`);
    where[where.length - 1] = `(u.username ILIKE $${params.length - 1} OR u.user_code ILIKE $${params.length})`;
  }
  if (filter.firma) add('c.company_name ILIKE ?', `%${filter.firma}%`);
  if (filter.is_yeri) add('p.plant_name ILIKE ?', `%${filter.is_yeri}%`);
  if (filter.status) add('s.status = ?', filter.status);
  if (filter.baslangic) add('s.started_at >= ?::timestamptz', filter.baslangic);
  if (filter.baslangic_max) add('s.started_at <= ?::timestamptz', filter.baslangic_max);
  if (filter.hatali === '1' || filter.hatali === 'true') where.push('s.error_count > 0');
  if (filter.kritik === '1' || filter.kritik === 'true') where.push('s.critical_count > 0');
  if (filter.arsiv !== '1') where.push(`s.status <> 'ARSIV'`);
  const limit = Math.min(200, Math.max(1, Number(filter.limit) || 100));
  const offset = Math.max(0, Number(filter.offset) || 0);
  params.push(limit, offset);
  const r = await rawQuery(
    `SELECT s.id, s.trace_no, u.username, u.user_code, u.first_name, u.last_name,
            c.company_name AS firma, p.plant_name AS is_yeri,
            s.started_at, s.ended_at, s.status, s.event_count, s.error_count, s.critical_count,
            s.result_text, s.user_id, s.company_id,
            CASE WHEN s.ended_at IS NULL THEN EXTRACT(EPOCH FROM (now() - s.started_at))
                 ELSE EXTRACT(EPOCH FROM (s.ended_at - s.started_at)) END::int AS sure_sn
     FROM trace_sessions s
     JOIN users u ON u.id = s.user_id
     LEFT JOIN companies c ON c.id = s.company_id
     LEFT JOIN plants p ON p.id = s.plant_id
     WHERE ${where.join(' AND ')}
     ORDER BY s.started_at DESC
     LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params,
  );
  return r.rows.map((row) => ({
    ...row,
    ad_soyad: [row.first_name, row.last_name].filter(Boolean).join(' '),
    sure: `${Math.floor((row.sure_sn || 0) / 60)} dk ${(row.sure_sn || 0) % 60} sn`,
    sonuc: row.result_text,
  }));
}

function canSeeTechnical(user, trace) {
  return isAdminUser(user) || Number(user?.id) === Number(trace.user_id);
}

function hideTechnical(row, allowed) {
  if (allowed) return row;
  return {
    ...row,
    sql_text: null,
    sql_params: null,
    stack_trace: null,
  };
}

async function loadTrace(id) {
  const r = await rawQuery(`SELECT * FROM trace_sessions WHERE id=$1`, [id]);
  return r.rows[0] || null;
}

async function listEvents(traceId, query, technical) {
  await flushQueue();
  const where = ['trace_id=$1'];
  const params = [traceId];
  if (query.tur) {
    params.push(query.tur);
    where.push(`event_type = $${params.length}`);
  }
  if (query.grup === 'kullanici') where.push(`event_type = 'UI'`);
  if (query.grup === 'api') where.push(`event_type = 'API'`);
  if (query.grup === 'backend') where.push(`event_type IN ('SERVICE','API')`);
  if (query.grup === 'sql') where.push(`event_type = 'SQL'`);
  if (query.grup === 'uyari') where.push(`severity = 'uyari'`);
  if (query.grup === 'hata') {
    where.push(`(severity IN ('hata','kritik') OR error_code IS NOT NULL OR http_status >= 400)`);
  }
  if (query.grup === 'kritik') where.push(`severity = 'kritik'`);
  if (query.grup === 'yavas') where.push(`is_slow = TRUE`);
  if (query.grup === 'sayfa') {
    where.push(`(
      COALESCE(detail_json->>'olay_sinifi','') = 'sayfa'
      OR event_type = 'SAYFA'
      OR user_action ILIKE 'Ekran açma%'
      OR user_action ILIKE 'Ekran kapatma%'
      OR user_action ILIKE 'Sayfa %'
    )`);
  }
  if (query.grup === 'islem') {
    where.push(`(
      COALESCE(detail_json->>'olay_sinifi','') = 'islem'
      OR event_type IN ('HATA','API','SERVICE')
      OR user_action ILIKE 'İşlem%'
      OR user_action ILIKE 'Buton:%'
      OR severity IN ('hata','kritik')
      OR http_status >= 400
    ) AND COALESCE(detail_json->>'olay_sinifi','') <> 'sayfa'
      AND COALESCE(detail_json->>'olay_sinifi','') <> 'arka_plan'
      AND event_type <> 'SAYFA'`);
  }
  const limit = Math.min(200, Math.max(1, Number(query.limit) || 50));
  const page = Math.max(1, Number(query.page) || 1);
  const offset = (page - 1) * limit;
  const count = await rawQuery(`SELECT COUNT(*)::int AS n FROM trace_events WHERE ${where.join(' AND ')}`, params);
  params.push(limit, offset);
  const r = await rawQuery(
    `SELECT * FROM trace_events WHERE ${where.join(' AND ')} ORDER BY seq_no LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params,
  );
  return {
    toplam: count.rows[0].n,
    page,
    limit,
    kayitlar: r.rows.map((row) => hideTechnical({
      ...row,
      olay_sinifi: row.detail_json?.olay_sinifi || null,
    }, technical)),
  };
}

function olaySinifiOf(ev) {
  if (ev.detail_json?.olay_sinifi) return ev.detail_json.olay_sinifi;
  if (ev.event_type === 'SAYFA' || /^Ekran |^Sayfa /.test(String(ev.user_action || ''))) return 'sayfa';
  if (ev.event_type === 'HATA' || Number(ev.http_status) >= 400 || ev.severity === 'hata' || ev.severity === 'kritik') return 'islem';
  if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(String(ev.http_method || '').toUpperCase())) return 'islem';
  if (ev.event_type === 'SQL' || String(ev.event_type || '').startsWith('TX_')) return ev.detail_json?.olay_sinifi || 'sql';
  return 'islem';
}

function senaryoSatiri(ev) {
  const saat = ev.event_at ? new Date(ev.event_at).toISOString() : '';
  const sinif = olaySinifiOf(ev);
  const parca = [
    `${ev.seq_no}.`,
    saat,
    `[${sinif}]`,
    ev.event_type || '',
    ev.user_action || '',
  ];
  if (ev.http_method || ev.endpoint) parca.push(`${ev.http_method || ''} ${ev.endpoint || ''}`.trim());
  if (ev.http_status != null) parca.push(`HTTP ${ev.http_status}`);
  if (ev.sql_command) parca.push(ev.sql_command);
  if (ev.error_code || ev.error_message) {
    parca.push(`HATA ${ev.error_code || ''} ${ev.error_message || ''}`.trim());
  }
  return parca.filter(Boolean).join(' ');
}

async function buildSenaryo(traceId, technical) {
  await flushQueue();
  const events = await rawQuery(
    `SELECT * FROM trace_events WHERE trace_id=$1 ORDER BY seq_no`,
    [traceId],
  );
  const adimlar = events.rows.map((row) => {
    const hidden = hideTechnical(row, technical);
    return {
      seq_no: hidden.seq_no,
      event_at: hidden.event_at,
      olay_sinifi: olaySinifiOf(hidden),
      event_type: hidden.event_type,
      user_action: hidden.user_action,
      http_method: hidden.http_method,
      endpoint: hidden.endpoint,
      http_status: hidden.http_status,
      error_code: hidden.error_code,
      error_message: hidden.error_message,
      satir: senaryoSatiri(hidden),
    };
  });
  return {
    olay_sayisi: adimlar.length,
    adimlar,
    script: adimlar.map((a) => a.satir).join('\n'),
  };
}

async function reviewLog(traceId, actor, action) {
  await rawQuery(
    `INSERT INTO trace_review_logs (trace_id, actor_user_code, action) VALUES ($1,$2,$3)`,
    [traceId, actor || null, action],
  );
  await auditYaz(pool, {
    tablo: 'trace_sessions',
    kayitId: traceId,
    action,
    kullaniciKodu: actor || null,
  });
}

installSqlTrace();

module.exports = {
  installSqlTrace,
  startTrace,
  stopTrace,
  activeTrace,
  recordForCurrent,
  flushQueue,
  listTraces,
  listEvents,
  buildSenaryo,
  loadTrace,
  persistAnalysis,
  canSeeTechnical,
  reviewLog,
  maskParams,
  archiveOld,
  rawQuery,
  RETENTION_DAYS,
};
