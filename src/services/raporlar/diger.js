'use strict';

const { asOf, period } = require('./sql');
const { hassasGorebilir, maskeleKimlik, personelKapsami, andKapsam } = require('../bordro/yetkiKapsam');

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

async function kaliteRet(pool, c) {
  const { baslangic, bitis } = period(c);
  const p = [baslangic, bitis];
  const firma = firmaAnd(c, 'o.company_id', p);
  const r = await pool.query(
    `SELECT o.order_no, o.direction, o.created_at::date AS tarih, o.status,
            st.item_code, st.item_name, lot.lot_no,
            o.quantity, o.accepted_quantity, o.rejected_quantity,
            CASE WHEN COALESCE(o.quantity,0)=0 THEN NULL
                 ELSE ROUND((COALESCE(o.rejected_quantity,0)/o.quantity)*100, 2) END AS ret_yuzde,
            rr.reason_code, rr.reason_name
       FROM qc_orders o
       LEFT JOIN items st ON st.id = o.item_id
       LEFT JOIN item_lots lot ON lot.id = o.lot_id
       LEFT JOIN qc_nonconformances n ON n.order_id = o.id
       LEFT JOIN qc_rejection_reasons rr ON rr.id = n.rejection_reason_id
      WHERE o.created_at::date BETWEEN $1::date AND $2::date
        ${firma}
      ORDER BY o.created_at DESC
      ${c.limitSql()}`,
    p,
  );
  return r.rows;
}

async function capaYas(pool, c) {
  const tarih = asOf(c);
  const p = [tarih];
  const firmaN = firmaAnd(c, 'n.company_id', p);
  const firmaC = c.firmaId ? ` AND cap.company_id = $2` : '';
  const r = await pool.query(
    `SELECT 'Uygunsuzluk' AS kayit_tipi, n.id::text AS kayit_no, n.status, n.created_at::date AS acilis,
            NULL::date AS hedef_tarih,
            ($1::date - n.created_at::date)::int AS yas_gun,
            NULL::int AS gecikme_gun, n.description
       FROM qc_nonconformances n
      WHERE n.status NOT IN ('Kapali','Kapandı','Iptal') ${firmaN}
     UNION ALL
     SELECT 'CAPA', cap.capa_no, cap.status, cap.created_at::date, cap.target_date,
            ($1::date - cap.created_at::date)::int,
            CASE WHEN cap.target_date IS NOT NULL AND cap.target_date < $1::date
                 THEN ($1::date - cap.target_date)::int ELSE 0 END,
            cap.title
       FROM qc_capa cap
      WHERE cap.status NOT IN ('Kapali','Kapandı','Iptal') ${firmaC}
      ORDER BY 1, 4
      ${c.limitSql()}`,
    p,
  );
  return r.rows;
}

async function kalibrasyonVade(pool, c) {
  const tarih = asOf(c);
  const p = [tarih];
  const firma = firmaAnd(c, 'i.company_id', p);
  const r = await pool.query(
    `SELECT i.instrument_code, i.instrument_name, i.status, i.next_calibration_date,
            (i.next_calibration_date - $1::date)::int AS kalan_gun,
            CASE WHEN i.next_calibration_date < $1::date THEN 'Gecikmis' ELSE 'Vadeli' END AS vade_durum
       FROM qc_instruments i
      WHERE i.is_active IS DISTINCT FROM FALSE
        AND i.next_calibration_date IS NOT NULL
        ${firma}
      ORDER BY i.next_calibration_date
      ${c.limitSql()}`,
    p,
  );
  return r.rows;
}

async function tedarikciKalite(pool, c) {
  const { baslangic, bitis } = period(c);
  const p = [baslangic, bitis];
  const firma = firmaAnd(c, 'o.company_id', p);
  const r = await pool.query(
    `SELECT COALESCE(pc.partner_code, '(bağ yok)') AS partner_code,
            COALESCE(pc.partner_name, 'Tedarikçi bağı yok') AS partner_name,
            COUNT(*)::int AS emir_sayisi,
            SUM(COALESCE(o.quantity,0))::numeric AS kontrol_miktar,
            SUM(COALESCE(o.rejected_quantity,0))::numeric AS ret_miktar,
            CASE WHEN SUM(COALESCE(o.quantity,0))=0 THEN NULL
                 ELSE ROUND((SUM(COALESCE(o.rejected_quantity,0))/SUM(o.quantity))*100, 2) END AS ret_yuzde
       FROM qc_orders o
       LEFT JOIN goods_receipts g ON o.source_type ILIKE '%MAL%' AND g.id = o.source_id
       LEFT JOIN purchase_orders po ON po.id = g.purchase_order_id
       LEFT JOIN partners pc ON pc.id = po.partner_id
      WHERE o.direction = 'GKK'
        AND o.created_at::date BETWEEN $1::date AND $2::date
        ${firma}
      GROUP BY 1, 2
      ORDER BY ret_miktar DESC
      ${c.limitSql()}`,
    p,
  );
  return r.rows.map((row) => ({
    ...row,
    kural_notu: 'Kalite emrinin tedarikçiye bağı her kayıtta dolu olmayabilir; bağ yoksa satır ayrı gruplanır.',
  }));
}

