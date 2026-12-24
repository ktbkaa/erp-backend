/**
 * Denetim: kayıt-detay uçları ve firma kapsamı.
 *  - Fason operasyon / fiyat ekranlarının tek kayıt uçları vardır (ekran "İncele" 404 vermez).
 *  - Uygunsuzluk (kk-uygunsuzluklar) kayıtları firmaya damgalıdır ve listede firmalar karışmaz.
 *  - CAPA, uygunsuzluk veya tanımlı kaynak olmadan açılamaz.
 */
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { request } = require('./helpers/app');
require('./helpers/testVeriTemizligi').kur();

describe('Denetim: detay uçları ve firma kapsamı', () => {
  let app;
  let pool;
  let firmaA;
  let firmaB;
  const olusturulan = { nc: [], capa: [], emir: [] };

  before(async () => {
    pool = require('../db');
    const { authOptional, authRequired } = require('../src/middleware/authJwt');
    const { authorizeRequest } = require('../src/middleware/authorize');
    app = express();
    app.use(express.json());
    app.use(authOptional);
    app.use(authRequired);
    app.use(authorizeRequest);
    app.use('/fason', require('../routes/fason'));
    app.use('/kk-uygunsuzluklar', require('../routes/qc_nonconformances'));
    app.use('/kk-capa', require('../routes/qc_capa'));
    app.use(require('../src/middleware/errorHandler').errorHandler);
    const f = await pool.query(`SELECT id FROM companies WHERE COALESCE(is_profile, TRUE) ORDER BY id LIMIT 2`);
    [firmaA, firmaB] = f.rows.map((r) => r.id);
  });

  after(async () => {
    if (olusturulan.capa.length) await pool.query(`DELETE FROM qc_capa WHERE id = ANY($1::int[])`, [olusturulan.capa]);
    if (olusturulan.nc.length) await pool.query(`DELETE FROM qc_nonconformances WHERE id = ANY($1::int[])`, [olusturulan.nc]);
    if (olusturulan.emir.length) await pool.query(`DELETE FROM qc_orders WHERE id = ANY($1::int[])`, [olusturulan.emir]);
  });

  const H = (firma) => ({ 'X-Kullanici-Kodu': 'owner', 'X-Firma-Id': String(firma) });

  it('fason operasyon ve fiyat tek kayıt uçları: var olan 200, olmayan 404', async (t) => {
    const op = await pool.query(`SELECT id, company_id FROM subcontract_operation_defs WHERE company_id IS NOT NULL ORDER BY id LIMIT 1`);
    const fy = await pool.query(`SELECT id, company_id FROM subcontract_prices WHERE company_id IS NOT NULL ORDER BY id LIMIT 1`);
    if (!op.rows[0] && !fy.rows[0]) return t.skip('fason verisi yok');
    if (op.rows[0]) {
      const r = await request(app, 'GET', `/fason/operasyonlar/${op.rows[0].id}`, { headers: H(op.rows[0].company_id) });
      assert.equal(r.status, 200, r.text);
      assert.equal(r.json.id, op.rows[0].id);
      assert.equal((await request(app, 'GET', '/fason/operasyonlar/999999999', { headers: H(op.rows[0].company_id) })).status, 404);
    }
    if (fy.rows[0]) {
      const r = await request(app, 'GET', `/fason/fiyatlar/${fy.rows[0].id}`, { headers: H(fy.rows[0].company_id) });
      assert.equal(r.status, 200, r.text);
      assert.equal(r.json.id, fy.rows[0].id);
    }
  });

  it('uygunsuzluk kaydı kalite emrinin firmasıyla damgalanır ve başka firmanın listesinde görünmez', async (t) => {
    if (!firmaA || !firmaB) return t.skip('en az iki firma gerekli');
    const refs = await pool.query(
      `SELECT i.id AS item_id, w.id AS warehouse_id FROM items i JOIN warehouses w ON w.company_id = i.company_id
        WHERE i.company_id = $1 ORDER BY i.id, w.id LIMIT 1`, [firmaA]);
    if (!refs.rows[0]) return t.skip('firmada stok ve depo yok');
    const q = await pool.query(
      `INSERT INTO qc_orders (order_no, direction, status, company_id, item_id, warehouse_id, quantity)
       VALUES ($1, 'GKK', 'Acik', $2, $3, $4, 1) RETURNING id`,
      [`ZZQC-${Date.now()}`, firmaA, refs.rows[0].item_id, refs.rows[0].warehouse_id],
    ).catch(() => ({ rows: [] }));
    if (!q.rows[0]) return t.skip('qc_orders fikstürü oluşturulamadı');
    olusturulan.emir.push(q.rows[0].id);
    const nc = await request(app, 'POST', '/kk-uygunsuzluklar', {
      headers: H(firmaA), body: { order_id: q.rows[0].id, quantity: 1, description: 'denetim uygunsuzluk' },
    });
    assert.equal(nc.status, 201, nc.text);
    olusturulan.nc.push(nc.json.id);
    assert.equal(Number(nc.json.company_id), Number(firmaA));

    const aListe = await request(app, 'GET', '/kk-uygunsuzluklar', { headers: H(firmaA) });
    assert.ok(aListe.json.some((x) => x.id === nc.json.id), 'kendi firmasında görünmeli');
    const bListe = await request(app, 'GET', '/kk-uygunsuzluklar', { headers: H(firmaB) });
    assert.ok(!bListe.json.some((x) => x.id === nc.json.id), 'başka firmada görünmemeli');
  });

  it('CAPA kaynaksız açılamaz; uygunsuzluk veya kaynak türü ile açılır', async (t) => {
    if (!firmaA) return t.skip('firma yok');
    const kaynaksiz = await request(app, 'POST', '/kk-capa', { headers: H(firmaA), body: { title: 'denetim capa' } });
    assert.equal(kaynaksiz.status, 400);
    assert.equal(kaynaksiz.json.kod, 'CAPA_KAYNAK_ZORUNLU');
    const kaynakli = await request(app, 'POST', '/kk-capa', {
      headers: H(firmaA), body: { title: 'denetim capa', source_type: 'MusteriSikayeti', source_ref: 'SK-2026-001' },
    });
    assert.equal(kaynakli.status, 201, kaynakli.text);
    olusturulan.capa.push(kaynakli.json.id);
    assert.equal(kaynakli.json.source_type, 'MusteriSikayeti');
  });
});
