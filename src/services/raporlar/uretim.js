'use strict';

function firmaAnd(c, expr, p) {
  if (!c.firmaId) {
    const err = new Error('Rapor için firma seçilmelidir.');
    err.status = 400;
    err.kod = 'FIRMA_SECILMEDI';
    throw err;
  }
  p.push(c.firmaId);
  return ` AND ${expr} = $${p.length}`;
}

async function isemriIlerleme(pool, c) {
  const p = [];
  const firma = firmaAnd(c, 'o.company_id', p);
  const r = await pool.query(
    `SELECT o.order_no, o.status, o.order_date, o.plan_end, o.start_date, o.end_date,
            st.item_code, st.item_name, iy.plant_code,
            o.planned_quantity, COALESCE(o.produced_quantity,0) AS produced_quantity,
            GREATEST(COALESCE(o.planned_quantity,0)-COALESCE(o.produced_quantity,0),0) AS kalan,
            CASE WHEN COALESCE(o.planned_quantity,0)=0 THEN NULL
                 ELSE ROUND((COALESCE(o.produced_quantity,0)/o.planned_quantity)*100, 1) END AS ilerleme_yuzde
       FROM production_orders o
       LEFT JOIN items st ON st.id = o.item_id
       LEFT JOIN plants iy ON iy.id = o.plant_id
      WHERE COALESCE(o.is_deleted,FALSE)=FALSE
        AND o.status NOT IN ('Iptal','İptal')
        ${firma}
      ORDER BY o.plan_end NULLS LAST, o.order_no
      ${c.limitSql()}`,
    p,
  );
  return r.rows;
}

async function eksikMalzeme(pool, c) {
  const p = [];
  const firma = firmaAnd(c, 'o.company_id', p);
  const r = await pool.query(
    `SELECT o.order_no, o.status, st.item_code AS mamul_kod, st.item_name AS mamul_ad,
            b.item_code AS bilesen_kod, b.item_name AS bilesen_ad,
            k.planned_quantity, COALESCE(k.consumed_quantity,0) AS consumed_quantity,
            GREATEST(COALESCE(k.planned_quantity,0)-COALESCE(k.consumed_quantity,0),0) AS gereken_kalan,
            COALESCE(bak.eldeki,0)::numeric AS eldeki,
            GREATEST(GREATEST(COALESCE(k.planned_quantity,0)-COALESCE(k.consumed_quantity,0),0) - COALESCE(bak.eldeki,0), 0) AS eksik
       FROM production_orders o
       JOIN production_order_components k ON k.order_id = o.id
       LEFT JOIN items st ON st.id = o.item_id
       LEFT JOIN items b ON b.id = k.item_id
       LEFT JOIN LATERAL (
         SELECT SUM(sb.quantity) AS eldeki
           FROM stock_balances sb
          WHERE sb.item_id = k.item_id
            AND (k.warehouse_id IS NULL OR sb.warehouse_id = k.warehouse_id)
            AND (o.company_id IS NULL OR sb.company_id = o.company_id)
       ) bak ON TRUE
      WHERE COALESCE(o.is_deleted,FALSE)=FALSE
        AND o.status IN ('Acik','Onayli','Uretimde','OnayBekliyor','Serbest')
        AND GREATEST(COALESCE(k.planned_quantity,0)-COALESCE(k.consumed_quantity,0),0) > COALESCE(bak.eldeki,0)
        ${firma}
      ORDER BY o.order_no, b.item_code
      ${c.limitSql()}`,
    p,
  );
  return r.rows;
}

async function maliyetSapma(pool, c) {
  const p = [];
  const firma = firmaAnd(c, 'v.company_id', p);
  const r = await pool.query(
    `SELECT o.order_no, st.item_code, st.item_name, v.standard_cost, v.actual_material_cost,
            v.actual_operation_cost, v.variance_amount, v.calculated_at,
            v.unconsumed_component_count, v.zero_cost_item_count
       FROM production_cost_variances v
       JOIN production_orders o ON o.id = v.production_order_id
       LEFT JOIN items st ON st.id = o.item_id
      WHERE 1=1 ${firma}
      ORDER BY v.calculated_at DESC
      ${c.limitSql()}`,
    p,
  );
  return r.rows;
}