async function kadro(pool, c) {
  const p = [];
  const firma = firmaAnd(c, 'e.company_id', p);
  const kapsam = await personelKapsami(c.req, c.firmaId);
  const kapsamSql = andKapsam(kapsam, 'e', p);
  const r = await pool.query(
    `SELECT e.employee_no, e.first_name, e.last_name, e.employment_status, e.hire_date,
            e.termination_date, iy.plant_code, d.department_code, d.department_name,
            pz.position_code, pz.position_name, e.national_id
       FROM hr_employees e
       LEFT JOIN plants iy ON iy.id = e.plant_id
       LEFT JOIN hr_departments d ON d.id = e.department_id
       LEFT JOIN hr_positions pz ON pz.id = e.position_id
      WHERE e.employment_status = 'Aktif' ${firma} ${kapsamSql}
      ORDER BY e.employee_no
      ${c.limitSql()}`,
    p,
  );
  const hassas = await hassasGorebilir(c.req);
  return r.rows.map((row) => ({
    ...row,
    national_id: hassas ? row.national_id : maskeleKimlik(row.national_id),
  }));
}

async function girisCikis(pool, c) {
  const { baslangic, bitis } = period(c);
  const p = [baslangic, bitis];
  const firma = firmaAnd(c, 'e.company_id', p);
  const r = await pool.query(
    `SELECT e.employee_no, e.first_name, e.last_name, 'Giris' AS hareket, e.hire_date AS tarih, NULL::text AS neden
       FROM hr_employees e
      WHERE e.hire_date BETWEEN $1::date AND $2::date ${firma}
     UNION ALL
     SELECT e.employee_no, e.first_name, e.last_name, 'Cikis', COALESCE(t.termination_date, e.termination_date),
            COALESCE(t.reason_name, t.reason_code)
       FROM hr_employees e
       LEFT JOIN hr_terminations t ON t.employee_id = e.id
      WHERE COALESCE(t.termination_date, e.termination_date) BETWEEN $1::date AND $2::date ${firma}
      ORDER BY 5, 1`,
    p,
  );
  return r.rows;
}

async function devamsizlik(pool, c) {
  const { baslangic, bitis } = period(c);
  const p = [baslangic, bitis];
  const firma = firmaAnd(c, 't.company_id', p);
  const r = await pool.query(
    `SELECT e.employee_no, e.first_name, e.last_name, p.period_code,
            t.absence_days, t.overtime_minutes, t.late_minutes, t.act_work_days, t.status
       FROM hr_timesheets t
       JOIN hr_employees e ON e.id = t.employee_id
       LEFT JOIN hr_payroll_periods p ON p.id = t.period_id
      WHERE (p.start_date IS NULL OR p.start_date <= $2::date)
        AND (p.end_date IS NULL OR p.end_date >= $1::date)
        ${firma}
      ORDER BY e.employee_no
      ${c.limitSql()}`,
    p,
  );
  return r.rows;
}

async function izinKullanim(pool, c) {
  const { baslangic, bitis } = period(c);
  const p = [baslangic, bitis];
  const firma = firmaAnd(c, 'r.company_id', p);
  const r = await pool.query(
    `SELECT r.request_no, e.employee_no, e.first_name, e.last_name, lt.leave_code, lt.leave_name,
            r.start_date, r.end_date, r.quantity, r.unit, r.status
       FROM hr_leave_requests r
       JOIN hr_employees e ON e.id = r.employee_id
       LEFT JOIN hr_leave_types lt ON lt.id = r.leave_type_id
      WHERE r.start_date <= $2::date AND r.end_date >= $1::date
        ${firma}
      ORDER BY r.start_date, e.employee_no
      ${c.limitSql()}`,
    p,
  );
  return r.rows;
}

