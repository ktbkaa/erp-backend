/**
 * Tüketim deposu kuralı: hammadde `component_warehouse_id` deposundan, yarı mamul bileşen
 * `wip_warehouse_id` (yarı mamul deposu) üzerinden düşer. Stok-depo bağı (item_warehouses)
 * sistem tarafından hiçbir zaman otomatik oluşturulmaz.
 */
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { createApp, request } = require('./helpers/app');
const { withTransaction } = require('../src/utils/withTransaction');
const { createStockMovement } = require('../src/services/stokHareketService');
require('./helpers/testVeriTemizligi').kur();

describe('üretim: yarı mamul tüketimi WIP deposundan düşer', () => {
  let app;
  let pool;
  const sfx = String(Date.now()).slice(-7);
  const adminCode = `tst-ym-adm-${sfx}`;
  let companyId;
  let plantId;
  let adminId;
  let hmWh;
  let wipWh;
  let fgWh;
  let hm;
  let ym;
  let fg;
  let bomId;
  let routeId;
  const orderIds = [];

  const hdr = () => ({ 'X-Kullanici-Kodu': adminCode, 'X-Firma-Id': String(companyId) });

  async function bakiye(depoId, itemId) {
    const r = await pool.query(
      `SELECT COALESCE(SUM(quantity), 0)::float AS q FROM stock_balances WHERE warehouse_id = $1 AND item_id = $2`,
      [depoId, itemId],
    );
    return r.rows[0].q;
  }

  async function stokGir(depoId, itemId, qty) {
    await withTransaction(pool, (client) => createStockMovement(client, {
      hareketTipi: 'STOK_GIRIS',
      depoId,
      isYeriId: plantId,
      satirlar: [{ item_id: itemId, quantity: qty, direction: 1, uom_code: 'AD' }],
    }));
  }

  async function yeniEmir(extra = {}) {
    const r = await request(app, 'POST', '/uretim-emirleri', {
      headers: hdr(),
      body: {
        item_id: fg,
        product_bom_id: bomId,
        route_id: routeId,
        plant_id: plantId,
        company_id: companyId,
        component_warehouse_id: hmWh,
        wip_warehouse_id: wipWh,
        fg_warehouse_id: fgWh,
        planned_quantity: 10,
        status: 'Acik',
        ...extra,
      },
    });
    assert.equal(r.status, 201, r.text);
    orderIds.push(r.json.id);
    return r.json.id;
  }

  before(async () => {
    ({ app, pool } = createApp());
    companyId = (await pool.query(
      `INSERT INTO companies (company_code, company_name) VALUES ($1, $2) RETURNING id`,
      [`TSTUE${sfx}`, `YM tüketim test ${sfx}`],
    )).rows[0].id;
    plantId = (await pool.query(
      `INSERT INTO plants (company_id, plant_code, plant_name) VALUES ($1, $2, 'YM test tesis') RETURNING id`,
      [companyId, `TSTUE-P-${sfx}`],
    )).rows[0].id;
    adminId = (await pool.query(
      `INSERT INTO users (first_name, last_name, user_code, role, is_active)
       VALUES ('Test', 'Yonetici', $1, 'Yonetici', TRUE) RETURNING id`,
      [adminCode],
    )).rows[0].id;
    const depo = async (kod, rol) => (await pool.query(
      `INSERT INTO warehouses (plant_id, warehouse_code, warehouse_name, warehouse_role, company_id)
       VALUES ($1, $2, $3, $4, $5) RETURNING id`,
      [plantId, `${kod}-${sfx}`, `${kod} test`, rol, companyId],
    )).rows[0].id;
    hmWh = await depo('HM', 'Hammadde');
    wipWh = await depo('YM', 'YariMamul');
    fgWh = await depo('MM', 'Mamul');
    const stok = async (kod, tip) => (await pool.query(
      `INSERT INTO items (item_code, item_name, item_type, uom_code, is_active, company_id)
       VALUES ($1, $2, $3, 'AD', TRUE, $4) RETURNING id`,
      [`TSTYM-${kod}-${sfx}`, `YM test ${kod}`, tip, companyId],
    )).rows[0].id;
    hm = await stok('HM', 'Hammadde');
    ym = await stok('YM', 'YariMamul');
    fg = await stok('FG', 'Mamul');
    const bagla = (itemId, depoId) => pool.query(
      `INSERT INTO item_warehouses (item_id, warehouse_id, plant_id, is_active) VALUES ($1, $2, $3, TRUE)`,
      [itemId, depoId, plantId],
    );
    await bagla(hm, hmWh);
    await bagla(ym, wipWh);
    await bagla(fg, fgWh);
    await bagla(fg, wipWh);

    bomId = (await pool.query(
      `INSERT INTO boms (finished_good_item_id, bom_code, bom_name, quantity, company_id, fg_warehouse_id)
       VALUES ($1, $2, 'YM test BOM', 1, $3, $4) RETURNING id`,
      [fg, `TSTYM-BOM-${sfx}`, companyId, fgWh],
    )).rows[0].id;
    await pool.query(
      `INSERT INTO bom_lines (product_bom_id, component_item_id, quantity, uom_code, line_no, company_id)
       VALUES ($1, $2, 2, 'AD', 10, $4), ($1, $3, 1, 'AD', 20, $4)`,
      [bomId, hm, ym, companyId],
    );
    routeId = (await pool.query(
      `INSERT INTO routings (item_id, route_code, route_name, company_id) VALUES ($1, $2, 'YM test rota', $3) RETURNING id`,
      [fg, `TSTYM-RT-${sfx}`, companyId],
    )).rows[0].id;
    await pool.query(
      `INSERT INTO routing_operations (route_id, line_no, operation_code, operation_name, output_item_id, company_id)
       VALUES ($1, 10, 'OP10', 'Montaj', $2, $3)`,
      [routeId, fg, companyId],
    );
  });

  after(async () => {
    const q = (sql, p) => pool.query(sql, p).catch(() => {});
    await q('DELETE FROM production_order_operation_components WHERE operation_id IN (SELECT id FROM production_order_operations WHERE order_id = ANY($1))', [orderIds]);
    await q('DELETE FROM production_receipt_materials WHERE receipt_id IN (SELECT id FROM production_receipts WHERE order_id = ANY($1))', [orderIds]);
    await q('DELETE FROM production_receipts WHERE order_id = ANY($1)', [orderIds]);
    await q('DELETE FROM production_order_components WHERE order_id = ANY($1)', [orderIds]);
    await q('DELETE FROM production_order_operations WHERE order_id = ANY($1)', [orderIds]);
    await q('DELETE FROM production_orders WHERE id = ANY($1)', [orderIds]);
    await q('DELETE FROM routing_operations WHERE route_id = $1', [routeId]);
    await q('DELETE FROM routings WHERE id = $1', [routeId]);
    await q('DELETE FROM bom_lines WHERE product_bom_id = $1', [bomId]);
    await q('DELETE FROM boms WHERE id = $1', [bomId]);
    await q('DELETE FROM users WHERE id = $1', [adminId]);
  });

  it('emir oluşturulurken yarı mamul bileşen satırı WIP deposuyla damgalanır, hammadde bileşen deposuyla', async () => {
    const id = await yeniEmir();
    const r = await pool.query(
      `SELECT item_id, warehouse_id FROM production_order_components WHERE order_id = $1`,
      [id],
    );
    const dep = Object.fromEntries(r.rows.map((x) => [x.item_id, x.warehouse_id]));
    assert.equal(dep[hm], hmWh);
    assert.equal(dep[ym], wipWh);
  });

  it('üretim girişi: hammadde bileşen deposundan, yarı mamul WIP deposundan düşer (malzeme çıkış deposu = bileşen deposu gelse bile)', async () => {
    await stokGir(hmWh, hm, 100);
    await stokGir(wipWh, ym, 100);
    const id = await yeniEmir();
    const hmOnce = await bakiye(hmWh, hm);
    const ymOnce = await bakiye(wipWh, ym);

    const r = await request(app, 'POST', `/uretim-emirleri/${id}/uretim-giris`, {
      headers: hdr(),
      body: {
        quick: true,
        quantity: 10,
        skip_qc: true,
        consume_materials: true,
        product_warehouse_id: fgWh,
        material_warehouse_id: hmWh,
      },
    });
    assert.equal(r.status, 201, r.text);

    assert.equal(await bakiye(hmWh, hm), hmOnce - 20, 'hammadde bileşen deposundan düşmeli');
    assert.equal(await bakiye(wipWh, ym), ymOnce - 10, 'yarı mamul WIP deposundan düşmeli');
    assert.equal(await bakiye(hmWh, ym), 0, 'yarı mamul hammadde deposundan düşmemeli (bakiye oluşmamalı)');
    assert.equal(await bakiye(fgWh, fg) >= 10, true, 'mamul girişi hedef depoda');
  });

  it('eski emir: bileşen satırı yarı mamul için bileşen deposuyla damgalıysa da WIP deposundan düşer', async () => {
    await stokGir(hmWh, hm, 50);
    await stokGir(wipWh, ym, 50);
    const id = await yeniEmir();
    await pool.query(`UPDATE production_order_components SET warehouse_id = $2 WHERE order_id = $1`, [id, hmWh]);
    const ymOnce = await bakiye(wipWh, ym);
    const r = await request(app, 'POST', `/uretim-emirleri/${id}/uretim-giris`, {
      headers: hdr(),
      body: { quick: true, quantity: 10, skip_qc: true, product_warehouse_id: fgWh, material_warehouse_id: hmWh },
    });
    assert.equal(r.status, 201, r.text);
    assert.equal(await bakiye(wipWh, ym), ymOnce - 10);
  });

  it('WIP deposunda stok-depo bağı yoksa tüketim STOK_DEPO_YOK ile reddedilir ve bağ otomatik kurulmaz', async () => {
    await stokGir(hmWh, hm, 50);
    const id = await yeniEmir();
    await pool.query(`DELETE FROM item_warehouses WHERE item_id = $1 AND warehouse_id = $2`, [ym, wipWh]);
    try {
      const r = await request(app, 'POST', `/uretim-emirleri/${id}/uretim-giris`, {
        headers: hdr(),
        body: { quick: true, quantity: 10, skip_qc: true, product_warehouse_id: fgWh, material_warehouse_id: hmWh },
      });
      assert.equal(r.status, 400, r.text);
      assert.match(r.text, /STOK_DEPO_YOK|bağ|tanımlı|depo/i);
      const bag = await pool.query(
        `SELECT 1 FROM item_warehouses WHERE item_id = $1 AND warehouse_id = $2`,
        [ym, wipWh],
      );
      assert.equal(bag.rowCount, 0, 'sistem item_warehouses satırı oluşturmamalı');
      const hmDepoBag = await pool.query(
        `SELECT 1 FROM item_warehouses WHERE item_id = $1 AND warehouse_id = $2`,
        [ym, hmWh],
      );
      assert.equal(hmDepoBag.rowCount, 0, 'yarı mamul hammadde deposuna bağlanmamalı');
    } finally {
      await pool.query(
        `INSERT INTO item_warehouses (item_id, warehouse_id, plant_id, is_active) VALUES ($1, $2, $3, TRUE)`,
        [ym, wipWh, plantId],
      );
    }
  });

  it('WIP deposu tanımsız emirde yarı mamul bileşen deposundan düşer (geri dönüş)', async () => {
    await pool.query(
      `INSERT INTO item_warehouses (item_id, warehouse_id, plant_id, is_active) VALUES ($1, $2, $3, TRUE)`,
      [ym, hmWh, plantId],
    );
    await stokGir(hmWh, hm, 50);
    await stokGir(hmWh, ym, 50);
    const id = await yeniEmir({ wip_warehouse_id: null });
    const ymOnce = await bakiye(hmWh, ym);
    const r = await request(app, 'POST', `/uretim-emirleri/${id}/uretim-giris`, {
      headers: hdr(),
      body: { quick: true, quantity: 10, skip_qc: true, product_warehouse_id: fgWh },
    });
    assert.equal(r.status, 201, r.text);
    assert.equal(await bakiye(hmWh, ym), ymOnce - 10);
  });
});
