const express = require('express');
const router = express.Router();
const pool = require('../db');
const { sinir, baslik } = require('../src/utils/listeSiniri');
const { companyIdFromReq } = require('../src/utils/firmaScope');
const { withTransaction } = require('../src/utils/withTransaction');
const { submitForApproval, assertManualStatusChange } = require('../src/services/onayKapisiService');
const { canRewriteLines } = require('../src/utils/lineGuard');
const { nextDocumentNo } = require('../src/utils/belgeNo');
const { isPartnerSupplier } = require('../src/utils/kodUretici');
const { calculateLine, belgelerToplam } = require('../src/utils/kalemHesap');
const { belgeGuncellemeKontrol, belgeDurumGecisi, belgeSil, belgeIptal, kilitHatasiYanit } = require('../src/services/belgeKilitService');
const { assertPutDurumSabit } = require('../src/utils/putDurum');
const { sendRouteError } = require('../src/middleware/errorHandler');

async function getOrder(id) {
  const s = await pool.query(`
    SELECT sas.*, c.partner_code, c.partner_name, t.requisition_no
    FROM purchase_orders sas
    JOIN partners c ON c.id = sas.partner_id
    LEFT JOIN purchase_requisitions t ON t.id = sas.requisition_id
    WHERE sas.id = $1
  `, [id]);
  if (!s.rows[0]) return null;
  const satirlar = await pool.query(`
    SELECT ss.*,
           COALESCE(ss.item_code, st.item_code) AS item_code,
           COALESCE(ss.item_name, st.item_name) AS item_name,
           (ss.quantity - ss.received_quantity) AS remaining_quantity
    FROM purchase_order_lines ss
    JOIN items st ON st.id = ss.item_id
    WHERE ss.purchase_order_id = $1
    ORDER BY COALESCE(ss.line_no, ss.id), ss.id
  `, [id]);
  return { ...s.rows[0], satirlar: satirlar.rows };
}

async function assertTedarikci(client, partner_id) {
  const cari = await client.query(
    'SELECT id, partner_code, partner_name, partner_type, is_active FROM partners WHERE id = $1',
    [partner_id]
  );
  if (!cari.rows[0]) throw new Error('Cari bulunamadı.');
  if (cari.rows[0].is_active === false) throw new Error('Cari pasif; satınalma yapılamaz.');
  if (!isPartnerSupplier(cari.rows[0].partner_type)) {
    throw new Error(
      `Satınalma siparişi yalnızca tedarikçiye açılır. Seçilen cari (${cari.rows[0].partner_code}) türü: ${cari.rows[0].partner_type}`
    );
  }
  return cari.rows[0];
}

async function applyAgreement(client, { partnerId, companyId, orderDate, satirlar, agreementId }) {
  const tarih = orderDate || new Date().toISOString().slice(0, 10);
  let bagli = agreementId || null;
  const sonuc = [];
  for (const s of satirlar || []) {
    const params = [partnerId, s.item_id, tarih];
    let sql = `
      SELECT a.id AS agreement_id, l.id AS line_id, l.unit_price, l.quantity, l.ordered_quantity
      FROM purchase_agreements a
      JOIN purchase_agreement_lines l ON l.agreement_id = a.id
      WHERE a.partner_id = $1 AND l.item_id = $2 AND a.status = 'Onayli'
        AND (a.start_date IS NULL OR a.start_date <= $3::date)
        AND (a.end_date IS NULL OR a.end_date >= $3::date)`;
    if (companyId) {
      params.push(companyId);
      sql += ` AND (a.company_id = $${params.length} OR a.company_id IS NULL)`;
    }
    if (agreementId) {
      params.push(agreementId);
      sql += ` AND a.id = $${params.length}`;
    }
    sql += ' ORDER BY a.id DESC LIMIT 1';
    const hit = (await client.query(sql, params)).rows[0];
    if (hit) {
      bagli = bagli || hit.agreement_id;
      const fiyat = Number(s.unit_price) > 0 ? Number(s.unit_price) : Number(hit.unit_price);
      sonuc.push({ ...s, unit_price: fiyat, agreement_line_id: hit.line_id });
    } else {
      sonuc.push(s);
    }
  }
  return { agreementId: bagli, satirlar: sonuc };
}

