const express = require('express');
const router = express.Router();
const pool = require('../db');
const { sinir, baslik } = require('../src/utils/listeSiniri');
const { companyIdFromReq } = require('../src/utils/firmaScope');
const { withTransaction } = require('../src/utils/withTransaction');
const { nextDocumentNo } = require('../src/utils/belgeNo');
const { assertPermission, reqUserCode } = require('../src/utils/yetki');
const { epostaKuyrugaAl, gonderBir } = require('../src/services/epostaService');
const { sendRouteError } = require('../src/middleware/errorHandler');
const { assertPutDurumSabit } = require('../src/utils/putDurum');

const TALEP_BASLIK_KEYS = [
  'plant_id', 'description', 'supplier_partner_id', 'company_id', 'status',
  'warehouse_id', 'project_code', 'region', 'target_delivery_date', 'requisition_date',
  'currency_code', 'exchange_rate', 'rate_type', 'internal_note',
];

function pick(body, keys) {
  const out = {};
  for (const k of keys) {
    if (body[k] !== undefined) out[k] = body[k];
  }
  return out;
}

async function getRequisition(id) {
  const t = await pool.query(
    `SELECT pr.*,
            c.partner_name AS supplier_name,
            c.partner_code AS supplier_code,
            mr.run_no AS source_mrp_no,
            COALESCE(u.user_code, u.username, pr.created_by_user_id::text) AS requested_by,
            (SELECT COALESCE(SUM(COALESCE(ts.quantity, 0) * COALESCE(ts.estimated_unit_price, 0)), 0)
               FROM purchase_requisition_lines ts WHERE ts.requisition_id = pr.id) AS estimated_amount
     FROM purchase_requisitions pr
     LEFT JOIN partners c ON c.id = pr.supplier_partner_id
     LEFT JOIN mrp_runs mr ON pr.source_document_type = 'MRP' AND mr.id = pr.source_document_id
     LEFT JOIN users u ON u.id = pr.created_by_user_id
     WHERE pr.id = $1`,
    [id],
  );
  if (!t.rows[0]) return null;
  const satirlar = await pool.query(`
    SELECT ts.*,
           COALESCE(ts.item_code, s.item_code) AS item_code,
           COALESCE(ts.item_name, s.item_name) AS item_name,
           s.uom_code AS stock_uom
    FROM purchase_requisition_lines ts
    JOIN items s ON s.id = ts.item_id
    WHERE ts.requisition_id = $1
    ORDER BY COALESCE(ts.line_no, ts.id), ts.id
  `, [id]);
  return { ...t.rows[0], satirlar: satirlar.rows };
}

