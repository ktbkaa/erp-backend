const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { listeSuz } = require('../src/middleware/listeSuzgec');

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
});
