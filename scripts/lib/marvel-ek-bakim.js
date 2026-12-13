'use strict';

/**
 * MARVEL — Bakım Yönetimi (MNT) 4 aylık veri.
 * İçerik, basınçlı döküm makineleri için yayımlanan bakım kontrol listelerine dayanır
 * (günlük: yağ seviyesi/sıcaklığı, kaçak, güvenlik kapıları, piston ucu; haftalık: hortum/filtre/yağlama;
 * aylık: yağ numunesi, akümülatör ön basıncı, platen paralelliği; atış sayacına bağlı aşınma parçaları).
 */
const {
  START, END, addDays, workday, ts, rng, pick, step, post, put, get, rows, log, pool,
} = require('./marvel-ek-common');
const { createItem } = require('./marvel-master');

const LOKASYONLAR = [
  ['Döküm Hattı', 'HAT'],
  ['CNC Atölyesi', 'ATL'],
  ['Kalıphane', 'ATL'],
  ['Boya ve Kurutma Hattı', 'HAT'],
  ['Montaj ve Paketleme', 'HAT'],
  ['Yardımcı Tesisler', 'YRD'],
];

const EKIPMANLAR = [
  // [ad, tip, lokasyon indeksi, seri, garanti bitiş]
  ['Zamak Sıcak Oda Döküm Makinesi 80T (DM-01)', 'DM', 0, 'DM80-2022-0417', '2027-03-31'],
  ['Zamak Sıcak Oda Döküm Makinesi 125T (DM-02)', 'DM', 0, 'DM125-2023-0229', '2028-06-30'],
  ['Basınçlı Döküm Makinesi 250T Soğuk Oda (DM-03)', 'DM', 0, 'DM250-2021-0912', '2026-09-30'],
  ['Eritme ve Bekletme Ocağı 500 kg (EO-01)', 'YD', 0, 'EO500-2022-0108', '2027-01-31'],
  ['CNC Dik İşleme Merkezi VMC-850 (CN-01)', 'CN', 1, 'VMC850-2023-1120', '2028-11-30'],
  ['CNC Dik İşleme Merkezi VMC-850 (CN-02)', 'CN', 1, 'VMC850-2023-1121', '2028-11-30'],
  ['CNC Torna Merkezi TC-300 (CN-03)', 'CN', 1, 'TC300-2024-0305', '2029-03-31'],
  ['Kalıp İstasyonu K1 — Iron Man Gövde', 'KL', 2, 'KLP-IRM-001', '2027-12-31'],
  ['Kalıp İstasyonu K2 — Thor Çekiç', 'KL', 2, 'KLP-THR-002', '2027-12-31'],
  ['Toz Boya Kurutma Fırını 12 m (BY-01)', 'BY', 3, 'BYF12-2022-0601', '2027-06-30'],
  ['Püskürtme Boya Kabini (BY-02)', 'BY', 3, 'BYK02-2022-0602', '2027-06-30'],
  ['Vidalı Hava Kompresörü 37 kW (YD-01)', 'YD', 5, 'COMP37-2021-0715', '2026-07-15'],
  ['Soğutma Grubu (Chiller) 60 kW (YD-02)', 'YD', 5, 'CHL60-2022-0910', '2027-09-30'],
];

const YEDEK_PARCALAR = [
  ['MM-YP-PLUNGER', 'Piston Ucu (Plunger Tip) Ø40', 'AD', 4800],
  ['MM-YP-HORTUM', 'Yüksek Basınç Hidrolik Hortum 1/2"', 'AD', 1350],
  ['MM-YP-FILTRE', 'Hidrolik Yağ Filtresi Elemanı', 'AD', 920],
  ['MM-YP-CONTA', 'Silindir Conta Seti', 'AD', 1850],
  ['MM-YP-RULMAN', 'Toggle Burç ve Rulman Takımı', 'AD', 3600],
  ['MM-YP-SPREY', 'Kalıp Ayırıcı Su Bazlı Sprey (20 L)', 'AD', 2700],
  ['MM-YP-HIDYAG', 'Hidrolik Yağ HFC 20 L', 'AD', 3100],
];

