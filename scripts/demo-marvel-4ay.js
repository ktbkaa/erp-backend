'use strict';

/**
 * MARVEL 4 aylık canlı sistem örneği (17.08.2026 → 13.12.2026), tek komutla:
 *   1) 17 haftalık süreç simülasyonu (önce MARVEL işlem verisini temizler)
 *   2) Bakım, doküman, fason, CRM, finans, İK, trace ve oturum ek verileri
 *   3) Ekran veri kapsamı denetimi
 *
 *   npm run demo:marvel-4ay            # sunucu ayakta olmalı
 *   npm run demo:marvel-4ay -- --tarama  # ek olarak tüm ekranları tarayıp görüntü alır
 */
const path = require('path');
const { spawnSync } = require('child_process');

const root = path.join(__dirname, '..');
const tarama = process.argv.includes('--tarama');

function calistir(ad, args) {
  console.log(`\n▶ ${ad}`);
  const r = spawnSync(process.execPath, args, { cwd: root, stdio: 'inherit' });
  if (r.status !== 0) {
    console.error(`✗ ${ad} başarısız (kod ${r.status})`);
    return false;
  }
  return true;
}

const adimlar = [
  ['Süreç simülasyonu (17 hafta)', ['scripts/demo-metal-marvel-sim.js', '--hafta=17', '--baslangic=2026-08-17']],
  ['Ek veriler (bakım, doküman, fason, CRM, finans, İK, sistem)', ['scripts/marvel-ek-veri.js']],
  ['Ekran veri kapsamı denetimi', ['scripts/audit-ekran-veri.js']],
];
if (tarama) adimlar.push(['Ekran taraması ve görüntüler', ['scripts/qa-marvel-ekran-tarama.js']]);

let tamam = true;
for (const [ad, args] of adimlar) {
  if (!calistir(ad, args)) {
    tamam = false;
    if (ad.startsWith('Süreç')) break;
  }
}
process.exit(tamam ? 0 : 1);
