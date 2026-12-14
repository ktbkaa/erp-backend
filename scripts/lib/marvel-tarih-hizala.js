'use strict';

/**
 * MARVEL örnek verisi — belge tarihlerini simülasyon takvimine hizalar.
 *
 * Simülasyon belgeleri API üzerinden o anki gerçek zamanda yazar; tarihi bugünün tarihi olarak varsayılan alan
 * (movement_date, invoice_date, document_date ...) böylece tüm stok hareketleri ve faturalar tek güne düşer.
 * Bu yardımcı, bir simülasyon haftasının (döngünün) gerçek zaman penceresindeki kayıtları, döngünün simülasyon
 * tarih aralığına doğrusal olarak yayar. Belge sırası korunur: hareket, irsaliye, fatura, fiş ve cari kayıt
 * aynı kayma ile ilerler; vade gibi türev tarihler birlikte kayar.
 *
 * Yalnızca demo/örnek veri içindir; tetikleyicileri (belge kilidi, değiştirilemez olay günlüğü) atlamak için
 * oturumda session_replication_role=replica kullanır ve süper kullanıcı gerektirir. Üretimde çalıştırılmaz.
 */

const HEDEFLER = [
  { tablo: 'stock_movements', birincil: 'movement_date' },
  { tablo: 'journal_entries', birincil: 'document_date' },
  { tablo: 'partner_ledger_entries', birincil: 'movement_date' },
  { tablo: 'delivery_notes', birincil: 'delivery_date' },
  { tablo: 'goods_receipts', birincil: 'receipt_date' },
  { tablo: 'incoming_inspections', birincil: 'inspection_date' },
  { tablo: 'inventory_counts', birincil: 'count_date' },
  { tablo: 'invoices', birincil: 'invoice_date' },
  { tablo: 'production_receipts', birincil: 'receipt_date' },
  { tablo: 'purchase_requisitions', birincil: 'requisition_date' },
  { tablo: 'receipts_payments', birincil: 'document_date' },
  { tablo: 'shipment_orders', birincil: 'ship_date' },
  { tablo: 'transfer_orders', birincil: 'requisition_date' },
  { tablo: 'subcontract_orders', birincil: 'order_date' },
  { tablo: 'subcontract_receipts', birincil: 'receipt_date' },
  { tablo: 'subcontract_shipments', birincil: 'shipment_date' },
  { tablo: 'subcontract_consumptions', birincil: 'consumption_date' },
  { tablo: 'approval_records', birincil: 'start_date' },
  { tablo: 'qc_orders', birincil: null },
  { tablo: 'approval_audit_log', birincil: null },
  { tablo: 'production_orders', birincil: null, yalnizZaman: true },
  { tablo: 'production_order_operations', birincil: null, yalnizZaman: true },
  { tablo: 'production_order_components', birincil: null, yalnizZaman: true },
  { tablo: 'production_order_operation_components', birincil: null, yalnizZaman: true },
  { tablo: 'production_receipt_materials', birincil: null, yalnizZaman: true },
];

const SON_GUN = '2026-12-13';

async function tarihKolonlari(client, tablo) {
  const r = await client.query(
    `SELECT column_name, data_type FROM information_schema.columns
      WHERE table_schema='public' AND table_name=$1
        AND data_type IN ('date','timestamp with time zone','timestamp without time zone')`,
    [tablo],
  );
  return r.rows;
}

/**
 * Bir döngünün gerçek zaman penceresindeki kayıtları [simBas, simBit] aralığına yayar.
 * Hafta sonuna düşen günler pazartesiye alınır, SON_GUN aşılmaz.
 */