async function insertRequisitionLine(client, talepId, s, sira) {
  const stok = await client.query(
    `SELECT id, uom_code, purchase_uom, item_code, item_name, default_vat_rate
     FROM items WHERE id = $1`,
    [s.item_id]
  );
  if (!stok.rows[0]) throw new Error(`Stok bulunamadı: ${s.item_id}`);
  const st = stok.rows[0];
  const vals = [
    talepId, s.item_id, s.quantity, s.uom_code || st.purchase_uom || st.uom_code, sira,
    s.line_type || 'S', s.line_description || null,
    s.delivery_date || null, s.warehouse_id || null, s.project_code || null, s.region || null,
    s.estimated_unit_price ?? s.unit_price ?? 0,
    s.currency_code || null, s.exchange_rate ?? null, s.rate_type || null,
    s.vat_rate ?? st.default_vat_rate ?? 20, s.vat_mode || 'Haric', s.discount_rate ?? 0,
    s.supplier_item_code || null, s.supplier_item_name || null,
    s.reservation_type || null, s.reservation_link_no || null,
    s.item_code || st.item_code, s.item_name || st.item_name,
  ];
  const existingId = s.id != null && s.id !== '' ? Number(s.id) : null;
  if (existingId && Number.isFinite(existingId)) {
    const upd = await client.query(
      `UPDATE purchase_requisition_lines SET
          item_id=$3, quantity=$4, uom_code=$5, line_no=$6,
          line_type=COALESCE($7,'S'), line_description=$8,
          delivery_date=$9, warehouse_id=$10, project_code=$11, region=$12,
          estimated_unit_price=COALESCE($13::numeric,0), currency_code=$14, exchange_rate=$15, rate_type=$16,
          vat_rate=COALESCE($17::numeric,20), vat_mode=COALESCE($18,'Haric'), discount_rate=COALESCE($19::numeric,0),
          supplier_item_code=$20, supplier_item_name=$21,
          reservation_type=$22, reservation_link_no=$23, item_code=$24, item_name=$25
       WHERE id=$1 AND requisition_id=$2
       RETURNING id`,
      [existingId, ...vals]
    );
    if (upd.rows[0]) return upd.rows[0].id;
  }
  const ins = await client.query(
    `INSERT INTO purchase_requisition_lines (
        requisition_id, item_id, quantity, uom_code, line_no, line_type, line_description,
        delivery_date, warehouse_id, project_code, region,
        estimated_unit_price, currency_code, exchange_rate, rate_type,
        vat_rate, vat_mode, discount_rate,
        supplier_item_code, supplier_item_name,
        reservation_type, reservation_link_no, item_code, item_name
     ) VALUES (
        $1,$2,$3,$4,$5,COALESCE($6,'S'),$7,
        $8,$9,$10,$11,
        COALESCE($12::numeric,0),$13,$14,$15,
        COALESCE($16::numeric,20),COALESCE($17,'Haric'),COALESCE($18::numeric,0),
        $19,$20,$21,$22,$23,$24
     ) RETURNING id`,
    vals
  );
  return ins.rows[0].id;
}

