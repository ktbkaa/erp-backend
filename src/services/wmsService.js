/**
 * WMS saha: putaway, picking, bin move, FIFO/FEFO öneri.
 * Bakiye değişimi stockLedgerService.postStockTransaction → createStockMovement.
 */
const { postStockTransaction, assertBin, assertCompanyWarehouse } = require('./stockLedgerService');

function httpErr(status, kod, message, extra = {}) {
  const err = new Error(message);
  err.status = status;
  err.kod = kod;
  Object.assign(err, extra);
  return err;
}

async function suggestBins(client, {
  companyId, warehouseId, itemId, quantity, strategy = 'FIFO',
}) {
  await assertCompanyWarehouse(client, companyId, warehouseId);
  const strat = String(strategy || 'FIFO').toUpperCase() === 'FEFO' ? 'FEFO' : 'FIFO';
  const order = strat === 'FEFO'
    ? 'COALESCE(p.expiry_date, p.created_at) ASC NULLS LAST, wb.bin_code'
    : 'COALESCE(p.created_at, wb.created_at) ASC NULLS LAST, wb.bin_code';

  const r = await client.query(
    `SELECT sb.bin_id, wb.bin_code, wb.bin_role, sb.lot_id, p.lot_no, p.expiry_date,
            sb.quantity, sb.reserved_quantity,
            (sb.quantity - COALESCE(sb.reserved_quantity,0)) AS available
     FROM stock_balances sb
     JOIN warehouse_bins wb ON wb.id = sb.bin_id
     LEFT JOIN item_lots p ON p.id = sb.lot_id
     WHERE sb.company_id=$1 AND sb.warehouse_id=$2 AND sb.item_id=$3
       AND sb.stock_status='Kullanilabilir'
       AND sb.bin_id IS NOT NULL
       AND (sb.quantity - COALESCE(sb.reserved_quantity,0)) > 0
     ORDER BY ${order}`,
    [companyId, warehouseId, itemId],
  );

  let need = Number(quantity) || 0;
  const picks = [];
  for (const row of r.rows) {
    if (need <= 0) break;
    const take = Math.min(Number(row.available), need);
    picks.push({ ...row, suggested_qty: take, strategy: strat });
    need -= take;
  }
  return { strategy: strat, suggestions: picks, shortfall: Math.max(0, need) };
}

async function binMove(client, {
  companyId, warehouseId, itemId, quantity, sourceBinId, targetBinId,
  lotId = null, userCode = null, idempotencyKey = null,
}) {
  await assertCompanyWarehouse(client, companyId, warehouseId);
  await assertBin(client, companyId, warehouseId, sourceBinId);
  await assertBin(client, companyId, warehouseId, targetBinId);
  if (Number(sourceBinId) === Number(targetBinId)) {
    throw httpErr(400, 'AYNI_RAF', 'Kaynak ve hedef raf aynı olamaz.');
  }
  return postStockTransaction(client, {
    companyId,
    movementType: 'BIN_MOVE',
    sourceWarehouseId: warehouseId,
    targetWarehouseId: warehouseId,
    status: 'APPROVED',
    userCode,
    idempotencyKey,
    description: `Raf taşıma ${sourceBinId}→${targetBinId}`,
    lines: [
      {
        direction: 'OUT', item_id: itemId, lot_id: lotId, quantity,
        warehouse_id: warehouseId, source_bin_id: sourceBinId,
      },
      {
        direction: 'IN', item_id: itemId, lot_id: lotId, quantity,
        warehouse_id: warehouseId, target_bin_id: targetBinId,
      },
    ],
  });
}

async function putaway(client, {
  companyId, warehouseId, itemId, quantity, sourceBinId = null, targetBinId,
  lotId = null, taskId = null, userCode = null, idempotencyKey = null,
}) {
  await assertCompanyWarehouse(client, companyId, warehouseId);
  await assertBin(client, companyId, warehouseId, targetBinId);
  if (sourceBinId) await assertBin(client, companyId, warehouseId, sourceBinId);

  const tx = await postStockTransaction(client, {
    companyId,
    movementType: 'PUTAWAY',
    sourceWarehouseId: warehouseId,
    targetWarehouseId: warehouseId,
    sourceDocumentType: taskId ? 'WMS_PUTAWAY' : null,
    sourceDocumentId: taskId || null,
    status: 'APPROVED',
    userCode,
    idempotencyKey: idempotencyKey || (taskId ? `PUTAWAY-${taskId}` : null),
    lines: [
      {
        direction: 'OUT', item_id: itemId, lot_id: lotId, quantity,
        warehouse_id: warehouseId, source_bin_id: sourceBinId,
      },
      {
        direction: 'IN', item_id: itemId, lot_id: lotId, quantity,
        warehouse_id: warehouseId, target_bin_id: targetBinId,
      },
    ],
  });

  if (taskId) {
    await client.query(
      `UPDATE wms_putaway_tasks
       SET remaining_quantity = GREATEST(0, remaining_quantity - $2),
           status = CASE WHEN remaining_quantity - $2 <= 0 THEN 'DONE' ELSE status END,
           target_bin_id = COALESCE($3, target_bin_id),
           completed_at = CASE WHEN remaining_quantity - $2 <= 0 THEN now() ELSE completed_at END
       WHERE id=$1 AND company_id=$4`,
      [taskId, quantity, targetBinId, companyId],
    );
  }
  return tx;
}

