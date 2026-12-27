const express = require('express');
const router = express.Router();
const pool = require('../db');
const { companyIdFromReq } = require('../src/utils/firmaScope');
const { sendRouteError } = require('../src/middleware/errorHandler');
const { withTransaction } = require('../src/utils/withTransaction');
const { assertTanimKodSabit } = require('../src/utils/tanimKod');
const ambalaj = require('../src/services/ambalajService');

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

// --- Tipler ---
router.get('/tipler', async (req, res) => {
  try {
    const companyId = firmaZorunlu(req, res);
    if (!companyId) return;
    const r = await pool.query(
      `SELECT * FROM container_types WHERE company_id=$1 AND is_active IS DISTINCT FROM FALSE ORDER BY type_code`,
      [companyId],
    );
    res.json(r.rows);
  } catch (err) {
    sendRouteError(res, err);
  }
});

router.get('/tipler/:id', async (req, res) => {
  try {
    const companyId = firmaZorunlu(req, res);
    if (!companyId) return;
    const r = await pool.query(
      `SELECT * FROM container_types WHERE id=$1 AND company_id=$2`,
      [req.params.id, companyId],
    );
    if (!r.rows[0]) return res.status(404).json({ hata: 'Tip bulunamadı.', kod: 'FIRMA_KAPSAM' });
    res.json(r.rows[0]);
  } catch (err) {
    sendRouteError(res, err);
  }
});

router.post('/tipler', async (req, res) => {
  try {
    const companyId = firmaZorunlu(req, res);
    if (!companyId) return;
    const b = req.body || {};
    if (!b.type_code || !b.type_name) {
      return res.status(400).json({ hata: 'type_code ve type_name zorunlu.' });
    }
    const r = await pool.query(
      `INSERT INTO container_types
        (company_id, type_code, type_name, category, tare_weight, max_weight,
         width_mm, length_mm, height_mm, barcode_prefix, is_active)
       VALUES ($1,$2,$3,COALESCE($4,'BOX'),COALESCE($5,0),$6,$7,$8,$9,$10,COALESCE($11,TRUE))
       RETURNING *`,
      [
        companyId, String(b.type_code).trim(), b.type_name, b.category,
        b.tare_weight, b.max_weight, b.width_mm, b.length_mm, b.height_mm,
        b.barcode_prefix, b.is_active,
      ],
    );
    res.status(201).json(r.rows[0]);
  } catch (err) {
    sendRouteError(res, err);
  }
});

router.put('/tipler/:id', async (req, res) => {
  try {
    const companyId = firmaZorunlu(req, res);
    if (!companyId) return;
    const b = req.body || {};
    const mevcut = await pool.query(
      `SELECT type_code FROM container_types WHERE id=$1 AND company_id=$2`,
      [req.params.id, companyId],
    );
    if (!mevcut.rows[0]) return res.status(404).json({ hata: 'Tip bulunamadı.', kod: 'FIRMA_KAPSAM' });
    assertTanimKodSabit(mevcut.rows[0].type_code, b.type_code, 'Ambalaj tipi kodu');
    const r = await pool.query(
      `UPDATE container_types SET
         type_name=COALESCE($3,type_name), category=COALESCE($4,category),
         tare_weight=COALESCE($5,tare_weight), max_weight=COALESCE($6,max_weight),
         width_mm=COALESCE($7,width_mm), length_mm=COALESCE($8,length_mm),
         height_mm=COALESCE($9,height_mm), barcode_prefix=COALESCE($10,barcode_prefix),
         is_active=COALESCE($11,is_active)
       WHERE id=$1 AND company_id=$2 RETURNING *`,
      [
        req.params.id, companyId, b.type_name, b.category, b.tare_weight, b.max_weight,
        b.width_mm, b.length_mm, b.height_mm, b.barcode_prefix, b.is_active,
      ],
    );
    if (!r.rows[0]) return res.status(404).json({ hata: 'Tip bulunamadı.', kod: 'FIRMA_KAPSAM' });
    res.json(r.rows[0]);
  } catch (err) {
    sendRouteError(res, err);
  }
});

