/**
 * Stok WMS / maliyet / ambalaj entegrasyon senaryoları (prompt §7).
 */
require('./helpers/testVeriTemizligi').kur();

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { createApp, request } = require('./helpers/app');
const { withTransaction } = require('../src/utils/withTransaction');
const { createStockMovement } = require('../src/services/stokHareketService');
const { allocateConversionCosts } = require('../src/services/stockLedgerService');

describe('stok WMS maliyet ambalaj', () => {
  let app;
  let pool;
  const sfx = String(Date.now()).slice(-7);
  const adminCode = `tst-wms-adm-${sfx}`;
  const limitedCode = `tst-wms-lim-${sfx}`;
  let companyId;
  let otherCompanyId;
  let plantId;
  let whA;
  let whB;
  let binRecv;
  let binStore;
  let binPick;
  let itemA;
  let itemB;
  let typePallet;
  let typeBox;

  const hdr = (firma = companyId) => ({
    'X-Kullanici-Kodu': adminCode,
    'X-Firma-Id': String(firma),
  });
  const hdrLimited = () => ({
    'X-Kullanici-Kodu': limitedCode,
    'X-Firma-Id': String(companyId),
  });

  async function bakiye(depoId, itemId, binId = null) {
    const r = await pool.query(
      `SELECT COALESCE(SUM(quantity),0)::float AS q
       FROM stock_balances
       WHERE warehouse_id=$1 AND item_id=$2
         AND ($3::int IS NULL OR bin_id IS NOT DISTINCT FROM $3)`,
      [depoId, itemId, binId],
    );
    return r.rows[0].q;
  }

  async function seedStock(depoId, itemId, qty, unitCost = 10, binId = null) {
    await withTransaction(pool, (client) => createStockMovement(client, {
      hareketTipi: 'STOK_GIRIS',
      depoId,
      isYeriId: plantId,
      firmaId: companyId,
      satirlar: [{
        item_id: itemId,
        quantity: qty,
        direction: 1,
        uom_code: 'AD',
        bin_id: binId,
        uom_cost: unitCost,
      }],
    }));
  }

  before(async () => {
    ({ app, pool } = createApp());

    companyId = (await pool.query(
      `INSERT INTO companies (company_code, company_name) VALUES ($1,$2) RETURNING id`,
      [`TSTWMS${sfx}`, `WMS test ${sfx}`],
    )).rows[0].id;
    otherCompanyId = (await pool.query(
      `INSERT INTO companies (company_code, company_name) VALUES ($1,$2) RETURNING id`,
      [`TSTWMSX${sfx}`, `WMS other ${sfx}`],
    )).rows[0].id;
    plantId = (await pool.query(
      `INSERT INTO plants (company_id, plant_code, plant_name) VALUES ($1,$2,'WMS plant') RETURNING id`,
      [companyId, `WMS-P-${sfx}`],
    )).rows[0].id;

    await pool.query(
      `INSERT INTO users (first_name, last_name, user_code, role, is_active)
       VALUES ('Wms','Admin',$1,'Yonetici',TRUE)`,
      [adminCode],
    );
    await pool.query(
      `INSERT INTO user_groups (group_code, group_name, is_active, module_permissions)
       VALUES ($1, 'WMS limited', TRUE, '["satis"]')
       ON CONFLICT (group_code) DO UPDATE SET module_permissions='["satis"]', is_active=TRUE`,
      [`WMSL${sfx}`],
    );
    const lim = await pool.query(
      `INSERT INTO users (first_name, last_name, user_code, role, is_active, group_code)
       VALUES ('Wms','Limited',$1,'Personel',TRUE,$2) RETURNING id`,
      [limitedCode, `WMSL${sfx}`],
    );
    await pool.query(
      `INSERT INTO user_company_permissions (user_id, company_id)
       SELECT $1,$2 WHERE NOT EXISTS (
         SELECT 1 FROM user_company_permissions WHERE user_id=$1 AND company_id=$2)`,
      [lim.rows[0].id, companyId],
    );

    const depo = async (kod) => (await pool.query(
      `INSERT INTO warehouses (plant_id, warehouse_code, warehouse_name, company_id)
       VALUES ($1,$2,$3,$4) RETURNING id`,
      [plantId, `${kod}-${sfx}`, kod, companyId],
    )).rows[0].id;
    whA = await depo('WHA');
    whB = await depo('WHB');

    const raf = async (wh, code, role) => (await pool.query(
      `INSERT INTO warehouse_bins (company_id, warehouse_id, bin_code, bin_role, zone_code, is_active)
       VALUES ($1,$2,$3,$4,'Z1',TRUE) RETURNING id`,
      [companyId, wh, code, role],
    )).rows[0].id;
    binRecv = await raf(whA, `RCV-${sfx}`, 'RECEIVING');
    binStore = await raf(whA, `STR-${sfx}`, 'STORAGE');
    binPick = await raf(whA, `PCK-${sfx}`, 'PICKING');

    itemA = (await pool.query(
      `INSERT INTO items (item_code, item_name, item_type, uom_code, is_active, company_id, last_cost, costing_method, net_weight, gross_weight)
       VALUES ($1,'WMS A','Mamul','AD',TRUE,$2,10,'FIFO',1,1.2) RETURNING id`,
      [`WMSA-${sfx}`, companyId],
    )).rows[0].id;
    itemB = (await pool.query(
      `INSERT INTO items (item_code, item_name, item_type, uom_code, is_active, company_id, last_cost, costing_method)
       VALUES ($1,'WMS B','Mamul','AD',TRUE,$2,0,'WEIGHTED_AVG') RETURNING id`,
      [`WMSB-${sfx}`, companyId],
    )).rows[0].id;

    for (const [item, wh] of [[itemA, whA], [itemA, whB], [itemB, whA], [itemB, whB]]) {
      await pool.query(
        `INSERT INTO item_warehouses (item_id, warehouse_id, plant_id, is_active) VALUES ($1,$2,$3,TRUE)`,
        [item, wh, plantId],
      );
    }

    typePallet = (await request(app, 'POST', '/ambalaj/tipler', {
      headers: hdr(),
      body: {
        type_code: `PAL-${sfx}`, type_name: 'Palet', category: 'PALLET',
        tare_weight: 20, max_weight: 100, barcode_prefix: '00',
      },
    })).json;
    typeBox = (await request(app, 'POST', '/ambalaj/tipler', {
      headers: hdr(),
      body: {
        type_code: `BOX-${sfx}`, type_name: 'Koli', category: 'BOX',
        tare_weight: 1, max_weight: 30, barcode_prefix: '00',
      },
    })).json;
    assert.ok(typePallet.id);
    assert.ok(typeBox.id);

    // GL hesapları (muhasebeleştirme için)
    for (const code of ['150', '620', '611']) {
      await pool.query(
        `INSERT INTO gl_accounts (account_code, account_name, account_type, is_active, company_id)
         SELECT $1, $2, 'Dogrudan', TRUE, $3
         WHERE NOT EXISTS (
           SELECT 1 FROM gl_accounts WHERE account_code=$1 AND (company_id=$3 OR company_id IS NULL)
         )`,
        [code, `Hesap ${code}`, companyId],
      ).catch(() => null);
    }

    await request(app, 'POST', '/maliyet/kurallar', {
      headers: hdr(),
      body: {
        movement_code: `CST-${sfx}`,
        movement_name: 'Test',
        cost_effect: 'MOVING_OUT',
        inventory_account_code: '150',
        cogs_account_code: '620',
        variance_account_code: '611',
      },
    });

    await seedStock(whA, itemA, 100, 10, binRecv);
  });

  after(async () => {
    // testVeriTemizligi filigran ile temizler
  });

  it('depolar arası transfer bakiyeleri günceller', async () => {
    const beforeA = await bakiye(whA, itemA);
    const beforeB = await bakiye(whB, itemA);
    const r = await request(app, 'POST', '/stok-islemleri/transfer', {
      headers: hdr(),
      body: {
        source_warehouse_id: whA,
        target_warehouse_id: whB,
        idempotency_key: `xfer-${sfx}-1`,
        lines: [{ item_id: itemA, quantity: 15, source_bin_id: binRecv }],
      },
    });
    assert.equal(r.status, 201, r.text);
    assert.equal(r.json.header.status, 'APPROVED');
    assert.ok(Math.abs((await bakiye(whA, itemA)) - (beforeA - 15)) < 1e-6);
    assert.ok(Math.abs((await bakiye(whB, itemA)) - (beforeB + 15)) < 1e-6);
  });

  it('raftan rafa taşıma', async () => {
    const r = await request(app, 'POST', '/wms/raf-hareket', {
      headers: hdr(),
      body: {
        warehouse_id: whA,
        item_id: itemA,
        quantity: 5,
        source_bin_id: binRecv,
        target_bin_id: binStore,
        idempotency_key: `binmove-${sfx}`,
      },
    });
    assert.equal(r.status, 201, r.text);
    assert.ok((await bakiye(whA, itemA, binStore)) >= 5);
  });

  it('mal yerleştirme ve sipariş toplama', async () => {
    const putTask = await request(app, 'POST', '/wms/bekleyen-yerlestirmeler', {
      headers: hdr(),
      body: {
        warehouse_id: whA, item_id: itemA, quantity: 3,
        source_bin_id: binRecv, source_document_type: 'GR', source_document_id: 1,
      },
    });
    assert.equal(putTask.status, 201, putTask.text);

    const put = await request(app, 'POST', '/wms/mal-yerlestirme', {
      headers: hdr(),
      body: {
        warehouse_id: whA, item_id: itemA, quantity: 3,
        source_bin_id: binRecv, target_bin_id: binStore, task_id: putTask.json.id,
      },
    });
    assert.equal(put.status, 201, put.text);

    const pickTask = await request(app, 'POST', '/wms/bekleyen-toplamalar', {
      headers: hdr(),
      body: {
        warehouse_id: whA, item_id: itemA, quantity: 2,
        strategy: 'FIFO', source_document_type: 'SALES_ORDER', source_document_id: 99,
      },
    });
    assert.equal(pickTask.status, 201, pickTask.text);

    const pick = await request(app, 'POST', '/wms/mal-hazirlama', {
      headers: hdr(),
      body: {
        warehouse_id: whA, item_id: itemA, quantity: 2,
        source_bin_id: binStore, target_bin_id: binPick,
        task_id: pickTask.json.id, strategy: 'FIFO',
      },
    });
    assert.equal(pick.status, 201, pick.text);
  });

  it('palet içine ürün ve koli ekleme + kapasite', async () => {
    const pallet = await request(app, 'POST', '/ambalaj/konteynerler', {
      headers: hdr(),
      body: {
        container_type_id: typePallet.id,
        warehouse_id: whA,
        bin_id: binStore,
      },
    });
    assert.equal(pallet.status, 201, pallet.text);
    assert.ok(pallet.json.barcode);

    const box = await request(app, 'POST', '/ambalaj/konteynerler', {
      headers: hdr(),
      body: { container_type_id: typeBox.id, warehouse_id: whA, bin_id: binStore },
    });
    assert.equal(box.status, 201, box.text);

    const addItem = await request(app, 'POST', `/ambalaj/konteynerler/${box.json.id}/urun`, {
      headers: hdr(),
      body: { item_id: itemA, quantity: 10 },
    });
    assert.equal(addItem.status, 201, addItem.text);

    const nest = await request(app, 'POST', `/ambalaj/konteynerler/${pallet.json.id}/alt-konteyner`, {
      headers: hdr(),
      body: { child_container_id: box.json.id },
    });
    assert.equal(nest.status, 200, nest.text);
    assert.equal(Number(nest.json.parent_container_id), pallet.json.id);

    // Döngü yasağı
    const cycle = await request(app, 'PUT', `/ambalaj/konteynerler/${pallet.json.id}`, {
      headers: hdr(),
      body: { parent_container_id: box.json.id },
    });
    assert.equal(cycle.status, 409);
    assert.equal(cycle.json.kod, 'KONTEYNER_DONGU');

    // Kapasite aşımı
    const heavy = await request(app, 'POST', `/ambalaj/konteynerler/${box.json.id}/urun`, {
      headers: hdr(),
      body: { item_id: itemA, quantity: 1000 },
    });
    assert.equal(heavy.status, 409);
    assert.equal(heavy.json.kod, 'KAPASITE_ASIMI');

    // Palet barkoduyla transfer
    await seedStock(whA, itemA, 10, 10, binStore);
    const move = await request(app, 'POST', '/stok-islemleri/transfer', {
      headers: hdr(),
      body: {
        container_barcode: pallet.json.barcode,
        target_warehouse_id: whB,
        target_bin_id: null,
        idempotency_key: `ctr-move-${sfx}`,
      },
    });
    assert.equal(move.status, 201, move.text);

    const byBarcode = await request(app, 'GET', `/ambalaj/konteynerler/barkod/${encodeURIComponent(pallet.json.barcode)}`, {
      headers: hdr(),
    });
    assert.equal(byBarcode.status, 200);
    assert.equal(Number(byBarcode.json.warehouse_id), Number(whB));

    const unpack = await request(app, 'POST', `/ambalaj/konteynerler/${pallet.json.id}/coz`, {
      headers: hdr(),
      body: {},
    });
    assert.equal(unpack.status, 200, unpack.text);
    assert.equal(unpack.json.status, 'UNPACKED');
  });

  it('mükerrer hareket engeli (idempotency)', async () => {
    const body = {
      source_warehouse_id: whA,
      target_warehouse_id: whB,
      idempotency_key: `dup-${sfx}`,
      lines: [{ item_id: itemA, quantity: 1, source_bin_id: binRecv }],
    };
    const a = await request(app, 'POST', '/stok-islemleri/transfer', { headers: hdr(), body });
    const b = await request(app, 'POST', '/stok-islemleri/transfer', { headers: hdr(), body });
    assert.equal(a.status, 201, a.text);
    assert.equal(b.status, 201, b.text);
    assert.equal(a.json.header.id, b.json.header.id);
  });

  it('stok dönüştürme maliyet dağıtımı kuruş tutarlı', async () => {
    await seedStock(whA, itemA, 20, 12.345, null);
    const r = await request(app, 'POST', '/stok-islemleri/donusturme', {
      headers: hdr(),
      body: {
        warehouse_id: whA,
        idempotency_key: `conv-${sfx}`,
        outputs: [{ item_id: itemA, quantity: 10 }],
        inputs: [
          { item_id: itemB, quantity: 3, cost_share_pct: 40 },
          { item_id: itemB, quantity: 7, cost_share_pct: 60 },
        ],
      },
    });
    // iki IN aynı item — maliyet satırları
    assert.equal(r.status, 201, r.text);
    const outs = r.json.lines.filter((l) => l.direction === 'OUT');
    const ins = r.json.lines.filter((l) => l.direction === 'IN');
    const outSum = outs.reduce((s, l) => s + Number(l.total_cost), 0);
    const inSum = ins.reduce((s, l) => s + Number(l.total_cost), 0);
    assert.ok(Math.abs(outSum - inSum) < 0.015, `out=${outSum} in=${inSum}`);

    // birim test: allocateConversionCosts son satıra kuruş
    const lines = [
      { quantity: 1, cost_share_pct: 33.33 },
      { quantity: 1, cost_share_pct: 33.33 },
      { quantity: 1, cost_share_pct: 33.34 },
    ];
    allocateConversionCosts(lines, 10);
    const sum = lines.reduce((a, l) => a + Number(l.total_cost), 0);
    assert.equal(Math.round(sum * 100), 1000);
  });

  it('ağırlıklı ortalama ve FIFO hesap + SMM fişi + mükerrer GL engeli', async () => {
    const today = new Date().toISOString().slice(0, 10);
    const start = '2020-01-01';

    const avg = await request(app, 'POST', '/maliyet/hesapla', {
      headers: hdr(),
      body: { period_start: start, period_end: today, costing_method: 'WEIGHTED_AVG' },
    });
    assert.equal(avg.status, 201, avg.text);
    assert.equal(avg.json.run.costing_method, 'WEIGHTED_AVG');

    const fifo = await request(app, 'POST', '/maliyet/hesapla', {
      headers: hdr(),
      body: { period_start: start, period_end: today, costing_method: 'FIFO' },
    });
    assert.equal(fifo.status, 201, fifo.text);
    assert.equal(fifo.json.run.costing_method, 'FIFO');

    const lock = await request(app, 'POST', `/maliyet/calismalar/${fifo.json.run.id}/kilitle`, {
      headers: hdr(),
      body: {},
    });
    assert.equal(lock.status, 200, lock.text);
    assert.equal(lock.json.status, 'LOCKED');

    const post1 = await request(app, 'POST', `/maliyet/calismalar/${fifo.json.run.id}/muhasebelestir`, {
      headers: hdr(),
      body: {},
    });
    assert.equal(post1.status, 200, post1.text);
    assert.equal(post1.json.status, 'POSTED_GL');

    const post2 = await request(app, 'POST', `/maliyet/calismalar/${fifo.json.run.id}/muhasebelestir`, {
      headers: hdr(),
      body: {},
    });
    assert.equal(post2.status, 200, post2.text);
    assert.equal(post2.json.inventory_gl_voucher_id, post1.json.inventory_gl_voucher_id);
    assert.equal(post2.json.cogs_gl_voucher_id, post1.json.cogs_gl_voucher_id);
  });

  it('kilitli döneme geçmiş tarihli hareket 409 MALIYET_DONEMI_KILITLI', async () => {
    const r = await request(app, 'POST', '/stok-islemleri/transfer', {
      headers: hdr(),
      body: {
        source_warehouse_id: whA,
        target_warehouse_id: whB,
        movement_date: '2024-06-15',
        idempotency_key: `locked-${sfx}`,
        lines: [{ item_id: itemA, quantity: 1 }],
      },
    });
    assert.equal(r.status, 409, r.text);
    assert.equal(r.json.kod, 'MALIYET_DONEMI_KILITLI');
  });

  it('firma izolasyonu diğer firmanın kaydını gizler', async () => {
    const list = await request(app, 'GET', '/ambalaj/tipler', {
      headers: hdr(otherCompanyId),
    });
    assert.equal(list.status, 200);
    assert.ok(!list.json.some((t) => t.id === typePallet.id));

    const leak = await request(app, 'GET', `/ambalaj/konteynerler/${typePallet.id}`, {
      headers: hdr(otherCompanyId),
    });
    // tip id ile konteyner yolu — 404 beklenir
    assert.ok([404, 400].includes(leak.status));
  });

  it('yetkisiz kullanıcı yazamaz', async () => {
    const r = await request(app, 'POST', '/ambalaj/tipler', {
      headers: hdrLimited(),
      body: { type_code: `X-${sfx}`, type_name: 'X', category: 'BOX' },
    });
    assert.ok([401, 403].includes(r.status), r.text);
  });

  it('hata durumunda transaction rollback (geçersiz hedef raf)', async () => {
    const before = await bakiye(whA, itemA);
    const r = await request(app, 'POST', '/wms/raf-hareket', {
      headers: hdr(),
      body: {
        warehouse_id: whA,
        item_id: itemA,
        quantity: 1,
        source_bin_id: binRecv,
        target_bin_id: 99999999,
        idempotency_key: `rollback-${sfx}`,
      },
    });
    assert.ok(r.status >= 400, r.text);
    assert.ok(Math.abs((await bakiye(whA, itemA)) - before) < 1e-6);
  });

  it('etiket ZPL/HTML üretir', async () => {
    const r = await request(app, 'POST', '/etiket/onizleme', {
      headers: hdr(),
      body: { kind: 'bin', id: binStore, format: 'both' },
    });
    assert.equal(r.status, 200, r.text);
    assert.ok(r.json.zpl && r.json.zpl.includes('^XA'));
    assert.ok(r.json.html && r.json.html.includes('<html'));
  });
});
