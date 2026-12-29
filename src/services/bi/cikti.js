'use strict';

const fs = require('fs');
const path = require('path');
const { biHata } = require('./hata');

const CIKTI_DIR = path.join(__dirname, '../../../uploads/bi-cikti');

function ciktiKlasoru() {
  fs.mkdirSync(CIKTI_DIR, { recursive: true });
  return CIKTI_DIR;
}

function xlsxLib() {
  return require('../../../public/vendor/xlsx.full.min.js');
}

function csvYaz(kolonlar, satirlar) {
  const ids = kolonlar.map((k) => k.id);
  const bas = kolonlar.map((k) => `"${String(k.ad || k.id).replace(/"/g, '""')}"`).join(',');
  const govde = satirlar.map((r) => ids.map((id) => {
    const v = r[id];
    if (v == null) return '';
    const s = String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  }).join(','));
  return `\uFEFF${[bas, ...govde].join('\n')}`;
}

function xlsxYaz(kolonlar, satirlar) {
  const XLSX = xlsxLib();
  const ids = kolonlar.map((k) => k.id);
  const aoa = [kolonlar.map((k) => k.ad || k.id), ...satirlar.map((r) => ids.map((id) => r[id]))];
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Rapor');
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
}

function playwrightChromium() {
  try {
    return require('playwright').chromium;
  } catch (_) {
    try {
      return require('@playwright/test').chromium;
    } catch (err) {
      return null;
    }
  }
}

function sistemChromeYolu() {
  const aday = [
    process.env.BI_CHROMIUM_PATH,
    process.env.CHROME_PATH,
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  ].filter(Boolean);
  return aday.find((p) => {
    try { return fs.existsSync(p); } catch (_) { return false; }
  }) || null;
}

function chromiumDurumu() {
  const chromium = playwrightChromium();
  if (!chromium) {
    return {
      hazir: false,
      kod: 'BI_CHROMIUM_YOK',
      mesaj: 'Playwright bulunamadı. Grafik PDF/PNG üretimi kapalı; sunucu çalışmaya devam eder.',
    };
  }
  try {
    const exe = chromium.executablePath();
    if (exe && fs.existsSync(exe)) return { hazir: true, chromium, launch: { headless: true } };
  } catch (_) { /* paket var, tarayıcı yok */ }
  const sistem = sistemChromeYolu();
  if (sistem) return { hazir: true, chromium, launch: { headless: true, executablePath: sistem } };
  return {
    hazir: false,
    kod: 'BI_CHROMIUM_YOK',
    mesaj: 'Grafik PDF/PNG için Chromium bulunamadı. Kurulum: npx playwright install chromium. Sunucu diğer özelliklerle çalışmaya devam eder.',
  };
}

function grafikHtml({ baslik, kolonlar, satirlar, grafikTuru }) {
  const echartsPath = path.join(__dirname, '../../../public/vendor/echarts.min.js');
  const echartsJs = fs.readFileSync(echartsPath, 'utf8');
  const boyut = kolonlar.find((k) => k.rol === 'boyut') || kolonlar[0];
  const olcu = kolonlar.find((k) => k.rol === 'olcu') || kolonlar[1] || kolonlar[0];
  const cats = satirlar.map((r) => String(r[boyut.id] ?? ''));
  const vals = satirlar.map((r) => Number(r[olcu.id]) || 0);
  const tur = grafikTuru === 'pasta' || grafikTuru === 'pie' ? 'pie' : (grafikTuru === 'cizgi' || grafikTuru === 'line' ? 'line' : 'bar');
  const option = tur === 'pie'
    ? { series: [{ type: 'pie', data: cats.map((c, i) => ({ name: c, value: vals[i] })) }] }
    : { xAxis: { type: 'category', data: cats }, yAxis: { type: 'value' }, series: [{ type: tur, data: vals }] };
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${escapeHtml(baslik || 'Rapor')}</title>
<style>body{font-family:sans-serif;margin:16px}#c{width:900px;height:480px}</style></head>
<body><h1>${escapeHtml(baslik || 'Rapor')}</h1><div id="c"></div>
<script>${echartsJs}</script>
<script>
  var chart = echarts.init(document.getElementById('c'));
  chart.setOption(${JSON.stringify(option)});
</script></body></html>`;
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

async function grafikCikti({ baslik, kolonlar, satirlar, grafikTuru, format }) {
  const durum = chromiumDurumu();
  if (!durum.hazir) throw biHata(503, durum.kod, durum.mesaj);
  const html = grafikHtml({ baslik, kolonlar, satirlar, grafikTuru });
  const browser = await durum.chromium.launch(durum.launch || { headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 960, height: 600 } });
    await page.setContent(html, { waitUntil: 'load' });
    await page.waitForTimeout(300);
    if (format === 'png') {
      return await page.screenshot({ type: 'png', fullPage: true });
    }
    return await page.pdf({ format: 'A4', printBackground: true, landscape: true });
  } finally {
    await browser.close();
  }
}

async function disaAktar({ format, sonuc, baslik, grafikTuru }) {
  const fmt = String(format || 'xlsx').toLowerCase();
  if (fmt === 'csv') {
    return { mime: 'text/csv; charset=utf-8', uzanti: 'csv', buffer: Buffer.from(csvYaz(sonuc.kolonlar, sonuc.satirlar), 'utf8') };
  }
  if (fmt === 'xlsx' || fmt === 'excel') {
    return { mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', uzanti: 'xlsx', buffer: xlsxYaz(sonuc.kolonlar, sonuc.satirlar) };
  }
  if (fmt === 'pdf' || fmt === 'png') {
    const buffer = await grafikCikti({
      baslik, kolonlar: sonuc.kolonlar, satirlar: sonuc.satirlar, grafikTuru, format: fmt,
    });
    return {
      mime: fmt === 'png' ? 'image/png' : 'application/pdf',
      uzanti: fmt,
      buffer,
    };
  }
  throw biHata(400, 'BI_FORMAT', 'Desteklenen çıktı: csv, xlsx, pdf, png.');
}

module.exports = { disaAktar, chromiumDurumu, csvYaz, xlsxYaz, ciktiKlasoru, xlsxLib };