async function consumeAgreement(client, orderId) {
  const order = (await client.query(`SELECT * FROM purchase_orders WHERE id=$1`, [orderId])).rows[0];
  if (!order?.agreement_id) return;
  const lines = await client.query(`SELECT item_id, quantity FROM purchase_order_lines WHERE purchase_order_id=$1`, [orderId]);
  for (const line of lines.rows) {
    const agr = (await client.query(
      `SELECT id, quantity, ordered_quantity FROM purchase_agreement_lines
       WHERE agreement_id=$1 AND item_id=$2 FOR UPDATE`,
      [order.agreement_id, line.item_id],
    )).rows[0];
    if (!agr) continue;
    const sonraki = Number(agr.ordered_quantity || 0) + Number(line.quantity || 0);
    if (sonraki > Number(agr.quantity || 0) + 1e-9) {
      const err = new Error('Çerçeve anlaşma miktarı aşılıyor.');
      err.status = 409;
      err.code = 'ANLASMA_MIKTAR_ASILDI';
      throw err;
    }
    await client.query(
      `UPDATE purchase_agreement_lines
       SET ordered_quantity = $2, remaining_quantity = COALESCE(quantity, 0) - $2
       WHERE id = $1`,
      [agr.id, sonraki],
    );
  }
}

async function insertOrderLine(client, siparisId, s, sira, baslikKur) {
  const stok = await client.query(
    `SELECT id, uom_code, purchase_uom, item_code, item_name, default_vat_rate
     FROM items WHERE id=$1`,
    [s.item_id]
  );
  if (!stok.rows[0]) throw new Error(`Stok bulunamadı: ${s.item_id}`);
  const st = stok.rows[0];
  const exchange_rate = Number(s.exchange_rate ?? baslikKur ?? 1) || 1;
  const hes = calculateLine({
    quantity: s.quantity,
    unit_price: s.unit_price,
    discount_rate: s.discount_rate,
    discount_rate_2: s.discount_rate_2,
    discount_rate_3: s.discount_rate_3,
    vat_rate: s.vat_rate ?? st.default_vat_rate ?? 20,
    vat_mode: s.vat_mode || 'Haric',
    withholding_rate: s.withholding_rate,
    excise_rate: s.excise_rate,
    exchange_rate,
  });
  await client.query(
    `INSERT INTO purchase_order_lines (
        purchase_order_id, requisition_line_id, item_id, quantity, unit_price, uom_code,
        line_no, line_type, line_description, delivery_date, ship_date,
        discount_rate, discount_amount, discount_rate_2, discount_amount_2, discount_rate_3, discount_amount_3,
        vat_rate, vat_amount, vat_mode, amount_ex_tax, amount_ttc,
        withholding_code, withholding_rate, withholding_amount, excise_rate, excise_amount,
        currency_code, exchange_rate, rate_type, yp_unit_price, yp_amount,
        supplier_item_code, supplier_item_name, warehouse_id, project_code, region,
        reservation_type, reservation_link_no, item_code, item_name
     ) VALUES (
        $1,$2,$3,$4,$5,$6,
        $7,COALESCE($8,'S'),$9,$10,$11,
        $12,$13,$14,$15,$16,$17,
        $18,$19,$20,$21,$22,
        $23,$24,$25,$26,$27,
        $28,$29,$30,$31,$32,
        $33,$34,$35,$36,$37,
        $38,$39,$40,$41
     )`,
    [
      siparisId, s.requisition_line_id || null, s.item_id, s.quantity, Number(s.unit_price || 0),
      s.uom_code || st.purchase_uom || st.uom_code,
      sira, s.line_type || 'S', s.line_description || null, s.delivery_date || null, s.ship_date || null,
      hes.discount_rate, hes.discount_amount, hes.discount_rate_2, hes.discount_amount_2, hes.discount_rate_3, hes.discount_amount_3,
      hes.vat_rate, hes.vat_amount, hes.vat_mode, hes.amount_ex_tax, hes.amount_ttc,
      s.withholding_code || null, hes.withholding_rate, hes.withholding_amount, hes.excise_rate, hes.excise_amount,
      s.currency_code || null, exchange_rate, s.rate_type || null, hes.yp_unit_price, hes.yp_amount,
      s.supplier_item_code || null, s.supplier_item_name || null,
      s.warehouse_id || null, s.project_code || null, s.region || null,
      s.reservation_type || null, s.reservation_link_no || null,
      s.item_code || st.item_code, s.item_name || st.item_name,
    ]
  );
  return { ...hes, quantity: s.quantity, unit_price: Number(s.unit_price || 0) };
}

