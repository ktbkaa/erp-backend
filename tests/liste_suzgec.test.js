const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { listeSuz, listeSuzgec } = require('../src/middleware/listeSuzgec');
const { sinir } = require('../src/utils/listeSiniri');
const express = require('express');
const { request } = require('./helpers/app');

describe('liste süzgeci', () => {
  const rows = [
    { id: 1, status: 'Acik', item_code: 'HM-1', quantity: 2 },
    { id: 2, status: 'Iptal', item_code: 'MM-9', quantity: 8 },
    { id: 3, status: 'Acik', item_code: 'HM-2', quantity: 4 },
  ];

  it('eşit durum süzgeci yalnız eşleşen satırı bırakır', () => {
    const out = listeSuz(rows, { status: 'Iptal', status_op: 'esit' });
    assert.deepEqual(out.map((r) => r.id), [2]);
  });

  it('içerir süzgeci kod parçasını bulur', () => {
    const out = listeSuz(rows, { item_code: 'hm', item_op: 'icerir' });
    assert.equal(out.length, 2);
  });

  it('satırda olmayan sorgu alanını yok sayar', () => {
    const out = listeSuz(rows, { invoice_type: 'Satis', page_size: '10' });
    assert.equal(out.length, 3);
  });

  it('company_id süzgecini satır üzerinde uygular', () => {
    const firmali = [
      { id: 1, company_id: 7, item_code: 'A' },
      { id: 2, company_id: 8, item_code: 'B' },
    ];
    const out = listeSuz(firmali, { company_id: '7', company_id_op: 'esit' });
    assert.deepEqual(out.map((r) => r.id), [1]);
  });

  it('iş yeri boş satırı varsayılan plant_id süzgecinde gizlemez', () => {
    const satirlar = [
      { id: 1, plant_id: null, order_no: 'FSO1' },
      { id: 2, plant_id: 3, order_no: 'FSO2' },
      { id: 3, plant_id: 9, order_no: 'FSO3' },
    ];
    const out = listeSuz(satirlar, { plant_id: '3', plant_id_op: 'esit' });
    assert.deepEqual(out.map((r) => r.id), [1, 2]);
  });

  it('süzgeç varken SQL kuyruğu boş kalır', () => {
    const kapali = sinir({ query: {} });
    assert.match(kapali.tail, /LIMIT/);
    const acik = sinir({ query: { status: 'Iptal', status_op: 'esit' } });
    assert.equal(acik.tail, '');
  });

  it('süzgeç LIMIT öncesi tüm satırlara uygulanır', async () => {
    const app = express();
    app.use(listeSuzgec);
    app.get('/liste', (req, res) => {
      const hepsi = [
        { id: 1, status: 'Acik' },
        { id: 2, status: 'Iptal' },
        { id: 3, status: 'Iptal' },
      ];
      const { tail } = sinir(req, 1);
      res.json(tail ? hepsi.slice(0, 1) : hepsi);
    });
    const kesik = await request(app, 'GET', '/liste');
    assert.equal(kesik.json.length, 1);
    const suzulmus = await request(app, 'GET', '/liste?status=Iptal&status_op=esit');
    assert.deepEqual(suzulmus.json.map((r) => r.id), [2, 3]);
  });
});
