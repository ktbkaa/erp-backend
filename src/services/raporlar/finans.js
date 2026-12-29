'use strict';

const { asOf, period } = require('./sql');

async function buyukDefter(pool, c) {
  const { baslangic, bitis } = period(c);
  if (!c.q.account_code && !c.q.account_id) {
    return [];
  }
  const params = [];
  const add = (v) => { params.push(v); return `$${params.length}`; };
  let hid = c.q.account_id ? Number(c.q.account_id) : null;
  if (!hid) {
    const h = await pool.query(`SELECT id FROM gl_accounts WHERE account_code=$1`, [c.q.account_code]);
    if (!h.rows[0]) {
      const err = new Error('Hesap bulunamadı.');
      err.status = 404;
      throw err;
    }
    hid = h.rows[0].id;
  }
  const hidP = add(hid);
  const basP = add(baslangic);
  const bitP = add(bitis);
  let firmaSql = '';
  if (c.firmaId) firmaSql = ` AND (b.company_id = ${add(c.firmaId)} OR b.company_id IS NULL)`;
  const r = await pool.query(
    `SELECT b.document_date, b.document_no, b.journal_number, b.source_document_type, b.source_document_id,
            b.description AS belge_aciklama, k.debit, k.credit, k.description AS kalem_aciklama,
            h.account_code, h.account_name, k.cost_center
       FROM journal_entry_lines k
       JOIN journal_entries b ON b.id = k.document_id
       JOIN gl_accounts h ON h.id = k.account_id
      WHERE b.status = 'Onayli' AND k.account_id = ${hidP}
        AND b.document_date >= ${basP}::date AND b.document_date <= ${bitP}::date
        ${firmaSql}
      ORDER BY b.document_date, b.journal_number NULLS LAST, k.id`,
    params,
  );
  let debit = 0;
  let credit = 0;
  return r.rows.map((row) => {
    debit += Number(row.debit || 0);
    credit += Number(row.credit || 0);
    return { ...row, kumulatif_bakiye: debit - credit };
  });
}

async function nakitAkis(pool, c) {
  const { baslangic, bitis } = period(c);
  const p = [];
  const add = (v) => { p.push(v); return `$${p.length}`; };
  const bas = add(baslangic);
  const bit = add(bitis);
  let firma = '';
  if (c.firmaId) firma = ` AND m.company_id = ${add(c.firmaId)}`;
  const r = await pool.query(
    `SELECT m.movement_date, m.movement_no, m.direction, m.amount, m.currency_code, m.status,
            COALESCE(k.cash_code, bnk.account_code) AS hesap_kodu,
            COALESCE(k.cash_name, bnk.account_name) AS hesap_adi,
            c.partner_code, c.partner_name,
            COALESCE(pcp.include_in_cash_flow, TRUE) AS nakit_akisa_dahil,
            m.description
       FROM fin_cash_movements m
       LEFT JOIN fin_cash_accounts k ON k.id = m.cash_account_id
       LEFT JOIN fin_bank_accounts bnk ON bnk.id = m.bank_account_id
       LEFT JOIN partners c ON c.id = m.partner_id
       LEFT JOIN partner_company_params pcp
         ON pcp.partner_id = m.partner_id AND (m.company_id IS NULL OR pcp.company_id = m.company_id)
      WHERE m.status IN ('Onayli','Kesin')
        AND m.movement_date >= ${bas}::date AND m.movement_date <= ${bit}::date
        ${firma}
      ORDER BY m.movement_date, m.id
      ${c.limitSql()}`,
    p,
  );
  return r.rows.map((row) => ({
    ...row,
    giris: row.direction === 'Giris' ? Number(row.amount) : 0,
    cikis: row.direction === 'Giris' ? 0 : Number(row.amount),
    kural_notu: 'İşletme / yatırım / finansman eşlemesi tanımlı değil; satırlar nakit hareketinden gelir.',
  }));
}

