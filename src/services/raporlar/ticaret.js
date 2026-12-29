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

async function acikSatisSiparis(pool, c) {
  const p = [];
  const firma = firmaAnd(c, 's.company_id', p);
  const r = await pool.query(
    `SELECT s.order_no, s.order_date, s.status, s.delivery_date, s.region,
            c.partner_code, c.partner_name, iy.plant_code, iy.plant_name,
            l.line_no, COALESCE(st.item_code, l.item_code) AS item_code,
            COALESCE(st.item_name, l.item_name) AS item_name,
            l.quantity, COALESCE(l.shipped_quantity,0) AS shipped_quantity,
            COALESCE(l.invoiced_quantity,0) AS invoiced_quantity,
            GREATEST(COALESCE(l.quantity,0)-COALESCE(l.shipped_quantity,0),0) AS kalan_sevk,
            GREATEST(COALESCE(l.quantity,0)-COALESCE(l.invoiced_quantity,0),0) AS kalan_fatura,
            l.unit_price, l.delivery_date AS satir_termin,
            GREATEST(COALESCE(l.quantity,0)-COALESCE(l.shipped_quantity,0),0) * COALESCE(l.unit_price,0) AS kalan_tutar
       FROM sales_orders s
       JOIN sales_order_lines l ON l.sales_order_id = s.id
       LEFT JOIN partners c ON c.id = s.partner_id
       LEFT JOIN items st ON st.id = l.item_id
       LEFT JOIN plants iy ON iy.id = s.plant_id
      WHERE COALESCE(s.is_deleted,FALSE)=FALSE
        AND s.status NOT IN ('Iptal','İptal','Kapali','Taslak')
        AND GREATEST(COALESCE(l.quantity,0)-COALESCE(l.shipped_quantity,0),0) > 0.0001
        ${firma}
      ORDER BY s.delivery_date NULLS LAST, s.order_no, l.line_no
      ${c.limitSql()}`,
    p,
  );
  return r.rows;
}

async function sevkGeciken(pool, c) {
  const tarih = asOf(c);
  const p = [tarih];
  const firma = firmaAnd(c, 's.company_id', p);
  const r = await pool.query(
    `SELECT s.order_no, c.partner_code, c.partner_name, d.warehouse_code,
            COALESCE(st.item_code, l.item_code) AS item_code,
            COALESCE(st.item_name, l.item_name) AS item_name,
            COALESCE(l.delivery_date, s.delivery_date) AS termin,
            GREATEST(COALESCE(l.quantity,0)-COALESCE(l.shipped_quantity,0),0) AS kalan_miktar,
            ($1::date - COALESCE(l.delivery_date, s.delivery_date))::int AS gecikme_gun
       FROM sales_orders s
       JOIN sales_order_lines l ON l.sales_order_id = s.id
       LEFT JOIN partners c ON c.id = s.partner_id
       LEFT JOIN items st ON st.id = l.item_id
       LEFT JOIN warehouses d ON d.id = COALESCE(l.warehouse_id, s.warehouse_id)
      WHERE COALESCE(s.is_deleted,FALSE)=FALSE
        AND s.status NOT IN ('Iptal','İptal','Kapali','Taslak')
        AND GREATEST(COALESCE(l.quantity,0)-COALESCE(l.shipped_quantity,0),0) > 0.0001
        AND COALESCE(l.delivery_date, s.delivery_date) < $1::date
        ${firma}
      ORDER BY termin, s.order_no
      ${c.limitSql()}`,
    p,
  );
  return r.rows;
}

