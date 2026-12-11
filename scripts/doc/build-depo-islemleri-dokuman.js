#!/usr/bin/env node
/**
 * Depo işlemleri dokümanı: şema kısıtları + ekran alanları → Markdown / HTML / PDF.
 */
const fs = require('fs');
const path = require('path');
const pool = require('../../db');

const ROOT = path.join(__dirname, '../..');
const OUT_DIR = path.join(ROOT, 'docs/depo');

const SCREENS = [
  { id: 'warehouses', title: 'Depolar', table: 'warehouses', section: 6 },
  { id: 'transfer-emirleri', title: 'Transfer Emirleri', table: 'transfer_orders', section: 6 },
  { id: 'sayim-belgeleri', title: 'Sayım Belgeleri', table: 'inventory_counts', section: 6 },
  { id: 'stok-depo', title: 'Depo Stok Bağları', table: 'item_warehouses', section: 6 },
  { id: 'mal-kabuller', title: 'Mal Kabuller', table: 'goods_receipts', section: 6 },
  { id: 'kk-emirleri-gkk', title: 'GKK Emirleri', table: 'qc_orders', section: 6 },
  { id: 'sevk-emirleri', title: 'Sevk Emirleri', table: 'shipment_orders', section: 6 },
  { id: 'irsaliye-yonetimi', title: 'Satış İrsaliyeleri', table: 'delivery_notes', section: 6 },
  { id: 'fason-sevkiyatlar', title: 'Fasona Malzeme Sevki', table: 'subcontract_shipments', section: 6 },
  { id: 'fason-teslimatlar', title: 'Fason Ürün Teslim Alma', table: 'subcontract_receipts', section: 6 },
];

const NUMERATOR_FIELDS = new Set([
  'document_no', 'order_no', 'receipt_no', 'delivery_note_no', 'shipment_no',
  'movement_no', 'inspection_no', 'reservation_no', 'receipt_no',
]);

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/×/g, '&times;')
    .replace(/Σ/g, 'SUM')
    .replace(/→/g, '-&gt;')
    .replace(/\$/g, '');
}

function plainFormula(value) {
  return String(value ?? '')
    .replace(/\$/g, '')
    .replace(/\\times/g, '×')
    .replace(/\\sum/g, 'Σ')
    .replace(/\\rightarrow/g, '→');
}

function purpose(screenId, field) {
  if (field.key === 'direction') return 'Kalite yönü: GKK giriş kalite, CKK çıkış kalite';
  if (field.key === 'scenario') return 'e-İrsaliye senaryosu: TEMELIRSALIYE';
  if (screenId === 'belge-tipleri' && field.key === 'affects_stock') return 'Belge tipinin stok hareketi üretip üretmediği';
  if (screenId === 'irsaliye-yonetimi' && (field.key === 'subtotal' || field.label === 'Mal tutarı' || field.label === 'Mal')) {
    return 'Mal tutarı (delivery_notes.subtotal)';
  }
  if (field.key === 'vat_mode') return 'KDV hesaplama biçimi: Haric veya Dahil';
  if (field.key === 'item_movement_id') return 'Belgeye bağlı stok hareketi kaydı';
  if (field.key === 'line_no') return 'Belge içindeki satır sırası';
  if (field.key === 'sample_no') return 'Kalite numune sırası';
  if (field.key === 'ship_postal_code') return 'Sevk adresinin posta kodu';
  if (field.key === 'delivery_term_code') return 'Teslim şekli kodu';
  if (field.key === 'withholding_code') return 'Tevkifat kodu';
  if (NUMERATOR_FIELDS.has(field.key) || ['order_no', 'document_no', 'delivery_note_no', 'shipment_no'].includes(field.key)) {
    return 'Belge numarası; numaratör serisinden üretilir';
  }
  if (field.key === 'item_code') return 'Stok kartı kodu';
  return field.label;
}

function extractFields(source, id) {
  const start = source.indexOf(`id: '${id}'`);
  if (start < 0) return [];
  const next = source.indexOf("\n        id: '", start + 10);
  const block = source.slice(start, next > start ? next : start + 9000);
  const fields = [];
  const seen = new Set();
  const re = /\{\s*key:\s*'([^']+)'\s*,\s*label:\s*'([^']+)'([^}]*)\}/g;
  let m;
  while ((m = re.exec(block))) {
    if (seen.has(m[1])) continue;
    seen.add(m[1]);
    fields.push({ key: m[1], label: m[2], required: /required:\s*true/.test(m[3] || '') });
  }
  return fields;
}