async function kasaBanka(pool, c) {
  const tarih = asOf(c);
  const p = [];
  const add = (v) => { p.push(v); return `$${p.length}`; };
  const t = add(tarih);
  let firmaK = '';
  let firmaB = '';
  if (c.firmaId) {
    const f = add(c.firmaId);
    firmaK = ` AND k.company_id = ${f}`;
    firmaB = ` AND b.company_id = ${f}`;
  }
  const r = await pool.query(
    `SELECT * FROM (
        SELECT 'Kasa' AS hesap_tipi, k.cash_code AS hesap_kodu, k.cash_name AS hesap_adi,
               k.currency_code, k.company_id,
               COALESCE(SUM(CASE WHEN m.direction='Giris' THEN m.amount ELSE -m.amount END)
                 FILTER (WHERE m.status IN ('Onayli','Kesin') AND m.movement_date <= ${t}::date),0)::numeric AS bakiye,
               MAX(m.movement_date) FILTER (WHERE m.status IN ('Onayli','Kesin') AND m.movement_date <= ${t}::date) AS son_hareket
          FROM fin_cash_accounts k
          LEFT JOIN fin_cash_movements m ON m.cash_account_id = k.id
         WHERE k.is_active IS DISTINCT FROM FALSE ${firmaK}
         GROUP BY k.id
        UNION ALL
        SELECT 'Banka', b.account_code, b.account_name, b.currency_code, b.company_id,
               COALESCE(SUM(CASE WHEN m.direction='Giris' THEN m.amount ELSE -m.amount END)
                 FILTER (WHERE m.status IN ('Onayli','Kesin') AND m.movement_date <= ${t}::date),0)::numeric,
               MAX(m.movement_date) FILTER (WHERE m.status IN ('Onayli','Kesin') AND m.movement_date <= ${t}::date)
          FROM fin_bank_accounts b
          LEFT JOIN fin_cash_movements m ON m.bank_account_id = b.id
         WHERE b.is_active IS DISTINCT FROM FALSE ${firmaB}
         GROUP BY b.id
      ) x
      ORDER BY hesap_tipi, hesap_kodu`,
    p,
  );
  return r.rows;
}

async function cariBakiye(pool, c) {
  const tarih = asOf(c);
  const p = [tarih];
  let firma = '';
  if (c.firmaId) {
    p.push(c.firmaId);
    firma = ` AND h.company_id = $${p.length}`;
  }
  let tip = '';
  if (c.q.partner_type) {
    p.push(c.q.partner_type);
    tip = ` AND c.partner_type = $${p.length}`;
  }
  const r = await pool.query(
    `SELECT c.id AS partner_id, c.partner_code, c.partner_name, c.partner_type,
            COALESCE(SUM(CASE WHEN h.direction='Borc' THEN COALESCE(h.amount_try,h.amount) ELSE 0 END),0)::numeric AS borc,
            COALESCE(SUM(CASE WHEN h.direction='Alacak' THEN COALESCE(h.amount_try,h.amount) ELSE 0 END),0)::numeric AS alacak,
            COALESCE(SUM(CASE WHEN h.direction='Borc' THEN COALESCE(h.amount_try,h.amount) ELSE -COALESCE(h.amount_try,h.amount) END),0)::numeric AS bakiye
       FROM partners c
       JOIN partner_ledger_entries h ON h.partner_id = c.id AND h.movement_date <= $1::date
      WHERE COALESCE(c.is_deleted,FALSE)=FALSE ${firma} ${tip}
      GROUP BY c.id
      HAVING COALESCE(SUM(CASE WHEN h.direction='Borc' THEN COALESCE(h.amount_try,h.amount) ELSE -COALESCE(h.amount_try,h.amount) END),0) <> 0
      ORDER BY c.partner_code
      ${c.limitSql()}`,
    p,
  );
  return r.rows;
}

