/**
 * MARVEL palet çözme için asgari yerel demo veri.
 * item_warehouses satırı oluşturmaz; mevcut stok-depo bağı yoksa durur.
 *
 *   node scripts/demo-marvel-palet.js
 */
require('dotenv').config();
const pool = require('../db');
const { withTransaction } = require('../src/utils/withTransaction');
const ambalaj = require('../src/services/ambalajService');

const TYPE_PALLET = 'MM-PALET';
const TYPE_BOX = 'MM-KOLI';
const DEMO_DESC = 'MARVEL-PALET-DEMO';

async function marvel() {
  const c = await pool.query(`SELECT id FROM companies WHERE company_code='MARVEL'`);
  if (!c.rows[0]) throw new Error('MARVEL firması yok.');
  return c.rows[0].id;
}

async function ensureType(companyId, code, name, category) {
  const ex = await pool.query(
    `SELECT * FROM container_types WHERE company_id=$1 AND type_code=$2`,
    [companyId, code],
  );
  if (ex.rows[0]) {
    if (ex.rows[0].is_active === false) {
      await pool.query(`UPDATE container_types SET is_active=TRUE WHERE id=$1`, [ex.rows[0].id]);
    }
    return ex.rows[0];
  }
  const ins = await pool.query(
    `INSERT INTO container_types
      (company_id, type_code, type_name, category, tare_weight, max_weight, barcode_prefix, is_active)
     VALUES ($1,$2,$3,$4,20,1000,'00',TRUE) RETURNING *`,
    [companyId, code, name, category],
  );
  return ins.rows[0];
}

async function bagliStok(companyId) {
  const r = await pool.query(
    `SELECT i.id AS item_id, i.item_code, i.item_name, i.uom_code,
            w.id AS warehouse_id, w.warehouse_code, w.warehouse_name
     FROM items i
     JOIN item_warehouses iw ON iw.item_id=i.id AND iw.is_active IS DISTINCT FROM FALSE
     JOIN warehouses w ON w.id=iw.warehouse_id
     JOIN plants p ON p.id=w.plant_id
     WHERE i.company_id=$1 AND p.company_id=$1
     ORDER BY CASE WHEN w.warehouse_code='MARVEL-MAM' THEN 0 ELSE 1 END,
              CASE WHEN i.item_code LIKE 'MM-MAM%' THEN 0 ELSE 1 END,
              i.item_code
     LIMIT 1`,
    [companyId],
  );
  if (!r.rows[0]) {
    throw new Error('MARVEL stok-depo bağı yok. Palet demo item_warehouses oluşturmaz.');
  }
  return r.rows[0];
}

async function main() {
  const companyId = await marvel();
  const palletType = await ensureType(companyId, TYPE_PALLET, 'MARVEL Palet', 'PALLET');
  await ensureType(companyId, TYPE_BOX, 'MARVEL Koli', 'BOX');
  const bag = await bagliStok(companyId);

  const mevcut = await pool.query(
    `SELECT id, container_code, status FROM containers
     WHERE company_id=$1 AND description=$2
     ORDER BY id DESC LIMIT 1`,
    [companyId, DEMO_DESC],
  );
  if (mevcut.rows[0] && mevcut.rows[0].status === 'OPEN') {
    console.log(JSON.stringify({
      ok: true, reused: true, container: mevcut.rows[0], bag,
      pallet_type: palletType.type_code,
    }));
    return;
  }

  const created = await withTransaction(pool, async (client) => {
    const row = await ambalaj.createContainer(client, {
      companyId,
      containerTypeId: palletType.id,
      warehouseId: bag.warehouse_id,
      description: DEMO_DESC,
    });
    await ambalaj.addItem(client, {
      companyId,
      containerId: row.id,
      itemId: bag.item_id,
      quantity: 4,
      uomCode: bag.uom_code,
    });
    return row;
  });
  console.log(JSON.stringify({
    ok: true, reused: false, container: created, bag, pallet_type: palletType.type_code,
  }));
}

main()
  .catch((err) => {
    console.error(err.message || err);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
