#!/usr/bin/env node
/**
 * Firma izolasyonu denetimi: her ekranın liste ucunu seçili firma ile çağırır; dönen satırlarda
 * başka firmaya ait company_id (veya sales_order_id / partner_id üzerinden başka firma) varsa raporlar.
 *
 *   node scripts/qa/firma-sizinti-denetimi.js [--firma=MARVEL]
 */
require('dotenv').config();
const path = require('path');
const { extractSpaModules } = require('../../tests/helpers/spaModules');
const pool = require('../../db');

const BASE = process.env.BASE_URL || `http://127.0.0.1:${process.env.PORT || 3000}`;
const arg = (n, d) => (process.argv.find((x) => x.startsWith(`--${n}=`)) || '').slice(n.length + 3) || d;
const FIRMA = arg('firma', 'MARVEL');

async function main() {
  const modules = extractSpaModules(path.join(__dirname, '../../public/app.js'));
  const screens = modules.flatMap((m) => m.screens || []).filter((s) => s.endpoint);
  const firma = (await pool.query(`SELECT id FROM companies WHERE company_code=$1`, [FIRMA])).rows[0];
  const soCompany = new Map((await pool.query(`SELECT id, company_id FROM sales_orders`)).rows.map((r) => [Number(r.id), r.company_id]));
  const pCompany = new Map((await pool.query(`SELECT id, company_id FROM partners`)).rows.map((r) => [Number(r.id), r.company_id]));
  const bulgular = [];
  const seen = new Set();
  for (const s of screens) {
    const ep = s.endpoint;
    if (seen.has(ep)) continue;
    seen.add(ep);
    let rows;
    try {
      const r = await fetch(`${BASE}${ep}`, { headers: { 'X-Firma-Id': String(firma.id), 'X-Kullanici-Kodu': 'owner' } });
      if (!r.ok) continue;
      const j = await r.json();
      rows = Array.isArray(j) ? j : (Array.isArray(j?.rows) ? j.rows : null);
    } catch {
      continue;
    }
    if (!rows) continue;
    const yabanci = [];
    for (const row of rows) {
      const cid = row.company_id ?? row.firma_id;
      if (cid != null && Number(cid) !== Number(firma.id)) { yabanci.push({ id: row.id, neden: `company_id=${cid}` }); continue; }
      if (row.sales_order_id && soCompany.get(Number(row.sales_order_id)) != null
          && Number(soCompany.get(Number(row.sales_order_id))) !== Number(firma.id)) {
        yabanci.push({ id: row.id, neden: `sales_order_id=${row.sales_order_id}` });
        continue;
      }
      if (row.partner_id && pCompany.get(Number(row.partner_id)) != null
          && Number(pCompany.get(Number(row.partner_id))) !== Number(firma.id)) {
        yabanci.push({ id: row.id, neden: `partner_id=${row.partner_id}` });
      }
    }
    if (yabanci.length) bulgular.push({ ekran: s.id, endpoint: ep, satir: rows.length, yabanci: yabanci.length, ornek: yabanci.slice(0, 3) });
  }
  console.log(JSON.stringify({ firma: FIRMA, taranan_uc: seen.size, sizinti: bulgular }, null, 2));
  await pool.end();
}

main().catch((e) => { console.error(e); process.exit(1); });
