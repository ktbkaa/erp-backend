/**
 * Cari yaşlandırma (AR/AP aging) — vade kovaları.
 * GET /finans-yaslandirma?yon=alacak|borc&company_id=&as_of=YYYY-MM-DD
 * Yalnızca açık bakiye (remaining_amount; yoksa ödenecek tutar) vade kovalarına girer; kapanmış faturalar hariçtir.
 * İade faturaları (SatisIade/AlisIade) alacak/borç bakiyesini azaltan (eksi) kalem olarak yer alır.
 */
const express = require('express');
const router = express.Router();
const pool = require('../db');
const { companyIdFromReq } = require('../src/utils/firmaScope');
const { sendRouteError } = require('../src/middleware/errorHandler');

router.get('/', async (req, res) => {
  try {
    const firmaId = companyIdFromReq(req) || Number(req.query.company_id) || null;
    const yon = String(req.query.yon || req.query.direction || 'alacak').toLowerCase();
    // alacak = müşteri (satış faturaları), borc = tedarikçi (alış)
    const alisMi = yon === 'borc' || yon === 'ap' || yon === 'tedarikci';
    const typeFilter = alisMi
      ? `(f.invoice_type ILIKE '%alis%' OR f.invoice_type ILIKE '%alış%')`
      : `(f.invoice_type ILIKE '%satis%' OR f.invoice_type ILIKE '%satış%' OR f.invoice_type ILIKE '%satis%')`;

    const asOfQ = String(req.query.as_of || req.query.tarih || '').slice(0, 10);
    const asOf = /^\d{4}-\d{2}-\d{2}$/.test(asOfQ) ? asOfQ : new Date().toISOString().slice(0, 10);
    const params = [asOf];
    let firmaSql = '';
    if (firmaId) {
      params.push(firmaId);
      firmaSql = ` AND f.company_id = $${params.length}`;
    }

    const sql = `
      WITH open_inv AS (
        SELECT
          f.id,
          f.invoice_no,
          f.partner_id,
          c.partner_code,
          c.partner_name,
          f.invoice_date,
          COALESCE(f.due_date, f.invoice_date + INTERVAL '30 days')::date AS due_date,
          (CASE WHEN f.invoice_type ILIKE '%iade%' THEN -1 ELSE 1 END
            * COALESCE(f.remaining_amount, f.payable_amount, f.total_amount, f.net_amount, 0) * COALESCE(NULLIF(f.exchange_rate, 0), 1))::numeric AS amount,
          GREATEST(
            $1::date - COALESCE(f.due_date, f.invoice_date + INTERVAL '30 days')::date,
            0
          )::int AS days_overdue
        FROM invoices f
        JOIN partners c ON c.id = f.partner_id
        WHERE COALESCE(f.status,'') NOT IN ('Iptal', 'İptal', 'Taslak')
          AND ${typeFilter}
          AND COALESCE(f.remaining_amount, f.payable_amount, f.total_amount, 0) > 0.004
          AND f.invoice_date <= $1::date
          ${firmaSql}
      )
      SELECT
        partner_id,
        partner_code,
        partner_name,
        COUNT(*)::int AS fatura_sayisi,
        SUM(amount)::numeric AS toplam,
        SUM(CASE WHEN days_overdue = 0 THEN amount ELSE 0 END)::numeric AS vadesi_gelmemis,
        SUM(CASE WHEN days_overdue BETWEEN 1 AND 30 THEN amount ELSE 0 END)::numeric AS d_1_30,
        SUM(CASE WHEN days_overdue BETWEEN 31 AND 60 THEN amount ELSE 0 END)::numeric AS d_31_60,
        SUM(CASE WHEN days_overdue BETWEEN 61 AND 90 THEN amount ELSE 0 END)::numeric AS d_61_90,
        SUM(CASE WHEN days_overdue > 90 THEN amount ELSE 0 END)::numeric AS d_90_plus
      FROM open_inv
      GROUP BY partner_id, partner_code, partner_name
      ORDER BY toplam DESC
    `;
    const r = await pool.query(sql, params);
    const detay = String(req.query.detay || '') === '1' || String(req.query.gorunum || '') === 'fatura';
    if (detay) {
      const d = await pool.query(
        `
        SELECT f.id, f.invoice_no, f.partner_id, c.partner_code, c.partner_name,
               f.invoice_date, f.due_date, f.currency_code, f.payment_status,
               COALESCE(f.due_date, f.invoice_date + INTERVAL '30 days')::date AS vade_kullanilan,
               (CASE WHEN f.invoice_type ILIKE '%iade%' THEN -1 ELSE 1 END
                 * COALESCE(f.remaining_amount, f.payable_amount, f.total_amount, f.net_amount, 0)
                 * COALESCE(NULLIF(f.exchange_rate, 0), 1))::numeric AS amount,
               GREATEST($1::date - COALESCE(f.due_date, f.invoice_date + INTERVAL '30 days')::date, 0)::int AS days_overdue
          FROM invoices f
          JOIN partners c ON c.id = f.partner_id
         WHERE COALESCE(f.status,'') NOT IN ('Iptal', 'İptal', 'Taslak')
           AND ${typeFilter}
           AND COALESCE(f.remaining_amount, f.payable_amount, f.total_amount, 0) > 0.004
           AND f.invoice_date <= $1::date
           ${firmaSql}
         ORDER BY c.partner_code, f.due_date NULLS LAST, f.invoice_no
        `,
        params,
      );
      return res.json({
        yon: alisMi ? 'borc' : 'alacak',
        company_id: firmaId,
        as_of: asOf,
        satirlar: d.rows.map((row) => ({
          ...row,
          yon: alisMi ? 'borc' : 'alacak',
          kova: row.days_overdue === 0 ? 'vadesi_gelmemis'
            : row.days_overdue <= 30 ? 'd_1_30'
              : row.days_overdue <= 60 ? 'd_31_60'
                : row.days_overdue <= 90 ? 'd_61_90' : 'd_90_plus',
        })),
      });
    }
    res.json({
      yon: alisMi ? 'borc' : 'alacak',
      company_id: firmaId,
      as_of: asOf,
      satirlar: r.rows.map((row) => ({ ...row, yon: alisMi ? 'borc' : 'alacak' })),
    });
  } catch (err) {
    sendRouteError(res, err);
  }
});

module.exports = router;
