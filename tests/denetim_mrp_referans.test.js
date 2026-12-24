/**
 * Denetim: MRP net ihtiyaç hesabı elle hesaplanmış referans senaryoyla karşılaştırılır.
 *
 * Formül (elle): net = max(0, brüt + emniyet − eldeki − açık sipariş − planlı üretim)
 *   Mamul F : bağımsız talep 100, eldeki 30            → net 70
 *   Hammadde R: F'nin 1 adedi için 2 R → brüt 140, eldeki 50 → net 90 (emniyet 0)
 *   Emniyet stoku 10 verilince R net 100.
 */
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('./helpers/app');
const { kurFiksturu, temizle } = require('./helpers/denetimFixture');
require('./helpers/testVeriTemizligi').kur();
const { withTransaction } = require('../src/utils/withTransaction');
const { createStockMovement } = require('../src/services/stokHareketService');
const { mrpHesaplaDetay: calculateMrp } = require('../src/services/mrpService');

function gunEkle(n) {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

describe('Denetim: MRP referans senaryosu', () => {
  let pool;
  let fx;
  let F;
  let R;
  const parametre = () => ({ start_date: gunEkle(0), end_date: gunEkle(60) });

  async function hesapla() {
    const { results } = await calculateMrp(pool, { firmaId: fx.firmaId, parametre: parametre() });
    return Object.fromEntries(results
      .filter((r) => [F, R].includes(Number(r.item_id)))
      .map((r) => [Number(r.item_id), r]));
  }

  async function girisYap(itemId, adet) {
    await withTransaction(pool, (c) => createStockMovement(c, {
      hareketTipi: 'STOK_GIRIS', isYeriId: fx.plant.id, depoId: fx.depo.id, belgeTipi: 'STOK_GIRIS',
      description: 'denetim mrp açılış', firmaId: fx.firmaId,
      satirlar: [{ item_id: itemId, quantity: adet, direction: 1, otomatik_parti: false, stock_status: 'Kullanilabilir' }],
    }));
  }

  before(async () => {
    ({ pool } = createApp());
    fx = await kurFiksturu(pool, { stokSayisi: 2 });
    [F, R] = fx.stoklar.map((s) => s.id);
    await pool.query(`UPDATE items SET item_type='Mamul', procurement_type='Uretim' WHERE id=$1`, [F]);
    await pool.query(`UPDATE items SET item_type='Hammadde', procurement_type='Satinalma', safety_stock=0 WHERE id=$1`, [R]);
    const bom = (await pool.query(
      `INSERT INTO boms (finished_good_item_id, bom_code, bom_name, company_id, quantity, is_active)
       VALUES ($1,$2,'Denetim BOM',$3,1,TRUE) RETURNING id`,
      [F, `ZZBOM-${fx.sfx}`, fx.firmaId],
    )).rows[0];
    await pool.query(
      `INSERT INTO bom_lines (product_bom_id, component_item_id, quantity, company_id, line_no, uom_code)
       VALUES ($1,$2,2,$3,10,'AD')`,
      [bom.id, R, fx.firmaId],
    );
    await pool.query(
      `INSERT INTO mrp_independent_requirements (requirement_no, item_id, quantity, requirement_date, company_id, is_active, source)
       VALUES ($1,$2,100,$3,$4,TRUE,'Manuel')`,
      [`ZZBI-${fx.sfx}`, F, gunEkle(20), fx.firmaId],
    );
    await girisYap(F, 30);
    await girisYap(R, 50);
  });

  after(async () => {
    await temizle(pool, fx);
  });

  it('mamul net ihtiyacı = talep − eldeki (100 − 30 = 70)', async () => {
    const s = await hesapla();
    assert.ok(s[F], 'mamul sonuçta olmalı');
    assert.equal(Number(s[F].gross_requirement), 100);
    assert.equal(Number(s[F].available_stock), 30);
    assert.equal(Number(s[F].net_requirement), 70);
  });

  it('bileşen brüt ihtiyacı ürün ağacından patlatılır (70 × 2 = 140) ve eldeki düşülür (net 90)', async () => {
    const s = await hesapla();
    assert.ok(s[R], 'bileşen sonuçta olmalı');
    assert.equal(Number(s[R].dependent_demand), 140);
    assert.equal(Number(s[R].available_stock), 50);
    assert.equal(Number(s[R].net_requirement), 90);
    assert.equal(s[R].suggestion, 'Satınalma');
  });

  it('emniyet stoku net ihtiyaca eklenir (90 + 10 = 100)', async () => {
    await pool.query(`UPDATE items SET safety_stock=10 WHERE id=$1`, [R]);
    const s = await hesapla();
    assert.equal(Number(s[R].safety_stock), 10);
    assert.equal(Number(s[R].net_requirement), 100);
  });

  it('eldeki stok talebi karşılıyorsa öneri "Yeterli" olur', async () => {
    await girisYap(F, 200);
    const s = await hesapla();
    assert.equal(Number(s[F].net_requirement), 0);
    assert.equal(s[F].suggestion, 'Yeterli');
  });
});
