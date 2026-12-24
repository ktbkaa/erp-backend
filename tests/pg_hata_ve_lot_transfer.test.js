/**
 * Veri hatası → 4xx eşlemesi ve lot takipli stokta parti belirtilmeden FIFO transfer / statü değişimi.
 */
const { describe, it, before } = require('node:test');
const assert = require('node:assert/strict');
const { pgErrorResponse, sendRouteError } = require('../src/middleware/errorHandler');
require('./helpers/testVeriTemizligi').kur();

describe('pgErrorResponse', () => {
  it('kısıt / zorunlu / biçim hatalarını 4xx yapar, kod hatasını 500 bırakır', () => {
    assert.equal(pgErrorResponse({ code: '23514', constraint: 'x_check' }).status, 400);
    assert.equal(pgErrorResponse({ code: '23502', column: 'title' }).body.hata.includes('title'), true);
    assert.equal(pgErrorResponse({ code: '23505', detail: 'Key (code)=(A) already exists.' }).status, 409);
    assert.equal(pgErrorResponse({ code: '23503' }).status, 409);
    assert.equal(pgErrorResponse({ code: '22P02', message: 'invalid input' }).status, 400);
    assert.equal(pgErrorResponse({ code: '42703' }), null);
    assert.equal(pgErrorResponse(new Error('x')), null);
  });

  it('sendRouteError err.status değerini korur', () => {
    let st = null;
    let body = null;
    const res = { headersSent: false, status(s) { st = s; return this; }, json(b) { body = b; return this; } };
    sendRouteError(res, Object.assign(new Error('Bulunamadı'), { status: 404 }), { method: 'GET', originalUrl: '/x' });
    assert.equal(st, 404);
    assert.equal(body.hata, 'Bulunamadı');
  });
});

describe('lot takipli FIFO transfer', () => {
  let pool;
  before(() => {
    require('dotenv').config();
    pool = require('../db');
  });

  it('parti verilmeden transfer ve statü değişimi lotları taşır', async () => {
    const { transferBetweenWarehouses, transferStockStatus, createStockMovement } = require('../src/services/stokHareketService');
    const pair = await pool.query(
      `SELECT i.id AS item_id, w1.id AS w1, w2.id AS w2
         FROM items i
         JOIN item_warehouses a ON a.item_id = i.id AND a.is_active IS DISTINCT FROM FALSE
         JOIN warehouses w1 ON w1.id = a.warehouse_id
         JOIN item_warehouses b ON b.item_id = i.id AND b.warehouse_id <> a.warehouse_id AND b.is_active IS DISTINCT FROM FALSE
         JOIN warehouses w2 ON w2.id = b.warehouse_id
        WHERE i.lot_policy IN ('Zorunlu','IstegeBagli')
        ORDER BY i.id LIMIT 1`
    );
    if (!pair.rows[0]) return;
    const { item_id: itemId, w1, w2 } = pair.rows[0];
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const lot = `TFIFO-${Date.now()}`;
      await createStockMovement(client, {
        hareketTipi: 'STOK_GIRIS',
        depoId: w1,
        belgeTipi: 'TEST_FIFO',
        depoZorunluAtla: true,
        satirlar: [{ item_id: itemId, quantity: 4, direction: 1, lot_no: lot, stock_status: 'Kalitede' }],
      });
      const tr = await transferBetweenWarehouses(client, {
        kaynakDepoId: w1, hedefDepoId: w2, stokId: itemId, quantity: 4,
        stokStatu: 'Kalitede', statuCikisIzin: true, depoZorunluAtla: true, belgeTipi: 'TEST_FIFO',
      });
      const girisLot = await client.query(
        `SELECT DISTINCT lot_id FROM stock_movement_lines WHERE movement_id=$1`, [tr.giris.hareket.id]
      );
      assert.ok(girisLot.rows.every((r) => r.lot_id != null), 'transfer satırları lot taşımalı');
      await transferStockStatus(client, {
        depoId: w2, stokId: itemId, quantity: 4, kaynakStatu: 'Kalitede', hedefStatu: 'Kullanilabilir', belgeTipi: 'TEST_FIFO',
      });
    } finally {
      await client.query('ROLLBACK').catch(() => {});
      client.release();
    }
  });
});
