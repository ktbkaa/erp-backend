'use strict';

/**
 * MARVEL — Üretim yan ekranları: iş istasyonları, parametreler, fason (parametre, operasyon, fiyat, tüketim, teslimat),
 * kalite stok planları, üretim planları, MRP bağımsız ihtiyaç, BOM malzeme değişikliği ve iş emri aday ekranları.
 */
const {
  START, addDays, workday, ts, rng, step, post, put, get, rows, log, pool,
} = require('./marvel-ek-common');

async function seedUretim(ctx) {
  log('\n=== Üretim yan ekranları ===');
  const f = ctx.firma;
  const out = {};
  const r = rng(8201);

  // İş istasyonları
  const istasyonlar = {
    'MM-DOKUM-01': ['Zamak döküm hücresi DM-01', 'Zamak döküm hücresi DM-02', 'Soğuk oda döküm hücresi DM-03', 'Çapak alma ve temizleme masası'],
    'MM-CNC-01': ['VMC-850 CN-01', 'VMC-850 CN-02', 'Torna TC-300 CN-03', 'Ölçüm ve kontrol masası'],
    'MM-BOYAMA': ['Kumlama kabini', 'Boya püskürtme kabini', 'Kurutma fırını', 'Montaj ve kutulama hattı'],
  };
  for (const wc of ctx.wcs) {
    for (const [i, ad] of (istasyonlar[wc.center_code] || []).entries()) {
      await step(`iş istasyonu ${ad}`, () => post(ctx, '/is-istasyonlari', { work_center_id: wc.id, station_code: `${wc.center_code}-S${i + 1}`, station_name: ad, is_active: true }));
    }
  }
  out.istasyon = Object.values(istasyonlar).flat().length;

  // Üretim parametreleri
  await step('üretim parametresi firma', () => post(ctx, '/uretim-parametreleri', {
    company_id: f.id, allow_over_production: true, over_production_pct: 5, allow_under_production: true, under_production_pct: 3,
    enforce_op_sequence: true, require_material_consume: true, auto_close_on_complete: true, description: 'Marvel varsayılan üretim kuralı', is_active: true,
  }));
  await step('üretim parametresi iş yeri', () => post(ctx, '/uretim-parametreleri', {
    company_id: f.id, plant_id: ctx.plant.id, allow_over_production: false, over_production_pct: 0, allow_under_production: true, under_production_pct: 2,
    enforce_op_sequence: true, require_material_consume: true, auto_close_on_complete: false, description: 'Gebze fabrika — limited seri kesin miktar', is_active: true,
  }));

  // Fason tanımları
  await step('fason parametre', () => post(ctx, '/fason/parametreler', {
    company_id: f.id, ship_warehouse_id: ctx.wh.hmd?.id, default_scrap_tolerance_pct: 1.5, max_scrap_pct: 4, allow_partial_delivery: true,
    allow_over_receipt: false, over_receipt_tolerance_pct: 0, qc_required: true, qc_on_receipt: true, block_production_until_qc: false,
    require_qc_before_consume: false, order_approval_required: false, auto_create_po: false, auto_create_op_demand: false,
    notes: 'Fason işlerde teslimatta kalite kontrol zorunlu',
  }));
  const operasyonlar = {};
  for (const [kod, ad, yontem, sure, kalite] of [
    ['FOP-KUM', 'Kumlama (cam bilya)', 'Adet', 0.05, false],
    ['FOP-BOYA', 'Toz boya ve fırınlama', 'Adet', 0.12, true],
    ['FOP-ELOKSAL', 'Sert eloksal', 'Kg', 0.4, true],
    ['FOP-KROM', 'Dekoratif kromaj', 'Adet', 0.25, true],
  ]) {
    operasyonlar[kod] = await step(`fason operasyon ${kod}`, () => post(ctx, '/fason/operasyonlar', {
      operation_code: kod, operation_name: ad, description: `${ad} — dış hizmet`, uom_code: yontem === 'Kg' ? 'KG' : 'AD',
      std_time_hours: sure, pricing_method: yontem, qc_required: kalite, is_active: true,
    }));
  }
  const fasoncular = (await pool.query(`SELECT id, partner_name FROM partners WHERE company_id=$1 AND is_subcontractor=TRUE ORDER BY id`, [f.id])).rows;
  for (const [i, fa] of fasoncular.entries()) {
    for (const [kod, fiyat, yontem] of [['FOP-KUM', 4.5, 'Adet'], ['FOP-BOYA', 18, 'Adet'], ['FOP-ELOKSAL', 65, 'Kg'], ['FOP-KROM', 32, 'Adet']]) {
      if (!operasyonlar[kod]) continue;
      if ((fa.partner_name.includes('Eloksal') && !['FOP-ELOKSAL', 'FOP-KROM'].includes(kod))
        || (fa.partner_name.includes('Kumlama') && !['FOP-KUM', 'FOP-BOYA'].includes(kod))) continue;
      await step(`fason fiyat ${fa.id}/${kod}`, () => post(ctx, '/fason/fiyatlar', {
        partner_id: fa.id, operation_def_id: operasyonlar[kod].id, pricing_method: yontem, unit_price: fiyat * (1 + i * 0.03), currency_code: 'TRY',
        valid_from: '2026-09-01T00:00:00+03:00', valid_to: '2027-08-31T00:00:00+03:00', min_qty: 100, notes: '2026-2027 fiyat tarifesi', is_active: true,
      }));
    }
  }

  // Fason siparişleri: sim her ay sonunda bir tane açar → tüketim + teslimat ekle, kalan sipariş açık kalsın
  const siparisler = (await pool.query(
    `SELECT id, order_no FROM subcontract_orders WHERE company_id=$1 ORDER BY id`, [f.id],
  )).rows;
  const hamEpoksi = ctx.items['MM-EPOXY'];
  for (const [i, s] of siparisler.entries()) {
    const detay = await get(ctx, `/fason/siparisler/${s.id}`).catch(() => null);
    const satir = (detay?.satirlar || detay?.lines || [])[0];
    if (!satir || i >= siparisler.length - 1) continue;
    const ord = (await pool.query('SELECT partner_id FROM subcontract_orders WHERE id=$1', [s.id])).rows[0];
    const emanet = (await pool.query('SELECT id FROM warehouses WHERE partner_id=$1 ORDER BY id LIMIT 1', [ord.partner_id])).rows[0];
    const lot = emanet ? (await pool.query(
      `SELECT lot_id FROM stock_balances WHERE warehouse_id=$1 AND item_id=$2 AND quantity>0 AND stock_status='Kullanilabilir' ORDER BY lot_id LIMIT 1`,
      [emanet.id, hamEpoksi?.id],
    )).rows[0] : null;
    const bakiye = lot ? Number((await pool.query('SELECT quantity FROM stock_balances WHERE warehouse_id=$1 AND item_id=$2 AND lot_id=$3 AND stock_status=$4', [emanet.id, hamEpoksi?.id, lot.lot_id, 'Kullanilabilir'])).rows[0]?.quantity || 0) : 0;
    if (bakiye < 1) continue;
    await step(`fason tüketim ${s.order_no}`, () => post(ctx, `/fason/siparisler/${s.id}/tuketim`, {
      satirlar: [{ item_id: hamEpoksi?.id, lot_id: lot?.lot_id || null, consumed_qty: Math.max(0, Math.min(8.5, bakiye - 0.2)), scrap_qty: 0.1, uom_code: 'KG' }], description: 'Dolum hizmeti tüketim bildirimi',
    }, 'marvel.planlama'));
    await step(`fason teslimat ${s.order_no}`, () => post(ctx, `/fason/siparisler/${s.id}/teslimat`, {
      to_warehouse_id: ctx.wh.hmd?.id, create_qc: false, description: 'Fasondan dolu ürün teslim alındı',
      satirlar: [{ order_line_id: satir.id, item_id: satir.item_id || hamEpoksi?.id, uom_code: 'KG', received_qty: Math.min(9, Number(satir.ordered_qty) || 9), accepted_qty: Math.min(9, Number(satir.ordered_qty) || 9), rejected_qty: 0 }],
    }, 'marvel.depo'));
  }

  // Kalite kontrol planı ↔ stok bağı
  let planlar = rows(await get(ctx, '/kk-kontrol-planlari'));
  if (!planlar.length) {
    for (const [kod, ad, yon] of [['GKK-ALASIM', 'Alaşım giriş kontrol planı', 'GKK'], ['CKK-FIGUR', 'Figür çıkış kontrol planı', 'CKK']]) {
      const p = await step(`kk planı ${kod}`, () => post(ctx, '/kk-kontrol-planlari', {
        plan_code: kod, plan_name: ad, direction: yon,
        kriterler: yon === 'GKK' ? [
          { criterion_code: 'AL', criterion_name: 'Alüminyum (Al) % — Zamak 3: 3,7–4,3', measurement_type: 'Sayisal', min_value: 3.7, max_value: 4.3, uom_code: 'KG', is_required: true },
          { criterion_code: 'MG', criterion_name: 'Magnezyum (Mg) % — 0,02–0,06', measurement_type: 'Sayisal', min_value: 0.02, max_value: 0.06, uom_code: 'KG', is_required: true },
          { criterion_code: 'CU', criterion_name: 'Bakır (Cu) % — en çok 0,10', measurement_type: 'Sayisal', min_value: 0, max_value: 0.1, uom_code: 'KG', is_required: true },
          { criterion_code: 'PB', criterion_name: 'Kurşun (Pb) % — en çok 0,005', measurement_type: 'Sayisal', min_value: 0, max_value: 0.005, uom_code: 'KG', is_required: true },
        ] : [
          { criterion_code: 'GORSEL', criterion_name: 'Görsel yüzey (A bölgesi)', measurement_type: 'Sayisal', min_value: 0, max_value: 0, uom_code: 'AD', is_required: true },
          { criterion_code: 'AGIRLIK', criterion_name: 'Ağırlık sapması', measurement_type: 'Sayisal', min_value: -3, max_value: 3, uom_code: 'AD', is_required: true },
        ],
      }, 'marvel.kalite'));
      if (p) planlar.push(p);
    }
  }
  const gkkPlan = planlar.find((p) => p.direction === 'GKK' || p.plan_code?.startsWith('GKK')) || planlar[0];
  const ckkPlan = planlar.find((p) => p.direction === 'CKK' || p.plan_code?.startsWith('CKK')) || planlar[1] || planlar[0];
  for (const kod of ['MM-ZN-AL', 'MM-AL-6061']) {
    if (ctx.items[kod] && gkkPlan) await step(`kk stok planı ${kod}`, () => post(ctx, '/kk-stok-planlari', { item_id: ctx.items[kod].id, plan_id: gkkPlan.id, direction: 'GKK', is_active: true }));
  }
  for (const kod of ['MM-MAM-IRONMAN', 'MM-MAM-SPIDER', 'MM-MAM-THOR']) {
    if (ctx.items[kod] && ckkPlan) await step(`kk stok planı ${kod}`, () => post(ctx, '/kk-stok-planlari', { item_id: ctx.items[kod].id, plan_id: ckkPlan.id, direction: 'CKK', is_active: true }));
  }

  // Üretim planları (gelecek dönem + geçmiş)
  const planUrunler = ['MM-MAM-IRONMAN', 'MM-MAM-SPIDER', 'MM-MAM-IRONMAN', 'MM-MAM-SPIDER', 'MM-MAM-IRONMAN', 'MM-MAM-SPIDER'];
  for (const [i, kod] of planUrunler.entries()) {
    const baslangic = workday(addDays(START, 14 + i * 24));
    await step(`üretim planı ${i}`, () => post(ctx, '/uretim-planlari', {
      company_id: f.id, plant_id: ctx.plant.id, item_id: ctx.items[kod]?.id, uom_code: 'AD', quantity: 120 + i * 20,
      planned_start: ts(baslangic, '08:00'), delivery_date: addDays(baslangic, 21), is_fixed: i < 4, material: true,
      status: i < 4 ? 'Kapali' : (i === 4 ? 'Baslatildi' : 'Acik'), description: `Dönem ${i + 1} ana üretim planı`,
    }, 'marvel.planlama'));
  }

  await step('MRP parametre seti', () => post(ctx, '/mrp/parametreler', {
    parameter_code: 'MARVEL-STD', company_id: f.id, plant_id: ctx.plant.id, description: 'Marvel standart MRP: 90 gün ufuk, güvenlik stoğu ve parti büyüklüğü dikkate alınır',
    is_active: true, start_date: '2026-09-01', end_date: '2027-03-31', notes: 'Haftalık çalıştırılır',
  }, 'marvel.planlama'));
  // MRP bağımsız ihtiyaç (tahmin / bütçe)
  for (const [i, [kod, miktar, kaynak]] of [
    ['MM-MAM-IRONMAN', 300, 'Tahmin'], ['MM-MAM-SPIDER', 250, 'Tahmin'], ['MM-MAM-IRONMAN', 500, 'Bütçe'], ['MM-ZN-AL', 4000, 'Manuel'], ['MM-PAK-KUTU', 1200, 'Manuel'], ['MM-MAM-SPIDER', 400, 'Bütçe'],
  ].entries()) {
    await step(`bağımsız ihtiyaç ${i}`, () => post(ctx, '/mrp/bagimsiz-ihtiyaclar', {
      requirement_no: `BI-2026-${String(i + 1).padStart(3, '0')}`, item_id: ctx.items[kod]?.id, quantity: miktar, requirement_date: addDays('2026-12-14', 14 + i * 21),
      source: kaynak, company_id: f.id, plant_id: ctx.plant.id, uom_code: kod.startsWith('MM-MAM') ? 'AD' : (kod === 'MM-ZN-AL' ? 'KG' : 'AD'),
      description: kaynak === 'Tahmin' ? 'Yılbaşı koleksiyon sezonu talep tahmini' : 'Yıllık satış bütçesi',
    }, 'marvel.planlama'));
  }
  await step('MRP çalıştır', () => post(ctx, '/mrp/hesapla', { company_id: f.id, plant_id: ctx.plant.id, horizon_days: 90 }, 'marvel.planlama').catch(() => post(ctx, '/mrp/calistir', { company_id: f.id, plant_id: ctx.plant.id }, 'marvel.planlama')));

  // BOM malzeme değişikliği (boya markası değişimi)
  const eski = ctx.items['MM-BOYA'];
  const yeni = ctx.items['MM-BOYA-MAT'];
  const bom = (await pool.query(`SELECT id FROM boms WHERE company_id=$1 ORDER BY id LIMIT 1`, [f.id])).rows[0];
  if (eski && yeni) {
    await step('BOM malzeme değişikliği', () => post(ctx, '/bom/malzeme-degisikligi', { eski_stok_id: eski.id, yeni_stok_id: yeni.id, agac_id: bom?.id, description: 'Metalik boya tedarikçi değişimi; mat metalik alternatif' }, 'marvel.arge'));
  }

  // Aday ekranlar: açık satış siparişleri + onay bekleyen iş emirleri
  const mus = ctx.partners.filter((p) => p.partner_type === 'Musteri');
  const fgCast = ctx.items['MM-MAM-IRONMAN'];
  const fgCnc = ctx.items['MM-MAM-SPIDER'];
  for (const [i, [urun, adet]] of [[fgCast, 60], [fgCnc, 40], [fgCast, 80]].entries()) {
    await step(`açık satış siparişi ${i}`, () => post(ctx, '/sales_orders', {
      order_type: 'SatisSiparis', partner_id: mus[i % Math.max(mus.length, 1)]?.id, order_date: addDays('2026-12-07', i), status: 'Onayli',
      company_id: f.id, plant_id: ctx.plant.id, warehouse_id: ctx.wh.mam?.id, description: 'Yılbaşı koleksiyon ön siparişi',
      kalemler: [{ item_id: urun?.id, quantity: adet, unit_price: Number(urun?.sales_price) || 4200, stock_uom: 'AD', warehouse_id: ctx.wh.mam?.id }],
    }, 'marvel.satis'));
  }
  const bomRows = (await pool.query(`SELECT b.id, b.finished_good_item_id AS item_id FROM boms b WHERE b.company_id=$1`, [f.id])).rows;
  const routeRows = (await pool.query(`SELECT id, item_id FROM routings WHERE company_id=$1`, [f.id])).rows;
  for (const [i, [urun, adet]] of [[fgCast, 50], [fgCnc, 30]].entries()) {
    const b = bomRows.find((x) => Number(x.item_id) === Number(urun?.id)) || bomRows[0];
    const rt = routeRows.find((x) => Number(x.item_id) === Number(urun?.id)) || routeRows[0];
    await step(`onay bekleyen iş emri ${i}`, () => post(ctx, '/uretim-emirleri', {
      item_id: urun?.id, product_bom_id: b?.id, route_id: rt?.id, plant_id: ctx.plant.id, company_id: f.id,
      component_warehouse_id: ctx.wh.hmd?.id, fg_warehouse_id: ctx.wh.mam?.id, wip_warehouse_id: i ? ctx.wh.cnc_wip?.id : ctx.wh.dok_wip?.id,
      planned_quantity: adet, status: 'OnayBekliyor', start_date: addDays('2026-12-14', i * 3), description: 'Yılbaşı serisi — onay bekliyor',
    }, 'marvel.planlama'));
  }
  await seedHizliGiris(ctx);
  log('  üretim yan ekranları tamam');
  return out;
}

