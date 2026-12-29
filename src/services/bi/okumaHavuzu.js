'use strict';

/**
 * Rapor sorguları için ayrı havuz. Mümkünse BI_DATABASE_URL (salt okunur rol);
 * yoksa aynı bağlantı, oturum READ ONLY + statement_timeout.
 */
const { Pool } = require('pg');
const { buildPoolConfig } = require('../../utils/dbConfig');

let pool = null;

function timeoutMs() {
  const n = Number(process.env.BI_STATEMENT_TIMEOUT_MS || 15000);
  return Number.isFinite(n) && n > 0 ? Math.min(n, 120000) : 15000;
}

function getBiPool() {
  if (pool) return pool;
  const env = { ...process.env };
  if (env.BI_DATABASE_URL) env.DATABASE_URL = env.BI_DATABASE_URL;
  const cfg = buildPoolConfig(env);
  cfg.max = Number(process.env.BI_POOL_MAX || 4);
  pool = new Pool(cfg);
  pool.on('connect', (client) => {
    const ms = timeoutMs();
    client.query(`SET default_transaction_read_only = on`)
      .then(() => client.query(`SET statement_timeout = ${Number(ms)}`))
      .catch(() => {});
  });
  pool.on('error', (err) => {
    console.error('[bi] okuma havuzu:', err.message);
  });
  return pool;
}

async function biQuery(sql, params) {
  const client = await getBiPool().connect();
  try {
    await client.query('BEGIN READ ONLY');
    await client.query(`SET LOCAL statement_timeout = ${timeoutMs()}`);
    const r = await client.query(sql, params);
    await client.query('COMMIT');
    return r;
  } catch (err) {
    try { await client.query('ROLLBACK'); } catch (_) { /* ignore */ }
    if (err && (err.code === '57014' || /statement timeout/i.test(err.message))) {
      const e = new Error('Rapor sorgusu süre sınırını aştı.');
      e.status = 400;
      e.kod = 'BI_SORGU_SURE';
      throw e;
    }
    throw err;
  } finally {
    client.release();
  }
}

async function biPoolKapat() {
  if (!pool) return;
  const p = pool;
  pool = null;
  await p.end();
}

module.exports = { getBiPool, biQuery, biPoolKapat, timeoutMs };
