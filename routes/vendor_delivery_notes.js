/**
 * Tedarikçi irsaliyeleri — mal kabul kaynağı.
 * Açık/kısmi delivery_notes seçilebilir; tamamen işlenenler listeden düşer.
 */
const express = require('express');
const router = express.Router();
const pool = require('../db');
const { companyIdFromReq } = require('../src/utils/firmaScope');
const { withTransaction } = require('../src/utils/withTransaction');
const { nextDocumentNo } = require('../src/utils/belgeNo');
const { sendRouteError } = require('../src/middleware/errorHandler');
const goodsReceipts = require('./goods_receipts');

async function assertPoRemaining(client, purchaseOrderId, satirlar, excludeDnId) {
  if (!purchaseOrderId) return;
  for (const s of satirlar || []) {
    if (!s.order_line_id || s.quantity == null) continue;
    const po = await client.query(
      `SELECT id, quantity, COALESCE(received_quantity,0) AS received_quantity
       FROM purchase_order_lines WHERE id=$1 AND purchase_order_id=$2`,
      [s.order_line_id, purchaseOrderId],
    );
    if (!po.rows[0]) {
      throw Object.assign(new Error(`Sipariş satırı yok: ${s.order_line_id}`), { status: 400, kod: 'SIPARIS_SATIR_YOK' });
    }
    const open = await client.query(
      `SELECT COALESCE(SUM(l.quantity - COALESCE(l.accepted_quantity,0)),0) AS q
       FROM vendor_delivery_note_lines l
       JOIN vendor_delivery_notes d ON d.id = l.delivery_note_id
       WHERE l.order_line_id=$1
         AND d.status IN ('Acik','Kismi','Taslak')
         AND ($2::int IS NULL OR d.id <> $2)`,
      [s.order_line_id, excludeDnId || null],
    );
    const kalan = Number(po.rows[0].quantity) - Number(po.rows[0].received_quantity) - Number(open.rows[0].q);
    if (Number(s.quantity) - kalan > 1e-9) {
      throw Object.assign(
        new Error(`İrsaliye miktarı sipariş kalanını aşıyor (satır ${s.order_line_id}, kalan ${kalan}).`),
        { status: 409, kod: 'FAZLA_IRSALIYE' },
      );
    }
  }
}

async function fetchById(id) {
  const t = await pool.query(
    `
    SELECT ti.*, c.partner_code, c.partner_name, sas.order_no
    FROM vendor_delivery_notes ti
    JOIN partners c ON c.id = ti.partner_id
    LEFT JOIN purchase_orders sas ON sas.id = ti.purchase_order_id
    WHERE ti.id = $1
    `,
    [id]
  );
  if (!t.rows[0]) return null;
  const satirlar = await pool.query(
    `
    SELECT s.*, st.item_code, st.item_name,
           COALESCE(NULLIF(s.uom_code, ''), st.uom_code) AS uom_code,
           (s.quantity - COALESCE(s.accepted_quantity,0)) AS remaining_quantity,
           s.accepted_quantity AS accepted_flag
    FROM vendor_delivery_note_lines s
    JOIN items st ON st.id = s.item_id
    WHERE s.delivery_note_id = $1
    ORDER BY s.id
    `,
    [id]
  );
  return { ...t.rows[0], satirlar: satirlar.rows };
}

router.get('/', async (req, res) => {
  try {
    const params = [];
    const where = [];
    const firmaId = companyIdFromReq(req);
    if (firmaId) {
      params.push(firmaId);
      where.push(`ti.company_id = $${params.length}`);
    }
    if (req.query.partner_id) {
      params.push(Number(req.query.partner_id));
      where.push(`ti.partner_id = $${params.length}`);
    }
    if (req.query.purchase_order_id) {
      params.push(Number(req.query.purchase_order_id));
      where.push(`ti.purchase_order_id = $${params.length}`);
    }
    // varsayılan: yalnızca işlenebilir (Acik/Kismi)
    if (req.query.acik !== '0' && req.query.hepsi !== '1') {
      where.push(`ti.status IN ('Acik','Kismi')`);
    }
    const sql = `
      SELECT ti.id FROM vendor_delivery_notes ti
      ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
      ORDER BY ti.id DESC`;
    const liste = await pool.query(sql, params);
    const result = [];
    for (const r of liste.rows) result.push(await fetchById(r.id));
    res.json(result);
  } catch (err) {
    if (err.code === '23503') {
                return res.status(409).json({
                    hata: 'Kayıt bağlı veriler nedeniyle silinemedi veya güncellenemedi. Önce ilişkili kayıtları kaldırın.',
                    kod: 'ERR-FK-23503',
                });
            }
    sendRouteError(res, err);
  }
});

