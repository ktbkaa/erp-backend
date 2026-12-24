const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
require('dotenv').config();
if (process.env.ERP_AUTH_SOFT == null) process.env.ERP_AUTH_SOFT = '1';
const pool = require('../db');
const { request } = require('./helpers/app');
const { fieldNote, fieldColumn, normalizeNumericDefault, extractScreens } = require('../scripts/doc/ui-db-sozluk');
const fs = require('fs');
const path = require('path');
require('./helpers/testVeriTemizligi').kur();

function buildApp() {
  const { authOptional, authRequired } = require('../src/middleware/authJwt');
  const { errorHandler, notFoundHandler } = require('../src/middleware/errorHandler');
  const app = express();
  app.use(express.json());
  app.use(authOptional);
  app.use(authRequired);
  app.use('/tedarikci-irsaliyeleri', require('../routes/vendor_delivery_notes'));
  app.use('/numerator', require('../routes/number_series'));
  app.use('/belge-tipleri', require('../routes/document_types'));
  app.use('/hareket-kodlari', require('../routes/movement_codes'));
  app.use('/e-belge', require('../routes/e_belge'));
  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}

describe('irsaliye akış şeması ve kuralları', () => {
  const app = buildApp();
  let partnerId;
  let companyId;
  let noteId;

  before(async () => {
    const firma = await pool.query('SELECT id FROM companies ORDER BY id LIMIT 1');
    companyId = firma.rows[0].id;
    const partner = await pool.query(
      `INSERT INTO partners (partner_code, partner_name, partner_type, company_id, tax_id)
       VALUES ($1, 'IRS Test', 'Tedarikci', $2, $3) RETURNING id`,
      [`IRS${Date.now()}`, companyId, `9${String(Date.now()).slice(-9)}`],
    );
    partnerId = partner.rows[0].id;
  });

  after(async () => {
    if (noteId) {
      await pool.query('DELETE FROM vendor_delivery_note_lines WHERE delivery_note_id=$1', [noteId]).catch(() => null);
      await pool.query('DELETE FROM vendor_delivery_notes WHERE id=$1', [noteId]).catch(() => null);
    }
    if (partnerId) await pool.query('DELETE FROM partners WHERE id=$1', [partnerId]).catch(() => null);
    await pool.end();
  });

  it('firma, KDV ve şoför kolonları şemada vardır', async () => {
    const cols = await pool.query(
      `SELECT table_name, column_name FROM information_schema.columns
       WHERE (table_name, column_name) IN (
         ('number_series', 'company_id'),
         ('document_types', 'company_id'),
         ('movement_codes', 'company_id'),
         ('vendor_delivery_note_lines', 'vat_rate'),
         ('vendor_delivery_notes', 'grand_total'),
         ('goods_receipt_lines', 'discount_rate'),
         ('goods_receipts', 'tax_amount'),
         ('shipment_orders', 'driver_last_name'),
         ('shipment_orders', 'driver_national_id'),
         ('shipment_orders', 'driver_mobile'),
         ('sales_order_lines', 'withholding_code'),
         ('sales_order_lines', 'currency_code')
       )`,
    );
    assert.equal(cols.rows.length, 12);
    const uniq = await pool.query(
      `SELECT 1 FROM pg_constraint WHERE conname = 'number_series_prefix_key'`,
    );
    assert.equal(uniq.rowCount, 0);
  });

  it('alış irsaliyesi satır KDV ve genel toplamı yazar', async () => {
    const item = await pool.query('SELECT id FROM items ORDER BY id LIMIT 1');
    const created = await request(app, 'POST', '/tedarikci-irsaliyeleri', {
      headers: { 'x-firma-id': String(companyId) },
      body: {
        partner_id: partnerId,
        delivery_note_no: `TIRS${Date.now()}`,
        satirlar: [{ item_id: item.rows[0].id, quantity: 2, unit_price: 10, vat_rate: 20, discount_rate: 0 }],
      },
    });
    assert.equal(created.status, 201, created.text);
    noteId = created.json.id;
    const row = await pool.query(
      'SELECT subtotal, tax_amount, grand_total FROM vendor_delivery_notes WHERE id=$1',
      [noteId],
    );
    assert.equal(Number(row.rows[0].subtotal), 20);
    assert.equal(Number(row.rows[0].tax_amount), 4);
    assert.equal(Number(row.rows[0].grand_total), 24);
  });

  it('numaratör listesi firma kolonunu döner', async () => {
    const listed = await request(app, 'GET', '/numerator', {
      headers: { 'x-firma-id': String(companyId) },
    });
    assert.equal(listed.status, 200, listed.text);
    assert.ok(Array.isArray(listed.json));
    if (listed.json[0]) assert.ok('company_id' in listed.json[0]);
  });

  it('doküman sözlüğü irsaliye mal tutarını subtotal ile eşler', () => {
    assert.equal(fieldColumn('irsaliye-yonetimi', 'subtotal'), 'delivery_notes.subtotal');
    assert.match(fieldNote('belge-tipleri', 'affects_stock'), /stok hareketi/);
    assert.match(fieldNote('irsaliye-yonetimi', 'scenario'), /TEMELIRSALIYE/);
    assert.equal(normalizeNumericDefault('θ'), '0');
    const source = fs.readFileSync(path.join(__dirname, '../public/app.js'), 'utf8');
    const sevk = extractScreens(source).find((s) => s.id === 'sevk-emirleri');
    assert.ok(sevk);
    assert.equal(sevk.fields.some((f) => f.key === 'delivery_note_no'), false);
    assert.equal(source.includes('TICARIIRSALIYE'), false);
    assert.equal(source.includes("key: 'carrier_company'"), false);
  });
});