async function picking(client, {
  companyId, warehouseId, itemId, quantity, sourceBinId, targetBinId = null,
  lotId = null, taskId = null, userCode = null, idempotencyKey = null, strategy = 'FIFO',
}) {
  await assertCompanyWarehouse(client, companyId, warehouseId);
  let binId = sourceBinId;
  let resolvedLot = lotId;
  if (!binId) {
    const sug = await suggestBins(client, {
      companyId, warehouseId, itemId, quantity, strategy,
    });
    if (!sug.suggestions.length) {
      throw httpErr(409, 'EKSI_STOK_ENGELI', 'Toplama için uygun raf bakiyesi yok.');
    }
    binId = sug.suggestions[0].bin_id;
    resolvedLot = resolvedLot || sug.suggestions[0].lot_id;
  }
  await assertBin(client, companyId, warehouseId, binId);
  if (targetBinId) await assertBin(client, companyId, warehouseId, targetBinId);

  const tx = await postStockTransaction(client, {
    companyId,
    movementType: 'PICKING',
    sourceWarehouseId: warehouseId,
    targetWarehouseId: warehouseId,
    sourceDocumentType: taskId ? 'WMS_PICKING' : null,
    sourceDocumentId: taskId || null,
    status: 'APPROVED',
    userCode,
    idempotencyKey: idempotencyKey || (taskId ? `PICKING-${taskId}` : null),
    lines: [
      {
        direction: 'OUT', item_id: itemId, lot_id: resolvedLot, quantity,
        warehouse_id: warehouseId, source_bin_id: binId,
      },
      {
        direction: 'IN', item_id: itemId, lot_id: resolvedLot, quantity,
        warehouse_id: warehouseId, target_bin_id: targetBinId || binId,
      },
    ],
  });

  if (taskId) {
    await client.query(
      `UPDATE wms_picking_tasks
       SET remaining_quantity = GREATEST(0, remaining_quantity - $2),
           source_bin_id = COALESCE($3, source_bin_id),
           status = CASE WHEN remaining_quantity - $2 <= 0 THEN 'DONE' ELSE status END,
           completed_at = CASE WHEN remaining_quantity - $2 <= 0 THEN now() ELSE completed_at END
       WHERE id=$1 AND company_id=$4`,
      [taskId, quantity, binId, companyId],
    );
  }
  return tx;
}

async function createPutawayTask(client, data) {
  const r = await client.query(
    `INSERT INTO wms_putaway_tasks
      (company_id, warehouse_id, source_bin_id, target_bin_id, item_id, lot_id,
       quantity, remaining_quantity, source_document_type, source_document_id)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$7,$8,$9)
     RETURNING *`,
    [
      data.companyId, data.warehouseId, data.sourceBinId || null, data.targetBinId || null,
      data.itemId, data.lotId || null, data.quantity,
      data.sourceDocumentType || null, data.sourceDocumentId || null,
    ],
  );
  return r.rows[0];
}

async function createPickingTask(client, data) {
  const r = await client.query(
    `INSERT INTO wms_picking_tasks
      (company_id, warehouse_id, source_bin_id, target_bin_id, item_id, lot_id,
       quantity, remaining_quantity, source_document_type, source_document_id, suggested_strategy)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$7,$8,$9,COALESCE($10,'FIFO'))
     RETURNING *`,
    [
      data.companyId, data.warehouseId, data.sourceBinId || null, data.targetBinId || null,
      data.itemId, data.lotId || null, data.quantity,
      data.sourceDocumentType || null, data.sourceDocumentId || null, data.strategy || 'FIFO',
    ],
  );
  return r.rows[0];
}

async function binContents(client, companyId, binId) {
  await assertBin(client, companyId, null, binId);
  const bal = await client.query(
    `SELECT sb.*, i.item_code, i.item_name, p.lot_no
     FROM stock_balances sb
     JOIN items i ON i.id = sb.item_id
     LEFT JOIN item_lots p ON p.id = sb.lot_id
     WHERE sb.company_id=$1 AND sb.bin_id=$2 AND sb.quantity <> 0
     ORDER BY i.item_code`,
    [companyId, binId],
  );
  const containers = await client.query(
    `SELECT c.*, t.type_code, t.category
     FROM containers c
     JOIN container_types t ON t.id = c.container_type_id
     WHERE c.company_id=$1 AND c.bin_id=$2 AND c.status <> 'UNPACKED'
     ORDER BY c.barcode`,
    [companyId, binId],
  );
  return { balances: bal.rows, containers: containers.rows };
}

module.exports = {
  suggestBins,
  binMove,
  putaway,
  picking,
  createPutawayTask,
  createPickingTask,
  binContents,
};