async function main() {
  const source = fs.readFileSync(path.join(ROOT, 'public/app.js'), 'utf8');
  const constraints = await pool.query(
    `SELECT c.conrelid::regclass::text AS table_name, c.conname, pg_get_constraintdef(c.oid) AS def
     FROM pg_constraint c
     JOIN pg_class t ON t.oid = c.conrelid
     WHERE t.relname = ANY($1)
     ORDER BY 1, 2`,
    [SCREENS.map((s) => s.table)],
  );
  const columns = await pool.query(
    `SELECT table_name, column_name, data_type, is_nullable
     FROM information_schema.columns
     WHERE table_schema='public' AND table_name = ANY($1)
     ORDER BY table_name, ordinal_position`,
    [SCREENS.map((s) => s.table)],
  );

  const shots = {};
  try {
    const puppeteer = require('puppeteer-core');
    const chrome = ['/usr/local/bin/google-chrome', '/usr/bin/google-chrome', '/usr/bin/chromium'].find((p) => fs.existsSync(p));
    if (chrome) {
      const browser = await puppeteer.launch({ executablePath: chrome, args: ['--no-sandbox'] });
      const page = await browser.newPage();
      await page.setViewport({ width: 1400, height: 900 });
      for (const s of SCREENS.filter((x) => x.id === 'sayim-belgeleri' || x.id === 'stok-depo')) {
        await page.goto(`http://127.0.0.1:3000/#${s.id}`, { waitUntil: 'networkidle0', timeout: 20000 }).catch(() => null);
        const file = path.join(OUT_DIR, `${s.id}.png`);
        fs.mkdirSync(OUT_DIR, { recursive: true });
        await page.screenshot({ path: file, fullPage: true });
        shots[s.id] = `${s.id}.png`;
      }
      await browser.close();
    }
  } catch (err) {
    console.warn('Ekran görüntüsü alınamadı:', err.message);
  }

  const md = [];
  md.push('# KTB ERP Depo İşlemleri');
  md.push('');
  md.push(plainFormula('Bakiye = önceki bakiye + (miktar × yön). Toplam Σ satır miktarıdır. Akış: Mal kabul → GKK → Hammadde.'));
  md.push('');
  md.push('## 6. Depo işlemleri ekranları');
  md.push('');
  for (const s of SCREENS.filter((x) => x.section === 6)) {
    md.push(`### ${s.title}`);
    md.push('');
    md.push(`Ekran kimliği: \`${s.id}\`. Tablo: \`${s.table}\`.`);
    md.push('');
    if (shots[s.id]) md.push(`![${s.title} ekran görüntüsü](${shots[s.id]})`);
    md.push('');
    md.push('| Alan | Açıklama | Zorunlu |');
    md.push('| --- | --- | --- |');
    for (const f of extractFields(source, s.id)) {
      if (s.id === 'sevk-emirleri' && ['delivery_note_no', 'delivery_note_type', 'scenario', 'mailbox_alias'].includes(f.key)) continue;
      md.push(`| ${String(f.label).replace(/\|/g, '\\|')} | ${String(purpose(s.id, f)).replace(/\|/g, '\\|')} | ${f.required ? 'Evet' : 'Hayır'} |`);
    }
    md.push('');
    md.push('| Kolon | Tip | NULL |');
    md.push('| --- | --- | --- |');
    for (const c of columns.rows.filter((x) => x.table_name === s.table)) {
      md.push(`| ${c.column_name} | ${c.data_type} | ${c.is_nullable} |`);
    }
    md.push('');
    md.push('| Kısıt | Tanım |');
    md.push('| --- | --- |');
    for (const c of constraints.rows.filter((x) => x.table_name === s.table)) {
      md.push(`| ${c.conname} | ${plainFormula(c.def)} |`);
    }
    md.push('');
  }

  const html = [];
  html.push('<!DOCTYPE html><html lang="tr"><head><meta charset="utf-8"><title>KTB ERP Depo İşlemleri</title>');
  html.push('<style>body{font-family:"DejaVu Sans",Inter,sans-serif;margin:24px}table{border-collapse:collapse;width:100%;margin:8px 0 18px}th,td{border:1px solid #d0d7de;padding:4px 6px;font-size:12px;text-align:left}img{max-width:100%;border:1px solid #d0d7de}</style>');
  html.push('</head><body>');
  html.push('<h1>KTB ERP Depo İşlemleri</h1>');
  html.push(`<p>${escapeHtml(plainFormula('Bakiye = önceki bakiye + (miktar × yön). Toplam Σ satır miktarıdır. Akış: Mal kabul → GKK → Hammadde.'))}</p>`);
  html.push('<h2>6. Depo işlemleri ekranları</h2>');
  for (const s of SCREENS.filter((x) => x.section === 6)) {
    html.push(`<h3>${escapeHtml(s.title)}</h3>`);
    html.push(`<p>Ekran kimliği: ${escapeHtml(s.id)}. Tablo: ${escapeHtml(s.table)}.</p>`);
    if (shots[s.id]) html.push(`<img alt="${escapeHtml(s.title)} ekran görüntüsü" src="${escapeHtml(shots[s.id])}">`);
    html.push('<table><thead><tr><th>Alan</th><th>Açıklama</th><th>Zorunlu</th></tr></thead><tbody>');
    for (const f of extractFields(source, s.id)) {
      if (s.id === 'sevk-emirleri' && ['delivery_note_no', 'delivery_note_type', 'scenario', 'mailbox_alias'].includes(f.key)) continue;
      html.push(`<tr><td>${escapeHtml(f.label)}</td><td>${escapeHtml(purpose(s.id, f))}</td><td>${f.required ? 'Evet' : 'Hayır'}</td></tr>`);
    }
    html.push('</tbody></table>');
    html.push('<table><thead><tr><th>Kolon</th><th>Tip</th><th>NULL</th></tr></thead><tbody>');
    for (const c of columns.rows.filter((x) => x.table_name === s.table)) {
      html.push(`<tr><td>${escapeHtml(c.column_name)}</td><td>${escapeHtml(c.data_type)}</td><td>${escapeHtml(c.is_nullable)}</td></tr>`);
    }
    html.push('</tbody></table>');
    html.push('<table><thead><tr><th>Kısıt</th><th>Tanım</th></tr></thead><tbody>');
    for (const c of constraints.rows.filter((x) => x.table_name === s.table)) {
      html.push(`<tr><td>${escapeHtml(c.conname)}</td><td>${escapeHtml(plainFormula(c.def))}</td></tr>`);
    }
    html.push('</tbody></table>');
  }
  html.push('</body></html>');

  fs.mkdirSync(OUT_DIR, { recursive: true });
  const mdPath = path.join(OUT_DIR, 'KTB_ERP_Depo_Islemleri_Tam_Dokuman.md');
  const htmlPath = path.join(OUT_DIR, 'KTB_ERP_Depo_Islemleri_Tam_Dokuman.html');
  const pdfPath = path.join(OUT_DIR, 'KTB_ERP_Depo_Islemleri_Tam_Dokuman.pdf');
  fs.writeFileSync(mdPath, `${md.join('\n')}\n`);
  fs.writeFileSync(htmlPath, html.join('\n'));

  const puppeteer = require('puppeteer-core');
  const chrome = ['/usr/local/bin/google-chrome', '/usr/bin/google-chrome', '/usr/bin/chromium'].find((p) => fs.existsSync(p));
  if (chrome) {
    const browser = await puppeteer.launch({ executablePath: chrome, args: ['--no-sandbox'] });
    const page = await browser.newPage();
    await page.goto(`file://${htmlPath}`, { waitUntil: 'networkidle0' });
    await page.pdf({ path: pdfPath, format: 'A4', printBackground: true });
    await browser.close();
  }
  console.log('Depo işlemleri dokümanı yazıldı');
  await pool.end();
}

main().catch(async (err) => {
  console.error(err);
  try { await pool.end(); } catch (_) { /* kapanış */ }
  process.exit(1);
});
