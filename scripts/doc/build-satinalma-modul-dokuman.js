#!/usr/bin/env node
/**
 * Satınalma alan sözlüğü. Durum açıklaması ekrana göredir.
 * Kapak metni düz UTF-8 Türkçe üretilir.
 */
const fs = require('fs');
const path = require('path');
const pool = require('../../db');
const { extractScreens, fieldNote } = require('./ui-db-sozluk');

const ROOT = path.join(__dirname, '../..');
const OUT = path.join(ROOT, 'docs/satinalma/satinalma-alan-sozlugu.md');

function temiz(text) {
  return String(text || '')
    .replace(/\\[a-zA-Z]+/g, '')
    .replace(/[{}]/g, '')
    .trim();
}

async function main() {
  const source = fs.readFileSync(path.join(ROOT, 'public/app.js'), 'utf8');
  const screens = extractScreens(source).filter((s) => /satin-alma|mal-kabul|alis-|tedarikci|giris-kontrol|tahsilat|cari-kart/.test(s.id));
  const quoteCols = await pool.query(
    `SELECT table_name, column_name, data_type
     FROM information_schema.columns
     WHERE table_name IN ('purchase_quotations', 'purchase_quotation_lines')
     ORDER BY table_name, ordinal_position`,
  );
  const lines = [
    '# Satınalma modülü alan sözlüğü',
    '',
    temiz('Satınalma belgeleri, teklif karşılaştırması ve mal kabul akışı'),
    '',
  ];
  for (const s of screens) {
    lines.push(`## ${s.title}`, '');
    for (const f of s.fields) {
      const note = fieldNote(s.id, f.key) || f.purpose || f.label;
      lines.push(`- ${f.key}: ${temiz(note)}`);
    }
    lines.push('');
  }
  lines.push('## Satınalma Teklifleri kolonları', '');
  for (const c of quoteCols.rows) {
    lines.push(`- ${c.table_name}.${c.column_name}: ${c.data_type}`);
  }
  lines.push('');
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, lines.join('\n'));
  process.stdout.write(`${screens.length} ekran yazıldı: ${OUT}\n`);
  await pool.end();
}

if (require.main === module) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
