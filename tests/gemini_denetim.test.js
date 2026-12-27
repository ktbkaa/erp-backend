/**
 * Gemini denetiminde doğrulanan P0 düzeltmeleri:
 * tahsilat/ödeme GET firma kapsamı (plant_id boş olsa da company_id) ve
 * hareket kodu CiftYonlu yönünün API'de kabulü.
 */
const { describe, it, before } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const express = require('express');
require('dotenv').config();
if (process.env.ERP_AUTH_SOFT == null) process.env.ERP_AUTH_SOFT = '1';
process.env.ERP_LOCAL_DEFAULT_USER = '';
process.env.ERP_AUTH_LOCAL_BYPASS = '0';

const pool = require('../db');
const { request } = require('./helpers/app');
const { SPECS } = require('../src/middleware/firmaKayitKapsami');
require('./helpers/testVeriTemizligi').kur();

function createScopeApp() {
  const { authOptional, authRequired } = require('../src/middleware/authJwt');
  const { companyContext } = require('../src/middleware/firmaContext');
  const { firmaKayitKapsami } = require('../src/middleware/firmaKayitKapsami');
  const { authorizeRequest } = require('../src/middleware/authorize');
  const app = express();
  app.use(express.json());
  app.use(authOptional);
  app.use(authRequired);
  app.use(companyContext);
  app.use(authorizeRequest);
  app.use(firmaKayitKapsami());
  app.use('/tahsilat-odemeler', require('../routes/receipts_payments'));
  app.use('/hareket-kodlari', require('../routes/movement_codes'));
  const { errorHandler, notFoundHandler } = require('../src/middleware/errorHandler');
  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}

describe('gemini denetim P0', () => {
  const tag = `GMD${Date.now().toString(36).toUpperCase()}`;
  const ids = {};
  let app;
  const admin = { 'X-Kullanici-Kodu': 'owner' };

  before(async () => {
    app = createScopeApp();
    const q = async (sql, params) => (await pool.query(sql, params)).rows[0];
    ids.A = (await q(
      `INSERT INTO companies (company_code, company_name) VALUES ($1,$2) RETURNING id`,
      [`${tag}A`, 'Denetim A'],
    )).id;
    ids.B = (await q(
      `INSERT INTO companies (company_code, company_name) VALUES ($1,$2) RETURNING id`,
      [`${tag}B`, 'Denetim B'],
    )).id;
    ids.partnerA = (await q(
      `INSERT INTO partners (partner_code, partner_name, partner_type, company_id)
       VALUES ($1,'A Tedarik','Tedarikci',$2) RETURNING id`,
      [`${tag}PA`, ids.A],
    )).id;
    ids.payA = (await q(
      `INSERT INTO receipts_payments
         (document_no, type, partner_id, amount, currency_code, payment_method, status, company_id, plant_id)
       VALUES ($1,'Odeme',$2,10,'TRY','Nakit','Taslak',$3,NULL) RETURNING id`,
      [`${tag}-OD`, ids.partnerA, ids.A],
    )).id;
  });

  it('tahsilat SPEC company_id kullanır; plant_id boş kayıt seçili firmada 200', async () => {
    assert.match(SPECS['/tahsilat-odemeler'].sql, /t\.company_id/);
    const own = await request(app, 'GET', `/tahsilat-odemeler/${ids.payA}`, {
      headers: { ...admin, 'X-Firma-Id': String(ids.A) },
    });
    assert.equal(own.status, 200, JSON.stringify(own.json));
    assert.equal(own.json.type, 'Odeme');
    assert.equal(Number(own.json.company_id), Number(ids.A));

    const other = await request(app, 'GET', `/tahsilat-odemeler/${ids.payA}`, {
      headers: { ...admin, 'X-Firma-Id': String(ids.B) },
    });
    assert.equal(other.status, 404);
    assert.equal(other.json.kod, 'FIRMA_KAPSAM');
  });

  it('hareket kodu CiftYonlu yönünü kabul eder', async () => {
    const code = `${tag}DZ`;
    const created = await request(app, 'POST', '/hareket-kodlari', {
      headers: { ...admin, 'X-Firma-Id': String(ids.A) },
      body: {
        movement_code: code,
        movement_name: 'Denetim çift yön',
        document_type: 'Duzeltme',
        direction: 'CiftYonlu',
        affects_stock: true,
      },
    });
    assert.equal(created.status, 201, JSON.stringify(created.json));
    assert.equal(created.json.direction, 'CiftYonlu');

    const updated = await request(app, 'PUT', `/hareket-kodlari/${created.json.id}`, {
      headers: { ...admin, 'X-Firma-Id': String(ids.A) },
      body: { movement_name: 'Denetim çift yön 2', direction: 'CiftYonlu' },
    });
    assert.equal(updated.status, 200, JSON.stringify(updated.json));
    assert.equal(updated.json.direction, 'CiftYonlu');
  });

  it('SPA hareket yön listesi ve tahsilat numaratörü tip bazlıdır', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
    assert.match(src, /options: \['Giris', 'Cikis', 'CiftYonlu', 'Transfer', 'Bilgi'\]/);
    assert.match(src, /numeratorFromField: \{ field: 'type', map: \{ Tahsilat: 'TAHSILAT', Odeme: 'ODEME' \} \}/);
    const start = src.indexOf("id: 'satis-faturalari'");
    const end = src.indexOf("id: 'alis-faturalari'", start);
    const block = src.slice(start, end);
    assert.match(block, /convertAction: \{ label: 'İade Oluştur'/);
    assert.match(block, /secondaryAction: \{ label: 'İptal Et'/);
    assert.doesNotMatch(block, /extraActions:/);
  });
});
