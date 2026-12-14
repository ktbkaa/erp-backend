/**
 * Metal Marvel Figür Sanayi — orta-büyük ölçekli tam süreç simülasyonu
 *
 * Firma: MARVEL (döküm + CNC süperkahraman figürleri)
 * ~120 beyaz yaka + ~400 mavi yaka; departman ERP kullanıcıları
 * 3 haftalık süreç (MMARVEL-W1/W2/W3) + lisans + kalibrasyon
 *
 *   node scripts/demo-metal-marvel-sim.js
 *   npm run demo:marvel
 *   node scripts/demo-metal-marvel-sim.js --hafta=13 --baslangic=2026-08-31   # 3 aylık süreç
 *
 * Önkoşul: aynı .env ile sunucu ayakta (npm start).
 * owner yoksa oluşturulur; API çağrıları owner oturumu ile yapılır.
 * MARVEL firması tüm aktif kullanıcılara yetkilendirilir (MARVEL_YETKI_TUM_KULLANICILAR=0 → owner/admin/tester).
 * Adım hatası varsa çıkış kodu 1.
 *
 * --hafta>1 iken her hafta W1/W2/W3 döngüsü tarih kaydırılarak tekrarlanır; bordro ay sonunda.
 * Tüm API çağrıları docs/metal-marvel/evidence/marvel-sim-api-log.json'a yazılır.
 */
require('dotenv').config();
const fs = require('fs');
const path = require('path');
const pool = require('../db');
const { withTransaction } = require('../src/utils/withTransaction');
const {
  FIRMA_KODU, TAG, DATES, log, api, ensureOwnerLogin, evidencePath,
} = require('./lib/marvel-common');
const { purgeMarvelIfExists } = require('./lib/marvel-purge');
const {
  ensureCompany,
  ensurePlantAndWarehouses,
  ensureWorkCenters,
  seedHrOrg,
  seedLicense,
  seedCalibration,
  ensurePoApprovalRule,
  upsertErpUser,
  ensureOwnerUser,
  grantMarvelToUsers,
} = require('./lib/marvel-org');
const { seedMasterData } = require('./lib/marvel-master');
const { runWeek1, runWeek2, runWeek3, runMonthEnd } = require('./lib/marvel-process');
const { hizalaDonem } = require('./lib/marvel-tarih-hizala');

const OUT_DIR = path.join(__dirname, '..', 'docs', 'metal-marvel', 'evidence');

function argVal(name) {
  const a = process.argv.find((x) => x.startsWith(`--${name}=`));
  return a ? a.slice(name.length + 3) : null;
}
const WEEKS = Math.max(1, Number(argVal('hafta') || process.env.MARVEL_WEEKS || 1));
const START = argVal('baslangic') || process.env.MARVEL_START || null;

