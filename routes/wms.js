const express = require('express');
const router = express.Router();
const pool = require('../db');
const { companyIdFromReq } = require('../src/utils/firmaScope');
const { sendRouteError } = require('../src/middleware/errorHandler');
const { withTransaction } = require('../src/utils/withTransaction');
const {
  suggestBins, binMove, putaway, picking, createPutawayTask, createPickingTask, binContents,
} = require('../src/services/wmsService');

function firmaZorunlu(req, res) {
  const companyId = companyIdFromReq(req);
  if (!companyId) {
    res.status(400).json({ hata: 'X-Firma-Id zorunlu.', kod: 'FIRMA_ZORUNLU' });
    return null;
  }
  return Number(companyId);
}

function userCode(req) {
  return req.user?.user_code || req.headers['x-kullanici-kodu'] || null;
}

// --- Raflar ---
router.get('/raflar', async (req, res) => {
  try {
    const companyId = firmaZorunlu(req, res);
    if (!companyId) return;
    const params = [companyId];
    const where = ['b.company_id=$1', 'b.is_active IS DISTINCT FROM FALSE'];
    if (req.query.warehouse_id) {
      params.push(Number(req.query.warehouse_id));
      where.push(`b.warehouse_id=$${params.length}`);
    }
    if (req.query.bin_role) {
      params.push(String(req.query.bin_role));
      where.push(`b.bin_role=$${params.length}`);
    }
    const r = await pool.query(
      `SELECT b.*, w.warehouse_code
       FROM warehouse_bins b
       JOIN warehouses w ON w.id=b.warehouse_id
       WHERE ${where.join(' AND ')}
       ORDER BY w.warehouse_code, b.bin_code`,
      params,
    );
    res.json(r.rows);
  } catch (err) {
    sendRouteError(res, err);
  }
});

router.post('/raflar', async (req, res) => {
  try {
    const companyId = firmaZorunlu(req, res);
    if (!companyId) return;
    const b = req.body || {};
    if (!b.warehouse_id || !b.bin_code) {
      return res.status(400).json({ hata: 'warehouse_id ve bin_code zorunlu.' });
    }
    const wh = await pool.query(
      `SELECT w.id, COALESCE(w.company_id, p.company_id) AS company_id
       FROM warehouses w LEFT JOIN plants p ON p.id=w.plant_id WHERE w.id=$1`,
      [b.warehouse_id],
    );
    if (!wh.rows[0] || Number(wh.rows[0].company_id) !== companyId) {
      return res.status(403).json({ hata: 'Depo firma kapsamı dışında.', kod: 'FIRMA_YETKI_YOK' });
    }
    const r = await pool.query(
      `INSERT INTO warehouse_bins
        (company_id, warehouse_id, bin_code, description, zone_type, zone_code, aisle, rack, level, bin_role, is_active)
       VALUES ($1,$2,$3,$4,COALESCE($5,'Genel'),$6,$7,$8,$9,COALESCE($10,'STORAGE'),COALESCE($11,TRUE))
       RETURNING *`,
      [
        companyId, b.warehouse_id, String(b.bin_code).trim(), b.description || null,
        b.zone_type || null, b.zone_code || null, b.aisle || null, b.rack || null, b.level || null,
        b.bin_role || 'STORAGE', b.is_active,
      ],
    );
    res.status(201).json(r.rows[0]);
  } catch (err) {
    sendRouteError(res, err);
  }
});

router.put('/raflar/:id', async (req, res) => {
  try {
    const companyId = firmaZorunlu(req, res);
    if (!companyId) return;
    const b = req.body || {};
    const r = await pool.query(
      `UPDATE warehouse_bins SET
         description=COALESCE($3, description),
         zone_code=COALESCE($4, zone_code),
         aisle=COALESCE($5, aisle),
         rack=COALESCE($6, rack),
         level=COALESCE($7, level),
         bin_role=COALESCE($8, bin_role),
         is_active=COALESCE($9, is_active)
       WHERE id=$1 AND company_id=$2
       RETURNING *`,
      [
        req.params.id, companyId, b.description, b.zone_code, b.aisle, b.rack, b.level,
        b.bin_role, b.is_active,
      ],
    );
    if (!r.rows[0]) return res.status(404).json({ hata: 'Raf bulunamadı.', kod: 'FIRMA_KAPSAM' });
    res.json(r.rows[0]);
  } catch (err) {
    sendRouteError(res, err);
  }
});

router.get('/raflar/:id/icerik', async (req, res) => {
  try {
    const companyId = firmaZorunlu(req, res);
    if (!companyId) return;
    res.json(await binContents(pool, companyId, Number(req.params.id)));
  } catch (err) {
    sendRouteError(res, err);
  }
});

