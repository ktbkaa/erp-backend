const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const pool = require('../db');
const { matchInvoice } = require('../src/services/faturaEslestirmeService');
const { withTransaction } = require('../src/utils/withTransaction');
require('./helpers/testVeriTemizligi').kur();

describe('satınalma akış bütünlüğü', () => {
  let partnerId;
  let itemId;
  let invoiceId;
  let companyId;

  before(async () => {
    const firma = await pool.query(`SELECT id FROM companies ORDER BY id LIMIT 1`);
    companyId = firma.rows[0]?.id || null;
    const partner = await pool.query(
      `INSERT INTO partners (partner_code, partner_name, partner_type, company_id)
       VALUES ($1, 'SA Test Tedarikçi', 'Tedarikci', $2) RETURNING id`,
      [`SAT${Date.now()}`, companyId],
    );
    partnerId = partner.rows[0].id;
    const item = await pool.query(
      `SELECT id FROM items WHERE ($1::int IS NULL OR company_id = $1 OR company_id IS NULL) ORDER BY id LIMIT 1`,
      [companyId],
    );
    itemId = item.rows[0]?.id;
    if (!itemId) {
      const created = await pool.query(
        `INSERT INTO items (item_code, item_name, item_type, company_id)
         VALUES ($1, 'SA Test Stok', 'Hammadde', $2) RETURNING id`,
        [`SATI${Date.now()}`, companyId],
      );
      itemId = created.rows[0].id;
    }
  });

  after(async () => {
    if (invoiceId) {
      await pool.query(`DELETE FROM invoice_match_lines WHERE invoice_match_id IN (SELECT id FROM invoice_matches WHERE invoice_id=$1)`, [invoiceId]).catch(() => null);
      await pool.query(`DELETE FROM invoice_matches WHERE invoice_id=$1`, [invoiceId]).catch(() => null);
      await pool.query(`DELETE FROM invoice_lines WHERE invoice_id=$1`, [invoiceId]).catch(() => null);
      await pool.query(`DELETE FROM invoices WHERE id=$1`, [invoiceId]).catch(() => null);
    }
    if (partnerId) await pool.query(`DELETE FROM partners WHERE id=$1`, [partnerId]).catch(() => null);
    await pool.end();
  });

  it('alış iade faturası kategorisi IADE olur ve 3-way satır farkını kaydeder', async () => {
    const inv = await pool.query(
      `INSERT INTO invoices
        (invoice_no, partner_id, invoice_type, invoice_category, total_amount, net_amount, tax_amount, payable_amount, status, company_id, is_return)
       VALUES ($1,$2,'AlisIade','IADE',100,100,20,120,'Taslak',$3,TRUE)
       RETURNING id, invoice_category, invoice_type`,
      [`AFI${Date.now()}`, partnerId, companyId],
    );
    invoiceId = inv.rows[0].id;
    assert.equal(inv.rows[0].invoice_category, 'IADE');
    assert.equal(inv.rows[0].invoice_type, 'AlisIade');

    const alis = await pool.query(
      `INSERT INTO invoices
        (invoice_no, partner_id, invoice_type, invoice_category, total_amount, net_amount, tax_amount, payable_amount, status, company_id)
       VALUES ($1,$2,'Alis','ALIS',100,100,20,120,'Taslak',$3)
       RETURNING id`,
      [`AFX${Date.now()}`, partnerId, companyId],
    );
    const alisId = alis.rows[0].id;
    await pool.query(
      `INSERT INTO invoice_lines (invoice_id, item_id, quantity, unit_price, total_amount, goods_service_amount)
       VALUES ($1,$2,2,50,100,100)`,
      [alisId, itemId],
    );
    const match = await withTransaction(pool, (client) => matchInvoice(client, alisId));
    assert.equal(match.result, 'Bekliyor');
    const lines = await pool.query(`SELECT * FROM invoice_match_lines WHERE invoice_match_id=$1`, [match.id]);
    assert.equal(lines.rows.length, 1);
    await pool.query(`DELETE FROM invoice_match_lines WHERE invoice_match_id=$1`, [match.id]);
    await pool.query(`DELETE FROM invoice_matches WHERE invoice_id=$1`, [alisId]);
    await pool.query(`DELETE FROM invoice_lines WHERE invoice_id=$1`, [alisId]);
    await pool.query(`DELETE FROM invoices WHERE id=$1`, [alisId]);
  });

  it('alış iade kategori kısıtı IADE değerini kabul eder', async () => {
    const r = await pool.query(
      `SELECT invoice_category FROM invoices WHERE id=$1`,
      [invoiceId],
    );
    assert.equal(r.rows[0].invoice_category, 'IADE');
  });
});
