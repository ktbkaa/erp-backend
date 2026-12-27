/**
 * Ambalaj / palet / koli — SSCC, hiyerarşi döngü yasağı, atomik taşıma.
 */
const { nextDocumentNo } = require('../utils/belgeNo');
const { postStockTransaction } = require('./stockLedgerService');

function httpErr(status, kod, message, extra = {}) {
  const err = new Error(message);
  err.status = status;
  err.kod = kod;
  Object.assign(err, extra);
  return err;
}

async function wouldCreateCycle(client, containerId, newParentId) {
  if (!newParentId) return false;
  if (Number(containerId) === Number(newParentId)) return true;
  const r = await client.query(
    `WITH RECURSIVE ancestors AS (
       SELECT id, parent_container_id FROM containers WHERE id=$1
       UNION ALL
       SELECT c.id, c.parent_container_id
       FROM containers c
       JOIN ancestors a ON c.id = a.parent_container_id
     )
     SELECT 1 FROM ancestors WHERE id=$2 LIMIT 1`,
    [newParentId, containerId],
  );
  return Boolean(r.rows[0]);
}

async function generateSscc(client, companyId, prefix = '00') {
  const base = await nextDocumentNo(client, 'CONTAINER');
  const digits = String(base).replace(/\D/g, '') || String(Date.now()).slice(-10);
  const body = (String(prefix).replace(/\D/g, '').slice(0, 2) + digits.padStart(16, '0')).slice(0, 17);
  // GS1 mod-10 check digit
  let sum = 0;
  for (let i = 0; i < body.length; i += 1) {
    const n = Number(body[body.length - 1 - i]);
    sum += i % 2 === 0 ? n * 3 : n;
  }
  const check = (10 - (sum % 10)) % 10;
  const barcode = body + String(check);
  const clash = await client.query(
    `SELECT 1 FROM containers WHERE company_id=$1 AND barcode=$2`,
    [companyId, barcode],
  );
  if (clash.rows[0]) return generateSscc(client, companyId, prefix);
  return { container_code: base, barcode };
}

async function createContainer(client, {
  companyId, containerTypeId, parentContainerId = null, warehouseId = null, binId = null,
  description = null, barcode = null, containerCode = null,
}) {
  const type = await client.query(
    `SELECT * FROM container_types WHERE id=$1 AND company_id=$2 AND is_active IS DISTINCT FROM FALSE`,
    [containerTypeId, companyId],
  );
  if (!type.rows[0]) throw httpErr(400, 'AMBALAJ_TIP_YOK', 'Ambalaj tipi bulunamadı.');

  let code = containerCode;
  let bc = barcode;
  if (!code || !bc) {
    const gen = await generateSscc(client, companyId, type.rows[0].barcode_prefix || '00');
    code = code || gen.container_code;
    bc = bc || gen.barcode;
  }

  if (parentContainerId) {
    const parent = await client.query(
      `SELECT * FROM containers WHERE id=$1 AND company_id=$2`,
      [parentContainerId, companyId],
    );
    if (!parent.rows[0]) throw httpErr(400, 'UST_KONTEYNER_YOK', 'Üst konteyner bulunamadı.');
    if (parent.rows[0].status !== 'OPEN') {
      throw httpErr(409, 'KONTEYNER_DURUM', 'Üst konteyner OPEN değil.');
    }
  }

  const r = await client.query(
    `INSERT INTO containers
      (company_id, container_code, barcode, container_type_id, parent_container_id,
       warehouse_id, bin_id, status, description)
     VALUES ($1,$2,$3,$4,$5,$6,$7,'OPEN',$8)
     RETURNING *`,
    [companyId, code, bc, containerTypeId, parentContainerId, warehouseId, binId, description],
  );
  return r.rows[0];
}

async function setParent(client, companyId, containerId, parentContainerId) {
  if (await wouldCreateCycle(client, containerId, parentContainerId)) {
    throw httpErr(409, 'KONTEYNER_DONGU', 'Konteyner hiyerarşisinde döngü engellendi.');
  }
  const r = await client.query(
    `UPDATE containers SET parent_container_id=$3, updated_at=now()
     WHERE id=$1 AND company_id=$2
     RETURNING *`,
    [containerId, companyId, parentContainerId],
  );
  if (!r.rows[0]) throw httpErr(404, 'KONTEYNER_YOK', 'Konteyner bulunamadı.');
  return r.rows[0];
}

