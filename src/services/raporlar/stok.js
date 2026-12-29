'use strict';

const { asOf, period } = require('./sql');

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

async function tarihliEnvanter(pool, c) {
  const tarih = asOf(c);
  const p = [tarih];
  let firma = '';
  if (c.firmaId) {
    p.push(c.firmaId);
    // Eski hareketlerde company_id boş kalabiliyor; depo veya iş yeri firması yedek süzgeçtir.
    // Tohum depolarda warehouses.company_id boş kalabilir; firma plants.company_id üzerindedir.
    firma = ` AND (
      h.company_id = $${p.length}
      OR (
        h.company_id IS NULL
        AND COALESCE(d.company_id, isyeri.company_id) = $${p.length}
      )
    )`;
  }
  const r = await pool.query(
    `SELECT d.warehouse_code, d.warehouse_name, st.item_code, st.item_name,
            p.lot_no, s.stock_status,
            SUM(s.quantity * s.direction)::numeric AS miktar
       FROM stock_movement_lines s
       JOIN stock_movements h ON h.id = s.movement_id
       JOIN items st ON st.id = s.item_id
       JOIN warehouses d ON d.id = h.warehouse_id
       LEFT JOIN plants isyeri ON isyeri.id = d.plant_id
       LEFT JOIN item_lots p ON p.id = s.lot_id
      WHERE h.movement_date <= $1::date
        ${firma}
      GROUP BY d.warehouse_code, d.warehouse_name, st.item_code, st.item_name, p.lot_no, s.stock_status
     HAVING SUM(s.quantity * s.direction) <> 0
      ORDER BY d.warehouse_code, st.item_code
      ${c.limitSql()}`,
    p,
  );
  return r.rows;
}

async function stokDegerleme(pool, c) {
  const p = [];
  const firma = firmaAnd(c, 'b.company_id', p);
  let depo = '';
  if (c.q.warehouse_code) {
    p.push(String(c.q.warehouse_code));
    depo = ` AND d.warehouse_code = $${p.length}`;
  }
  let stok = '';
  if (c.q.item_code) {
    p.push(String(c.q.item_code));
    stok = ` AND st.item_code = $${p.length}`;
  }
  const r = await pool.query(
    `SELECT d.warehouse_code, st.item_code, st.item_name, p.lot_no, b.stock_status,
            b.quantity, b.avg_unit_cost, b.total_cost, st.last_cost,
            CASE WHEN COALESCE(b.avg_unit_cost,0) <> 0 THEN b.avg_unit_cost ELSE st.last_cost END AS kullanilan_birim,
            CASE WHEN COALESCE(b.total_cost,0) <> 0 THEN b.total_cost
                 ELSE b.quantity * COALESCE(NULLIF(b.avg_unit_cost,0), st.last_cost, 0) END AS tutar
       FROM stock_balances b
       JOIN items st ON st.id = b.item_id
       JOIN warehouses d ON d.id = b.warehouse_id
       LEFT JOIN item_lots p ON p.id = b.lot_id
      WHERE b.quantity <> 0 ${firma} ${depo} ${stok}
      ORDER BY d.warehouse_code, st.item_code
      ${c.limitSql()}`,
    p,
  );
  return r.rows.map((row) => ({
    ...row,
    maliyet_kaynak: Number(row.avg_unit_cost) ? 'stock_balances.avg_unit_cost' : 'items.last_cost',
  }));
}

async function stokYaslandirma(pool, c) {
  const tarih = asOf(c);
  const p = [tarih];
  const firma = firmaAnd(c, 'b.company_id', p);
  const r = await pool.query(
    `SELECT d.warehouse_code, st.item_code, st.item_name, lot.lot_no, b.quantity,
            b.total_cost, lot.production_date, lot.created_at::date AS parti_kayit_tarihi,
            giris.ilk_giris,
            ($1::date - giris.ilk_giris)::int AS gun_hareket,
            ($1::date - lot.production_date)::int AS gun_parti_uretim
       FROM stock_balances b
       JOIN items st ON st.id = b.item_id
       JOIN warehouses d ON d.id = b.warehouse_id
       LEFT JOIN item_lots lot ON lot.id = b.lot_id
       LEFT JOIN LATERAL (
         SELECT MIN(h.movement_date) AS ilk_giris
           FROM stock_movement_lines s
           JOIN stock_movements h ON h.id = s.movement_id
          WHERE s.item_id = b.item_id AND h.warehouse_id = b.warehouse_id
            AND s.direction = 1 AND h.movement_date <= $1::date
            AND (b.lot_id IS NULL OR s.lot_id = b.lot_id)
       ) giris ON TRUE
      WHERE b.quantity <> 0 ${firma}
      ORDER BY d.warehouse_code, st.item_code
      ${c.limitSql()}`,
    p,
  );
  return r.rows.map((row) => ({
    ...row,
    kural_notu: 'Yaşın giriş tarihinden mi parti tarihinden mi sayılacağı tanımlı değil; iki gün sayısı ayrı kolonda.',
  }));
}