async function fireVerim(pool, c) {
  const p = [];
  const firma = firmaAnd(c, 'r.company_id', p);
  const r = await pool.query(
    `SELECT r.receipt_no, r.receipt_date, o.order_no, st.item_code, st.item_name,
            o.planned_quantity, r.quantity, COALESCE(r.scrap_quantity,0) AS scrap_quantity,
            COALESCE(r.net_quantity, r.quantity) AS net_quantity,
            CASE WHEN COALESCE(r.quantity,0)+COALESCE(r.scrap_quantity,0)=0 THEN NULL
                 ELSE ROUND((COALESCE(r.scrap_quantity,0) / (COALESCE(r.quantity,0)+COALESCE(r.scrap_quantity,0))) * 100, 2)
            END AS fire_yuzde
       FROM production_receipts r
       JOIN production_orders o ON o.id = r.order_id
       LEFT JOIN items st ON st.id = o.item_id
      WHERE 1=1 ${firma}
      ORDER BY r.receipt_date DESC
      ${c.limitSql()}`,
    p,
  );
  return r.rows;
}

async function durus(pool, c) {
  const p = [];
  const firma = firmaAnd(c, 'd.company_id', p);
  const r = await pool.query(
    `SELECT d.start_time, d.end_time, d.duration_minutes, d.downtime_reason_code, d.notes,
            wc.center_code AS work_center_code, wc.center_name AS work_center_name, o.order_no
       FROM production_downtimes d
       LEFT JOIN work_centers wc ON wc.id = d.work_center_id
       LEFT JOIN production_orders o ON o.id = d.production_order_id
      WHERE 1=1 ${firma}
      ORDER BY d.start_time DESC
      ${c.limitSql()}`,
    p,
  );
  return r.rows;
}

async function neredeKullanilir(pool, c) {
  const p = [];
  const firma = firmaAnd(c, 'bl.company_id', p);
  let stok = '';
  if (c.q.item_id) {
    p.push(Number(c.q.item_id));
    stok = ` AND bl.component_item_id = $${p.length}`;
  } else if (c.q.item_code) {
    p.push(`%${c.q.item_code}%`);
    stok = ` AND bilesen.item_code ILIKE $${p.length}`;
  }
  const r = await pool.query(
    `SELECT bilesen.item_code AS bilesen_kod, bilesen.item_name AS bilesen_ad,
            bom.bom_code, bom.bom_name, mamul.item_code AS mamul_kod, mamul.item_name AS mamul_ad,
            bl.quantity, bl.uom_code, bl.scrap_pct
       FROM bom_lines bl
       JOIN boms bom ON bom.id = bl.product_bom_id AND COALESCE(bom.is_deleted,FALSE)=FALSE
       JOIN items bilesen ON bilesen.id = bl.component_item_id
       JOIN items mamul ON mamul.id = bom.finished_good_item_id
      WHERE 1=1 ${firma} ${stok}
      ORDER BY bilesen.item_code, bom.bom_code
      ${c.limitSql()}`,
    p,
  );
  return r.rows;
}