async function assertCapacity(client, containerId, addWeight = 0) {
  const c = await client.query(
    `SELECT c.*, t.tare_weight, t.max_weight
     FROM containers c
     JOIN container_types t ON t.id = c.container_type_id
     WHERE c.id=$1`,
    [containerId],
  );
  if (!c.rows[0]) throw httpErr(404, 'KONTEYNER_YOK', 'Konteyner bulunamadı.');
  const maxW = c.rows[0].max_weight != null ? Number(c.rows[0].max_weight) : null;
  if (maxW == null) return c.rows[0];

  const items = await client.query(
    `WITH RECURSIVE tree AS (
       SELECT id FROM containers WHERE id=$1
       UNION ALL
       SELECT x.id FROM containers x JOIN tree t ON x.parent_container_id = t.id
     )
     SELECT COALESCE(SUM(ci.quantity * COALESCE(i.gross_weight, i.net_weight, 0)),0)::numeric AS w
     FROM container_items ci
     JOIN tree t ON t.id = ci.container_id
     JOIN items i ON i.id = ci.item_id`,
    [containerId],
  );
  const current = Number(items.rows[0].w) + Number(c.rows[0].tare_weight || 0) + Number(addWeight || 0);
  if (current - maxW > 1e-6) {
    throw httpErr(409, 'KAPASITE_ASIMI', `Azami ağırlık aşıldı: ${current} > ${maxW}`, {
      current_weight: current, max_weight: maxW,
    });
  }
  return c.rows[0];
}

async function addItem(client, {
  companyId, containerId, itemId, lotId = null, quantity, uomCode = null, itemWeight = 0,
}) {
  const c = await client.query(
    `SELECT * FROM containers WHERE id=$1 AND company_id=$2`,
    [containerId, companyId],
  );
  if (!c.rows[0]) throw httpErr(404, 'KONTEYNER_YOK', 'Konteyner bulunamadı.');
  if (c.rows[0].status !== 'OPEN') {
    throw httpErr(409, 'KONTEYNER_DURUM', 'Yalnız OPEN konteynere ürün eklenebilir.');
  }
  const item = await client.query(
    `SELECT id, company_id, uom_code, gross_weight, net_weight FROM items WHERE id=$1`,
    [itemId],
  );
  if (!item.rows[0] || Number(item.rows[0].company_id) !== Number(companyId)) {
    throw httpErr(400, 'STOK_YOK', 'Stok bulunamadı veya firma uyumsuz.');
  }
  const w = Number(itemWeight) || Number(quantity) * Number(item.rows[0].gross_weight || item.rows[0].net_weight || 0);
  await assertCapacity(client, containerId, w);

  const r = await client.query(
    `INSERT INTO container_items (company_id, container_id, item_id, lot_id, quantity, uom_code)
     VALUES ($1,$2,$3,$4,$5,$6)
     ON CONFLICT ON CONSTRAINT container_items_unique_uq DO UPDATE
       SET quantity = container_items.quantity + EXCLUDED.quantity
     RETURNING *`,
    [companyId, containerId, itemId, lotId, quantity, uomCode || item.rows[0].uom_code],
  );
  return r.rows[0];
}

async function addChildContainer(client, companyId, parentId, childId) {
  const parent = await client.query(
    `SELECT * FROM containers WHERE id=$1 AND company_id=$2`,
    [parentId, companyId],
  );
  if (!parent.rows[0]) throw httpErr(404, 'KONTEYNER_YOK', 'Üst konteyner yok.');
  if (parent.rows[0].status !== 'OPEN') {
    throw httpErr(409, 'KONTEYNER_DURUM', 'Üst konteyner OPEN değil.');
  }
  return setParent(client, companyId, childId, parentId);
}

async function replaceItems(client, { companyId, containerId, items }) {
  const c = await client.query(
    `SELECT * FROM containers WHERE id=$1 AND company_id=$2 FOR UPDATE`,
    [containerId, companyId],
  );
  if (!c.rows[0]) throw httpErr(404, 'KONTEYNER_YOK', 'Konteyner bulunamadı.');
  if (c.rows[0].status !== 'OPEN') {
    throw httpErr(409, 'KONTEYNER_DURUM', 'Yalnız OPEN konteynerin satırları değiştirilebilir.');
  }
  await client.query(`DELETE FROM container_items WHERE container_id=$1 AND company_id=$2`, [containerId, companyId]);
  const saved = [];
  for (const it of items || []) {
    const itemId = Number(it.item_id);
    const quantity = Number(it.quantity);
    if (!itemId && !(quantity > 0)) continue;
    if (!itemId) throw httpErr(400, 'STOK_YOK', 'Palet satırında stok zorunlu.');
    if (!Number.isFinite(quantity) || quantity <= 0) {
      throw httpErr(400, 'MIKTAR_GECERSIZ', 'Palet satırında miktar sıfırdan büyük olmalı.');
    }
    saved.push(await addItem(client, {
      companyId,
      containerId,
      itemId,
      lotId: it.lot_id || null,
      quantity,
      uomCode: it.uom_code || null,
    }));
  }
  return saved;
}

async function collectTreeItems(client, rootId) {
  const r = await client.query(
    `WITH RECURSIVE tree AS (
       SELECT id FROM containers WHERE id=$1
       UNION ALL
       SELECT c.id FROM containers c JOIN tree t ON c.parent_container_id = t.id
     )
     SELECT ci.*, c.id AS container_id, c.barcode, c.parent_container_id
     FROM container_items ci
     JOIN tree t ON t.id = ci.container_id
     JOIN containers c ON c.id = ci.container_id
     ORDER BY c.id, ci.id`,
    [rootId],
  );
  return r.rows;
}