async function replaceOrderLines(client, siparisId, satirlar, baslikKur, baslikMeta = {}) {
  await client.query('DELETE FROM purchase_order_lines WHERE purchase_order_id=$1', [siparisId]);
  const hesapli = [];
  let sira = 1;
  const hdrPb = baslikMeta.currency_code || null;
  const hdrTip = baslikMeta.rate_type || null;
  for (const s of satirlar || []) {
    if (!s.item_id || s.quantity == null) continue;
    const h = await insertOrderLine(client, siparisId, {
      ...s,
      currency_code: hdrPb || s.currency_code || null,
      rate_type: hdrTip || s.rate_type || null,
      exchange_rate: baslikKur ?? s.exchange_rate ?? 1,
      // Tek depo = master (mal kabulde de master/sipariş deposu kullanılır)
      warehouse_id: baslikMeta.warehouse_id || s.warehouse_id || null,
    }, s.line_no || sira, baslikKur);
    hesapli.push(h);
    sira += 1;
  }
  const top = belgelerToplam(hesapli);
  await client.query(
    `UPDATE purchase_orders SET
        total_amount=$2, subtotal=$3, tax_amount=$4, grand_total=$5, discount_amount=$6
     WHERE id=$1`,
    [siparisId, top.total_amount, top.subtotal, top.tax_amount, top.grand_total, top.total_discount]
  );
  return top;
}

router.get('/', async (req, res) => {
  try {
    const firmaId = companyIdFromReq(req);
    const params = [];
    let sql = 'SELECT id, COUNT(*) OVER() AS _toplam FROM purchase_orders';
    if (firmaId) {
      params.push(firmaId);
      sql += ` WHERE company_id = $${params.length}`;
    }
    sql += ' ORDER BY id DESC' + sinir(req).tail;
    const liste = await pool.query(sql, params);
    const result = [];
    for (const r of liste.rows) result.push(await getOrder(r.id));
    baslik(res, liste.rows);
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
    const siparis = await getOrder(req.params.id);
    if (!siparis) return res.status(404).json({ hata: 'Satınalma siparişi bulunamadı.' });
    const { assertCompanyRecord } = require('../src/utils/firmaScope');
    const firmaId = companyIdFromReq(req);
    if (firmaId && !(await assertCompanyRecord(pool, 'purchase_orders', siparis.id, firmaId))) {
      return res.status(404).json({ hata: 'Satınalma siparişi bulunamadı (firma kapsamı).' });
    }
    res.json(siparis);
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
    const b = req.body || {};
    const { partner_id, satirlar } = b;
    if (!partner_id) return res.status(400).json({ hata: 'partner_id zorunlu.' });
    if (!Array.isArray(satirlar) || satirlar.length === 0) {
      return res.status(400).json({ hata: 'satirlar zorunlu.' });
    }
    const firmaId = b.company_id || companyIdFromReq(req) || null;

    const id = await withTransaction(pool, async (client) => {
      await assertTedarikci(client, partner_id);
      const no = await nextDocumentNo(client, 'SATINALMA_SIPARIS');
      const siparis = await client.query(
        `INSERT INTO purchase_orders
            (order_no, partner_id, plant_id, requisition_id, status, total_amount,
             company_id, currency_code, exchange_rate, rate_type, order_date, delivery_date, ship_date, warehouse_id,
             payment_term_code, payment_method, description, public_note, internal_note, project_code, region,
             supplier_order_no, delivery_term_code)
         VALUES ($1,$2,$3,$4,COALESCE($5,'Taslak'),0,
             $6,$7,COALESCE($8::numeric,1),$9,COALESCE($10::date,CURRENT_DATE),$11,$12,$13,
             $14,$15,$16,$17,$18,$19,$20,$21,$22) RETURNING id`,
        [
          no, partner_id, b.plant_id || null, b.requisition_id || null, b.status || 'Taslak',
          firmaId, b.currency_code || 'TRY', b.exchange_rate ?? 1, b.rate_type || null,
          b.order_date || null, b.delivery_date || null, b.ship_date || null, b.warehouse_id || null,
          b.payment_term_code || null, b.payment_method || null, b.description || null,
          b.public_note || null, b.internal_note || null, b.project_code || null, b.region || null,
          b.supplier_order_no || null, b.delivery_term_code || null,
        ]
      );
      const siparisId = siparis.rows[0].id;
      const anlasma = await applyAgreement(client, {
        partnerId: partner_id,
        companyId: firmaId,
        orderDate: b.order_date || null,
        satirlar,
        agreementId: b.agreement_id || null,
      });
      if (anlasma.agreementId) {
        await client.query(`UPDATE purchase_orders SET agreement_id=$2 WHERE id=$1`, [siparisId, anlasma.agreementId]);
      }
      await replaceOrderLines(client, siparisId, anlasma.satirlar, b.exchange_rate ?? 1, {
        currency_code: b.currency_code || 'TRY',
        rate_type: b.rate_type || null,
        warehouse_id: b.warehouse_id || null,
      });
      return siparisId;
    });

    res.status(201).json(await getOrder(id));
  } catch (err) {
    res.status(400).json({ hata: err.message });
  }
});

