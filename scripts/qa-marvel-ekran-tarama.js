'use strict';

/**
 * MARVEL ekran taraması: menüdeki her ekranı tarayıcıda açar, listedeki ilk kaydı incele modunda açar,
 * boş liste, API hatası ve konsol hatalarını toplar; ekran görüntüsü alır.
 *
 *   node scripts/qa-marvel-ekran-tarama.js [--out=docs/metal-marvel/evidence/tarama] [--ekran=id1,id2] [--gorsel=1]
 */
const fs = require('fs');
const path = require('path');
const puppeteer = require('puppeteer-core');

function argVal(name, def) {
  const a = process.argv.find((x) => x.startsWith(`--${name}=`));
  return a ? a.slice(name.length + 3) : def;
}

const BASE = process.env.ERP_BASE_URL || 'http://127.0.0.1:3000';
const OUT = argVal('out', path.join(__dirname, '..', 'docs', 'metal-marvel', 'evidence', 'tarama'));
const ONLY = (argVal('ekran', '') || '').split(',').filter(Boolean);
const GORSEL = argVal('gorsel', '1') !== '0';
const FIRMA = Number(argVal('firma', 8));
const CHROME = process.env.CHROME_PATH || '/usr/bin/google-chrome';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  fs.mkdirSync(path.join(OUT, 'liste'), { recursive: true });
  fs.mkdirSync(path.join(OUT, 'form'), { recursive: true });
  const browser = await puppeteer.launch({ executablePath: CHROME, args: ['--no-sandbox'] });
  const page = await browser.newPage();
  await page.setViewport({ width: 1440, height: 900 });
  let current = null;
  const sonuc = {};
  const kayit = (id) => (sonuc[id] = sonuc[id] || { api_hata: [], detay_yok: [], konsol: [], sayfa_hata: [] });
  page.on('response', (res) => {
    if (!current || res.status() < 400) return;
    const url = res.url().replace(BASE, '');
    if (/favicon|\.map$/.test(url)) return;
    const satir = `${res.status()} ${res.request().method()} ${url.slice(0, 120)}`;
    // Rapor/özet ekranlarında ilk satır açıldığında kayıt-detay ucu olmaması beklenen durumdur (salt okunur liste).
    if (res.status() === 404 && res.request().method() === 'GET') kayit(current).detay_yok.push(satir);
    else kayit(current).api_hata.push(satir);
  });
  page.on('console', (msg) => { if (current && msg.type() === 'error' && !/Failed to load resource/.test(msg.text())) kayit(current).konsol.push(msg.text().slice(0, 160)); });
  page.on('pageerror', (err) => { if (current) kayit(current).sayfa_hata.push(String(err.message).slice(0, 200)); });

  await page.goto(`${BASE}/`, { waitUntil: 'networkidle2' });
  await page.evaluate((f) => localStorage.setItem('ktb_firma_id', String(f)), FIRMA);
  await page.reload({ waitUntil: 'networkidle2' });
  await sleep(1200);

  const ekranlar = await page.evaluate(() => {
    const menu = new Set();
    for (const m of MODULES) for (const sec of m.sections || []) for (const id of sec.screenIds || []) menu.add(id);
    const list = [];
    for (const m of MODULES) for (const s of m.screens || []) if (s && s.id && menu.has(s.id)) list.push({ id: s.id, baslik: s.title, modul: m.title, salt: Boolean(s.readOnly) });
    return list;
  });
  const hedef = ekranlar.filter((e) => !ONLY.length || ONLY.includes(e.id));
  console.log(`Taranacak ekran: ${hedef.length}`);

  for (const e of hedef) {
    current = e.id;
    const r = kayit(e.id);
    Object.assign(r, { modul: e.modul, baslik: e.baslik });
    try {
      await page.evaluate((id) => openScreen(id), e.id);
      await sleep(900);
      r.satir = await page.evaluate(() => document.querySelectorAll('#dataBody tr[data-id]').length);
      r.bos_mesaj = await page.evaluate(() => /Kayıt yok/i.test(document.querySelector('#dataBody')?.innerText || ''));
      r.toast = await page.evaluate(() => (document.querySelector('.toast.is-error, .toast-error, [role="alertdialog"]')?.innerText || '').slice(0, 120));
      if (GORSEL) await page.screenshot({ path: path.join(OUT, 'liste', `${e.id}.png`) });
      if (r.satir > 0) {
        const id = await page.evaluate(() => document.querySelector('#dataBody tr[data-id]')?.getAttribute('data-id'));
        if (id && e.id !== 'trace-izleme') {
          await page.evaluate((sid, rid) => openRecordById(sid, rid, 'incele'), e.id, id);
          await sleep(900);
          r.form_acildi = await page.evaluate(() => !document.querySelector('#viewForm')?.hidden);
          if (GORSEL) await page.screenshot({ path: path.join(OUT, 'form', `${e.id}.png`) });
        }
      }
    } catch (err) {
      r.istisna = String(err.message).slice(0, 200);
    }
    const hatali = r.api_hata.length || r.sayfa_hata.length || r.istisna;
    console.log(`${hatali ? '✗' : '✓'} ${e.id.padEnd(30)} satır=${r.satir ?? '-'} ${hatali ? JSON.stringify({ a: r.api_hata.slice(0, 2), p: r.sayfa_hata.slice(0, 1), i: r.istisna }) : ''}`);
  }
  await browser.close();
  fs.writeFileSync(path.join(OUT, 'tarama-ozet.json'), JSON.stringify({ firma: FIRMA, tarih: new Date().toISOString(), ekranlar: sonuc }, null, 2));
  const toplam = Object.keys(sonuc).length;
  const bos = Object.values(sonuc).filter((x) => x.satir === 0).length;
  const hatali = Object.values(sonuc).filter((x) => x.api_hata.length || x.sayfa_hata.length || x.istisna).length;
  console.log(`\nToplam ${toplam} ekran · boş liste ${bos} · hatalı ${hatali}`);
})().catch((e) => { console.error(e); process.exit(1); });
