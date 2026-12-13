'use strict';

/**
 * Ekran veri kapsamı denetimi: tarayıcıda gerçek ekran kataloğunu açar ve her liste ekranının
 * uç noktasını seçili firma ile çağırır. Boş, hatalı veya menüde olmayan ekranları listeler.
 *
 *   node scripts/audit-ekran-veri.js [--firma=8] [--out=docs/metal-marvel/evidence/ekran-veri-denetimi.json]
 *
 * Sunucu ayakta olmalı (varsayılan http://127.0.0.1:3000).
 */
const fs = require('fs');
const path = require('path');
const puppeteer = require('puppeteer-core');

function argVal(name, def) {
  const a = process.argv.find((x) => x.startsWith(`--${name}=`));
  return a ? a.slice(name.length + 3) : def;
}

const BASE = process.env.ERP_BASE_URL || 'http://127.0.0.1:3000';
const FIRMA = Number(argVal('firma', 8));
const OUT = argVal('out', path.join(__dirname, '..', 'docs', 'metal-marvel', 'evidence', 'ekran-veri-denetimi.json'));
const CHROME = process.env.CHROME_PATH || '/usr/bin/google-chrome';

(async () => {
  const browser = await puppeteer.launch({ executablePath: CHROME, args: ['--no-sandbox'] });
  const page = await browser.newPage();
  await page.goto(`${BASE}/`, { waitUntil: 'networkidle2' });
  await page.evaluate((f) => localStorage.setItem('ktb_firma_id', String(f)), FIRMA);
  await page.reload({ waitUntil: 'networkidle2' });
  await new Promise((r) => setTimeout(r, 1000));

  const result = await page.evaluate(async (firma) => {
    const modules = typeof MODULES !== 'undefined' ? MODULES : [];
    const menuIds = new Set();
    const rows = [];
    for (const mod of modules) {
      for (const sec of mod.sections || []) for (const id of sec.screenIds || []) menuIds.add(id);
    }
    for (const mod of modules) {
      for (const screen of mod.screens || []) {
        if (!screen || !screen.id) continue;
        const entry = {
          modul: mod.title,
          id: screen.id,
          baslik: screen.title,
          endpoint: screen.endpoint || null,
          menude: menuIds.has(screen.id),
          salt_okunur: Boolean(screen.readOnly),
        };
        if (!screen.endpoint || screen.noList) {
          entry.durum = 'uc-nokta-yok';
          rows.push(entry);
          continue;
        }
        try {
          const res = await fetch(screen.endpoint, { headers: { 'X-Firma-Id': String(firma), 'Content-Type': 'application/json' } });
          entry.http = res.status;
          const text = await res.text();
          let data = null;
          try { data = text ? JSON.parse(text) : null; } catch (_) { /* json degil */ }
          if (!res.ok) {
            entry.durum = 'hata';
            entry.hata = (data && (data.hata || data.detay)) || text.slice(0, 160);
          } else {
            const list = Array.isArray(data) ? data
              : (Array.isArray(data?.kayitlar) ? data.kayitlar
                : (Array.isArray(data?.rows) ? data.rows : (Array.isArray(data?.items) ? data.items : null)));
            entry.adet = list ? list.length : (data && typeof data === 'object' ? Object.keys(data).length : 0);
            entry.durum = list == null ? 'nesne' : (list.length ? 'dolu' : 'bos');
          }
        } catch (e) {
          entry.durum = 'istisna';
          entry.hata = String(e.message || e);
        }
        rows.push(entry);
      }
    }
    return rows;
  }, FIRMA);

  await browser.close();
  const ozet = result.reduce((a, r) => { a[r.durum] = (a[r.durum] || 0) + 1; return a; }, {});
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify({ firma: FIRMA, tarih: new Date().toISOString(), ozet, ekranlar: result }, null, 2));
  console.log('Toplam ekran:', result.length, JSON.stringify(ozet));
  const goster = (durum) => result.filter((r) => r.durum === durum).map((r) => `${r.modul} / ${r.baslik} (${r.id}) ${r.hata ? '→ ' + r.hata : ''}`);
  for (const d of ['hata', 'istisna', 'bos', 'uc-nokta-yok']) {
    const list = goster(d);
    if (list.length) console.log(`\n== ${d} (${list.length})\n${list.join('\n')}`);
  }
  const menudeDegil = result.filter((r) => !r.menude).map((r) => `${r.modul} / ${r.baslik} (${r.id})`);
  if (menudeDegil.length) console.log(`\n== menüde görünmeyen ekranlar (${menudeDegil.length})\n${menudeDegil.join('\n')}`);
})().catch((e) => { console.error(e); process.exit(1); });