async function bordroIcmal(pool, c) {
  const p = [];
  const firma = firmaAnd(c, 'r.company_id', p);
  const hassas = await hassasGorebilir(c.req);
  const r = await pool.query(
    `SELECT r.run_no, r.status, p.period_code, r.employee_count,
            r.total_gross, r.total_net, r.total_employer_cost,
            r.total_sgk_employer, r.total_income_tax, r.total_stamp_tax
       FROM hr_payroll_runs r
       LEFT JOIN hr_payroll_periods p ON p.id = r.period_id
      WHERE r.status NOT IN ('Iptal','İptal') ${firma}
      ORDER BY r.id DESC
      ${c.limitSql()}`,
    p,
  );
  if (hassas) return r.rows;
  return r.rows.map((row) => ({
    run_no: row.run_no,
    status: row.status,
    period_code: row.period_code,
    employee_count: row.employee_count,
    tutar_gizli: true,
  }));
}

async function kidemYuku(pool, c) {
  const p = [];
  const firma = firmaAnd(c, 'e.company_id', p);
  const hassas = await hassasGorebilir(c.req);
  const tarih = asOf(c);
  p.unshift(tarih);
  // firma param index kaydı: tarih $1, firma varsa $2
  const firmaSql = c.firmaId ? ' AND e.company_id = $2' : '';
  const r = await pool.query(
    `SELECT e.employee_no, e.first_name, e.last_name, e.hire_date,
            ($1::date - e.hire_date)::int AS kidem_gun,
            t.severance_amount, t.notice_amount, t.net_settlement, t.termination_date
       FROM hr_employees e
       LEFT JOIN hr_terminations t ON t.employee_id = e.id
      WHERE e.employment_status = 'Aktif' ${firmaSql}
      ORDER BY kidem_gun DESC
      ${c.limitSql()}`,
    c.firmaId ? [tarih, c.firmaId] : [tarih],
  );
  return r.rows.map((row) => ({
    employee_no: row.employee_no,
    first_name: row.first_name,
    last_name: row.last_name,
    hire_date: row.hire_date,
    kidem_gun: row.kidem_gun,
    severance_amount: hassas ? row.severance_amount : null,
    notice_amount: hassas ? row.notice_amount : null,
    tutar_gizli: !hassas,
    kural_notu: 'Toplu kıdem yükü için hesap burada yeniden tanımlanmadı; varsa kayıtlı tazminat tutarı gösterilir.',
  }));
}

async function crmHuni(pool, c) {
  const p = [];
  const firma = firmaAnd(c, 'o.company_id', p);
  const r = await pool.query(
    `SELECT COALESCE(s.stage_name, s.stage_code, '(aşama yok)') AS asama,
            COUNT(*)::int AS firsat_adedi,
            SUM(COALESCE(o.expected_revenue,0))::numeric AS beklenen_gelir,
            AVG(NULLIF(o.rating,0))::numeric AS ortalama_puan
       FROM crm_opportunities o
       LEFT JOIN crm_opportunity_stages s ON s.id = o.stage_id
      WHERE COALESCE(o.status,'') NOT IN ('Kapali','Iptal') ${firma}
      GROUP BY 1
      ORDER BY 1`,
    p,
  );
  return r.rows;
}

async function crmKazanilan(pool, c) {
  const { baslangic, bitis } = period(c);
  const p = [baslangic, bitis];
  const firma = firmaAnd(c, 'o.company_id', p);
  const r = await pool.query(
    `SELECT o.opportunity_code, o.opportunity_name, o.status, o.close_date, o.close_reason,
            o.expected_revenue, c.partner_code, c.partner_name
       FROM crm_opportunities o
       LEFT JOIN partners c ON c.id = o.partner_id
      WHERE o.close_date BETWEEN $1::date AND $2::date
        ${firma}
      ORDER BY o.close_date
      ${c.limitSql()}`,
    p,
  );
  return r.rows;
}