router.post('/talep-donustur', async (req, res) => {
  try {
    const { requisition_id, partner_id, birim_fiyatlar } = req.body;
    if (!requisition_id || !partner_id) {
      return res.status(400).json({ hata: 'requisition_id ve partner_id zorunlu.' });
    }

    const id = await withTransaction(pool, async (client) => {
      const talep = await client.query('SELECT * FROM purchase_requisitions WHERE id = $1 FOR UPDATE', [requisition_id]);
      if (!talep.rows[0]) throw new Error('Talep bulunamadı.');
      if (!['Acik', 'Onayli'].includes(talep.rows[0].status)) {
        throw new Error(`Talep dönüştürülemez. Durum: ${talep.rows[0].status}`);
      }
      const satirlar = await client.query(
        'SELECT * FROM purchase_requisition_lines WHERE requisition_id = $1 ORDER BY COALESCE(line_no, id)',
        [requisition_id]
      );
      if (satirlar.rows.length === 0) throw new Error('Talep satırı yok.');
      await assertTedarikci(client, partner_id);

      const no = await nextDocumentNo(client, 'SATINALMA_SIPARIS');
      const fiyatMap = birim_fiyatlar || {};
      const t = talep.rows[0];
      const firmaId = t.company_id || companyIdFromReq(req) || null;
      const siparis = await client.query(
        `INSERT INTO purchase_orders
            (order_no, partner_id, plant_id, requisition_id, status, total_amount, company_id,
             warehouse_id, project_code, region, currency_code, exchange_rate, rate_type, delivery_date)
         VALUES ($1,$2,$3,$4,'Onayli',0,$5,$6,$7,$8,COALESCE($9,'TRY'),COALESCE($10::numeric,1),$11,$12)
         RETURNING id`,
        [
          no, partner_id, t.plant_id, requisition_id, firmaId,
          t.warehouse_id || null, t.project_code || null, t.region || null,
          t.currency_code || 'TRY', t.exchange_rate ?? 1, t.rate_type || null, t.target_delivery_date || null,
        ]
      );
      const siparisId = siparis.rows[0].id;
      const mapped = satirlar.rows.map((sat) => ({
        ...sat,
        requisition_line_id: sat.id,
        unit_price: Number(
          fiyatMap[sat.item_id] ?? fiyatMap[String(sat.item_id)] ?? sat.estimated_unit_price ?? 0
        ),
        currency_code: t.currency_code || 'TRY',
        exchange_rate: t.exchange_rate ?? 1,
        rate_type: t.rate_type || null,
        warehouse_id: t.warehouse_id || null,
        project_code: sat.project_code || t.project_code,
        region: sat.region || t.region,
        delivery_date: sat.delivery_date || t.target_delivery_date,
      }));
      await replaceOrderLines(client, siparisId, mapped, t.exchange_rate ?? 1, {
        currency_code: t.currency_code || 'TRY',
        rate_type: t.rate_type || null,
        warehouse_id: t.warehouse_id || null,
      });
      await client.query(`UPDATE purchase_requisitions SET status = 'SipariseDonustu' WHERE id = $1`, [requisition_id]);
      return siparisId;
    });

    res.status(201).json(await getOrder(id));
  } catch (err) {
    res.status(400).json({ hata: err.message });
  }
});