const ARIZA_SENARYOLARI = [
  // [ekipman idx, arıza tipi, açıklama, çözüm, işçilik saat, parça idx|null, hizmet]
  [0, 'HDR', 'Piston hızında düşüş, hidrolik yağ sıcaklığı yüksek', 'Soğutucu temizlendi, yağ filtresi değiştirildi', 3, 2, false],
  [1, 'MEK', 'Piston ucunda aşınma, parça yüzeyinde porozite artışı', 'Piston ucu değiştirildi, kalıp ayırıcı sprey debisi ayarlandı', 4, 0, false],
  [2, 'HDR', 'Ana silindir contasından yağ sızıntısı', 'Silindir conta seti değiştirildi', 6, 3, false],
  [4, 'ELK', 'Eksen sürücüsü alarm veriyor (X ekseni aşırı akım)', 'Sürücü kartı kontrol edildi, soket temizlendi', 3, null, true],
  [5, 'MEK', 'Mil rulmanında anormal ses ve titreşim', 'Mil rulmanı değiştirildi, balans kontrolü yapıldı', 8, 4, true],
  [7, 'KLP', 'Kalıp ayırma çizgisinde çapak oluşuyor', 'Kalıp yüzeyi taşlandı, kapama kuvveti yeniden ayarlandı', 5, null, false],
  [9, 'ELK', 'Fırın sıcaklığı set değerine ulaşmıyor', 'Rezistans kontaktörü ve termokupl değiştirildi', 4, null, true],
  [11, 'PNO', 'Kompresör basınç düşümü, yük/boş geçişi sık', 'Emiş filtresi ve ayırıcı eleman değiştirildi', 3, null, true],
  [12, 'ELK', 'Chiller kompresörü yüksek basınç alarmı', 'Kondenser temizlendi, fan motoru kontrol edildi', 4, null, false],
  [3, 'MEK', 'Eritme ocağında ısıtıcı eleman arızası', 'Isıtıcı eleman değiştirildi', 6, null, true],
  [0, 'MEK', 'Toggle mafsalında boşluk artmış', 'Toggle burçları değiştirildi, yağlama hattı temizlendi', 7, 4, false],
  [1, 'HDR', 'Akümülatör ön basıncı düşük, atış hızı dalgalı', 'Azot ön basıncı yeniden dolduruldu', 2, null, false],
  [6, 'ELK', 'Torna spindle sıcaklık alarmı', 'Soğutma sıvısı değişti, sensör kalibre edildi', 3, null, false],
  [2, 'MEK', 'Kalıp ejektör plakası takılıyor', 'Ejektör pimleri değiştirildi, yağlandı', 5, null, false],
  [10, 'PNO', 'Boya tabancası hava basıncı dalgalı', 'Regülatör ve su ayırıcı yenilendi', 2, null, false],
];

async function ensureUnit(ctx, code, name) {
  const r = await pool.query('SELECT id FROM units_of_measure WHERE uom_code=$1', [code]);
  if (r.rows[0]) return r.rows[0].id;
  const created = await post(ctx, '/olcu-birimleri', { uom_code: code, uom_name: name, is_active: true });
  return created.id;
}

