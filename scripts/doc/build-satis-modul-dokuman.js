#!/usr/bin/env node
/**
 * Satış modülü alan sözlüğü. Ortak anahtar açıklamaları ekran bazlıdır.
 */
const fs = require('fs');
const path = require('path');
const { extractScreens, fieldNote, fieldColumn, normalizeNumericDefault } = require('./ui-db-sozluk');

const ROOT = path.join(__dirname, '../..');
const OUT = path.join(ROOT, 'docs/satis/satis-alan-sozlugu.md');

const FINDINGS = [
  { kod: 'B1', baslik: 'İade faturası tipi SatisIade olarak yazılır ve listede SatisIade,Iade ile görünür.' },
  { kod: 'B2', baslik: 'İade faturası invoice_category alanını SATIS_IADE veya ALIS_IADE olarak doldurur.' },
  { kod: 'B3', baslik: 'İade irsaliyesi is_return, return_source_id ve delivery_note_type=IADE alanlarını doldurur.' },
  { kod: 'B4', baslik: 'Tahsilat onayı faturayı kapatır ve dengeli yevmiye fişi keser.' },
];

function main() {
  const source = fs.readFileSync(path.join(ROOT, 'public/app.js'), 'utf8');
  const screens = extractScreens(source).filter((s) => /satis|fatura|irsaliye|teklif|siparis|tahsilat|cari-ekstre|firsat|fiyat|odeme-kosul|teslimat-kosul|sevk/.test(s.id));
  const lines = ['# Satış modülü alan sözlüğü', ''];
  lines.push('## Bulgular', '');
  for (const f of FINDINGS) lines.push(`- ${f.kod}: ${f.baslik}`);
  lines.push('');
  for (const s of screens) {
    lines.push(`## ${s.title}`, '');
    for (const f of s.fields) {
      const note = normalizeNumericDefault(fieldNote(s.id, f.key) || f.purpose || f.label);
      const kolon = fieldColumn(s.id, f.key);
      const guvenli = String(note).replace(/\|/g, '\\|');
      lines.push(kolon ? `- ${f.key}: ${guvenli} (${kolon})` : `- ${f.key}: ${guvenli}`);
    }
    lines.push('');
  }
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, lines.join('\n'));
  process.stdout.write(`${screens.length} ekran yazıldı: ${OUT}\n`);
}

if (require.main === module) main();

module.exports = { FINDINGS };