router.put('/:id', async (req, res) => {
  try {
    const b = req.body || {};
    const allowed = ['Taslak', 'Onayli', 'KismiTeslim', 'Kapali', 'Iptal'];
    if (b.status && !allowed.includes(b.status)) {
      return res.status(400).json({ hata: `Geçersiz durum. İzin verilen: ${allowed.join(', ')}` });
    }

    const id = await withTransaction(pool, async (client) => {
      const mevcut = await client.query(
        'SELECT * FROM purchase_orders WHERE id=$1 FOR UPDATE',
        [req.params.id]
      );
      if (!mevcut.rows[0]) {
        const err = new Error('Sipariş bulunamadı.');
        err.status = 404;
        throw err;
      }
      assertPutDurumSabit(mevcut.rows[0].status, b);
      const kilit = await belgeGuncellemeKontrol(client, 'purchase_orders', Number(req.params.id), b, { req });
      if (kilit.uygulandi) return Number(req.params.id);
      if (b.partner_id) await assertTedarikci(client, b.partner_id);

      await client.query(
        `UPDATE purchase_orders SET
            status = COALESCE($2, status),
            partner_id = COALESCE($3, partner_id),
            plant_id = COALESCE($4, plant_id),
            requisition_id = COALESCE($5, requisition_id),
            company_id = COALESCE($6, company_id),
            currency_code = COALESCE($7, currency_code),
            exchange_rate = COALESCE($8, exchange_rate),
            rate_type = COALESCE($9, rate_type),
            order_date = COALESCE($10::date, order_date),
            delivery_date = COALESCE($11::date, delivery_date),
            ship_date = COALESCE($12::date, ship_date),
            warehouse_id = COALESCE($13, warehouse_id),
            payment_term_code = COALESCE($14, payment_term_code),
            payment_method = COALESCE($15, payment_method),
            description = COALESCE($16, description),
            public_note = COALESCE($17, public_note),
            internal_note = COALESCE($18, internal_note),
            project_code = COALESCE($19, project_code),
            region = COALESCE($20, region),
            supplier_order_no = COALESCE($21, supplier_order_no),
            delivery_term_code = COALESCE($22, delivery_term_code),
            updated_at = CURRENT_TIMESTAMP
         WHERE id = $1`,
        [
          req.params.id,
          null, b.partner_id || null, b.plant_id || null, b.requisition_id || null,
          b.company_id || null, b.currency_code || null, b.exchange_rate ?? null, b.rate_type || null,
          b.order_date || null, b.delivery_date || null, b.ship_date || null, b.warehouse_id || null,
          b.payment_term_code || null, b.payment_method || null, b.description ?? null,
          b.public_note ?? null, b.internal_note ?? null, b.project_code || null, b.region || null,
          b.supplier_order_no || null, b.delivery_term_code || null,
        ]
      );

      if (Array.isArray(b.satirlar) && await canRewriteLines(client, {
        lineTable: 'purchase_order_lines', fkCol: 'purchase_order_id', docId: Number(req.params.id),
        submitted: b.satirlar, orderBy: 'COALESCE(line_no, id), id', label: 'Siparişin',
      })) {
        const exchange_rate = b.exchange_rate ?? mevcut.rows[0].exchange_rate ?? 1;
        await replaceOrderLines(client, Number(req.params.id), b.satirlar, exchange_rate, {
          currency_code: b.currency_code || mevcut.rows[0].currency_code || 'TRY',
          rate_type: b.rate_type || mevcut.rows[0].rate_type || null,
          warehouse_id: b.warehouse_id || mevcut.rows[0].warehouse_id || null,
        });
      }
      return Number(req.params.id);
    });

    res.json(await getOrder(id));
  } catch (err) {
    if (kilitHatasiYanit(res, err, req)) return;
    if (err.code === '23503') {
                return res.status(409).json({
                    hata: 'Kayıt bağlı veriler nedeniyle silinemedi veya güncellenemedi. Önce ilişkili kayıtları kaldırın.',
                    kod: 'ERR-FK-23503',
                });
            }
    sendRouteError(res, err);
  }
});