function isoAdd(iso, days) {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Döngü c için DATES/TAG'i yerinde günceller (süreç modülleri bu nesneleri okur). */
function setCycle(c) {
  if (!START) return { monthEnd: true };
  const mon = isoAdd(START, 7 * c);
  Object.assign(DATES, {
    w1Start: mon,
    w1Mid: isoAdd(mon, 1),
    w2Start: isoAdd(mon, 2),
    w2Mid: isoAdd(mon, 3),
    w3Start: isoAdd(mon, 4),
    w3Mid: isoAdd(mon, 4),
    w3End: isoAdd(mon, 5),
  });
  const p = String(c + 1).padStart(2, '0');
  Object.assign(TAG, { W1: `MM-H${p}-W1`, W2: `MM-H${p}-W2`, W3: `MM-H${p}-W3` });
  const monthEnd = isoAdd(DATES.w3Start, 7).slice(0, 7) !== DATES.w3Start.slice(0, 7);
  return { monthEnd };
}

async function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  log('=== Metal Marvel simülasyonu ===');
  global.__SIM_API_LOG = [];
  global.__SIM_TAG = 'KURULUM';
  await ensureOwnerUser();
  await ensureOwnerLogin();

  await purgeMarvelIfExists();

  // purge pool'u kapatmış olabilir
  delete require.cache[require.resolve('../db')];
  const db = require('../db');

  const summary = {
    firma: null,
    tags: TAG,
    org: {},
    hr: {},
    license: null,
    calibration: [],
    master: {},
    week1: {},
    week2: {},
    week3: {},
    errors: [],
    users: {},
  };

  let firma;
  let plant;
  let wh;
  let wc;
  let hr;
  let master;

  await withTransaction(db, async (client) => {
    firma = await ensureCompany(client);
    ({ plant, wh } = await ensurePlantAndWarehouses(client, firma.id));
    wc = await ensureWorkCenters(client, plant.id);
    log(`Firma ${firma.company_code}#${firma.id} · ${plant.plant_code}`);
  });

  await grantMarvelToUsers(db, firma.id);
  await upsertErpUser(db, {
    userCode: 'owner',
    first: 'Kagan',
    last: 'Admin',
    title: 'Sistem',
    role: 'ADMIN',
    companyId: firma.id,
  }).catch(() => null);
  if (!global.__MARVEL_TOKEN) await ensureOwnerLogin();

  // seedHrOrg HTTP API + SQL karışık; transaction kullanma (user_id görünürlüğü)
  try {
    hr = await seedHrOrg(db, firma.id, { plant });
  } catch (e) {
    log(`İK seed hata: ${e.message}`);
    summary.errors.push({ step: 'hr', hata: e.message });
    hr = { depts: {}, users: {}, employees: {}, counts: {}, shifts: {}, calendar: null };
  }

  try {
    summary.license = await seedLicense(firma.id);
    log('Lisans OK');
  } catch (e) {
    log(`Lisans hata: ${e.message}`);
    summary.errors.push({ step: 'lisans', hata: e.message });
  }

  try {
    summary.calibration = await seedCalibration(
      firma.id,
      plant.id,
      hr.users['marvel.kalibrasyon']?.id || hr.users['marvel.kalite']?.id,
    );
    log(`Kalibrasyon cihazları: ${summary.calibration.length}`);
  } catch (e) {
    log(`Kalibrasyon hata: ${e.message}`);
    summary.errors.push({ step: 'kalibrasyon', hata: e.message });
  }

  try {
    await ensurePoApprovalRule(db, firma.id, hr.users['marvel.finans']?.id);
  } catch (e) {
    log(`Onay kuralı: ${e.message}`);
    summary.errors.push({ step: 'onay-kural', hata: e.message });
  }

  try {
    await withTransaction(db, async (client) => {
      master = await seedMasterData(client, {
        firma, plant, wh, wc, tag: TAG.LABEL,
      });
    });
  } catch (e) {
    log(`Master hata: ${e.message}`);
    summary.errors.push({ step: 'master', hata: e.message });
    master = { items: {}, partners: {}, boms: {} };
  }

  // e-Belge: firma gönderici ayarları + e-Fatura/e-İrsaliye mükellefi müşteri (mus1); mus2 matbu/e-Arşiv
  try {
    await api('POST', '/e-belge/ayarlar', {
      street_name: 'Organize Sanayi Bölgesi 5. Cadde',
      building_number: '12',
      district: 'Gebze',
      city: 'Kocaeli',
      postal_code: '41400',
      country_name: 'Türkiye',
      despatch_sender_alias: 'urn:mail:defaultgb@metalmarvel.demo',
      invoice_sender_alias: 'urn:mail:defaultgb@metalmarvel.demo',
      provider_code: 'MOCK',
    }, firma.id);
    await api('POST', '/finans-nakit/banka-hesaplari', {
      account_code: 'MM-GAR-TL', account_name: 'Metal Marvel Garanti TL', currency_code: 'TRY',
      iban: 'TR320006200000000012345678',
    }, firma.id).catch((e) => log(`  banka hesabı: ${e.message}`));
    await api('POST', '/finans-nakit/kasa-hesaplari', {
      cash_code: 'MM-KASA-TL', cash_name: 'Metal Marvel Merkez Kasa', currency_code: 'TRY',
    }, firma.id).catch((e) => log(`  kasa: ${e.message}`));
    const m1 = master.partners?.mus1;
    if (m1?.tax_id) {
      for (const tur of ['EFATURA', 'EIRSALIYE']) {
        await api('POST', '/e-belge/mukellefler', {
          tax_id: m1.tax_id,
          document_kind: tur,
          alias: 'urn:mail:defaultpk@kaplankoleksiyon.demo',
          title: m1.partner_name,
        }, firma.id).catch((e) => log(`  mükellef ${tur}: ${e.message}`));
      }
    }
  } catch (e) {
    log(`e-Belge ayar: ${e.message}`);
    summary.errors.push({ step: 'e-belge-ayar', hata: e.message });
  }

  summary.firma = { id: firma.id, code: firma.company_code, name: firma.company_name };
  summary.org = {
    plant: { id: plant.id, code: plant.plant_code },
    warehouses: Object.fromEntries(
      Object.entries(wh).filter(([k]) => !/^\d+$/.test(k)).map(([k, v]) => [k, { id: v.id, code: v.warehouse_code }]),
    ),
    work_centers: Object.fromEntries(
      Object.entries(wc).map(([k, v]) => [k, { id: v.id, code: v.center_code }]),
    ),
  };
  summary.hr = { counts: hr.counts, departments: Object.keys(hr.depts) };
  summary.users = hr.users;
  summary.master = {
    items: Object.keys(master.items || {}),
    partners: Object.keys(master.partners || {}),
    boms: Object.keys(master.boms || {}),
  };

  const ctx = {
    firma,
    plant,
    wh,
    wc,
    hr,
    master,
    users: hr.users,
    calibration: summary.calibration,
    summary,
    out: summary,
  };

  summary.cycles = [];
  for (let c = 0; c < WEEKS; c++) {
    const { monthEnd } = setCycle(c);
    ctx.cycle = WEEKS > 1 ? c : 0;
    ctx.monthEnd = WEEKS > 1 ? monthEnd : true;
    const cyc = { hafta: c + 1, baslangic: DATES.w1Start, ay_sonu: ctx.monthEnd, hatalar: [] };
    const t0 = (await db.query('SELECT clock_timestamp() AS t')).rows[0].t;

    log(`\n--- Hafta ${c + 1}/${WEEKS} · ${DATES.w1Start} (CRM → satış → SA talep/direkt) ---`);
    global.__SIM_TAG = TAG.W1;
    try {
      summary.week1 = await runWeek1(ctx);
    } catch (e) {
      log(`W1 fatal: ${e.message}`);
      cyc.hatalar.push({ step: 'W1', hata: e.message });
    }

    log(`--- Hafta ${c + 1} (üretim / proje / kalite) ---`);
    global.__SIM_TAG = TAG.W2;
    try {
      summary.week2 = await runWeek2(ctx);
    } catch (e) {
      log(`W2 fatal: ${e.message}`);
      cyc.hatalar.push({ step: 'W2', hata: e.message });
    }

    log(`--- Hafta ${c + 1} (sevk / fatura / İK / CAPA / MRP) ---`);
    global.__SIM_TAG = TAG.W3;
    try {
      await withTransaction(db, async (client) => {
        summary.week3 = await runWeek3(ctx, client);
      });
    } catch (e) {
      log(`W3 fatal: ${e.message}`);
      cyc.hatalar.push({ step: 'W3', hata: e.message });
    }
    if (WEEKS > 1 && ctx.monthEnd) {
      global.__SIM_TAG = `${TAG.W3}-AYSONU`;
      try {
        cyc.ay_sonu_islemleri = await runMonthEnd(ctx);
      } catch (e) {
        log(`Ay sonu fatal: ${e.message}`);
        cyc.hatalar.push({ step: 'AYSONU', hata: e.message });
      }
    }
    if (WEEKS > 1) {
      const t1 = (await db.query('SELECT clock_timestamp() + INTERVAL \'1 second\' AS t')).rows[0].t;
      try {
        cyc.tarih_hizalama = await hizalaDonem(db, firma.id, { t0, t1, simBas: DATES.w1Start, simBit: DATES.w3End });
        log(`  tarih hizalama: ${JSON.stringify(cyc.tarih_hizalama)}`);
      } catch (e) {
        log(`Tarih hizalama hatası: ${e.message}`);
        cyc.hatalar.push({ step: 'TARIH_HIZALAMA', hata: e.message });
      }
    }
    summary.errors.push(...cyc.hatalar.map((h) => ({ ...h, hafta: c + 1 })));
    summary.cycles.push(cyc);
  }

  const apiLog = global.__SIM_API_LOG;
  const failed = apiLog.filter((x) => x.status >= 400);
  const byEndpoint = {};
  for (const f of failed) {
    const key = `${f.method} ${f.path.replace(/\/\d+(?=\/|$)/g, '/:id')} → ${f.status}`;
    byEndpoint[key] = byEndpoint[key] || { adet: 0, ornek_hata: f.hata, kod: f.kod };
    byEndpoint[key].adet += 1;
  }
  summary.api = { toplam: apiLog.length, basarisiz: failed.length, hata_gruplari: byEndpoint };
  fs.writeFileSync(path.join(OUT_DIR, 'marvel-sim-api-log.json'), JSON.stringify({ summary: summary.api, calls: apiLog }, null, 2));

  const shotIds = {
    firmaId: firma.id,
    item: master.items?.iron || master.items?.fgIron || Object.values(master.items || {})[0],
    bom: master.boms?.iron || Object.values(master.boms || {})[0],
    partner: master.partners?.musCollector || Object.values(master.partners || {})[0],
    so: summary.week1?.so || summary.week1?.salesOrder,
    po: summary.week1?.poReq || summary.week1?.poDirect,
    wo: summary.week2?.woDokum || summary.week2?.production,
    project: summary.week2?.project,
    cihaz: summary.calibration?.[0],
    fatura: summary.week3?.invoice || summary.week3?.fatura,
    emp: hr.employees?.IK?.[0] || hr.employees?.Satis?.[0],
    license: summary.license,
  };

  fs.writeFileSync(path.join(OUT_DIR, 'shot-ids.json'), JSON.stringify(shotIds, null, 2));
  const ozetPath = evidencePath();
  fs.mkdirSync(path.dirname(ozetPath), { recursive: true });
  fs.writeFileSync(ozetPath, JSON.stringify(summary, null, 2));
  fs.writeFileSync(path.join(OUT_DIR, 'marvel-sim-ozet.json'), JSON.stringify(summary, null, 2));

  log(`\nÖzet: ${ozetPath}`);
  log(`Hatalar: ${summary.errors.length}`);
  log(`API: ${summary.api.toplam} çağrı · ${summary.api.basarisiz} başarısız`);
  for (const [k, v] of Object.entries(summary.api.hata_gruplari)) log(`  ${v.adet}× ${k} · ${v.ornek_hata}`);
  log(`İK: ${JSON.stringify(summary.hr.counts)}`);
  await db.end().catch(() => null);
  process.exit(summary.errors.length ? 1 : 0);
}

main().catch(async (e) => {
  console.error(e);
  try { await pool.end(); } catch { /* */ }
  process.exit(1);
});
