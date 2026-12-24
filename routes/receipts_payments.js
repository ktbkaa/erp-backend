const express = require('express');
const router = express.Router();
const pool = require('../db');
const { withTransaction } = require('../src/utils/withTransaction');
const { nextDocumentNo } = require('../src/utils/belgeNo');
const { resolveDocumentRate } = require('../src/services/kurService');
const { onaylaTahsilat, iptalTahsilat } = require('../src/services/tahsilatService');
const { reqUserCode } = require('../src/utils/yetki');
const { companyIdFromReq, andPartnerCompany } = require('../src/utils/firmaScope');
const { assertPutDurumSabit } = require('../src/utils/putDurum');

async function fetchById(id) {
  const r = await pool.query(
    `
    SELECT t.*, c.partner_code, c.partner_name
    FROM receipts_payments t
    JOIN partners c ON c.id = t.partner_id
    WHERE t.id = $1
    `,
    [id]
  );
  return r.rows[0] || null;
}

router.get('/', async (req, res, next) => {
  try {
    const where = [];
    const params = [];
    if (req.query.partner_id) {
      params.push(Number(req.query.partner_id));
      where.push(`t.partner_id = $${params.length}`);
    }
    if (req.query.type) {
      params.push(req.query.type);
      where.push(`t.type = $${params.length}`);
    }
    const firmaId = companyIdFromReq(req);
    const companyClause = andPartnerCompany('c', firmaId, params);
    if (companyClause) where.push(companyClause.replace(/^\s*AND\s+/i, ''));
    const sql = `
      SELECT t.*, c.partner_code, c.partner_name
      FROM receipts_payments t
      JOIN partners c ON c.id = t.partner_id
      ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
      ORDER BY t.id DESC
    `;
    const r = await pool.query(sql, params);
    res.json(r.rows);
  } catch (err) {
    next(err);
  }
});

router.get('/:id', async (req, res, next) => {
  try {
    const row = await fetchById(req.params.id);
    if (!row) return res.status(404).json({ hata: 'Kayıt bulunamadı.' });
    res.json(row);
  } catch (err) {
    next(err);
  }
});

