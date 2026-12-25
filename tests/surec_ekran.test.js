/**
 * Süreç ekranları: stok dönüştürme/transfer iptali, nakit taslak-onay,
 * fason sevk/teslim iptali, tedarikçi irsaliyesinden mal kabul.
 */
require('./helpers/testVeriTemizligi').kur();

const { describe, it, before } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { request } = require('./helpers/app');
const { withTransaction } = require('../src/utils/withTransaction');
const { createStockMovement } = require('../src/services/stokHareketService');
const fason = require('../src/services/fasonService');

describe('süreç ekranı belge akışları', () => {
  let app;
  let pool;
  const sfx = String(Date.now()).slice(-7);
  let companyId;
  let plantId;
  let whA;
  let whGiris;
  let itemA;
  let itemB;
  let partnerId;
  let cashId;

  const hdr = () => ({
    'X-Kullanici-Kodu': 'owner',
    'X-Firma-Id': String(companyId),
  });

  async function bakiye(depoId, itemId) {
    const r = await pool.query(
      `SELECT COALESCE(SUM(quantity),0)::float AS q
       FROM stock_balances WHERE warehouse_id=$1 AND item_id=$2`,
      [depoId, itemId],
    );
    return r.rows[0].q;
  }

  before(async () => {
    pool = require('../db');
    const { authOptional, authRequired } = require('../src/middleware/authJwt');
    const { authorizeRequest } = require('../src/middleware/authorize');
    const { companyContext } = require('../src/middleware/firmaContext');
    const { firmaKayitKapsami } = require('../src/middleware/firmaKayitKapsami');
    app = express();
    app.use(express.json());
    app.use(authOptional);
    app.use(authRequired);
    app.use(companyContext);
    app.use(firmaKayitKapsami());
    app.use(authorizeRequest);
    app.use('/stok-islemleri', require('../routes/stok_islemleri'));
    app.use('/finans-nakit', require('../routes/finans_nakit'));
    app.use('/fason', require('../routes/fason'));
    app.use('/tedarikci-irsaliyeleri', require('../routes/vendor_delivery_notes'));
    app.use('/mal-kabuller', require('../routes/goods_receipts'));
    app.use(require('../src/middleware/errorHandler').errorHandler);

    companyId = (await pool.query(
      `INSERT INTO companies (company_code, company_name) VALUES ($1,$2) RETURNING id`,
      [`TSTSR${sfx}`, `Surec ${sfx}`],
    )).rows[0].id;
    plantId = (await pool.query(
      `INSERT INTO plants (company_id, plant_code, plant_name) VALUES ($1,$2,'Surec plant') RETURNING id`,
      [companyId, `SRP-${sfx}`],
    )).rows[0].id;
    whA = (await pool.query(
      `INSERT INTO warehouses (plant_id, warehouse_code, warehouse_name, company_id)
       VALUES ($1,$2,'Kaynak',$3) RETURNING id`,
      [plantId, `SRA-${sfx}`, companyId],
    )).rows[0].id;
    whGiris = (await pool.query(
      `INSERT INTO warehouses (plant_id, warehouse_code, warehouse_name, company_id, warehouse_role)
       VALUES ($1,$2,'Giris',$3,'Giris') RETURNING id`,
      [plantId, `SRG-${sfx}`, companyId],
    )).rows[0].id;
    itemA = (await pool.query(
      `INSERT INTO items (item_code, item_name, item_type, uom_code, is_active, company_id)
       VALUES ($1,'Surec A','Hammadde','AD',TRUE,$2) RETURNING id`,
      [`SRAI-${sfx}`, companyId],
    )).rows[0].id;
    itemB = (await pool.query(
      `INSERT INTO items (item_code, item_name, item_type, uom_code, is_active, company_id)
       VALUES ($1,'Surec B','Mamul','AD',TRUE,$2) RETURNING id`,
      [`SRBI-${sfx}`, companyId],
    )).rows[0].id;
    for (const [item, wh] of [[itemA, whA], [itemB, whA], [itemA, whGiris], [itemB, whGiris]]) {
      await pool.query(
        `INSERT INTO item_warehouses (item_id, warehouse_id, plant_id, is_active) VALUES ($1,$2,$3,TRUE)`,
        [item, wh, plantId],
      );
    }
    partnerId = (await pool.query(
      `INSERT INTO partners (partner_code, partner_name, partner_type, company_id, is_active, is_subcontractor)
       VALUES ($1,'Surec Tedarik','Tedarikci',$2,TRUE,TRUE) RETURNING id`,
      [`SRP-${sfx}`, companyId],
    )).rows[0].id;
    cashId = (await pool.query(
      `INSERT INTO fin_cash_accounts (company_id, cash_code, cash_name, currency_code)
       VALUES ($1,$2,'Surec Kasa','TRY') RETURNING id`,
      [companyId, `SRK-${sfx}`],
    )).rows[0].id;

    await withTransaction(pool, (client) => createStockMovement(client, {
      hareketTipi: 'STOK_GIRIS',
      depoId: whA,
      isYeriId: plantId,
      firmaId: companyId,
      satirlar: [{ item_id: itemA, quantity: 40, direction: 1, uom_code: 'AD' }],
    }));
  });

  it('dönüştürme GET çıkan/giren satırları döner; taslak onaylanır ve iptalde stok geri gelir', async () => {
    const once = await bakiye(whA, itemA);
    const draft = await request(app, 'POST', '/stok-islemleri/donusturme', {
      headers: hdr(),
      body: {
        warehouse_id: whA,
        status: 'DRAFT',
        outputs: [{ item_id: itemA, quantity: 4 }],
        inputs: [{ item_id: itemB, quantity: 4, cost_share_pct: 100 }],
      },
    });
    assert.equal(draft.status, 201, draft.text);
    assert.equal(draft.json.header.status, 'DRAFT');
    assert.equal(await bakiye(whA, itemA), once);

    const got = await request(app, 'GET', `/stok-islemleri/${draft.json.id}`, { headers: hdr() });
    assert.equal(got.status, 200, got.text);
    assert.equal(Number(got.json.warehouse_id), Number(whA));
    assert.ok(got.json.source_warehouse_code || got.json.warehouse_id);
    assert.equal(got.json.outputs.length, 1);
    assert.equal(got.json.outputs[0].item_code, `SRAI-${sfx}`);
    assert.equal(got.json.inputs.length, 1);

    const onay = await request(app, 'POST', `/stok-islemleri/${draft.json.id}/onayla`, { headers: hdr(), body: {} });
    assert.equal(onay.status, 200, onay.text);
    assert.equal(onay.json.status, 'APPROVED');
    assert.equal(await bakiye(whA, itemA), once - 4);
    assert.equal(await bakiye(whA, itemB), 4);

    const iptal = await request(app, 'POST', `/stok-islemleri/${draft.json.id}/iptal`, { headers: hdr(), body: {} });
    assert.equal(iptal.status, 200, iptal.text);
    assert.equal(iptal.json.status, 'CANCELLED');
    assert.equal(await bakiye(whA, itemA), once);
    assert.equal(await bakiye(whA, itemB), 0);

    const put = await request(app, 'PUT', `/stok-islemleri/${draft.json.id}`, { headers: hdr(), body: { description: 'x' } });
    assert.equal(put.status, 409);

    const sadeceDonusum = await request(app, 'GET', '/stok-islemleri?movement_type=CONVERSION', { headers: hdr() });
    assert.equal(sadeceDonusum.status, 200, sadeceDonusum.text);
    assert.ok((sadeceDonusum.json || []).every((r) => r.movement_type === 'CONVERSION'));
    assert.ok((sadeceDonusum.json || []).some((r) => Number(r.id) === Number(draft.json.id)));
  });

  it('nakit taslak kaydı onaylanınca Onayli olur; statussuz POST eski Onayli davranışını korur', async () => {
    const taslak = await request(app, 'POST', '/finans-nakit/hareketler', {
      headers: hdr(),
      body: {
        direction: 'Giris', amount: 150, cash_account_id: cashId, status: 'Taslak', description: 'taslak nakit',
      },
    });
    assert.equal(taslak.status, 201, taslak.text);
    assert.ok(taslak.json.id);
    assert.equal(taslak.json.status, 'Taslak');

    const onay = await request(app, 'POST', `/finans-nakit/hareketler/${taslak.json.id}/onayla`, {
      headers: hdr(), body: {},
    });
    assert.equal(onay.status, 200, onay.text);
    assert.equal(onay.json.status, 'Onayli');

    const kilit = await request(app, 'PUT', `/finans-nakit/hareketler/${taslak.json.id}`, {
      headers: hdr(), body: { amount: 1, direction: 'Giris', cash_account_id: cashId },
    });
    assert.equal(kilit.status, 409);

    const iptal = await request(app, 'POST', `/finans-nakit/hareketler/${taslak.json.id}/iptal`, {
      headers: hdr(), body: {},
    });
    assert.equal(iptal.status, 200, iptal.text);
    assert.equal(iptal.json.status, 'Iptal');

    const demo = await request(app, 'POST', '/finans-nakit/hareketler', {
      headers: hdr(),
      body: { direction: 'Cikis', amount: 10, cash_account_id: cashId, description: 'demo nakit' },
    });
    assert.equal(demo.status, 201, demo.text);
    assert.equal(demo.json.status, 'Onayli');
  });

  it('fason sevk çıkış deposu ister; fazla sevk durur; teslimatsız sevk iptal edilince miktar geri gelir', async () => {
    await pool.query(
      `INSERT INTO subcontract_parameters (company_id, qc_required, qc_on_receipt)
       VALUES ($1, FALSE, FALSE)
       ON CONFLICT (company_id) DO UPDATE SET qc_required=FALSE, qc_on_receipt=FALSE`,
      [companyId],
    );
    const order = await withTransaction(pool, async (client) => {
      const o = await client.query(
        `INSERT INTO subcontract_orders (company_id, plant_id, order_no, partner_id, order_mode, status)
         VALUES ($1,$2,$3,$4,'Komple','Acik') RETURNING *`,
        [companyId, plantId, `FS-${sfx}`, partnerId],
      );
      const line = await client.query(
        `INSERT INTO subcontract_order_lines (order_id, line_no, item_id, ordered_qty, unit_price, uom_code)
         VALUES ($1,10,$2,5,1,'AD') RETURNING *`,
        [o.rows[0].id, itemA],
      );
      const emanet = await fason.ensureEmanetWarehouse(client, {
        companyId, plantId, partnerId,
      });
      await client.query(
        `INSERT INTO item_warehouses (item_id, warehouse_id, plant_id, is_active)
         SELECT $1,$2,$3,TRUE WHERE NOT EXISTS (
           SELECT 1 FROM item_warehouses WHERE item_id=$1 AND warehouse_id=$2
         )`,
        [itemA, emanet.id, plantId],
      );
      return { order: o.rows[0], line: line.rows[0], emanet };
    });

    const deposuz = await request(app, 'POST', '/fason/sevkiyatlar', {
      headers: hdr(),
      body: { order_id: order.order.id, satirlar: [{ item_id: itemA, quantity: 2, order_line_id: order.line.id }] },
    });
    assert.equal(deposuz.status, 400, deposuz.text);

    const fazla = await request(app, 'POST', '/fason/sevkiyatlar', {
      headers: hdr(),
      body: {
        order_id: order.order.id,
        from_warehouse_id: whA,
        satirlar: [{ item_id: itemA, quantity: 9, order_line_id: order.line.id }],
      },
    });
    assert.equal(fazla.status, 409, fazla.text);

    const once = await bakiye(whA, itemA);
    const sevk = await request(app, 'POST', '/fason/sevkiyatlar', {
      headers: hdr(),
      body: {
        order_id: order.order.id,
        from_warehouse_id: whA,
        satirlar: [{ item_id: itemA, quantity: 5, order_line_id: order.line.id }],
      },
    });
    assert.equal(sevk.status, 201, sevk.text);
    assert.ok(sevk.json.id);
    assert.equal(await bakiye(whA, itemA), once - 5);

    const teslim = await request(app, 'POST', '/fason/teslimatlar', {
      headers: hdr(),
      body: {
        order_id: order.order.id,
        to_warehouse_id: whA,
        satirlar: [{ item_id: itemB, received_qty: 5, order_line_id: order.line.id }],
      },
    });
    assert.equal(teslim.status, 201, teslim.text);

    const sevkKilit = await request(app, 'POST', `/fason/sevkiyatlar/${sevk.json.id}/iptal`, {
      headers: hdr(), body: {},
    });
    assert.equal(sevkKilit.status, 409, sevkKilit.text);

    const teslimIptal = await request(app, 'POST', `/fason/teslimatlar/${teslim.json.id}/iptal`, {
      headers: hdr(), body: {},
    });
    assert.equal(teslimIptal.status, 200, teslimIptal.text);
    assert.equal(teslimIptal.json.status, 'Iptal');

    const sevkIptal = await request(app, 'POST', `/fason/sevkiyatlar/${sevk.json.id}/iptal`, {
      headers: hdr(), body: {},
    });
    assert.equal(sevkIptal.status, 200, sevkIptal.text);
    assert.equal(sevkIptal.json.status, 'Iptal');
    assert.equal(await bakiye(whA, itemA), once);
    const sent = await pool.query(`SELECT sent_qty, received_qty FROM subcontract_order_lines WHERE id=$1`, [order.line.id]);
    assert.equal(Number(sent.rows[0].sent_qty), 0);
    assert.equal(Number(sent.rows[0].received_qty), 0);

    const siparis = await request(app, 'POST', '/fason/siparisler', {
      headers: hdr(),
      body: {
        partner_id: partnerId,
        order_mode: 'Komple',
        satirlar: [{ item_id: itemB, ordered_qty: 2, unit_price: 1 }],
      },
    });
    assert.equal(siparis.status, 201, siparis.text);
    assert.equal(Number(siparis.json.plant_id), Number(plantId));
  });

  it('GKK bekleyen fason teslimat Kalitede stoktan iptal edilir', async () => {
    await pool.query(
      `INSERT INTO subcontract_parameters (company_id, qc_required, qc_on_receipt)
       VALUES ($1, TRUE, TRUE)
       ON CONFLICT (company_id) DO UPDATE SET qc_required=TRUE, qc_on_receipt=TRUE`,
      [companyId],
    );
    const order = await withTransaction(pool, async (client) => {
      const o = await client.query(
        `INSERT INTO subcontract_orders (company_id, plant_id, order_no, partner_id, order_mode, status)
         VALUES ($1,$2,$3,$4,'Komple','Acik') RETURNING *`,
        [companyId, plantId, `FSQ-${sfx}`, partnerId],
      );
      const line = await client.query(
        `INSERT INTO subcontract_order_lines (order_id, line_no, item_id, ordered_qty, unit_price, uom_code)
         VALUES ($1,10,$2,3,1,'AD') RETURNING *`,
        [o.rows[0].id, itemB],
      );
      const emanet = await fason.ensureEmanetWarehouse(client, {
        companyId, plantId, partnerId,
      });
      await client.query(
        `INSERT INTO item_warehouses (item_id, warehouse_id, plant_id, is_active)
         SELECT $1,$2,$3,TRUE WHERE NOT EXISTS (
           SELECT 1 FROM item_warehouses WHERE item_id=$1 AND warehouse_id=$2
         )`,
        [itemA, emanet.id, plantId],
      );
      return { order: o.rows[0], line: line.rows[0] };
    });

    const sevk = await request(app, 'POST', '/fason/sevkiyatlar', {
      headers: hdr(),
      body: {
        order_id: order.order.id,
        from_warehouse_id: whA,
        satirlar: [{ item_id: itemA, quantity: 3, order_line_id: order.line.id }],
      },
    });
    assert.equal(sevk.status, 201, sevk.text);

    const once = await bakiye(whA, itemB);
    const teslim = await request(app, 'POST', '/fason/teslimatlar', {
      headers: hdr(),
      body: {
        order_id: order.order.id,
        to_warehouse_id: whA,
        satirlar: [{ item_id: itemB, received_qty: 3, order_line_id: order.line.id }],
      },
    });
    assert.equal(teslim.status, 201, teslim.text);
    assert.equal(teslim.json.status, 'KaliteKontrolBekliyor');

    const iptal = await request(app, 'POST', `/fason/teslimatlar/${teslim.json.id}/iptal`, {
      headers: hdr(), body: {},
    });
    assert.equal(iptal.status, 200, iptal.text);
    assert.equal(iptal.json.status, 'Iptal');
    assert.equal(await bakiye(whA, itemB), once);
    const qc = await pool.query(
      `SELECT status FROM qc_orders WHERE source_type='FASON_TESLIMAT' AND source_id=$1`,
      [teslim.json.id],
    );
    assert.ok(qc.rows.length);
    assert.ok(qc.rows.every((r) => r.status === 'Iptal'));
  });

  it('tedarikçi irsaliyesi sipariş kalanını aşamaz ve mal kabule dönüşür', async () => {
    const po = await pool.query(
      `INSERT INTO purchase_orders (order_no, partner_id, status, company_id, plant_id)
       VALUES ($1,$2,'Onayli',$3,$4) RETURNING id`,
      [`PO-${sfx}`, partnerId, companyId, plantId],
    );
    const pol = await pool.query(
      `INSERT INTO purchase_order_lines (purchase_order_id, item_id, quantity, unit_price, uom_code)
       VALUES ($1,$2,6,10,'AD') RETURNING id`,
      [po.rows[0].id, itemA],
    );

    const fazla = await request(app, 'POST', '/tedarikci-irsaliyeleri', {
      headers: hdr(),
      body: {
        partner_id: partnerId,
        purchase_order_id: po.rows[0].id,
        delivery_note_no: `DNX-${sfx}`,
        satirlar: [{ item_id: itemA, order_line_id: pol.rows[0].id, quantity: 9, unit_price: 10 }],
      },
    });
    assert.equal(fazla.status, 409, fazla.text);

    const dn = await request(app, 'POST', '/tedarikci-irsaliyeleri', {
      headers: hdr(),
      body: {
        partner_id: partnerId,
        purchase_order_id: po.rows[0].id,
        delivery_note_no: `DN-${sfx}`,
        satirlar: [{ item_id: itemA, order_line_id: pol.rows[0].id, quantity: 6, unit_price: 10 }],
      },
    });
    assert.equal(dn.status, 201, dn.text);
    assert.equal(Number(dn.json.plant_id), Number(plantId));
    assert.equal(dn.json.satirlar[0].uom_code, 'AD');
    assert.equal(Number(dn.json.satirlar[0].unit_price), 10);

    const kabul = await request(app, 'POST', `/tedarikci-irsaliyeleri/${dn.json.id}/mal-kabul`, {
      headers: hdr(),
      body: { warehouse_id: whGiris },
    });
    assert.equal(kabul.status, 201, kabul.text);
    assert.ok(kabul.json.id);
    assert.equal(kabul.json.status, 'Taslak');
    assert.equal(kabul.json.item_movement_id, null);
    const taslakSonra = await request(app, 'GET', `/tedarikci-irsaliyeleri/${dn.json.id}`, { headers: hdr() });
    assert.equal(taslakSonra.json.status, 'Acik');
    const tekrar = await request(app, 'POST', `/tedarikci-irsaliyeleri/${dn.json.id}/mal-kabul`, {
      headers: hdr(),
      body: { warehouse_id: whGiris },
    });
    assert.equal(tekrar.status, 409, tekrar.text);
    const onay = await request(app, 'POST', `/mal-kabuller/${kabul.json.id}/onayla`, { headers: hdr(), body: {} });
    assert.equal(onay.status, 200, onay.text);
    assert.equal(onay.json.status, 'Onayli');
    const sonra = await request(app, 'GET', `/tedarikci-irsaliyeleri/${dn.json.id}`, { headers: hdr() });
    assert.equal(sonra.json.status, 'Kapali');
  });

  it('mal kabul taslağı stok yazmaz; onaylayınca bakiye artar', async () => {
    const po = await pool.query(
      `INSERT INTO purchase_orders (order_no, partner_id, status, company_id, plant_id)
       VALUES ($1,$2,'Onayli',$3,$4) RETURNING id`,
      [`POD-${sfx}`, partnerId, companyId, plantId],
    );
    await pool.query(
      `INSERT INTO purchase_order_lines (purchase_order_id, item_id, quantity, unit_price, uom_code)
       VALUES ($1,$2,5,10,'AD')`,
      [po.rows[0].id, itemA],
    );
    const once = await bakiye(whGiris, itemA);
    const taslak = await request(app, 'POST', '/mal-kabuller', {
      headers: hdr(),
      body: { purchase_order_id: po.rows[0].id, warehouse_id: whGiris, status: 'Taslak' },
    });
    assert.equal(taslak.status, 201, taslak.text);
    assert.equal(taslak.json.status, 'Taslak');
    assert.equal(taslak.json.item_movement_id, null);
    assert.equal(await bakiye(whGiris, itemA), once);

    const onay = await request(app, 'POST', `/mal-kabuller/${taslak.json.id}/onayla`, { headers: hdr(), body: {} });
    assert.equal(onay.status, 200, onay.text);
    assert.equal(onay.json.status, 'Onayli');
    assert.ok(onay.json.item_movement_id);
    assert.equal(Number(onay.json.id), Number(taslak.json.id));
    assert.equal(await bakiye(whGiris, itemA), once + 5);
  });
});