async function acikKalem(pool, c) {
  const tarih = asOf(c);
  const p = [tarih];
  let firma = '';
  if (c.firmaId) {
    p.push(c.firmaId);
    firma = ` AND f.company_id = $${p.length}`;
  }
  let cari = '';
  if (c.q.partner_id) {
    p.push(Number(c.q.partner_id));
    cari = ` AND f.partner_id = $${p.length}`;
  }
  const r = await pool.query(
    `SELECT f.id, f.invoice_no, f.invoice_type, f.invoice_date, f.due_date, f.payment_status,
            f.currency_code, f.remaining_amount, f.paid_amount, f.payable_amount,
            c.partner_code, c.partner_name
       FROM invoices f
       JOIN partners c ON c.id = f.partner_id
      WHERE COALESCE(f.status,'') NOT IN ('Iptal','İptal','Taslak')
        AND COALESCE(f.is_deleted,FALSE)=FALSE
        AND COALESCE(f.remaining_amount, f.payable_amount, f.total_amount, 0) > 0.004
        AND f.invoice_date <= $1::date
        ${firma} ${cari}
      ORDER BY f.due_date NULLS LAST, f.invoice_date
      ${c.limitSql()}`,
    p,
  );
  return r.rows;
}

async function mutabakatMektup(pool, c) {
  const tarih = asOf(c);
  const p = [tarih];
  let firmaJoin = '';
  let firmaWhere = '';
  if (c.firmaId) {
    p.push(c.firmaId);
    firmaJoin = ` AND h.company_id = $${p.length}`;
    firmaWhere = ` AND (c.company_id = $${p.length} OR (c.company_id IS NULL AND EXISTS (
      SELECT 1 FROM partner_ledger_entries hx
       WHERE hx.partner_id = c.id AND hx.company_id = $${p.length}
    )))`;
  }
  let cari = '';
  if (c.q.partner_id) {
    p.push(Number(c.q.partner_id));
    cari = ` AND c.id = $${p.length}`;
  }
  const r = await pool.query(
    `SELECT c.partner_code, c.partner_name, $1::date AS kesit_tarihi,
            COALESCE(SUM(CASE WHEN h.direction='Borc' THEN COALESCE(h.amount_try,h.amount) ELSE 0 END),0)::numeric AS borc,
            COALESCE(SUM(CASE WHEN h.direction='Alacak' THEN COALESCE(h.amount_try,h.amount) ELSE 0 END),0)::numeric AS alacak,
            COALESCE(SUM(CASE WHEN h.direction='Borc' THEN COALESCE(h.amount_try,h.amount) ELSE -COALESCE(h.amount_try,h.amount) END),0)::numeric AS bakiye
       FROM partners c
       LEFT JOIN partner_ledger_entries h ON h.partner_id = c.id AND h.movement_date <= $1::date ${firmaJoin}
      WHERE COALESCE(c.is_deleted,FALSE)=FALSE ${firmaWhere} ${cari}
      GROUP BY c.id
      ORDER BY c.partner_code
      ${c.limitSql()}`,
    p,
  );
  return r.rows;
}

