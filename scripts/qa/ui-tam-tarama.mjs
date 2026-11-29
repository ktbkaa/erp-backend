#!/usr/bin/env node
/**
 * Tüm ekranları gerçek kullanıcı gibi gezer (Playwright, headless Chromium).
 *
 * Her ekranda: liste yükle → Uygula / Temizle → CSV/Excel/Word/PDF → ilk satır seç →
 * İncele / Düzelt (+Kaydet) / Kopyala (yeni sekmede form: sekmeler + ek düğmeler) →
 * Sil (onay penceresi iptal edilir, kayıt silinmez) → Yeni (+boş Kaydet: doğrulama beklenir).
 *
 * Kayıt: JS hataları, 5xx, eksik uç nokta (404), liste yükleme 4xx'leri, kullanıcıya
 * gösterilen Hata mesajları. Çıktı: docs/qa/ui-tarama/rapor.json + rapor.md,
 * ekran görüntüleri: /opt/cursor/artifacts/ui-tarama/ (repo'ya girmez).
 *
 *   node scripts/qa/ui-tam-tarama.mjs [--firma=MARVEL] [--ekran=id1,id2] [--limit=N]
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { chromium } from 'playwright';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..', '..');
const BASE = process.env.BASE_URL || 'http://127.0.0.1:3000';
const arg = (n, d = null) => {
  const a = process.argv.find((x) => x.startsWith(`--${n}=`));
  return a ? a.slice(n.length + 3) : d;
};
const FIRMA = arg('firma', 'MARVEL');
const ONLY = arg('ekran') ? new Set(arg('ekran').split(',')) : null;
const LIMIT = Number(arg('limit', 0)) || 0;
const OUT_DIR = path.join(ROOT, 'docs', 'qa', 'ui-tarama');
const SHOT_DIR = process.env.SHOT_DIR || '/opt/cursor/artifacts/ui-tarama';
fs.mkdirSync(OUT_DIR, { recursive: true });
fs.mkdirSync(SHOT_DIR, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function firmaId() {
  const r = await fetch(`${BASE}/companies`);
  const list = await r.json();
  return (list.find((c) => String(c.company_code).toUpperCase() === FIRMA) || list[0])?.id;
}

/** Sayfaya API/JS/mesaj dinleyicileri bağlar; olaylar ctx.events'e düşer. */
function instrument(page, ctx) {
  page.on('pageerror', (err) => ctx.events.push({ tur: 'JS', seviye: 'HATA', mesaj: String(err.message || err).slice(0, 400) }));
  page.on('console', (msg) => {
    if (msg.type() !== 'error') return;
    const t = msg.text();
    if (/Failed to load resource|favicon|net::ERR_ABORTED/i.test(t)) return;
    ctx.events.push({ tur: 'CONSOLE', seviye: 'UYARI', mesaj: t.slice(0, 300) });
  });
  page.on('response', async (res) => {
    const req = res.request();
    const url = new URL(res.url());
    if (url.origin !== new URL(BASE).origin) return;
    if (/\.(js|css|png|svg|ico|woff2?|html)$/.test(url.pathname) || url.pathname === '/') return;
    const st = res.status();
    if (st < 400) return;
    let body = '';
    try { body = (await res.text()).slice(0, 400); } catch { /* */ }
    let hata = body;
    try { const j = JSON.parse(body); hata = j.hata || j.detay || body; } catch { /* */ }
    const method = req.method();
    let seviye = 'BILGI';
    if (st >= 500) seviye = 'HATA';
    else if (st === 404 && /Endpoint bulunamadı/.test(body)) seviye = 'HATA';
    else if (method === 'GET' && st !== 401) seviye = 'UYARI';
    ctx.events.push({
      tur: 'HTTP', seviye, method, path: url.pathname + url.search, status: st, mesaj: String(hata).slice(0, 300), adim: ctx.adim,
    });
  });
  page.on('dialog', (d) => {
    ctx.events.push({ tur: 'DIALOG', seviye: 'BILGI', mesaj: d.message().slice(0, 200), adim: ctx.adim });
    d.dismiss().catch(() => {});
  });
}