router.delete('/tipler/:id', async (req, res) => {
  try {
    const companyId = firmaZorunlu(req, res);
    if (!companyId) return;
    const r = await pool.query(
      `UPDATE container_types SET is_active=FALSE WHERE id=$1 AND company_id=$2 RETURNING id`,
      [req.params.id, companyId],
    );
    if (!r.rows[0]) return res.status(404).json({ hata: 'Tip bulunamadı.', kod: 'FIRMA_KAPSAM' });
    res.json({ ok: true });
  } catch (err) {
    sendRouteError(res, err);
  }
});

// --- Konteynerler ---
router.get('/konteynerler', async (req, res) => {
  try {
    const companyId = firmaZorunlu(req, res);
    if (!companyId) return;
    const params = [companyId];
    const where = ['c.company_id=$1'];
    if (req.query.status) {
      params.push(String(req.query.status).toUpperCase());
      where.push(`c.status=$${params.length}`);
    }
    const r = await pool.query(
      `SELECT c.*, t.type_code, t.type_name, t.category,
              w.warehouse_code, w.warehouse_name, b.bin_code
       FROM containers c
       JOIN container_types t ON t.id=c.container_type_id
       LEFT JOIN warehouses w ON w.id=c.warehouse_id
       LEFT JOIN warehouse_bins b ON b.id=c.bin_id
       WHERE ${where.join(' AND ')}
       ORDER BY c.id DESC ${require('../src/utils/listeSiniri').listeKuyruk(req, 'LIMIT 1500')}`,
      params,
    );
    res.json(r.rows);
  } catch (err) {
    sendRouteError(res, err);
  }
});

router.get('/konteynerler/barkod/:barkod', async (req, res) => {
  try {
    const companyId = firmaZorunlu(req, res);
    if (!companyId) return;
    const r = await pool.query(
      `SELECT c.*, t.type_code, t.category, t.type_name
       FROM containers c JOIN container_types t ON t.id=c.container_type_id
       WHERE c.company_id=$1 AND (c.barcode=$2 OR c.container_code=$2)`,
      [companyId, req.params.barkod],
    );
    if (!r.rows[0]) return res.status(404).json({ hata: 'Konteyner bulunamadı.' });
    const items = await ambalaj.collectTreeItems(pool, r.rows[0].id);
    res.json({ ...r.rows[0], items });
  } catch (err) {
    sendRouteError(res, err);
  }
});

router.get('/konteynerler/:id', async (req, res) => {
  try {
    const companyId = firmaZorunlu(req, res);
    if (!companyId) return;
    const r = await pool.query(
      `SELECT c.*, t.type_code, t.type_name, t.category,
              w.warehouse_code, w.warehouse_name, b.bin_code
       FROM containers c
       JOIN container_types t ON t.id=c.container_type_id
       LEFT JOIN warehouses w ON w.id=c.warehouse_id
       LEFT JOIN warehouse_bins b ON b.id=c.bin_id
       WHERE c.id=$1 AND c.company_id=$2`,
      [req.params.id, companyId],
    );
    if (!r.rows[0]) return res.status(404).json({ hata: 'Konteyner bulunamadı.', kod: 'FIRMA_KAPSAM' });
    const items = await ambalaj.collectTreeItems(pool, r.rows[0].id);
    res.json({ ...r.rows[0], items });
  } catch (err) {
    sendRouteError(res, err);
  }
});

router.post('/konteynerler', async (req, res) => {
  try {
    const companyId = firmaZorunlu(req, res);
    if (!companyId) return;
    const b = req.body || {};
    const row = await withTransaction(pool, async (client) => {
      const created = await ambalaj.createContainer(client, {
        companyId,
        containerTypeId: Number(b.container_type_id),
        parentContainerId: b.parent_container_id || null,
        warehouseId: b.warehouse_id || null,
        binId: b.bin_id || null,
        description: b.description || null,
        barcode: b.barcode || null,
        containerCode: b.container_code || null,
      });
      if (Array.isArray(b.items) && b.items.length) {
        await ambalaj.replaceItems(client, { companyId, containerId: created.id, items: b.items });
      }
      const items = await ambalaj.collectTreeItems(client, created.id);
      return { ...created, items };
    });
    res.status(201).json(row);
  } catch (err) {
    sendRouteError(res, err);
  }
});

