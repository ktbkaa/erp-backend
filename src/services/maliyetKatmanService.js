/**
 * Stok maliyet katmanları: ağırlıklı ortalama + gerçek FIFO.
 * Mevcut maliyetService.updateCostOnReceipt ile uyumlu çalışır.
 */
const { updateCostOnReceipt } = require('./maliyetService');

function round2(n) {
  return Math.round((Number(n) || 0) * 100) / 100;
}

function round6(n) {
  return Math.round((Number(n) || 0) * 1e6) / 1e6;
}

async function applyReceiptCost(client, {
  companyId, itemId, warehouseId, lotId = null, quantity, unitCost, movementId = null, movementDate = null,
}) {
  const qty = Number(quantity);
  const unit = Number(unitCost) || 0;
  if (!(qty > 0)) return null;

  await client.query(
    `INSERT INTO cost_fifo_layers
      (company_id, item_id, warehouse_id, lot_id, receipt_date, receipt_movement_id, quantity_remaining, unit_cost)
     VALUES ($1,$2,$3,$4,COALESCE($5::date, CURRENT_DATE),$6,$7,$8)`,
    [companyId, itemId, warehouseId, lotId, movementDate, movementId, qty, unit],
  );

  // Bakiye maliyet güncelle (ağırlıklı)
  await bumpBalanceCost(client, {
    companyId, warehouseId, itemId, lotId, qtyDelta: qty, costDelta: round2(qty * unit), isIn: true,
  });

  if (unit > 0) {
    await updateCostOnReceipt(client, {
      stokId: itemId,
      quantity: qty,
      birimMaliyet: unit,
      hareketId: movementId,
    });
  }
  return { unit_cost: unit, total_cost: round2(qty * unit) };
}

async function consumeIssueCost(client, {
  companyId, itemId, warehouseId, lotId = null, quantity, unitCostHint = 0,
}) {
  const qty = Number(quantity);
  let left = qty;
  let total = 0;

  const layers = await client.query(
    `SELECT id, quantity_remaining, unit_cost
     FROM cost_fifo_layers
     WHERE company_id=$1 AND item_id=$2 AND warehouse_id=$3
       AND lot_id IS NOT DISTINCT FROM $4
       AND quantity_remaining > 0
     ORDER BY receipt_date ASC, id ASC
     FOR UPDATE`,
    [companyId, itemId, warehouseId, lotId],
  );

  for (const layer of layers.rows) {
    if (left <= 1e-9) break;
    const take = Math.min(Number(layer.quantity_remaining), left);
    total += take * Number(layer.unit_cost);
    await client.query(
      `UPDATE cost_fifo_layers SET quantity_remaining = quantity_remaining - $2 WHERE id=$1`,
      [layer.id, take],
    );
    left -= take;
  }

  if (left > 1e-9) {
    const item = await client.query(`SELECT last_cost FROM items WHERE id=$1`, [itemId]);
    const fallback = Number(unitCostHint || item.rows[0]?.last_cost || 0);
    total += left * fallback;
    left = 0;
  }

  const totalCost = round2(total);
  const unit = qty > 0 ? round6(totalCost / qty) : 0;

  await bumpBalanceCost(client, {
    companyId, warehouseId, itemId, lotId, qtyDelta: -qty, costDelta: -totalCost, isIn: false,
  });

  return { unit_cost: unit, total_cost: totalCost };
}

async function bumpBalanceCost(client, {
  companyId, warehouseId, itemId, lotId, qtyDelta, costDelta, isIn,
}) {
  const locked = await client.query(
    `SELECT id, quantity, avg_unit_cost, total_cost
     FROM stock_balances
     WHERE company_id=$1 AND warehouse_id=$2 AND item_id=$3
       AND lot_id IS NOT DISTINCT FROM $4
       AND bin_id IS NULL AND container_id IS NULL
       AND stock_status='Kullanilabilir'
     FOR UPDATE`,
    [companyId, warehouseId, itemId, lotId || null],
  );
  if (!locked.rows[0]) return;
  const row = locked.rows[0];
  let qty = Number(row.quantity);
  let total = Number(row.total_cost || 0);
  // createStockMovement zaten quantity güncelledi; burada yalnız maliyet hizala
  if (isIn) {
    total = round2(total + Number(costDelta));
  } else {
    total = round2(Math.max(0, total + Number(costDelta)));
  }
  const avg = qty > 1e-9 ? round6(total / qty) : 0;
  await client.query(
    `UPDATE stock_balances SET avg_unit_cost=$2, total_cost=$3, updated_at=now() WHERE id=$1`,
    [row.id, avg, total],
  );
  void qtyDelta;
}

