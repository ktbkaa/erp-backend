'use strict';

/**
 * MARVEL ek veriler: 17 haftalık süreç simülasyonundan sonra, boş kalan ekranları ve yeni modülleri
 * (Bakım, Doküman, Trace, Kullanıcı Takip, Lisans, Fason, Finans, CRM, Proje, İK) 4 aylık gerçekçi veriyle doldurur.
 *
 *   node scripts/marvel-ek-veri.js [--bolum=bakim,dokuman,uretim,ticari,finans,ik,sistem]
 *
 * Önkoşul: sunucu ayakta ve `npm run demo:marvel -- --hafta=17 --baslangic=2026-08-17` çalışmış olmalı.
 */
require('dotenv').config();
const fs = require('fs');
const path = require('path');
const { ensureOwnerLogin, log } = require('./lib/marvel-common');
const { loadContext, stats, pool } = require('./lib/marvel-ek-common');

function argVal(name) {
  const a = process.argv.find((x) => x.startsWith(`--${name}=`));
  return a ? a.slice(name.length + 3) : null;
}

const BOLUMLER = {
  bakim: () => require('./lib/marvel-ek-bakim').seedBakim,
  dokuman: () => require('./lib/marvel-ek-dokuman').seedDokuman,
  uretim: () => require('./lib/marvel-ek-uretim').seedUretim,
  hizli: () => require('./lib/marvel-ek-uretim').seedHizliGiris,
  ticari: () => require('./lib/marvel-ek-ticari').seedTicari,
  finans: () => require('./lib/marvel-ek-finans').seedFinans,
  ik: () => require('./lib/marvel-ek-ik').seedIk,
  sistem: () => require('./lib/marvel-ek-sistem').seedSistem,
};

async function main() {
  const secili = (argVal('bolum') || Object.keys(BOLUMLER).join(',')).split(',').map((x) => x.trim()).filter(Boolean);
  await ensureOwnerLogin();
  const ctx = await loadContext();
  const sonuc = {};
  for (const ad of secili) {
    if (!BOLUMLER[ad]) throw new Error(`Bilinmeyen bölüm: ${ad}`);
    try {
      sonuc[ad] = await BOLUMLER[ad]()(ctx);
    } catch (err) {
      log(`Bölüm ${ad} durdu: ${err.stack || err.message}`);
      sonuc[ad] = { hata: err.message };
      stats.errors.push({ adim: `bölüm:${ad}`, hata: err.message });
    }
  }
  const outDir = path.join(__dirname, '..', 'docs', 'metal-marvel', 'evidence');
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, 'marvel-ek-veri-ozet.json'), JSON.stringify({ sonuc, istatistik: { basarili: stats.ok, hatali: stats.fail }, hatalar: stats.errors }, null, 2));
  log(`\nEk veri tamam: ${stats.ok} adım başarılı, ${stats.fail} hatalı.`);
  for (const e of stats.errors.slice(0, 40)) log(`  ✗ ${e.adim}: ${e.hata}`);
  await pool.end().catch(() => null);
  process.exit(0);
}

main().catch(async (err) => {
  console.error(err);
  await pool.end().catch(() => null);
  process.exit(1);
});
