require('dotenv').config();
if (process.env.ERP_AUTH_SOFT == null) process.env.ERP_AUTH_SOFT = '1';

const { describe, it, before } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { request } = require('./helpers/app');
require('./helpers/testVeriTemizligi').kur();

describe('Tanım kodu sabit', () => {
  let app;

  before(() => {
    const { authOptional, authRequired } = require('../src/middleware/authJwt');
    const { errorHandler } = require('../src/middleware/errorHandler');
    app = express();
    app.use(express.json());
    app.use(authOptional);
    app.use(authRequired);
    app.use('/countries', require('../routes/countries'));
    app.use('/crm-faaliyet-tipleri', require('../routes/crm_activity_types'));
    app.use('/kategoriler', require('../routes/kategoriler'));
    app.use(errorHandler);
  });

  it('ülke kodu PUT ile değişmez', async () => {
    const kod = `Z${Date.now().toString(36).slice(-4).toUpperCase()}`;
    const created = await request(app, 'POST', '/countries', {
      body: { country_code: kod, country_name: `Test ${kod}` },
    });
    assert.equal(created.status, 201, created.text);
    const put = await request(app, 'PUT', `/countries/${created.json.id}`, {
      body: { country_code: `${kod}X`, country_name: `Test ${kod}` },
    });
    assert.equal(put.status, 409, put.text);
    const ayni = await request(app, 'PUT', `/countries/${created.json.id}`, {
      body: { country_code: kod, country_name: `Test ${kod} ad` },
    });
    assert.equal(ayni.status, 200, ayni.text);
    assert.equal(ayni.json.country_code, kod);
  });

  it('faaliyet tipi kodu PUT ile değişmez', async () => {
    const kod = `FT${Date.now().toString(36).slice(-5).toUpperCase()}`;
    const created = await request(app, 'POST', '/crm-faaliyet-tipleri', {
      body: { type_code: kod, type_name: `Tip ${kod}` },
    });
    assert.equal(created.status, 201, created.text);
    const put = await request(app, 'PUT', `/crm-faaliyet-tipleri/${created.json.id}`, {
      body: { type_code: `${kod}X`, type_name: `Tip ${kod}` },
    });
    assert.equal(put.status, 409, put.text);
  });

  it('kategori kodu PUT ile değişmez', async () => {
    const kod = `KT${Date.now().toString(36).slice(-5).toUpperCase()}`;
    const created = await request(app, 'POST', '/kategoriler', {
      body: { category_code: kod, category_name: `Kat ${kod}`, category_type: 'Marka' },
    });
    assert.equal(created.status, 201, created.text);
    const put = await request(app, 'PUT', `/kategoriler/${created.json.id}`, {
      body: { category_code: `${kod}X`, category_name: `Kat ${kod}` },
    });
    assert.equal(put.status, 409, put.text);
  });
});