router.get('/', async (req, res) => {
  try {
    const params = [];
    let sql = 'SELECT id, COUNT(*) OVER() AS _toplam FROM purchase_requisitions';
    const firmaId = companyIdFromReq(req);
    if (firmaId) {
      params.push(firmaId);
      sql += ` WHERE company_id = $${params.length}`;
    }
    sql += ' ORDER BY id DESC' + sinir(req).tail;
    const liste = await pool.query(sql, params);
    const result = [];
    for (const r of liste.rows) result.push(await getRequisition(r.id));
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
    const talep = await getRequisition(req.params.id);
    if (!talep) return res.status(404).json({ hata: 'Talep bulunamadı.' });
    const firmaId = companyIdFromReq(req);
    if (!require('../src/utils/firmaScope').kayitFirmaEslesir(firmaId, talep.company_id)) {
      return res.status(404).json({ hata: 'Talep bulunamadı.', kod: 'FIRMA_KAPSAM' });
    }
    res.json(talep);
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
    const body = req.body || {};
    const { satirlar } = body;
    if (!Array.isArray(satirlar) || satirlar.length === 0) {
      return res.status(400).json({ hata: 'satirlar zorunlu.' });
    }
    const kod = reqUserCode(req);
    let created_by = null;
    if (kod) created_by = await assertPermission(pool, kod, 'purchase_requisition_ref');
    const firmaId = body.company_id || companyIdFromReq(req) || null;
    const p = pick(body, TALEP_BASLIK_KEYS);

    const id = await withTransaction(pool, async (client) => {
      const no = await nextDocumentNo(client, 'SATINALMA_TALEP');
      const baslik = await client.query(
        `INSERT INTO purchase_requisitions (
            requisition_no, plant_id, description, created_by_user_id, supplier_partner_id, company_id,
            warehouse_id, project_code, region, target_delivery_date, requisition_date,
            currency_code, exchange_rate, rate_type, internal_note
         ) VALUES (
            $1,$2,$3,$4,$5,$6,
            $7,$8,$9,$10,COALESCE($11::date,CURRENT_DATE),
            COALESCE($12,'TRY'),COALESCE($13::numeric,1),$14,$15
         ) RETURNING id`,
        [
          no, p.plant_id || null, p.description || null, created_by?.id || null,
          p.supplier_partner_id || null, firmaId,
          p.warehouse_id || null, p.project_code || null, p.region || null, p.target_delivery_date || null,
          p.requisition_date || null,
          p.currency_code || 'TRY', p.exchange_rate ?? 1, p.rate_type || null, p.internal_note || null,
        ]
      );
      const talepId = baslik.rows[0].id;
      const hdrPb = p.currency_code || 'TRY';
      const hdrKur = p.exchange_rate ?? 1;
      const hdrTip = p.rate_type || null;
      let sira = 1;
      for (const s of satirlar) {
        if (!s.item_id || s.quantity == null) continue;
        await insertRequisitionLine(client, talepId, {
          ...s,
          currency_code: hdrPb,
          exchange_rate: hdrKur,
          rate_type: hdrTip,
          warehouse_id: null, // depo yalnız mal kabulde
        }, s.line_no || sira);
        sira += 1;
      }
      return talepId;
    });

    res.status(201).json(await getRequisition(id));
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

router.put('/:id', async (req, res) => {
  try {
    const body = req.body || {};
    const { satirlar } = body;
    const allowed = ['Acik', 'Onayli', 'SipariseDonustu', 'Iptal', 'Kapali'];
    if (body.status && !allowed.includes(body.status)) {
      return res.status(400).json({ hata: `Geçersiz durum. İzin verilen: ${allowed.join(', ')}` });
    }
    const p = pick(body, TALEP_BASLIK_KEYS);

    const id = await withTransaction(pool, async (client) => {
      const mevcut = await client.query(
        'SELECT id, status FROM purchase_requisitions WHERE id=$1 FOR UPDATE',
        [req.params.id]
      );
      if (!mevcut.rows[0]) {
        const err = new Error('Talep bulunamadı.');
        err.status = 404;
        throw err;
      }
      assertPutDurumSabit(mevcut.rows[0].status, body);
      await client.query(
        `UPDATE purchase_requisitions SET
            description = COALESCE($2, description),
            status = COALESCE($3, status),
            plant_id = COALESCE($4, plant_id),
            supplier_partner_id = COALESCE($5, supplier_partner_id),
            warehouse_id = COALESCE($6, warehouse_id),
            project_code = COALESCE($7, project_code),
            region = COALESCE($8, region),
            target_delivery_date = COALESCE($9::date, target_delivery_date),
            requisition_date = COALESCE($10::date, requisition_date),
            currency_code = COALESCE($11, currency_code),
            exchange_rate = COALESCE($12, exchange_rate),
            rate_type = COALESCE($13, rate_type),
            internal_note = COALESCE($14, internal_note),
            company_id = COALESCE($15, company_id)
         WHERE id = $1`,
        [
          req.params.id,
          p.description ?? null, null, p.plant_id || null,
          p.supplier_partner_id || null, p.warehouse_id || null, p.project_code || null, p.region || null,
          p.target_delivery_date || null, p.requisition_date || null,
          p.currency_code || null, p.exchange_rate ?? null, p.rate_type || null, p.internal_note ?? null,
          p.company_id || null,
        ]
      );
      if (Array.isArray(satirlar)) {
        const hdrPb = p.currency_code || body.currency_code || 'TRY';
        const hdrKur = p.exchange_rate ?? body.exchange_rate ?? 1;
        const hdrTip = p.rate_type || body.rate_type || null;
        const keepIds = [];
        let sira = 1;
        for (const s of satirlar) {
          if (!s.item_id || s.quantity == null) continue;
          const lineId = await insertRequisitionLine(client, Number(req.params.id), {
            ...s,
            currency_code: hdrPb,
            exchange_rate: hdrKur,
            rate_type: hdrTip,
            warehouse_id: null,
          }, s.line_no || sira);
          if (lineId != null) keepIds.push(lineId);
          sira += 1;
        }
        if (keepIds.length) {
          await client.query(
            `DELETE FROM purchase_requisition_lines
             WHERE requisition_id=$1 AND NOT (id = ANY($2::int[]))`,
            [req.params.id, keepIds]
          );
        } else {
          await client.query('DELETE FROM purchase_requisition_lines WHERE requisition_id=$1', [req.params.id]);
        }
      }
      return Number(req.params.id);
    });

    res.json(await getRequisition(id));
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

router.post('/:id/onayla', async (req, res) => {
  try {
    const approved_by = await assertPermission(pool, reqUserCode(req), 'can_approve_purchase');
    const epostaGonder = req.body.email_address !== false;

    const result = await withTransaction(pool, async (client) => {
      const upd = await client.query(
        `UPDATE purchase_requisitions SET
            status='Onayli', approved_by_user_id=$2, approved_at=CURRENT_TIMESTAMP,
            supplier_partner_id=COALESCE($3, supplier_partner_id)
         WHERE id=$1 AND status='Acik' RETURNING *`,
        [req.params.id, approved_by.id, req.body.supplier_partner_id || null]
      );
      if (!upd.rows[0]) {
        const err = new Error('Talep onaylanamadı (bulunamadı veya durumu Açık değil).');
        err.status = 400;
        throw err;
      }
      const talep = upd.rows[0];
      let eposta = null;
      if (epostaGonder) {
        let alici = req.body.alici_eposta || null;
        let cariAd = '';
        if (talep.supplier_partner_id) {
          const c = await client.query('SELECT partner_name, email FROM partners WHERE id=$1', [talep.supplier_partner_id]);
          alici = alici || c.rows[0]?.email || null;
          cariAd = c.rows[0]?.partner_name || '';
        }
        if (alici) {
          const satirlar = await client.query(
            `SELECT COALESCE(ts.item_code, s.item_code) AS item_code,
                    COALESCE(ts.item_name, s.item_name) AS item_name,
                    ts.quantity, ts.uom_code, ts.delivery_date
             FROM purchase_requisition_lines ts
             JOIN items s ON s.id = ts.item_id
             WHERE ts.requisition_id=$1 ORDER BY COALESCE(ts.line_no, ts.id)`,
            [talep.id]
          );
          const govde = [
            `Satınalma talebi onaylandı: ${talep.requisition_no}`,
            cariAd ? `Tedarikçi: ${cariAd}` : '',
            talep.project_code ? `Proje: ${talep.project_code}` : '',
            '',
            ...satirlar.rows.map((s) => `- ${s.item_code} ${s.item_name}: ${s.quantity} ${s.uom_code || ''}${s.delivery_date ? ` (teslim ${s.delivery_date})` : ''}`),
            '',
            talep.description || '',
          ].filter(Boolean).join('\n');
          eposta = await epostaKuyrugaAl(client, {
            kaynakTipi: 'SATINALMA_TALEP',
            kaynakId: talep.id,
            recipient: alici,
            subject: `Satınalma talebi ${talep.requisition_no}`,
            body_text: govde,
          });
          eposta = await gonderBir(client, eposta.id);
        }
      }
      return { talepId: talep.id, email_address: eposta };
    });

    const talep = await getRequisition(result.talepId);
    res.json({ ...talep, email_address: result.email_address });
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

router.post('/:id/iptal', async (req, res) => {
  try {
    const r = await pool.query(
      `UPDATE purchase_requisitions
          SET status='Iptal'
        WHERE id=$1 AND status IN ('Acik', 'Onayli')
        RETURNING id`,
      [req.params.id],
    );
    if (!r.rows[0]) {
      const mevcut = await pool.query('SELECT status FROM purchase_requisitions WHERE id=$1', [req.params.id]);
      if (!mevcut.rows[0]) return res.status(404).json({ hata: 'Talep bulunamadı.' });
      return res.status(409).json({ hata: `Talep iptal edilemez (durum: ${mevcut.rows[0].status}).`, kod: 'TALEP_IPTAL_YOK' });
    }
    res.json(await getRequisition(req.params.id));
  } catch (err) {
    sendRouteError(res, err);
  }
});

router.delete('/:id', async (req, res) => {
  try {
    const result = await pool.query(`DELETE FROM purchase_requisitions WHERE id=$1 RETURNING id`, [req.params.id]);
    if (!result.rows[0]) return res.status(404).json({ hata: 'Talep bulunamadı.' });
    res.json({ is_deleted: true, id: Number(req.params.id) });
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

module.exports = router;
