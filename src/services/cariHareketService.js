const { nextDocumentNo } = require('../utils/belgeNo');
const { normCurrency, isBaseCurrency, resolveDocumentRate, round2, round6 } = require('./kurService');

/**
 * Cari hareket: amount = belge para birimi (döviz), amount_try = TRY karşılığı.
 * TRY harekette amount_try = amount, kur = 1.
 * Dövizli harekette kur girilmediyse kur tablosundan çözülür; çözülemezse KUR_YOK.
 * Kur farkı satırı: amount = 0, amountTry = TRY fark (yalnız TRY bakiyeyi etkiler).
 */
async function resolveLedgerCompanyId(client, { companyId, belgeTipi, belgeId, cariId }) {
  if (companyId) return Number(companyId);
  const tip = String(belgeTipi || '').toUpperCase();
  if (belgeId && tip.includes('FATURA')) {
    const r = await client.query(`SELECT company_id FROM invoices WHERE id=$1`, [belgeId]);
    if (r.rows[0]?.company_id) return Number(r.rows[0].company_id);
  }
  if (belgeId && (tip.includes('TAHSILAT') || tip.includes('ODEME') || tip === 'KUR_FARKI')) {
    const r = await client.query(
      `SELECT COALESCE(rp.company_id, p.company_id) AS company_id
       FROM receipts_payments rp
       LEFT JOIN partners p ON p.id = rp.partner_id
       WHERE rp.id=$1`,
      [belgeId],
    ).catch(() => ({ rows: [] }));
    if (r.rows[0]?.company_id) return Number(r.rows[0].company_id);
    const inv = await client.query(
      `SELECT i.company_id FROM exchange_difference_entries e
       JOIN invoices i ON i.id = e.invoice_id
       WHERE e.source_document_id=$1 LIMIT 1`,
      [belgeId],
    ).catch(() => ({ rows: [] }));
    if (inv.rows[0]?.company_id) return Number(inv.rows[0].company_id);
  }
  const p = await client.query(`SELECT company_id FROM partners WHERE id=$1`, [cariId]);
  if (p.rows[0]?.company_id) return Number(p.rows[0].company_id);
  const c = await client.query(`SELECT id FROM companies ORDER BY id LIMIT 1`);
  return c.rows[0]?.id || null;
}

async function addPartnerLedgerEntry(client, {
  cariId, direction, amount, paraBirimi = 'TRY', exchange_rate = 1,
  belgeTipi = null, belgeId = null, description = null, hareketTarihi = null,
  amountTry = null, dueDate = null, createdBy = null, companyId = null,
}) {
  if (!cariId || !direction || amount == null) {
    throw Object.assign(new Error('cariId, direction, amount zorunlu.'), { status: 400 });
  }
  const cur = normCurrency(paraBirimi);
  const tutar = Number(amount);
  let kur = 1;
  let tutarTry;
  if (isBaseCurrency(cur)) {
    tutarTry = amountTry != null ? round2(amountTry) : round2(tutar);
  } else if (amountTry != null && Number(exchange_rate) > 0) {
    kur = round6(exchange_rate);
    tutarTry = round2(amountTry);
  } else {
    const r = await resolveDocumentRate(client, {
      currency: cur, entered: exchange_rate, date: hareketTarihi,
    });
    kur = r.rate;
    tutarTry = amountTry != null ? round2(amountTry) : round2(tutar * kur);
  }
  const no = await nextDocumentNo(client, 'CARI_HAREKET');
  const firmaId = await resolveLedgerCompanyId(client, { companyId, belgeTipi, belgeId, cariId });
  const onceki = await client.query(
    `SELECT COALESCE(balance_after, 0) AS bakiye
     FROM partner_ledger_entries
     WHERE partner_id=$1 AND company_id=$2 AND COALESCE(currency_code,'TRY')=$3
     ORDER BY movement_date DESC, id DESC
     LIMIT 1`,
    [cariId, firmaId, cur],
  );
  const isaret = direction === 'Borc' ? 1 : -1;
  const balanceAfter = round2(Number(onceki.rows[0]?.bakiye || 0) + isaret * Number(tutar));
  const r = await client.query(
    `INSERT INTO partner_ledger_entries
      (movement_no, partner_id, direction, amount, currency_code, exchange_rate, amount_try,
       document_type, document_id, description, movement_date, due_date, created_by, company_id, balance_after)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,COALESCE($11,CURRENT_DATE),$12,$13,$14,$15) RETURNING *`,
    [no, cariId, direction, tutar, cur, kur, tutarTry, belgeTipi, belgeId, description,
      hareketTarihi, dueDate, createdBy, firmaId, balanceAfter]
  );
  return r.rows[0];
}

