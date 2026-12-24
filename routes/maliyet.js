const express = require('express');
const router = express.Router();
const pool = require('../db');
const { companyIdFromReq } = require('../src/utils/firmaScope');
const { sendRouteError } = require('../src/middleware/errorHandler');
const { withTransaction } = require('../src/utils/withTransaction');
const {
  runCostCalculation, lockCostRun, postCostRunToGl,
} = require('../src/services/maliyetKatmanService');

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

router.get('/kurallar', async (req, res) => {
  try {
    const companyId = firmaZorunlu(req, res);
    if (!companyId) return;
    const r = await pool.query(
      `SELECT * FROM cost_movement_rules WHERE company_id=$1 ORDER BY movement_code`,
      [companyId],
    );
    res.json(r.rows);
  } catch (err) {
    sendRouteError(res, err);
  }
});

router.post('/kurallar', async (req, res) => {
  try {
    const companyId = firmaZorunlu(req, res);
    if (!companyId) return;
    const b = req.body || {};
    if (!b.movement_code || !b.cost_effect) {
      return res.status(400).json({ hata: 'movement_code ve cost_effect zorunlu.' });
    }
    const r = await pool.query(
      `INSERT INTO cost_movement_rules
        (company_id, movement_code, movement_name, cost_effect,
         inventory_account_code, cogs_account_code, variance_account_code, is_active)
       VALUES ($1,$2,$3,$4,$5,$6,$7,COALESCE($8,TRUE))
       RETURNING *`,
      [
        companyId, String(b.movement_code).trim(), b.movement_name || null, b.cost_effect,
        b.inventory_account_code || null, b.cogs_account_code || null,
        b.variance_account_code || null, b.is_active,
      ],
    );
    res.status(201).json(r.rows[0]);
  } catch (err) {
    sendRouteError(res, err);
  }
});

router.put('/kurallar/:id', async (req, res) => {
  try {
    const companyId = firmaZorunlu(req, res);
    if (!companyId) return;
    const b = req.body || {};
    const r = await pool.query(
      `UPDATE cost_movement_rules SET
         movement_name=COALESCE($3,movement_name), cost_effect=COALESCE($4,cost_effect),
         inventory_account_code=COALESCE($5,inventory_account_code),
         cogs_account_code=COALESCE($6,cogs_account_code),
         variance_account_code=COALESCE($7,variance_account_code),
         is_active=COALESCE($8,is_active)
       WHERE id=$1 AND company_id=$2 RETURNING *`,
      [
        req.params.id, companyId, b.movement_name, b.cost_effect,
        b.inventory_account_code, b.cogs_account_code, b.variance_account_code, b.is_active,
      ],
    );
    if (!r.rows[0]) return res.status(404).json({ hata: 'Kural bulunamadı.', kod: 'FIRMA_KAPSAM' });
    res.json(r.rows[0]);
  } catch (err) {
    sendRouteError(res, err);
  }
});

router.delete('/kurallar/:id', async (req, res) => {
  try {
    const companyId = firmaZorunlu(req, res);
    if (!companyId) return;
    const r = await pool.query(
      `UPDATE cost_movement_rules SET is_active=FALSE WHERE id=$1 AND company_id=$2 RETURNING id`,
      [req.params.id, companyId],
    );
    if (!r.rows[0]) return res.status(404).json({ hata: 'Kural bulunamadı.', kod: 'FIRMA_KAPSAM' });
    res.json({ ok: true });
  } catch (err) {
    sendRouteError(res, err);
  }
});

router.get('/calismalar', async (req, res) => {
  try {
    const companyId = firmaZorunlu(req, res);
    if (!companyId) return;
    const r = await pool.query(
      `SELECT * FROM cost_calculation_runs WHERE company_id=$1 ORDER BY id DESC ${require('../src/utils/listeSiniri').listeKuyruk(req, 'LIMIT 500')}`,
      [companyId],
    );
    res.json(r.rows);
  } catch (err) {
    sendRouteError(res, err);
  }
});

router.get('/calismalar/:id', async (req, res) => {
  try {
    const companyId = firmaZorunlu(req, res);
    if (!companyId) return;
    const run = await pool.query(
      `SELECT * FROM cost_calculation_runs WHERE id=$1 AND company_id=$2`,
      [req.params.id, companyId],
    );
    if (!run.rows[0]) return res.status(404).json({ hata: 'Çalışma bulunamadı.', kod: 'FIRMA_KAPSAM' });
    const lines = await pool.query(
      `SELECT l.*, i.item_code, i.item_name
       FROM cost_calculation_lines l
       JOIN items i ON i.id=l.item_id
       WHERE l.run_id=$1 ORDER BY i.item_code`,
      [req.params.id],
    );
    res.json({ ...run.rows[0], lines: lines.rows });
  } catch (err) {
    sendRouteError(res, err);
  }
});

