'use strict';

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { createApp, request } = require('./helpers/app');
require('./helpers/testVeriTemizligi').kur();

describe('4 aylık Marvel sınamasında bulunan hata düzeltmeleri', () => {
  let app;
  let pool;
  const stamp = Date.now().toString().slice(-7);
  const cleanup = [];

  before(() => {
    ({ app, pool } = createApp());
  });

  after(async () => {
    for (const fn of cleanup.reverse()) await fn().catch(() => null);
  });

  it('onaylı mal kabul güncellemesi alan hatası vermez; depo değişimi kilitlidir', async () => {
    const wh = await pool.query('SELECT id, company_id, plant_id FROM warehouses WHERE company_id IS NOT NULL ORDER BY id LIMIT 1');
    const po = await pool.query('SELECT id FROM purchase_orders ORDER BY id LIMIT 1');
    if (!wh.rows[0] || !po.rows[0]) return;
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const ins = await client.query(
        `INSERT INTO goods_receipts (receipt_no, purchase_order_id, warehouse_id, company_id, plant_id, status)
         VALUES ($1,$2,$3,$4,$5,'Onayli') RETURNING id`,
        [`TST-GR-${stamp}`, po.rows[0].id, wh.rows[0].id, wh.rows[0].company_id, wh.rows[0].plant_id],
      );
      await client.query(`UPDATE goods_receipts SET description='not güncellendi' WHERE id=$1`, [ins.rows[0].id]);
      const other = await client.query('SELECT id FROM warehouses WHERE id <> $1 ORDER BY id LIMIT 1', [wh.rows[0].id]);
      await client.query('SAVEPOINT depo');
      await assert.rejects(
        () => client.query(`UPDATE goods_receipts SET warehouse_id=$2 WHERE id=$1`, [ins.rows[0].id, other.rows[0].id]),
        /depo değiştirilemez|kilit/i,
      );
      await client.query('ROLLBACK TO SAVEPOINT depo');
    } finally {
      await client.query('ROLLBACK').catch(() => null);
      client.release();
    }
  });

  it('bakım yedek parça çıkışı onaylanınca stok hareketi oluşur', async () => {
    const plant = await pool.query('SELECT id, company_id FROM plants ORDER BY id LIMIT 1');
    const { id: plantId, company_id: companyId } = plant.rows[0];
    const headers = { 'x-firma-id': String(companyId) };
    const whIns = await pool.query(
      `INSERT INTO warehouses (warehouse_code, warehouse_name, plant_id, company_id, is_active, warehouse_role)
       VALUES ($1,'Test Yedek Parça',$2,$3,TRUE,'Normal') RETURNING id`,
      [`TST-YP-${stamp}`, plantId, companyId],
    );
    const whId = whIns.rows[0].id;
    const itemIns = await pool.query(
      `INSERT INTO items (item_code, item_name, uom_code, item_type, procurement_type, company_id, is_active, lot_policy)
       VALUES ($1,'Test Conta','AD','Hammadde','Satinalma',$2,TRUE,'Takipsiz') RETURNING id`,
      [`TST-CONTA-${stamp}`, companyId],
    );
    const itemId = itemIns.rows[0].id;
    await pool.query('INSERT INTO item_warehouses (item_id, warehouse_id, plant_id, is_active) VALUES ($1,$2,$3,TRUE)', [itemId, whId, plantId]);
    const { createStockMovement } = require('../src/services/stokHareketService');
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await createStockMovement(client, {
        hareketTipi: 'STOK_GIRIS', isYeriId: plantId, depoId: whId, belgeTipi: 'Sayim', description: 'Test açılış', firmaId: companyId,
        satirlar: [{ item_id: itemId, quantity: 5, direction: 1, stock_status: 'Kullanilabilir', otomatik_parti: false }],
      });
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
    const order = await request(app, 'POST', '/bakim/is-emirleri', { headers, body: { company_id: companyId, plant_id: plantId, description: 'Parça çıkış testi' } });
    assert.equal(order.status, 201, JSON.stringify(order.json));
    const part = await request(app, 'POST', `/bakim/is-emirleri/${order.json.id}/yedek-parca`, {
      headers, body: { task_name: 'Conta', warehouse_id: whId, item_id: itemId, quantity: 2 },
    });
    assert.equal(part.status, 201, JSON.stringify(part.json));
    const out = await request(app, 'POST', `/bakim/is-emirleri/${order.json.id}/yedek-parca/${part.json.id}/cikis`, { headers, body: { onay: true } });
    assert.equal(out.status, 200, JSON.stringify(out.json));
    assert.equal(out.json.issued, true);
    assert.ok(out.json.movement_id);
    const bal = await pool.query(`SELECT COALESCE(SUM(quantity),0)::numeric AS q FROM stock_balances WHERE warehouse_id=$1 AND item_id=$2`, [whId, itemId]);
    assert.equal(Number(bal.rows[0].q), 3);
  });

  it('yeni firmaya doküman tipleri ve modül kuralları ilk kullanımda kendiliğinden gelir', async () => {
    const svc = require('../src/services/dokumanService');
    const c = await pool.query(
      `INSERT INTO companies (company_code, company_name) VALUES ($1,'Doküman Varsayılan Test') RETURNING id, company_code`,
      [`DV${stamp}`.slice(0, 20)],
    );
    cleanup.push(async () => {
      await pool.query('DELETE FROM uygulama_dokuman_kurallari WHERE company_id=$1', [c.rows[0].id]);
      await pool.query('DELETE FROM dokuman_tipleri WHERE company_id=$1', [c.rows[0].id]);
      await pool.query('DELETE FROM companies WHERE id=$1', [c.rows[0].id]);
    });
    await svc.ensureTypeSeed(pool, c.rows[0]);
    await svc.ensureTypeSeed(pool, c.rows[0]);
    const tipler = await pool.query('SELECT tip_kodu FROM dokuman_tipleri WHERE company_id=$1', [c.rows[0].id]);
    const kurallar = await pool.query('SELECT modul_kodu FROM uygulama_dokuman_kurallari WHERE company_id=$1', [c.rows[0].id]);
    assert.equal(tipler.rows.length, 10);
    assert.equal(kurallar.rows.length, 13);
  });
});
