'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { uretSql } = require('../src/services/bi/sorgu');

describe('BI sorgu üretimi', () => {
  it('boyut + ölçü için parametreli SQL üretir, firma bağlar', () => {
    const plan = uretSql({
      veri_kumesi: 'satis_siparis',
      boyutlar: ['ay'],
      olculer: [{ alan: 'net_tutar', islem: 'sum' }],
      filtreler: [{ alan: 'durum', op: 'eq', deger: 'Onayli' }],
      limit: 10,
    }, { firmaId: 7, maliyetGorebilir: true });
    assert.match(plan.sql, /FROM "bi"\."v_satis_siparis"/);
    assert.match(plan.sql, /"company_id" = \$1/);
    assert.match(plan.sql, /SUM\("net_tutar"\)/);
    assert.equal(plan.params[0], 7);
    assert.ok(plan.params.includes('Onayli'));
    assert.equal(plan.params[plan.params.length - 1], 10);
  });

  it('ham SQL ve geçersiz alanı reddeder', () => {
    assert.throws(
      () => uretSql({ sql: 'SELECT 1', veri_kumesi: 'satis_siparis', boyutlar: ['ay'] }, { firmaId: 1 }),
      (e) => e.kod === 'BI_HAM_SQL',
    );
    assert.throws(
      () => uretSql({
        veri_kumesi: 'satis_siparis',
        boyutlar: ['ay;drop table invoices'],
        olculer: [{ alan: 'net_tutar', islem: 'sum' }],
      }, { firmaId: 1 }),
      (e) => e.kod === 'BI_GECERSIZ_ALAN',
    );
    assert.throws(
      () => uretSql({
        veri_kumesi: 'satis_siparis',
        boyutlar: ['olmayan_alan'],
        olculer: [{ alan: 'net_tutar', islem: 'sum' }],
      }, { firmaId: 1 }),
      (e) => e.kod === 'BI_GECERSIZ_ALAN',
    );
  });

  it('firma yoksa üretmez; maliyet alanı yetkisiz reddedilir', () => {
    assert.throws(
      () => uretSql({ veri_kumesi: 'stok_bakiye', boyutlar: ['depo_adi'], olculer: [{ alan: 'miktar', islem: 'sum' }] }, { firmaId: null }),
      (e) => e.kod === 'FIRMA_SECILMEDI',
    );
    assert.throws(
      () => uretSql({
        veri_kumesi: 'stok_bakiye',
        boyutlar: ['depo_adi'],
        olculer: [{ alan: 'toplam_maliyet', islem: 'sum' }],
      }, { firmaId: 1, maliyetGorebilir: false }),
      (e) => e.kod === 'BI_HASSAS_ALAN',
    );
  });
});
