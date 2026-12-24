require('dotenv').config();
if (process.env.ERP_AUTH_SOFT == null) process.env.ERP_AUTH_SOFT = '1';

const { describe, it, before } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { request } = require('./helpers/app');
require('./helpers/testVeriTemizligi').kur();

describe('Kalite kapanış akışı', () => {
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
    app.use('/kk-uygunsuzluklar', require('../routes/qc_nonconformances'));
    app.use('/kk-capa', require('../routes/qc_capa'));
    app.use('/kk-kalite', require('../routes/qc_calibration'));
    app.use(errorHandler);
  });

  it('uygunsuzluk PUT durumu yazmaz; kapat POST ile olur', async (t) => {
    const emir = await pool.query(`SELECT id FROM qc_orders ORDER BY id DESC LIMIT 1`);
    if (!emir.rows[0]) return t.skip('kalite emri yok');
    const created = await request(app, 'POST', '/kk-uygunsuzluklar', {
      body: { order_id: emir.rows[0].id, quantity: 1, description: 'akis ncr' },
    });
    assert.equal(created.status, 201, created.text);
    const put = await request(app, 'PUT', `/kk-uygunsuzluklar/${created.json.id}`, { body: { status: 'Kapali' } });
    assert.equal(put.status, 409, put.text);
    const kapat = await request(app, 'POST', `/kk-uygunsuzluklar/${created.json.id}/kapat`);
    assert.equal(kapat.status, 200, kapat.text);
    assert.equal(kapat.json.status, 'Kapali');
  });

  it('CAPA devam ve kapat POST ile yürür', async () => {
    const created = await request(app, 'POST', '/kk-capa', {
      body: { title: 'akis capa', source_type: 'IcDenetim', source_ref: 'AKIS-1' },
    });
    assert.equal(created.status, 201, created.text);
    const put = await request(app, 'PUT', `/kk-capa/${created.json.id}`, { body: { status: 'Kapali', title: 'akis capa' } });
    assert.equal(put.status, 409, put.text);
    const devam = await request(app, 'POST', `/kk-capa/${created.json.id}/devam`);
    assert.equal(devam.status, 200, devam.text);
    assert.equal(devam.json.status, 'Devam');
    const kapat = await request(app, 'POST', `/kk-capa/${created.json.id}/kapat`);
    assert.equal(kapat.status, 200, kapat.text);
    assert.equal(kapat.json.status, 'Kapali');
  });

  it('kalibrasyon PUT durumu yazmaz; tamamla POST ile olur', async (t) => {
    const firma = await pool.query(`SELECT id FROM companies ORDER BY id LIMIT 1`);
    if (!firma.rows[0]) return t.skip('firma yok');
    const cihaz = await request(app, 'POST', '/kk-kalite/cihazlar', {
      body: { company_id: firma.rows[0].id, instrument_name: 'akis cihaz', instrument_code: `CZ${Date.now().toString(36).slice(-5)}` },
    });
    assert.equal(cihaz.status, 201, cihaz.text);
    const created = await request(app, 'POST', '/kk-kalite/kalibrasyonlar', {
      body: {
        company_id: firma.rows[0].id,
        instrument_id: cihaz.json.id,
        status: 'Planlandi',
        calibration_date: '2026-12-24',
      },
    });
    assert.equal(created.status, 201, created.text);
    const put = await request(app, 'PUT', `/kk-kalite/kalibrasyonlar/${created.json.id}`, {
      body: { status: 'Tamamlandi' },
    });
    assert.equal(put.status, 409, put.text);
    const tamam = await request(app, 'POST', `/kk-kalite/kalibrasyonlar/${created.json.id}/tamamla`);
    assert.equal(tamam.status, 200, tamam.text);
    assert.equal(tamam.json.status, 'Tamamlandi');
  });
});
