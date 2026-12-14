'use strict';

/**
 * Basit Markdown → UTF-8 PDF dönüştürücü (başlık, paragraf, madde, tablo, kod bloğu).
 * Kullanım: node scripts/lib/mdToPdf.js <girdi.md> <cikti.pdf> "Başlık"
 */
const fs = require('fs');
const path = require('path');
const { createReport, WIDTH } = require('./raporPdf');

function stripInline(s) {
  return String(s)
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '$1 ($2)');
}

function parseTableRow(line) {
  return line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => stripInline(c.trim()));
}

async function mdToPdf(mdFile, outFile, title, kicker = 'KTB ERP') {
  const lines = fs.readFileSync(mdFile, 'utf8').split(/\r?\n/);
  const rep = createReport(title);
  let h1Seen = false;
  let i = 0;
  const first = lines.find((l) => l.startsWith('# '));
  rep.cover(kicker, stripInline((first || title).replace(/^#\s+/, '')), [
    `Kaynak: ${path.basename(mdFile)}`,
    `Üretim: ${new Date().toISOString().slice(0, 10)}`,
  ]);
  while (i < lines.length) {
    const line = lines[i];
    if (/^# /.test(line)) {
      i += 1;
      continue;
    }
    if (/^## /.test(line)) {
      rep.h1(stripInline(line.replace(/^##\s+/, '')));
      h1Seen = true;
      i += 1;
      continue;
    }
    if (/^### /.test(line)) {
      if (!h1Seen) {
        rep.h1(title);
        h1Seen = true;
      }
      rep.h2(stripInline(line.replace(/^###\s+/, '')));
      i += 1;
      continue;
    }
    if (/^#### /.test(line)) {
      rep.h3(stripInline(line.replace(/^####\s+/, '')));
      i += 1;
      continue;
    }
    if (/^\s*\|/.test(line) && i + 1 < lines.length && /^\s*\|[\s:|-]+\|\s*$/.test(lines[i + 1])) {
      const headers = parseTableRow(line);
      i += 2;
      const rows = [];
      while (i < lines.length && /^\s*\|/.test(lines[i])) {
        rows.push(parseTableRow(lines[i]));
        i += 1;
      }
      const n = headers.length;
      const longest = headers.map((h, c) => Math.max(h.length, ...rows.map((r) => String((r[c] || '')).length)));
      const total = longest.reduce((a, b) => a + Math.min(b, 60) + 4, 0);
      const widths = longest.map((l) => Math.max(34, Math.floor((WIDTH * (Math.min(l, 60) + 4)) / total)));
      const sum = widths.reduce((a, b) => a + b, 0);
      const scaled = widths.map((w) => (w * WIDTH) / sum);
      rep.table(headers, rows.map((r) => {
        const out = r.slice(0, n);
        while (out.length < n) out.push('');
        return out;
      }), scaled, { size: n > 6 ? 7 : 8 });
      continue;
    }
    if (/^```/.test(line)) {
      const buf = [];
      i += 1;
      while (i < lines.length && !/^```/.test(lines[i])) {
        buf.push(lines[i]);
        i += 1;
      }
      i += 1;
      rep.small(buf.join('\n'));
      continue;
    }
    if (/^\s*[-*]\s+/.test(line)) {
      const items = [];
      while (i < lines.length && /^\s*[-*]\s+/.test(lines[i])) {
        items.push(stripInline(lines[i].replace(/^\s*[-*]\s+/, '')));
        i += 1;
      }
      rep.bullets(items);
      continue;
    }
    if (/^\s*\d+\.\s+/.test(line)) {
      const items = [];
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
        items.push(stripInline(lines[i].replace(/^\s*(\d+)\.\s+/, '$1) ')));
        i += 1;
      }
      rep.bullets(items);
      continue;
    }
    if (/^>\s?/.test(line)) {
      rep.small(stripInline(line.replace(/^>\s?/, '')));
      i += 1;
      continue;
    }
    if (line.trim() === '') {
      i += 1;
      continue;
    }
    const para = [];
    while (i < lines.length && lines[i].trim() !== '' && !/^(#|\||>|```|\s*[-*]\s|\s*\d+\.\s)/.test(lines[i])) {
      para.push(lines[i].trim());
      i += 1;
    }
    if (!h1Seen) {
      rep.h1(title);
      h1Seen = true;
    }
    rep.p(stripInline(para.join(' ')));
  }
  await rep.finish([outFile], title);
  return outFile;
}

module.exports = { mdToPdf };

if (require.main === module) {
  const [, , inp, out, title] = process.argv;
  if (!inp || !out) {
    console.error('Kullanım: node scripts/lib/mdToPdf.js girdi.md cikti.pdf "Başlık"');
    process.exit(1);
  }
  mdToPdf(inp, out, title || path.basename(inp, '.md')).then((f) => console.log('PDF:', f));
}
