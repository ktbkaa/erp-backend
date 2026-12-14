/**
 * Ekran yerleşim sözleşmesi: seçili ana ekranlar 3 pencere boyutunda açılır; üst üste binen alan, hayalet (hidden
 * ama görünen) kutu, taşan sayfa, çakışan üst bar, kırpılan etiket ve sekmesiz uzun sayfa bulunmamalıdır.
 * Chrome veya MARVEL verisi yoksa atlanır. Tam tarama: npm run qa:yerlesim
 */
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const net = require('net');
const { spawn, spawnSync } = require('child_process');

const CHROME = process.env.CHROME_PATH || '/usr/bin/google-chrome';
const EKRANLAR = [
  'bom-patlatma', 'mrp-calisma', 'cari-kartlari', 'stok-karti', 'satis-siparisleri', 'uretim-emirleri',
  'hr-bordro-calismalari', 'hr-bordro-donemleri', 'hr-puantaj-ozet', 'hr-bordro-pusula', 'fason-parametreleri', 'olcu-birimleri', 'finans-yaslandirma', 'kk-emirleri-gkk', 'mnt-is-emirleri', 'doc-dokumanlar',
];

function bosPort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); });
    s.on('error', reject);
  });
}

describe('Ekran yerleşim sözleşmesi', () => {
  let sunucu;
  let port;
  let atla = null;

  before(async () => {
    if (!fs.existsSync(CHROME)) { atla = 'Chrome yok'; return; }
    const pool = require('../db');
    const m = await pool.query(`SELECT 1 FROM companies c JOIN invoices i ON i.company_id=c.id WHERE c.company_code='MARVEL' LIMIT 1`);
    if (!m.rows[0]) { atla = 'MARVEL verisi yok'; return; }
    port = await bosPort();
    sunucu = spawn(process.execPath, ['index.js'], {
      cwd: path.join(__dirname, '..'),
      env: { ...process.env, PORT: String(port), HOST: '127.0.0.1', NODE_ENV: 'development' },
      stdio: 'ignore',
    });
    for (let i = 0; i < 40; i += 1) {
      try { const r = await fetch(`http://127.0.0.1:${port}/health`); if (r.ok) return; } catch (_) { /* henüz açılmadı */ }
      await new Promise((r) => setTimeout(r, 500));
    }
    atla = 'sunucu açılmadı';
  });

  after(() => { if (sunucu) sunucu.kill(); });

  async function tarayici() {
    const puppeteer = require('puppeteer-core');
    const browser = await puppeteer.launch({ executablePath: CHROME, args: ['--no-sandbox'] });
    const page = await browser.newPage();
    await page.setViewport({ width: 1440, height: 900 });
    await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'networkidle2' });
    const firma = (await require('../db').query(`SELECT id FROM companies WHERE company_code='MARVEL'`)).rows[0].id;
    await page.evaluate((f) => localStorage.setItem('ktb_firma_id', String(f)), firma);
    await page.reload({ waitUntil: 'networkidle2' });
    await new Promise((r) => setTimeout(r, 1000));
    return { browser, page };
  }

  it('BOM patlatma: Ağaç no tablodan seçilir, operatör kendiliğinden dolar, sunucuya bom_code gider', { timeout: 120000 }, async (t) => {
    if (atla) return t.skip(atla);
    const { browser, page } = await tarayici();
    try {
      const istekler = [];
      page.on('request', (r) => { if (/bom\/patlatma/.test(r.url())) istekler.push(r.url()); });
      await page.evaluate(() => openScreen('bom-patlatma'));
      await new Promise((r) => setTimeout(r, 1200));
      const once = await page.evaluate(() => document.querySelectorAll('#dataBody tr[data-id]').length);
      assert.ok(once > 0);
      // değer kutusu operatör seçilmeden de görünür
      assert.equal(await page.evaluate(() => Boolean(document.querySelector('[data-filter-key="bom_code"] .lookup-typeahead')?.offsetParent)), true);
      await page.click('[data-filter-key="bom_code"] .lookup-browse-btn');
      await new Promise((r) => setTimeout(r, 1200));
      assert.ok(await page.evaluate(() => document.querySelectorAll('.lookup-browser-dialog tbody tr').length) > 0, 'ağaç listesi açılmalı');
      await page.evaluate(() => {
        const tr = document.querySelector('.lookup-browser-dialog tbody tr');
        tr.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
      });
      await new Promise((r) => setTimeout(r, 700));
      assert.equal(await page.evaluate(() => document.querySelector('[data-filter-op="bom_code"]').value), 'esit');
      await page.click('#btnApplyFilter');
      await new Promise((r) => setTimeout(r, 1200));
      assert.ok(istekler.some((u) => /bom_code=/.test(u)), `sunucu isteği bom_code taşımalı: ${istekler.join(' ')}`);
      const sonra = await page.evaluate(() => document.querySelectorAll('#dataBody tr[data-id]').length);
      assert.ok(sonra > 0 && sonra < once, `süzgeç satırları daraltmalı (${once} → ${sonra})`);
    } finally {
      await browser.close();
    }
  });

  it('MRP Konsol: Parametreler / Kapsam / Sonuçlar ayrı sekmelerdir ve yalnız biri görünür', { timeout: 120000 }, async (t) => {
    if (atla) return t.skip(atla);
    const { browser, page } = await tarayici();
    try {
      await page.evaluate(() => openScreen('mrp-calisma'));
      await new Promise((r) => setTimeout(r, 900));
      await page.evaluate(() => openForm('workspace'));
      await new Promise((r) => setTimeout(r, 2500));
      const sekmeler = await page.evaluate(() => [...document.querySelectorAll('[data-mrp-ws-tab]')].map((b) => b.textContent.trim().split(' ')[0]));
      assert.deepEqual(sekmeler, ['Parametreler', 'Kapsam', 'Sonuçlar']);
      const gorunen = () => page.evaluate(() => [...document.querySelectorAll('[data-mrp-ws-panel]')].filter((p) => !p.hidden).map((p) => p.getAttribute('data-mrp-ws-panel')));
      assert.deepEqual(await gorunen(), ['param']);
      await page.click('[data-mrp-ws-tab="kapsam"]');
      assert.deepEqual(await gorunen(), ['kapsam']);
      await page.click('[data-mrp-ws-tab="sonuc"]');
      assert.deepEqual(await gorunen(), ['sonuc']);
    } finally {
      await browser.close();
    }
  });

  it('çok bölümlü form (Cari Kartı): bölümler sekme olur, her seferinde tek bölüm görünür', { timeout: 120000 }, async (t) => {
    if (atla) return t.skip(atla);
    const { browser, page } = await tarayici();
    try {
      await page.evaluate(() => openScreen('cari-kartlari'));
      await new Promise((r) => setTimeout(r, 900));
      const rid = await page.evaluate(() => document.querySelector('#dataBody tr[data-id]')?.getAttribute('data-id'));
      await page.evaluate((r) => openRecordById('cari-kartlari', r, 'incele'), rid);
      await new Promise((r) => setTimeout(r, 1300));
      const sekme = await page.evaluate(() => [...document.querySelectorAll('.erp-sec-tab')].map((b) => b.textContent.trim()));
      assert.ok(sekme.length >= 4, `bölüm sekmeleri bekleniyordu: ${sekme}`);
      const gorunen = await page.evaluate(() => [...document.querySelectorAll('.erp-balanced--sectabs > .erp-section')].filter((s) => !s.hidden).length);
      assert.equal(gorunen, 1);
    } finally {
      await browser.close();
    }
  });

  it('ana ekranlarda yerleşim kusuru yok (1440x900, 1024x700, 800x600)', { timeout: 280000 }, (t) => {
    if (atla) return t.skip(atla);
    const cikti = path.join(require('os').tmpdir(), `yerlesim-test-${process.pid}.json`);
    const r = spawnSync(process.execPath, [
      'scripts/qa-ekran-yerlesim.js', `--ekran=${EKRANLAR.join(',')}`, `--cikti=${cikti}`,
    ], { cwd: path.join(__dirname, '..'), env: { ...process.env, ERP_BASE_URL: `http://127.0.0.1:${port}` }, encoding: 'utf8', timeout: 270000 });
    let ozet = null;
    try { ozet = JSON.parse(fs.readFileSync(cikti, 'utf8')); } catch (_) { /* aşağıda hata verilir */ }
    assert.ok(ozet, `tarama çıktısı yok: ${r.stdout?.slice(-300)} ${r.stderr?.slice(-300)}`);
    const kusurlar = ozet.sonuc.filter((x) => x.bulgu.length).map((x) => `${x.ekran}/${x.mod}/${x.boyut}: ${JSON.stringify(x.bulgu.slice(0, 2))}`);
    assert.deepEqual(kusurlar, []);
    fs.rmSync(cikti, { force: true });
  });
});