async function sktRapor(pool, c) {
  const tarih = asOf(c);
  const p = [tarih];
  const firma = firmaAnd(c, 'b.company_id', p);
  const r = await pool.query(
    `SELECT d.warehouse_code, st.item_code, st.item_name, lot.lot_no, lot.expiry_date,
            st.shelf_life_days, b.quantity,
            (lot.expiry_date - $1::date)::int AS kalan_gun
       FROM stock_balances b
       JOIN items st ON st.id = b.item_id
       JOIN warehouses d ON d.id = b.warehouse_id
       JOIN item_lots lot ON lot.id = b.lot_id
      WHERE b.quantity <> 0 AND lot.expiry_date IS NOT NULL ${firma}
      ORDER BY lot.expiry_date, st.item_code
      ${c.limitSql()}`,
    p,
  );
  return r.rows;
}

async function emniyetStok(pool, c) {
  const p = [];
  const firma = firmaAnd(c, 'st.company_id', p);
  const r = await pool.query(
    `SELECT st.item_code, st.item_name,
            COALESCE(SUM(b.quantity),0)::numeric AS eldeki,
            COALESCE(icp.safety_stock, st.safety_stock) AS safety_stock,
            COALESCE(icp.min_stock, st.min_stock) AS min_stock,
            COALESCE(icp.max_stock, st.max_stock) AS max_stock,
            COALESCE(icp.reorder_level, st.reorder_level) AS reorder_level
       FROM items st
       LEFT JOIN stock_balances b ON b.item_id = st.id ${c.firmaId ? 'AND b.company_id = $1' : ''}
       LEFT JOIN item_company_params icp ON icp.item_id = st.id ${c.firmaId ? 'AND icp.company_id = $1' : ''}
      WHERE COALESCE(st.is_deleted,FALSE)=FALSE
        ${firma}
        AND (COALESCE(icp.safety_stock, st.safety_stock, 0) > 0
          OR COALESCE(icp.min_stock, st.min_stock, 0) > 0
          OR COALESCE(icp.reorder_level, st.reorder_level, 0) > 0)
      GROUP BY st.id, icp.safety_stock, icp.min_stock, icp.max_stock, icp.reorder_level
      ORDER BY st.item_code
      ${c.limitSql()}`,
    p,
  );
  return r.rows.map((row) => ({
    ...row,
    emniyet_alti: Number(row.eldeki) < Number(row.safety_stock || 0),
    asgari_alti: Number(row.eldeki) < Number(row.min_stock || 0),
  }));
}

async function hareketsizStok(pool, c) {
  const tarih = asOf(c);
  const p = [tarih];
  const firma = firmaAnd(c, 'b.company_id', p);
  let esik = '';
  if (c.q.gun_esik) {
    p.push(Number(c.q.gun_esik));
    esik = ` AND ($1::date - son.son_hareket) >= $${p.length}`;
  }
  const r = await pool.query(
    `SELECT d.warehouse_code, st.item_code, st.item_name, SUM(b.quantity)::numeric AS eldeki,
            SUM(b.total_cost)::numeric AS tutar, son.son_hareket,
            ($1::date - son.son_hareket)::int AS hareketsiz_gun
       FROM stock_balances b
       JOIN items st ON st.id = b.item_id
       JOIN warehouses d ON d.id = b.warehouse_id
       LEFT JOIN LATERAL (
         SELECT MAX(h.movement_date) AS son_hareket
           FROM stock_movement_lines s
           JOIN stock_movements h ON h.id = s.movement_id
          WHERE s.item_id = b.item_id AND h.warehouse_id = b.warehouse_id
            AND h.movement_date <= $1::date
       ) son ON TRUE
      WHERE b.quantity <> 0 ${firma} ${esik}
      GROUP BY d.warehouse_code, st.item_code, st.item_name, son.son_hareket
      ORDER BY hareketsiz_gun DESC NULLS LAST
      ${c.limitSql()}`,
    p,
  );
  return r.rows.map((row) => ({
    ...row,
    kural_notu: c.q.gun_esik
      ? null
      : 'Hareketsiz gün eşiği tanımlı değil; eşik girilmeden tüm eldeki satırlar gün sayısıyla listelenir.',
  }));
}