async function hizalaDonem(pool, firmaId, { t0, t1, simBas, simBit }) {
  const client = await pool.connect();
  const sonuc = {};
  try {
    await client.query("SET session_replication_role = 'replica'");
    const bit = simBit > SON_GUN ? SON_GUN : simBit;
    for (const h of HEDEFLER) {
      const kolonlar = await tarihKolonlari(client, h.tablo);
      if (!kolonlar.some((k) => k.column_name === 'created_at')) continue;
      const hasCompany = (await client.query(
        `SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name=$1 AND column_name='company_id'`,
        [h.tablo],
      )).rowCount > 0;
      const hasPk = (await client.query(
        `SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name=$1 AND column_name='id'`,
        [h.tablo],
      )).rowCount > 0;
      if (!hasCompany || !hasPk) continue;

      const kayar = kolonlar.filter((k) => !(h.yalnizZaman && k.data_type === 'date'));
      const setler = kayar.map((k) => {
        const c = `"${k.column_name}"`;
        const ileri = k.data_type === 'date'
          ? `${c} BETWEEN (w.cd - 1) AND (w.cd + 400)`
          : `${c}::date BETWEEN (w.cd - 1) AND (w.cd + 400)`;
        const artis = k.data_type === 'date' ? `${c} + w.delta` : `${c} + (w.delta * INTERVAL '1 day')`;
        return `${c} = CASE WHEN ${c} IS NOT NULL AND ${k.column_name === 'created_at' ? 'TRUE' : ileri} THEN ${artis} ELSE ${c} END`;
      });
      const birincilKosul = h.birincil ? `AND t."${h.birincil}" IS NOT NULL AND t."${h.birincil}"::date = t.created_at::date` : '';

      const sql = `
        WITH aday AS (
          SELECT t.id, t.created_at::date AS cd,
                 ($2::date + FLOOR(
                    GREATEST(0, LEAST(1, EXTRACT(EPOCH FROM (t.created_at - $3::timestamptz))
                      / NULLIF(EXTRACT(EPOCH FROM ($4::timestamptz - $3::timestamptz)), 0)))
                    * ($5::date - $2::date + 1)
                 )::int) AS hedef
            FROM "${h.tablo}" t
           WHERE t.company_id = $1 AND t.created_at >= $3::timestamptz AND t.created_at < $4::timestamptz
             ${birincilKosul}
        ), w AS (
          SELECT id, cd,
                 (CASE EXTRACT(DOW FROM LEAST(hedef, $5::date))
                    WHEN 6 THEN LEAST(hedef, $5::date) - 1 WHEN 0 THEN LEAST(hedef, $5::date) - 2
                    ELSE LEAST(hedef, $5::date) END - cd)::int AS delta
            FROM aday
        )
        UPDATE "${h.tablo}" t SET ${setler.join(', ')}
          FROM w WHERE t.id = w.id AND w.delta <> 0`;
      const r = await client.query(sql, [firmaId, simBas, t0, t1, bit]);
      if (r.rowCount) sonuc[h.tablo] = (sonuc[h.tablo] || 0) + r.rowCount;
    }
    await client.query(
      `UPDATE journal_entries j SET period_id = p.id
         FROM accounting_periods p
        WHERE j.company_id = $1 AND j.document_date BETWEEN p.start_date AND p.end_date
          AND (p.company_id = $1 OR p.company_id IS NULL) AND j.period_id IS DISTINCT FROM p.id`,
      [firmaId],
    );
  } finally {
    await client.query("SET session_replication_role = 'origin'").catch(() => null);
    client.release();
  }
  return sonuc;
}

/**
 * Tek bir faturanın muhasebe fişi ve cari kaydının tarihini fatura tarihine çeker (örnek veri tohumlaması).
 */
async function faturaTarihineCek(pool, faturaId) {
  const client = await pool.connect();
  try {
    await client.query("SET session_replication_role = 'replica'");
    const inv = (await client.query(
      `SELECT id, company_id, invoice_type, invoice_date, due_date, gl_document_id FROM invoices WHERE id=$1`, [faturaId],
    )).rows[0];
    if (!inv || !inv.invoice_date) return;
    const tip = `${inv.invoice_type.startsWith('Alis') ? 'ALIS' : 'SATIS'}${/Iade$/.test(inv.invoice_type) ? '_IADE' : ''}_FATURA`;
    await client.query(
      `UPDATE journal_entries SET document_date=$2::date,
              posted_at = $2::date + posted_at::time,
              period_id = COALESCE((SELECT p.id FROM accounting_periods p
                                     WHERE $2::date BETWEEN p.start_date AND p.end_date
                                       AND (p.company_id=$3 OR p.company_id IS NULL) LIMIT 1), period_id)
        WHERE id = $1`,
      [inv.gl_document_id, inv.invoice_date, inv.company_id],
    );
    await client.query(
      `UPDATE partner_ledger_entries SET movement_date=$3::date, due_date=COALESCE($4::date, due_date)
        WHERE company_id=$1 AND document_type=$5 AND document_id=$2`,
      [inv.company_id, inv.id, inv.invoice_date, inv.due_date, tip],
    );
  } finally {
    await client.query("SET session_replication_role = 'origin'").catch(() => null);
    client.release();
  }
}

module.exports = { hizalaDonem, faturaTarihineCek, HEDEFLER };