router.get('/:id', async (req, res) => {
  try {
    const row = await fetchById(req.params.id);
    if (!row) return res.status(404).json({ hata: 'Tedarikçi irsaliyesi bulunamadı.' });
    const firmaId = companyIdFromReq(req);
    if (!require('../src/utils/firmaScope').kayitFirmaEslesir(firmaId, row.company_id)) {
      return res.status(404).json({ hata: 'Kayıt bulunamadı (firma kapsamı).', kod: 'FIRMA_KAPSAM' });
    }
    res.json(row);
  } catch (err) {
    if (err.code === '23503') {
                return res.status(409).json({
                    hata: 'Kayıt bağlı veriler nedeniyle silinemedi veya güncellenemedi. Önce ilişkili kayıtları kaldırın.',
                    kod: 'ERR-FK-23503',
                });
            }
    sendRouteError(res, err);
  }
});

router.post('/', async (req, res) => {
  try {
    const {
      partner_id, purchase_order_id, delivery_note_no, delivery_date, description, satirlar, plant_id,
    } = req.body;
    if (!partner_id) return res.status(400).json({ hata: 'partner_id zorunlu.' });
    if (!Array.isArray(satirlar) || !satirlar.length) {
      return res.status(400).json({ hata: 'satirlar zorunlu.' });
    }
    const firmaId = companyIdFromReq(req);
    const id = await withTransaction(pool, async (client) => {
      await assertPoRemaining(client, purchase_order_id, satirlar, null);
      let no = delivery_note_no;
      if (!no) no = await nextDocumentNo(client, 'TEDARIKCI_IRSALIYE');
      let plantId = plant_id || null;
      if (!plantId && purchase_order_id) {
        const po = await client.query(`SELECT plant_id FROM purchase_orders WHERE id=$1`, [purchase_order_id]);
        plantId = po.rows[0]?.plant_id || null;
      }
      if (!plantId && firmaId) {
        const p = await client.query(`SELECT id FROM plants WHERE company_id=$1 ORDER BY id LIMIT 1`, [firmaId]);
        plantId = p.rows[0]?.id || null;
      }
      const baslik = await client.query(
        `INSERT INTO vendor_delivery_notes
          (delivery_note_no, company_id, plant_id, partner_id, purchase_order_id, delivery_date, description, status)
         VALUES ($1,$2,$3,$4,$5,COALESCE($6,CURRENT_DATE),$7,'Acik') RETURNING id`,
        [no, firmaId, plantId, partner_id, purchase_order_id || null, delivery_date || null, description || null]
      );
      const docId = baslik.rows[0].id;
      let subtotal = 0;
      let taxAmount = 0;
      for (const s of satirlar) {
        if (!s.item_id || s.quantity == null) continue;
        if (!s.uom_code) {
          const uom = await client.query(`SELECT uom_code FROM items WHERE id=$1`, [s.item_id]);
          s.uom_code = uom.rows[0]?.uom_code || null;
        }
        const fiyat = Number(s.unit_price ?? 0);
        const miktar = Number(s.quantity || 0);
        const iskonto = Number(s.discount_rate ?? 0);
        const kdvOran = Number(s.vat_rate ?? 20);
        const net = miktar * fiyat * (1 - iskonto / 100);
        const kdvTutar = Math.round(net * kdvOran) / 100;
        subtotal += net;
        taxAmount += kdvTutar;
        await client.query(
          `INSERT INTO vendor_delivery_note_lines
            (delivery_note_id, order_line_id, item_id, quantity, uom_code, unit_price, line_description,
             vat_rate, discount_rate, vat_amount)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
          [
            docId, s.order_line_id || null, s.item_id, s.quantity,
            s.uom_code || null, s.unit_price ?? 0, s.line_description || null,
            kdvOran, iskonto, kdvTutar,
          ]
        );
      }
      await client.query(
        `UPDATE vendor_delivery_notes SET subtotal=$2, tax_amount=$3, grand_total=$4 WHERE id=$1`,
        [docId, subtotal, taxAmount, subtotal + taxAmount],
      );
      return docId;
    });
    res.status(201).json(await fetchById(id));
  } catch (err) {
    sendRouteError(res, err);
  }
});

router.put('/:id', async (req, res) => {
  try {
    const cur = await pool.query(`SELECT id, status FROM vendor_delivery_notes WHERE id=$1`, [req.params.id]);
    if (!cur.rows[0]) return res.status(404).json({ hata: 'Tedarikçi irsaliyesi bulunamadı.' });
    if (!['Acik', 'Taslak'].includes(String(cur.rows[0].status || 'Acik'))) {
      return res.status(409).json({ hata: `Bu durumda düzeltilemez (${cur.rows[0].status}).` });
    }
    const accepted = await pool.query(
      `SELECT 1 FROM vendor_delivery_note_lines
       WHERE delivery_note_id=$1 AND COALESCE(accepted_quantity,0) > 0 LIMIT 1`,
      [req.params.id]
    );
    if (accepted.rows[0]) {
      return res.status(409).json({ hata: 'Kısmen kabul edilmiş irsaliye düzeltilemez.' });
    }
    const { partner_id, purchase_order_id, delivery_date, description, satirlar, plant_id } = req.body || {};
    await withTransaction(pool, async (client) => {
      if (Array.isArray(satirlar)) {
        await assertPoRemaining(client, purchase_order_id || (await client.query(
          `SELECT purchase_order_id FROM vendor_delivery_notes WHERE id=$1`,
          [req.params.id],
        )).rows[0]?.purchase_order_id, satirlar, Number(req.params.id));
      }
      await client.query(
        `UPDATE vendor_delivery_notes SET
           partner_id = COALESCE($2, partner_id),
           purchase_order_id = COALESCE($3, purchase_order_id),
           delivery_date = COALESCE($4::date, delivery_date),
           description = $5,
           plant_id = COALESCE($6, plant_id)
         WHERE id = $1`,
        [req.params.id, partner_id || null, purchase_order_id || null, delivery_date || null,
          description || null, plant_id || null]
      );
      if (Array.isArray(satirlar)) {
        if (!satirlar.length) throw Object.assign(new Error('satirlar zorunlu.'), { status: 400 });
        await client.query(`DELETE FROM vendor_delivery_note_lines WHERE delivery_note_id=$1`, [req.params.id]);
        let subtotal = 0;
        let taxAmount = 0;
        for (const s of satirlar) {
          if (!s.item_id || s.quantity == null) continue;
          if (!s.uom_code) {
            const uom = await client.query(`SELECT uom_code FROM items WHERE id=$1`, [s.item_id]);
            s.uom_code = uom.rows[0]?.uom_code || null;
          }
          const fiyat = Number(s.unit_price ?? 0);
          const miktar = Number(s.quantity || 0);
          const iskonto = Number(s.discount_rate ?? 0);
          const kdvOran = Number(s.vat_rate ?? 20);
          const net = miktar * fiyat * (1 - iskonto / 100);
          const kdvTutar = Math.round(net * kdvOran) / 100;
          subtotal += net;
          taxAmount += kdvTutar;
          await client.query(
            `INSERT INTO vendor_delivery_note_lines
               (delivery_note_id, order_line_id, item_id, quantity, uom_code, unit_price, line_description,
                vat_rate, discount_rate, vat_amount)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
            [req.params.id, s.order_line_id || null, s.item_id, s.quantity,
              s.uom_code || null, s.unit_price ?? 0, s.line_description || null,
              kdvOran, iskonto, kdvTutar]
          );
        }
        await client.query(
          `UPDATE vendor_delivery_notes SET subtotal=$2, tax_amount=$3, grand_total=$4 WHERE id=$1`,
          [req.params.id, subtotal, taxAmount, subtotal + taxAmount],
        );
      }
    });
    res.json(await fetchById(req.params.id));
  } catch (err) {
    sendRouteError(res, err);
  }
});