async function abcRapor(pool, c) {
  const p = [];
  const firma = firmaAnd(c, 'b.company_id', p);
  const r = await pool.query(
    `SELECT st.item_code, st.item_name, st.abc_code,
            SUM(b.quantity)::numeric AS miktar,
            SUM(CASE WHEN COALESCE(b.total_cost,0) <> 0 THEN b.total_cost
                     ELSE b.quantity * COALESCE(st.last_cost,0) END)::numeric AS tutar
       FROM stock_balances b
       JOIN items st ON st.id = b.item_id
      WHERE b.quantity <> 0 ${firma}
      GROUP BY st.id
      ORDER BY tutar DESC
      ${c.limitSql()}`,
    p,
  );
  const toplam = r.rows.reduce((a, x) => a + Number(x.tutar || 0), 0);
  let yuruyen = 0;
  return r.rows.map((row, i) => {
    yuruyen += Number(row.tutar || 0);
    return {
      ...row,
      sira: i + 1,
      pay_yuzde: toplam ? Number(((Number(row.tutar) / toplam) * 100).toFixed(2)) : 0,
      kumulatif_yuzde: toplam ? Number(((yuruyen / toplam) * 100).toFixed(2)) : 0,
      kural_notu: 'ABC sınıf eşiği tanımlı değil; karttaki abc_code varsa gösterilir, yeni sınıf atanmaz.',
    };
  });
}

async function sayimFark(pool, c) {
  const p = [];
  const firma = firmaAnd(c, 's.company_id', p);
  const r = await pool.query(
    `SELECT s.document_no, s.count_date, s.status, d.warehouse_code,
            st.item_code, st.item_name, l.system_quantity, l.counted_quantity, l.variance_quantity
       FROM inventory_counts s
       JOIN inventory_count_lines l ON l.document_id = s.id
       LEFT JOIN warehouses d ON d.id = s.warehouse_id
       LEFT JOIN items st ON st.id = l.item_id
      WHERE COALESCE(l.variance_quantity,0) <> 0 ${firma}
      ORDER BY s.count_date DESC, s.document_no
      ${c.limitSql()}`,
    p,
  );
  return r.rows;
}

async function yoldakiStok(pool, c) {
  const p = [];
  const firma = firmaAnd(c, 't.company_id', p);
  const r = await pool.query(
    `SELECT t.order_no, t.status, t.requisition_date,
            kd.warehouse_code AS kaynak_depo, hd.warehouse_code AS hedef_depo,
            st.item_code, st.item_name, l.quantity, p.lot_no,
            t.source_movement_id, t.target_movement_id
       FROM transfer_orders t
       JOIN transfer_order_lines l ON l.order_id = t.id
       LEFT JOIN warehouses kd ON kd.id = t.source_warehouse_id
       LEFT JOIN warehouses hd ON hd.id = t.target_warehouse_id
       LEFT JOIN items st ON st.id = l.item_id
       LEFT JOIN item_lots p ON p.id = l.lot_id
      WHERE t.source_movement_id IS NOT NULL
        AND t.target_movement_id IS NULL
        AND t.status NOT IN ('Iptal','İptal')
        ${firma}
      ORDER BY t.requisition_date, t.order_no
      ${c.limitSql()}`,
    p,
  );
  return r.rows.map((row) => ({
    ...row,
    kural_notu: 'Ayrı yoldaki stok statüsü tanımlı değil; kaynak hareketi yazılıp hedef hareketi olmayan transfer satırları listelenir.',
  }));
}

async function rafIcerik(pool, c) {
  const p = [];
  const firma = firmaAnd(c, 'b.company_id', p);
  const r = await pool.query(
    `SELECT d.warehouse_code, wb.bin_code, st.item_code, st.item_name, p.lot_no,
            b.stock_status, b.quantity
       FROM stock_balances b
       JOIN warehouses d ON d.id = b.warehouse_id
       JOIN items st ON st.id = b.item_id
       LEFT JOIN warehouse_bins wb ON wb.id = b.bin_id
       LEFT JOIN item_lots p ON p.id = b.lot_id
      WHERE b.quantity <> 0 AND b.bin_id IS NOT NULL ${firma}
      ORDER BY d.warehouse_code, wb.bin_code, st.item_code
      ${c.limitSql()}`,
    p,
  );
  return r.rows;
}

async function toplamaIs(pool, c) {
  const p = [];
  const firma = firmaAnd(c, 't.company_id', p);
  const r = await pool.query(
    `SELECT t.id, d.warehouse_code, st.item_code, st.item_name, lot.lot_no,
            t.quantity, t.remaining_quantity, t.status, t.source_document_type, t.source_document_id,
            t.created_at
       FROM wms_picking_tasks t
       JOIN items st ON st.id = t.item_id
       LEFT JOIN warehouses d ON d.id = t.warehouse_id
       LEFT JOIN item_lots lot ON lot.id = t.lot_id
      WHERE t.status = 'OPEN' ${firma}
      ORDER BY t.id
      ${c.limitSql()}`,
    p,
  );
  return r.rows;
}

module.exports = {
  tarihliEnvanter, stokDegerleme, stokYaslandirma, sktRapor, emniyetStok, hareketsizStok,
  abcRapor, sayimFark, yoldakiStok, rafIcerik, toplamaIs,
};