async function crmFaaliyetGecikme(pool, c) {
  const tarih = asOf(c);
  const p = [tarih];
  const firmaT = firmaAnd(c, 't.company_id', p);
  const firmaA = c.firmaId ? ` AND a.company_id = $2` : '';
  const r = await pool.query(
    `SELECT 'Gorev' AS tip, t.task_code AS kod, t.title AS konu, t.status, t.due_date,
            ($1::date - t.due_date)::int AS gecikme_gun
       FROM crm_tasks t
      WHERE t.due_date < $1::date AND COALESCE(t.status,'') NOT IN ('Tamamlandi','Kapali','Iptal')
        ${firmaT}
     UNION ALL
     SELECT 'Faaliyet', a.activity_code, a.subject, a.status, a.end_date::date,
            ($1::date - a.end_date::date)::int
       FROM crm_activities a
      WHERE a.end_date::date < $1::date AND COALESCE(a.status,'') NOT IN ('Tamamlandi','Kapali','Iptal')
        ${firmaA}
      ORDER BY 5
      ${c.limitSql()}`,
    p,
  );
  return r.rows;
}

async function ebelgeOzet(pool, c) {
  const p = [];
  const firma = firmaAnd(c, 'q.company_id', p);
  const r = await pool.query(
    `SELECT q.document_type, q.direction, q.status, COUNT(*)::int AS adet,
            COUNT(*) FILTER (WHERE q.last_error IS NOT NULL)::int AS hatali
       FROM e_document_queue q
      WHERE 1=1 ${firma}
      GROUP BY q.document_type, q.direction, q.status
      ORDER BY 1, 2, 3`,
    p,
  );
  return r.rows;
}

async function ebelgeHata(pool, c) {
  const p = [];
  const firma = firmaAnd(c, 'q.company_id', p);
  const r = await pool.query(
    `SELECT q.document_type, q.document_no, q.direction, q.status, q.attempt_count,
            q.last_error_code, q.last_error, q.queued_at
       FROM e_document_queue q
      WHERE (q.last_error IS NOT NULL OR q.status ILIKE '%hata%' OR q.status ILIKE '%red%')
        ${firma}
      ORDER BY q.queued_at DESC
      ${c.limitSql()}`,
    p,
  );
  return r.rows;
}

async function gelenEbelge(pool, c) {
  const p = [];
  const firma = firmaAnd(c, 'q.company_id', p);
  const r = await pool.query(
    `SELECT q.document_type, q.document_no, q.direction, q.status, q.gib_number, q.uuid_ettn, q.queued_at
       FROM e_document_queue q
      WHERE UPPER(COALESCE(q.direction,'')) IN ('IN','GELEN','INBOUND','ALIS')
        ${firma}
      ORDER BY q.queued_at DESC
      ${c.limitSql()}`,
    p,
  );
  return r.rows.map((row) => ({
    ...row,
    kural_notu: 'Gelen e-belge kutusu ayrı tablo olarak görülmedi; kuyruk yönü gelen olan kayıtlar listelenir.',
  }));
}

async function yonetimPano(pool, c) {
  const { baslangic, bitis } = period(c);
  const firmaId = c.firmaId;
  const p = [baslangic, bitis];
  if (firmaId) p.push(firmaId);
  const fInv = firmaId ? ' AND company_id = $3' : '';
  const fLed = firmaId ? ' AND company_id = $3' : '';
  const fSt = firmaId ? ' AND company_id = $3' : '';
  const fCash = firmaId ? ' AND company_id = $3' : '';
  const satis = await pool.query(
    `SELECT COALESCE(SUM(COALESCE(payable_amount, total_amount,0)),0)::numeric AS n
       FROM invoices WHERE invoice_date BETWEEN $1::date AND $2::date
         AND (invoice_type ILIKE '%satis%' OR invoice_type ILIKE '%satış%')
         AND invoice_type NOT ILIKE '%iade%'
         AND COALESCE(status,'') NOT IN ('Iptal','İptal','Taslak') ${fInv}`,
    p,
  );
  const acikSip = await pool.query(
    `SELECT COUNT(*)::int AS n FROM sales_orders
      WHERE status NOT IN ('Iptal','İptal','Kapali','Taslak') ${firmaId ? 'AND company_id=$1' : ''}`,
    firmaId ? [firmaId] : [],
  );
  const stok = await pool.query(
    `SELECT COALESCE(SUM(CASE WHEN COALESCE(total_cost,0)<>0 THEN total_cost ELSE 0 END),0)::numeric AS n
       FROM stock_balances WHERE 1=1 ${firmaId ? 'AND company_id=$1' : ''}`,
    firmaId ? [firmaId] : [],
  );
  const alacak = await pool.query(
    `SELECT COALESCE(SUM(CASE WHEN direction='Borc' THEN COALESCE(amount_try,amount) ELSE -COALESCE(amount_try,amount) END),0)::numeric AS n
       FROM partner_ledger_entries WHERE movement_date <= $1::date ${firmaId ? 'AND company_id = $2' : ''}`,
    firmaId ? [bitis, firmaId] : [bitis],
  );
  const nakit = await pool.query(
    `SELECT COALESCE(SUM(CASE WHEN direction='Giris' THEN amount ELSE -amount END),0)::numeric AS n
       FROM fin_cash_movements WHERE status IN ('Onayli','Kesin') AND movement_date <= $1::date ${firmaId ? 'AND company_id = $2' : ''}`,
    firmaId ? [bitis, firmaId] : [bitis],
  );
  return [
    { metrik: 'Dönem satış tutarı', value: Number(satis.rows[0].n), baslangic, bitis },
    { metrik: 'Açık satış siparişi', value: Number(acikSip.rows[0].n), baslangic, bitis },
    { metrik: 'Stok değeri (depo maliyet kolonu)', value: Number(stok.rows[0].n), baslangic, bitis },
    { metrik: 'Cari net bakiye', value: Number(alacak.rows[0].n), baslangic, bitis },
    { metrik: 'Kasa/banka hareket bakiyesi', value: Number(nakit.rows[0].n), baslangic, bitis },
  ];
}