router.post('/hesapla', async (req, res) => {
  try {
    const companyId = firmaZorunlu(req, res);
    if (!companyId) return;
    const b = req.body || {};
    if (!b.period_start || !b.period_end) {
      return res.status(400).json({ hata: 'period_start ve period_end zorunlu.' });
    }
    const result = await withTransaction(pool, (client) => runCostCalculation(client, {
      companyId,
      periodStart: b.period_start,
      periodEnd: b.period_end,
      costingMethod: b.costing_method || 'WEIGHTED_AVG',
      userCode: userCode(req),
    }));
    res.status(201).json(result);
  } catch (err) {
    sendRouteError(res, err);
  }
});

router.post('/calismalar/:id/kilitle', async (req, res) => {
  try {
    const companyId = firmaZorunlu(req, res);
    if (!companyId) return;
    const row = await withTransaction(pool, async (client) => {
      const cur = await client.query(
        `SELECT * FROM cost_calculation_runs WHERE id=$1 AND company_id=$2`,
        [req.params.id, companyId],
      );
      if (!cur.rows[0]) {
        const err = new Error('Çalışma bulunamadı.');
        err.status = 404;
        err.kod = 'FIRMA_KAPSAM';
        throw err;
      }
      return lockCostRun(client, Number(req.params.id));
    });
    res.json(row);
  } catch (err) {
    sendRouteError(res, err);
  }
});

router.post('/calismalar/:id/muhasebelestir', async (req, res) => {
  try {
    const companyId = firmaZorunlu(req, res);
    if (!companyId) return;
    const row = await withTransaction(pool, async (client) => {
      const cur = await client.query(
        `SELECT * FROM cost_calculation_runs WHERE id=$1 AND company_id=$2`,
        [req.params.id, companyId],
      );
      if (!cur.rows[0]) {
        const err = new Error('Çalışma bulunamadı.');
        err.status = 404;
        err.kod = 'FIRMA_KAPSAM';
        throw err;
      }
      return postCostRunToGl(client, Number(req.params.id), { userCode: userCode(req) });
    });
    res.json(row);
  } catch (err) {
    sendRouteError(res, err);
  }
});

router.get('/izleme', async (req, res) => {
  try {
    const companyId = firmaZorunlu(req, res);
    if (!companyId) return;
    const params = [companyId];
    const where = ['COALESCE(h.company_id, i.company_id)=$1'];
    if (req.query.item_id) {
      params.push(Number(req.query.item_id));
      where.push(`s.item_id=$${params.length}`);
    }
    if (req.query.warehouse_id) {
      params.push(Number(req.query.warehouse_id));
      where.push(`h.warehouse_id=$${params.length}`);
    }
    if (req.query.baslangic) {
      params.push(req.query.baslangic);
      where.push(`h.movement_date::date >= $${params.length}::date`);
    }
    if (req.query.bitis) {
      params.push(req.query.bitis);
      where.push(`h.movement_date::date <= $${params.length}::date`);
    }
    const r = await pool.query(
      `SELECT h.movement_date::date AS movement_date, h.movement_no, h.movement_type,
              h.warehouse_id, w.warehouse_code, s.item_id, i.item_code, i.item_name,
              s.direction, s.quantity, COALESCE(s.uom_cost, i.last_cost, 0) AS unit_cost,
              ROUND((s.quantity * COALESCE(s.uom_cost, i.last_cost, 0))::numeric, 2) AS total_cost,
              i.last_cost AS walking_unit_cost
       FROM stock_movement_lines s
       JOIN stock_movements h ON h.id=s.movement_id
       JOIN items i ON i.id=s.item_id
       LEFT JOIN warehouses w ON w.id=h.warehouse_id
       WHERE ${where.join(' AND ')}
       ORDER BY h.movement_date, h.id, s.id
       ${require('../src/utils/listeSiniri').listeKuyruk(req, 'LIMIT 5000')}`,
      params,
    );
    res.json(r.rows);
  } catch (err) {
    sendRouteError(res, err);
  }
});

module.exports = router;
