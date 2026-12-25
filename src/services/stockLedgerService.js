/**
 * Tek çekirdek stok işlem defteri.
 * Bakiye güncellemesi mevcut createStockMovement üzerinden yapılır — ikinci paralel motor yok.
 */
const { createStockMovement } = require('./stokHareketService');
const { nextDocumentNo } = require('../utils/belgeNo');
const { isNegativeStockAllowed } = require('../utils/belgeOmurga');
const { applyReceiptCost, consumeIssueCost, round2, round6 } = require('./maliyetKatmanService');

const TX_TYPES = new Set([
  'TRANSFER', 'PUTAWAY', 'PICKING', 'BIN_MOVE', 'CONVERSION', 'CONTAINER_MOVE', 'COUNT_ADJ',
]);

function httpErr(status, kod, message, extra = {}) {
  const err = new Error(message);
  err.status = status;
  err.kod = kod;
  Object.assign(err, extra);
  return err;
}

async function assertCompanyWarehouse(client, companyId, warehouseId) {
  if (!warehouseId) return;
  const r = await client.query(
    `SELECT w.id, w.company_id, p.company_id AS plant_company_id
     FROM warehouses w
     LEFT JOIN plants p ON p.id = w.plant_id
     WHERE w.id = $1`,
    [warehouseId],
  );
  if (!r.rows[0]) throw httpErr(400, 'DEPO_YOK', `Depo bulunamadı: ${warehouseId}`);
  const cid = Number(r.rows[0].company_id || r.rows[0].plant_company_id);
  if (cid && Number(companyId) !== cid) {
    throw httpErr(403, 'FIRMA_YETKI_YOK', 'Depo başka firmaya ait.');
  }
}

async function assertBin(client, companyId, warehouseId, binId) {
  if (!binId) return null;
  const r = await client.query(
    `SELECT * FROM warehouse_bins WHERE id=$1 AND is_active IS DISTINCT FROM FALSE`,
    [binId],
  );
  if (!r.rows[0]) throw httpErr(400, 'RAF_YOK', `Raf bulunamadı: ${binId}`);
  if (Number(r.rows[0].company_id) !== Number(companyId)) {
    throw httpErr(403, 'FIRMA_YETKI_YOK', 'Raf başka firmaya ait.');
  }
  if (warehouseId && Number(r.rows[0].warehouse_id) !== Number(warehouseId)) {
    throw httpErr(400, 'RAF_DEPO_UYUMSUZ', 'Raf seçilen depoya ait değil.');
  }
  return r.rows[0];
}

async function assertCostPeriodOpen(client, companyId, movementDate) {
  if (!movementDate || !companyId) return;
  const r = await client.query(
    `SELECT id, period_start, period_end, status
     FROM cost_calculation_runs
     WHERE company_id=$1
       AND status IN ('LOCKED', 'POSTED_GL')
       AND period_start <= $2::date
       AND period_end >= $2::date
     ORDER BY id DESC LIMIT 1`,
    [companyId, movementDate],
  );
  if (r.rows[0]) {
    throw httpErr(
      409,
      'MALIYET_DONEMI_KILITLI',
      `Maliyet dönemi kilitli (${r.rows[0].period_start} … ${r.rows[0].period_end}).`,
      { run_id: r.rows[0].id },
    );
  }
}

async function findIdempotent(client, companyId, { idempotencyKey, sourceDocumentType, sourceDocumentId }) {
  if (idempotencyKey) {
    const r = await client.query(
      `SELECT * FROM stock_transactions WHERE company_id=$1 AND idempotency_key=$2 LIMIT 1`,
      [companyId, idempotencyKey],
    );
    if (r.rows[0]) return r.rows[0];
  }
  if (sourceDocumentType && sourceDocumentId) {
    const r = await client.query(
      `SELECT * FROM stock_transactions
       WHERE company_id=$1 AND source_document_type=$2 AND source_document_id=$3
         AND status='APPROVED'
       LIMIT 1`,
      [companyId, sourceDocumentType, sourceDocumentId],
    );
    if (r.rows[0]) return r.rows[0];
  }
  return null;
}