async function seedBakim(ctx) {
  log('\n=== Bakım Yönetimi (4 ay) ===');
  const r = rng(8101);
  const f = ctx.firma;
  const out = { equipment: [], orders: 0, faults: 0 };

  const bakimPersonel = ctx.employees.filter((e) => e.department_name === 'Bakım');
  const emp = (i) => bakimPersonel[i % Math.max(bakimPersonel.length, 1)];

  const tipUnit = await step('birim derece', () => ensureUnit(ctx, 'DERECE', '°C'));
  const barUnit = await step('birim bar', () => ensureUnit(ctx, 'BAR', 'bar'));
  const ad = (await pool.query(`SELECT id FROM units_of_measure WHERE uom_code='AD'`)).rows[0]?.id;
  const saat = (await pool.query(`SELECT id FROM units_of_measure WHERE uom_code='SAAT'`)).rows[0]?.id;

  const cati = await step('çatı', () => post(ctx, '/bakim/catilar', {
    plant_id: ctx.plant.id, roof_code: 'CAT-GEBZE', roof_name: 'Gebze Fabrika Bakım Çatısı',
    description: 'Döküm, CNC, boya ve yardımcı tesis bakım organizasyonu', is_active: true,
  }));
  const cati2 = await step('çatı 2', () => post(ctx, '/bakim/catilar', {
    plant_id: ctx.plant.id, roof_code: 'CAT-KALIP', roof_name: 'Kalıp ve Takım Bakım Çatısı',
    description: 'Kalıp bakımı ve takım hazırlık', is_active: true,
  }));
  if (!cati) return out;

  const ekipTanim = [
    ['MEK-01', 'Mekanik Bakım Ekibi', 'Döküm ve CNC mekanik bakım'],
    ['ELK-01', 'Elektrik ve Otomasyon Ekibi', 'Pano, sürücü, sensör ve PLC'],
    ['KLP-01', 'Kalıp Bakım Ekibi', 'Kalıp temizlik, taşlama, onarım'],
  ];
  const ekipler = [];
  for (let i = 0; i < ekipTanim.length; i += 1) {
    const [kod, ad2, aciklama] = ekipTanim[i];
    const e = await step(`ekip ${kod}`, () => post(ctx, '/bakim/ekipler', {
      roof_id: (i === 2 && cati2 ? cati2 : cati).id, team_code: kod, team_name: ad2, description: aciklama, is_active: true,
      personeller: [
        { employee_id: emp(i * 3).id, duty_name: 'Ekip sorumlusu' },
        { employee_id: emp(i * 3 + 1).id, duty_name: 'Bakım teknisyeni' },
        { employee_id: emp(i * 3 + 2).id, duty_name: 'Bakım teknisyeni' },
      ],
    }));
    if (e) ekipler.push(e);
  }

  const lokTip = {};
  for (const [kod, ad2] of [['HAT', 'Hat'], ['ATL', 'Atölye'], ['YRD', 'Yardımcı Tesis']]) {
    lokTip[kod] = await step(`lokasyon tipi ${kod}`, () => post(ctx, '/bakim/lokasyon-tipleri', { type_code: kod, type_name: ad2, is_active: true }));
  }
  const eqTip = {};
  for (const [kod, ad2] of [['DM', 'Döküm Makinesi'], ['CN', 'CNC Tezgâh'], ['KL', 'Kalıp'], ['BY', 'Boya ve Fırın'], ['YD', 'Yardımcı Tesis']]) {
    eqTip[kod] = await step(`ekipman tipi ${kod}`, () => post(ctx, '/bakim/ekipman-tipleri', { type_code: kod, type_name: ad2, is_active: true }));
  }

  const lokKat = await step('lokasyon kategorisi', () => post(ctx, '/bakim/lokasyon-kategorileri', { field_code: 'ALAN_M2', field_name: 'Alan (m²)', is_active: true }));
  await step('lokasyon kategorisi 2', () => post(ctx, '/bakim/lokasyon-kategorileri', { field_code: 'ZEMIN', field_name: 'Zemin tipi', is_active: true }));
  const eqKat = await step('ekipman kategorisi', () => post(ctx, '/bakim/ekipman-kategorileri', { field_code: 'KRITIKLIK', field_name: 'Kritiklik (A/B/C)', is_active: true }));
  await step('ekipman kategorisi 2', () => post(ctx, '/bakim/ekipman-kategorileri', { field_code: 'GUC_KW', field_name: 'Güç (kW)', is_active: true }));

  const lokasyonlar = [];
  const alanlar = ['1.850', '2.400', '420', '960', '1.300', '380'];
  for (let i = 0; i < LOKASYONLAR.length; i += 1) {
    const [ad2, tip] = LOKASYONLAR[i];
    const l = await step(`lokasyon ${ad2}`, () => post(ctx, '/bakim/lokasyonlar', {
      plant_id: ctx.plant.id, location_name: ad2, location_type_id: lokTip[tip]?.id,
      address1: 'Gebze Organize Sanayi Bölgesi 5. Cadde No:12', address2: `${ad2} — Gebze Fabrika`,
      latitude: 40.8028 + i * 0.0003, longitude: 29.4307 + i * 0.0004, description: `${ad2} bakım lokasyonu`, is_active: true,
    }));
    if (l) {
      lokasyonlar.push(l);
      await step(`lokasyon kat ${ad2}`, () => put(ctx, `/bakim/lokasyonlar/${l.id}/kategoriler`, {
        kategoriler: [
          { def_id: lokKat?.id, value_text: alanlar[i] },
        ].filter((x) => x.def_id),
      }));
      await step(`çatı-lokasyon ${ad2}`, () => post(ctx, '/bakim/cati-lokasyonlar', {
        plant_id: ctx.plant.id, roof_id: (i === 2 && cati2 ? cati2 : cati).id, location_id: l.id,
        group_code: `CL-${String(i + 1).padStart(2, '0')}`, group_name: `${ad2} bağlantısı`,
        work_kind: i === 5 ? 'Yardımcı tesis' : 'Üretim', address: 'Gebze Fabrika', is_active: true,
      }));
    }
  }

  const ekipmanlar = [];
  for (let i = 0; i < EKIPMANLAR.length; i += 1) {
    const [ad2, tip, lokIdx, seri, garanti] = EKIPMANLAR[i];
    const e = await step(`ekipman ${ad2}`, () => post(ctx, '/bakim/ekipmanlar', {
      plant_id: ctx.plant.id, equipment_type_id: eqTip[tip]?.id, equipment_name: ad2, serial_no: seri,
      warranty_start: addDays(garanti, -1095), warranty_end: garanti,
      description: `${ad2} — bakım kartı`, is_active: true,
    }));
    if (e) {
      ekipmanlar.push({ ...e, tip, lokIdx });
      if (lokasyonlar[lokIdx]) {
        await step(`lokasyon-ekipman ${ad2}`, () => post(ctx, '/bakim/lokasyon-ekipmanlar', {
          plant_id: ctx.plant.id, location_id: lokasyonlar[lokIdx].id, equipment_id: e.id, is_active: true,
        }));
      }
      if (eqKat?.id) {
        await step(`ekipman kategori ${ad2}`, () => put(ctx, `/bakim/ekipmanlar/${e.id}/kategoriler`, {
          kategoriler: [{ def_id: eqKat.id, value_text: tip === 'DM' || tip === 'CN' ? 'A' : (tip === 'KL' ? 'B' : 'C') }],
        }));
      }
    }
  }
  out.equipment = ekipmanlar.map((e) => ({ id: e.id, code: e.equipment_code, name: e.equipment_name }));

  const tipArz = await step('iş emri tipi ARZ', () => post(ctx, '/bakim/is-emri-tipleri', { type_code: 'ARZ', type_name: 'Arıza bakım', process_kind: 'Ariza', is_active: true }));
  const tipPer = await step('iş emri tipi PER', () => post(ctx, '/bakim/is-emri-tipleri', { type_code: 'PER', type_name: 'Periyodik bakım', process_kind: 'Periyodik', is_active: true }));
  const tipKes = await step('iş emri tipi KES', () => post(ctx, '/bakim/is-emri-tipleri', { type_code: 'KES', type_name: 'Kestirimci bakım', process_kind: 'Prediktif', is_active: true }));
  const arzTip = {};
  for (const [kod, ad2] of [['MEK', 'Mekanik arıza'], ['ELK', 'Elektrik / otomasyon arızası'], ['HDR', 'Hidrolik arıza'], ['PNO', 'Pnömatik arıza'], ['KLP', 'Kalıp arızası']]) {
    arzTip[kod] = await step(`arıza tipi ${kod}`, () => post(ctx, '/bakim/ariza-tipleri', { type_code: kod, type_name: ad2, is_active: true }));
  }
  const takvim = await step('takvim', () => post(ctx, '/bakim/takvimler', {
    plant_id: ctx.plant.id, calendar_code: 'GEBZE-6G', calendar_name: 'Gebze 6 günlük çalışma', work_days: '1,2,3,4,5,6', holiday_rule: 'sonraki', is_active: true,
  }));
  if (takvim) {
    for (const [tarih, ad2] of [['2026-10-29', 'Cumhuriyet Bayramı']]) {
      await step(`tatil ${ad2}`, () => post(ctx, `/bakim/takvimler/${takvim.id}/tatil`, { holiday_date: tarih, description: ad2 }));
    }
  }

  const olcum = {};
  const olcumTanim = [
    ['ERGIYIK_C', 'Ergiyik sıcaklığı', 'OLCULEN_DEGER', tipUnit],
    ['YAG_C', 'Hidrolik yağ sıcaklığı', 'OLCULEN_DEGER', tipUnit],
    ['KALIP_C', 'Kalıp yüzey sıcaklığı', 'OLCULEN_DEGER', tipUnit],
    ['AKU_BAR', 'Akümülatör ön basıncı', 'OLCULEN_DEGER', barUnit],
    ['ATIS_ADET', 'Atış sayacı', 'ARTAN_DEGER', ad],
    ['CALISMA_SAAT', 'Çalışma saati', 'ARTAN_DEGER', saat],
    ['GORSEL_KONTROL', 'Görsel kontrol sonucu', 'NITELIK', null],
  ];
  for (const [kod, ad2, tip, unit] of olcumTanim) {
    olcum[kod] = await step(`ölçüm ${kod}`, () => post(ctx, '/bakim/olcumler', {
      roof_id: cati.id, measure_code: kod, measure_name: ad2, description: `${ad2} izleme`, measure_type: tip, unit_id: unit || undefined, is_active: true,
    }));
  }

  const cihazlar = [];
  for (const [kod, ad2, eqIdx, olc] of [
    ['SNS-DM01-YAG', 'DM-01 hidrolik yağ sıcaklık sensörü', 0, 'YAG_C'],
    ['SNS-DM02-ATIS', 'DM-02 atış sayacı', 1, 'ATIS_ADET'],
    ['SNS-EO01-ERG', 'Eritme ocağı ergiyik termokuplu', 3, 'ERGIYIK_C'],
  ]) {
    const c = await step(`cihaz ${kod}`, () => post(ctx, '/bakim/cihazlar', {
      roof_id: cati.id, location_id: lokasyonlar[ekipmanlar[eqIdx]?.lokIdx]?.id, equipment_id: ekipmanlar[eqIdx]?.id,
      measure_id: olcum[olc]?.id, device_code: kod, device_name: ad2, protocol: 'HTTP', is_active: true,
    }));
    if (c) cihazlar.push(c);
  }

  // Yedek parça stokları (açılış sayımı ile) — stok-depo bağı bilinçli olarak kurulur
  const ydkDepo = (await pool.query(
    `INSERT INTO warehouses (warehouse_code, warehouse_name, plant_id, company_id, is_active, warehouse_role)
     SELECT 'MARVEL-YDK', 'Yedek Parça Deposu', $1, $2, TRUE, 'Normal'
     WHERE NOT EXISTS (SELECT 1 FROM warehouses WHERE warehouse_code='MARVEL-YDK')
     RETURNING id`,
    [ctx.plant.id, ctx.firma.id],
  )).rows[0] || (await pool.query(`SELECT id FROM warehouses WHERE warehouse_code='MARVEL-YDK'`)).rows[0];
  const parcalar = [];
  const { createStockMovement } = require('../../src/services/stokHareketService');
  for (const [kod, ad2, uom, fiyat] of YEDEK_PARCALAR) {
    const item = await createItem(pool, {
      itemCode: kod, name: ad2, type: 'Hammadde', uom, price: fiyat, companyId: ctx.firma.id, plantId: ctx.plant.id,
      girisWh: ydkDepo.id, cikisWh: ydkDepo.id, tag: 'MARVEL-BAKIM',
    });
    await pool.query(`UPDATE items SET last_cost=$2, lot_policy='Takipsiz' WHERE id=$1`, [item.id, fiyat]);
    await pool.query(
      `INSERT INTO item_warehouses (item_id, warehouse_id, plant_id, is_active)
       SELECT $1,$2,$3,TRUE WHERE NOT EXISTS (SELECT 1 FROM item_warehouses WHERE item_id=$1 AND warehouse_id=$2)`,
      [item.id, ydkDepo.id, ctx.plant.id],
    );
    await step(`yedek parça açılış ${kod}`, async () => {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        await createStockMovement(client, {
          hareketTipi: 'STOK_GIRIS', isYeriId: ctx.plant.id, depoId: ydkDepo.id, belgeTipi: 'Sayim',
          description: 'Yedek parça açılış sayımı', firmaId: ctx.firma.id,
          satirlar: [{ item_id: item.id, quantity: kod === 'MM-YP-SPREY' ? 40 : 12, direction: 1, stock_status: 'Kullanilabilir', otomatik_parti: false }],
        });
        await client.query('COMMIT');
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      } finally {
        client.release();
      }
    });
    parcalar.push({ ...item, depo: ydkDepo.id });
  }

  // Periyodik bakım planları (günlük/haftalık/aylık kontrol listeleri + atış sayacı)
  const planlar = [];
  const planTanim = [
    [0, 'Gun', 1, 'Vardiya başı: yağ seviyesi/sıcaklığı, kaçak, güvenlik kapısı, piston ucu, sprey kontrolü'],
    [1, 'Gun', 1, 'Vardiya başı: yağ seviyesi/sıcaklığı, kaçak, güvenlik kapısı, piston ucu, sprey kontrolü'],
    [2, 'Gun', 1, 'Vardiya başı: yağ seviyesi/sıcaklığı, kaçak, güvenlik kapısı, piston ucu, sprey kontrolü'],
    [0, 'Hafta', 1, 'Haftalık: hortum ve bağlantı, filtre göstergesi, tie-bar/toggle yağlama, soğutma suyu hatları'],
    [1, 'Hafta', 1, 'Haftalık: hortum ve bağlantı, filtre göstergesi, tie-bar/toggle yağlama, soğutma suyu hatları'],
    [0, 'Ay', 1, 'Aylık: hidrolik yağ numunesi, akümülatör ön basıncı, platen paralelliği, gresleme noktaları'],
    [2, 'Ay', 1, 'Aylık: hidrolik yağ numunesi, akümülatör ön basıncı, platen paralelliği, gresleme noktaları'],
    [11, 'Hafta', 2, 'Kompresör: yağ seviyesi, hava filtresi, kondens tahliyesi'],
    [12, 'Ay', 1, 'Chiller: kondenser temizliği, fan motoru, soğutma sıvısı seviyesi'],
  ];
  for (const [eqIdx, birim, deger, not] of planTanim) {
    const e = ekipmanlar[eqIdx];
    if (!e) continue;
    const plan = await step(`plan ${e.equipment_code} ${birim}`, async () => {
      const p = await post(ctx, '/bakim/periyodik', {
        plant_id: ctx.plant.id, roof_id: cati.id, location_id: lokasyonlar[e.lokIdx]?.id, equipment_id: e.id,
        order_type_id: tipPer?.id, team_id: ekipler[eqIdx >= 11 ? 1 : 0]?.id, calendar_id: takvim?.id, is_active: true,
      });
      const baslangic = birim === 'Gun' ? '2026-12-12' : birim === 'Hafta' ? '2026-12-07' : '2026-11-16';
      await post(ctx, `/bakim/periyodik/${p.id}/takvim`, {
        cycle_value: deger, cycle_unit: birim, last_order_date: baslangic, calendar_id: takvim?.id, holiday_rule: 'sonraki',
      });
      await pool.query(`UPDATE mnt_periodic_plans SET description=$2 WHERE id=$1`, [p.id, not]).catch(() => null);
      return p;
    });
    if (plan) planlar.push({ ...plan, eqIdx });
  }
  const atisPlan = await step('plan atış sayacı', async () => {
    const e = ekipmanlar[1];
    const p = await post(ctx, '/bakim/periyodik', {
      plant_id: ctx.plant.id, roof_id: cati.id, location_id: lokasyonlar[e.lokIdx]?.id, equipment_id: e.id,
      order_type_id: tipPer?.id, team_id: ekipler[0]?.id, calendar_id: takvim?.id, is_active: true,
    });
    await post(ctx, `/bakim/periyodik/${p.id}/olcum-periyot`, { measure_id: olcum.ATIS_ADET?.id, cycle_value: 50000, last_value: 112000, current_value: 158400 });
    return p;
  });

  // Kestirimci bakım: yağ sıcaklığı limiti
  const kest = await step('kestirimci', async () => {
    const e = ekipmanlar[0];
    const k = await post(ctx, '/bakim/kestirimci', {
      plant_id: ctx.plant.id, roof_id: cati.id, predictive_name: 'DM-01 hidrolik yağ sıcaklığı', location_id: lokasyonlar[e.lokIdx]?.id,
      equipment_id: e.id, order_type_id: tipKes?.id, team_id: ekipler[0]?.id, is_active: true,
    });
    await post(ctx, `/bakim/kestirimci/${k.id}/limitler`, { measure_id: olcum.YAG_C?.id, lower_limit: 35, upper_limit: 58, action_kind: 'IS_EMRI', periodic_plan_id: planlar[0]?.id });
    await post(ctx, `/bakim/kestirimci/${k.id}/notlar`, { note_text: 'Yağ sıcaklığı 58 °C üstüne çıkarsa soğutucu kontrolü iş emri açılır.' });
    return k;
  });
  await step('kestirimci 2', async () => {
    const e = ekipmanlar[3];
    const k = await post(ctx, '/bakim/kestirimci', {
      plant_id: ctx.plant.id, roof_id: cati.id, predictive_name: 'Eritme ocağı ergiyik sıcaklığı', location_id: lokasyonlar[e.lokIdx]?.id,
      equipment_id: e.id, order_type_id: tipKes?.id, team_id: ekipler[1]?.id, is_active: true,
    });
    await post(ctx, `/bakim/kestirimci/${k.id}/limitler`, { measure_id: olcum.ERGIYIK_C?.id, lower_limit: 405, upper_limit: 440, action_kind: 'UYARI' });
    return k;
  });
  // Ölçüm kayıtları
  if (kest) {
    for (const [gun, deger] of [[10, 48], [40, 52], [75, 57], [95, 61]]) {
      await step('ölçüm kaydı', () => post(ctx, '/bakim/olcum-kayitlari', {
        equipment_id: ekipmanlar[0].id, measure_id: olcum.YAG_C?.id, value: deger, read_at: ts(addDays(START, gun), '10:30'),
        idempotency_key: `mm-yag-${gun}`,
      }));
    }
  }

  // Arıza geçmişi: 4 ay boyunca iş emirleri
  const hafta = 17;
  let sayac = 0;
  for (let k = 0; k < 28; k += 1) {
    const sen = ARIZA_SENARYOLARI[k % ARIZA_SENARYOLARI.length];
    const [eqIdx, tipKod, aciklama, cozum, saatSure, parcaIdx, hizmet] = sen;
    const e = ekipmanlar[eqIdx];
    if (!e) continue;
    const gunOfset = Math.floor((k / 28) * (hafta * 7 - 6)) + Math.floor(r() * 3);
    const tarih = workday(addDays(START, gunOfset));
    const durum = k >= 25 ? 'Devam' : (k >= 23 ? 'Planlandi' : 'Kapali');
    const ariza = await step(`arıza ${k + 1}`, () => post(ctx, '/bakim/arizalar', {
      plant_id: ctx.plant.id, roof_id: cati.id, location_id: lokasyonlar[e.lokIdx]?.id, equipment_id: e.id,
      fault_type_id: arzTip[tipKod]?.id, order_type_id: tipArz?.id, document_date: tarih,
      fault_start: ts(tarih, `0${6 + (k % 3)}:${10 + (k % 5) * 7}`), team_id: ekipler[tipKod === 'ELK' ? 1 : (tipKod === 'KLP' ? 2 : 0)]?.id,
      description: aciklama,
    }, 'marvel.uretim.dokum'));
    if (!ariza) continue;
    const woId = ariza.order?.id || ariza.maintenance_order_id || ariza.is_emri?.id || ariza.fault?.maintenance_order_id;
    sayac += 1;
    out.faults += 1;
    if (!woId) continue;
    await step(`iş emri satırları ${woId}`, () => put(ctx, `/bakim/is-emirleri/${woId}`, {
      description: `${aciklama} — ${cozum}`,
      iscilik: [{
        task_name: 'Arıza tespiti ve onarım', description: cozum, skill_level: saatSure > 5 ? 'Usta' : 'Kalfa', employee_id: emp(k).id,
        person_count: saatSure > 5 ? 2 : 1, work_hours: saatSure, unit_price: 420, currency_code: 'TRY', exchange_rate: 1,
      }],
      yedek_parca: parcaIdx != null && parcalar[parcaIdx] ? [{
        task_name: 'Parça değişimi', warehouse_id: parcalar[parcaIdx].depo, item_id: parcalar[parcaIdx].id, quantity: 1, uom_code: 'AD',
      }] : [],
      hizmet: hizmet ? [{
        task_name: 'Dış servis desteği', description: 'Yetkili servis müdahalesi', partner_id: ctx.partners.find((p) => p.partner_type === 'Tedarikci')?.id,
        item_id: parcalar[0]?.id, quantity: 1, uom_code: 'AD', unit_price: 3800 + Math.floor(r() * 2000), currency_code: 'TRY', exchange_rate: 1,
      }] : [],
      alet: saatSure >= 5 ? [{ task_name: 'Söküm / montaj', tool_name: 'Hidrolik çektirme seti', work_hours: 2, quantity: 1, unit_price: 180, currency_code: 'TRY', exchange_rate: 1 }] : [],
      notlar: [{ note_text: `Sorun: ${aciklama}. Çözüm: ${cozum}.` }],
    }));
    if (durum !== 'Planlandi' && durum !== 'Devam') {
      for (const s of ['Planlandi', 'Atandi', 'Devam Ediyor', 'Tamamlandi']) {
        await step(`durum ${woId} ${s}`, () => post(ctx, `/bakim/is-emirleri/${woId}/durum`, { status: s }));
      }
      await step(`kapat ${woId}`, () => post(ctx, `/bakim/is-emirleri/${woId}/kapat`, { close_reason: 'Arıza giderildi, makine üretime alındı.' }));
      if (parcaIdx != null && parcalar[parcaIdx]) {
        const parts = rows(await get(ctx, `/bakim/is-emirleri/${woId}/yedek-parca`).catch(() => []));
        for (const p of parts.slice(0, 1)) {
          await step(`parça çıkış ${woId}`, () => post(ctx, `/bakim/is-emirleri/${woId}/yedek-parca/${p.id}/cikis`, { onay: true }));
        }
      }
    } else if (durum === 'Planlandi') {
      await step(`durum ${woId}`, () => post(ctx, `/bakim/is-emirleri/${woId}/durum`, { status: 'Planlandi' }));
    } else {
      for (const s of ['Planlandi', 'Atandi', 'Devam Ediyor']) {
        await step(`durum ${woId} ${s}`, () => post(ctx, `/bakim/is-emirleri/${woId}/durum`, { status: s }));
      }
    }
    // Geçmiş tarihleri bu iş emrine yay
    const bas = ts(tarih, `0${6 + (k % 3)}:${10 + (k % 5) * 7}`);
    const bit = ts(tarih, `${14 + (k % 4)}:30`);
    await pool.query(
      `UPDATE maintenance_orders SET created_at=$2::timestamptz, requested_at=$2::timestamptz, document_date=$3::date,
         planned_start=$2::timestamptz, planned_end=$4::timestamptz,
         actual_start=CASE WHEN status IN ('Devam Ediyor','Tamamlandi','Kapatildi') THEN $2::timestamptz ELSE NULL END,
         actual_end=CASE WHEN status IN ('Tamamlandi','Kapatildi') THEN $4::timestamptz ELSE NULL END,
         completed_at=CASE WHEN status IN ('Tamamlandi','Kapatildi') THEN $4::timestamptz ELSE NULL END, updated_at=$4::timestamptz
       WHERE id=$1`,
      [woId, bas, tarih, bit],
    );
    await pool.query(`UPDATE mnt_history SET created_at=$2::timestamptz + (id % 7) * interval '37 minutes' WHERE entity_kind='IS_EMRI' AND entity_id=$1`, [woId, bas]);
    await pool.query(`UPDATE mnt_notes SET created_at=$2::timestamptz WHERE owner_kind='IS_EMRI' AND owner_id=$1`, [woId, bas]);
    await pool.query(`UPDATE mnt_faults SET document_date=$2::date, fault_start=$3::timestamptz, fault_end=CASE WHEN fault_end IS NULL AND $4 THEN $5::timestamptz ELSE fault_end END WHERE maintenance_order_id=$1`, [woId, tarih, bas, durum === 'Kapali', bit]).catch(() => null);
  }
  out.orders = sayac;

  // Toplu arıza: elektrik kesintisi sonrası birden çok makine
  await step('toplu arıza', async () => post(ctx, '/bakim/toplu-ariza', {
    plant_id: ctx.plant.id, roof_id: cati.id, fault_type_id: arzTip.ELK?.id, order_type_id: tipArz?.id, document_date: '2026-11-12',
    fault_start: ts('2026-11-12', '07:05'), team_id: ekipler[1]?.id, description: 'Şebeke dalgalanması sonrası pano sigorta ve sürücü kontrolü',
    kalemler: [0, 1, 4, 5].map((i) => ({ location_id: lokasyonlar[ekipmanlar[i].lokIdx]?.id, equipment_id: ekipmanlar[i].id })),
  }));

  // Periyodik bakım iş emirleri (geçmiş döngüler): plan tetikleyip tarihlere yay
  for (const p of planlar.slice(0, 6)) {
    const e = ekipmanlar[p.eqIdx];
    for (let n = 0; n < 4; n += 1) {
      const tarih = workday(addDays(START, 10 + n * 28 + p.eqIdx));
      const wo = await step(`periyodik iş emri ${p.id}/${n}`, () => post(ctx, '/bakim/is-emirleri', {
        plant_id: ctx.plant.id, roof_id: cati.id, location_id: lokasyonlar[e.lokIdx]?.id, equipment_id: e.id,
        order_type_id: tipPer?.id, order_type: 'Periyodik', document_date: tarih, team_id: ekipler[0]?.id,
        description: `Periyodik bakım — ${e.equipment_name}`, periodic_plan_id: p.id, source_kind: 'PERIYODIK',
        iscilik: [{ task_name: 'Kontrol listesi uygulaması', person_count: 1, work_hours: 1.5, unit_price: 380, currency_code: 'TRY', exchange_rate: 1, employee_id: emp(n).id }],
        notlar: [{ note_text: 'Kontrol listesi tamamlandı; sızıntı ve anormal ses yok.' }],
      }));
      if (!wo) continue;
      for (const s of ['Planlandi', 'Atandi', 'Devam Ediyor', 'Tamamlandi', 'Kapatildi']) {
        await step(`periyodik durum ${wo.id}`, () => post(ctx, `/bakim/is-emirleri/${wo.id}/durum`, { status: s, close_reason: 'Plan kapsamında tamamlandı.' }));
      }
      const bas = ts(tarih, '07:30');
      const bit = ts(tarih, '09:10');
      await pool.query(
        `UPDATE maintenance_orders SET created_at=$2::timestamptz, requested_at=$2::timestamptz, document_date=$3::date, planned_start=$2::timestamptz,
           planned_end=$4::timestamptz, actual_start=$2::timestamptz, actual_end=$4::timestamptz, completed_at=$4::timestamptz, updated_at=$4::timestamptz WHERE id=$1`,
        [wo.id, bas, tarih, bit],
      );
      await pool.query(`UPDATE mnt_history SET created_at=$2::timestamptz + (id % 5) * interval '11 minutes' WHERE entity_kind='IS_EMRI' AND entity_id=$1`, [wo.id, bas]);
      sayac += 1;
    }
  }
  out.orders = sayac;
  out.periodic = planlar.length + (atisPlan ? 1 : 0);
  log(`  bakım: ${ekipmanlar.length} ekipman, ${out.faults} arıza, ${sayac} iş emri`);
  return out;
}

module.exports = { seedBakim };