router.post('/raf-hareket', async (req, res) => {
  try {
    const companyId = firmaZorunlu(req, res);
    if (!companyId) return;
    const b = req.body || {};
    const result = await withTransaction(pool, (client) => binMove(client, {
      companyId,
      warehouseId: Number(b.warehouse_id),
      itemId: Number(b.item_id),
      quantity: Number(b.quantity),
      sourceBinId: Number(b.source_bin_id),
      targetBinId: Number(b.target_bin_id),
      lotId: b.lot_id || null,
      userCode: userCode(req),
      idempotencyKey: b.idempotency_key || null,
    }));
    res.status(201).json(result);
  } catch (err) {
    sendRouteError(res, err);
  }
});

router.get('/onerilen-raflar', async (req, res) => {
  try {
    const companyId = firmaZorunlu(req, res);
    if (!companyId) return;
    res.json(await suggestBins(pool, {
      companyId,
      warehouseId: Number(req.query.warehouse_id),
      itemId: Number(req.query.item_id),
      quantity: Number(req.query.quantity || 1),
      strategy: req.query.strategy || 'FIFO',
    }));
  } catch (err) {
    sendRouteError(res, err);
  }
});

router.get('/bekleyen-yerlestirmeler', async (req, res) => {
  try {
    const companyId = firmaZorunlu(req, res);
    if (!companyId) return;
    const r = await pool.query(
      `SELECT t.*, i.item_code, i.item_name
       FROM wms_putaway_tasks t
       JOIN items i ON i.id=t.item_id
       WHERE t.company_id=$1 AND t.status='OPEN'
       ORDER BY t.id`,
      [companyId],
    );
    res.json(r.rows);
  } catch (err) {
    sendRouteError(res, err);
  }
});

router.post('/bekleyen-yerlestirmeler', async (req, res) => {
  try {
    const companyId = firmaZorunlu(req, res);
    if (!companyId) return;
    const b = req.body || {};
    const row = await withTransaction(pool, (client) => createPutawayTask(client, {
      companyId,
      warehouseId: Number(b.warehouse_id),
      sourceBinId: b.source_bin_id || null,
      targetBinId: b.target_bin_id || null,
      itemId: Number(b.item_id),
      lotId: b.lot_id || null,
      quantity: Number(b.quantity),
      sourceDocumentType: b.source_document_type || null,
      sourceDocumentId: b.source_document_id || null,
    }));
    res.status(201).json(row);
  } catch (err) {
    sendRouteError(res, err);
  }
});

router.post('/mal-yerlestirme', async (req, res) => {
  try {
    const companyId = firmaZorunlu(req, res);
    if (!companyId) return;
    const b = req.body || {};
    const result = await withTransaction(pool, (client) => putaway(client, {
      companyId,
      warehouseId: Number(b.warehouse_id),
      itemId: Number(b.item_id),
      quantity: Number(b.quantity),
      sourceBinId: b.source_bin_id || null,
      targetBinId: Number(b.target_bin_id),
      lotId: b.lot_id || null,
      taskId: b.task_id || null,
      userCode: userCode(req),
      idempotencyKey: b.idempotency_key || null,
    }));
    res.status(201).json(result);
  } catch (err) {
    sendRouteError(res, err);
  }
});

router.get('/bekleyen-toplamalar', async (req, res) => {
  try {
    const companyId = firmaZorunlu(req, res);
    if (!companyId) return;
    const r = await pool.query(
      `SELECT t.*, i.item_code, i.item_name
       FROM wms_picking_tasks t
       JOIN items i ON i.id=t.item_id
       WHERE t.company_id=$1 AND t.status='OPEN'
       ORDER BY t.id`,
      [companyId],
    );
    res.json(r.rows);
  } catch (err) {
    sendRouteError(res, err);
  }
});

router.post('/bekleyen-toplamalar', async (req, res) => {
  try {
    const companyId = firmaZorunlu(req, res);
    if (!companyId) return;
    const b = req.body || {};
    const row = await withTransaction(pool, (client) => createPickingTask(client, {
      companyId,
      warehouseId: Number(b.warehouse_id),
      sourceBinId: b.source_bin_id || null,
      targetBinId: b.target_bin_id || null,
      itemId: Number(b.item_id),
      lotId: b.lot_id || null,
      quantity: Number(b.quantity),
      sourceDocumentType: b.source_document_type || 'SALES_ORDER',
      sourceDocumentId: b.source_document_id || b.sales_order_id || null,
      strategy: b.strategy || 'FIFO',
    }));
    res.status(201).json(row);
  } catch (err) {
    sendRouteError(res, err);
  }
});

router.post('/mal-hazirlama', async (req, res) => {
  try {
    const companyId = firmaZorunlu(req, res);
    if (!companyId) return;
    const b = req.body || {};
    const result = await withTransaction(pool, (client) => picking(client, {
      companyId,
      warehouseId: Number(b.warehouse_id),
      itemId: Number(b.item_id),
      quantity: Number(b.quantity),
      sourceBinId: b.source_bin_id || null,
      targetBinId: b.target_bin_id || null,
      lotId: b.lot_id || null,
      taskId: b.task_id || null,
      userCode: userCode(req),
      idempotencyKey: b.idempotency_key || null,
      strategy: b.strategy || 'FIFO',
    }));
    res.status(201).json(result);
  } catch (err) {
    sendRouteError(res, err);
  }
});

module.exports = router;