async function loadTransaction(client, id) {
  const h = await client.query(
    `SELECT t.*,
            sw.warehouse_code AS source_warehouse_code, sw.warehouse_name AS source_warehouse_name,
            tw.warehouse_code AS target_warehouse_code, tw.warehouse_name AS target_warehouse_name
     FROM stock_transactions t
     LEFT JOIN warehouses sw ON sw.id = t.source_warehouse_id
     LEFT JOIN warehouses tw ON tw.id = t.target_warehouse_id
     WHERE t.id=$1`,
    [id],
  );
  if (!h.rows[0]) return null;
  const lines = await client.query(
    `SELECT l.*, i.item_code, i.item_name, p.lot_no
     FROM stock_transaction_lines l
     LEFT JOIN items i ON i.id = l.item_id
     LEFT JOIN item_lots p ON p.id = l.lot_id
     WHERE l.transaction_id=$1
     ORDER BY l.line_no, l.id`,
    [id],
  );
  return { header: h.rows[0], lines: lines.rows };
}

/** SPA formunun beklediği düz kayıt; header/lines testleri için korunur. */
function presentTransaction(tx, { ui = false } = {}) {
  if (!tx || !tx.header) return tx;
  const lines = tx.lines || [];
  const transferOut = ui && tx.header.movement_type === 'TRANSFER'
    ? lines.filter((l) => l.direction === 'OUT')
    : lines;
  return {
    ...tx.header,
    warehouse_id: tx.header.source_warehouse_id || tx.header.target_warehouse_id || null,
    header: tx.header,
    lines: transferOut,
    all_lines: lines,
    outputs: lines.filter((l) => l.direction === 'OUT'),
    inputs: lines.filter((l) => l.direction === 'IN'),
  };
}

async function reversePostedMovement(client, movementId, userCode, description) {
  if (!movementId) return null;
  const locked = await client.query(`SELECT * FROM stock_movements WHERE id=$1 FOR UPDATE`, [movementId]);
  const h = locked.rows[0];
  if (!h) return null;
  if (h.approval_status === 'Iptal') return null;
  const satirlar = (await client.query(
    `SELECT * FROM stock_movement_lines WHERE movement_id=$1 ORDER BY id`,
    [movementId],
  )).rows;
  if (!satirlar.length) return null;
  const tersTip = h.movement_type === 'STOK_GIRIS' ? 'STOK_CIKIS'
    : h.movement_type === 'STOK_CIKIS' ? 'STOK_GIRIS'
      : h.movement_type;
  const ters = await createStockMovement(client, {
    hareketTipi: tersTip,
    isYeriId: h.plant_id || null,
    depoId: h.warehouse_id,
    belgeTipi: 'STOK_IPTAL',
    belgeId: h.id,
    description: description || `İptal ← ${h.movement_no}`,
    hareketKoduId: h.movement_code_id || null,
    firmaId: h.company_id,
    cariId: h.partner_id || null,
    kullaniciKodu: userCode || null,
    satirlar: satirlar.map((s) => ({
      item_id: s.item_id,
      quantity: Number(s.quantity),
      direction: -Number(s.direction || 1),
      uom_code: s.uom_code || null,
      lot_id: s.lot_id || null,
      lot_no: s.lot_no || null,
      serial_no: s.serial_no || null,
      stock_status: s.stock_status || 'Kullanilabilir',
      statu_cikis_izin: true,
      bin_code: s.bin_code || null,
      location_code: s.location_code || null,
      uom_cost: s.uom_cost,
    })),
  });
  await client.query(`UPDATE stock_movements SET approval_status='Iptal' WHERE id=$1`, [h.id]);
  return ters.hareket.id;
}

