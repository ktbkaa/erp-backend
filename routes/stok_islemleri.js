const express = require('express');
const router = express.Router();
const pool = require('../db');
const { companyIdFromReq } = require('../src/utils/firmaScope');
const { sendRouteError } = require('../src/middleware/errorHandler');
const { withTransaction } = require('../src/utils/withTransaction');
const {
  postStockTransaction,
  loadTransaction,
  approveStockTransaction,
  cancelStockTransaction,
  presentTransaction,
} = require('../src/services/stockLedgerService');
const { moveContainerAtomic } = require('../src/services/ambalajService');

function firmaZorunlu(req, res) {
  const companyId = companyIdFromReq(req);
  if (!companyId) {
    res.status(400).json({ hata: 'X-Firma-Id zorunlu.', kod: 'FIRMA_ZORUNLU' });
    return null;
  }
  return Number(companyId);
}

function userCode(req) {
  return req.user?.user_code || null;
}

function txStatus(body, fallback) {
  const raw = String(body?.status || fallback || 'APPROVED').toUpperCase();
  if (raw === 'DRAFT' || raw === 'TASLAK') return 'DRAFT';
  return 'APPROVED';
}

router.get('/', async (req, res) => {
  try {
    const companyId = firmaZorunlu(req, res);
    if (!companyId) return;
    const params = [companyId];
    const where = ['t.company_id=$1'];
    if (req.query.movement_type) {
      params.push(String(req.query.movement_type).toUpperCase());
      where.push(`t.movement_type=$${params.length}`);
    }
    if (req.query.status) {
      params.push(String(req.query.status).toUpperCase());
      where.push(`t.status=$${params.length}`);
    }
    const r = await pool.query(
      `SELECT t.*,
              sw.warehouse_code AS source_warehouse_code, sw.warehouse_name AS source_warehouse_name,
              tw.warehouse_code AS target_warehouse_code, tw.warehouse_name AS target_warehouse_name
       FROM stock_transactions t
       LEFT JOIN warehouses sw ON sw.id = t.source_warehouse_id
       LEFT JOIN warehouses tw ON tw.id = t.target_warehouse_id
       WHERE ${where.join(' AND ')}
       ORDER BY t.id DESC
       ${require('../src/utils/listeSiniri').listeKuyruk(req, 'LIMIT 1500')}`,
      params,
    );
    res.json(r.rows);
  } catch (err) {
    sendRouteError(res, err);
  }
});

router.get('/:id', async (req, res) => {
  try {
    const companyId = firmaZorunlu(req, res);
    if (!companyId) return;
    const tx = await withTransaction(pool, (client) => loadTransaction(client, Number(req.params.id)));
    if (!tx || Number(tx.header.company_id) !== companyId) {
      return res.status(404).json({ hata: 'Kayıt bulunamadı (firma kapsamı).', kod: 'FIRMA_KAPSAM' });
    }
    res.json(presentTransaction(tx, { ui: true }));
  } catch (err) {
    sendRouteError(res, err);
  }
});

router.post('/transfer', async (req, res) => {
  try {
    const companyId = firmaZorunlu(req, res);
    if (!companyId) return;
    const b = req.body || {};

    // Palet barkodu ile komple transfer
    if (b.container_barcode || b.container_id) {
      const c = b.container_id
        ? (await pool.query(`SELECT id FROM containers WHERE id=$1 AND company_id=$2`, [b.container_id, companyId])).rows[0]
        : (await pool.query(
          `SELECT id FROM containers WHERE company_id=$1 AND (barcode=$2 OR container_code=$2)`,
          [companyId, b.container_barcode],
        )).rows[0];
      if (!c) return res.status(404).json({ hata: 'Konteyner bulunamadı.' });
      const result = await withTransaction(pool, (client) => moveContainerAtomic(client, {
        companyId,
        containerId: c.id,
        targetWarehouseId: Number(b.target_warehouse_id),
        targetBinId: b.target_bin_id || null,
        userCode: userCode(req),
        idempotencyKey: b.idempotency_key || null,
      }));
      return res.status(201).json(result);
    }

    const lines = [];
    for (const s of (b.lines || b.satirlar || [])) {
      lines.push({
        direction: 'OUT',
        item_id: s.item_id,
        lot_id: s.lot_id,
        quantity: s.quantity,
        uom_code: s.uom_code,
        warehouse_id: b.source_warehouse_id,
        source_bin_id: s.source_bin_id || s.bin_id,
        container_id: s.container_id,
      });
      lines.push({
        direction: 'IN',
        item_id: s.item_id,
        lot_id: s.lot_id,
        quantity: s.quantity,
        uom_code: s.uom_code,
        warehouse_id: b.target_warehouse_id,
        target_bin_id: s.target_bin_id,
        container_id: s.container_id,
      });
    }

    const result = await withTransaction(pool, (client) => postStockTransaction(client, {
      companyId,
      movementType: 'TRANSFER',
      sourceWarehouseId: Number(b.source_warehouse_id),
      targetWarehouseId: Number(b.target_warehouse_id),
      status: txStatus(b, 'APPROVED'),
      description: b.description,
      userCode: userCode(req),
      idempotencyKey: b.idempotency_key || null,
      lines,
    }));
    res.status(201).json(presentTransaction(result));
  } catch (err) {
    sendRouteError(res, err);
  }
});