async function krediRisk(pool, c) {
  const p = [];
  let firmaP = '';
  let firmaF = '';
  let firmaS = '';
  if (c.firmaId) {
    p.push(c.firmaId);
    firmaP = ` AND pcp.company_id = $1`;
    firmaF = ` AND f.company_id = $1`;
    firmaS = ` AND s.company_id = $1`;
  }
  const r = await pool.query(
    `SELECT c.partner_code, c.partner_name, pcp.credit_limit, pcp.risk_group_code,
            COALESCE(fat.acik_fatura,0)::numeric AS acik_fatura,
            COALESCE(sip.acik_siparis,0)::numeric AS acik_siparis,
            COALESCE(fat.acik_fatura,0)::numeric - COALESCE(pcp.credit_limit,0) AS fatura_asim
       FROM partner_company_params pcp
       JOIN partners c ON c.id = pcp.partner_id
       LEFT JOIN (
         SELECT partner_id, SUM(COALESCE(remaining_amount,0)) AS acik_fatura
           FROM invoices f
          WHERE COALESCE(status,'') NOT IN ('Iptal','İptal','Taslak') ${firmaF}
          GROUP BY partner_id
       ) fat ON fat.partner_id = c.id
       LEFT JOIN (
         SELECT s.partner_id,
                SUM(GREATEST(COALESCE(l.quantity,0)-COALESCE(l.shipped_quantity,0),0) * COALESCE(l.unit_price,0)) AS acik_siparis
           FROM sales_orders s
           JOIN sales_order_lines l ON l.sales_order_id = s.id
          WHERE s.status NOT IN ('Iptal','İptal','Kapali','Taslak') ${firmaS}
          GROUP BY s.partner_id
       ) sip ON sip.partner_id = c.id
      WHERE pcp.credit_limit IS NOT NULL ${firmaP}
      ORDER BY c.partner_code
      ${c.limitSql()}`,
    p,
  );
  return r.rows.map((row) => ({
    ...row,
    kural_notu: 'Açık siparişin riske dahil edilip edilmeyeceği tanımlı değil; tutarlar ayrı kolonlarda.',
  }));
}

async function kdvDokum(pool, c) {
  const { baslangic, bitis } = period(c);
  const p = [baslangic, bitis];
  let firma = '';
  if (c.firmaId) {
    p.push(c.firmaId);
    firma = ` AND f.company_id = $3`;
  }
  const r = await pool.query(
    `SELECT CASE
              WHEN f.invoice_type ILIKE '%alis%' OR f.invoice_type ILIKE '%alış%' THEN 'Indirilecek'
              ELSE 'Hesaplanan'
            END AS kdv_yon,
            COALESCE(l.vat_code, '') AS vat_code,
            COALESCE(l.vat_rate, f.vat_rate_default, 0) AS vat_rate,
            SUM(COALESCE(l.amount_ex_tax, l.goods_service_amount, l.total_amount, 0))::numeric AS matrah,
            SUM(COALESCE(l.vat_amount,0))::numeric AS kdv_tutari,
            COUNT(DISTINCT f.id)::int AS fatura_sayisi
       FROM invoices f
       JOIN invoice_lines l ON l.invoice_id = f.id
      WHERE COALESCE(f.status,'') NOT IN ('Iptal','İptal','Taslak')
        AND f.invoice_date BETWEEN $1::date AND $2::date
        ${firma}
      GROUP BY 1, 2, 3
      ORDER BY 1, 3, 2`,
    p,
  );
  return r.rows.map((row) => ({
    ...row,
    kural_notu: 'Beyanname satır eşlemesi tanımlı değil; döküm fatura satırı KDV tutarından gelir.',
  }));
}

async function butceGerceklesen(pool, c) {
  const p = [];
  let firma = '';
  if (c.firmaId) {
    p.push(c.firmaId);
    firma = ` AND b.company_id = $1`;
  }
  let yil = '';
  if (c.q.fiscal_year) {
    p.push(Number(c.q.fiscal_year));
    yil = ` AND b.fiscal_year = $${p.length}`;
  }
  let butce = '';
  if (c.q.budget_id) {
    p.push(Number(c.q.budget_id));
    butce = ` AND b.id = $${p.length}`;
  }
  const r = await pool.query(
    `SELECT b.budget_code, b.budget_name, b.fiscal_year, l.account_code, h.account_name,
            SUM(l.budget_amount)::numeric AS budget_amount,
            COALESCE(act.actual_net,0)::numeric AS actual_net,
            COALESCE(act.actual_net,0)::numeric - SUM(l.budget_amount)::numeric AS variance
       FROM gl_budgets b
       JOIN gl_budget_lines l ON l.budget_id = b.id
       LEFT JOIN gl_accounts h ON h.account_code = l.account_code
       LEFT JOIN LATERAL (
         SELECT SUM(jl.debit - jl.credit)::numeric AS actual_net
           FROM journal_entry_lines jl
           JOIN journal_entries j ON j.id = jl.document_id
           JOIN gl_accounts a ON a.id = jl.account_id
          WHERE j.status IN ('Onayli','Kesin')
            AND a.account_code = l.account_code
            AND EXTRACT(YEAR FROM j.document_date) = b.fiscal_year
            AND (b.company_id IS NULL OR j.company_id = b.company_id OR j.company_id IS NULL)
       ) act ON TRUE
      WHERE 1=1 ${firma} ${yil} ${butce}
      GROUP BY b.id, l.account_code, h.account_name, act.actual_net
      ORDER BY b.fiscal_year DESC, b.budget_code, l.account_code
      ${c.limitSql()}`,
    p,
  );
  return r.rows;
}

