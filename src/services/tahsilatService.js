/**
 * Tahsilat / ödeme onayı: fatura kapama, cari hareket, dengeli yevmiye.
 */
const { addPartnerLedgerEntry } = require('./cariHareketService');
const { createJournalEntry, fisTersKayit, resolveAccountId } = require('./muhasebeMotorService');
const { gerceklesenKurFarkiIsle } = require('./kurFarkiService');

function round2(n) {
  return Math.round((Number(n) || 0) * 100) / 100;
}

async function accountIdByCode(client, code, companyId) {
  if (!code) return null;
  const r = await client.query(
    `SELECT id FROM gl_accounts
     WHERE account_code = $1 AND (company_id = $2 OR company_id IS NULL OR $2 IS NULL)
     ORDER BY CASE WHEN company_id = $2 THEN 0 ELSE 1 END, id
     LIMIT 1`,
    [code, companyId || null],
  );
  if (r.rows[0]) return leafAccountId(client, r.rows[0].id);
  const found = await resolveAccountId(client, { account_code: code, country_code: 'TR' }).catch(() => null);
  return found;
}

async function leafAccountId(client, accountId) {
  if (!accountId) return null;
  const r = await client.query(`SELECT id, account_code, account_type FROM gl_accounts WHERE id=$1`, [accountId]);
  const row = r.rows[0];
  if (!row) return null;
  if (row.account_type === 'Dogrudan') return row.id;
  const leaf = await client.query(
    `SELECT id FROM gl_accounts
     WHERE account_type='Dogrudan' AND account_code LIKE $1 AND COALESCE(is_active, TRUE) = TRUE
     ORDER BY account_code LIMIT 1`,
    [`${row.account_code}%`],
  );
  return leaf.rows[0]?.id || null;
}

async function leafByPrefix(client, prefix, companyId) {
  const exact = await accountIdByCode(client, prefix, companyId);
  if (exact) return exact;
  const like = await client.query(
    `SELECT id FROM gl_accounts
     WHERE account_code LIKE $1 AND account_type='Dogrudan'
       AND ($2::int IS NULL OR company_id = $2 OR company_id IS NULL)
     ORDER BY account_code LIMIT 1`,
    [`${prefix}%`, companyId || null],
  );
  return like.rows[0]?.id || null;
}

async function cashOrBankAccount(client, row) {
  const companyId = row.company_id || null;
  if (row.bank_account_code) {
    const b = await client.query(
      `SELECT gl_account_id FROM fin_bank_accounts
       WHERE account_code = $1 AND ($2::int IS NULL OR company_id = $2 OR company_id IS NULL)
       ORDER BY id LIMIT 1`,
      [row.bank_account_code, companyId],
    );
    if (b.rows[0]?.gl_account_id) return leafAccountId(client, b.rows[0].gl_account_id);
  }
  if (row.cash_account_code) {
    const c = await client.query(
      `SELECT gl_account_id FROM fin_cash_accounts
       WHERE cash_code = $1 AND ($2::int IS NULL OR company_id = $2 OR company_id IS NULL)
       ORDER BY id LIMIT 1`,
      [row.cash_account_code, companyId],
    );
    if (c.rows[0]?.gl_account_id) return leafAccountId(client, c.rows[0].gl_account_id);
  }
  const method = String(row.payment_method || '');
  let fallback = '100';
  if (method === 'Havale' || row.bank_account_code) fallback = '102';
  else if (method === 'Cek' || method === 'Çek') fallback = row.type === 'Odeme' ? '103' : '101';
  else if (method === 'Nakit') fallback = '100';
  return leafByPrefix(client, fallback, companyId);
}

async function partnerAccount(client, row) {
  const p = await client.query(
    `SELECT gl_account_code FROM partner_company_params
     WHERE partner_id = $1 AND ($2::int IS NULL OR company_id = $2)
     ORDER BY id LIMIT 1`,
    [row.partner_id, row.company_id || null],
  );
  const code = p.rows[0]?.gl_account_code || (row.type === 'Odeme' ? '320' : '120');
  const id = await accountIdByCode(client, code, row.company_id);
  if (id) return id;
  return leafByPrefix(client, row.type === 'Odeme' ? '320' : '120', row.company_id);
}

async function allocationsFor(client, row, extra = []) {
  const savedNew = await client.query(
    `SELECT invoice_id, allocated_amount FROM receipt_payment_allocations WHERE receipt_payment_id=$1 ORDER BY id`,
    [row.id],
  );
  if (savedNew.rows.length) return savedNew.rows;
  const saved = await client.query(
    `SELECT invoice_id, allocated_amount FROM payment_allocations WHERE receipt_payment_id=$1 ORDER BY id`,
    [row.id],
  );
  if (saved.rows.length) return saved.rows;
  if (Array.isArray(extra) && extra.length) return extra;
  if (row.invoice_id) return [{ invoice_id: row.invoice_id, allocated_amount: Number(row.amount) }];
  return [];
}