router.put('/konteynerler/:id', async (req, res) => {
  try {
    const companyId = firmaZorunlu(req, res);
    if (!companyId) return;
    const b = req.body || {};
    const row = await withTransaction(pool, async (client) => {
      const cur = await client.query(
        `SELECT * FROM containers WHERE id=$1 AND company_id=$2 FOR UPDATE`,
        [req.params.id, companyId],
      );
      if (!cur.rows[0]) {
        const err = new Error('Konteyner bulunamadı.');
        err.status = 404;
        err.kod = 'FIRMA_KAPSAM';
        throw err;
      }
      if (cur.rows[0].status !== 'OPEN') {
        const err = new Error('Yalnız OPEN konteyner düzeltilebilir.');
        err.status = 409;
        err.kod = 'KONTEYNER_DURUM';
        throw err;
      }
      if (b.parent_container_id !== undefined) {
        await ambalaj.setParent(client, companyId, Number(req.params.id), b.parent_container_id || null);
      }
      const upd = await client.query(
        `UPDATE containers SET
           description=COALESCE($3,description),
           warehouse_id=COALESCE($4,warehouse_id),
           bin_id=COALESCE($5,bin_id),
           updated_at=now()
         WHERE id=$1 AND company_id=$2 RETURNING *`,
        [req.params.id, companyId, b.description, b.warehouse_id || null, b.bin_id || null],
      );
      if (Array.isArray(b.items)) {
        await ambalaj.replaceItems(client, { companyId, containerId: Number(req.params.id), items: b.items });
      }
      const items = await ambalaj.collectTreeItems(client, Number(req.params.id));
      return { ...upd.rows[0], items };
    });
    res.json(row);
  } catch (err) {
    sendRouteError(res, err);
  }
});

router.post('/konteynerler/:id/urun', async (req, res) => {
  try {
    const companyId = firmaZorunlu(req, res);
    if (!companyId) return;
    const b = req.body || {};
    const row = await withTransaction(pool, (client) => ambalaj.addItem(client, {
      companyId,
      containerId: Number(req.params.id),
      itemId: Number(b.item_id),
      lotId: b.lot_id || null,
      quantity: Number(b.quantity),
      uomCode: b.uom_code || null,
    }));
    res.status(201).json(row);
  } catch (err) {
    sendRouteError(res, err);
  }
});

router.post('/konteynerler/:id/alt-konteyner', async (req, res) => {
  try {
    const companyId = firmaZorunlu(req, res);
    if (!companyId) return;
    const childId = Number(req.body?.child_container_id || req.body?.container_id);
    const row = await withTransaction(pool, (client) => ambalaj.addChildContainer(
      client, companyId, Number(req.params.id), childId,
    ));
    res.json(row);
  } catch (err) {
    sendRouteError(res, err);
  }
});

router.post('/konteynerler/:id/kapat', async (req, res) => {
  try {
    const companyId = firmaZorunlu(req, res);
    if (!companyId) return;
    const row = await withTransaction(pool, (client) => ambalaj.sealContainer(client, companyId, Number(req.params.id)));
    res.json(row);
  } catch (err) {
    sendRouteError(res, err);
  }
});

router.post('/konteynerler/:id/coz', async (req, res) => {
  try {
    const companyId = firmaZorunlu(req, res);
    if (!companyId) return;
    const row = await withTransaction(pool, (client) => ambalaj.unpackContainer(client, {
      companyId, containerId: Number(req.params.id), userCode: userCode(req),
    }));
    res.json(row);
  } catch (err) {
    sendRouteError(res, err);
  }
});

router.post('/konteynerler/:id/tasi', async (req, res) => {
  try {
    const companyId = firmaZorunlu(req, res);
    if (!companyId) return;
    const b = req.body || {};
    const result = await withTransaction(pool, (client) => ambalaj.moveContainerAtomic(client, {
      companyId,
      containerId: Number(req.params.id),
      targetWarehouseId: Number(b.target_warehouse_id),
      targetBinId: b.target_bin_id || null,
      userCode: userCode(req),
      idempotencyKey: b.idempotency_key || null,
    }));
    res.status(201).json(result);
  } catch (err) {
    sendRouteError(res, err);
  }
});

module.exports = router;