async function closeMessage(page, ctx) {
  const ok = page.locator('#appMsgOk');
  if (await ok.isVisible().catch(() => false)) {
    const title = (await page.locator('#appMsgTitle').textContent().catch(() => '')) || '';
    const body = (await page.locator('#appMsgBody').textContent().catch(() => '')) || '';
    const code = (await page.locator('#appMsgCode').textContent().catch(() => '')) || '';
    const cls = (await page.locator('.app-msg-card').getAttribute('class').catch(() => '')) || '';
    const hata = /Hata/.test(cls) || /^Hata/i.test(title.trim());
    ctx.events.push({
      tur: 'MESAJ', seviye: hata ? 'MESAJ-HATA' : 'BILGI', mesaj: `${title.trim()}: ${body.trim()}`.slice(0, 300), kod: code.trim() || null, adim: ctx.adim,
    });
    await ok.click({ timeout: 2000 }).catch(() => {});
    await sleep(150);
  }
}

async function settle(page, ms = 700) {
  await page.waitForLoadState('networkidle', { timeout: 6000 }).catch(() => {});
  await sleep(ms);
}

async function clickIfVisible(page, selector, ctx, adim) {
  const el = page.locator(selector).first();
  if (!(await el.isVisible().catch(() => false))) return false;
  if (await el.isDisabled().catch(() => false)) return false;
  ctx.adim = adim;
  await el.click({ timeout: 4000 }).catch((e) => ctx.events.push({ tur: 'TIKLAMA', seviye: 'UYARI', mesaj: `${adim}: ${e.message.split('\n')[0]}`, adim }));
  return true;
}

/** Yeni sekmede açılan formda: sekmeler, mod düğmeleri, kaydet. */
async function exerciseForm(fp, ctx, act) {
  instrument(fp, ctx);
  await fp.waitForLoadState('domcontentloaded').catch(() => {});
  await settle(fp, 1200);
  await closeMessage(fp, ctx);
  const formOk = await fp.locator('#viewForm').isVisible().catch(() => false);
  if (!formOk) {
    ctx.events.push({ tur: 'FORM', seviye: 'HATA', mesaj: `${act}: form açılmadı`, adim: act });
    return;
  }
  ctx.butonlar.add(`form:${act}`);
  const tabs = await fp.locator('[data-form-tab]').all().catch(() => []);
  for (const t of tabs.slice(0, 8)) {
    if (!(await t.isVisible().catch(() => false))) continue;
    ctx.adim = `${act}:sekme:${(await t.getAttribute('data-form-tab')) || '?'}`;
    await t.click({ timeout: 2000 }).catch(() => {});
    await sleep(250);
    await closeMessage(fp, ctx);
    ctx.butonlar.add('form:sekme');
  }
  if (act === 'yeni') {
    if (await clickIfVisible(fp, '#btnFormSave', ctx, 'yeni:bos-kaydet')) {
      ctx.butonlar.add('form:kaydet-bos');
      await settle(fp, 800);
      await closeMessage(fp, ctx);
    }
  }
  if (act === 'duzelt') {
    if (await clickIfVisible(fp, '#btnFormSave', ctx, 'duzelt:kaydet')) {
      ctx.butonlar.add('form:kaydet');
      await settle(fp, 1000);
      await closeMessage(fp, ctx);
    }
  }
  if (act === 'incele') {
    // İncele modunda görünen iş akışı düğmeleri (onay penceresi açılırsa iptal edilir)
    for (const sel of ['#btnFormDetailFill', '#btnFormBomRota', '#btnFormEBelge']) {
      if (await clickIfVisible(fp, sel, ctx, `incele:${sel.slice(8)}`)) {
        ctx.butonlar.add(`form:${sel.slice(8)}`);
        await settle(fp, 800);
        await closeMessage(fp, ctx);
      }
    }
    if (await clickIfVisible(fp, '#btnFormCancel', ctx, 'incele:bilgi-menu')) {
      ctx.butonlar.add('form:bilgi');
      await sleep(250);
      await fp.keyboard.press('Escape').catch(() => {});
    }
  }
}

