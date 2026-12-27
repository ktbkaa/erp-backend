require('./helpers/testVeriTemizligi').kur();
const { describe, it, before } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const { createApp, request } = require('./helpers/app');
const pool = require('../db');
const { KATALOG } = require('../src/services/raporlar/katalog');

describe('ERP rapor uçları', () => {
  let app;
  let firmaId;

  before(async () => {
    ({ app } = createApp());
    const r = await pool.query(`SELECT id FROM companies ORDER BY id LIMIT 1`);
    firmaId = r.rows[0]?.id;
  });

  it('katalogdaki her rapor firma başlığıyla dizi döner', async () => {
    assert.ok(firmaId, 'firma yok');
    const hatalar = [];
    for (const kod of Object.keys(KATALOG)) {
      const qs = kod === 'buyuk-defter' ? '?account_code=100' : '';
      const res = await request(app, 'GET', `/raporlar/${kod}${qs}`, {
        headers: { 'X-Firma-Id': String(firmaId) },
      });
      if (kod === 'buyuk-defter' && res.status === 404) continue;
      if (res.status !== 200 || !Array.isArray(res.json)) {
        hatalar.push(`${kod} ${res.status} ${JSON.stringify(res.json).slice(0, 180)}`);
      }
    }
    assert.deepEqual(hatalar, []);
  });

  it('mizan firma süzgeci ve açılış/kapanış kolonları döner', async () => {
    const res = await request(app, 'GET', '/mizan?baslangic=2026-01-01&bitis=2026-12-31', {
      headers: { 'X-Firma-Id': String(firmaId) },
    });
    assert.equal(res.status, 200);
    assert.ok(Array.isArray(res.json));
    if (res.json[0]) {
      assert.ok('acilis' in res.json[0]);
      assert.ok('kapanis' in res.json[0]);
    }
    const damgasiz = await pool.query(`SELECT COUNT(*)::int n FROM journal_entries WHERE status='Onayli' AND company_id IS NULL`);
    if (damgasiz.rows[0].n > 0) {
      const hareketli = res.json.some((r) => Number(r.debit) || Number(r.credit) || Number(r.kapanis));
      assert.ok(hareketli, 'damgasız onaylı fiş varken mizan sıfır kalmamalı');
    }
  });

  it('yaşlandırma kesit ve fatura detayı döner', async () => {
    const ozet = await request(app, 'GET', '/finans-yaslandirma?yon=alacak&as_of=2026-12-27', {
      headers: { 'X-Firma-Id': String(firmaId) },
    });
    assert.equal(ozet.status, 200);
    assert.equal(ozet.json.as_of, '2026-12-27');
    const detay = await request(app, 'GET', '/finans-yaslandirma?yon=alacak&as_of=2026-12-27&detay=1', {
      headers: { 'X-Firma-Id': String(firmaId) },
    });
    assert.equal(detay.status, 200);
    assert.ok(Array.isArray(detay.json.satirlar));
  });

  it('depo bakiyesi maliyet kolonlarını seçer', async () => {
    const res = await request(app, 'GET', '/stok-bakiyeleri', {
      headers: { 'X-Firma-Id': String(firmaId) },
    });
    assert.equal(res.status, 200);
    if (res.json[0]) {
      assert.ok('avg_unit_cost' in res.json[0]);
      assert.ok('total_cost' in res.json[0]);
    }
  });

  it('mutabakat mektubu başka firmanın carisini döndürmez', async (t) => {
    const firmalar = await pool.query(`SELECT id, company_code FROM companies WHERE company_code IN ('GIDA','MARVEL') ORDER BY company_code`);
    if (firmalar.rows.length < 2) {
      t.skip('GIDA/MARVEL demo firması yok');
      return;
    }
    const gida = firmalar.rows.find((r) => r.company_code === 'GIDA');
    const marvel = firmalar.rows.find((r) => r.company_code === 'MARVEL');
    const gidaRes = await request(app, 'GET', '/raporlar/mutabakat-mektup', {
      headers: { 'X-Firma-Id': String(gida.id) },
    });
    const marvelRes = await request(app, 'GET', '/raporlar/mutabakat-mektup', {
      headers: { 'X-Firma-Id': String(marvel.id) },
    });
    assert.equal(gidaRes.status, 200);
    assert.equal(marvelRes.status, 200);
    const gidaKod = new Set(gidaRes.json.map((r) => r.partner_code));
    const marvelKod = new Set(marvelRes.json.map((r) => r.partner_code));
    const kesisim = [...gidaKod].filter((k) => marvelKod.has(k));
    assert.deepEqual(kesisim, []);
  });

  it('tarihli envanter firma deposundaki hareketsiz şirket damgasız hareketi kapsar', async (t) => {
    const gida = await pool.query(`SELECT id FROM companies WHERE company_code='GIDA'`);
    const firmaIdGida = gida.rows[0]?.id;
    if (!firmaIdGida) {
      t.skip('GIDA demo firması yok');
      return;
    }
    const plant = (await pool.query(
      `SELECT id FROM plants WHERE company_id = $1 ORDER BY id LIMIT 1`,
      [firmaIdGida],
    )).rows[0];
    if (!plant) {
      t.skip('GIDA iş yeri yok');
      return;
    }
    // CI tohumu belge hareketi yazmaz; depo firması da boş kalabilir. Kendi satırımızı kurarız.
    const sfx = crypto.randomBytes(3).toString('hex').toUpperCase();
    const depo = (await pool.query(
      `INSERT INTO warehouses (plant_id, warehouse_code, warehouse_name, is_active, warehouse_role)
       VALUES ($1, $2, $3, TRUE, 'Normal') RETURNING id, warehouse_code`,
      [plant.id, `GIDA-T${sfx}`, `Tarihli envanter test ${sfx}`],
    )).rows[0];
    const item = (await pool.query(
      `INSERT INTO items (item_code, item_name, company_id, uom_code, is_active, item_type, lot_policy)
       VALUES ($1, $2, $3, 'AD', TRUE, 'Hammadde', 'Takipsiz') RETURNING id, item_code`,
      [`ZZT-${sfx}`, `Tarihli envanter test ${sfx}`, firmaIdGida],
    )).rows[0];
    await pool.query(
      `INSERT INTO item_warehouses (item_id, warehouse_id, plant_id, is_active) VALUES ($1, $2, $3, TRUE)`,
      [item.id, depo.id, plant.id],
    );
    const hareket = (await pool.query(
      `INSERT INTO stock_movements
         (movement_no, movement_type, plant_id, warehouse_id, movement_date, company_id, description)
       VALUES ($1, 'STOK_GIRIS', $2, $3, '2026-12-20', NULL, 'tarihli envanter test')
       RETURNING id`,
      [`ZZM-${sfx}`, plant.id, depo.id],
    )).rows[0];
    await pool.query(
      `INSERT INTO stock_movement_lines (movement_id, item_id, quantity, direction, uom_code)
       VALUES ($1, $2, 7, 1, 'AD')`,
      [hareket.id, item.id],
    );

    const res = await request(app, 'GET', '/raporlar/tarihli-envanter?as_of=2026-12-27&limit=20000', {
      headers: { 'X-Firma-Id': String(firmaIdGida) },
    });
    assert.equal(res.status, 200);
    const satir = res.json.find((r) => r.item_code === item.item_code);
    assert.ok(satir, 'damgasız hareket firma deposunda görünmeli');
    assert.equal(Number(satir.miktar), 7);
    assert.equal(satir.warehouse_code, depo.warehouse_code);
    assert.ok(res.json.every((r) => !String(r.warehouse_code || '').startsWith('MARVEL-')));

    const marvel = (await pool.query(`SELECT id FROM companies WHERE company_code='MARVEL'`)).rows[0];
    if (marvel) {
      const diger = await request(app, 'GET', '/raporlar/tarihli-envanter?as_of=2026-12-27&limit=20000', {
        headers: { 'X-Firma-Id': String(marvel.id) },
      });
      assert.equal(diger.status, 200);
      assert.ok(!diger.json.some((r) => r.item_code === item.item_code));
    }
  });

  it('büyük defter hesap kodu olmadan boş liste döner', async () => {
    const res = await request(app, 'GET', '/raporlar/buyuk-defter', {
      headers: { 'X-Firma-Id': String(firmaId) },
    });
    assert.equal(res.status, 200);
    assert.deepEqual(res.json, []);
  });

  it('cari ekstre borç, alacak ve yürüyen bakiye döner', async () => {
    const res = await request(app, 'GET', '/cari-hareketleri', {
      headers: { 'X-Firma-Id': String(firmaId) },
    });
    assert.equal(res.status, 200);
    if (res.json[0]) {
      assert.ok('borc' in res.json[0]);
      assert.ok('alacak' in res.json[0]);
      assert.ok('bakiye' in res.json[0]);
    }
  });
});