async function butceBolumleri(pool, c) {
  const p = [];
  let firma = '';
  if (c.firmaId) {
    p.push(c.firmaId);
    firma = ` AND b.company_id = $1`;
  }
  let yil = '';
  if (c.q.fiscal_year) {
    p.push(Number(c.q.fiscal_year));
    yil = ` AND b.fiscal_year = $${p.length}`;
  }
  const r = await pool.query(
    `SELECT COALESCE(NULLIF(h.account_class,''), LEFT(COALESCE(l.account_code,''),1), '?') AS bolum,
            CASE COALESCE(NULLIF(h.account_class,''), LEFT(COALESCE(l.account_code,''),1), '?')
              WHEN '1' THEN 'Dönen varlıklar'
              WHEN '2' THEN 'Duran varlıklar'
              WHEN '3' THEN 'Kısa vadeli yabancı kaynaklar'
              WHEN '4' THEN 'Uzun vadeli yabancı kaynaklar'
              WHEN '5' THEN 'Öz kaynaklar'
              WHEN '6' THEN 'Gelir tablosu hesapları'
              WHEN '7' THEN 'Maliyet hesapları'
              WHEN '8' THEN 'Serbest hesaplar'
              WHEN '9' THEN 'Nazım hesaplar'
              ELSE 'Tanımsız bölüm'
            END AS bolum_adi,
            COALESCE(l.period_no, 0) AS period_no,
            SUM(l.budget_amount)::numeric AS budget_amount,
            COALESCE(SUM(act.actual_net),0)::numeric AS actual_net,
            COALESCE(SUM(act.actual_net),0)::numeric - SUM(l.budget_amount)::numeric AS variance
       FROM gl_budgets b
       JOIN gl_budget_lines l ON l.budget_id = b.id
       LEFT JOIN gl_accounts h ON h.account_code = l.account_code
       LEFT JOIN LATERAL (
         SELECT SUM(jl.debit - jl.credit)::numeric AS actual_net
           FROM journal_entry_lines jl
           JOIN journal_entries j ON j.id = jl.document_id
           JOIN gl_accounts a ON a.id = jl.account_id
          WHERE j.status IN ('Onayli','Kesin')
            AND a.account_code = l.account_code
            AND EXTRACT(YEAR FROM j.document_date) = b.fiscal_year
            AND (b.company_id IS NULL OR j.company_id = b.company_id OR j.company_id IS NULL)
       ) act ON TRUE
      WHERE 1=1 ${firma} ${yil}
      GROUP BY 1, 2, 3
      ORDER BY 1, 3
      ${c.limitSql()}`,
    p,
  );
  return r.rows;
}