async function withPopup(context, ctx, act, trigger) {
  const popupP = context.waitForEvent('page', { timeout: 6000 }).catch(() => null);
  await trigger();
  const fp = await popupP;
  if (!fp) return false;
  try {
    await exerciseForm(fp, ctx, act);
  } finally {
    await fp.close().catch(() => {});
  }
  return true;
}

async function exerciseScreen(context, page, scr) {
  const ctx = { events: [], adim: 'ac', butonlar: new Set() };
  const t0 = Date.now();
  instrument(page, ctx);
  try {
    await page.evaluate((id) => openScreen(id), scr.id);
    await settle(page, 900);
    await closeMessage(page, ctx);
    const info = await page.evaluate(() => ({
      rows: (state.filtered || state.rows || []).length,
      firstId: (state.filtered || state.rows || [])[0]?.id ?? null,
      screenView: !document.querySelector('#viewScreen')?.hidden,
    }));
    ctx.rows = info.rows;
    await page.screenshot({ path: path.join(SHOT_DIR, `${scr.id}.png`) }).catch(() => {});

    if (await clickIfVisible(page, '#btnApplyFilter', ctx, 'filtre:uygula')) { ctx.butonlar.add('Uygula'); await settle(page); await closeMessage(page, ctx); }
    if (await clickIfVisible(page, '#btnClearFilter', ctx, 'filtre:temizle')) { ctx.butonlar.add('Temizle'); await settle(page); await closeMessage(page, ctx); }

    for (const [act, label] of [['export-csv', 'CSV'], ['export-excel', 'Excel'], ['export-word', 'Word']]) {
      const sel = `#actionBar [data-action="${act}"]`;
      if (!(await page.locator(sel).isVisible().catch(() => false))) continue;
      const dl = page.waitForEvent('download', { timeout: 6000 }).catch(() => null);
      await clickIfVisible(page, sel, ctx, label);
      const d = await dl;
      ctx.butonlar.add(label);
      if (!d && info.rows > 0) ctx.events.push({ tur: 'INDIRME', seviye: 'UYARI', mesaj: `${label}: dosya inmedi`, adim: label });
      await closeMessage(page, ctx);
    }
    if (await page.locator('#actionBar [data-action="report-pdf"]').isVisible().catch(() => false)) {
      const pop = context.waitForEvent('page', { timeout: 4000 }).catch(() => null);
      await clickIfVisible(page, '#actionBar [data-action="report-pdf"]', ctx, 'PDF');
      const p = await pop;
      if (p) await p.close().catch(() => {});
      ctx.butonlar.add('PDF');
      await closeMessage(page, ctx);
    }

    if (info.rows > 0) {
      const firstRow = page.locator('#dataBody tr[data-id]').first();
      if (await firstRow.isVisible().catch(() => false)) {
        ctx.adim = 'satir-sec';
        await firstRow.click({ timeout: 3000 }).catch(() => {});
        await sleep(200);
        for (const act of ['incele', 'duzelt', 'kopyala']) {
          const sel = `#actionBar [data-action="${act}"]`;
          if (!(await page.locator(sel).isVisible().catch(() => false))) continue;
          if (await page.locator(sel).isDisabled().catch(() => true)) continue;
          ctx.butonlar.add(act);
          const opened = await withPopup(context, ctx, act, () => clickIfVisible(page, sel, ctx, act));
          if (!opened) await closeMessage(page, ctx);
          await firstRow.click({ timeout: 3000 }).catch(() => {});
        }
        if (await clickIfVisible(page, '#actionBar [data-action="sil"]', ctx, 'sil(iptal)')) {
          ctx.butonlar.add('Sil');
          await sleep(400);
          await closeMessage(page, ctx);
        }
      }
    }
    if (await page.locator('#actionBar [data-action="yeni"]').isVisible().catch(() => false)) {
      ctx.butonlar.add('yeni');
      const opened = await withPopup(context, ctx, 'yeni', () => clickIfVisible(page, '#actionBar [data-action="yeni"]', ctx, 'yeni'));
      if (!opened) await closeMessage(page, ctx);
    }
  } catch (err) {
    ctx.events.push({ tur: 'TARAMA', seviye: 'HATA', mesaj: err.message.split('\n')[0] });
  }
  page.removeAllListeners('pageerror');
  page.removeAllListeners('console');
  page.removeAllListeners('response');
  page.removeAllListeners('dialog');
  return {
    id: scr.id,
    baslik: scr.title,
    modul: scr.moduleTitle,
    satir: ctx.rows ?? null,
    butonlar: [...ctx.butonlar],
    sure_ms: Date.now() - t0,
    olaylar: ctx.events,
    hata: ctx.events.filter((e) => e.seviye === 'HATA').length,
    mesaj_hata: ctx.events.filter((e) => e.seviye === 'MESAJ-HATA').length,
    uyari: ctx.events.filter((e) => e.seviye === 'UYARI').length,
  };
}

