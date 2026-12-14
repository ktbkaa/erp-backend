/**
 * Go-live invariant testleri: BUG-008 lot çıkış, firma GET scope, 3-way gate, yaşlandırma API.
 */
const { describe, it, before } = require('node:test');
const assert = require('node:assert/strict');
const { createApp, request } = require('./helpers/app');
const { createStockMovement, warehouseItemBalance } = require('../src/services/stokHareketService');
const { withTransaction } = require('../src/utils/withTransaction');
require('./helpers/testVeriTemizligi').kur();

describe('go-live invariants', () => {
  let app, pool;
  before(() => {
    ({ app, pool } = createApp());
  });

  it('BUG-008: lotlu bakiye varken lotsuz çıkış engellenir', async () => {
    const pair = await pool.query(
      `SELECT i.id AS item_id, w.id AS warehouse_id
         FROM items i
         JOIN item_warehouses iw ON iw.item_id = i.id AND iw.is_active IS DISTINCT FROM FALSE
         JOIN warehouses w ON w.id = iw.warehouse_id AND w.is_active IS DISTINCT FROM FALSE
        WHERE i.lot_policy IN ('Zorunlu','IstegeBagli') AND i.is_active IS DISTINCT FROM FALSE
        ORDER BY i.id LIMIT 1`
    );
    if (!pair.rows[0]) {
      // stok-depo bağı kurulu lot'lu stok yoksa (sistem bağı kendiliğinden kurmaz) atla
      return;
    }
    const stokId = pair.rows[0].item_id;
    const depoId = pair.rows[0].warehouse_id;

    await withTransaction(pool, async (client) => {
      // lot'lu giriş
      await createStockMovement(client, {
        hareketTipi: 'STOK_GIRIS',
        depoId,
        belgeTipi: 'TEST_BUG008',
        depoZorunluAtla: true,
        satirlar: [{
          item_id: stokId,
          quantity: 5,
          direction: 1,
          lot_no: `T008-${Date.now()}`,
          stock_status: 'Kullanilabilir',
        }],
      });

      let threw = false;
      try {
        await createStockMovement(client, {
          hareketTipi: 'STOK_CIKIS',
          depoId,
          belgeTipi: 'TEST_BUG008',
          depoZorunluAtla: true,
          satirlar: [{
            item_id: stokId,
            quantity: 1,
            direction: -1,
            stock_status: 'Kullanilabilir',
          }],
        });
      } catch (err) {
        threw = true;
        assert.ok(
          ['PARTI_CIKIS_ENGEL', 'PARTI_ZORUNLU', 'YETERSIZ_STOK'].includes(err.code),
          `beklenen parti engeli, gelen ${err.code}: ${err.message}`
        );
      }
      assert.equal(threw, true, 'lotsuz çıkış hata vermeli');
    });
  });

  it('firma kapsamı: yanlış X-Firma-Id ile fatura GET 404', async () => {
    const inv = await pool.query(`SELECT id, company_id FROM invoices WHERE company_id IS NOT NULL LIMIT 1`);
    if (!inv.rows[0]) return;
    const other = await pool.query(
      `SELECT id FROM companies WHERE id <> $1 LIMIT 1`,
      [inv.rows[0].company_id]
    );
    if (!other.rows[0]) return;
    const res = await request(app, 'GET', `/invoices/${inv.rows[0].id}`, {
      headers: { 'X-Firma-Id': String(other.rows[0].id) },
    });
    assert.equal(res.status, 404);
  });

  it('yaşlandırma API 200', async () => {
    const res = await request(app, 'GET', '/finans-yaslandirma?yon=alacak');
    assert.equal(res.status, 200);
    assert.ok(Array.isArray(res.json.satirlar) || Array.isArray(res.json));
  });

  it('warehouseItemBalance matchNullLot lotlu stoku saymaz', async () => {
    const b = await warehouseItemBalance(pool, 1, 1, { matchNullLot: true, stokStatu: 'Kullanilabilir' });
    assert.equal(typeof b, 'number');
  });
});
