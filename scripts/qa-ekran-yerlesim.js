'use strict';

/**
 * Ekran yerleşim denetimi: her menü ekranını (liste ve ilk kaydın formu) birkaç pencere boyutunda açar ve
 * görsel kusurları ölçer: üst üste binen alanlar/etiketler, görünür kalan [hidden] öğeler (hayalet kutu),
 * sayfa taşması, kırpılan etiket/başlık, değer kutusu olmayan süzgeç.
 *
 *   node scripts/qa-ekran-yerlesim.js [--ekran=id1,id2] [--boyut=1440x900,1024x700,800x600] [--firma=8] [--cikti=dosya.json] [--goruntu=klasor]
 * Önkoşul: sunucu ayakta ve MARVEL verisi yüklü. Çıkış kodu: kusur varsa 1.
 */
const fs = require('fs');
const path = require('path');
const puppeteer = require('puppeteer-core');

const arg = (a, d) => { const x = process.argv.find((y) => y.startsWith(`--${a}=`)); return x ? x.slice(a.length + 3) : d; };
const BASE = process.env.ERP_BASE_URL || 'http://127.0.0.1:3000';
const ONLY = (arg('ekran', '') || '').split(',').filter(Boolean);
const BOYUTLAR = arg('boyut', '1440x900,1024x700,800x600').split(',').map((s) => s.split('x').map(Number));
const FIRMA = Number(arg('firma', 8));
const CIKTI = arg('cikti', path.join(__dirname, '..', 'docs', 'metal-marvel', 'evidence', 'ekran-yerlesim.json'));
const GORUNTU = arg('goruntu', '');
const CHROME = process.env.CHROME_PATH || '/usr/bin/google-chrome';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Sayfa içinde çalışır; bulguların kısa listesini döndürür. */
function olc() {
  const bulgu = [];
  const gorunur = (el) => {
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) return false;
    const cs = getComputedStyle(el);
    if (!(cs.display !== 'none' && cs.visibility !== 'hidden' && parseFloat(cs.opacity || '1') > 0.05)) return false;
    // Kapalı <details> / content-visibility altındaki öğeler ekranda yoktur
    if (typeof el.checkVisibility === 'function' && !el.checkVisibility({ checkOpacity: false, checkVisibilityCSS: true, contentVisibilityAuto: true })) return false;
    return true;
  };
  // Kaydırma/kırpma kutusunun dışında kalan (kullanıcıya görünmeyen) öğeleri ele
  const kirpilmis = (el) => {
    const r = el.getBoundingClientRect();
    for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
      const cs = getComputedStyle(p);
      if (cs.overflowX === 'visible' && cs.overflowY === 'visible') continue;
      const pr = p.getBoundingClientRect();
      const x = Math.min(r.right, pr.right) - Math.max(r.left, pr.left);
      const y = Math.min(r.bottom, pr.bottom) - Math.max(r.top, pr.top);
      if (x < r.width * 0.5 || y < r.height * 0.5) return true;
    }
    return false;
  };
  const kok = document.querySelector('#viewForm:not([hidden])') || document.querySelector('#viewList:not([hidden])')
    || document.querySelector('main') || document.body;
  const ad = (el) => `${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ''}${el.className && typeof el.className === 'string' ? `.${el.className.trim().split(/\s+/).slice(0, 2).join('.')}` : ''}`;

  // 1) görünür kalan [hidden] öğeler
  for (const el of document.querySelectorAll('[hidden]')) {
    if (gorunur(el) && getComputedStyle(el).display !== 'none') bulgu.push({ tur: 'hayalet-hidden', el: ad(el) });
  }

  // 2) üst üste binen alanlar
  const adaylar = [...kok.querySelectorAll('input:not([type=hidden]):not([type=checkbox]):not([type=radio]), select, textarea, button, label')]
    .filter((e) => gorunur(e) && !kirpilmis(e) && !e.closest('.lookup-suggest') && !e.closest('[aria-hidden="true"]'));
  const kutular = adaylar.map((e) => ({ e, r: e.getBoundingClientRect() }));
  let sayac = 0;
  for (let i = 0; i < kutular.length && sayac < 12; i += 1) {
    for (let j = i + 1; j < kutular.length && sayac < 12; j += 1) {
      const a = kutular[i]; const b = kutular[j];
      if (a.e.contains(b.e) || b.e.contains(a.e)) continue;
      // Tarih alanındaki takvim düğmesi metin kutusunun içine bilinçli biner
      if (a.e.classList.contains('dmy-pick') || b.e.classList.contains('dmy-pick')) continue;
      // Bilgi (i) düğmesi etiket satırının sağ ucuna bilinçli biner
      if (a.e.classList.contains('field-info-btn') || b.e.classList.contains('field-info-btn')) continue;
      if (a.e.tagName === 'LABEL' && a.e.control === b.e) continue;
      if (b.e.tagName === 'LABEL' && b.e.control === a.e) continue;
      const x = Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left);
      const y = Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top);
      if (x <= 3 || y <= 3) continue;
      const alan = x * y;
      const kucuk = Math.min(a.r.width * a.r.height, b.r.width * b.r.height);
      if (kucuk > 0 && alan / kucuk > 0.25) {
        sayac += 1;
        const kr = (r) => `${Math.round(r.x)},${Math.round(r.y)},${Math.round(r.width)}x${Math.round(r.height)}`;
        bulgu.push({ tur: 'ust-uste', a: ad(a.e), b: ad(b.e), oran: Math.round((alan / kucuk) * 100) / 100, ra: kr(a.r), rb: kr(b.r), ta: (a.e.textContent || a.e.value || '').trim().slice(0, 16), tb: (b.e.textContent || b.e.value || '').trim().slice(0, 16) });
      }
    }
  }

  // 3) sayfa taşması (yatay)
  const de = document.documentElement;
  if (de.scrollWidth > de.clientWidth + 4) bulgu.push({ tur: 'sayfa-yatay-tasma', fark: de.scrollWidth - de.clientWidth });

  // 4) üst bar öğeleri çakışıyor mu
  const ust = ['.topbar', 'header'].map((s) => document.querySelector(s)).find(Boolean);
  if (ust) {
    const cocuklar = [...ust.querySelectorAll('h1, h2, .screen-title, .firma-picker, .company-picker, .user-chip, #homeSearchWrap, .home-search, #btnSettings')]
      .filter(gorunur).map((e) => ({ e, r: e.getBoundingClientRect() }));
    for (let i = 0; i < cocuklar.length; i += 1) {
      for (let j = i + 1; j < cocuklar.length; j += 1) {
        const a = cocuklar[i]; const b = cocuklar[j];
        if (a.e.contains(b.e) || b.e.contains(a.e)) continue;
        const x = Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left);
        const y = Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top);
        if (x > 4 && y > 4) bulgu.push({ tur: 'ust-bar-cakisma', a: ad(a.e), b: ad(b.e) });
      }
    }
  }

  // 5) kırpılan etiket (metin sığmıyor ve kesiliyor)
  let kirp = 0;
  for (const el of kok.querySelectorAll('.filter-field > label, .form-field > label, .field > label, label')) {
    if (kirp >= 6 || !gorunur(el)) continue;
    const cs = getComputedStyle(el);
    if (el.scrollWidth > el.clientWidth + 2 && (cs.overflow !== 'visible' || cs.textOverflow === 'ellipsis')) {
      kirp += 1;
      bulgu.push({ tur: 'etiket-kirpildi', metin: (el.textContent || '').trim().slice(0, 30), sw: el.scrollWidth, cw: el.clientWidth });
    }
  }

  // 6) süzgeçte operatör seçili değilken değer kutusu yok
  let bos = 0;
  for (const f of document.querySelectorAll('#filterGrid .filter-field')) {
    if (bos >= 6 || !gorunur(f)) continue;
    const vals = f.querySelector('.filter-values');
    if (vals && (getComputedStyle(vals).display === 'none' || !gorunur(vals))) {
      bos += 1;
      bulgu.push({ tur: 'suzgec-deger-kutusu-gizli', alan: f.getAttribute('data-filter-key') });
    }
  }
  // 7) çok başlıklı uzun tek sayfa: aynı kutuda ≥4 bölüm başlığı sekmesiz alt alta (bölüm sekmesi/ayrı sekme olması gerekir)
  const govde = document.querySelector('#viewForm:not([hidden]) .form-tab-body');
  if (govde && govde.scrollHeight > govde.clientHeight * 1.6) {
    const kutular2 = new Map();
    for (const t of govde.querySelectorAll('.erp-section-title, .mrp-section > summary')) {
      if (t.closest('[hidden]')) continue;
      const kap = t.closest('.erp-balanced, .mrp-console') || govde;
      kutular2.set(kap, (kutular2.get(kap) || 0) + 1);
    }
    for (const [kap, n] of kutular2) {
      if (n >= 4 && !kap.querySelector(':scope > .erp-sec-tabs, :scope > .mrp-sec-tabs')) {
        bulgu.push({ tur: 'uzun-tek-sayfa', baslik: n, oran: Math.round((govde.scrollHeight / govde.clientHeight) * 10) / 10 });
      }
    }
  }
  return bulgu;
}