async function kurDegerleme(pool, c) {
  const p = [];
  let firma = '';
  if (c.firmaId) {
    p.push(c.firmaId);
    firma = ` AND e.company_id = $1`;
  }
  let tarih = '';
  if (c.q.tarih || c.q.as_of) {
    p.push(String(c.q.tarih || c.q.as_of).slice(0, 10));
    tarih = ` AND e.rate_date <= $${p.length}::date`;
  }
  const r = await pool.query(
    `SELECT e.rate_date, e.kind, e.currency_code, e.fc_amount, e.book_rate, e.settle_rate,
            e.difference_try, c.partner_code, c.partner_name, e.description
       FROM exchange_difference_entries e
       LEFT JOIN partners c ON c.id = e.partner_id
      WHERE 1=1 ${firma} ${tarih}
      ORDER BY e.rate_date DESC, e.id DESC
      ${c.limitSql()}`,
    p,
  );
  return r.rows;
}

async function maliyetMerkezi(pool, c) {
  const { baslangic, bitis } = period(c);
  const p = [baslangic, bitis];
  let firma = '';
  if (c.firmaId) {
    p.push(c.firmaId);
    firma = ` AND (b.company_id = $3 OR b.company_id IS NULL)`;
  }
  const r = await pool.query(
    `SELECT COALESCE(NULLIF(k.cost_center,''), '(boş)') AS cost_center,
            SUM(k.debit)::numeric AS debit, SUM(k.credit)::numeric AS credit,
            SUM(k.debit - k.credit)::numeric AS bakiye
       FROM journal_entry_lines k
       JOIN journal_entries b ON b.id = k.document_id
      WHERE b.status = 'Onayli'
        AND b.document_date BETWEEN $1::date AND $2::date
        ${firma}
      GROUP BY 1
      ORDER BY 1`,
    p,
  );
  return r.rows.map((row) => ({
    ...row,
    kural_notu: 'Maliyet merkezi kart tablosu yok; fiş satırındaki serbest metin kullanılır.',
  }));
}

async function grIr(pool, c) {
  const p = [];
  let firma = '';
  if (c.firmaId) {
    p.push(c.firmaId);
    firma = ` AND g.company_id = $1`;
  }
  const r = await pool.query(
    `SELECT 'Mal kabul, fatura miktarı eksik' AS durum,
            g.receipt_no, g.receipt_date, c.partner_code, c.partner_name,
            st.item_code, st.item_name,
            gl.quantity AS kabul_miktar,
            COALESCE(pol.invoiced_quantity,0) AS faturalanan_miktar,
            GREATEST(COALESCE(gl.accepted_quantity, gl.quantity,0) - COALESCE(pol.invoiced_quantity,0),0) AS fark_miktar
       FROM goods_receipts g
       JOIN goods_receipt_lines gl ON gl.receipt_id = g.id
       LEFT JOIN purchase_orders po ON po.id = g.purchase_order_id
       LEFT JOIN partners c ON c.id = po.partner_id
       LEFT JOIN items st ON st.id = gl.item_id
       LEFT JOIN purchase_order_lines pol ON pol.id = gl.order_line_id
      WHERE g.status IN ('Onayli','Kapali')
        AND GREATEST(COALESCE(gl.accepted_quantity, gl.quantity,0) - COALESCE(pol.invoiced_quantity,0),0) > 0.0001
        ${firma}
      ORDER BY g.receipt_date, g.receipt_no
      ${c.limitSql()}`,
    p,
  );
  return r.rows.map((row) => ({
    ...row,
    kural_notu: 'GR/IR muhasebe hesabı tanımlı değil; miktar farkı mal kabul ve sipariş satırından gelir.',
  }));
}