async function faturalanacakIrsaliye(pool, c) {
  const p = [];
  const firma = firmaAnd(c, 'n.company_id', p);
  const r = await pool.query(
    `SELECT n.delivery_note_no, n.delivery_date, n.status, n.invoice_status,
            c.partner_code, c.partner_name,
            st.item_code, st.item_name, l.quantity,
            COALESCE(l.invoiced_quantity,0) AS invoiced_quantity,
            GREATEST(COALESCE(l.quantity,0)-COALESCE(l.invoiced_quantity,0),0) AS kalan_miktar
       FROM delivery_notes n
       JOIN delivery_note_lines l ON l.delivery_note_id = n.id
       LEFT JOIN partners c ON c.id = n.partner_id
       LEFT JOIN items st ON st.id = l.item_id
      WHERE COALESCE(n.is_deleted,FALSE)=FALSE
        AND n.status NOT IN ('Iptal','İptal','Taslak')
        AND COALESCE(n.is_return,FALSE)=FALSE
        AND GREATEST(COALESCE(l.quantity,0)-COALESCE(l.invoiced_quantity,0),0) > 0.0001
        ${firma}
      ORDER BY n.delivery_date, n.delivery_note_no
      ${c.limitSql()}`,
    p,
  );
  return r.rows;
}

async function satisKalemleri(pool, c) {
  const { baslangic, bitis } = period(c);
  const p = [baslangic, bitis];
  let sql = `SELECT f.invoice_date, f.invoice_no, f.sales_rep, f.region,
            c.partner_code, c.partner_name, st.item_code, st.item_name,
            l.line_no, l.quantity, l.unit_price, l.vat_rate,
            COALESCE(l.amount_ex_tax, l.total_amount, 0) AS tutar,
            l.unit_cost
       FROM invoices f
       JOIN invoice_lines l ON l.invoice_id = f.id
       LEFT JOIN partners c ON c.id = f.partner_id
       LEFT JOIN items st ON st.id = l.item_id
      WHERE COALESCE(f.status,'') NOT IN ('Iptal','İptal','Taslak')
        AND f.invoice_type = 'Satis'
        AND f.invoice_date BETWEEN $1::date AND $2::date`;
  sql += firmaAnd(c, 'f.company_id', p);
  if (c.q.partner_code) {
    p.push(String(c.q.partner_code));
    sql += ` AND c.partner_code = $${p.length}`;
  }
  if (c.q.item_code) {
    p.push(String(c.q.item_code));
    sql += ` AND st.item_code = $${p.length}`;
  }
  if (c.q.sales_rep) {
    p.push(`%${c.q.sales_rep}%`);
    sql += ` AND f.sales_rep ILIKE $${p.length}`;
  }
  if (c.q.region) {
    p.push(`%${c.q.region}%`);
    sql += ` AND f.region ILIKE $${p.length}`;
  }
  sql += ` ORDER BY f.invoice_date, f.invoice_no, l.line_no ${c.limitSql()}`;
  const r = await pool.query(sql, p);
  return r.rows;
}

async function satisAnaliz(pool, c) {
  const { baslangic, bitis } = period(c);
  const p = [baslangic, bitis];
  const firma = firmaAnd(c, 'f.company_id', p);
  const r = await pool.query(
    `SELECT f.invoice_date, f.invoice_no, f.invoice_type, f.sales_rep, f.region,
            c.partner_code, c.partner_name, st.item_code, st.item_name,
            l.quantity, COALESCE(l.amount_ex_tax, l.total_amount, 0) AS tutar
       FROM invoices f
       JOIN invoice_lines l ON l.invoice_id = f.id
       LEFT JOIN partners c ON c.id = f.partner_id
       LEFT JOIN items st ON st.id = l.item_id
      WHERE COALESCE(f.status,'') NOT IN ('Iptal','İptal','Taslak')
        AND (f.invoice_type ILIKE '%satis%' OR f.invoice_type ILIKE '%satış%')
        AND f.invoice_date BETWEEN $1::date AND $2::date
        ${firma}
      ORDER BY f.invoice_date, f.invoice_no
      ${c.limitSql()}`,
    p,
  );
  return r.rows;
}

