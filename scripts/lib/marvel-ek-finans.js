'use strict';

/**
 * MARVEL — Finans yan ekranları: sabit kıymetler, GL bütçeleri, nakit hareketleri, banka mutabakatı.
 */
const {
  START, END, addDays, workday, step, post, get, rows, log, pool, rng,
} = require('./marvel-ek-common');

async function seedFinans(ctx) {
  log('\n=== Finans yan ekranları ===');
  const f = ctx.firma;
  const r = rng(8401);
  const out = {};

  // Ödeme koşulları, vergi kodları, hesap belirleme kuralları
  for (const [kod, ad, gun] of [['MM-PESIN', 'Marvel peşin', 0], ['MM-30', 'Marvel 30 gün vadeli', 30], ['MM-45', 'Marvel 45 gün vadeli', 45], ['MM-60', 'Marvel 60 gün vadeli', 60], ['MM-CEK90', 'Marvel 90 gün çek', 90]]) {
    await step(`ödeme koşulu ${kod}`, () => post(ctx, '/odeme-kosullari', { term_code: kod, term_name: ad, due_days: gun, description: `${ad} — Marvel standart koşul`, is_active: true }));
  }
  for (const [kod, ad, tur, oran] of [['KDV0', 'KDV %0 (ihracat istisnası)', 'KDV', 0], ['KDV1', 'KDV %1', 'KDV', 1], ['KDV10', 'KDV %10', 'KDV', 10], ['KDV20', 'KDV %20', 'KDV', 20], ['STP20', 'Serbest meslek stopajı %20', 'Stopaj', 20]]) {
    await step(`vergi kodu ${kod}`, () => post(ctx, '/finans-vergi-kodlari', {
      company_id: f.id, tax_code: kod, tax_name: ad, country_code: 'TR', tax_type: tur, rate: oran, output_tax_account_code: '391.01.001', input_tax_account_code: '191.01.001', is_active: true,
    }));
  }
  for (const [kod, tip, borc, alacak, ac] of [
    ['SATIS-YI', 'Satis', '120.01.001', '600.01.001', 'Yurt içi satış faturası: alıcılar / yurt içi satışlar'],
    ['ALIS-HM', 'Alis', '150.01.001', '320.01.001', 'Hammadde alış faturası: hammaddeler / yurt içi borçlar'],
  ]) {
    await step(`hesap kuralı ${kod}`, () => post(ctx, '/hesap-belirleme-kurallari', { company_id: f.id, rule_code: kod, document_type: tip, debit_account_code: borc, credit_account_code: alacak, description: ac, is_active: true }));
  }

  // Sabit kıymetler (bakım ekipmanlarıyla uyumlu)
  const kiymetler = [
    ['SK-DM01', 'Zamak sıcak oda döküm makinesi 80T', 'MAKINE', '2022-04-18', 3850000, 120],
    ['SK-DM02', 'Zamak sıcak oda döküm makinesi 125T', 'MAKINE', '2023-03-02', 5200000, 120],
    ['SK-DM03', 'Basınçlı döküm makinesi 250T soğuk oda', 'MAKINE', '2021-09-14', 7400000, 120],
    ['SK-CN01', 'CNC dik işleme merkezi VMC-850 #1', 'MAKINE', '2023-11-22', 4600000, 96],
    ['SK-CN02', 'CNC dik işleme merkezi VMC-850 #2', 'MAKINE', '2023-11-22', 4600000, 96],
    ['SK-CN03', 'CNC torna merkezi TC-300', 'MAKINE', '2024-03-08', 3100000, 96],
    ['SK-EO01', 'Eritme ve bekletme ocağı 500 kg', 'MAKINE', '2022-01-10', 1450000, 120],
    ['SK-KP01', 'Vidalı hava kompresörü 37 kW', 'MAKINE', '2021-07-12', 690000, 84],
    ['SK-BY01', 'Toz boya kurutma fırını', 'MAKINE', '2022-06-01', 1750000, 120],
    ['SK-KLP', 'Kalıp seti (Iron Man, Thor, Hulk)', 'KALIP', '2025-02-20', 2900000, 60],
    ['SK-ARC', 'Hizmet aracı (panelvan)', 'TASIT', '2024-08-15', 1250000, 60],
    ['SK-ERP', 'Sunucu ve ağ altyapısı', 'DEMIRBAS', '2025-06-30', 780000, 60],
  ];
  for (const [kod, ad, sinif, tarih, tutar, ay] of kiymetler) {
    await step(`sabit kıymet ${kod}`, () => post(ctx, '/sabit-kiymetler', {
      asset_code: kod, asset_name: ad, company_id: f.id, class_code: sinif, acquisition_date: tarih, acquisition_cost: tutar,
      depreciation_method: sinif === 'TASIT' ? 'Azalan' : 'DuzHat', useful_life_months: ay, status: 'Aktif',
    }, 'marvel.finans'));
  }

  // GL bütçesi (2026 yılı, aylık)
  const hesaplar = (await pool.query(
    `SELECT account_code FROM gl_accounts WHERE (company_id=$1 OR company_id IS NULL) AND account_code ~ '^[0-9]{3}\\.[0-9]{2}\\.[0-9]{3}$' ORDER BY account_code LIMIT 8`, [f.id],
  )).rows.map((x) => x.account_code);
  const satirlar = [];
  for (const kod of hesaplar.slice(0, 6)) {
    for (let ay = 9; ay <= 12; ay += 1) satirlar.push({ account_code: kod, period_no: ay, budget_amount: Math.round((200000 + r() * 800000) / 1000) * 1000, description: 'Plan' });
  }
  await step('GL bütçe 2026', () => post(ctx, '/gl-butceler', {
    budget_code: 'MM-BUT-2026', budget_name: 'Metal Marvel 2026 Son Dönem Bütçesi', company_id: f.id, fiscal_year: 2026, currency_code: 'TRY', status: 'Onayli',
    description: 'Eylül–Aralık dönemi gelir/gider bütçesi', satirlar,
  }, 'marvel.finans'));
  await step('GL bütçe 2027 taslak', () => post(ctx, '/gl-butceler', {
    budget_code: 'MM-BUT-2027', budget_name: 'Metal Marvel 2027 Taslak Bütçe', company_id: f.id, fiscal_year: 2027, currency_code: 'TRY', status: 'Taslak',
    description: 'Yeni yıl bütçe çalışması',
    satirlar: hesaplar.slice(0, 3).map((kod, i) => ({ account_code: kod, period_no: 1 + i, budget_amount: 450000 + i * 50000, description: 'Taslak' })),
  }, 'marvel.finans'));

  // Banka hesabı, nakit hareketleri ve mutabakat
  const banka = (await pool.query(`SELECT id FROM fin_bank_accounts WHERE company_id=$1 ORDER BY id LIMIT 1`, [f.id])).rows[0];
  const kasa = (await pool.query(`SELECT id FROM fin_cash_accounts WHERE company_id=$1 ORDER BY id LIMIT 1`, [f.id])).rows[0];
  const musteri = ctx.partners.find((p) => p.partner_type === 'Musteri');
  const tedarikci = ctx.partners.find((p) => p.partner_type === 'Tedarikci');
  if (banka) {
    const hareketler = [
      ['Giris', 245000, 'Müşteri tahsilatı — Kaplan Koleksiyon', musteri, 5], ['Cikis', 128400, 'Alaşım tedarikçisi ödemesi', tedarikci, 9],
      ['Cikis', 86500, 'SGK ve vergi ödemesi', null, 14], ['Giris', 312000, 'Müşteri tahsilatı — GeekZone', musteri, 22],
      ['Cikis', 54200, 'Elektrik ve doğalgaz faturası', null, 31], ['Cikis', 412000, 'Maaş ödemesi (bordro)', null, 38],
      ['Giris', 198000, 'Müşteri tahsilatı', musteri, 52], ['Cikis', 61800, 'Kumlama/boya fason ödemesi', tedarikci, 64],
      ['Cikis', 405000, 'Maaş ödemesi (bordro)', null, 69], ['Giris', 276500, 'İhracat tahsilatı (EUR karşılığı TL)', musteri, 80],
      ['Cikis', 47500, 'Kira ve ortak gider', null, 88], ['Cikis', 418000, 'Maaş ödemesi (bordro)', null, 100],
    ];
    for (const [yon, tutar, aciklama, partner, gun] of hareketler) {
      await step(`nakit hareketi ${aciklama}`, () => post(ctx, '/finans-nakit/hareketler', {
        movement_date: workday(addDays(START, gun)), direction: yon, amount: tutar, currency_code: 'TRY', bank_account_id: banka.id,
        partner_id: partner?.id || null, description: aciklama, muhasebelestir: false,
      }, 'marvel.finans'));
    }
    await step('kasa hareketi', async () => kasa && post(ctx, '/finans-nakit/hareketler', {
      movement_date: '2026-11-20', direction: 'Cikis', amount: 3850, currency_code: 'TRY', cash_account_id: kasa.id, description: 'Küçük masraf: temizlik ve kırtasiye', muhasebelestir: false,
    }, 'marvel.finans'));
    await step('banka mutabakatı Kasım', () => post(ctx, '/banka-mutabakat', {
      company_id: f.id, bank_account_id: banka.id, statement_date: '2026-11-30', reference_no: 'EKSTRE-2026-11', opening_balance: 1250000, closing_balance: 1520400,
      currency_code: 'TRY', status: 'Eslesiyor', description: 'Kasım ayı banka ekstresi',
      satirlar: [
        { value_date: '2026-11-03', amount: 245000, direction: 1, counterparty_name: 'Kaplan Koleksiyon Dünyası', description: 'Havale', external_ref: 'HVL-8841' },
        { value_date: '2026-11-07', amount: 128400, direction: -1, counterparty_name: 'Anadolu Alaşım Tedarik A.Ş.', description: 'Tedarikçi ödemesi', external_ref: 'HVL-8902' },
        { value_date: '2026-11-15', amount: 412000, direction: -1, counterparty_name: 'Maaş ödemesi', description: 'Toplu maaş', external_ref: 'TOP-1115' },
        { value_date: '2026-11-21', amount: 312000, direction: 1, counterparty_name: 'GeekZone Figür Mağazaları', description: 'Havale', external_ref: 'HVL-9017' },
      ],
    }, 'marvel.finans'));
    await step('banka mutabakatı Aralık', () => post(ctx, '/banka-mutabakat', {
      company_id: f.id, bank_account_id: banka.id, statement_date: '2026-12-10', reference_no: 'EKSTRE-2026-12-10', opening_balance: 1520400, closing_balance: 1690000,
      currency_code: 'TRY', status: 'Taslak', description: 'Aralık ayı ilk dekad ekstresi',
      satirlar: [
        { value_date: '2026-12-02', amount: 198000, direction: 1, counterparty_name: 'Nova Hobi ve Koleksiyon A.Ş.', description: 'Havale', external_ref: 'HVL-9120' },
        { value_date: '2026-12-08', amount: 28400, direction: -1, counterparty_name: 'Dilovası Eloksal Sanayi A.Ş.', description: 'Fason hizmet', external_ref: 'HVL-9188' },
      ],
    }, 'marvel.finans'));
  }
  log('  finans yan ekranları tamam');
  return out;
}

module.exports = { seedFinans };