async function donemKapanis(pool, c) {
  const p = [];
  let firma = '';
  if (c.firmaId) {
    p.push(c.firmaId);
    firma = ` AND p.company_id = $1`;
  }
  const r = await pool.query(
    `SELECT p.period_no, p.start_date, p.end_date, p.status, fy.year AS fiscal_year,
            (SELECT COUNT(*) FROM journal_entries j
              WHERE (j.company_id = p.company_id OR j.company_id IS NULL)
                AND j.document_date BETWEEN p.start_date AND p.end_date
                AND j.status NOT IN ('Onayli','Iptal','İptal'))::int AS onaylanmamis_fis,
            (SELECT COUNT(*) FROM invoices f
              WHERE f.company_id = p.company_id
                AND f.invoice_date BETWEEN p.start_date AND p.end_date
                AND COALESCE(f.is_posted,FALSE)=FALSE
                AND COALESCE(f.status,'') NOT IN ('Iptal','İptal','Taslak'))::int AS muhasebesiz_fatura
       FROM accounting_periods p
       LEFT JOIN fiscal_years fy ON fy.id = p.fiscal_year_id
      WHERE 1=1 ${firma}
      ORDER BY p.start_date DESC
      ${c.limitSql()}`,
    p,
  );
  return r.rows;
}

async function kiymetEnvanter(pool, c) {
  const p = [];
  let firma = '';
  if (c.firmaId) {
    p.push(c.firmaId);
    firma = ` AND a.company_id = $1`;
  }
  const r = await pool.query(
    `SELECT a.asset_code, a.asset_name, a.class_code, a.acquisition_date, a.acquisition_cost,
            a.accumulated_depreciation, a.net_value, a.status, a.useful_life_months, a.depreciation_method
       FROM fixed_assets a
      WHERE 1=1 ${firma}
      ORDER BY a.asset_code
      ${c.limitSql()}`,
    p,
  );
  return r.rows;
}

async function amortisman(pool, c) {
  const p = [];
  let firma = '';
  if (c.firmaId) {
    p.push(c.firmaId);
    firma = ` AND r.company_id = $1`;
  }
  let yil = '';
  if (c.q.period_year || c.q.fiscal_year) {
    p.push(Number(c.q.period_year || c.q.fiscal_year));
    yil = ` AND r.period_year = $${p.length}`;
  }
  const r = await pool.query(
    `SELECT a.asset_code, a.asset_name, r.period_year, r.period_month, r.run_date,
            r.amount, r.book_value_after, r.description
       FROM fixed_asset_depreciation_runs r
       JOIN fixed_assets a ON a.id = r.asset_id
      WHERE 1=1 ${firma} ${yil}
      ORDER BY r.period_year, r.period_month, a.asset_code
      ${c.limitSql()}`,
    p,
  );
  return r.rows;
}

async function kiymetTarihce(pool, c) {
  const p = [];
  let firma = '';
  if (c.firmaId) {
    p.push(c.firmaId);
    firma = ` AND a.company_id = $1`;
  }
  let kod = '';
  if (c.q.asset_code) {
    p.push(`%${c.q.asset_code}%`);
    kod = ` AND a.asset_code ILIKE $${p.length}`;
  }
  const r = await pool.query(
    `SELECT a.asset_code, a.asset_name, 'Edinim' AS olay, a.acquisition_date AS olay_tarihi,
            a.acquisition_cost AS tutar, a.status
       FROM fixed_assets a
      WHERE 1=1 ${firma} ${kod}
     UNION ALL
     SELECT a.asset_code, a.asset_name, 'Amortisman', r.run_date, r.amount, a.status
       FROM fixed_asset_depreciation_runs r
       JOIN fixed_assets a ON a.id = r.asset_id
      WHERE 1=1 ${firma} ${kod}
      ORDER BY 1, 4
      ${c.limitSql()}`,
    p,
  );
  return r.rows.map((row) => ({
    ...row,
    kural_notu: 'Kartta ayrı çıkış / satış alanı bu kurulumda doğrulanmadı; tarihçe edinim ve amortisman satırından gelir.',
  }));
}

module.exports = {
  buyukDefter, nakitAkis, kasaBanka, cariBakiye, acikKalem, mutabakatMektup, krediRisk,
  kdvDokum, butceGerceklesen, butceBolumleri, kurDegerleme, maliyetMerkezi, grIr, donemKapanis,
  kiymetEnvanter, amortisman, kiymetTarihce,
};