(async () => {
  const browser = await puppeteer.launch({ executablePath: CHROME, args: ['--no-sandbox'] });
  const page = await browser.newPage();
  await page.setViewport({ width: BOYUTLAR[0][0], height: BOYUTLAR[0][1] });
  await page.goto(`${BASE}/`, { waitUntil: 'networkidle2' });
  await page.evaluate((f) => localStorage.setItem('ktb_firma_id', String(f)), FIRMA);
  await page.reload({ waitUntil: 'networkidle2' });
  await sleep(1200);

  const ekranlar = await page.evaluate(() => {
    const menu = new Set();
    for (const m of MODULES) for (const sec of m.sections || []) for (const id of sec.screenIds || []) menu.add(id);
    const list = [];
    for (const m of MODULES) for (const s of m.screens || []) if (s && s.id && menu.has(s.id)) list.push({ id: s.id, baslik: s.title, modul: m.title });
    return list;
  });
  const hedef = ekranlar.filter((e) => !ONLY.length || ONLY.includes(e.id));
  if (GORUNTU) fs.mkdirSync(GORUNTU, { recursive: true });
  const sonuc = [];
  console.log(`Ekran: ${hedef.length} · boyut: ${BOYUTLAR.map((b) => b.join('x')).join(', ')}`);

  for (const [w, h] of BOYUTLAR) {
    await page.setViewport({ width: w, height: h });
    for (const e of hedef) {
      for (const mod of ['liste', 'form']) {
        const kayit = { ekran: e.id, baslik: e.baslik, modul: e.modul, boyut: `${w}x${h}`, mod, bulgu: [] };
        try {
          await page.evaluate((id) => openScreen(id), e.id);
          await sleep(500);
          if (mod === 'form') {
            const rid = await page.evaluate(() => document.querySelector('#dataBody tr[data-id]')?.getAttribute('data-id'));
            if (!rid) continue;
            await page.evaluate((s, r) => openRecordById(s, r, 'incele'), e.id, rid);
            await sleep(650);
            if (await page.evaluate(() => document.querySelector('#viewForm')?.hidden)) continue;
          }
          kayit.bulgu = await page.evaluate(olc);
          if (GORUNTU && kayit.bulgu.length) await page.screenshot({ path: path.join(GORUNTU, `${e.id}-${mod}-${w}.png`) });
        } catch (err) {
          kayit.bulgu = [{ tur: 'istisna', mesaj: String(err.message).slice(0, 120) }];
        }
        sonuc.push(kayit);
      }
    }
    const k = sonuc.filter((x) => x.boyut === `${w}x${h}` && x.bulgu.length).length;
    console.log(`${w}x${h}: kusurlu görünüm ${k}`);
  }
  await browser.close();
  const turler = {};
  for (const r of sonuc) for (const b of r.bulgu) turler[b.tur] = (turler[b.tur] || 0) + 1;
  const ozet = { tarih: new Date().toISOString(), boyutlar: BOYUTLAR.map((b) => b.join('x')), goruntulenen: sonuc.length, kusurlu: sonuc.filter((x) => x.bulgu.length).length, turler, sonuc };
  fs.mkdirSync(path.dirname(CIKTI), { recursive: true });
  fs.writeFileSync(CIKTI, JSON.stringify(ozet, null, 1));
  console.log(`\nGörünüm ${ozet.goruntulenen} · kusurlu ${ozet.kusurlu} · ${JSON.stringify(turler)}\n${CIKTI}`);
  process.exit(ozet.kusurlu ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