router.post('/:id/mal-kabul', async (req, res) => {
  try {
    const row = await fetchById(req.params.id);
    if (!row) return res.status(404).json({ hata: 'Tedarikçi irsaliyesi bulunamadı.' });
    const firmaId = companyIdFromReq(req);
    if (!require('../src/utils/firmaScope').kayitFirmaEslesir(firmaId, row.company_id)) {
      return res.status(404).json({ hata: 'Kayıt bulunamadı (firma kapsamı).', kod: 'FIRMA_KAPSAM' });
    }
    if (!['Acik', 'Kismi'].includes(String(row.status || ''))) {
      return res.status(409).json({ hata: `Bu durumda mal kabul yapılamaz (${row.status}).`, kod: 'TED_IRS_KABUL_YOK' });
    }
    if (!row.purchase_order_id) {
      return res.status(400).json({ hata: 'Mal kabul için irsaliyede satınalma siparişi zorunlu.', kod: 'SIPARIS_ZORUNLU' });
    }
    const warehouseId = Number(req.body?.warehouse_id);
    if (!warehouseId) return res.status(400).json({ hata: 'warehouse_id zorunlu.', kod: 'DEPO_ZORUNLU' });
    const satirlar = (row.satirlar || [])
      .filter((s) => Number(s.remaining_quantity) > 1e-9)
      .map((s) => ({
        order_line_id: s.order_line_id || null,
        item_id: s.item_id,
        quantity: Number(s.remaining_quantity),
        unit_price: s.unit_price,
        uom_code: s.uom_code,
        vat_rate: s.vat_rate,
        discount_rate: s.discount_rate,
        line_description: s.line_description,
      }));
    if (!satirlar.length) {
      return res.status(409).json({ hata: 'İrsaliyede kabul edilecek kalan miktar yok.', kod: 'TED_IRS_KALAN_YOK' });
    }
    const acikTaslak = await pool.query(
      `SELECT id, receipt_no FROM goods_receipts
       WHERE vendor_delivery_note_id=$1 AND status='Taslak' AND item_movement_id IS NULL
       ORDER BY id LIMIT 1`,
      [row.id],
    );
    if (acikTaslak.rows[0]) {
      return res.status(409).json({
        hata: `Bu irsaliye için açık mal kabul taslağı var (${acikTaslak.rows[0].receipt_no}). Önce onu onaylayın veya silin.`,
        kod: 'MK_TASLAK_VAR',
        id: acikTaslak.rows[0].id,
      });
    }
    req.body = {
      purchase_order_id: row.purchase_order_id,
      warehouse_id: warehouseId,
      vendor_delivery_note_id: row.id,
      vendor_delivery_note_no: row.delivery_note_no,
      delivery_date: row.delivery_date,
      receipt_date: req.body?.receipt_date || null,
      description: req.body?.description || `İrsaliye ${row.delivery_note_no} mal kabul`,
      status: 'Taslak',
      satirlar,
    };
    return goodsReceipts.createGoodsReceipt(req, res);
  } catch (err) {
    sendRouteError(res, err);
  }
});

