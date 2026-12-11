#!/usr/bin/env node
/**
 * MARVEL demo tutarlılık onarımı.
 * İrsaliye fiyatları, teklif durumları, KK lot eşlemesi, transfer senaryosu ve fason teslim kaydı.
 */
require('dotenv').config();
const pool = require('../db');

async function repair(client) {
  const firma = (await client.query(`SELECT id FROM companies WHERE company_code='MARVEL'`)).rows[0];
  if (!firma) return { skipped: true };
  const companyId = firma.id;

  await client.query(
    `UPDATE delivery_note_lines l
     SET unit_price = COALESCE(sol.unit_price, l.unit_price, 0),
         vat_rate = COALESCE(sol.vat_rate, l.vat_rate),
         discount_rate = COALESCE(sol.discount_rate, l.discount_rate),
         discount_amount = COALESCE(sol.discount_amount, l.discount_amount)
     FROM delivery_notes d, sales_order_lines sol
     WHERE d.id = l.delivery_note_id
       AND sol.id = l.sales_order_line_id
       AND (d.company_id = $1 OR d.delivery_note_no BETWEEN 'IR00002' AND 'IR00013')
       AND COALESCE(l.unit_price, 0) = 0
       AND sol.unit_price IS NOT NULL`,
    [companyId],
  );

  await client.query(
    `UPDATE delivery_note_lines l
     SET unit_price = COALESCE(sol.unit_price, l.unit_price, 0),
         vat_rate = COALESCE(sol.vat_rate, l.vat_rate),
         discount_rate = COALESCE(sol.discount_rate, l.discount_rate)
     FROM delivery_notes d, sales_order_lines sol
     WHERE d.id = l.delivery_note_id
       AND sol.sales_order_id = d.sales_order_id
       AND sol.item_id = l.item_id
       AND (d.company_id = $1 OR d.delivery_note_no BETWEEN 'IR00002' AND 'IR00013')
       AND COALESCE(l.unit_price, 0) = 0`,
    [companyId],
  );

  await client.query(
    `UPDATE delivery_notes d
     SET subtotal = x.tutar,
         grand_total = x.tutar + x.kdv
     FROM (
       SELECT delivery_note_id,
              COALESCE(SUM(quantity * COALESCE(unit_price, 0)), 0) AS tutar,
              COALESCE(SUM(quantity * COALESCE(unit_price, 0) * COALESCE(vat_rate, 0) / 100), 0) AS kdv
       FROM delivery_note_lines
       GROUP BY delivery_note_id
     ) x
     WHERE d.id = x.delivery_note_id
       AND (d.company_id = $1 OR d.delivery_note_no BETWEEN 'IR00002' AND 'IR00013')`,
    [companyId],
  );

  await client.query(
    `UPDATE sales_quotations
     SET status = 'SipariseDonustu'
     WHERE company_id = $1
       AND quotation_no BETWEEN 'ST00009' AND 'ST00013'`,
    [companyId],
  );
  await client.query(
    `UPDATE delivery_notes
     SET e_document_status = 'Gonderildi'
     WHERE delivery_note_no IN ('IR00010', 'IR00012')
       AND (company_id = $1 OR company_id IS NULL)`,
    [companyId],
  );
  await client.query(
    `UPDATE sales_quotations
     SET status = 'SipariseDonustu'
     WHERE company_id = $1
       AND quotation_no BETWEEN 'ST00002' AND 'ST00013'
       AND status = 'Taslak'`,
    [companyId],
  );
  await client.query(
    `UPDATE sales_quotations
     SET status = 'Onayli'
     WHERE company_id = $1
       AND quotation_no BETWEEN 'ST00002' AND 'ST00013'
       AND status = 'Taslak'`,
    [companyId],
  );

  await client.query(
    `UPDATE qc_orders q
     SET lot_id = s.lot_id
     FROM stock_movement_lines s
     WHERE q.lot_id IS NULL
       AND s.movement_id = q.item_movement_id
       AND s.item_id = q.item_id
       AND s.lot_id IS NOT NULL
       AND (q.company_id = $1 OR q.order_no BETWEEN 'QE00001' AND 'QE00065')`,
    [companyId],
  );

  const wh = await client.query(
    `SELECT w.id, w.warehouse_code
     FROM warehouses w
     JOIN plants p ON p.id = w.plant_id
     WHERE p.company_id = $1 AND w.warehouse_code IN ('MARVEL-HMD', 'MARVEL-SVK')`,
    [companyId],
  );
  const hmd = wh.rows.find((r) => r.warehouse_code === 'MARVEL-HMD');
  const svk = wh.rows.find((r) => r.warehouse_code === 'MARVEL-SVK');
  if (hmd && svk) {
    await client.query(
      `UPDATE transfer_orders
       SET source_warehouse_id = $2,
           target_warehouse_id = $3,
           description = COALESCE(description, 'HMD → SVK sevk hazırlık')
       WHERE company_id = $1
         AND status = 'Taslak'
         AND order_no BETWEEN 'TE00001' AND 'TE00013'`,
      [companyId, hmd.id, svk.id],
    );
    const done = await client.query(
      `SELECT id FROM transfer_orders WHERE company_id=$1 AND status='Tamamlandi' LIMIT 1`,
      [companyId],
    );
    if (!done.rows[0]) {
      await client.query(
        `INSERT INTO transfer_orders
           (order_no, company_id, source_warehouse_id, target_warehouse_id, status, description, requisition_date)
         SELECT 'TE-MARVEL-OK', $1, $2, $3, 'Tamamlandi', 'HMD → SVK tamamlanmış sevk hazırlık örneği', CURRENT_DATE
         WHERE NOT EXISTS (SELECT 1 FROM transfer_orders WHERE order_no='TE-MARVEL-OK')`,
        [companyId, hmd.id, svk.id],
      );
    }
  }

  let order = (await client.query(
    `SELECT * FROM subcontract_orders WHERE order_no='FSO00001'`,
  )).rows[0];
  if (!order) {
    const partner = (await client.query(
      `SELECT id FROM partners WHERE company_id=$1 AND COALESCE(is_subcontractor, FALSE) = TRUE ORDER BY id LIMIT 1`,
      [companyId],
    )).rows[0] || (await client.query(
      `SELECT id FROM partners WHERE company_id=$1 ORDER BY id LIMIT 1`,
      [companyId],
    )).rows[0];
    const plant = (await client.query(
      `SELECT id FROM plants WHERE company_id=$1 ORDER BY id LIMIT 1`,
      [companyId],
    )).rows[0];
    if (partner) {
      order = (await client.query(
        `INSERT INTO subcontract_orders (company_id, plant_id, order_no, partner_id, status, description)
         VALUES ($1,$2,'FSO00001',$3,'TeslimAlindi','MARVEL fason döngü örneği')
         RETURNING *`,
        [companyId, plant?.id || null, partner.id],
      )).rows[0];
    }
  }
  if (order) {
    const item = (await client.query(
      `SELECT id FROM items WHERE company_id=$1 AND item_code='MM-MAM-IRONMAN'`,
      [companyId],
    )).rows[0] || (await client.query(
      `SELECT id FROM items WHERE company_id=$1 ORDER BY id LIMIT 1`,
      [companyId],
    )).rows[0];
    const mam = (await client.query(
      `SELECT w.id FROM warehouses w JOIN plants p ON p.id=w.plant_id
       WHERE p.company_id=$1 AND w.warehouse_code='MARVEL-MAM'`,
      [companyId],
    )).rows[0];
    const existing = (await client.query(
      `SELECT id FROM subcontract_receipts WHERE order_id=$1 LIMIT 1`,
      [order.id],
    )).rows[0];
    if (!existing && item && mam) {
      const rec = (await client.query(
        `INSERT INTO subcontract_receipts
           (company_id, receipt_no, partner_id, order_id, to_warehouse_id, status, description)
         VALUES ($1,'FST-MARVEL-01',$2,$3,$4,'KaliteKontrolBekliyor','FSO00001 örnek teslim alma')
         RETURNING id`,
        [companyId, order.partner_id, order.id, mam.id],
      )).rows[0];
      await client.query(
        `INSERT INTO subcontract_receipt_lines
           (receipt_id, item_id, received_qty, accepted_qty, rejected_qty, uom_code)
         VALUES ($1,$2,1,0,0,'AD')`,
        [rec.id, item.id],
      );
      const qc = (await client.query(
        `INSERT INTO qc_orders
           (order_no, direction, item_id, warehouse_id, quantity, status, source_type, source_id, company_id, plant_id, description)
         VALUES ('QE-MARVEL-FASON','GKK',$1,$2,1,'Acik','FASON_TESLIMAT',$3,$4,$5,'FSO00001 teslim GKK')
         RETURNING id`,
        [item.id, mam.id, rec.id, companyId, order.plant_id],
      )).rows[0];
      await client.query(`UPDATE subcontract_receipts SET qc_order_id=$2 WHERE id=$1`, [rec.id, qc.id]);
    }
  }
  await client.query(
    `UPDATE receipts_payments rp
     SET amount = COALESCE(i.payable_amount, i.total_amount, rp.amount)
     FROM invoices i, partners p
     WHERE rp.invoice_id = i.id
       AND p.id = i.partner_id
       AND p.partner_name ILIKE '%Anadolu Alaşım%'
       AND i.invoice_no BETWEEN 'AF00001' AND 'AF00013'
       AND rp.document_no BETWEEN 'OD00001' AND 'OD00013'`,
  );
  await client.query(
    `UPDATE invoices i
     SET paid_amount = COALESCE(i.payable_amount, i.total_amount),
         remaining_amount = 0,
         payment_status = 'Odendi'
     FROM partners p
     WHERE p.id = i.partner_id
       AND p.partner_name ILIKE '%Anadolu Alaşım%'
       AND i.invoice_no BETWEEN 'AF00001' AND 'AF00013'`,
  );
  await client.query(
    `UPDATE vendor_delivery_notes v
     SET status = COALESCE(v.status, 'Onayli')
     WHERE v.delivery_note_no = 'AAT-2026-1187'
        OR v.vendor_delivery_note_no = 'AAT-2026-1187'`,
  ).catch(() => null);
  await client.query(
    `UPDATE goods_receipts g
     SET vendor_delivery_note_id = v.id,
         vendor_delivery_note_no = COALESCE(g.vendor_delivery_note_no, 'AAT-2026-1187')
     FROM vendor_delivery_notes v
     WHERE (v.delivery_note_no = 'AAT-2026-1187' OR v.vendor_delivery_note_no = 'AAT-2026-1187')
       AND g.vendor_delivery_note_id IS NULL
       AND (g.vendor_delivery_note_no = 'AAT-2026-1187' OR g.company_id = $1)`,
    [companyId],
  ).catch(() => null);

  return { companyId, order: order?.order_no || null };
}

async function main() {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await repair(client);
    await client.query('COMMIT');
    console.log('MARVEL depo onarımı tamam', result);
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
    await pool.end();
  }
}

if (require.main === module) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}

module.exports = { repair };
