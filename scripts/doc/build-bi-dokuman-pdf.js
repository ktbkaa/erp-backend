#!/usr/bin/env node
'use strict';
/** docs/bi/README.md içeriğinden teslim PDF’i üretir. Gizli değer yazılmaz. */
const fs = require('fs');
const path = require('path');
const PDFDocument = require('pdfkit');

const ROOT = path.join(__dirname, '../..');
const MD = path.join(ROOT, 'docs/bi/README.md');
const OUT = process.argv[2] || path.join(ROOT, 'docs/bi/BI_ALTYAPI.pdf');

function main() {
  const md = fs.readFileSync(MD, 'utf8');
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  const doc = new PDFDocument({ margin: 48, size: 'A4' });
  const stream = fs.createWriteStream(OUT);
  doc.pipe(stream);
  doc.fontSize(16).text('KTB ERP — BI altyapı kılavuzu', { underline: false });
  doc.moveDown(0.5);
  doc.fontSize(9).fillColor('#444').text('Rapor tasarım aracı bu sözleşmeye bağlanır. Ham SQL ve gizli değer yoktur.');
  doc.moveDown();
  doc.fillColor('#000').fontSize(10);
  for (const line of md.split('\n')) {
    if (line.startsWith('# ')) {
      doc.moveDown(0.4).fontSize(14).text(line.slice(2));
      doc.fontSize(10);
    } else if (line.startsWith('## ')) {
      doc.moveDown(0.35).fontSize(12).text(line.slice(3));
      doc.fontSize(10);
    } else if (line.startsWith('### ')) {
      doc.moveDown(0.25).fontSize(11).text(line.slice(4));
      doc.fontSize(10);
    } else if (line.startsWith('```')) {
      continue;
    } else {
      doc.text(line || ' ', { width: 500 });
    }
  }
  doc.end();
  stream.on('finish', () => console.log(OUT));
}

main();