async function applyAllocations(client, row, allocations, sign) {
  for (const a of allocations) {
    const inv = await client.query(`SELECT * FROM invoices WHERE id=$1 FOR UPDATE`, [a.invoice_id]);
    const fatura = inv.rows[0];
    if (!fatura) {
      const err = new Error('Fatura bulunamadı.');
      err.status = 404;
      throw err;
    }
    const tutar = round2(a.allocated_amount);
    const payable = Math.abs(round2(fatura.payable_amount || fatura.total_amount || 0));
    const paid = round2(fatura.paid_amount || 0);
    const remaining = fatura.remaining_amount != null ? round2(fatura.remaining_amount) : round2(payable - paid);
    if (sign > 0 && tutar > remaining + 0.009) {
      const err = new Error(`Tahsilat fatura kalan tutarını aşıyor (${fatura.invoice_no}, kalan ${remaining}).`);
      err.status = 409;
      err.code = 'FAZLA_ODEME';
      throw err;
    }
    const yeniPaid = round2(Math.max(0, paid + sign * tutar));
    const yeniKalan = round2(payable - yeniPaid);
    let durum = 'Odenmedi';
    if (yeniKalan <= 0.009 && yeniPaid > 0) durum = 'Odendi';
    else if (yeniPaid > 0.009) durum = 'Kismi';
    await client.query(
      `UPDATE invoices SET paid_amount=$2, remaining_amount=$3, payment_status=$4 WHERE id=$1`,
      [fatura.id, yeniPaid, yeniKalan, durum],
    );
  }
}

async function postJournal(client, row, allocations, kur) {
  const nakit = await cashOrBankAccount(client, row);
  const cariHesap = await partnerAccount(client, row);
  if (!nakit || !cariHesap) {
    const err = new Error('Kasa/banka veya cari muhasebe hesabı bulunamadı.');
    err.status = 400;
    err.code = 'HESAP_ZORUNLU';
    throw err;
  }
  const rate = Number(kur) || 1;
  const tutarTry = round2(Number(row.amount) * rate);
  const tahsilat = row.type === 'Tahsilat';
  const lines = [];
  if (tahsilat) {
    lines.push({ account_id: nakit, debit: tutarTry, credit: 0, description: row.document_no });
  } else {
    lines.push({ account_id: cariHesap, debit: tutarTry, credit: 0, partner_id: row.partner_id, description: row.document_no });
  }

  let cariTry = tutarTry;
  if (allocations.length) {
    cariTry = 0;
    for (const a of allocations) {
      const inv = (await client.query(`SELECT exchange_rate, currency_code, payable_amount FROM invoices WHERE id=$1`, [a.invoice_id])).rows[0];
      const faturaKur = Number(inv?.exchange_rate) || 1;
      cariTry += round2(Number(a.allocated_amount) * faturaKur);
    }
    cariTry = round2(cariTry);
  }
  const fark = round2(tutarTry - cariTry);
  if (tahsilat) {
    lines.push({ account_id: cariHesap, debit: 0, credit: cariTry || tutarTry, partner_id: row.partner_id, description: row.document_no });
    if (Math.abs(fark) >= 0.01 && allocations.length) {
      const kod = fark > 0 ? '646' : '656';
      const hesap = await leafByPrefix(client, kod, row.company_id);
      if (hesap && fark > 0) lines.push({ account_id: hesap, debit: 0, credit: Math.abs(fark), description: 'Kambiyo kârı' });
      if (hesap && fark < 0) lines.push({ account_id: hesap, debit: Math.abs(fark), credit: 0, description: 'Kambiyo zararı' });
    }
    lines.push({ account_id: nakit, debit: 0, credit: 0 });
  }
  const temiz = lines.filter((l) => round2(l.debit) > 0 || round2(l.credit) > 0);
  if (!tahsilat) {
    temiz.length = 0;
    temiz.push({ account_id: cariHesap, debit: cariTry || tutarTry, credit: 0, partner_id: row.partner_id, description: row.document_no });
    temiz.push({ account_id: nakit, debit: 0, credit: tutarTry, description: row.document_no });
    if (Math.abs(fark) >= 0.01 && allocations.length) {
      const kod = fark > 0 ? '656' : '646';
      const hesap = await leafByPrefix(client, kod, row.company_id);
      if (hesap && fark > 0) temiz.push({ account_id: hesap, debit: Math.abs(fark), credit: 0, description: 'Kambiyo zararı' });
      if (hesap && fark < 0) temiz.push({ account_id: hesap, debit: 0, credit: Math.abs(fark), description: 'Kambiyo kârı' });
    }
  }
  const borc = round2(temiz.reduce((s, l) => s + Number(l.debit || 0), 0));
  const alacak = round2(temiz.reduce((s, l) => s + Number(l.credit || 0), 0));
  if (Math.abs(borc - alacak) >= 0.01) {
    const farkSatir = round2(borc - alacak);
    const kod = farkSatir > 0 ? '646' : '656';
      const hesap = await leafByPrefix(client, kod, row.company_id);
    if (hesap) {
      if (farkSatir > 0) temiz.push({ account_id: hesap, debit: 0, credit: farkSatir });
      else temiz.push({ account_id: hesap, debit: Math.abs(farkSatir), credit: 0 });
    }
  }
  const fis = await createJournalEntry(client, {
    firmaId: row.company_id || null,
    belgeTarihi: row.document_date || null,
    description: `${row.type} ${row.document_no}`,
    paraBirimi: row.currency_code || 'TRY',
    exchange_rate: rate,
    lines: temiz,
    kaynakBelgeTipi: row.type === 'Tahsilat' ? 'TAHSILAT' : 'ODEME',
    kaynakBelgeId: row.id,
    kesinlestir: true,
  });
  await client.query(`UPDATE receipts_payments SET journal_entry_id=$2, gl_document_id=$2 WHERE id=$1`, [row.id, fis.id]);
  return fis;
}