/**
 * Bakiye TRY cinsinden (debit/credit/bakiye) + para birimi bazlı döviz kırılımı.
 * TRY-only carilerde sonuç eski davranışla aynıdır.
 */
async function partnerBalance(pool, cariId, { companyId = null } = {}) {
  const params = [cariId];
  let firmaSql = '';
  if (companyId) {
    params.push(companyId);
    firmaSql = `AND company_id = $${params.length}`;
  }
  const r = await pool.query(
    `
    SELECT
      currency_code,
      COALESCE(SUM(CASE WHEN direction='Borc' THEN amount ELSE 0 END),0)::numeric AS debit_fc,
      COALESCE(SUM(CASE WHEN direction='Alacak' THEN amount ELSE 0 END),0)::numeric AS credit_fc,
      COALESCE(SUM(CASE WHEN direction='Borc'
        THEN COALESCE(amount_try, amount * COALESCE(NULLIF(exchange_rate,0),1)) ELSE 0 END),0)::numeric AS debit_try,
      COALESCE(SUM(CASE WHEN direction='Alacak'
        THEN COALESCE(amount_try, amount * COALESCE(NULLIF(exchange_rate,0),1)) ELSE 0 END),0)::numeric AS credit_try
    FROM partner_ledger_entries WHERE partner_id=$1 ${firmaSql}
    GROUP BY currency_code
    `,
    params
  );
  let debit = 0;
  let credit = 0;
  const doviz = [];
  for (const row of r.rows) {
    const dTry = Number(row.debit_try);
    const cTry = Number(row.credit_try);
    debit += dTry;
    credit += cTry;
    if (!isBaseCurrency(row.currency_code)) {
      doviz.push({
        currency_code: row.currency_code,
        debit: Number(row.debit_fc),
        credit: Number(row.credit_fc),
        bakiye: round2(Number(row.debit_fc) - Number(row.credit_fc)),
        bakiye_try: round2(dTry - cTry),
      });
    }
  }
  debit = round2(debit);
  credit = round2(credit);
  const bakiye = round2(debit - credit);
  return {
    debit, credit, bakiye,
    debit_try: debit, credit_try: credit, bakiye_try: bakiye,
    doviz,
  };
}

async function partnerStatement(pool, cariId, { baslangic = null, bitis = null, companyId = null } = {}) {
  const params = [cariId];
  const where = ['partner_id=$1'];
  if (companyId) {
    params.push(companyId);
    where.push(`company_id=$${params.length}`);
  }
  if (baslangic) {
    params.push(baslangic);
    where.push(`movement_date >= $${params.length}`);
  }
  if (bitis) {
    params.push(bitis);
    where.push(`movement_date <= $${params.length}`);
  }
  const hareketler = await pool.query(
    `SELECT * FROM partner_ledger_entries WHERE ${where.join(' AND ')} ORDER BY movement_date, id`,
    params
  );
  const ozet = await partnerBalance(pool, cariId, { companyId });
  return { ...ozet, hareketler: hareketler.rows };
}

module.exports = { addPartnerLedgerEntry, partnerBalance, partnerStatement };