router.post('/donusturme', async (req, res) => {
  try {
    const companyId = firmaZorunlu(req, res);
    if (!companyId) return;
    const b = req.body || {};
    const warehouseId = Number(b.warehouse_id);
    const outputs = b.outputs || b.cikanlar || [];
    const inputs = b.inputs || b.girenler || [];
    if (!warehouseId) return res.status(400).json({ hata: 'Depo zorunlu.', kod: 'DEPO_ZORUNLU' });
    if (!outputs.length || !inputs.length) {
      return res.status(400).json({ hata: 'Dönüştürme için çıkan ve giren stok satırı zorunlu.', kod: 'SATIR_YOK' });
    }
    const lines = [];
    for (const s of outputs) {
      lines.push({
        direction: 'OUT',
        item_id: s.item_id,
        lot_id: s.lot_id,
        quantity: s.quantity,
        uom_code: s.uom_code,
        warehouse_id: warehouseId,
        source_bin_id: s.bin_id,
        unit_cost: s.unit_cost,
      });
    }
    for (const s of inputs) {
      lines.push({
        direction: 'IN',
        item_id: s.item_id,
        lot_id: s.lot_id,
        quantity: s.quantity,
        uom_code: s.uom_code,
        warehouse_id: warehouseId,
        target_bin_id: s.bin_id,
        cost_share_pct: s.cost_share_pct,
      });
    }
    const result = await withTransaction(pool, (client) => postStockTransaction(client, {
      companyId,
      movementType: 'CONVERSION',
      sourceWarehouseId: warehouseId,
      targetWarehouseId: warehouseId,
      status: txStatus(b, 'APPROVED'),
      description: b.description,
      userCode: userCode(req),
      idempotencyKey: b.idempotency_key || null,
      lines,
    }));
    res.status(201).json(presentTransaction(result));
  } catch (err) {
    sendRouteError(res, err);
  }
});

router.post('/:id/onayla', async (req, res) => {
  try {
    const companyId = firmaZorunlu(req, res);
    if (!companyId) return;
    const result = await withTransaction(pool, async (client) => {
      const cur = await loadTransaction(client, Number(req.params.id));
      if (!cur || Number(cur.header.company_id) !== companyId) {
        const err = new Error('Kayıt bulunamadı (firma kapsamı).');
        err.status = 404;
        err.kod = 'FIRMA_KAPSAM';
        throw err;
      }
      return approveStockTransaction(client, Number(req.params.id), { userCode: userCode(req) });
    });
    res.json(presentTransaction(result));
  } catch (err) {
    sendRouteError(res, err);
  }
});

router.post('/:id/iptal', async (req, res) => {
  try {
    const companyId = firmaZorunlu(req, res);
    if (!companyId) return;
    const result = await withTransaction(pool, async (client) => {
      const cur = await loadTransaction(client, Number(req.params.id));
      if (!cur || Number(cur.header.company_id) !== companyId) {
        const err = new Error('Kayıt bulunamadı (firma kapsamı).');
        err.status = 404;
        err.kod = 'FIRMA_KAPSAM';
        throw err;
      }
      return cancelStockTransaction(client, Number(req.params.id), {
        userCode: userCode(req),
        description: req.body?.description || req.body?.aciklama || null,
      });
    });
    res.json(presentTransaction(result));
  } catch (err) {
    sendRouteError(res, err);
  }
});

router.put('/:id', (req, res) => {
  res.status(409).json({
    hata: 'Stok işlem fişi düzeltilemez. İptal edip yeni fiş girin.',
    kod: 'FIS_KILITLI',
  });
});

router.delete('/:id', (req, res) => {
  res.status(409).json({
    hata: 'Stok işlem fişi silinemez. İptal aksiyonunu kullanın.',
    kod: 'FIS_KILITLI',
  });
});

module.exports = router;