async function satisIade(pool, c) {
  const { baslangic, bitis } = period(c);
  const p = [baslangic, bitis];
  const firma = firmaAnd(c, 'f.company_id', p);
  const r = await pool.query(
    `SELECT f.invoice_date, f.invoice_no, f.invoice_type, c.partner_code, c.partner_name,
            kaynak.invoice_no AS kaynak_fatura_no, st.item_code, st.item_name,
            l.quantity, COALESCE(l.amount_ex_tax, l.total_amount, 0) AS tutar, f.description
       FROM invoices f
       JOIN invoice_lines l ON l.invoice_id = f.id
       LEFT JOIN partners c ON c.id = f.partner_id
       LEFT JOIN items st ON st.id = l.item_id
       LEFT JOIN invoices kaynak ON kaynak.id = f.invoice_source_id
      WHERE COALESCE(f.status,'') NOT IN ('Iptal','İptal','Taslak')
        AND (f.invoice_type ILIKE '%iade%' OR COALESCE(f.is_return,FALSE)=TRUE)
        AND (f.invoice_type ILIKE '%satis%' OR f.invoice_type ILIKE '%satış%' OR f.invoice_type ILIKE '%iade%')
        AND f.invoice_date BETWEEN $1::date AND $2::date
        ${firma}
      ORDER BY f.invoice_date
      ${c.limitSql()}`,
    p,
  );
  return r.rows.map((row) => ({
    ...row,
    kural_notu: 'İade nedeni alanı bu kurulumda ayrı kolon olarak doğrulanmadı.',
  }));
}

async function teklifDonusum(pool, c) {
  const { baslangic, bitis } = period(c);
  const p = [baslangic, bitis];
  const firma = firmaAnd(c, 't.company_id', p);
  const r = await pool.query(
    `SELECT t.quotation_no, t.quotation_date, t.status, t.total_amount,
            c.partner_code, c.partner_name,
            s.order_no AS siparis_no, s.status AS siparis_durum
       FROM sales_quotations t
       LEFT JOIN partners c ON c.id = t.partner_id
       LEFT JOIN sales_orders s ON s.quotation_id = t.id AND COALESCE(s.is_deleted,FALSE)=FALSE
      WHERE COALESCE(t.is_deleted,FALSE)=FALSE
        AND t.quotation_date BETWEEN $1::date AND $2::date
        ${firma}
      ORDER BY t.quotation_date, t.quotation_no
      ${c.limitSql()}`,
    p,
  );
  return r.rows.map((row) => ({
    ...row,
    siparise_dondu: row.siparis_no ? 'Evet' : 'Hayir',
  }));
}

async function satisKarlilik(pool, c) {
  const { baslangic, bitis } = period(c);
  const p = [baslangic, bitis];
  const firma = firmaAnd(c, 'f.company_id', p);
  const r = await pool.query(
    `SELECT f.invoice_no, f.invoice_date, c.partner_code, c.partner_name,
            st.item_code, st.item_name, l.quantity,
            COALESCE(l.amount_ex_tax, l.total_amount, 0) AS satis_tutari,
            l.unit_cost,
            CASE WHEN l.unit_cost IS NULL THEN NULL
                 ELSE l.quantity * l.unit_cost END AS maliyet_tutari,
            CASE WHEN l.unit_cost IS NULL THEN NULL
                 ELSE COALESCE(l.amount_ex_tax, l.total_amount, 0) - l.quantity * l.unit_cost END AS marj
       FROM invoices f
       JOIN invoice_lines l ON l.invoice_id = f.id
       LEFT JOIN partners c ON c.id = f.partner_id
       LEFT JOIN items st ON st.id = l.item_id
      WHERE COALESCE(f.status,'') NOT IN ('Iptal','İptal','Taslak')
        AND (f.invoice_type ILIKE '%satis%' OR f.invoice_type ILIKE '%satış%')
        AND f.invoice_type NOT ILIKE '%iade%'
        AND f.invoice_date BETWEEN $1::date AND $2::date
        ${firma}
      ORDER BY f.invoice_date, f.invoice_no
      ${c.limitSql()}`,
    p,
  );
  return r.rows.map((row) => ({
    ...row,
    kural_notu: row.unit_cost == null
      ? 'Satırda unit_cost yok; fatura satırına bağlı marj kuralı tanımlı değil.'
      : null,
  }));
}

