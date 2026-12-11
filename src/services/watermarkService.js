'use strict';

const { PDFDocument, rgb, degrees } = require('pdf-lib');

function fillTemplate(template, vars) {
  return String(template || '{{firma}} {{dokuman_no}} {{kullanici}} {{tarih}}')
    .replaceAll('{{kullanici}}', vars.kullanici || '')
    .replaceAll('{{tarih}}', vars.tarih || '')
    .replaceAll('{{dokuman_no}}', vars.dokuman_no || '')
    .replaceAll('{{firma}}', vars.firma || '');
}

async function applyWatermark(buffer, template, vars) {
  const pdf = await PDFDocument.load(buffer, { ignoreEncryption: true });
  const text = fillTemplate(template, vars).slice(0, 120);
  for (const page of pdf.getPages()) {
    const { width, height } = page.getSize();
    page.drawText(text, {
      x: width * 0.12,
      y: height * 0.45,
      size: 18,
      rotate: degrees(30),
      color: rgb(0.65, 0.65, 0.65),
      opacity: 0.35,
    });
  }
  return Buffer.from(await pdf.save());
}

module.exports = { applyWatermark, fillTemplate };
