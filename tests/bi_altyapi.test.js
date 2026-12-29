require('./helpers/testVeriTemizligi').kur();
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { createApp, request } = require('./helpers/app');
const pool = require('../db');
const { ctx } = require('../src/services/raporlar/sql');
const { chromiumDurumu, xlsxYaz } = require('../src/services/bi/cikti');
const { kuyrukBaslat, kuyrukDurumu, kuyrukDurdur } = require('../src/services/bi/kuyruk');
const { biPoolKapat } = require('../src/services/bi/okumaHavuzu');
const XLSX = require('../public/vendor/xlsx.full.min.js');

describe('BI altyapı API', () => {
  let app;
  let firmaId;
  let digerFirma;

  before(async () => {
    ({ app } = createApp());
    const r = await pool.query(`SELECT id FROM companies WHERE company_code='GIDA'`);
    firmaId = r.rows[0]?.id;
    const d = await pool.query(`SELECT id FROM companies WHERE company_code='MARVEL'`);
    digerFirma = d.rows[0]?.id;
  });

  after(async () => {
    await kuyrukDurdur();
    await biPoolKapat();
  });

  it('katalog firma olmadan reddedilir', async () => {
    const res = await request(app, 'GET', '/bi/katalog');
    assert.equal(res.status, 400);
    assert.equal(res.json.kod, 'FIRMA_SECILMEDI');
  });

  it('katalog ve satış sipariş sorgusu çalışır', async () => {
    assert.ok(firmaId, 'GIDA yok');
    const kat = await request(app, 'GET', '/bi/katalog', { headers: { 'X-Firma-Id': String(firmaId) } });
    assert.equal(kat.status, 200);
    assert.ok(kat.json.veri_kumeleri.some((v) => v.id === 'satis_siparis'));
    const sorgu = await request(app, 'POST', '/bi/sorgu', {
      headers: { 'X-Firma-Id': String(firmaId) },
      body: {
        veri_kumesi: 'satis_siparis',
        boyutlar: ['ay'],
        olculer: [{ alan: 'net_tutar', islem: 'sum' }],
        limit: 20,
      },
    });
    assert.equal(sorgu.status, 200, JSON.stringify(sorgu.json));
    assert.ok(Array.isArray(sorgu.json.satirlar));
  });

  it('SQL enjeksiyonu ve ham SQL reddedilir', async () => {
    const inj = await request(app, 'POST', '/bi/sorgu', {
      headers: { 'X-Firma-Id': String(firmaId) },
      body: {
        veri_kumesi: 'satis_siparis',
        boyutlar: ['ay'],
        olculer: [{ alan: 'net_tutar', islem: 'sum' }],
        filtreler: [{ alan: 'durum', op: 'eq', deger: "x' OR '1'='1" }],
      },
    });
    assert.equal(inj.status, 200);
    const ham = await request(app, 'POST', '/bi/sorgu', {
      headers: { 'X-Firma-Id': String(firmaId) },
      body: { sql: 'SELECT * FROM users', veri_kumesi: 'satis_siparis', boyutlar: ['ay'] },
    });
    assert.equal(ham.status, 400);
    assert.equal(ham.json.kod, 'BI_HAM_SQL');
    const kotu = await request(app, 'POST', '/bi/sorgu', {
      headers: { 'X-Firma-Id': String(firmaId) },
      body: { veri_kumesi: 'satis_siparis;drop', boyutlar: ['ay'], olculer: [{ alan: 'net_tutar', islem: 'sum' }] },
    });
    assert.equal(kotu.status, 400);
  });

  it('başka firmanın bakiyesi seçili firmada görünmez', async (t) => {
    if (!firmaId || !digerFirma) {
      t.skip('GIDA/MARVEL yok');
      return;
    }
    const a = await request(app, 'POST', '/bi/sorgu', {
      headers: { 'X-Firma-Id': String(firmaId) },
      body: { veri_kumesi: 'stok_bakiye', boyutlar: ['stok_kodu'], olculer: [{ alan: 'miktar', islem: 'sum' }], limit: 50 },
    });
    const b = await request(app, 'POST', '/bi/sorgu', {
      headers: { 'X-Firma-Id': String(digerFirma) },
      body: { veri_kumesi: 'stok_bakiye', boyutlar: ['stok_kodu'], olculer: [{ alan: 'miktar', islem: 'sum' }], limit: 50 },
    });
    assert.equal(a.status, 200);
    assert.equal(b.status, 200);
    const gidaKod = await pool.query(
      `SELECT DISTINCT i.item_code FROM stock_balances b JOIN items i ON i.id=b.item_id WHERE b.company_id=$1`,
      [firmaId],
    );
    const marvelKod = new Set(
      (await pool.query(
        `SELECT DISTINCT i.item_code FROM stock_balances b JOIN items i ON i.id=b.item_id WHERE b.company_id=$1`,
        [digerFirma],
      )).rows.map((r) => r.item_code),
    );
    const gidaSet = new Set(gidaKod.rows.map((r) => r.item_code));
    for (const row of a.json.satirlar) {
      if (row.stok_kodu && marvelKod.has(row.stok_kodu) && !gidaSet.has(row.stok_kodu)) {
        assert.fail(`GIDA sorgusu MARVEL stok kodu döndü: ${row.stok_kodu}`);
      }
    }
  });

  it('kayıtlı rapor sürümler ve çalışır', async () => {
    const kaydet = await request(app, 'POST', '/bi/raporlar', {
      headers: { 'X-Firma-Id': String(firmaId) },
      body: {
        baslik: 'BI test sipariş',
        sorgu: { veri_kumesi: 'satis_siparis', boyutlar: ['durum'], olculer: [{ alan: 'net_tutar', islem: 'sum' }] },
        grafik_turu: 'bar',
      },
    });
    assert.equal(kaydet.status, 201, JSON.stringify(kaydet.json));
    const id = kaydet.json.id;
    const guncelle = await request(app, 'PUT', `/bi/raporlar/${id}`, {
      headers: { 'X-Firma-Id': String(firmaId) },
      body: {
        baslik: 'BI test sipariş v2',
        sorgu: { veri_kumesi: 'satis_siparis', boyutlar: ['ay'], olculer: [{ alan: 'miktar', islem: 'sum' }] },
      },
    });
    assert.equal(guncelle.status, 200);
    assert.equal(guncelle.json.current_version, 2);
    const calis = await request(app, 'POST', `/bi/raporlar/${id}/calistir`, {
      headers: { 'X-Firma-Id': String(firmaId) },
    });
    assert.equal(calis.status, 200);
    const diger = await request(app, 'GET', `/bi/raporlar/${id}`, {
      headers: { 'X-Firma-Id': String(digerFirma || firmaId) },
    });
    if (digerFirma && digerFirma !== firmaId) assert.equal(diger.status, 404);
  });

  it('xlsx çıktı üretir; Chromium yoksa PDF anlaşılır kapanır', async () => {
    const x = await request(app, 'POST', '/bi/disa-aktar', {
      headers: { 'X-Firma-Id': String(firmaId) },
      body: {
        format: 'xlsx',
        sorgu: { veri_kumesi: 'cari_kart', boyutlar: ['cari_kodu', 'cari_adi'], olculer: [{ alan: 'vade_gun', islem: 'max' }], limit: 5 },
      },
    });
    assert.equal(x.status, 200);
    const durum = chromiumDurumu();
    const pdf = await request(app, 'POST', '/bi/disa-aktar', {
      headers: { 'X-Firma-Id': String(firmaId) },
      body: {
        format: 'pdf',
        grafik_turu: 'bar',
        sorgu: { veri_kumesi: 'satis_siparis', boyutlar: ['ay'], olculer: [{ alan: 'net_tutar', islem: 'sum' }], limit: 12 },
      },
    });
    if (durum.hazir) assert.equal(pdf.status, 200);
    else {
      assert.equal(pdf.status, 503);
      assert.equal(pdf.json.kod, 'BI_CHROMIUM_YOK');
    }
  });

  it('kuyruk işi ekler veya kapalı olduğunu bildirir', async () => {
    await kuyrukBaslat();
    const d = await kuyrukDurumu();
    const res = await request(app, 'POST', '/bi/isler', {
      headers: { 'X-Firma-Id': String(firmaId) },
      body: {
        format: 'csv',
        sorgu: { veri_kumesi: 'uretim_emri', boyutlar: ['durum'], olculer: [{ alan: 'plan_miktar', islem: 'sum' }] },
      },
    });
    if (d.hazir) {
      assert.equal(res.status, 202, JSON.stringify(res.json));
      assert.ok(res.json.id);
    } else {
      assert.equal(res.status, 503);
      assert.equal(res.json.kod, 'BI_KUYRUK_YOK');
    }
  });

  it('eski rapor yardımcısı firma yokken filtreyi atlamaz', () => {
    const c = ctx({ headers: {}, query: {} });
    assert.throws(() => c.firma('s.company_id'), (e) => e.kod === 'FIRMA_SECILMEDI');
  });

  it('SheetJS 0.20 yazabilir', () => {
    assert.equal(XLSX.version, '0.20.3');
    const buf = xlsxYaz([{ id: 'a', ad: 'A' }], [{ a: 1 }]);
    assert.ok(Buffer.isBuffer(buf) || buf instanceof Uint8Array);
    const wb = XLSX.read(buf, { type: 'buffer' });
    assert.ok(wb.SheetNames.length);
  });
});