async function acikSaSiparis(pool, c) {
  const p = [];
  const firma = firmaAnd(c, 's.company_id', p);
  const r = await pool.query(
    `SELECT s.order_no, s.order_date, s.status, s.delivery_date,
            c.partner_code, c.partner_name,
            COALESCE(st.item_code, l.item_code) AS item_code,
            COALESCE(st.item_name, l.item_name) AS item_name,
            l.quantity, COALESCE(l.received_quantity,0) AS received_quantity,
            GREATEST(COALESCE(l.quantity,0)-COALESCE(l.received_quantity,0),0) AS kalan_miktar,
            l.unit_price, l.delivery_date AS satir_termin,
            GREATEST(COALESCE(l.quantity,0)-COALESCE(l.received_quantity,0),0) * COALESCE(l.unit_price,0) AS kalan_tutar
       FROM purchase_orders s
       JOIN purchase_order_lines l ON l.purchase_order_id = s.id
       LEFT JOIN partners c ON c.id = s.partner_id
       LEFT JOIN items st ON st.id = l.item_id
      WHERE COALESCE(s.is_deleted,FALSE)=FALSE
        AND s.status NOT IN ('Iptal','İptal','Kapali','Taslak')
        AND GREATEST(COALESCE(l.quantity,0)-COALESCE(l.received_quantity,0),0) > 0.0001
        ${firma}
      ORDER BY s.delivery_date NULLS LAST, s.order_no
      ${c.limitSql()}`,
    p,
  );
  return r.rows;
}

async function gecikenSaTeslim(pool, c) {
  const tarih = asOf(c);
  const p = [tarih];
  const firma = firmaAnd(c, 's.company_id', p);
  const r = await pool.query(
    `SELECT s.order_no, c.partner_code, c.partner_name,
            COALESCE(st.item_code, l.item_code) AS item_code,
            COALESCE(l.delivery_date, s.delivery_date) AS termin,
            GREATEST(COALESCE(l.quantity,0)-COALESCE(l.received_quantity,0),0) AS kalan_miktar,
            ($1::date - COALESCE(l.delivery_date, s.delivery_date))::int AS gecikme_gun
       FROM purchase_orders s
       JOIN purchase_order_lines l ON l.purchase_order_id = s.id
       LEFT JOIN partners c ON c.id = s.partner_id
       LEFT JOIN items st ON st.id = l.item_id
      WHERE COALESCE(s.is_deleted,FALSE)=FALSE
        AND s.status NOT IN ('Iptal','İptal','Kapali','Taslak')
        AND GREATEST(COALESCE(l.quantity,0)-COALESCE(l.received_quantity,0),0) > 0.0001
        AND COALESCE(l.delivery_date, s.delivery_date) < $1::date
        ${firma}
      ORDER BY termin
      ${c.limitSql()}`,
    p,
  );
  return r.rows;
}

async function acikSaTalep(pool, c) {
  const p = [];
  const firma = firmaAnd(c, 't.company_id', p);
  const r = await pool.query(
    `SELECT t.requisition_no, t.requisition_date, t.status, t.target_delivery_date,
            COALESCE(st.item_code, l.item_code) AS item_code,
            COALESCE(st.item_name, l.item_name) AS item_name,
            l.quantity, l.delivery_date
       FROM purchase_requisitions t
       JOIN purchase_requisition_lines l ON l.requisition_id = t.id
       LEFT JOIN items st ON st.id = l.item_id
      WHERE COALESCE(t.is_deleted,FALSE)=FALSE
        AND t.status IN ('Onayli','Onaylandı','Onaylandi')
        AND NOT EXISTS (
          SELECT 1 FROM purchase_order_lines pol
           WHERE pol.requisition_line_id = l.id
        )
        ${firma}
      ORDER BY t.requisition_date, t.requisition_no
      ${c.limitSql()}`,
    p,
  );
  return r.rows;
}