async function wip(pool, c) {
  const p = [];
  const firma = firmaAnd(c, 'o.company_id', p);
  const r = await pool.query(
    `SELECT o.order_no, o.status, iy.plant_code, st.item_code AS mamul_kod,
            b.item_code AS bilesen_kod, b.item_name AS bilesen_ad,
            GREATEST(COALESCE(k.consumed_quantity,0) - COALESCE(k.planned_quantity,0) * (COALESCE(o.produced_quantity,0)/NULLIF(o.planned_quantity,0)), 0) AS kabaca_kalan_degil,
            COALESCE(k.consumed_quantity,0) AS tuketilen,
            COALESCE(k.planned_quantity,0) AS planlanan,
            GREATEST(COALESCE(o.planned_quantity,0)-COALESCE(o.produced_quantity,0),0) AS mamul_kalan
       FROM production_orders o
       JOIN production_order_components k ON k.order_id = o.id
       LEFT JOIN items st ON st.id = o.item_id
       LEFT JOIN items b ON b.id = k.item_id
       LEFT JOIN plants iy ON iy.id = o.plant_id
      WHERE COALESCE(o.is_deleted,FALSE)=FALSE
        AND o.status IN ('Acik','Onayli','Uretimde','OnayBekliyor','Serbest')
        ${firma}
      ORDER BY o.order_no
      ${c.limitSql()}`,
    p,
  );
  return r.rows.map((row) => ({
    order_no: row.order_no,
    status: row.status,
    plant_code: row.plant_code,
    mamul_kod: row.mamul_kod,
    bilesen_kod: row.bilesen_kod,
    bilesen_ad: row.bilesen_ad,
    planlanan: row.planlanan,
    tuketilen: row.tuketilen,
    mamul_kalan: row.mamul_kalan,
    kural_notu: 'WIP değerinin nasıl hesaplandığı tanımlı değil; açık emirde planlanan / tüketilen miktar gösterilir, tutar üretilmez.',
  }));
}

async function stokIhtiyac(pool, c) {
  const p = [];
  let itemFilterBal = '';
  let itemFilterSo = '';
  let itemFilterPo = '';
  let itemFilterWo = '';
  if (c.q.item_id) {
    p.push(Number(c.q.item_id));
    itemFilterBal = ` AND b.item_id = $1`;
    itemFilterSo = ` AND l.item_id = $1`;
    itemFilterPo = ` AND l.item_id = $1`;
    itemFilterWo = ` AND k.item_id = $1`;
  }
  let firmaBal = '';
  let firmaSo = '';
  let firmaPo = '';
  let firmaWo = '';
  if (c.firmaId) {
    p.push(c.firmaId);
    const fp = `$${p.length}`;
    firmaBal = ` AND b.company_id = ${fp}`;
    firmaSo = ` AND s.company_id = ${fp}`;
    firmaPo = ` AND s.company_id = ${fp}`;
    firmaWo = ` AND o.company_id = ${fp}`;
  }
  const r = await pool.query(
    `SELECT st.item_code, st.item_name,
            COALESCE(bal.eldeki,0)::numeric AS eldeki,
            COALESCE(sat.acik_satis,0)::numeric AS acik_satis,
            COALESCE(ure.acik_tuketim,0)::numeric AS acik_uretim_tuketim,
            COALESCE(satn.acik_satinalma,0)::numeric AS acik_satinalma,
            COALESCE(mam.acik_uretim,0)::numeric AS acik_uretim_mamul
       FROM items st
       LEFT JOIN (
         SELECT b.item_id, SUM(b.quantity) AS eldeki FROM stock_balances b WHERE 1=1 ${itemFilterBal} ${firmaBal} GROUP BY b.item_id
       ) bal ON bal.item_id = st.id
       LEFT JOIN (
         SELECT l.item_id, SUM(GREATEST(l.quantity-COALESCE(l.shipped_quantity,0),0)) AS acik_satis
           FROM sales_order_lines l JOIN sales_orders s ON s.id=l.sales_order_id
          WHERE s.status NOT IN ('Iptal','İptal','Kapali','Taslak') ${itemFilterSo} ${firmaSo}
          GROUP BY l.item_id
       ) sat ON sat.item_id = st.id
       LEFT JOIN (
         SELECT l.item_id, SUM(GREATEST(l.quantity-COALESCE(l.received_quantity,0),0)) AS acik_satinalma
           FROM purchase_order_lines l JOIN purchase_orders s ON s.id=l.purchase_order_id
          WHERE s.status NOT IN ('Iptal','İptal','Kapali','Taslak') ${itemFilterPo} ${firmaPo}
          GROUP BY l.item_id
       ) satn ON satn.item_id = st.id
       LEFT JOIN (
         SELECT k.item_id, SUM(GREATEST(k.planned_quantity-COALESCE(k.consumed_quantity,0),0)) AS acik_tuketim
           FROM production_order_components k JOIN production_orders o ON o.id=k.order_id
          WHERE o.status IN ('Acik','Onayli','Uretimde','OnayBekliyor','Serbest') ${itemFilterWo} ${firmaWo}
          GROUP BY k.item_id
       ) ure ON ure.item_id = st.id
       LEFT JOIN (
         SELECT o.item_id, SUM(GREATEST(o.planned_quantity-COALESCE(o.produced_quantity,0),0)) AS acik_uretim
           FROM production_orders o
          WHERE o.status IN ('Acik','Onayli','Uretimde','OnayBekliyor','Serbest') ${c.q.item_id ? 'AND o.item_id=$1' : ''} ${firmaWo}
          GROUP BY o.item_id
       ) mam ON mam.item_id = st.id
      WHERE COALESCE(st.is_deleted,FALSE)=FALSE
        AND (COALESCE(bal.eldeki,0) <> 0 OR COALESCE(sat.acik_satis,0) <> 0
          OR COALESCE(satn.acik_satinalma,0) <> 0 OR COALESCE(ure.acik_tuketim,0) <> 0
          OR COALESCE(mam.acik_uretim,0) <> 0)
      ORDER BY st.item_code
      ${c.limitSql()}`,
    p,
  );
  return r.rows;
}

