/**
 * 3-yönlü kontrol: alış faturası ↔ sipariş fiyatı ↔ mal kabul miktarı
 * Satır bazında fiyat ve miktar farkını kaydeder; tolerans içindeki fark Uyumlu sayılır.
 */
async function matchInvoice(client, faturaId) {
  const f = await client.query(`SELECT * FROM invoices WHERE id=$1`, [faturaId]);
  if (!f.rows[0]) throw Object.assign(new Error('Fatura bulunamadı.'), { status: 404 });
  const fatura = f.rows[0];
  if (!String(fatura.invoice_type || '').toLowerCase().includes('alis')) {
    throw Object.assign(new Error('3-way match yalnızca alış faturaları için.'), { status: 400 });
  }

  const kalemler = await client.query(
    `SELECT * FROM invoice_lines WHERE invoice_id=$1`,
    [faturaId],
  );

  let siparisId = fatura.purchase_order_id || fatura.sales_order_id || null;
  let malKabulId = fatura.goods_receipt_id || null;
  let fiyatFark = 0;
  let miktarFark = 0;
  const satirSonuc = [];

  let fiyatTol = 0;
  let miktarTol = 0;
  if (fatura.company_id) {
    const firma = await client.query(
      `SELECT three_way_price_tolerance_pct, three_way_qty_tolerance_pct FROM companies WHERE id=$1`,
      [fatura.company_id],
    );
    fiyatTol = Number(firma.rows[0]?.three_way_price_tolerance_pct) || 0;
    miktarTol = Number(firma.rows[0]?.three_way_qty_tolerance_pct) || 0;
  }

  const mkMap = new Map();
  let gkkTamam = false;
  if (malKabulId) {
    const mk = await client.query(`SELECT * FROM goods_receipts WHERE id=$1`, [malKabulId]);
    if (mk.rows[0]) siparisId = siparisId || mk.rows[0].purchase_order_id;
    const qc = await client.query(
      `SELECT status, item_id, accepted_quantity
       FROM qc_orders
       WHERE source_id = $1
         AND status IN ('Tamamlandi', 'Onayli', 'Kapali', 'Tamam', 'Kabul')`,
      [malKabulId],
    );
    gkkTamam = qc.rows.length > 0;
    if (gkkTamam) {
      for (const r of qc.rows) {
        mkMap.set(String(r.item_id), (mkMap.get(String(r.item_id)) || 0) + Number(r.accepted_quantity || 0));
      }
    } else {
      const mkSat = await client.query(
        `SELECT item_id, SUM(COALESCE(accepted_quantity, quantity))::numeric AS quantity
         FROM goods_receipt_lines WHERE receipt_id=$1 GROUP BY item_id`,
        [malKabulId],
      );
      for (const r of mkSat.rows) mkMap.set(String(r.item_id), Number(r.quantity));
    }
  }

  const fiyatMap = new Map();
  if (siparisId) {
    const ss = await client.query(
      `SELECT item_id, unit_price FROM purchase_order_lines WHERE purchase_order_id=$1`,
      [siparisId],
    );
    for (const r of ss.rows) fiyatMap.set(String(r.item_id), Number(r.unit_price));
  }

  for (const k of kalemler.rows) {
    const mkM = mkMap.has(String(k.item_id)) ? mkMap.get(String(k.item_id)) : null;
    const sf = fiyatMap.has(String(k.item_id)) ? fiyatMap.get(String(k.item_id)) : null;
    const miktarFarki = mkM == null ? 0 : Math.abs(Number(k.quantity) - mkM);
    const fiyatFarki = sf == null ? 0 : (Number(k.unit_price) - sf) * Number(k.quantity);
    const miktarLimit = mkM == null ? 0 : Math.abs(mkM) * (miktarTol / 100);
    const fiyatLimit = sf == null ? 0 : Math.abs(sf * Number(k.quantity)) * (fiyatTol / 100);
    const miktarAsimi = miktarFarki > Math.max(0.001, miktarLimit);
    const fiyatAsimi = Math.abs(fiyatFarki) > Math.max(0.01, fiyatLimit);
    miktarFark += miktarAsimi ? miktarFarki : 0;
    fiyatFark += fiyatAsimi ? fiyatFarki : 0;
    let satirDurum = 'Uyumlu';
    if (fiyatAsimi && miktarAsimi) satirDurum = 'Askida';
    else if (fiyatAsimi) satirDurum = 'FiyatFark';
    else if (miktarAsimi) satirDurum = 'MiktarFark';
    satirSonuc.push({
      invoice_line_id: k.id,
      item_id: k.item_id,
      invoice_quantity: Number(k.quantity),
      compared_quantity: mkM,
      quantity_variance: miktarFarki,
      invoice_unit_price: Number(k.unit_price),
      order_unit_price: sf,
      price_variance: fiyatFarki,
      result: satirDurum,
    });
  }

  let result = 'Uyumlu';
  if (Math.abs(fiyatFark) > 0.01 && miktarFark > 0.001) result = 'Askida';
  else if (Math.abs(fiyatFark) > 0.01) result = 'FiyatFark';
  else if (miktarFark > 0.001) result = 'MiktarFark';
  if (!siparisId && !malKabulId) result = 'Bekliyor';

  const mevcut = await client.query(`SELECT id FROM invoice_matches WHERE invoice_id=$1`, [faturaId]);
  let row;
  if (mevcut.rows[0]) {
    row = await client.query(
      `UPDATE invoice_matches
       SET purchase_order_id=$2, goods_receipt_id=$3, price_variance=$4, quantity_variance=$5, result=$6, description=$7
       WHERE id=$1 RETURNING *`,
      [
        mevcut.rows[0].id, siparisId, malKabulId, fiyatFark, miktarFark, result,
        `3-way: price_variance=${fiyatFark.toFixed(2)} quantity_variance=${miktarFark.toFixed(3)}`,
      ],
    );
    await client.query(`DELETE FROM invoice_match_lines WHERE invoice_match_id=$1`, [mevcut.rows[0].id]);
  } else {
    row = await client.query(
      `INSERT INTO invoice_matches
        (invoice_id, purchase_order_id, goods_receipt_id, price_variance, quantity_variance, result, description)
       VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
      [
        faturaId, siparisId, malKabulId, fiyatFark, miktarFark, result,
        `3-way: price_variance=${fiyatFark.toFixed(2)} quantity_variance=${miktarFark.toFixed(3)}`,
      ],
    );
  }
  for (const s of satirSonuc) {
    await client.query(
      `INSERT INTO invoice_match_lines
        (invoice_match_id, invoice_line_id, item_id, invoice_quantity, compared_quantity, quantity_variance,
         invoice_unit_price, order_unit_price, price_variance, result)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
      [
        row.rows[0].id, s.invoice_line_id, s.item_id, s.invoice_quantity, s.compared_quantity, s.quantity_variance,
        s.invoice_unit_price, s.order_unit_price, s.price_variance, s.result,
      ],
    );
  }
  return { ...row.rows[0], satirlar: satirSonuc, gkk_kabul_bazli: gkkTamam };
}

module.exports = { matchInvoice };