async function seedHizliGiris(ctx) {
  const { firma: f } = ctx;
  // Hızlı üretim girişleri: üretimdeki emirlere kısmi giriş
  const devam = (await pool.query(
    `SELECT id, planned_quantity, fg_warehouse_id, component_warehouse_id FROM production_orders
      WHERE company_id=$1 AND status='Uretimde' AND COALESCE(is_deleted,false)=false ORDER BY id DESC LIMIT 6`, [f.id],
  )).rows;
  for (const [i, o] of devam.entries()) {
    const miktar = Math.max(1, Math.round(Number(o.planned_quantity) * (0.25 + (i % 3) * 0.1)));
    await step(`hızlı giriş malzeme tamamlama ${o.id}`, async () => {
      const { createStockMovement } = require('../../src/services/stokHareketService');
      const bil = (await pool.query(
        `SELECT item_id, COALESCE(warehouse_id, $2) AS depo, planned_quantity - consumed_quantity AS eksik
           FROM production_order_components WHERE order_id = $1`, [o.id, o.component_warehouse_id],
      )).rows.filter((r) => Number(r.eksik) > 0 && r.depo);
      if (!bil.length) return;
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        await createStockMovement(client, {
          hareketTipi: 'STOK_GIRIS', isYeriId: ctx.plant.id, depoId: bil[0].depo, belgeTipi: 'Sayim',
          description: 'Vardiya öncesi hat besleme sayımı', firmaId: f.id,
          satirlar: bil.map((r) => ({ item_id: r.item_id, quantity: Math.ceil(Number(r.eksik)) + 5, direction: 1, stock_status: 'Kullanilabilir', otomatik_parti: false })),
        });
        await client.query('COMMIT');
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      } finally {
        client.release();
      }
    });
    await step(`hızlı üretim girişi ${o.id}`, () => post(ctx, '/uretim-girisleri', {
      order_id: o.id, quantity: miktar, consume_materials: true, product_warehouse_id: o.fg_warehouse_id, quick: true, source_type: 'Hizli',
      description: 'Vardiya sonu hızlı giriş',
    }, 'marvel.uretim.dokum'));
  }
}

module.exports = { seedUretim, seedHizliGiris };