/**
 * Dönemsel WEIGHTED_AVG veya FIFO maliyet çalıştırma.
 */
async function runCostCalculation(client, {
  companyId, periodStart, periodEnd, costingMethod = 'WEIGHTED_AVG', userCode = null,
}) {
  const method = String(costingMethod || 'WEIGHTED_AVG').toUpperCase();
  if (!['WEIGHTED_AVG', 'FIFO'].includes(method)) {
    const err = new Error('costing_method WEIGHTED_AVG veya FIFO olmalı.');
    err.status = 400;
    err.kod = 'MALIYET_YONTEM';
    throw err;
  }

  const locked = await client.query(
    `SELECT id FROM cost_calculation_runs
     WHERE company_id=$1 AND status IN ('LOCKED','POSTED_GL')
       AND period_start <= $3::date AND period_end >= $2::date
     LIMIT 1`,
    [companyId, periodStart, periodEnd],
  );
  if (locked.rows[0]) {
    const err = new Error('Dönem kilitli veya muhasebeleştirilmiş.');
    err.status = 409;
    err.kod = 'MALIYET_DONEMI_KILITLI';
    throw err;
  }

  const items = await client.query(
    `SELECT DISTINCT s.item_id, h.warehouse_id
     FROM stock_movement_lines s
     JOIN stock_movements h ON h.id = s.movement_id
     WHERE COALESCE(h.company_id, (SELECT company_id FROM items WHERE id=s.item_id)) = $1
       AND h.movement_date::date <= $2::date`,
    [companyId, periodEnd],
  );

  const anomalies = [];
  let totalInv = 0;
  let totalCogs = 0;
  const lineRows = [];

  for (const row of items.rows) {
    const moves = await client.query(
      `SELECT h.movement_date::date AS d, s.direction, s.quantity,
              COALESCE(s.uom_cost, i.last_cost, 0)::numeric AS unit_cost, s.lot_id
       FROM stock_movement_lines s
       JOIN stock_movements h ON h.id = s.movement_id
       JOIN items i ON i.id = s.item_id
       WHERE s.item_id=$1 AND h.warehouse_id=$2
         AND COALESCE(h.company_id, i.company_id)=$3
         AND h.movement_date::date <= $4::date
       ORDER BY h.movement_date, h.id, s.id`,
      [row.item_id, row.warehouse_id, companyId, periodEnd],
    );

    let openQty = 0;
    let openCost = 0;
    let inQty = 0;
    let inCost = 0;
    let outQty = 0;
    let outCogs = 0;
    /** @type {{qty:number, unit:number}[]} */
    let layers = [];

    for (const m of moves.rows) {
      const beforePeriod = m.d < periodStart;
      const qty = Number(m.quantity);
      const unit = Number(m.unit_cost) || 0;
      if (Number(m.direction) === 1) {
        if (beforePeriod) {
          openQty += qty;
          openCost = round2(openCost + qty * unit);
          layers.push({ qty, unit });
        } else {
          inQty += qty;
          inCost = round2(inCost + qty * unit);
          layers.push({ qty, unit });
        }
      } else {
        let need = qty;
        let cogs = 0;
        if (method === 'FIFO') {
          const nextLayers = [];
          for (const layer of layers) {
            if (need <= 0) { nextLayers.push(layer); continue; }
            const take = Math.min(layer.qty, need);
            cogs += take * layer.unit;
            const rem = layer.qty - take;
            need -= take;
            if (rem > 1e-9) nextLayers.push({ qty: rem, unit: layer.unit });
          }
          if (need > 1e-9) {
            anomalies.push({
              type: 'EKSI_STOK', item_id: row.item_id, warehouse_id: row.warehouse_id, missing: need,
            });
            cogs += need * unit;
            need = 0;
          }
          layers = nextLayers;
        } else {
          const onHand = layers.reduce((a, l) => a + l.qty, 0);
          const onHandCost = layers.reduce((a, l) => a + l.qty * l.unit, 0);
          const avg = onHand > 1e-9 ? onHandCost / onHand : unit;
          cogs = qty * avg;
          let remNeed = qty;
          const nextLayers = [];
          for (const layer of layers) {
            if (remNeed <= 0) { nextLayers.push(layer); continue; }
            const take = Math.min(layer.qty, remNeed);
            remNeed -= take;
            if (layer.qty - take > 1e-9) nextLayers.push({ qty: layer.qty - take, unit: avg });
          }
          layers = nextLayers.length ? nextLayers : (onHand - qty > 1e-9 ? [{ qty: onHand - qty, unit: avg }] : []);
        }
        cogs = round2(cogs);
        if (beforePeriod) {
          openQty -= qty;
          openCost = round2(openCost - cogs);
        } else {
          outQty += qty;
          outCogs = round2(outCogs + cogs);
        }
      }
    }

    const closingQty = round6(layers.reduce((a, l) => a + l.qty, 0));
    const closingTotal = round2(layers.reduce((a, l) => a + l.qty * l.unit, 0));
    const closingUnit = closingQty > 1e-9 ? round6(closingTotal / closingQty) : 0;
    if (closingUnit === 0 && closingQty > 1e-9) {
      anomalies.push({ type: 'SIFIR_MALIYET', item_id: row.item_id, warehouse_id: row.warehouse_id });
    }
    totalInv = round2(totalInv + closingTotal);
    totalCogs = round2(totalCogs + outCogs);
    lineRows.push({
      item_id: row.item_id,
      warehouse_id: row.warehouse_id,
      opening_qty: round6(openQty),
      opening_cost: round2(openCost),
      in_qty: round6(inQty),
      in_cost: round2(inCost),
      out_qty: round6(outQty),
      out_cogs_cost: round2(outCogs),
      closing_qty: closingQty,
      closing_unit_cost: closingUnit,
      closing_total_cost: closingTotal,
    });
  }

  const run = await client.query(
    `INSERT INTO cost_calculation_runs
      (company_id, period_start, period_end, costing_method, status,
       total_inventory_value, total_cogs, anomalies_json, calculated_by)
     VALUES ($1,$2,$3,$4,'CALCULATED',$5,$6,$7::jsonb,$8)
     RETURNING *`,
    [companyId, periodStart, periodEnd, method, totalInv, totalCogs, JSON.stringify(anomalies), userCode],
  );

  for (const l of lineRows) {
    await client.query(
      `INSERT INTO cost_calculation_lines
        (run_id, item_id, warehouse_id, opening_qty, opening_cost, in_qty, in_cost,
         out_qty, out_cogs_cost, closing_qty, closing_unit_cost, closing_total_cost)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
      [
        run.rows[0].id, l.item_id, l.warehouse_id, l.opening_qty, l.opening_cost,
        l.in_qty, l.in_cost, l.out_qty, l.out_cogs_cost, l.closing_qty,
        l.closing_unit_cost, l.closing_total_cost,
      ],
    );
  }

  return { run: run.rows[0], lines: lineRows, anomalies };
}

async function lockCostRun(client, runId) {
  const r = await client.query(
    `UPDATE cost_calculation_runs
     SET status='LOCKED', locked_at=now()
     WHERE id=$1 AND status='CALCULATED'
     RETURNING *`,
    [runId],
  );
  if (!r.rows[0]) {
    const err = new Error('Yalnız CALCULATED durumundaki çalışma kilitlenebilir.');
    err.status = 409;
    err.kod = 'MALIYET_KILIT';
    throw err;
  }
  return r.rows[0];
}

async function postCostRunToGl(client, runId, { userCode = null } = {}) {
  const { createJournalEntry, hasSourceJournalEntry } = require('./muhasebeMotorService');
  const runRes = await client.query(
    `SELECT * FROM cost_calculation_runs WHERE id=$1 FOR UPDATE`,
    [runId],
  );
  const run = runRes.rows[0];
  if (!run) {
    const err = new Error('Maliyet çalışması bulunamadı.');
    err.status = 404;
    throw err;
  }
  if (run.status === 'POSTED_GL') {
    return run; // idempotent
  }
  if (run.status !== 'LOCKED' && run.status !== 'CALCULATED') {
    const err = new Error('Muhasebeleştirme için CALCULATED veya LOCKED gerekli.');
    err.status = 409;
    throw err;
  }

  const existingInv = await hasSourceJournalEntry(client, {
    firmaId: run.company_id,
    kaynakBelgeTipi: 'COST_RUN_INV',
    kaynakBelgeId: run.id,
  });
  const existingCogs = await hasSourceJournalEntry(client, {
    firmaId: run.company_id,
    kaynakBelgeTipi: 'COST_RUN_COGS',
    kaynakBelgeId: run.id,
  });
  if (existingInv && existingCogs) {
    await client.query(
      `UPDATE cost_calculation_runs
       SET status='POSTED_GL', posted_at=now(),
           inventory_gl_voucher_id=COALESCE(inventory_gl_voucher_id,$2),
           cogs_gl_voucher_id=COALESCE(cogs_gl_voucher_id,$3)
       WHERE id=$1`,
      [run.id, existingInv.id, existingCogs.id],
    );
    return (await client.query(`SELECT * FROM cost_calculation_runs WHERE id=$1`, [run.id])).rows[0];
  }

  const rule = await client.query(
    `SELECT * FROM cost_movement_rules
     WHERE company_id=$1 AND is_active=TRUE
       AND cost_effect IN ('WEIGHTED_AVG_IN','MOVING_OUT')
     ORDER BY id LIMIT 1`,
    [run.company_id],
  );
  const invAcct = rule.rows[0]?.inventory_account_code || '150';
  const cogsAcct = rule.rows[0]?.cogs_account_code || '620';
  const varAcct = rule.rows[0]?.variance_account_code || '611';

  let invVoucher = existingInv;
  if (!invVoucher && Number(run.total_inventory_value) > 0) {
    invVoucher = await createJournalEntry(client, {
      firmaId: run.company_id,
      fisTipi: 'Mahsup',
      description: `Stok değerleme ${run.period_start}…${run.period_end}`,
      lines: [
        { account_code: invAcct, debit: Number(run.total_inventory_value), credit: 0, description: 'Stok değerleme' },
        { account_code: varAcct, debit: 0, credit: Number(run.total_inventory_value), description: 'Stok değerleme karşı' },
      ],
      kaynakBelgeTipi: 'COST_RUN_INV',
      kaynakBelgeId: run.id,
      olusturanKullanici: userCode,
      status: 'Taslak',
    });
  }

  let cogsVoucher = existingCogs;
  if (!cogsVoucher && Number(run.total_cogs) > 0) {
    cogsVoucher = await createJournalEntry(client, {
      firmaId: run.company_id,
      fisTipi: 'Mahsup',
      description: `SMM ${run.period_start}…${run.period_end}`,
      lines: [
        { account_code: cogsAcct, debit: Number(run.total_cogs), credit: 0, description: 'SMM' },
        { account_code: invAcct, debit: 0, credit: Number(run.total_cogs), description: 'SMM stok karşı' },
      ],
      kaynakBelgeTipi: 'COST_RUN_COGS',
      kaynakBelgeId: run.id,
      olusturanKullanici: userCode,
      status: 'Taslak',
    });
  }

  const updated = await client.query(
    `UPDATE cost_calculation_runs
     SET status='POSTED_GL', posted_at=now(), locked_at=COALESCE(locked_at, now()),
         inventory_gl_voucher_id=$2, cogs_gl_voucher_id=$3
     WHERE id=$1
     RETURNING *`,
    [run.id, invVoucher?.id || null, cogsVoucher?.id || null],
  );
  return updated.rows[0];
}

module.exports = {
  round2,
  round6,
  applyReceiptCost,
  consumeIssueCost,
  runCostCalculation,
  lockCostRun,
  postCostRunToGl,
};