router.post('/', async (req, res, next) => {
  try {
    const { type, partner_id, amount, currency_code, payment_method, invoice_id, description, document_date } = req.body || {};
    const status = 'Taslak';
    const girilenKur = req.body?.exchange_rate;
    if (!type || !['Tahsilat', 'Odeme'].includes(type)) {
      return res.status(400).json({ hata: 'type Tahsilat veya Odeme olmalı.' });
    }
    if (!partner_id || amount == null) {
      return res.status(400).json({ hata: 'partner_id ve tutar zorunlu.' });
    }
    const method = String(payment_method || '');
    if (method === 'Nakit' && req.body.cash_account_code === '') {
      return res.status(400).json({ hata: 'Nakit işlemde cash_account_code zorunludur.', kod: 'KASA_ZORUNLU' });
    }
    if (method === 'Havale' && req.body.bank_account_code === '') {
      return res.status(400).json({ hata: 'Havale işleminde bank_account_code zorunludur.', kod: 'BANKA_ZORUNLU' });
    }
    if ((method === 'Cek' || method === 'Çek') && (req.body.cheque_no === '' || req.body.due_date === '')) {
      return res.status(400).json({ hata: 'Çek işleminde cheque_no ve due_date zorunludur.', kod: 'CEK_ZORUNLU' });
    }
    const id = await withTransaction(pool, async (client) => {
      const seri = type === 'Tahsilat' ? 'TAHSILAT' : 'ODEME';
      const no = await nextDocumentNo(client, seri);
      const kur = await resolveDocumentRate(client, {
        currency: currency_code, entered: girilenKur, date: document_date || new Date(),
        rateType: type === 'Tahsilat' ? 'TCMB-ALIS' : 'TCMB-SATIS',
      });
      const r = await client.query(
        `
        INSERT INTO receipts_payments
          (document_no, type, partner_id, amount, currency_code, payment_method, invoice_id, status, description, document_date, exchange_rate,
           cash_account_code, bank_account_code, company_id, cheque_no, due_date)
        VALUES ($1,$2,$3,$4,COALESCE($5,'TRY'),COALESCE($6,'Nakit'),$7,$8,$9,COALESCE($10,CURRENT_DATE),$11,$12,$13,$14,$15,$16)
        RETURNING id
        `,
        [no, type, partner_id, Number(amount), currency_code, payment_method, invoice_id || null, status, description || null, document_date || null, kur.rate,
          req.body.cash_account_code || null, req.body.bank_account_code || null, companyIdFromReq(req) || req.body.company_id || null,
          req.body.cheque_no || null, req.body.due_date || null]
      );
      const newId = r.rows[0].id;
      if (invoice_id) {
        const fat = await client.query(`SELECT invoice_date FROM invoices WHERE id=$1`, [invoice_id]);
        const faturaTarih = fat.rows[0]?.invoice_date;
        const belgeTarih = document_date || new Date().toISOString().slice(0, 10);
        if (faturaTarih && String(belgeTarih).slice(0, 10) < String(faturaTarih).slice(0, 10)) {
          throw Object.assign(new Error('Tahsilat/ödeme tarihi fatura tarihinden önce olamaz.'), { status: 400, code: 'TARIH_FATURADAN_ONCE' });
        }
      }
      const allocs = Array.isArray(req.body.allocations) ? req.body.allocations : [];
      for (const a of allocs) {
        if (!a.invoice_id || !(Number(a.allocated_amount) > 0)) continue;
        await client.query(
          `INSERT INTO payment_allocations (receipt_payment_id, invoice_id, allocated_amount) VALUES ($1,$2,$3)`,
          [newId, a.invoice_id, Number(a.allocated_amount)],
        );
        await client.query(
          `INSERT INTO receipt_payment_allocations (receipt_payment_id, invoice_id, allocated_amount, currency_code, exchange_rate)
           VALUES ($1,$2,$3,$4,$5)`,
          [newId, a.invoice_id, Number(a.allocated_amount), currency_code || 'TRY', kur.rate],
        );
      }
      if (!allocs.length && invoice_id) {
        await client.query(
          `INSERT INTO payment_allocations (receipt_payment_id, invoice_id, allocated_amount) VALUES ($1,$2,$3)`,
          [newId, invoice_id, Number(amount)],
        );
        await client.query(
          `INSERT INTO receipt_payment_allocations (receipt_payment_id, invoice_id, allocated_amount, currency_code, exchange_rate)
           VALUES ($1,$2,$3,$4,$5)`,
          [newId, invoice_id, Number(amount), currency_code || 'TRY', kur.rate],
        );
      }
      return newId;
    });
    res.status(201).json(await fetchById(id));
  } catch (err) {
    if (err.status) return res.status(err.status).json({ hata: err.message, kod: err.code || null });
    next(err);
  }
});

router.post('/:id/onayla', async (req, res, next) => {
  try {
    const row = await fetchById(req.params.id);
    if (!row) return res.status(404).json({ hata: 'Kayıt bulunamadı.' });
    if (row.status === 'Onayli') return res.json(row);
    await withTransaction(pool, async (client) => {
      const kur = await resolveDocumentRate(client, {
        currency: row.currency_code, entered: row.exchange_rate, date: row.document_date || new Date(),
        rateType: row.type === 'Tahsilat' ? 'TCMB-ALIS' : 'TCMB-SATIS',
      });
      await client.query(
        `UPDATE receipts_payments SET exchange_rate=$2, company_id=COALESCE(company_id, $3) WHERE id=$1`,
        [row.id, kur.rate, companyIdFromReq(req) || null]
      );
      const guncel = (await client.query(`SELECT * FROM receipts_payments WHERE id=$1 FOR UPDATE`, [row.id])).rows[0];
      await onaylaTahsilat(client, guncel, {
        allocations: Array.isArray(req.body?.allocations) ? req.body.allocations : [],
        kullaniciKodu: reqUserCode(req),
      });
    });
    res.json(await fetchById(row.id));
  } catch (err) {
    if (err.status) return res.status(err.status).json({ hata: err.message, kod: err.code, detay: err.detay });
    next(err);
  }
});

