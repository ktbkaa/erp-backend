'use strict';

/**
 * MARVEL ek veri betikleri için ortak bağlam ve yardımcılar.
 * Tarihler 17 haftalık (≈4 ay) pencereye yayılır: 17.08.2026 → 13.12.2026.
 */
const pool = require('../../db');
const { api, log } = require('./marvel-common');

const START = '2026-08-17';
const END = '2026-12-13';

function addDays(iso, days) {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function dayDiff(a, b) {
  return Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86400000);
}

/** İş günü (hafta içi) tarihi: ofset gün sonrasını bulur, hafta sonuna denk gelirse pazartesiye kaydırır. */
function workday(iso) {
  const d = new Date(`${iso}T12:00:00Z`);
  const wd = d.getUTCDay();
  if (wd === 6) d.setUTCDate(d.getUTCDate() + 2);
  if (wd === 0) d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

function ts(iso, hhmm = '09:00') {
  return `${iso}T${hhmm}:00+03:00`;
}

/** Deterministik sahte rastgele (tekrarlanabilir veri için). */
function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function pick(arr, r) {
  return arr[Math.floor(r() * arr.length) % arr.length];
}

const stats = { ok: 0, fail: 0, errors: [] };

async function step(label, fn) {
  try {
    const out = await fn();
    stats.ok += 1;
    return out;
  } catch (err) {
    stats.fail += 1;
    stats.errors.push({ adim: label, hata: err.message });
    log(`  ✗ ${label}: ${err.message}`);
    return null;
  }
}

async function loadContext() {
  const firma = (await pool.query(`SELECT * FROM companies WHERE company_code='MARVEL'`)).rows[0];
  if (!firma) throw new Error('MARVEL firması yok. Önce npm run demo:marvel çalıştırın.');
  const plant = (await pool.query(`SELECT * FROM plants WHERE company_id=$1 ORDER BY id LIMIT 1`, [firma.id])).rows[0];
  const whRows = (await pool.query(`SELECT * FROM warehouses WHERE company_id=$1 ORDER BY id`, [firma.id])).rows;
  const wh = Object.fromEntries(whRows.map((w) => [w.warehouse_code.replace(/^MARVEL-/, '').toLowerCase().replace(/-/g, '_'), w]));
  const items = Object.fromEntries((await pool.query(`SELECT * FROM items WHERE company_id=$1`, [firma.id])).rows.map((i) => [i.item_code, i]));
  const partners = (await pool.query(`SELECT * FROM partners WHERE company_id=$1 ORDER BY id`, [firma.id])).rows;
  const users = Object.fromEntries((await pool.query(`SELECT id, user_code FROM users WHERE user_code LIKE 'marvel.%' OR user_code='owner'`)).rows.map((u) => [u.user_code, u]));
  const employees = (await pool.query(
    `SELECT e.id, e.employee_no, e.first_name, e.last_name, d.department_name
       FROM hr_employees e LEFT JOIN hr_departments d ON d.id = e.department_id
      WHERE e.company_id=$1 ORDER BY e.id`,
    [firma.id],
  )).rows;
  const wcs = (await pool.query(
    `SELECT wc.* FROM work_centers wc WHERE wc.plant_id IN (SELECT id FROM plants WHERE company_id=$1) ORDER BY wc.id`,
    [firma.id],
  )).rows;
  return { firma, plant, wh, items, partners, users, employees, wcs, db: pool };
}

function post(ctx, path, body, user = 'owner') {
  return api('POST', path, body, ctx.firma.id, user);
}
function put(ctx, path, body, user = 'owner') {
  return api('PUT', path, body, ctx.firma.id, user);
}
function get(ctx, path, user = 'owner') {
  return api('GET', path, null, ctx.firma.id, user);
}

function rows(data) {
  if (Array.isArray(data)) return data;
  if (Array.isArray(data?.kayitlar)) return data.kayitlar;
  if (Array.isArray(data?.rows)) return data.rows;
  return [];
}

module.exports = {
  START,
  END,
  addDays,
  dayDiff,
  workday,
  ts,
  rng,
  pick,
  step,
  stats,
  loadContext,
  post,
  put,
  get,
  rows,
  log,
  pool,
};
