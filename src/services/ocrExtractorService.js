'use strict';

async function extractText(buffer, mime, ext) {
  const kind = String(ext || '').toLowerCase().replace(/^\./, '');
  const type = String(mime || '').toLowerCase();
  try {
    if (kind === 'pdf' || type.includes('pdf')) {
      const { PDFParse } = require('pdf-parse');
      const parser = new PDFParse({ data: buffer });
      try {
        const parsed = await parser.getText();
        return { text: String(parsed.text || '').trim(), durum: 'TAMAM' };
      } finally {
        await parser.destroy().catch(() => null);
      }
    }
    if (kind === 'docx' || type.includes('wordprocessingml')) {
      const mammoth = require('mammoth');
      const parsed = await mammoth.extractRawText({ buffer });
      return { text: String(parsed.value || '').trim(), durum: 'TAMAM' };
    }
    if (['png', 'jpg', 'jpeg', 'webp', 'gif'].includes(kind) || type.startsWith('image/')) {
      const { createWorker } = require('tesseract.js');
      const worker = await createWorker('tur');
      try {
        const result = await worker.recognize(buffer);
        return { text: String(result.data?.text || '').trim(), durum: 'TAMAM' };
      } finally {
        await worker.terminate();
      }
    }
    if (kind === 'txt' || type.startsWith('text/')) {
      return { text: buffer.toString('utf8').slice(0, 20000), durum: 'TAMAM' };
    }
    return { text: '', durum: 'ATLANDI' };
  } catch (err) {
    return { text: '', durum: 'HATA', hata: err.message };
  }
}

module.exports = { extractText };