async function onaylaTahsilat(client, row, { allocations = [], kullaniciKodu = null } = {}) {
  if (row.status === 'Onayli') return row;
  if (row.status === 'Iptal') {
    const err = new Error('İptal edilmiş tahsilat onaylanamaz.');
    err.status = 409;
    throw err;
  }
  const allocs = await allocationsFor(client, row, allocations);
  if (allocs.length && !row.invoice_id && allocs[0]?.invoice_id) {
    await client.query(`UPDATE receipts_payments SET invoice_id=$2 WHERE id=$1`, [row.id, allocs[0].invoice_id]);
    row.invoice_id = allocs[0].invoice_id;
  }
  for (const a of allocs) {
    const varMi = await client.query(
      `SELECT 1 FROM payment_allocations WHERE receipt_payment_id=$1 AND invoice_id=$2`,
      [row.id, a.invoice_id],
    );
    if (!varMi.rows[0]) {
      await client.query(
        `INSERT INTO payment_allocations (receipt_payment_id, invoice_id, allocated_amount) VALUES ($1,$2,$3)`,
        [row.id, a.invoice_id, round2(a.allocated_amount)],
      );
      await client.query(
        `INSERT INTO receipt_payment_allocations
          (receipt_payment_id, invoice_id, allocated_amount, currency_code, exchange_rate)
         VALUES ($1,$2,$3,$4,$5)`,
        [row.id, a.invoice_id, round2(a.allocated_amount), row.currency_code || 'TRY', row.exchange_rate || 1],
      );
    }
  }
  await applyAllocations(client, row, allocs, 1);
  await client.query(
    `UPDATE receipts_payments SET status='Onayli', approved_at=NOW(), approved_by=COALESCE($2, approved_by) WHERE id=$1`,
    [row.id, kullaniciKodu],
  );
  await addPartnerLedgerEntry(client, {
    cariId: row.partner_id,
    direction: row.type === 'Tahsilat' ? 'Alacak' : 'Borc',
    amount: Number(row.amount),
    paraBirimi: row.currency_code || 'TRY',
    exchange_rate: row.exchange_rate || 1,
    belgeTipi: row.type === 'Tahsilat' ? 'TAHSILAT' : 'ODEME',
    belgeId: row.id,
    description: row.description || `${row.type} ${row.document_no}`,
    hareketTarihi: row.document_date,
    companyId: row.company_id || null,
    createdBy: kullaniciKodu,
  });
  for (const a of allocs) {
    await gerceklesenKurFarkiIsle(client, {
      faturaId: a.invoice_id,
      belgeTipi: row.type === 'Tahsilat' ? 'TAHSILAT' : 'ODEME',
      belgeId: row.id,
      fcTutar: Number(a.allocated_amount),
      odemeKuru: row.exchange_rate || 1,
      tarih: row.document_date || new Date(),
      paraBirimi: row.currency_code || 'TRY',
      kullaniciKodu,
    });
  }
  await postJournal(client, row, allocs, row.exchange_rate || 1);
  return row;
}

async function iptalTahsilat(client, row, { kullaniciKodu = null } = {}) {
  if (row.status === 'Iptal') return row;
  if (row.status === 'Onayli') {
    const allocs = await allocationsFor(client, row);
    await applyAllocations(client, row, allocs, -1);
    await addPartnerLedgerEntry(client, {
      cariId: row.partner_id,
      direction: row.type === 'Tahsilat' ? 'Borc' : 'Alacak',
      amount: Number(row.amount),
      paraBirimi: row.currency_code || 'TRY',
      exchange_rate: row.exchange_rate || 1,
      belgeTipi: row.type === 'Tahsilat' ? 'TAHSILAT_IPTAL' : 'ODEME_IPTAL',
      belgeId: row.id,
      description: `İptal ← ${row.document_no}`,
      hareketTarihi: row.document_date,
      companyId: row.company_id || null,
      createdBy: kullaniciKodu,
    });
    if (row.journal_entry_id) {
      await fisTersKayit(client, row.journal_entry_id, {
        kullaniciKodu,
        description: `İptal ← ${row.document_no}`,
      });
    }
  }
  await client.query(`UPDATE receipts_payments SET status='Iptal' WHERE id=$1`, [row.id]);
  return row;
}

module.exports = { onaylaTahsilat, iptalTahsilat };
