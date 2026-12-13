'use strict';

/**
 * UTF-8 PDF rapor yardımcıları (PDFKit + DejaVu Sans): kapak, içindekiler, başlıklar, tablo, görsel.
 */
const fs = require('fs');
const path = require('path');
const PDFDocument = require('pdfkit');

const FONT = '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf';
const FONT_BOLD = '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf';
const LEFT = 42;
const WIDTH = 511;

function createReport(title) {
  const doc = new PDFDocument({ size: 'A4', margin: 42, bufferPages: true, info: { Title: title, Author: 'KTB ERP' } });
  doc.registerFont('Body', FONT);
  doc.registerFont('Bold', FONT_BOLD);
  doc.font('Body');
  const toc = [];
  const state = { toc, tocPage: null };

  function ensure(need) {
    if (doc.y + need > 765) doc.addPage();
  }

  const api = {
    doc,
    cover(kicker, heading, lines) {
      doc.font('Bold').fontSize(11).fillColor('#5b6b7a').text(kicker);
      doc.moveDown(0.5);
      doc.font('Bold').fontSize(24).fillColor('#0b3d5c').text(heading);
      doc.moveDown(0.8);
      doc.font('Body').fontSize(11).fillColor('#334155');
      for (const line of lines) {
        doc.text(line);
        doc.moveDown(0.3);
      }
      doc.addPage();
      state.tocPage = doc.bufferedPageRange().count - 1;
    },
    h1(text) {
      doc.addPage();
      const pageIdx = doc.bufferedPageRange().count - 1;
      toc.push({ level: 1, text, page: pageIdx + 1 });
      doc.font('Bold').fontSize(16).fillColor('#0b3d5c').text(text, LEFT, doc.y, { width: WIDTH });
      doc.moveTo(LEFT, doc.y + 2).lineTo(LEFT + WIDTH, doc.y + 2).stroke('#c9d5e0');
      doc.moveDown(0.8);
      doc.font('Body').fontSize(10).fillColor('#1a2330');
    },
    h2(text) {
      ensure(40);
      const pageIdx = doc.bufferedPageRange().count - 1;
      toc.push({ level: 2, text, page: pageIdx + 1 });
      doc.moveDown(0.45);
      doc.font('Bold').fontSize(12.5).fillColor('#0b3d5c').text(text, LEFT, doc.y, { width: WIDTH });
      doc.moveDown(0.25);
      doc.font('Body').fontSize(10).fillColor('#1a2330');
    },
    h3(text) {
      ensure(28);
      doc.moveDown(0.3);
      doc.font('Bold').fontSize(10.5).fillColor('#1e4d6b').text(text, LEFT, doc.y, { width: WIDTH });
      doc.moveDown(0.15);
      doc.font('Body').fontSize(10).fillColor('#1a2330');
    },
    p(text) {
      doc.font('Body').fontSize(10).fillColor('#1a2330').text(text, LEFT, doc.y, { width: WIDTH });
      doc.moveDown(0.3);
    },
    small(text) {
      doc.font('Body').fontSize(8).fillColor('#64748b').text(text, LEFT, doc.y, { width: WIDTH });
      doc.moveDown(0.3);
    },
    bullets(items) {
      for (const item of items) {
        ensure(20);
        doc.font('Body').fontSize(10).fillColor('#1a2330').text(`•  ${item}`, LEFT + 8, doc.y, { width: WIDTH - 8 });
      }
      doc.moveDown(0.3);
    },
    table(headers, rows, widths, opts = {}) {
      const colW = widths || headers.map(() => WIDTH / headers.length);
      const size = opts.size || 8;
      const drawRow = (cells, bold, shade) => {
        doc.font(bold ? 'Bold' : 'Body').fontSize(size);
        const heights = cells.map((c, i) => doc.heightOfString(String(c ?? ''), { width: colW[i] - 8 }));
        const h = Math.max(14, ...heights) + 6;
        if (doc.y + h > 770) {
          doc.addPage();
          if (!bold && opts.repeatHeader !== false) drawRow(headers, true, true);
        }
        const y = doc.y;
        let x = LEFT;
        cells.forEach((c, i) => {
          if (shade) doc.rect(x, y, colW[i], h).fillAndStroke('#eef3f8', '#c9d5e0');
          else doc.rect(x, y, colW[i], h).stroke('#d5dee8');
          doc.font(bold ? 'Bold' : 'Body').fontSize(size).fillColor('#1a2330').text(String(c ?? ''), x + 4, y + 3, { width: colW[i] - 8 });
          x += colW[i];
        });
        doc.y = y + h;
        doc.x = LEFT;
      };
      drawRow(headers, true, true);
      for (const row of rows) drawRow(row, false, false);
      doc.moveDown(0.4);
      doc.x = LEFT;
    },
    shot(file, caption, opts = {}) {
      if (!file || !fs.existsSync(file)) return false;
      const maxH = opts.maxH || 300;
      ensure(maxH + 30);
      const y = doc.y;
      doc.image(file, LEFT, y, { fit: [WIDTH, maxH], align: 'center' });
      doc.rect(LEFT, y, WIDTH, maxH).stroke('#e2e8f0');
      doc.y = y + maxH + 4;
      doc.font('Body').fontSize(8).fillColor('#475569').text(caption, LEFT, doc.y, { width: WIDTH });
      doc.moveDown(0.4);
      doc.x = LEFT;
      return true;
    },
    async finish(outFiles, fileLabel) {
      const range = doc.bufferedPageRange();
      if (state.tocPage != null) {
        doc.switchToPage(state.tocPage);
        doc.x = LEFT;
        doc.y = 42;
        doc.font('Bold').fontSize(16).fillColor('#0b3d5c').text('İçindekiler', LEFT, 42);
        doc.moveDown(0.6);
        for (const e of toc) {
          if (doc.y > 770) break;
          const label = e.level === 1 ? e.text : `    ${e.text}`;
          doc.font(e.level === 1 ? 'Bold' : 'Body').fontSize(e.level === 1 ? 10 : 9).fillColor('#1a2330');
          const y = doc.y;
          doc.text(label, LEFT, y, { width: WIDTH - 40, lineBreak: false, ellipsis: true });
          doc.text(String(e.page), LEFT + WIDTH - 36, y, { width: 36, align: 'right', lineBreak: false });
          doc.y = y + (e.level === 1 ? 14 : 12);
        }
      }
      for (let i = 0; i < range.count; i += 1) {
        doc.switchToPage(i);
        const bottom = doc.page.margins.bottom;
        doc.page.margins.bottom = 0;
        doc.font('Body').fontSize(8).fillColor('#64748b')
          .text(`${fileLabel}  ·  ${i + 1} / ${range.count}`, LEFT, 812, { width: WIDTH, align: 'right', lineBreak: false });
        doc.page.margins.bottom = bottom;
      }
      for (const f of outFiles) fs.mkdirSync(path.dirname(f), { recursive: true });
      const first = outFiles[0];
      const stream = fs.createWriteStream(first);
      doc.pipe(stream);
      doc.end();
      await new Promise((resolve, reject) => {
        stream.on('finish', resolve);
        stream.on('error', reject);
      });
      for (const f of outFiles.slice(1)) fs.copyFileSync(first, f);
      return first;
    },
  };
  return api;
}

module.exports = { createReport, LEFT, WIDTH };