router.post('/:id/onayla', async (req, res) => {
  try {
    const { startApproval } = require('../src/services/onayService');
    const { getUser, reqUserCode } = require('../src/utils/yetki');
    const kullanici = await getUser(pool, reqUserCode(req) || 'owner');

    const result = await withTransaction(pool, async (client) => {
      const kapi = await submitForApproval(client, {
        documentTypeCode: 'SATINALMA_SIPARIS',
        documentId: Number(req.params.id),
        user: kullanici,
        notes: req.body?.notes || null,
        fromStatuses: ['Taslak'],
      }).catch((err) => {
        if (err.status === 404) {
          err.status = 400;
          err.message = 'Sipariş onaylanamadı (bulunamadı veya durumu Taslak değil).';
        }
        throw err;
      });
      if (kapi.gated) return { id: Number(req.params.id), onayKayit: kapi.record, onayBekliyor: true };

      const upd = await client.query(
        `UPDATE purchase_orders SET status='Onayli', approved_at=CURRENT_TIMESTAMP
         WHERE id=$1 AND status='Taslak' RETURNING *`,
        [req.params.id]
      );
      if (!upd.rows[0]) {
        const err = new Error('Sipariş onaylanamadı (bulunamadı veya durumu Taslak değil).');
        err.status = 400;
        throw err;
      }
      const po = upd.rows[0];
      await consumeAgreement(client, po.id);
      let onayKayit = null;
      try {
        onayKayit = await startApproval(client, {
          company_id: po.company_id,
          plant_id: po.plant_id,
          screen_id: 'satin-alma-siparisleri',
          module_code: 'SATINALMA',
          document_id: po.id,
          document_no: po.order_no,
          document_summary: po.description || `SA sipariş ${po.order_no}`,
          amount: Number(po.total_amount) || 0,
          currency_code: po.currency_code || 'TRY',
          initiator_user_id: kullanici?.id || null,
          description: po.description || null,
        });
      } catch (onayErr) {
        // Rota yoksa belge yine Onayli kalır; rota varsa hata yukarı fırlar
        if (onayErr.status !== 400 || !/onay rotası bulunamadı/i.test(onayErr.message || '')) {
          throw onayErr;
        }
      }
      return { id: po.id, onayKayit };
    });

    const siparis = await getOrder(result.id);
    res.json({ ...siparis, onay_kayit: result.onayKayit || null, onay_bekliyor: Boolean(result.onayBekliyor) });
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

router.post('/:id/kapat', async (req, res) => {
  try {
    const sonuc = await withTransaction(pool, (client) => belgeDurumGecisi(client, 'purchase_orders', Number(req.params.id), 'Kapali', { req }));
    if (!sonuc) return res.status(404).json({ hata: 'Sipariş bulunamadı.' });
    res.json(await getOrder(req.params.id));
  } catch (err) {
    if (kilitHatasiYanit(res, err, req)) return;
    sendRouteError(res, err);
  }
});

/** POST /satin-alma-siparisleri/:id/iptal — silme yerine iptal */
router.post('/:id/iptal', async (req, res) => {
  try {
    const r = await withTransaction(pool, (client) => belgeIptal(client, 'purchase_orders', Number(req.params.id), {
      req, aciklama: req.body?.aciklama || req.body?.description || null,
    }));
    if (!r) return res.status(404).json({ hata: 'Sipariş bulunamadı.' });
    res.json(await getOrder(req.params.id));
  } catch (err) {
    if (kilitHatasiYanit(res, err, req)) return;
    sendRouteError(res, err);
  }
});

router.delete('/:id', async (req, res) => {
  try {
    const result = await withTransaction(pool, (client) => belgeSil(client, 'purchase_orders', Number(req.params.id), { req }));
    if (!result) return res.status(404).json({ hata: 'Sipariş bulunamadı.' });
    res.json({ is_deleted: true, id: Number(req.params.id) });
  } catch (err) {
    if (kilitHatasiYanit(res, err, req)) return;
    if (err.code === '23503') {
                return res.status(409).json({
                    hata: 'Kayıt bağlı veriler nedeniyle silinemedi veya güncellenemedi. Önce ilişkili kayıtları kaldırın.',
                    kod: 'ERR-FK-23503',
                });
            }
    sendRouteError(res, err);
  }
});

module.exports = router;