async function acikFason(pool, c) {
  const p = [];
  const firma = firmaAnd(c, 'o.company_id', p);
  const r = await pool.query(
    `SELECT o.order_no, o.status, o.planned_delivery_date, c.partner_code, c.partner_name,
            st.item_code, st.item_name, l.ordered_qty, l.sent_qty, l.consumed_qty, l.scrap_qty,
            l.received_qty, l.returned_qty,
            GREATEST(COALESCE(l.sent_qty,0)-COALESCE(l.received_qty,0)-COALESCE(l.returned_qty,0),0) AS kalan
       FROM subcontract_orders o
       JOIN subcontract_order_lines l ON l.order_id = o.id
       LEFT JOIN partners c ON c.id = o.partner_id
       LEFT JOIN items st ON st.id = l.item_id
      WHERE o.status NOT IN ('Iptal','İptal','Kapali','Tamamlandi')
        ${firma}
      ORDER BY o.planned_delivery_date NULLS LAST, o.order_no
      ${c.limitSql()}`,
    p,
  );
  return r.rows;
}

async function fasonMaliyet(pool, c) {
  const p = [];
  const firma = firmaAnd(c, 'o.company_id', p);
  const r = await pool.query(
    `SELECT o.order_no, o.status, o.order_date, c.partner_code, c.partner_name,
            o.estimated_amount, o.actual_amount, o.invoiced_amount,
            COALESCE(SUM(e.amount),0)::numeric AS maliyet_kayit
       FROM subcontract_orders o
       LEFT JOIN partners c ON c.id = o.partner_id
       LEFT JOIN subcontract_cost_entries e ON e.order_id = o.id
      WHERE 1=1 ${firma}
      GROUP BY o.id, c.partner_code, c.partner_name
      ORDER BY o.order_date DESC
      ${c.limitSql()}`,
    p,
  );
  return r.rows;
}

module.exports = {
  isemriIlerleme, eksikMalzeme, maliyetSapma, fireVerim, durus, neredeKullanilir, wip,
  stokIhtiyac, acikFason, fasonMaliyet,
};
