/**
 * Denetim testleri için izole stok/depo/BOM fikstürü. Her çağrı benzersiz kodlu kayıtlar üretir;
 * temizlik yalnızca bu kayıtlara dokunur. Stok-depo bağı (item_warehouses) testte bilinçli kurulur.
 */
const crypto = require('crypto');

async function kurFiksturu(pool, { stokSayisi = 1 } = {}) {
  const plant = (await pool.query(
    `SELECT p.id, p.company_id FROM plants p WHERE p.company_id IS NOT NULL ORDER BY p.id LIMIT 1`,
  )).rows[0];
  if (!plant) throw new Error('Fikstür için firma/iş yeri bulunamadı.');
  const sfx = crypto.randomBytes(4).toString('hex').toUpperCase();
  const depo = (await pool.query(
    `INSERT INTO warehouses (plant_id, warehouse_code, warehouse_name, company_id, warehouse_role, is_active)
     VALUES ($1, $2, $3, $4, 'Normal', TRUE) RETURNING id`,
    [plant.id, `ZZD-${sfx}`, `Denetim test deposu ${sfx}`, plant.company_id],
  )).rows[0];
  const stoklar = [];
  for (let i = 0; i < stokSayisi; i += 1) {
    const it = (await pool.query(
      `INSERT INTO items (item_code, item_name, company_id, uom_code, is_active, item_type, lot_policy)
       VALUES ($1, $2, $3, 'AD', TRUE, 'Hammadde', 'Takipsiz') RETURNING id, item_code`,
      [`ZZS-${sfx}-${i}`, `Denetim test stoğu ${sfx}-${i}`, plant.company_id],
    )).rows[0];
    await pool.query(
      `INSERT INTO item_warehouses (item_id, warehouse_id, plant_id, is_active) VALUES ($1,$2,$3,TRUE)`,
      [it.id, depo.id, plant.id],
    );
    stoklar.push(it);
  }
  return { plant, depo, stoklar, firmaId: plant.company_id, sfx };
}

async function temizle(pool, fx) {
  const ids = fx.stoklar.map((s) => s.id);
  const ek = fx.ekItemIds || [];
  const hepsi = [...ids, ...ek];
  await pool.query(`DELETE FROM mrp_independent_requirements WHERE item_id = ANY($1::int[])`, [hepsi]).catch(() => null);
  await pool.query(`DELETE FROM bom_lines WHERE product_bom_id IN (SELECT id FROM boms WHERE finished_good_item_id = ANY($1::int[]))`, [hepsi]).catch(() => null);
  await pool.query(`DELETE FROM boms WHERE finished_good_item_id = ANY($1::int[])`, [hepsi]).catch(() => null);
  await pool.query(`DELETE FROM stock_balances WHERE item_id = ANY($1::int[])`, [hepsi]).catch(() => null);
  await pool.query(`DELETE FROM stock_movement_lines WHERE item_id = ANY($1::int[])`, [hepsi]).catch(() => null);
  await pool.query(
    `DELETE FROM stock_movements WHERE warehouse_id = $1 AND NOT EXISTS (SELECT 1 FROM stock_movement_lines l WHERE l.movement_id = stock_movements.id)`,
    [fx.depo.id],
  ).catch(() => null);
  await pool.query(`DELETE FROM item_lots WHERE item_id = ANY($1::int[])`, [hepsi]).catch(() => null);
  await pool.query(`DELETE FROM item_warehouses WHERE item_id = ANY($1::int[])`, [hepsi]).catch(() => null);
  await pool.query(`DELETE FROM items WHERE id = ANY($1::int[])`, [hepsi]).catch(() => null);
  await pool.query(`DELETE FROM warehouses WHERE id = $1`, [fx.depo.id]).catch(() => null);
}

module.exports = { kurFiksturu, temizle };
