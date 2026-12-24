/**
 * Belge akışı: durum serbest PUT ile değil, onay/iptal uçlarıyla değişir.
 */
require('dotenv').config();
if (process.env.ERP_AUTH_SOFT == null) process.env.ERP_AUTH_SOFT = '1';
process.env.ERP_AUTH_LOCAL_BYPASS = '0';
process.env.ERP_LOCAL_DEFAULT_USER = '';

const { describe, it, before } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { request } = require('./helpers/app');
require('./helpers/testVeriTemizligi').kur();

const TAG = `BA${Date.now().toString(36).toUpperCase()}`;

function buildApp() {
  const pool = require('../db');
  const { authOptional, authRequired } = require('../src/middleware/authJwt');
  const { authorizeRequest } = require('../src/middleware/authorize');
  const { errorHandler, notFoundHandler } = require('../src/middleware/errorHandler');
  const app = express();
  app.use(express.json());
  app.use(authOptional);
  app.use(authRequired);
  app.use(authorizeRequest);
  app.use('/satin-alma-teklif-istekleri', require('../routes/rfqs'));
  app.use('/satin-alma-teklifleri', require('../routes/purchase_quotations'));
  app.use('/satin-alma-anlasmalari', require('../routes/purchase_agreements'));
  app.use('/uretim-planlari', require('../routes/production_plans'));
  app.use('/gl-butceler', require('../routes/gl_budgets'));
  app.use('/hr-ise-alim', require('../routes/hr_recruitment'));
  app.use(notFoundHandler);
  app.use(errorHandler);
  return { app, pool };
}

describe('belge akışı onay ve iptal', () => {
  let app;
  let pool;
  let partnerId;
  let itemId;
  let companyId;

  before(async () => {
    ({ app, pool } = buildApp());
    const c = await pool.query(`SELECT id FROM companies ORDER BY id LIMIT 1`);
    companyId = c.rows[0].id;
    const p = await pool.query(
      `INSERT INTO partners (partner_code, partner_name, partner_type, company_id) VALUES ($1,$2,'Tedarikci',$3) RETURNING id`,
      [`${TAG}-C`, `${TAG} Cari`, companyId],
    );
    partnerId = p.rows[0].id;
    const i = await pool.query(
      `INSERT INTO items (item_code, item_name, uom_code, company_id) VALUES ($1,$2,'ADET',$3) RETURNING id`,
      [`${TAG}-S`, `${TAG} Stok`, companyId],
    );
    itemId = i.rows[0].id;
  });

  it('teklif isteği onaylanır, iptal edilir, ikinci iptal 409 döner', async () => {
    const created = await request(app, 'POST', '/satin-alma-teklif-istekleri', {
      body: { company_id: companyId, description: `${TAG} rfq`, satirlar: [{ item_id: itemId, quantity: 2 }] },
    });
    assert.equal(created.status, 201, created.text);
    const onay = await request(app, 'POST', `/satin-alma-teklif-istekleri/${created.json.id}/onayla`);
    assert.equal(onay.status, 200, onay.text);
    assert.equal(onay.json.status, 'Onayli');
    const iptal = await request(app, 'POST', `/satin-alma-teklif-istekleri/${created.json.id}/iptal`);
    assert.equal(iptal.status, 200, iptal.text);
    assert.equal(iptal.json.status, 'Iptal');
    const tekrar = await request(app, 'POST', `/satin-alma-teklif-istekleri/${created.json.id}/iptal`);
    assert.equal(tekrar.status, 409, tekrar.text);
  });

  it('satınalma teklifi iptal ucu durumu kilitler', async () => {
    const created = await request(app, 'POST', '/satin-alma-teklifleri', {
      body: {
        partner_id: partnerId,
        company_id: companyId,
        satirlar: [{ item_id: itemId, quantity: 1, unit_price: 10 }],
      },
    });
    assert.equal(created.status, 201, created.text);
    const iptal = await request(app, 'POST', `/satin-alma-teklifleri/${created.json.id}/iptal`);
    assert.equal(iptal.status, 200, iptal.text);
    assert.equal(iptal.json.status, 'Iptal');
  });

  it('satınalma anlaşması onay ve iptal uçlarıyla yürür', async () => {
    const created = await request(app, 'POST', '/satin-alma-anlasmalari', {
      body: {
        partner_id: partnerId,
        company_id: companyId,
        satirlar: [{ item_id: itemId, quantity: 4, unit_price: 7 }],
      },
    });
    assert.equal(created.status, 201, created.text);
    const onay = await request(app, 'POST', `/satin-alma-anlasmalari/${created.json.id}/onayla`);
    assert.equal(onay.status, 200, onay.text);
    assert.equal(onay.json.status, 'Onayli');
    const iptal = await request(app, 'POST', `/satin-alma-anlasmalari/${created.json.id}/iptal`);
    assert.equal(iptal.status, 200, iptal.text);
    assert.equal(iptal.json.status, 'Iptal');
  });

  it('üretim planı iş emrine çevrilmeden iptal edilir', async () => {
    const created = await request(app, 'POST', '/uretim-planlari', {
      body: { company_id: companyId, item_id: itemId, quantity: 3, description: `${TAG} plan` },
    });
    assert.equal(created.status, 201, created.text);
    const iptal = await request(app, 'POST', `/uretim-planlari/${created.json.id}/iptal`);
    assert.equal(iptal.status, 200, iptal.text);
    assert.equal(iptal.json.status, 'Iptal');
    const tekrar = await request(app, 'POST', `/uretim-planlari/${created.json.id}/iptal`);
    assert.equal(tekrar.status, 409, tekrar.text);
  });

  it('GL bütçe onaylanır ve kapatılır; onaylı bütçe PUT ile değişmez', async () => {
    const created = await request(app, 'POST', '/gl-butceler', {
      body: {
        company_id: companyId,
        budget_code: `${TAG}-B`,
        budget_name: `${TAG} bütçe`,
        fiscal_year: 2026,
        satirlar: [{ account_code: '100', period_no: 1, budget_amount: 1000 }],
      },
    });
    assert.equal(created.status, 201, created.text);
    const onay = await request(app, 'POST', `/gl-butceler/${created.json.id}/onayla`);
    assert.equal(onay.status, 200, onay.text);
    assert.equal(onay.json.status, 'Onayli');
    const put = await request(app, 'PUT', `/gl-butceler/${created.json.id}`, {
      body: { budget_name: 'değişmesin' },
    });
    assert.equal(put.status, 409, put.text);
    const kapat = await request(app, 'POST', `/gl-butceler/${created.json.id}/kapat`);
    assert.equal(kapat.status, 200, kapat.text);
    assert.equal(kapat.json.status, 'Kapali');
  });

  it('iş ilanı kapatılır; durum alanı PUT ile yazılmaz', async () => {
    const created = await request(app, 'POST', '/hr-ise-alim/ilanlar', {
      body: { company_id: companyId, title: `${TAG} ilan` },
    });
    assert.equal(created.status, 201, created.text);
    const put = await request(app, 'PUT', `/hr-ise-alim/ilanlar/${created.json.id}`, {
      body: { status: 'Kapali', title: `${TAG} ilan` },
    });
    assert.equal(put.status, 200, put.text);
    assert.equal(put.json.status, 'Acik');
    const kapat = await request(app, 'POST', `/hr-ise-alim/ilanlar/${created.json.id}/kapat`);
    assert.equal(kapat.status, 200, kapat.text);
    assert.equal(kapat.json.status, 'Kapali');
  });
});
