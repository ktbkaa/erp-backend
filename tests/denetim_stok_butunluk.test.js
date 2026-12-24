/**
 * Denetim: eşzamanlı stok çıkışı ve işlem ortası hata (rollback) bütünlüğü.
 * Bakiye yalnız hareket belgelerinden değişir; paralel çıkışlar negatif bakiyeye düşemez,
 * hatalı satır içeren belge hiçbir iz bırakmaz.
 */
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('./helpers/app');
const { kurFiksturu, temizle } = require('./helpers/denetimFixture');
const { withTransaction } = require('../src/utils/withTransaction');
const { createStockMovement } = require('../src/services/stokHareketService');
require('./helpers/testVeriTemizligi').kur();

describe('Denetim: stok bütünlüğü', () => {
  let pool;
  let fx;

  async function bakiye(itemId) {
    const r = await pool.query(
      `SELECT COALESCE(SUM(quantity), 0)::numeric AS q FROM stock_balances WHERE item_id=$1 AND warehouse_id=$2`,
      [itemId, fx.depo.id],
    );
    return Number(r.rows[0].q);
  }

  async function defterToplami(itemId) {
    const r = await pool.query(
      `SELECT COALESCE(SUM(l.quantity * l.direction), 0)::numeric AS q
         FROM stock_movement_lines l JOIN stock_movements h ON h.id = l.movement_id
        WHERE l.item_id=$1 AND h.warehouse_id=$2`,
      [itemId, fx.depo.id],
    );
    return Number(r.rows[0].q);
  }

  function hareket(client, tip, satirlar, aciklama) {
    return createStockMovement(client, {
      hareketTipi: tip,
      isYeriId: fx.plant.id,
      depoId: fx.depo.id,
      belgeTipi: tip,
      description: aciklama,
      firmaId: fx.firmaId,
      satirlar: satirlar.map((s) => ({ ...s, otomatik_parti: false, stock_status: 'Kullanilabilir' })),
    });
  }

  before(async () => {
    ({ pool } = createApp());
    fx = await kurFiksturu(pool, { stokSayisi: 2 });
    await withTransaction(pool, (c) => hareket(c, 'STOK_GIRIS', [{ item_id: fx.stoklar[0].id, quantity: 10, direction: 1 }], 'denetim açılış'));
  });

  after(async () => {
    await temizle(pool, fx);
  });

  it('paralel çıkışlar bakiyeyi aşamaz: 8 istek × 3 adet, bakiye 10 → en fazla 3 başarılı', async () => {
    const item = fx.stoklar[0].id;
    const sonuc = await Promise.allSettled(
      Array.from({ length: 8 }, (_, i) => withTransaction(pool, (c) => hareket(
        c, 'STOK_CIKIS', [{ item_id: item, quantity: 3, direction: -1 }], `denetim paralel çıkış ${i}`,
      ))),
    );
    const basarili = sonuc.filter((r) => r.status === 'fulfilled').length;
    assert.equal(basarili, 3, `başarılı çıkış sayısı: ${basarili}`);
    const red = sonuc.filter((r) => r.status === 'rejected');
    assert.ok(red.every((r) => /Yetersiz/i.test(r.reason.message)), 'reddedilenler yetersiz stok hatası vermeli');
    assert.equal(await bakiye(item), 1);
    assert.equal(await bakiye(item), await defterToplami(item), 'bakiye hareket defteriyle birebir tutmalı');
  });

  it('negatif bakiye oluşmaz: kalan 1 adetten 2 adet çıkış reddedilir', async () => {
    const item = fx.stoklar[0].id;
    await assert.rejects(
      withTransaction(pool, (c) => hareket(c, 'STOK_CIKIS', [{ item_id: item, quantity: 2, direction: -1 }], 'denetim fazla çıkış')),
      /Yetersiz/i,
    );
    assert.equal(await bakiye(item), 1);
  });

  it('işlem ortası hata: ikinci satır yetersiz stokta ise birinci satır ve başlık geri alınır', async () => {
    const [a, b] = fx.stoklar.map((s) => s.id);
    await withTransaction(pool, (c) => hareket(c, 'STOK_GIRIS', [{ item_id: b, quantity: 5, direction: 1 }], 'denetim b girişi'));
    const oncekiHareket = Number((await pool.query(`SELECT COUNT(*)::int AS n FROM stock_movements WHERE warehouse_id=$1`, [fx.depo.id])).rows[0].n);
    const oncekiA = await bakiye(a);
    const oncekiB = await bakiye(b);
    await assert.rejects(
      withTransaction(pool, (c) => hareket(c, 'STOK_CIKIS', [
        { item_id: b, quantity: 2, direction: -1 },
        { item_id: a, quantity: 99, direction: -1 },
      ], 'denetim yarım kalan çıkış')),
      /Yetersiz/i,
    );
    const sonrakiHareket = Number((await pool.query(`SELECT COUNT(*)::int AS n FROM stock_movements WHERE warehouse_id=$1`, [fx.depo.id])).rows[0].n);
    assert.equal(sonrakiHareket, oncekiHareket, 'hatalı belge başlık bırakmamalı');
    assert.equal(await bakiye(a), oncekiA);
    assert.equal(await bakiye(b), oncekiB, 'başarılı görünen ilk satır da geri alınmalı');
  });

  it('stok-depo bağı olmayan depoda hareket reddedilir (STOK_DEPO_YOK)', async () => {
    const yabanci = (await pool.query(
      `INSERT INTO warehouses (plant_id, warehouse_code, warehouse_name, company_id, warehouse_role, is_active)
       VALUES ($1, $2, 'Bağsız test deposu', $3, 'Normal', TRUE) RETURNING id`,
      [fx.plant.id, `ZZB-${fx.sfx}`, fx.firmaId],
    )).rows[0];
    try {
      await assert.rejects(
        withTransaction(pool, (c) => createStockMovement(c, {
          hareketTipi: 'STOK_GIRIS', isYeriId: fx.plant.id, depoId: yabanci.id, belgeTipi: 'STOK_GIRIS',
          description: 'bağsız depo', firmaId: fx.firmaId,
          satirlar: [{ item_id: fx.stoklar[0].id, quantity: 1, direction: 1, otomatik_parti: false }],
        })),
        (err) => /STOK_DEPO_YOK|tanımlı değil/i.test(`${err.code || ''} ${err.kod || ''} ${err.message}`),
      );
    } finally {
      await pool.query(`DELETE FROM warehouses WHERE id=$1`, [yabanci.id]);
    }
  });
});