async function faturasizMalKabul(pool, c) {
  const p = [];
  const firma = firmaAnd(c, 'g.company_id', p);
  const r = await pool.query(
    `SELECT g.receipt_no, g.receipt_date, g.status, c.partner_code, c.partner_name,
            st.item_code, st.item_name, gl.quantity,
            COALESCE(pol.invoiced_quantity,0) AS invoiced_quantity
       FROM goods_receipts g
       JOIN goods_receipt_lines gl ON gl.receipt_id = g.id
       LEFT JOIN purchase_orders po ON po.id = g.purchase_order_id
       LEFT JOIN partners c ON c.id = po.partner_id
       LEFT JOIN items st ON st.id = gl.item_id
       LEFT JOIN purchase_order_lines pol ON pol.id = gl.order_line_id
      WHERE g.status IN ('Onayli','Kapali')
        AND COALESCE(pol.invoiced_quantity,0) < COALESCE(gl.accepted_quantity, gl.quantity, 0)
        ${firma}
      ORDER BY g.receipt_date
      ${c.limitSql()}`,
    p,
  );
  return r.rows;
}

async function saTeklifKarsilastirma(pool, c) {
  const p = [];
  const firma = firmaAnd(c, 'q.company_id', p);
  const r = await pool.query(
    `SELECT q.quotation_no, q.status, rfq.rfq_no, t.requisition_no,
            c.partner_code, c.partner_name, st.item_code, st.item_name,
            l.quantity, l.unit_price, l.currency_code
       FROM purchase_quotations q
       JOIN purchase_quotation_lines l ON l.quotation_id = q.id
       LEFT JOIN partners c ON c.id = q.partner_id
       LEFT JOIN items st ON st.id = l.item_id
       LEFT JOIN rfqs rfq ON rfq.id = q.rfq_id
       LEFT JOIN purchase_requisitions t ON t.id = q.requisition_id
      WHERE 1=1 ${firma}
      ORDER BY COALESCE(t.requisition_no, rfq.rfq_no, q.quotation_no), st.item_code, l.unit_price
      ${c.limitSql()}`,
    p,
  );
  return r.rows;
}

async function saAnaliz(pool, c) {
  const { baslangic, bitis } = period(c);
  const p = [baslangic, bitis];
  const firma = firmaAnd(c, 'f.company_id', p);
  const r = await pool.query(
    `SELECT f.invoice_date, f.invoice_no, c.partner_code, c.partner_name,
            st.item_code, st.item_name, l.quantity,
            COALESCE(l.amount_ex_tax, l.total_amount, 0) AS tutar
       FROM invoices f
       JOIN invoice_lines l ON l.invoice_id = f.id
       LEFT JOIN partners c ON c.id = f.partner_id
       LEFT JOIN items st ON st.id = l.item_id
      WHERE COALESCE(f.status,'') NOT IN ('Iptal','İptal','Taslak')
        AND (f.invoice_type ILIKE '%alis%' OR f.invoice_type ILIKE '%alış%')
        AND f.invoice_date BETWEEN $1::date AND $2::date
        ${firma}
      ORDER BY f.invoice_date
      ${c.limitSql()}`,
    p,
  );
  return r.rows;
}

async function tedarikciDegerlendirme(pool, c) {
  const p = [];
  let firma = '';
  if (c.firmaId) {
    p.push(c.firmaId);
    firma = ` AND (t.company_id = $1 OR (t.company_id IS NULL AND c.company_id = $1))`;
  }
  const r = await pool.query(
    `SELECT t.id, t.period, c.partner_code, c.partner_name,
            t.quality_score, t.delivery_score, t.price_score, t.total_score, t.description, t.company_id
       FROM supplier_evaluations t
       JOIN partners c ON c.id = t.partner_id
      WHERE 1=1 ${firma}
      ORDER BY t.period DESC, c.partner_code
      ${c.limitSql()}`,
    p,
  );
  return r.rows.map((row) => ({
    ...row,
    kural_notu: 'Puanın mal kabul ve kaliteden otomatik üretilip üretilmediği tanımlı değil; kayıtlar elle tutulur.',
  }));
}

module.exports = {
  acikSatisSiparis, sevkGeciken, faturalanacakIrsaliye, satisAnaliz, satisKalemleri, satisIade, teklifDonusum,
  satisKarlilik, acikSaSiparis, gecikenSaTeslim, acikSaTalep, faturasizMalKabul,
  saTeklifKarsilastirma, saAnaliz, tedarikciDegerlendirme,
};
