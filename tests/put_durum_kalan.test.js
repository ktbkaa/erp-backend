require('dotenv').config();
if (process.env.ERP_AUTH_SOFT == null) process.env.ERP_AUTH_SOFT = '1';

const { describe, it, before } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { request } = require('./helpers/app');
require('./helpers/testVeriTemizligi').kur();

describe('Kalan PUT durum yazımı', () => {
  let app;
  let pool;

  before(() => {
    pool = require('../db');
    const { authOptional, authRequired } = require('../src/middleware/authJwt');
    const { errorHandler } = require('../src/middleware/errorHandler');
    app = express();
    app.use(express.json());
    app.use(authOptional);
    app.use(authRequired);
    app.use('/stok-serileri', require('../routes/item_serials'));
    app.use('/delivery_notes', require('../routes/delivery_notes'));
    app.use(errorHandler);
  });

  it('seri durumu PUT ile değişmez', async (t) => {
    const stok = await pool.query(`SELECT id FROM items ORDER BY id LIMIT 1`);
    if (!stok.rows[0]) return t.skip('stok yok');
    const created = await request(app, 'POST', '/stok-serileri', {
      body: { item_id: stok.rows[0].id, serial_no: `SR${Date.now()}` },
    });
    assert.equal(created.status, 201, created.text);
    const put = await request(app, 'PUT', `/stok-serileri/${created.json.id}`, {
      body: { status: 'Sevk' },
    });
    assert.equal(put.status, 409, put.text);
    const ayni = await request(app, 'PUT', `/stok-serileri/${created.json.id}`, {
      body: { status: created.json.status || 'Depoda' },
    });
    assert.equal(ayni.status, 200, ayni.text);
    assert.equal(ayni.json.status, created.json.status || 'Depoda');
  });

  it('irsaliye durumu PUT ile değişmez', async (t) => {
    const mevcut = await pool.query(
      `SELECT id, status, partner_id, warehouse_id FROM delivery_notes
       WHERE COALESCE(status,'Taslak') = 'Taslak' ORDER BY id DESC LIMIT 1`,
    );
    if (!mevcut.rows[0]) return t.skip('taslak irsaliye yok');
    const put = await request(app, 'PUT', `/delivery_notes/${mevcut.rows[0].id}`, {
      body: { status: 'Onayli', partner_id: mevcut.rows[0].partner_id, warehouse_id: mevcut.rows[0].warehouse_id },
    });
    assert.equal(put.status, 409, put.text);
    const sonra = await pool.query('SELECT status FROM delivery_notes WHERE id=$1', [mevcut.rows[0].id]);
    assert.equal(sonra.rows[0].status, mevcut.rows[0].status);
  });
});