/**
 * Taslak fişi iptal eder. Onaylı fişte önce giriş, sonra çıkış terslenir.
 * Bakiye yine createStockMovement üzerinden değişir.
 */
async function cancelStockTransaction(client, transactionId, { userCode = null, description = null } = {}) {
  const locked = await client.query(`SELECT * FROM stock_transactions WHERE id=$1 FOR UPDATE`, [transactionId]);
  const header = locked.rows[0];
  if (!header) throw httpErr(404, 'FIS_YOK', 'Stok işlem fişi bulunamadı.');
  if (header.status === 'CANCELLED') throw httpErr(409, 'FIS_IPTAL', 'Fiş zaten iptal edilmiş.');
  if (header.status === 'APPROVED') {
    await assertCostPeriodOpen(client, header.company_id, header.movement_date);
    // Giriş önce geri alınır; hedef depoda eksi bakiye oluşmasın.
    await reversePostedMovement(client, header.posted_target_movement_id, userCode, description);
    if (Number(header.posted_movement_id) !== Number(header.posted_target_movement_id)) {
      await reversePostedMovement(client, header.posted_movement_id, userCode, description);
    }
  } else if (header.status !== 'DRAFT') {
    throw httpErr(409, 'FIS_DURUM', `Fiş iptal edilemez (durum: ${header.status}).`);
  }
  await client.query(
    `UPDATE stock_transactions SET status='CANCELLED' WHERE id=$1`,
    [transactionId],
  );
  return loadTransaction(client, transactionId);
}

/**
 * @param {import('pg').PoolClient} client
 * @param {object} txData
 */