async function moveContainerAtomic(client, {
  companyId, containerId, targetWarehouseId, targetBinId = null, userCode = null, idempotencyKey = null,
}) {
  const c = await client.query(
    `SELECT * FROM containers WHERE id=$1 AND company_id=$2 FOR UPDATE`,
    [containerId, companyId],
  );
  if (!c.rows[0]) throw httpErr(404, 'KONTEYNER_YOK', 'Konteyner bulunamadı.');
  if (!['OPEN', 'SEALED'].includes(c.rows[0].status)) {
    throw httpErr(409, 'KONTEYNER_DURUM', `Durum ${c.rows[0].status} iken taşınamaz.`);
  }
  const items = await collectTreeItems(client, containerId);
  if (!items.length) {
    await client.query(
      `UPDATE containers SET warehouse_id=$2, bin_id=$3, updated_at=now() WHERE id=$1`,
      [containerId, targetWarehouseId, targetBinId],
    );
    await client.query(
      `WITH RECURSIVE tree AS (
         SELECT id FROM containers WHERE parent_container_id=$1
         UNION ALL
         SELECT c.id FROM containers c JOIN tree t ON c.parent_container_id = t.id
       )
       UPDATE containers SET warehouse_id=$2, bin_id=COALESCE($3, bin_id), updated_at=now()
       WHERE id IN (SELECT id FROM tree)`,
      [containerId, targetWarehouseId, targetBinId],
    );
    return { container: c.rows[0], transaction: null, items: [] };
  }

  // Tekil stok satırları (üst+alt mükerrer önleme: container_items zaten leaf)
  const lines = [];
  for (const it of items) {
    lines.push({
      direction: 'OUT',
      item_id: it.item_id,
      lot_id: it.lot_id,
      quantity: Number(it.quantity),
      uom_code: it.uom_code,
      warehouse_id: c.rows[0].warehouse_id,
      source_bin_id: c.rows[0].bin_id,
      container_id: containerId,
    });
    lines.push({
      direction: 'IN',
      item_id: it.item_id,
      lot_id: it.lot_id,
      quantity: Number(it.quantity),
      uom_code: it.uom_code,
      warehouse_id: targetWarehouseId,
      target_bin_id: targetBinId,
      container_id: containerId,
    });
  }

  const tx = await postStockTransaction(client, {
    companyId,
    movementType: 'CONTAINER_MOVE',
    sourceWarehouseId: c.rows[0].warehouse_id,
    targetWarehouseId,
    status: 'APPROVED',
    userCode,
    idempotencyKey: idempotencyKey || `CTR-MOVE-${containerId}-${targetWarehouseId}-${targetBinId || 0}`,
    description: `Konteyner taşıma ${c.rows[0].barcode}`,
    lines,
  });

  return { container: (await client.query(`SELECT * FROM containers WHERE id=$1`, [containerId])).rows[0], transaction: tx, items };
}

async function unpackContainer(client, { companyId, containerId, userCode = null }) {
  const c = await client.query(
    `SELECT * FROM containers WHERE id=$1 AND company_id=$2 FOR UPDATE`,
    [containerId, companyId],
  );
  if (!c.rows[0]) throw httpErr(404, 'KONTEYNER_YOK', 'Konteyner bulunamadı.');
  if (c.rows[0].status === 'UNPACKED') return c.rows[0];
  if (c.rows[0].status === 'SHIPPED') {
    throw httpErr(409, 'KONTEYNER_DURUM', 'Sevk edilmiş konteyner çözülemez.');
  }

  await client.query(
    `UPDATE containers SET parent_container_id=NULL, updated_at=now()
     WHERE parent_container_id=$1 AND company_id=$2`,
    [containerId, companyId],
  );
  // Ürünler serbest bakiyede kalır (zaten stock_balances'ta); container_items arşiv için silinmez, miktar korunur
  await client.query(
    `UPDATE containers
     SET status='UNPACKED', unpacked_at=now(), parent_container_id=NULL, updated_at=now()
     WHERE id=$1`,
    [containerId],
  );
  void userCode;
  return (await client.query(`SELECT * FROM containers WHERE id=$1`, [containerId])).rows[0];
}

async function sealContainer(client, companyId, containerId) {
  const r = await client.query(
    `UPDATE containers SET status='SEALED', sealed_at=now(), updated_at=now()
     WHERE id=$1 AND company_id=$2 AND status='OPEN'
     RETURNING *`,
    [containerId, companyId],
  );
  if (!r.rows[0]) throw httpErr(409, 'KONTEYNER_DURUM', 'Konteyner kapatılamadı (OPEN olmalı).');
  return r.rows[0];
}

module.exports = {
  createContainer,
  setParent,
  wouldCreateCycle,
  generateSscc,
  assertCapacity,
  addItem,
  replaceItems,
  addChildContainer,
  collectTreeItems,
  moveContainerAtomic,
  unpackContainer,
  sealContainer,
};
