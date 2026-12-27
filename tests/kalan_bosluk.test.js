/**
 * Kalan boşluklar: palet satır/çözme, tanım JSON tarama, firma süzgeci, puantaj düzeltme.
 */
require('./helpers/testVeriTemizligi').kur();

const { describe, it, before } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { request } = require('./helpers/app');
const { kayitFirmaEslesir } = require('../src/utils/firmaScope');
const { recordInScope } = require('../src/middleware/firmaKayitKapsami');

describe('kalan boşluk kapanışı', () => {
  let app;
  let pool;
  const sfx = String(Date.now()).slice(-7);
  let companyId;
  let otherCompanyId;
  let plantId;
  let wh;
  let itemId;
  let typeId;

  const hdr = (firma = companyId) => ({
    'X-Kullanici-Kodu': 'owner',
    'X-Firma-Id': String(firma),
  });

  before(async () => {
    pool = require('../db');
    const { authOptional, authRequired } = require('../src/middleware/authJwt');
    const { authorizeRequest } = require('../src/middleware/authorize');
    const { companyContext } = require('../src/middleware/firmaContext');
    const { firmaKayitKapsami } = require('../src/middleware/firmaKayitKapsami');
    app = express();
    app.use(express.json());
    app.use(authOptional);
    app.use(authRequired);
    app.use(companyContext);
    app.use(firmaKayitKapsami());
    app.use(authorizeRequest);
    app.use('/ambalaj', require('../routes/ambalaj'));
    app.use('/kategoriler', require('../routes/kategoriler'));
    app.use('/hr-puantaj', require('../routes/hr_attendance'));
    app.use('/stok-partileri', require('../routes/item_lots'));
    app.use(require('../src/middleware/errorHandler').errorHandler);

    companyId = (await pool.query(
      `INSERT INTO companies (company_code, company_name) VALUES ($1,$2) RETURNING id`,
      [`TSTKB${sfx}`, `Kalan ${sfx}`],
    )).rows[0].id;
    otherCompanyId = (await pool.query(
      `INSERT INTO companies (company_code, company_name) VALUES ($1,$2) RETURNING id`,
      [`TSTKO${sfx}`, `Kalan diger ${sfx}`],
    )).rows[0].id;
    plantId = (await pool.query(
      `INSERT INTO plants (company_id, plant_code, plant_name) VALUES ($1,$2,'Kalan plant') RETURNING id`,
      [companyId, `KBP-${sfx}`],
    )).rows[0].id;
    wh = (await pool.query(
      `INSERT INTO warehouses (plant_id, warehouse_code, warehouse_name, company_id)
       VALUES ($1,$2,'Kalan depo',$3) RETURNING id`,
      [plantId, `KBW-${sfx}`, companyId],
    )).rows[0].id;
    itemId = (await pool.query(
      `INSERT INTO items (item_code, item_name, item_type, uom_code, is_active, company_id)
       VALUES ($1,'Kalan stok','Mamul','AD',TRUE,$2) RETURNING id`,
      [`KBI-${sfx}`, companyId],
    )).rows[0].id;
    await pool.query(
      `INSERT INTO item_warehouses (item_id, warehouse_id, plant_id, is_active) VALUES ($1,$2,$3,TRUE)`,
      [itemId, wh, plantId],
    );
    typeId = (await request(app, 'POST', '/ambalaj/tipler', {
      headers: hdr(),
      body: { type_code: `KP-${sfx}`, type_name: 'Test palet', category: 'PALLET', max_weight: 500 },
    })).json.id;
  });

  it('kayitFirmaEslesir: firma yoksa satır süzgeci atlanmaz', () => {
    assert.equal(kayitFirmaEslesir(8, null), false);
    assert.equal(kayitFirmaEslesir(8, 8), true);
    assert.equal(kayitFirmaEslesir(8, 9), false);
    assert.equal(kayitFirmaEslesir(null, null), true);
  });

  it('palet kayıtta satır yazar, kapatır, çözer; kod kayıtta üretilir', async () => {
    const created = await request(app, 'POST', '/ambalaj/konteynerler', {
      headers: hdr(),
      body: {
        container_type_id: typeId,
        warehouse_id: wh,
        items: [{ item_id: itemId, quantity: 3 }],
      },
    });
    assert.equal(created.status, 201, created.text);
    assert.ok(created.json.container_code);
    assert.equal(created.json.items.length, 1);
    assert.equal(Number(created.json.items[0].quantity), 3);

    const listed = await request(app, 'GET', '/ambalaj/konteynerler', { headers: hdr() });
    assert.equal(listed.status, 200, listed.text);
    const hit = listed.json.find((r) => Number(r.id) === Number(created.json.id));
    assert.ok(hit);
    assert.equal(hit.warehouse_code, `KBW-${sfx}`);
    assert.ok(hit.warehouse_name);
    assert.ok(hit.type_name);

    const sealed = await request(app, 'POST', `/ambalaj/konteynerler/${created.json.id}/kapat`, {
      headers: hdr(), body: {},
    });
    assert.equal(sealed.status, 200, sealed.text);
    assert.equal(sealed.json.status, 'SEALED');

    const unpacked = await request(app, 'POST', `/ambalaj/konteynerler/${created.json.id}/coz`, {
      headers: hdr(), body: {},
    });
    assert.equal(unpacked.status, 200, unpacked.text);
    assert.equal(unpacked.json.status, 'UNPACKED');
  });

  it('ambalaj tipi kodu değişmez; GET /tipler/:id çalışır', async () => {
    const one = await request(app, 'GET', `/ambalaj/tipler/${typeId}`, { headers: hdr() });
    assert.equal(one.status, 200, one.text);
    const put = await request(app, 'PUT', `/ambalaj/tipler/${typeId}`, {
      headers: hdr(),
      body: { type_code: 'BASKA', type_name: 'Test palet' },
    });
    assert.equal(put.status, 409, put.text);
    assert.equal(put.json.kod, 'TANIM_KOD_SABIT');
  });

  it('kategori kodu extra_fields içindeyse silinemez', async (t) => {
    const kod = `JX${sfx}`.slice(0, 12).toUpperCase();
    const created = await request(app, 'POST', '/kategoriler', {
      body: { category_type: 'Cari', category_code: kod, category_name: `Kat ${kod}` },
    });
    assert.equal(created.status, 201, created.text);
    const cari = await pool.query(`SELECT id, extra_fields FROM partners ORDER BY id LIMIT 1`);
    if (!cari.rows[0]) return t.skip('cari yok');
    const onceki = cari.rows[0].extra_fields || {};
    await pool.query(
      `UPDATE partners SET extra_fields = COALESCE(extra_fields, '{}'::jsonb) || $2::jsonb WHERE id=$1`,
      [cari.rows[0].id, JSON.stringify({ ek_alan_01: kod })],
    );
    const del = await request(app, 'DELETE', `/kategoriler/${created.json.id}`);
    assert.equal(del.status, 409, del.text);
    await pool.query(`UPDATE partners SET extra_fields=$2::jsonb WHERE id=$1`, [cari.rows[0].id, JSON.stringify(onceki)]);
    const sil = await request(app, 'DELETE', `/kategoriler/${created.json.id}`);
    assert.equal(sil.status, 200, sil.text);
  });

  it('günlük puantaj düzeltmesi başka firmada 404', async (t) => {
    const emp = await pool.query(
      `INSERT INTO hr_employees (company_id, employee_no, first_name, last_name, hire_date)
       VALUES ($1,$2,'Ay','Test','2020-01-01') RETURNING id`,
      [companyId, `KB${sfx}`],
    ).catch(() => null);
    if (!emp?.rows?.[0]) return t.skip('personel eklenemedi');
    const day = await pool.query(
      `INSERT INTO hr_attendance_days (company_id, employee_id, work_date, planned_minutes, actual_minutes, status)
       VALUES ($1,$2,'2026-12-01',480,480,'Hesaplandi') RETURNING id`,
      [companyId, emp.rows[0].id],
    );
    const denied = await request(app, 'POST', `/hr-puantaj/gunluk/${day.rows[0].id}/duzelt`, {
      headers: hdr(otherCompanyId),
      body: { actual_minutes: 100, correction_reason: 'capraz' },
    });
    assert.equal(denied.status, 404, denied.text);
    const still = await pool.query(`SELECT actual_minutes, status FROM hr_attendance_days WHERE id=$1`, [day.rows[0].id]);
    assert.equal(Number(still.rows[0].actual_minutes), 480);
    const ok = await request(app, 'POST', `/hr-puantaj/gunluk/${day.rows[0].id}/duzelt`, {
      headers: hdr(),
      body: { actual_minutes: 450, correction_reason: 'ayni firma' },
    });
    assert.equal(ok.status, 200, ok.text);
    assert.equal(ok.json.status, 'ManuelDuzeltme');
  });

  it('operasyon kaydında firma kümesi boşsa seçili firmada kapsam dışı', async () => {
    const fakeReq = {
      headers: { 'x-firma-id': String(companyId) },
      user: { user_code: 'owner', role: 'Yonetici' },
    };
    const spec = {
      sql: `SELECT ARRAY[]::int[] AS cids WHERE $1::int IS NOT NULL`,
    };
    const ok = await recordInScope(fakeReq, spec, 1, pool);
    assert.equal(ok, false);
    const shared = await recordInScope(fakeReq, { ...spec, narrow: false }, 1, pool);
    assert.equal(shared, true);
  });
});