async function postStockTransaction(client, txData) {
  const companyId = Number(txData.companyId || txData.company_id);
  if (!companyId) throw httpErr(400, 'FIRMA_ZORUNLU', 'company_id zorunlu.');

  const movementType = String(txData.movementType || txData.movement_type || '').toUpperCase();
  if (!TX_TYPES.has(movementType)) {
    throw httpErr(400, 'HAREKET_TIPI', `Geçersiz hareket türü: ${movementType}`);
  }

  const status = String(txData.status || 'APPROVED').toUpperCase();
  if (!['DRAFT', 'APPROVED'].includes(status)) {
    throw httpErr(400, 'DURUM', 'status DRAFT veya APPROVED olmalı.');
  }

  const movementDate = txData.movementDate || txData.movement_date || new Date().toISOString().slice(0, 10);
  const sourceWarehouseId = txData.sourceWarehouseId || txData.source_warehouse_id || null;
  const targetWarehouseId = txData.targetWarehouseId || txData.target_warehouse_id || null;
  const idempotencyKey = txData.idempotencyKey || txData.idempotency_key || null;
  const sourceDocumentType = txData.sourceDocumentType || txData.source_document_type || null;
  const sourceDocumentId = txData.sourceDocumentId || txData.source_document_id || null;
  const userCode = txData.userCode || txData.created_by || null;
  const description = txData.description || null;
  const movementCode = txData.movementCode || txData.movement_code || movementType;
  const linesIn = Array.isArray(txData.lines) ? txData.lines : [];

  const existing = await findIdempotent(client, companyId, {
    idempotencyKey, sourceDocumentType, sourceDocumentId,
  });
  if (existing) {
    return loadTransaction(client, existing.id);
  }

  await assertCostPeriodOpen(client, companyId, movementDate);
  await assertCompanyWarehouse(client, companyId, sourceWarehouseId);
  await assertCompanyWarehouse(client, companyId, targetWarehouseId);

  if (!linesIn.length) throw httpErr(400, 'SATIR_YOK', 'En az bir hareket satırı gerekli.');

  const normalized = [];
  let lineNo = 10;
  for (const raw of linesIn) {
    const direction = String(raw.direction || '').toUpperCase();
    if (!['OUT', 'IN'].includes(direction)) {
      throw httpErr(400, 'YON', 'direction OUT veya IN olmalı.');
    }
    const itemId = Number(raw.item_id || raw.itemId);
    const quantity = Number(raw.quantity);
    if (!itemId || !(quantity > 0)) {
      throw httpErr(400, 'SATIR', 'item_id ve quantity (>0) zorunlu.');
    }
    const item = await client.query(
      `SELECT id, company_id, item_code, uom_code, last_cost FROM items WHERE id=$1`,
      [itemId],
    );
    if (!item.rows[0]) throw httpErr(400, 'STOK_YOK', `Stok bulunamadı: ${itemId}`);
    if (Number(item.rows[0].company_id) !== companyId) {
      throw httpErr(403, 'FIRMA_YETKI_YOK', 'Stok başka firmaya ait.');
    }

    const warehouseId = Number(
      raw.warehouse_id || raw.warehouseId
      || (direction === 'OUT' ? sourceWarehouseId : targetWarehouseId || sourceWarehouseId),
    );
    if (!warehouseId) throw httpErr(400, 'DEPO_ZORUNLU', 'Satır için warehouse_id zorunlu.');
    await assertCompanyWarehouse(client, companyId, warehouseId);

    const sourceBinId = raw.source_bin_id || raw.sourceBinId || (direction === 'OUT' ? raw.bin_id : null) || null;
    const targetBinId = raw.target_bin_id || raw.targetBinId || (direction === 'IN' ? raw.bin_id : null) || null;
    await assertBin(client, companyId, warehouseId, sourceBinId);
    await assertBin(client, companyId,
      direction === 'IN' ? (targetWarehouseId || warehouseId) : warehouseId,
      targetBinId);

    const containerId = raw.container_id || raw.containerId || null;
    if (containerId) {
      const c = await client.query(
        `SELECT id, company_id, status FROM containers WHERE id=$1`,
        [containerId],
      );
      if (!c.rows[0] || Number(c.rows[0].company_id) !== companyId) {
        throw httpErr(400, 'KONTEYNER_YOK', `Konteyner bulunamadı: ${containerId}`);
      }
    }

    normalized.push({
      line_no: raw.line_no || lineNo,
      direction,
      item_id: itemId,
      lot_id: raw.lot_id || raw.lotId || null,
      container_id: containerId,
      source_bin_id: sourceBinId,
      target_bin_id: targetBinId,
      warehouse_id: warehouseId,
      quantity,
      uom_code: raw.uom_code || item.rows[0].uom_code || null,
      unit_cost: raw.unit_cost != null ? Number(raw.unit_cost) : Number(item.rows[0].last_cost || 0),
      total_cost: raw.total_cost != null ? Number(raw.total_cost) : null,
      cost_share_pct: raw.cost_share_pct != null ? Number(raw.cost_share_pct) : null,
      item_code: item.rows[0].item_code,
    });
    lineNo += 10;
  }

  // Dönüştürme: OUT toplam maliyetini IN satırlarına dağıt (kuruş tutarlı)
  if (movementType === 'CONVERSION') {
    const outs = normalized.filter((l) => l.direction === 'OUT');
    const ins = normalized.filter((l) => l.direction === 'IN');
    let outTotal = 0;
    for (const o of outs) {
      const cost = await peekIssueCost(client, {
        companyId, itemId: o.item_id, warehouseId: o.warehouse_id, lotId: o.lot_id, quantity: o.quantity, unitCostHint: o.unit_cost,
      });
      o.unit_cost = cost.unit_cost;
      o.total_cost = cost.total_cost;
      outTotal = round2(outTotal + cost.total_cost);
    }
    allocateConversionCosts(ins, outTotal);
  } else {
    for (const l of normalized) {
      if (l.total_cost == null) l.total_cost = round2(l.unit_cost * l.quantity);
    }
  }

  let documentNo = String(txData.documentNo || txData.document_no || '').trim() || null;
  if (!documentNo) {
    const seri = movementType === 'CONVERSION' ? 'STOK_DONUSUM'
      : ['PUTAWAY', 'PICKING', 'BIN_MOVE', 'CONTAINER_MOVE'].includes(movementType) ? 'WMS_TX'
        : 'STOK_ISLEM';
    documentNo = await nextDocumentNo(client, seri);
  }

  // Onaylanacak fiş önce DRAFT yazılır; approveStockTransaction bakiyeyi işler.
  const insertStatus = status === 'APPROVED' ? 'DRAFT' : status;
  const hdr = await client.query(
    `INSERT INTO stock_transactions
      (company_id, document_no, movement_code, movement_date, movement_type,
       source_warehouse_id, target_warehouse_id, source_document_type, source_document_id,
       idempotency_key, status, description, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
     RETURNING *`,
    [
      companyId, documentNo, movementCode, movementDate, movementType,
      sourceWarehouseId, targetWarehouseId, sourceDocumentType, sourceDocumentId,
      idempotencyKey, insertStatus, description, userCode,
    ],
  );
  const header = hdr.rows[0];

  for (const l of normalized) {
    await client.query(
      `INSERT INTO stock_transaction_lines
        (transaction_id, line_no, direction, item_id, lot_id, container_id,
         source_bin_id, target_bin_id, warehouse_id, quantity, uom_code,
         unit_cost, total_cost, cost_share_pct)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
      [
        header.id, l.line_no, l.direction, l.item_id, l.lot_id, l.container_id,
        l.source_bin_id, l.target_bin_id, l.warehouse_id, l.quantity, l.uom_code,
        l.unit_cost, l.total_cost, l.cost_share_pct,
      ],
    );
  }

  if (status !== 'APPROVED') {
    return loadTransaction(client, header.id);
  }

  return approveStockTransaction(client, header.id, { userCode, skipPeriodCheck: true });
}

function allocateConversionCosts(ins, outTotal) {
  if (!ins.length) return;
  const hasPct = ins.some((l) => l.cost_share_pct != null && Number(l.cost_share_pct) > 0);
  let allocated = 0;
  if (hasPct) {
    const sumPct = ins.reduce((a, l) => a + Number(l.cost_share_pct || 0), 0);
    if (Math.abs(sumPct - 100) > 0.05 && Math.abs(sumPct - 1) > 0.0005) {
      // yüzde veya oran kabul; normalize
    }
    const scale = sumPct > 1.5 ? 100 : 1;
    for (let i = 0; i < ins.length; i += 1) {
      const l = ins[i];
      let share;
      if (i === ins.length - 1) {
        share = round2(outTotal - allocated);
      } else {
        share = round2(outTotal * (Number(l.cost_share_pct || 0) / scale));
        allocated = round2(allocated + share);
      }
      l.total_cost = share;
      l.unit_cost = l.quantity > 0 ? round6(share / l.quantity) : 0;
    }
  } else {
    const sumQty = ins.reduce((a, l) => a + Number(l.quantity), 0);
    for (let i = 0; i < ins.length; i += 1) {
      const l = ins[i];
      let share;
      if (i === ins.length - 1) {
        share = round2(outTotal - allocated);
      } else {
        share = round2(outTotal * (Number(l.quantity) / sumQty));
        allocated = round2(allocated + share);
      }
      l.total_cost = share;
      l.unit_cost = l.quantity > 0 ? round6(share / l.quantity) : 0;
    }
  }
}

async function peekIssueCost(client, { companyId, itemId, warehouseId, lotId, quantity, unitCostHint }) {
  const layers = await client.query(
    `SELECT quantity_remaining, unit_cost
     FROM cost_fifo_layers
     WHERE company_id=$1 AND item_id=$2 AND warehouse_id=$3
       AND lot_id IS NOT DISTINCT FROM $4 AND quantity_remaining > 0
     ORDER BY receipt_date, id`,
    [companyId, itemId, warehouseId, lotId || null],
  );
  let left = Number(quantity);
  let total = 0;
  for (const layer of layers.rows) {
    if (left <= 0) break;
    const take = Math.min(Number(layer.quantity_remaining), left);
    total += take * Number(layer.unit_cost);
    left -= take;
  }
  if (left > 1e-9) {
    const item = await client.query(`SELECT last_cost FROM items WHERE id=$1`, [itemId]);
    const bal = await client.query(
      `SELECT avg_unit_cost FROM stock_balances
       WHERE company_id=$1 AND warehouse_id=$2 AND item_id=$3
         AND lot_id IS NOT DISTINCT FROM $4
         AND stock_status='Kullanilabilir'
       ORDER BY CASE WHEN bin_id IS NULL THEN 0 ELSE 1 END
       LIMIT 1`,
      [companyId, warehouseId, itemId, lotId || null],
    );
    const fallback = Number(unitCostHint || bal.rows[0]?.avg_unit_cost || item.rows[0]?.last_cost || 0);
    total += left * fallback;
  }
  const totalCost = round2(total);
  return { total_cost: totalCost, unit_cost: Number(quantity) > 0 ? round6(totalCost / Number(quantity)) : 0 };
}

async function approveStockTransaction(client, transactionId, { userCode = null, skipPeriodCheck = false } = {}) {
  const locked = await client.query(
    `SELECT * FROM stock_transactions WHERE id=$1 FOR UPDATE`,
    [transactionId],
  );
  const header = locked.rows[0];
  if (!header) throw httpErr(404, 'FIS_YOK', 'Stok işlem fişi bulunamadı.');
  if (header.status === 'APPROVED') return loadTransaction(client, transactionId);
  if (header.status === 'CANCELLED') throw httpErr(409, 'FIS_IPTAL', 'İptal edilmiş fiş onaylanamaz.');

  if (!skipPeriodCheck) {
    await assertCostPeriodOpen(client, header.company_id, header.movement_date);
  }

  const linesRes = await client.query(
    `SELECT * FROM stock_transaction_lines WHERE transaction_id=$1 ORDER BY line_no, id`,
    [transactionId],
  );
  const lines = linesRes.rows;
  if (!lines.length) throw httpErr(400, 'SATIR_YOK', 'Fiş satırı yok.');

  const allowNeg = await isNegativeStockAllowed(client);
  const plantRes = header.source_warehouse_id
    ? await client.query(`SELECT plant_id FROM warehouses WHERE id=$1`, [header.source_warehouse_id])
    : { rows: [] };
  const plantId = plantRes.rows[0]?.plant_id || null;

  // OUT / IN — maliyet + createStockMovement (tek çekirdek)
  const outs = lines.filter((l) => l.direction === 'OUT');
  const ins = lines.filter((l) => l.direction === 'IN');

  let postedMovementId = null;
  let postedTargetMovementId = null;

  const sameWarehouseBinMove = ['BIN_MOVE', 'PUTAWAY', 'PICKING'].includes(header.movement_type)
    && outs.length && ins.length
    && Number(header.source_warehouse_id || outs[0].warehouse_id)
      === Number(header.target_warehouse_id || ins[0].warehouse_id || header.source_warehouse_id);

  async function costOutLine(l, wh) {
    const consumed = await consumeIssueCost(client, {
      companyId: header.company_id,
      itemId: l.item_id,
      warehouseId: wh,
      lotId: l.lot_id,
      quantity: Number(l.quantity),
      unitCostHint: Number(l.unit_cost || 0),
    });
    await client.query(
      `UPDATE stock_transaction_lines SET unit_cost=$2, total_cost=$3 WHERE id=$1`,
      [l.id, consumed.unit_cost, consumed.total_cost],
    );
    return consumed;
  }

  try {
    if (sameWarehouseBinMove) {
      const wh = Number(header.source_warehouse_id || outs[0].warehouse_id);
      const plantT = await client.query(`SELECT plant_id FROM warehouses WHERE id=$1`, [wh]);
      const satirlar = [];
      const outCosts = [];
      for (const l of outs) {
        const consumed = await costOutLine(l, wh);
        outCosts.push(consumed);
        satirlar.push({
          item_id: l.item_id,
          quantity: Number(l.quantity),
          direction: -1,
          uom_code: l.uom_code,
          lot_id: l.lot_id,
          bin_id: l.source_bin_id,
          uom_cost: consumed.unit_cost,
        });
      }
      for (let i = 0; i < ins.length; i += 1) {
        const l = ins[i];
        const unit = Number((outCosts[i] || outCosts[0] || {}).unit_cost || l.unit_cost || 0);
        const total = round2(unit * Number(l.quantity));
        await client.query(
          `UPDATE stock_transaction_lines SET unit_cost=$2, total_cost=$3 WHERE id=$1`,
          [l.id, unit, total],
        );
        await applyReceiptCost(client, {
          companyId: header.company_id,
          itemId: l.item_id,
          warehouseId: wh,
          lotId: l.lot_id,
          quantity: Number(l.quantity),
          unitCost: unit,
          movementId: null,
          movementDate: header.movement_date,
        });
        satirlar.push({
          item_id: l.item_id,
          quantity: Number(l.quantity),
          direction: 1,
          uom_code: l.uom_code,
          lot_id: l.lot_id,
          bin_id: l.target_bin_id,
          uom_cost: unit,
        });
      }
      const posted = await createStockMovement(client, {
        hareketTipi: 'TRANSFER',
        isYeriId: plantT.rows[0]?.plant_id || plantId,
        depoId: wh,
        belgeTipi: `STOK_TX_${header.movement_type}`,
        belgeId: header.id,
        description: header.description || header.document_no,
        satirlar,
        firmaId: header.company_id,
        kullaniciKodu: userCode || header.created_by,
      });
      postedMovementId = posted.hareket.id;
      postedTargetMovementId = posted.hareket.id;
    } else {
      if (outs.length) {
        const byWh = new Map();
        for (const l of outs) {
          const wh = l.warehouse_id || header.source_warehouse_id;
          if (!byWh.has(wh)) byWh.set(wh, []);
          byWh.get(wh).push(l);
        }
        for (const [wh, group] of byWh) {
          const costeds = [];
          for (const l of group) {
            const consumed = await costOutLine(l, wh);
            costeds.push({
              item_id: l.item_id,
              quantity: Number(l.quantity),
              direction: -1,
              uom_code: l.uom_code,
              lot_id: l.lot_id,
              bin_id: l.source_bin_id,
              uom_cost: consumed.unit_cost,
            });
          }
          const posted = await createStockMovement(client, {
            hareketTipi: header.movement_type === 'TRANSFER' ? 'TRANSFER' : 'STOK_CIKIS',
            isYeriId: plantId,
            depoId: wh,
            hedefDepoId: header.target_warehouse_id || null,
            belgeTipi: `STOK_TX_${header.movement_type}`,
            belgeId: header.id,
            description: header.description || header.document_no,
            satirlar: costeds,
            firmaId: header.company_id,
            kullaniciKodu: userCode || header.created_by,
          });
          postedMovementId = posted.hareket.id;
        }
      }

      if (ins.length) {
        const byWh = new Map();
        for (const l of ins) {
          const wh = l.warehouse_id || header.target_warehouse_id || header.source_warehouse_id;
          if (!byWh.has(wh)) byWh.set(wh, []);
          byWh.get(wh).push(l);
        }
        for (const [wh, group] of byWh) {
          const plantT = await client.query(`SELECT plant_id FROM warehouses WHERE id=$1`, [wh]);
          const satirlar = [];
          for (const l of group) {
            const unit = Number(l.unit_cost || 0);
            const total = l.total_cost != null ? Number(l.total_cost) : round2(unit * Number(l.quantity));
            await applyReceiptCost(client, {
              companyId: header.company_id,
              itemId: l.item_id,
              warehouseId: wh,
              lotId: l.lot_id,
              quantity: Number(l.quantity),
              unitCost: unit,
              movementId: postedMovementId,
              movementDate: header.movement_date,
            });
            satirlar.push({
              item_id: l.item_id,
              quantity: Number(l.quantity),
              direction: 1,
              uom_code: l.uom_code,
              lot_id: l.lot_id,
              bin_id: l.target_bin_id || l.source_bin_id,
              uom_cost: unit,
            });
            void total;
          }
          const posted = await createStockMovement(client, {
            hareketTipi: header.movement_type === 'TRANSFER' ? 'TRANSFER' : 'STOK_GIRIS',
            isYeriId: plantT.rows[0]?.plant_id || plantId,
            depoId: wh,
            belgeTipi: `STOK_TX_${header.movement_type}`,
            belgeId: header.id,
            description: header.description || header.document_no,
            satirlar,
            bagliHareketId: postedMovementId,
            firmaId: header.company_id,
            kullaniciKodu: userCode || header.created_by,
          });
          postedTargetMovementId = posted.hareket.id;
          if (!postedMovementId) postedMovementId = posted.hareket.id;
        }
      }
    }
  } catch (err) {
    if (err?.code === 'YETERSIZ_STOK' || err?.code === 'YETERSIZ_BAKIYE' || err?.code === 'REZERVE_STOK_ENGELI') {
      if (!allowNeg) {
        throw httpErr(409, 'EKSI_STOK_ENGELI', err.message, { cause_code: err.code, detay: err.detay });
      }
    }
    throw err;
  }

  // Konteyner konum güncelle (CONTAINER_MOVE / TRANSFER palet)
  const containerIds = [...new Set(lines.map((l) => l.container_id).filter(Boolean))];
  for (const cid of containerIds) {
    const targetWh = header.target_warehouse_id || header.source_warehouse_id;
    const targetBin = ins.find((l) => l.container_id === cid)?.target_bin_id
      || outs.find((l) => l.container_id === cid)?.target_bin_id
      || null;
    if (targetWh) {
      await client.query(
        `UPDATE containers SET warehouse_id=$2, bin_id=COALESCE($3, bin_id), updated_at=now()
         WHERE id=$1 OR parent_container_id=$1`,
        [cid, targetWh, targetBin],
      );
      // recursive children
      await moveContainerSubtree(client, cid, targetWh, targetBin);
    }
  }

  await client.query(
    `UPDATE stock_transactions
     SET status='APPROVED', approved_at=now(),
         posted_movement_id=$2, posted_target_movement_id=$3
     WHERE id=$1`,
    [transactionId, postedMovementId, postedTargetMovementId],
  );

  return loadTransaction(client, transactionId);
}

async function moveContainerSubtree(client, rootId, warehouseId, binId) {
  const kids = await client.query(
    `WITH RECURSIVE tree AS (
       SELECT id FROM containers WHERE id=$1
       UNION ALL
       SELECT c.id FROM containers c JOIN tree t ON c.parent_container_id = t.id
     )
     SELECT id FROM tree WHERE id <> $1`,
    [rootId],
  );
  for (const row of kids.rows) {
    await client.query(
      `UPDATE containers SET warehouse_id=$2, bin_id=COALESCE($3, bin_id), updated_at=now() WHERE id=$1`,
      [row.id, warehouseId, binId],
    );
  }
}

module.exports = {
  postStockTransaction,
  approveStockTransaction,
  cancelStockTransaction,
  presentTransaction,
  reversePostedMovement,
  assertCostPeriodOpen,
  assertCompanyWarehouse,
  assertBin,
  loadTransaction,
  allocateConversionCosts,
  TX_TYPES,
  createStockMovement, // mevcut çekirdeği dışarı aç
};