async function main() {
  const fid = await firmaId();
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
  await context.addInitScript(([f]) => {
    try {
      localStorage.setItem('ktb_kullanici_kodu', 'owner');
      localStorage.setItem('ktb_cihaz_oturum', '1');
      if (f) localStorage.setItem('ktb_firma_id', String(f));
    } catch { /* */ }
  }, [fid]);
  const page = await context.newPage();
  await page.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' });
  await settle(page, 1500);
  let catalog = await page.evaluate(() => allScreensCatalog());
  if (ONLY) catalog = catalog.filter((s) => ONLY.has(s.id));
  if (LIMIT) catalog = catalog.slice(0, LIMIT);

  const results = [];
  let i = 0;
  for (const scr of catalog) {
    i += 1;
    const r = await exerciseScreen(context, page, scr);
    results.push(r);
    console.log(`[${i}/${catalog.length}] ${scr.id} satır=${r.satir} buton=${r.butonlar.length} HATA=${r.hata} mesajHata=${r.mesaj_hata} uyarı=${r.uyari} (${r.sure_ms}ms)`);
    fs.writeFileSync(path.join(OUT_DIR, 'rapor.json'), JSON.stringify({ firma: FIRMA, tarih: new Date().toISOString(), ekranlar: results }, null, 2));
  }
  await browser.close();

  const tot = (k) => results.reduce((a, r) => a + r[k], 0);
  const md = [
    '# UI tam tarama raporu',
    '',
    `Firma: ${FIRMA} · Ekran: ${results.length} · HATA: ${tot('hata')} · kullanıcıya gösterilen hata mesajı: ${tot('mesaj_hata')} · uyarı: ${tot('uyari')}`,
    '',
    '| Ekran | Modül | Satır | Denenen düğmeler | HATA | Mesaj-Hata | Uyarı |',
    '|---|---|---:|---|---:|---:|---:|',
    ...results.map((r) => `| ${r.id} | ${r.modul} | ${r.satir ?? ''} | ${r.butonlar.join(', ')} | ${r.hata} | ${r.mesaj_hata} | ${r.uyari} |`),
    '',
    '## HATA ve hata mesajı ayrıntıları',
    '',
    ...results.filter((r) => r.hata || r.mesaj_hata).flatMap((r) => [
      `### ${r.id} — ${r.baslik}`,
      ...r.olaylar.filter((e) => ['HATA', 'MESAJ-HATA'].includes(e.seviye)).map((e) => `- [${e.tur}${e.status ? ` ${e.status}` : ''}] ${e.adim ? `(${e.adim}) ` : ''}${e.method ? `${e.method} ${e.path} — ` : ''}${e.mesaj}`),
      '',
    ]),
  ].join('\n');
  fs.writeFileSync(path.join(OUT_DIR, 'rapor.md'), md);
  console.log(`\nToplam: ekran=${results.length} HATA=${tot('hata')} mesajHata=${tot('mesaj_hata')} uyarı=${tot('uyari')}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
