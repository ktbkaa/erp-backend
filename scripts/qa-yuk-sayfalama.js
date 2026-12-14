'use strict';

/**
 * Yük ve yanıt boyutu duman testi (bağımlılıksız). Sunucu ayakta olmalı.
 *
 *   node scripts/qa-yuk-sayfalama.js [--firma=8] [--istek=60] [--es=10] [--taban=http://127.0.0.1:3000] [--cikti=dosya.json]
 *
 * Her uç için --es eşzamanlı istekle toplam --istek GET gönderir; p50/p95/maks gecikme, hata sayısı ve
 * yanıt boyutunu raporlar. Sonuç docs/metal-marvel/evidence/yuk-testi.json dosyasına yazılır.
 * Eşikler (varsayılan): p95 ≤ 1500 ms, hata 0, yanıt ≤ 5 MB. İhlalde çıkış kodu 1.
 */
const fs = require('fs');
const path = require('path');

function arg(ad, varsayilan) {
  const a = process.argv.find((x) => x.startsWith(`--${ad}=`));
  return a ? a.slice(ad.length + 3) : varsayilan;
}

const TABAN = arg('taban', process.env.ERP_BASE || 'http://127.0.0.1:3000');
const FIRMA = arg('firma', '8');
const ISTEK = Number(arg('istek', 60));
const ES = Number(arg('es', 10));
const P95_ESIK_MS = Number(arg('p95', 1500));
const BOYUT_ESIK_BAYT = Number(arg('boyut', 5 * 1024 * 1024));
const CIKTI = arg('cikti', path.join(__dirname, '..', 'docs', 'metal-marvel', 'evidence', 'yuk-testi.json'));

const UCLAR = [
  '/items', '/partners', '/stok-bakiyeleri', '/stok-hareketleri', '/invoices', '/sales_orders',
  '/uretim-emirleri', '/finans-yaslandirma?yon=alacak', '/mizan', '/stok-hareket-raporu',
  '/kk-emirleri', '/bakim-emirleri', '/hr-personel', '/audit-log',
];

function yuzdelik(dizi, p) {
  if (!dizi.length) return 0;
  const s = [...dizi].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)];
}

async function tek(url) {
  const t0 = process.hrtime.bigint();
  try {
    const res = await fetch(`${TABAN}${url}`, { headers: { 'X-Firma-Id': FIRMA, 'X-Kullanici-Kodu': 'owner' } });
    const buf = await res.arrayBuffer();
    return { ms: Number(process.hrtime.bigint() - t0) / 1e6, durum: res.status, bayt: buf.byteLength };
  } catch (err) {
    return { ms: Number(process.hrtime.bigint() - t0) / 1e6, durum: 0, bayt: 0, hata: err.message };
  }
}

async function uc(url) {
  const sonuc = [];
  let kalan = ISTEK;
  async function isci() {
    while (kalan > 0) {
      kalan -= 1;
      sonuc.push(await tek(url));
    }
  }
  await Promise.all(Array.from({ length: ES }, isci));
  const ms = sonuc.map((x) => x.ms);
  const hata = sonuc.filter((x) => x.durum >= 400 || x.durum === 0).length;
  const bayt = Math.max(...sonuc.map((x) => x.bayt));
  return {
    uc: url, istek: sonuc.length, es: ES, hata,
    p50_ms: Math.round(yuzdelik(ms, 50)), p95_ms: Math.round(yuzdelik(ms, 95)), maks_ms: Math.round(Math.max(...ms)),
    yanit_bayt: bayt,
    ihlal: [
      yuzdelik(ms, 95) > P95_ESIK_MS ? `p95>${P95_ESIK_MS}ms` : null,
      hata ? `${hata} hata` : null,
      bayt > BOYUT_ESIK_BAYT ? `yanıt>${Math.round(BOYUT_ESIK_BAYT / 1048576)}MB` : null,
    ].filter(Boolean),
  };
}

(async () => {
  const saglik = await fetch(`${TABAN}/health`).catch(() => null);
  if (!saglik || !saglik.ok) {
    console.error('Sunucu yanıt vermiyor:', TABAN);
    process.exit(2);
  }
  const rapor = [];
  for (const u of UCLAR) {
    const r = await uc(u);
    rapor.push(r);
    console.log(`${r.ihlal.length ? '✗' : '✓'} ${u.padEnd(34)} p50=${String(r.p50_ms).padStart(5)}ms p95=${String(r.p95_ms).padStart(5)}ms maks=${String(r.maks_ms).padStart(5)}ms boyut=${(r.yanit_bayt / 1024).toFixed(0)}KB ${r.ihlal.join(', ')}`);
  }
  const ozet = {
    tarih: new Date().toISOString(), taban: TABAN, firma: FIRMA, istek_basina_uc: ISTEK, eszamanli: ES,
    esikler: { p95_ms: P95_ESIK_MS, yanit_bayt: BOYUT_ESIK_BAYT }, sonuclar: rapor,
    ihlal_sayisi: rapor.filter((r) => r.ihlal.length).length,
  };
  const out = CIKTI;
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, JSON.stringify(ozet, null, 2));
  console.log(`\n${rapor.length} uç · ihlal ${ozet.ihlal_sayisi} · ${out}`);
  process.exit(ozet.ihlal_sayisi ? 1 : 0);
})();
