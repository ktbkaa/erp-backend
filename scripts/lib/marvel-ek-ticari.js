'use strict';

/**
 * MARVEL — CRM, satış ve satınalma yan ekranları (kontak, plan, faaliyet, görev, ajanda, anlaşma, alış irsaliyesi,
 * iade faturaları, seri numaraları) için 4 aylık veri.
 */
const {
  START, addDays, workday, ts, rng, step, post, put, get, rows, log, pool,
} = require('./marvel-ek-common');
const { faturaTarihineCek } = require('./marvel-tarih-hizala');
const { createPartner } = require('./marvel-master');

async function seedTicari(ctx) {
  log('\n=== Ticari yan ekranlar: CRM, anlaşma, irsaliye, iade, seri ===');
  const r = rng(8301);
  const f = ctx.firma;
  const out = {};
  const owner = ctx.users.owner?.id || 1;

  // Ek müşteriler (ihracat dahil)
  const yeni = [
    ['Nova Hobi ve Koleksiyon A.Ş.', 'Musteri', ['3456789011', 'Beşiktaş', 'İstanbul', 'Beşiktaş', '34353', 'TRY']],
    ['Retro Raf Oyuncak Ltd. Şti.', 'Musteri', ['3456789012', 'Kızılay', 'Ankara', 'Çankaya', '06420', 'TRY']],
    ['Collector\'s Hub GmbH', 'Musteri', ['DE811223344', 'Hamburg-Mitte', 'Hamburg', 'Hamburg', '20095', 'EUR']],
    ['Gebze Kumlama ve Boya Hizmetleri Ltd.', 'Tedarikci', ['4567890121', 'Gebze', 'Kocaeli', 'Gebze', '41400', 'TRY']],
    ['Dilovası Eloksal Sanayi A.Ş.', 'Tedarikci', ['4567890122', 'Dilovası', 'Kocaeli', 'Dilovası', '41455', 'TRY']],
    ['Hidro-Pnömatik Yedek Parça Ltd.', 'Tedarikci', ['4567890123', 'Tuzla', 'İstanbul', 'Tuzla', '34940', 'TRY']],
  ];
  const partners = {};
  for (const [ad, tip, [vkn, vd, il, ilce, pk, pb]] of yeni) {
    const mevcut = (await pool.query('SELECT * FROM partners WHERE company_id=$1 AND partner_name=$2', [f.id, ad])).rows[0];
    let p = mevcut;
    if (!p) {
      p = await createPartner(pool, { name: ad, type: tip, companyId: f.id, plantId: ctx.plant.id, tag: 'METAL-MARVEL-SIM' });
      await pool.query(
        `UPDATE partners SET tax_id=$2, tax_office=$3, province=$4, district=$5, postal_code=$6, currency_code=$7,
           country=$8, is_subcontractor=$9 WHERE id=$1`,
        [p.id, vkn, vd, il, ilce, pk, pb, pb === 'EUR' ? 'Almanya' : 'Türkiye', ad.includes('Kumlama') || ad.includes('Eloksal')],
      );
    }
    partners[ad] = p;
  }
  out.partners = Object.keys(partners).length;
  const musteriler = ctx.partners.filter((p) => p.partner_type === 'Musteri');
  const tedarikciler = ctx.partners.filter((p) => p.partner_type === 'Tedarikci');
  const mus = musteriler[0];
  const mus2 = musteriler[1] || musteriler[0];
  const ted = tedarikciler[0];
  const leads = (await pool.query('SELECT id FROM crm_leads WHERE company_id=$1 ORDER BY id', [f.id])).rows;
  const opps = (await pool.query('SELECT id FROM crm_opportunities WHERE company_id=$1 ORDER BY id', [f.id])).rows;
  const tipId = (await pool.query('SELECT id FROM crm_activity_types WHERE is_active ORDER BY id')).rows;

  // CRM: kontaklar, planlar, faaliyetler, görevler, ajanda
  const kontaklar = [
    ['Selin', 'Aydın', 'Satın Alma Müdürü', mus?.id, null], ['Burak', 'Kaya', 'Operasyon Sorumlusu', mus?.id, null],
    ['Derya', 'Yurt', 'Kategori Yöneticisi', mus2?.id, null], ['Tolga', 'Erim', 'Mağaza Müdürü', mus2?.id, null],
    ['Hakan', 'Bozkurt', 'Kurucu', null, leads[0]?.id], ['Jana', 'Meier', 'Einkauf', partners["Collector's Hub GmbH"]?.id, null],
  ];
  for (const [ad, soyad, unvan, partnerId, leadId] of kontaklar) {
    await step(`kontak ${ad}`, () => post(ctx, '/crm-kontaklar', {
      first_name: ad, last_name: soyad, title: unvan, email: `${ad.toLowerCase()}.${soyad.toLowerCase()}@ornek.demo`, phone: '0532 555 01 0' + (kontaklar.length % 9),
      partner_id: partnerId, lead_id: leadId, is_primary: true, company_id: f.id, notes: 'Marvel satış ekibi tarafından eklendi',
    }, 'marvel.satis'));
  }
  const planlar = [];
  for (let i = 0; i < 5; i += 1) {
    const tarih = workday(addDays(START, 14 + i * 22));
    const p = await step(`faaliyet planı ${i}`, () => post(ctx, '/crm-faaliyet-planlari', {
      customer_type: 'Musteri', partner_id: (i % 2 ? mus2 : mus)?.id, opportunity_id: opps[i % Math.max(opps.length, 1)]?.id,
      activity_type_id: tipId[i % Math.max(tipId.length, 1)]?.id, entered_by_id: owner, assignee_id: owner, plant_id: ctx.plant.id,
      start_date: ts(tarih, '10:00'), subject: ['Fuar sonrası ziyaret', 'Numune sunumu', 'Fiyat görüşmesi', 'Yeni seri tanıtımı', 'Yıllık sözleşme toplantısı'][i],
      description: 'Müşteri ilişkileri planı', company_id: f.id,
    }, 'marvel.satis'));
    if (p) planlar.push({ ...p, tarih });
  }
  for (let i = 0; i < 9; i += 1) {
    const tarih = workday(addDays(START, 7 + i * 13));
    await step(`faaliyet ${i}`, () => post(ctx, '/crm-faaliyetler', {
      customer_type: 'Musteri', partner_id: (i % 2 ? mus2 : mus)?.id, opportunity_id: opps[i % Math.max(opps.length, 1)]?.id,
      plan_id: planlar[i % Math.max(planlar.length, 1)]?.id, activity_type_id: tipId[i % Math.max(tipId.length, 1)]?.id,
      entered_by_id: owner, plant_id: ctx.plant.id, start_date: ts(tarih, '14:30'), spent_minutes: 30 + (i % 4) * 20,
      subject: ['Telefon görüşmesi', 'Mağaza ziyareti', 'Teklif takibi', 'Numune geri bildirimi', 'Fuar görüşmesi', 'Fiyat revizyonu', 'Teslimat bilgilendirme', 'İade görüşmesi', 'Yıllık plan toplantısı'][i],
      description: 'Görüşme notları sisteme işlendi.', status: i < 8 ? 'Tamamlandi' : 'Acik', company_id: f.id,
    }, 'marvel.satis'));
  }
  for (let i = 0; i < 7; i += 1) {
    await step(`görev ${i}`, () => post(ctx, '/crm-gorevler', {
      title: ['Teklifi hazırla', 'Numune gönder', 'Fiyat listesini güncelle', 'Sözleşme taslağını ilet', 'Fuar katılımını planla', 'Müşteri memnuniyet anketi', 'Yeni seri duyurusu'][i],
      description: 'CRM görev kaydı', owner_id: owner, partner_id: (i % 2 ? mus2 : mus)?.id, opportunity_id: opps[i % Math.max(opps.length, 1)]?.id,
      priority: i % 3 === 0 ? 'Yuksek' : 'Normal', status: i < 4 ? 'Tamamlandi' : 'Acik', due_date: addDays(START, 20 + i * 15), company_id: f.id,
    }, 'marvel.satis'));
  }
  for (let i = 0; i < 8; i += 1) {
    const tarih = addDays(START, 25 + i * 14);
    await step(`ajanda ${i}`, () => post(ctx, '/crm-ajanda', {
      title: ['Kaplan koleksiyon sunumu', 'GeekZone bayi toplantısı', 'Nova Hobi numune görüşmesi', 'Retro Raf fiyat görüşmesi', 'Hamburg fuarı hazırlığı', 'İhracat sözleşme görüşmesi', 'Yılsonu satış değerlendirmesi', 'Yeni seri lansman planı'][i],
      start_at: ts(tarih, '11:00'), end_at: ts(tarih, '12:00'), type: 'Toplanti', partner_id: (i % 2 ? mus2 : mus)?.id,
      opportunity_id: opps[i % Math.max(opps.length, 1)]?.id, user_code: 'owner', description: 'Satış takvimi',
    }, 'marvel.satis'));
  }

  // Satınalma anlaşması (alaşım)
  const alasim = ctx.items['MM-ZN-AL'];
  const anlasma = await step('satınalma anlaşması', () => post(ctx, '/satin-alma-anlasmalari', {
    company_id: f.id, partner_id: ted?.id, start_date: '2026-09-01', end_date: '2027-08-31', currency_code: 'TRY', status: 'Onayli',
    description: 'Zamak 3 külçe yıllık çerçeve anlaşması (LME bazlı)',
    satirlar: [{ item_id: alasim?.id, quantity: 60000, uom_code: 'KG', unit_price: 172 }],
  }, 'marvel.sa'));
  out.anlasma = anlasma?.id || null;
  await step('satınalma anlaşması 2', () => post(ctx, '/satin-alma-anlasmalari', {
    company_id: f.id, partner_id: tedarikciler[2]?.id || ted?.id, start_date: '2026-10-01', end_date: '2027-03-31', currency_code: 'TRY', status: 'Onayli',
    description: 'Limited Edition kutu ve EVA taşıyıcı çerçeve anlaşması',
    satirlar: [{ item_id: ctx.items['MM-PAK-KUTU']?.id, quantity: 8000, uom_code: 'AD', unit_price: 82 }],
  }, 'marvel.sa'));

  // Alış irsaliyeleri (tedarikçi) mal kabul ile eşleşecek siparişler üzerinden
  const pos = (await pool.query(
    `SELECT po.id, po.order_no, po.partner_id, po.order_date FROM purchase_orders po WHERE po.company_id=$1 AND po.status IN ('Onayli','KismiTeslim','Kapali') ORDER BY po.id`,
    [f.id],
  )).rows;
  for (const [i, po] of pos.slice(0, 5).entries()) {
    const sat = (await pool.query('SELECT item_id, quantity, unit_price FROM purchase_order_lines WHERE purchase_order_id=$1 ORDER BY id LIMIT 1', [po.id])).rows[0];
    if (!sat) continue;
    await step(`alış irsaliyesi ${po.order_no}`, () => post(ctx, '/tedarikci-irsaliyeleri', {
      delivery_note_no: `TED-IRS-${String(2026000 + i + 40)}`, partner_id: po.partner_id, purchase_order_id: po.id,
      delivery_date: po.order_date ? String(po.order_date).slice(0, 10) : addDays(START, 10 + i * 20), status: 'Kapali',
      description: 'Tedarikçi sevk irsaliyesi — fiziksel teslim ile karşılaştırıldı',
      satirlar: [{ item_id: sat.item_id, quantity: Math.min(Number(sat.quantity), 400), accepted_quantity: Math.min(Number(sat.quantity), 400), uom_code: 'KG', unit_price: Number(sat.unit_price) || 0, vat_rate: 20 }],
    }, 'marvel.depo'));
  }

  // İade faturaları: alış iade (mal kabul) ve satış iade (irsaliye)
  const gr = (await pool.query(
    `SELECT gr.id, po.partner_id FROM goods_receipts gr JOIN purchase_orders po ON po.id=gr.purchase_order_id
      WHERE gr.company_id=$1 ORDER BY gr.id DESC LIMIT 3`, [f.id],
  )).rows;
  for (const [i, g] of gr.entries()) {
    const sat = (await pool.query(
      `SELECT l.item_id, l.quantity FROM goods_receipt_lines l WHERE l.receipt_id=$1 ORDER BY l.id LIMIT 1`, [g.id],
    )).rows[0];
    if (!sat) continue;
    await step(`alış iade faturası ${g.id}`, async () => {
      const inv = await post(ctx, '/invoices', {
        invoice_type: 'AlisIade', customer_invoice_ref: `IADE-TED-${String(2026110 + i)}`, partner_id: g.partner_id, invoice_date: addDays('2026-11-10', i * 9), goods_receipt_id: g.id, status: 'Taslak',
        description: 'Uygunsuz alaşım partisi iadesi (kimyasal analiz sınır dışı)', company_id: f.id,
        satirlar: [{ item_id: sat.item_id, quantity: 20, unit_price: 175 }],
      }, 'marvel.finans');
      // Alış faturası 3-way match ister; iade miktarı kabulden az olduğu için fark manuel onaylanır.
      await post(ctx, `/invoices/${inv.id}/eslestir`, {}, 'marvel.finans');
      await post(ctx, `/invoices/${inv.id}/eslestirme-onay`, {}, 'marvel.finans');
      await post(ctx, `/invoices/${inv.id}/muhasebelestir`, {}, 'marvel.finans');
      await faturaTarihineCek(pool, inv.id);
      return inv;
    });
  }
  const dn = (await pool.query(
    `SELECT dn.id, dn.partner_id FROM delivery_notes dn WHERE dn.company_id=$1 AND dn.status IN ('Onayli','FaturayaDonustu') ORDER BY dn.id DESC LIMIT 3`, [f.id],
  )).rows;
  for (const [i, d] of dn.entries()) {
    const sat = (await pool.query(`SELECT item_id FROM delivery_note_lines WHERE delivery_note_id=$1 ORDER BY id LIMIT 1`, [d.id])).rows[0];
    if (!sat) continue;
    await step(`satış iade faturası ${d.id}`, async () => {
      const inv = await post(ctx, '/invoices', {
        invoice_type: 'SatisIade', partner_id: d.partner_id, invoice_date: addDays('2026-11-18', i * 7), delivery_note_id: d.id, status: 'Taslak',
        description: 'Boya hatası nedeniyle müşteri iadesi', company_id: f.id,
        satirlar: [{ item_id: sat.item_id, quantity: 2 + i, unit_price: 4200 }],
      }, 'marvel.finans');
      await post(ctx, `/invoices/${inv.id}/muhasebelestir`, {}, 'marvel.finans');
      await faturaTarihineCek(pool, inv.id);
      return inv;
    });
  }

  // Seri numaraları (limited edition numaralı figürler)
  const fg = ctx.items['MM-MAM-IRONMAN'];
  if (fg && ctx.wh.mam) {
    for (let i = 1; i <= 24; i += 1) {
      await step(`seri ${i}`, () => post(ctx, '/stok-serileri', {
        item_id: fg.id, serial_no: `IM-LE-2026-${String(i).padStart(4, '0')}`, warehouse_id: ctx.wh.mam.id,
        status: i <= 16 ? 'SevkEdildi' : (i === 17 ? 'Hurda' : 'Depoda'),
      }, 'marvel.depo'));
    }
  }
  log('  ticari yan ekranlar tamam');
  return out;
}

module.exports = { seedTicari };