router.post('/:id/iptal', async (req, res) => {
  try {
    const cur = await pool.query(`SELECT id, status FROM vendor_delivery_notes WHERE id=$1`, [req.params.id]);
    if (!cur.rows[0]) return res.status(404).json({ hata: 'Tedarikçi irsaliyesi bulunamadı.' });
    if (!['Acik', 'Taslak', 'Kismi'].includes(String(cur.rows[0].status || 'Acik'))) {
      return res.status(409).json({ hata: `İrsaliye iptal edilemez (durum: ${cur.rows[0].status}).`, kod: 'TED_IRS_IPTAL_YOK' });
    }
    const accepted = await pool.query(
      `SELECT 1 FROM vendor_delivery_note_lines
       WHERE delivery_note_id=$1 AND COALESCE(accepted_quantity,0) > 0 LIMIT 1`,
      [req.params.id],
    );
    if (accepted.rows[0]) {
      return res.status(409).json({ hata: 'Kısmen kabul edilmiş irsaliye iptal edilemez; mal kabul iadesi kullanın.', kod: 'TED_IRS_KABUL' });
    }
    await pool.query(`UPDATE vendor_delivery_notes SET status='Iptal' WHERE id=$1`, [req.params.id]);
    res.json(await fetchById(req.params.id));
  } catch (err) {
    sendRouteError(res, err);
  }
});

router.delete('/:id', async (req, res) => {
  try {
    const cur = await pool.query(`SELECT id, status FROM vendor_delivery_notes WHERE id=$1`, [req.params.id]);
    if (!cur.rows[0]) return res.status(404).json({ hata: 'Tedarikçi irsaliyesi bulunamadı.' });
    if (cur.rows[0].status && !['Taslak', 'Iptal'].includes(cur.rows[0].status)) {
      return res.status(409).json({ hata: `Bu durumda silinemez (${cur.rows[0].status}).` });
    }
    await pool.query(`DELETE FROM vendor_delivery_note_lines WHERE delivery_note_id=$1`, [req.params.id]);
    await pool.query(`DELETE FROM vendor_delivery_notes WHERE id=$1`, [req.params.id]);
    res.json({ is_deleted: true, id: Number(req.params.id) });
  } catch (err) {
    if (err.code === '23503') {
      return res.status(409).json({ hata: 'Bağlı kayıtlar nedeniyle silinemedi.' });
    }
    sendRouteError(res, err);
  }
});

module.exports = router;