async function projeMaliyet(pool, c) {
  const p = [];
  const firma = firmaAnd(c, 'e.company_id', p);
  const r = await pool.query(
    `SELECT p.project_code, p.project_name, e.entry_date, e.category_code, e.amount, e.currency_code,
            e.source_module, e.description, e.is_commitment
       FROM project_cost_entries e
       JOIN projects p ON p.id = e.project_id
      WHERE 1=1 ${firma}
      ORDER BY e.entry_date DESC
      ${c.limitSql()}`,
    p,
  );
  return r.rows;
}

async function bakimMaliyet(pool, c) {
  const p = [];
  const firma = firmaAnd(c, 'o.company_id', p);
  const r = await pool.query(
    `SELECT o.order_no, o.status, COALESCE(eq.equipment_code, o.equipment_code) AS equipment_code,
            COALESCE(eq.equipment_name, o.equipment_name) AS equipment_name,
            COALESCE(isc.saat,0)::numeric AS iscilik_saat,
            COALESCE(isc.tutar,0)::numeric AS iscilik_tutar,
            COALESCE(prc.tutar,0)::numeric AS parca_miktar,
            COALESCE(hiz.tutar,0)::numeric AS hizmet_tutar
       FROM maintenance_orders o
       LEFT JOIN mnt_equipment eq ON eq.id = o.equipment_id
       LEFT JOIN LATERAL (
         SELECT SUM(work_hours) AS saat, SUM(line_total) AS tutar FROM mnt_order_labor WHERE order_id = o.id
       ) isc ON TRUE
       LEFT JOIN LATERAL (
         SELECT SUM(quantity) AS tutar FROM mnt_order_parts WHERE order_id = o.id
       ) prc ON TRUE
       LEFT JOIN LATERAL (
         SELECT SUM(line_total) AS tutar FROM mnt_order_services WHERE order_id = o.id
       ) hiz ON TRUE
      WHERE 1=1 ${firma}
      ORDER BY o.order_no
      ${c.limitSql()}`,
    p,
  );
  return r.rows;
}

async function gecikenPeriyodik(pool, c) {
  const tarih = asOf(c);
  const p = [tarih];
  const firma = firmaAnd(c, 'p.company_id', p);
  const r = await pool.query(
    `SELECT p.plan_no, eq.equipment_code, eq.equipment_name, p.next_order_date, p.last_order_date,
            ($1::date - p.next_order_date)::int AS gecikme_gun, p.is_active
       FROM mnt_periodic_plans p
       LEFT JOIN mnt_equipment eq ON eq.id = p.equipment_id
      WHERE p.is_active IS DISTINCT FROM FALSE
        AND p.next_order_date < $1::date
        ${firma}
      ORDER BY p.next_order_date
      ${c.limitSql()}`,
    p,
  );
  return r.rows;
}

module.exports = {
  kaliteRet, capaYas, kalibrasyonVade, tedarikciKalite,
  kadro, girisCikis, devamsizlik, izinKullanim, bordroIcmal, kidemYuku,
  crmHuni, crmKazanilan, crmFaaliyetGecikme,
  ebelgeOzet, ebelgeHata, gelenEbelge, yonetimPano, projeMaliyet, bakimMaliyet, gecikenPeriyodik,
};