router.post('/:id/iptal', async (req, res, next) => {
  try {
    const row = await fetchById(req.params.id);
    if (!row) return res.status(404).json({ hata: 'Kayıt bulunamadı.' });
    await withTransaction(pool, async (client) => {
      const guncel = (await client.query(`SELECT * FROM receipts_payments WHERE id=$1 FOR UPDATE`, [row.id])).rows[0];
      await iptalTahsilat(client, guncel, { kullaniciKodu: reqUserCode(req) });
    });
    res.json(await fetchById(row.id));
  } catch (err) {
    if (err.status) return res.status(err.status).json({ hata: err.message, kod: err.code, detay: err.detay });
    next(err);
  }
});

router.put('/:id', async (req, res, next) => {
  try {
    const mevcut = await fetchById(req.params.id);
    if (!mevcut) return res.status(404).json({ hata: 'Kayıt bulunamadı.' });
    if (mevcut.status === 'Onayli' || mevcut.status === 'Iptal') {
      return res.status(409).json({ hata: 'Onaylı tahsilat/ödeme düzeltilemez. İptal edip yeniden oluşturun.' });
    }
    const b = req.body || {};
    assertPutDurumSabit(mevcut.status, b);
    if (b.type && !['Tahsilat', 'Odeme'].includes(b.type)) {
      return res.status(400).json({ hata: 'type Tahsilat veya Odeme olmalı.' });
    }
    await pool.query(
      `UPDATE receipts_payments SET
         type = COALESCE($2, type),
         partner_id = COALESCE($3, partner_id),
         amount = COALESCE($4::numeric, amount),
         currency_code = COALESCE($5, currency_code),
         payment_method = COALESCE($6, payment_method),
         invoice_id = $7,
         status = COALESCE($8, status),
         description = $9,
         document_date = COALESCE($10::date, document_date),
         project_code = $11,
         plant_id = COALESCE($12, plant_id),
         cash_account_code = $13,
         bank_account_code = $14,
         cheque_no = $15,
         due_date = $16::date,
         exchange_rate = COALESCE($17::numeric, exchange_rate),
         updated_at = CURRENT_TIMESTAMP
       WHERE id = $1`,
      [
        req.params.id, b.type || null, b.partner_id || null,
        b.amount != null && b.amount !== '' ? Number(b.amount) : null,
        b.currency_code || null, b.payment_method || null, b.invoice_id || null,
        null, b.description || null, b.document_date || null,
        b.project_code || null, b.plant_id || null, b.cash_account_code || null,
        b.bank_account_code || null, b.cheque_no || null, b.due_date || null,
        b.exchange_rate != null && b.exchange_rate !== '' ? b.exchange_rate : null,
      ]
    );
    res.json(await fetchById(req.params.id));
  } catch (err) {
    next(err);
  }
});

router.delete('/:id', async (req, res, next) => {
  try {
    const mevcut = await fetchById(req.params.id);
    if (!mevcut) return res.status(404).json({ hata: 'Kayıt bulunamadı.' });
    if (mevcut.status === 'Onayli') {
      return res.status(409).json({ hata: 'Onaylı tahsilat/ödeme silinemez. İptal aksiyonunu kullanın.' });
    }
    const r = await pool.query(`DELETE FROM receipts_payments WHERE id=$1 RETURNING id`, [req.params.id]);
    if (!r.rows[0]) return res.status(404).json({ hata: 'Kayıt bulunamadı.' });
    res.json({ is_deleted: true, id: Number(req.params.id) });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
