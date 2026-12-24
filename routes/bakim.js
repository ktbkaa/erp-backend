'use strict';

const express = require('express');
const router = express.Router();
const pool = require('../db');
const svc = require('../src/services/bakimService');
const { companyIdFromReq } = require('../src/utils/firmaScope');

function companyOf(req, body = {}) {
  return companyIdFromReq(req) || Number(body.company_id || req.query.company_id) || null;
}

function sendErr(res, err) {
  const status = err.status || 400;
  res.status(status).json({ hata: err.message, kod: err.kod || err.code || 'BAKIM_HATA' });
}

async function withTx(fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

const RESOURCES = {
  catilar: {
    table: 'mnt_roofs',
    fields: ['company_id', 'plant_id', 'roof_code', 'roof_name', 'description', 'is_active'],
    required: ['roof_code', 'roof_name'],
    search: ['roof_code', 'roof_name'],
  },
  ekipler: {
    table: 'mnt_teams',
    fields: ['company_id', 'roof_id', 'team_code', 'team_name', 'description', 'is_active'],
    required: ['team_code', 'team_name'],
    search: ['team_code', 'team_name'],
  },
  'ekip-personel': {
    table: 'mnt_team_members',
    fields: ['company_id', 'team_id', 'employee_id', 'duty_name', 'is_active'],
    required: ['team_id', 'employee_id'],
    search: ['duty_name'],
  },
  'cati-lokasyonlar': {
    table: 'mnt_roof_locations',
    fields: ['company_id', 'plant_id', 'roof_id', 'location_id', 'group_code', 'group_name', 'work_kind', 'address', 'is_active'],
    required: ['roof_id', 'group_code', 'group_name'],
    search: ['group_code', 'group_name'],
  },
  'lokasyon-tipleri': {
    table: 'mnt_location_types',
    fields: ['company_id', 'type_code', 'type_name', 'is_active'],
    required: ['type_code', 'type_name'],
    search: ['type_code', 'type_name'],
  },
  lokasyonlar: {
    table: 'mnt_locations',
    fields: ['company_id', 'plant_id', 'location_code', 'location_name', 'location_type_id', 'address1', 'address2', 'country_id', 'city_id', 'district_id', 'latitude', 'longitude', 'description', 'is_active'],
    required: ['location_name', 'location_type_id'],
    search: ['location_code', 'location_name'],
  },
  'lokasyon-ekipmanlar': {
    table: 'mnt_location_equipment',
    fields: ['company_id', 'plant_id', 'location_id', 'equipment_id', 'roof_location_id', 'is_active'],
    required: ['location_id', 'equipment_id'],
    search: [],
  },
  'lokasyon-kategorileri': {
    table: 'mnt_location_category_defs',
    fields: ['company_id', 'field_no', 'field_code', 'field_name', 'is_active'],
    required: ['field_code', 'field_name'],
    search: ['field_code', 'field_name'],
  },
  'ekipman-tipleri': {
    table: 'mnt_equipment_types',
    fields: ['company_id', 'type_code', 'type_name', 'is_active'],
    required: ['type_code', 'type_name'],
    search: ['type_code', 'type_name'],
  },
  ekipmanlar: {
    table: 'mnt_equipment',
    fields: ['company_id', 'plant_id', 'equipment_type_id', 'equipment_code', 'equipment_name', 'serial_no', 'warranty_start', 'warranty_end', 'item_id', 'work_station_id', 'description', 'is_active'],
    required: ['equipment_name', 'equipment_type_id'],
    search: ['equipment_code', 'equipment_name'],
  },
  'ekipman-kategorileri': {
    table: 'mnt_equipment_category_defs',
    fields: ['company_id', 'field_no', 'field_code', 'field_name', 'is_active'],
    required: ['field_code', 'field_name'],
    search: ['field_code', 'field_name'],
  },
  olcumler: {
    table: 'mnt_measurements',
    fields: ['company_id', 'roof_id', 'measure_code', 'measure_name', 'description', 'measure_type', 'unit_id', 'is_active'],
    required: ['measure_code', 'measure_name', 'measure_type'],
    search: ['measure_code', 'measure_name'],
  },
  cihazlar: {
    table: 'mnt_devices',
    fields: ['company_id', 'roof_id', 'location_id', 'equipment_id', 'measure_id', 'device_code', 'device_name', 'protocol', 'is_active'],
    required: ['device_code', 'device_name'],
    search: ['device_code', 'device_name'],
  },
  'is-emri-tipleri': {
    table: 'mnt_order_types',
    fields: ['company_id', 'type_code', 'type_name', 'process_kind', 'is_active'],
    required: ['type_code', 'type_name'],
    search: ['type_code', 'type_name'],
  },
  'ariza-tipleri': {
    table: 'mnt_fault_types',
    fields: ['company_id', 'type_code', 'type_name', 'is_active'],
    required: ['type_code', 'type_name'],
    search: ['type_code', 'type_name'],
  },
  arizalar: {
    table: 'mnt_faults',
    fields: ['company_id', 'plant_id', 'roof_id', 'location_id', 'equipment_id', 'fault_type_id', 'order_type_id', 'document_no', 'document_date', 'fault_start', 'fault_end', 'team_id', 'description'],
    required: ['equipment_id'],
    search: ['document_no', 'description'],
    readonlyCreate: true,
  },
  periyodik: {
    table: 'mnt_periodic_plans',
    fields: ['company_id', 'plant_id', 'roof_id', 'location_id', 'equipment_id', 'order_type_id', 'plan_no', 'team_id', 'calendar_id', 'is_active'],
    required: ['equipment_id'],
    search: ['plan_no'],
  },
  kestirimci: {
    table: 'mnt_predictive',
    fields: ['company_id', 'plant_id', 'roof_id', 'predictive_code', 'predictive_name', 'location_id', 'equipment_id', 'order_type_id', 'team_id', 'is_active'],
    required: ['predictive_name'],
    search: ['predictive_code', 'predictive_name'],
  },
  takvimler: {
    table: 'work_calendars',
    fields: ['company_id', 'plant_id', 'calendar_code', 'calendar_name', 'is_active', 'work_days', 'holiday_rule'],
    required: ['calendar_code', 'calendar_name'],
    search: ['calendar_code', 'calendar_name'],
  },
  tarihce: {
    table: 'mnt_history',
    fields: ['company_id', 'event_kind', 'entity_kind', 'entity_id', 'detail'],
    required: [],
    search: ['event_kind', 'detail'],
    readonly: true,
  },
};

function listSql(def) {
  if (def.table === 'mnt_location_equipment') {
    return `SELECT le.*, l.location_code, l.location_name, e.equipment_code, e.equipment_name,
              et.type_name AS equipment_type, e.item_id, e.work_station_id, c.company_name, p.plant_name
            FROM mnt_location_equipment le
            JOIN mnt_locations l ON l.id = le.location_id
            JOIN mnt_equipment e ON e.id = le.equipment_id
            LEFT JOIN mnt_equipment_types et ON et.id = e.equipment_type_id
            LEFT JOIN companies c ON c.id = le.company_id
            LEFT JOIN plants p ON p.id = le.plant_id`;
  }
  if (def.table === 'mnt_roof_locations') {
    return `SELECT rl.*, r.roof_name, r.roof_code, l.location_code, l.location_name, c.company_name, p.plant_name
            FROM mnt_roof_locations rl
            JOIN mnt_roofs r ON r.id = rl.roof_id
            LEFT JOIN mnt_locations l ON l.id = rl.location_id
            LEFT JOIN companies c ON c.id = rl.company_id
            LEFT JOIN plants p ON p.id = rl.plant_id`;
  }
  return `SELECT * FROM ${def.table}`;
}

router.get('/lookup/lokasyonlar', async (req, res) => {
  try {
    const companyId = companyOf(req);
    const params = [];
    let sql = 'SELECT id, location_code, location_name, company_id, plant_id FROM mnt_locations WHERE is_active=true';
    if (companyId) { params.push(companyId); sql += ` AND company_id=$${params.length}`; }
    if (req.query.roof_id) {
      params.push(req.query.roof_id);
      sql += ` AND id IN (SELECT location_id FROM mnt_roof_locations WHERE roof_id=$${params.length} AND is_active=true AND location_id IS NOT NULL)`;
    }
    sql += ` ORDER BY location_code${require('../src/utils/listeSiniri').listeKuyruk(req, 'LIMIT 300')}`;
    const r = await pool.query(sql, params);
    res.json(r.rows);
  } catch (err) { sendErr(res, err); }
});

router.get('/lookup/ekipmanlar', async (req, res) => {
  try {
    const companyId = companyOf(req);
    const params = [];
    let sql = 'SELECT id, equipment_code, equipment_name, company_id FROM mnt_equipment WHERE is_active=true';
    if (companyId) { params.push(companyId); sql += ` AND company_id=$${params.length}`; }
    if (req.query.location_id) {
      params.push(req.query.location_id);
      sql += ` AND id IN (SELECT equipment_id FROM mnt_location_equipment WHERE location_id=$${params.length} AND is_active=true)`;
    }
    sql += ` ORDER BY equipment_code${require('../src/utils/listeSiniri').listeKuyruk(req, 'LIMIT 300')}`;
    const r = await pool.query(sql, params);
    res.json(r.rows);
  } catch (err) { sendErr(res, err); }
});

router.get('/is-emirleri', async (req, res) => {
  try {
    const companyId = companyOf(req);
    const params = [];
    let sql = `SELECT m.*, r.roof_name, l.location_name, e.equipment_name AS kart_adi
               FROM maintenance_orders m
               LEFT JOIN mnt_roofs r ON r.id = m.roof_id
               LEFT JOIN mnt_locations l ON l.id = m.location_id
               LEFT JOIN mnt_equipment e ON e.id = m.equipment_id
               WHERE 1=1`;
    if (companyId) { params.push(companyId); sql += ` AND m.company_id=$${params.length}`; }
    if (req.query.status) { params.push(req.query.status); sql += ` AND m.status=$${params.length}`; }
    sql += ` ORDER BY m.id DESC${require('../src/utils/listeSiniri').listeKuyruk(req, 'LIMIT 500')}`;
    const r = await pool.query(sql, params);
    res.json(r.rows);
  } catch (err) { sendErr(res, err); }
});

router.get('/is-emirleri/:id', async (req, res) => {
  try {
    const r = await pool.query('SELECT * FROM maintenance_orders WHERE id=$1', [req.params.id]);
    if (!r.rows[0]) return res.status(404).json({ hata: 'İş emri bulunamadı.' });
    const companyId = companyOf(req);
    if (companyId && Number(r.rows[0].company_id) !== Number(companyId)) {
      return res.status(404).json({ hata: 'İş emri bulunamadı.', kod: 'FIRMA_KAPSAM' });
    }
    const [labor, parts, services, tools, notes, hist] = await Promise.all([
      pool.query('SELECT * FROM mnt_order_labor WHERE order_id=$1 ORDER BY id', [req.params.id]),
      pool.query('SELECT * FROM mnt_order_parts WHERE order_id=$1 ORDER BY id', [req.params.id]),
      pool.query('SELECT * FROM mnt_order_services WHERE order_id=$1 ORDER BY id', [req.params.id]),
      pool.query('SELECT * FROM mnt_order_tools WHERE order_id=$1 ORDER BY id', [req.params.id]),
      pool.query(`SELECT * FROM mnt_notes WHERE owner_kind='IS_EMRI' AND owner_id=$1 ORDER BY id`, [req.params.id]),
      pool.query(`SELECT * FROM mnt_history WHERE entity_kind='IS_EMRI' AND entity_id=$1 ORDER BY id`, [req.params.id]),
    ]);
    const sum = (rows, key) => rows.reduce((a, x) => a + Number(x[key] || 0), 0);
    res.json({
      ...r.rows[0],
      iscilik: labor.rows,
      yedek_parca: parts.rows,
      hizmet: services.rows,
      alet: tools.rows,
      notlar: notes.rows,
      tarihce: hist.rows,
      toplamlar: {
        iscilik: sum(labor.rows, 'line_total'),
        hizmet: sum(services.rows, 'line_total'),
        alet: sum(tools.rows, 'line_total'),
      },
    });
  } catch (err) { sendErr(res, err); }
});

router.post('/is-emirleri', async (req, res) => {
  try {
    const body = { ...(req.body || {}) };
    body.company_id = companyOf(req, body) || body.company_id;
    const row = await withTx(async (client) => {
      const created = await svc.createOrder(client, body, svc.userCode(req));
      await syncOrderLines(client, created.id, body);
      return created;
    });
    res.status(201).json(row);
  } catch (err) { sendErr(res, err); }
});

router.put('/is-emirleri/:id', async (req, res) => {
  try {
    const b = req.body || {};
    const row = await withTx(async (client) => {
      const mevcut = await client.query('SELECT status FROM maintenance_orders WHERE id=$1', [req.params.id]);
      if (!mevcut.rows[0]) return null;
      const { assertPutDurumSabit } = require('../src/utils/putDurum');
      assertPutDurumSabit(mevcut.rows[0].status, b);
      const r = await client.query(
        `UPDATE maintenance_orders SET description=COALESCE($2::text, description), team_id=COALESCE($3::int, team_id),
          planned_start=COALESCE($4::timestamptz, planned_start), planned_end=COALESCE($5::timestamptz, planned_end),
          close_reason=COALESCE($6::varchar, close_reason), updated_at=NOW()
         WHERE id=$1 RETURNING *`,
        [req.params.id, b.description ?? null, b.team_id ?? null, b.planned_start ?? null, b.planned_end ?? null, b.close_reason ?? null],
      );
      if (r.rows[0]) await syncOrderLines(client, req.params.id, b);
      return r.rows[0];
    });
    if (!row) return res.status(404).json({ hata: 'İş emri bulunamadı.' });
    res.json(row);
  } catch (err) { sendErr(res, err); }
});

router.post('/is-emirleri/:id/durum', async (req, res) => {
  try {
    const row = await withTx((client) => svc.changeStatus(client, req.params.id, req.body?.status, svc.userCode(req), req.body || {}));
    res.json(row);
  } catch (err) { sendErr(res, err); }
});

router.post('/is-emirleri/:id/yeniden-ac', async (req, res) => {
  try {
    const row = await withTx((client) => svc.changeStatus(client, req.params.id, 'Devam Ediyor', svc.userCode(req), { reopen: true }));
    res.json(row);
  } catch (err) { sendErr(res, err); }
});

router.post('/is-emirleri/:id/kapat', async (req, res) => {
  try {
    const row = await withTx(async (client) => {
      const cur = await client.query('SELECT status FROM maintenance_orders WHERE id=$1', [req.params.id]);
      if (cur.rows[0]?.status === 'Tamamlandi' || cur.rows[0]?.status === 'Tamam') {
        return svc.changeStatus(client, req.params.id, 'Kapatildi', svc.userCode(req), { close_reason: req.body?.close_reason || req.body?.resolution_notes });
      }
      if (['Acik', 'Devam', 'Yeni', 'Planlandi', 'Atandi', 'Devam Ediyor', 'Beklemede'].includes(cur.rows[0]?.status)) {
        if (cur.rows[0].status === 'Acik' || cur.rows[0].status === 'Devam') {
          const r = await client.query(
            `UPDATE maintenance_orders SET status='Tamam', completed_at=NOW(), resolution_notes=COALESCE($2, resolution_notes), updated_at=NOW() WHERE id=$1 RETURNING *`,
            [req.params.id, req.body?.resolution_notes || null],
          );
          return r.rows[0];
        }
      }
      return svc.changeStatus(client, req.params.id, 'Kapatildi', svc.userCode(req), { close_reason: req.body?.close_reason });
    });
    res.json(row);
  } catch (err) { sendErr(res, err); }
});

for (const kind of ['iscilik', 'yedek-parca', 'hizmet', 'alet']) {
  router.get(`/is-emirleri/:id/${kind}`, async (req, res) => {
    try {
      const r = await pool.query(`SELECT * FROM ${svc.LINE_TABLE[kind]} WHERE order_id=$1 ORDER BY id`, [req.params.id]);
      res.json(r.rows);
    } catch (err) { sendErr(res, err); }
  });
  router.post(`/is-emirleri/:id/${kind}`, async (req, res) => {
    try {
      const row = await withTx((client) => svc.saveLine(client, kind, req.params.id, req.body || {}));
      res.status(201).json(row);
    } catch (err) { sendErr(res, err); }
  });
  router.put(`/is-emirleri/:id/${kind}/:satirId`, async (req, res) => {
    try {
      const row = await withTx((client) => svc.saveLine(client, kind, req.params.id, req.body || {}, req.params.satirId));
      if (!row) return res.status(404).json({ hata: 'Satır bulunamadı.' });
      res.json(row);
    } catch (err) { sendErr(res, err); }
  });
  router.post(`/is-emirleri/:id/${kind}/:satirId/kopyala`, async (req, res) => {
    try {
      const src = await pool.query(`SELECT * FROM ${svc.LINE_TABLE[kind]} WHERE id=$1 AND order_id=$2`, [req.params.satirId, req.params.id]);
      if (!src.rows[0]) return res.status(404).json({ hata: 'Satır bulunamadı.' });
      const row = await withTx((client) => svc.saveLine(client, kind, req.params.id, src.rows[0]));
      res.status(201).json(row);
    } catch (err) { sendErr(res, err); }
  });
  router.delete(`/is-emirleri/:id/${kind}/:satirId`, async (req, res) => {
    try {
      await pool.query(`DELETE FROM ${svc.LINE_TABLE[kind]} WHERE id=$1 AND order_id=$2`, [req.params.satirId, req.params.id]);
      res.json({ ok: true });
    } catch (err) { sendErr(res, err); }
  });
}

router.post('/is-emirleri/:id/yedek-parca/:satirId/cikis', async (req, res) => {
  try {
    const row = await withTx((client) => svc.issuePart(client, req.params.id, req.params.satirId, req.body?.onay === true, svc.userCode(req)));
    res.json(row);
  } catch (err) { sendErr(res, err); }
});

router.post('/is-emirleri/:id/notlar', async (req, res) => {
  try {
    const order = await pool.query('SELECT company_id FROM maintenance_orders WHERE id=$1', [req.params.id]);
    if (!order.rows[0]) return res.status(404).json({ hata: 'İş emri bulunamadı.' });
    if (!req.body?.note_text) return res.status(400).json({ hata: 'Not zorunlu.' });
    const r = await pool.query(
      `INSERT INTO mnt_notes (company_id, owner_kind, owner_id, note_text, created_by) VALUES ($1,'IS_EMRI',$2,$3,$4) RETURNING *`,
      [order.rows[0].company_id, req.params.id, req.body.note_text, svc.userCode(req)],
    );
    res.status(201).json(r.rows[0]);
  } catch (err) { sendErr(res, err); }
});

router.post('/arizalar', async (req, res) => {
  try {
    const body = { ...(req.body || {}) };
    body.company_id = companyOf(req, body) || body.company_id;
    const result = await withTx((client) => svc.createFault(client, body, svc.userCode(req)));
    res.status(201).json(result);
  } catch (err) { sendErr(res, err); }
});

router.post('/toplu-ariza', async (req, res) => {
  const body = req.body || {};
  const companyId = companyOf(req, body) || body.company_id;
  const items = Array.isArray(body.kalemler)
    ? body.kalemler.filter((x) => x && x.equipment_id)
    : [];
  if (!companyId || !body.roof_id || !items.length) {
    return res.status(400).json({ hata: 'Firma, çatı ve ekipman listesi zorunlu.' });
  }
  try {
    const batch = await pool.query(
      `INSERT INTO mnt_fault_batches (company_id, plant_id, roof_id, fault_type_id, order_type_id, document_date, fault_start, team_id, description, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
      [companyId, body.plant_id || null, body.roof_id, body.fault_type_id || null, body.order_type_id || null,
        body.document_date || new Date().toISOString().slice(0, 10), body.fault_start || new Date().toISOString(),
        body.team_id || null, body.description || null, svc.userCode(req)],
    );
    const results = [];
    for (const item of items) {
      try {
        const created = await withTx((client) => svc.createFault(client, {
          ...body,
          company_id: companyId,
          location_id: item.location_id,
          equipment_id: item.equipment_id,
          batch_id: batch.rows[0].id,
        }, svc.userCode(req)));
        await pool.query(
          `INSERT INTO mnt_fault_batch_lines (company_id, batch_id, location_id, equipment_id, fault_id, maintenance_order_id, status)
           VALUES ($1,$2,$3,$4,$5,$6,'OK')`,
          [companyId, batch.rows[0].id, item.location_id || null, item.equipment_id, created.fault.id, created.order.id],
        );
        results.push({ equipment_id: item.equipment_id, ok: true, fault_id: created.fault.id, order_id: created.order.id, order_no: created.order.order_no });
      } catch (err) {
        await pool.query(
          `INSERT INTO mnt_fault_batch_lines (company_id, batch_id, location_id, equipment_id, status, error_text)
           VALUES ($1,$2,$3,$4,'HATA',$5)`,
          [companyId, batch.rows[0].id, item.location_id || null, null, err.message],
        );
        results.push({ equipment_id: item.equipment_id, ok: false, hata: err.message });
      }
    }
    const ok = results.filter((x) => x.ok).length;
    await pool.query('UPDATE mnt_fault_batches SET success_count=$2, fail_count=$3 WHERE id=$1', [batch.rows[0].id, ok, results.length - ok]);
    res.status(201).json({
      batch_id: batch.rows[0].id,
      davranis: 'Her ekipman kendi transaction içinde kaydedilir. Başarılı satırlar kalır, hatalı satırlar geri alınır ve raporlanır.',
      basarili: results.filter((x) => x.ok),
      hatali: results.filter((x) => !x.ok),
      sonuclar: results,
    });
  } catch (err) { sendErr(res, err); }
});

router.get('/toplu-ariza', async (req, res) => {
  try {
    const companyId = companyOf(req);
    const r = await pool.query(
      `SELECT * FROM mnt_fault_batches WHERE ($1::int IS NULL OR company_id=$1) ORDER BY id DESC ${require('../src/utils/listeSiniri').listeKuyruk(req, 'LIMIT 200')}`,
      [companyId],
    );
    res.json(r.rows);
  } catch (err) { sendErr(res, err); }
});

router.get('/toplu-ariza/:id', async (req, res) => {
  try {
    if (!/^\d+$/.test(req.params.id)) return res.status(404).json({ hata: 'Toplu arıza bildirimi bulunamadı.' });
    const companyId = companyOf(req);
    const b = await pool.query('SELECT * FROM mnt_fault_batches WHERE id=$1', [req.params.id]);
    if (!b.rows[0] || (companyId && Number(b.rows[0].company_id) !== Number(companyId))) {
      return res.status(404).json({ hata: 'Toplu arıza bildirimi bulunamadı.', kod: 'FIRMA_KAPSAM' });
    }
    const lines = await pool.query(
      `SELECT l.*, e.equipment_code, e.equipment_name, lo.location_name
       FROM mnt_fault_batch_lines l
       LEFT JOIN mnt_equipment e ON e.id = l.equipment_id
       LEFT JOIN mnt_locations lo ON lo.id = l.location_id
       WHERE l.batch_id=$1 ORDER BY l.id`,
      [req.params.id],
    );
    res.json({ ...b.rows[0], kalemler: lines.rows });
  } catch (err) { sendErr(res, err); }
});

router.post('/olcum-kayitlari', async (req, res) => {
  try {
    const result = await withTx((client) => svc.recordReading(client, req.body || {}, 'MANUEL'));
    res.status(result.duplicate ? 200 : 201).json(result);
  } catch (err) { sendErr(res, err); }
});

router.get('/olcum-kayitlari', async (req, res) => {
  try {
    const companyId = companyOf(req);
    const r = await pool.query(
      `SELECT * FROM mnt_measurement_readings WHERE ($1::int IS NULL OR company_id=$1) ORDER BY id DESC ${require('../src/utils/listeSiniri').listeKuyruk(req, 'LIMIT 300')}`,
      [companyId],
    );
    res.json(r.rows);
  } catch (err) { sendErr(res, err); }
});

async function ingestDevice(req, res) {
  try {
    const key = req.get('x-device-key') || req.body?.api_key;
    const code = req.get('x-device-code') || req.body?.device_code;
    if (!key || !code) return res.status(401).json({ hata: 'Cihaz kimliği gerekli.', kod: 'CIHAZ_KIMLIK' });
    const dev = await pool.query('SELECT * FROM mnt_devices WHERE device_code=$1 AND is_active=true', [code]);
    if (!dev.rows[0] || dev.rows[0].api_key_hash !== svc.hashKey(key)) {
      return res.status(401).json({ hata: 'Cihaz kimliği geçersiz.', kod: 'CIHAZ_KIMLIK' });
    }
    const device = dev.rows[0];
    const result = await withTx((client) => svc.recordReading(client, {
      ...(req.body || {}),
      measure_id: req.body?.measure_id || device.measure_id,
      equipment_id: req.body?.equipment_id || device.equipment_id,
      device_id: device.id,
      source_ref: device.device_code,
      idempotency_key: req.body?.idempotency_key || req.get('x-idempotency-key') || null,
    }, 'CIHAZ'));
    res.status(result.duplicate ? 200 : 201).json(result);
  } catch (err) { sendErr(res, err); }
}

router.post('/cihaz-verisi', ingestDevice);

router.post('/periyodik/:id/takvim', async (req, res) => {
  try {
    const plan = await pool.query('SELECT company_id FROM mnt_periodic_plans WHERE id=$1', [req.params.id]);
    if (!plan.rows[0]) return res.status(404).json({ hata: 'Plan bulunamadı.' });
    const b = req.body || {};
    const base = b.last_order_date || new Date().toISOString().slice(0, 10);
    const rawNext = svc.addCycle(base, b.cycle_value, b.cycle_unit);
    const next = await svc.shiftWorkday(pool, rawNext, b.calendar_id || null, b.holiday_rule || 'sonraki');
    const r = await pool.query(
      `INSERT INTO mnt_periodic_calendar (company_id, plan_id, cycle_value, cycle_unit, last_order_date, next_order_date, calendar_id, holiday_rule)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
       ON CONFLICT (plan_id) DO UPDATE SET cycle_value=EXCLUDED.cycle_value, cycle_unit=EXCLUDED.cycle_unit,
         last_order_date=EXCLUDED.last_order_date, next_order_date=EXCLUDED.next_order_date,
         calendar_id=EXCLUDED.calendar_id, holiday_rule=EXCLUDED.holiday_rule
       RETURNING *`,
      [plan.rows[0].company_id, req.params.id, b.cycle_value, b.cycle_unit, base, next, b.calendar_id || null, b.holiday_rule || 'sonraki'],
    );
    await pool.query('UPDATE mnt_periodic_plans SET next_order_date=$2, last_order_date=$3 WHERE id=$1', [req.params.id, next, base]);
    res.status(201).json(r.rows[0]);
  } catch (err) { sendErr(res, err); }
});

router.post('/periyodik/:id/olcum-periyot', async (req, res) => {
  try {
    const plan = await pool.query('SELECT company_id FROM mnt_periodic_plans WHERE id=$1', [req.params.id]);
    if (!plan.rows[0]) return res.status(404).json({ hata: 'Plan bulunamadı.' });
    const b = req.body || {};
    const measure = await pool.query('SELECT measure_type FROM mnt_measurements WHERE id=$1', [b.measure_id]);
    if (!measure.rows[0]) return res.status(400).json({ hata: 'Ölçüm bulunamadı.' });
    const last = Number(b.last_value || 0);
    const current = Number(b.current_value || last);
    const next = last + Number(b.cycle_value);
    const pct = svc.completionPct(last, current, b.cycle_value);
    const r = await pool.query(
      `INSERT INTO mnt_periodic_measure (company_id, plan_id, measure_id, measure_type, cycle_value, last_value, current_value, next_value, completion_pct)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
       ON CONFLICT (plan_id) DO UPDATE SET measure_id=EXCLUDED.measure_id, cycle_value=EXCLUDED.cycle_value,
         last_value=EXCLUDED.last_value, current_value=EXCLUDED.current_value, next_value=EXCLUDED.next_value, completion_pct=EXCLUDED.completion_pct
       RETURNING *`,
      [plan.rows[0].company_id, req.params.id, b.measure_id, measure.rows[0].measure_type, b.cycle_value, last, current, next, pct],
    );
    res.status(201).json(r.rows[0]);
  } catch (err) { sendErr(res, err); }
});

router.get('/periyodik/:id/ozet', async (req, res) => {
  try {
    const plan = await pool.query('SELECT * FROM mnt_periodic_plans WHERE id=$1', [req.params.id]);
    if (!plan.rows[0]) return res.status(404).json({ hata: 'Plan bulunamadı.' });
    const cal = await pool.query('SELECT * FROM mnt_periodic_calendar WHERE plan_id=$1', [req.params.id]);
    const mea = await pool.query('SELECT * FROM mnt_periodic_measure WHERE plan_id=$1', [req.params.id]);
    res.json({ ...plan.rows[0], takvim: cal.rows[0] || null, olcum: mea.rows[0] || null, is_emri_sayisi: plan.rows[0].order_count });
  } catch (err) { sendErr(res, err); }
});

router.post('/periyodik/:id/tetikle', async (req, res) => {
  try {
    const order = await withTx((client) => svc.triggerPeriodic(client, Number(req.params.id), null, req.body?.neden || null));
    res.json({ order, tekrar: Boolean(order) });
  } catch (err) { sendErr(res, err); }
});

router.post('/periyodik/tetikle', async (req, res) => {
  try {
    const created = await svc.triggerDuePlans(companyOf(req, req.body || {}));
    res.json({ adet: created.length, kayitlar: created });
  } catch (err) { sendErr(res, err); }
});

router.post('/periyodik/:id/olcum-duzelt', async (req, res) => {
  try {
    const mea = await pool.query('SELECT * FROM mnt_periodic_measure WHERE plan_id=$1', [req.params.id]);
    if (!mea.rows[0]) return res.status(404).json({ hata: 'Ölçüm periyodu yok.' });
    const current = Number(req.body?.current_value);
    if (!Number.isFinite(current)) return res.status(400).json({ hata: 'Düzeltme değeri gerekli.' });
    const pct = svc.completionPct(mea.rows[0].last_value, current, mea.rows[0].cycle_value);
    const r = await pool.query(
      'UPDATE mnt_periodic_measure SET current_value=$2, completion_pct=$3 WHERE plan_id=$1 RETURNING *',
      [req.params.id, current, pct],
    );
    await pool.query(
      `INSERT INTO mnt_history (company_id, event_kind, entity_kind, entity_id, detail, created_by)
       VALUES ($1,'OLCUM_DUZELTME','PERIYODIK',$2,$3,$4)`,
      [mea.rows[0].company_id, req.params.id, req.body?.neden || 'Sayaç düzeltmesi', svc.userCode(req)],
    );
    res.json(r.rows[0]);
  } catch (err) { sendErr(res, err); }
});

router.post('/kestirimci/:id/limitler', async (req, res) => {
  try {
    const pred = await pool.query('SELECT * FROM mnt_predictive WHERE id=$1', [req.params.id]);
    if (!pred.rows[0]) return res.status(404).json({ hata: 'Kestirimci bakım bulunamadı.' });
    const b = req.body || {};
    const measure = await pool.query('SELECT * FROM mnt_measurements WHERE id=$1', [b.measure_id]);
    if (!measure.rows[0]) return res.status(400).json({ hata: 'Ölçüm bulunamadı.' });
    if (measure.rows[0].measure_type !== 'NITELIK') {
      if (b.lower_limit != null && !Number.isFinite(Number(b.lower_limit))) return res.status(400).json({ hata: 'Alt limit sayısal olmalı.' });
      if (b.upper_limit != null && !Number.isFinite(Number(b.upper_limit))) return res.status(400).json({ hata: 'Üst limit sayısal olmalı.' });
    }
    const r = await pool.query(
      `INSERT INTO mnt_predictive_limits
        (company_id, predictive_id, measure_id, measure_type, periodic_plan_id, lower_limit, upper_limit, action_kind)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
      [pred.rows[0].company_id, pred.rows[0].id, b.measure_id, measure.rows[0].measure_type, b.periodic_plan_id || null,
        b.lower_limit ?? null, b.upper_limit ?? null, b.action_kind || 'UYARI'],
    );
    res.status(201).json(r.rows[0]);
  } catch (err) { sendErr(res, err); }
});

router.get('/kestirimci/:id/limitler', async (req, res) => {
  try {
    const r = await pool.query('SELECT * FROM mnt_predictive_limits WHERE predictive_id=$1 ORDER BY id', [req.params.id]);
    res.json(r.rows);
  } catch (err) { sendErr(res, err); }
});

router.post('/kestirimci/:id/notlar', async (req, res) => {
  try {
    const pred = await pool.query('SELECT company_id FROM mnt_predictive WHERE id=$1', [req.params.id]);
    if (!pred.rows[0]) return res.status(404).json({ hata: 'Kestirimci bakım bulunamadı.' });
    if (!req.body?.note_text) return res.status(400).json({ hata: 'Not zorunlu.' });
    const r = await pool.query(
      `INSERT INTO mnt_notes (company_id, owner_kind, owner_id, note_text, created_by) VALUES ($1,'KESTIRIMCI',$2,$3,$4) RETURNING *`,
      [pred.rows[0].company_id, req.params.id, req.body.note_text, svc.userCode(req)],
    );
    res.status(201).json(r.rows[0]);
  } catch (err) { sendErr(res, err); }
});

router.get('/kestirimci/:id/notlar', async (req, res) => {
  try {
    const r = await pool.query(`SELECT * FROM mnt_notes WHERE owner_kind='KESTIRIMCI' AND owner_id=$1 ORDER BY id`, [req.params.id]);
    res.json(r.rows);
  } catch (err) { sendErr(res, err); }
});

router.get('/rapor/ozet', async (req, res) => {
  try {
    const companyId = companyOf(req);
    const orders = await pool.query(
      `SELECT status, order_type, COUNT(*)::int AS adet,
              COALESCE(SUM(EXTRACT(EPOCH FROM (actual_end - actual_start))/3600),0) AS sure_saat
       FROM maintenance_orders WHERE ($1::int IS NULL OR company_id=$1)
       GROUP BY status, order_type`,
      [companyId],
    );
    const cost = await pool.query(
      `SELECT
         (SELECT COALESCE(SUM(line_total),0) FROM mnt_order_labor WHERE ($1::int IS NULL OR company_id=$1)) AS iscilik,
         (SELECT COALESCE(SUM(line_total),0) FROM mnt_order_services WHERE ($1::int IS NULL OR company_id=$1)) AS hizmet,
         (SELECT COALESCE(SUM(line_total),0) FROM mnt_order_tools WHERE ($1::int IS NULL OR company_id=$1)) AS alet`,
      [companyId],
    );
    const events = await pool.query(
      `SELECT event_kind, COUNT(*)::int AS adet FROM mnt_history WHERE ($1::int IS NULL OR company_id=$1) GROUP BY event_kind`,
      [companyId],
    );
    res.json(orders.rows.map((row) => ({
      ...row,
      iscilik: cost.rows[0]?.iscilik || 0,
      hizmet: cost.rows[0]?.hizmet || 0,
      alet: cost.rows[0]?.alet || 0,
      olay_sayisi: events.rows.reduce((n, e) => n + Number(e.adet || 0), 0),
    })));
  } catch (err) { sendErr(res, err); }
});

router.post('/takvimler/:id/tatil', async (req, res) => {
  try {
    if (!req.body?.holiday_date) return res.status(400).json({ hata: 'Tatil tarihi zorunlu.' });
    const r = await pool.query(
      `INSERT INTO work_calendar_holidays (calendar_id, holiday_date, name) VALUES ($1,$2,$3)
       ON CONFLICT (calendar_id, holiday_date) DO UPDATE SET name=EXCLUDED.name RETURNING *`,
      [req.params.id, req.body.holiday_date, req.body.name || null],
    );
    res.status(201).json(r.rows[0]);
  } catch (err) { sendErr(res, err); }
});

router.post('/takvimler/:id/ata', async (req, res) => {
  try {
    const cal = await pool.query('SELECT company_id FROM work_calendars WHERE id=$1', [req.params.id]);
    if (!cal.rows[0]) return res.status(404).json({ hata: 'Takvim bulunamadı.' });
    const r = await pool.query(
      `INSERT INTO mnt_calendar_assignments (company_id, plant_id, calendar_id) VALUES ($1,$2,$3) RETURNING *`,
      [cal.rows[0].company_id, req.body?.plant_id || null, req.params.id],
    );
    res.status(201).json(r.rows[0]);
  } catch (err) { sendErr(res, err); }
});

router.get('/lokasyonlar/:id/kategoriler', async (req, res) => {
  try {
    const loc = await pool.query('SELECT company_id FROM mnt_locations WHERE id=$1', [req.params.id]);
    if (!loc.rows[0]) return res.status(404).json({ hata: 'Lokasyon bulunamadı.' });
    await svc.ensureCategoryDefs(pool, loc.rows[0].company_id);
    const r = await pool.query(
      `SELECT d.*, v.value_text FROM mnt_location_category_defs d
       LEFT JOIN mnt_location_category_values v ON v.def_id=d.id AND v.location_id=$1
       WHERE d.company_id=$2 AND d.is_active=true ORDER BY d.field_no, d.id`,
      [req.params.id, loc.rows[0].company_id],
    );
    res.json(r.rows);
  } catch (err) { sendErr(res, err); }
});

router.put('/lokasyonlar/:id/kategoriler', async (req, res) => {
  try {
    const loc = await pool.query('SELECT company_id FROM mnt_locations WHERE id=$1', [req.params.id]);
    if (!loc.rows[0]) return res.status(404).json({ hata: 'Lokasyon bulunamadı.' });
    const values = Array.isArray(req.body?.degerler) ? req.body.degerler : [];
    for (const v of values) {
      await pool.query(
        `INSERT INTO mnt_location_category_values (company_id, location_id, def_id, value_text)
         VALUES ($1,$2,$3,$4)
         ON CONFLICT (location_id, def_id) DO UPDATE SET value_text=EXCLUDED.value_text`,
        [loc.rows[0].company_id, req.params.id, v.def_id, v.value_text || null],
      );
    }
    res.json({ ok: true });
  } catch (err) { sendErr(res, err); }
});

router.get('/ekipmanlar/:id/kategoriler', async (req, res) => {
  try {
    const eq = await pool.query('SELECT company_id FROM mnt_equipment WHERE id=$1', [req.params.id]);
    if (!eq.rows[0]) return res.status(404).json({ hata: 'Ekipman bulunamadı.' });
    await svc.ensureCategoryDefs(pool, eq.rows[0].company_id);
    const r = await pool.query(
      `SELECT d.*, v.value_text FROM mnt_equipment_category_defs d
       LEFT JOIN mnt_equipment_category_values v ON v.def_id=d.id AND v.equipment_id=$1
       WHERE d.company_id=$2 AND d.is_active=true ORDER BY d.field_no, d.id`,
      [req.params.id, eq.rows[0].company_id],
    );
    res.json(r.rows);
  } catch (err) { sendErr(res, err); }
});

router.put('/ekipmanlar/:id/kategoriler', async (req, res) => {
  try {
    const eq = await pool.query('SELECT company_id FROM mnt_equipment WHERE id=$1', [req.params.id]);
    if (!eq.rows[0]) return res.status(404).json({ hata: 'Ekipman bulunamadı.' });
    const values = Array.isArray(req.body?.degerler) ? req.body.degerler : [];
    for (const v of values) {
      await pool.query(
        `INSERT INTO mnt_equipment_category_values (company_id, equipment_id, def_id, value_text)
         VALUES ($1,$2,$3,$4)
         ON CONFLICT (equipment_id, def_id) DO UPDATE SET value_text=EXCLUDED.value_text`,
        [eq.rows[0].company_id, req.params.id, v.def_id, v.value_text || null],
      );
    }
    res.json({ ok: true });
  } catch (err) { sendErr(res, err); }
});

async function enrichRecord(name, row) {
  if (!row) return row;
  if (name === 'lokasyonlar') {
    await svc.ensureCategoryDefs(pool, row.company_id);
    const cats = await pool.query(
      `SELECT d.id AS def_id, d.field_no, d.field_code, d.field_name, v.value_text
       FROM mnt_location_category_defs d
       LEFT JOIN mnt_location_category_values v ON v.def_id=d.id AND v.location_id=$1
       WHERE d.company_id=$2 AND d.is_active=true ORDER BY d.field_no, d.id`,
      [row.id, row.company_id],
    );
    row.kategoriler = cats.rows;
  }
  if (name === 'ekipmanlar') {
    await svc.ensureCategoryDefs(pool, row.company_id);
    const cats = await pool.query(
      `SELECT d.id AS def_id, d.field_no, d.field_code, d.field_name, v.value_text
       FROM mnt_equipment_category_defs d
       LEFT JOIN mnt_equipment_category_values v ON v.def_id=d.id AND v.equipment_id=$1
       WHERE d.company_id=$2 AND d.is_active=true ORDER BY d.field_no, d.id`,
      [row.id, row.company_id],
    );
    row.kategoriler = cats.rows;
  }
  if (name === 'ekipler') {
    const members = await pool.query(
      `SELECT m.*, e.employee_no, e.first_name, e.last_name
       FROM mnt_team_members m JOIN hr_employees e ON e.id = m.employee_id
       WHERE m.team_id=$1 ORDER BY m.id`,
      [row.id],
    );
    row.personeller = members.rows;
  }
  if (name === 'periyodik') {
    const cal = await pool.query('SELECT * FROM mnt_periodic_calendar WHERE plan_id=$1', [row.id]);
    const mea = await pool.query('SELECT * FROM mnt_periodic_measure WHERE plan_id=$1', [row.id]);
    row.takvim_periyot = cal.rows;
    row.olcum_periyot = mea.rows;
    row.is_emri_sayisi = row.order_count;
  }
  if (name === 'kestirimci') {
    const lim = await pool.query('SELECT * FROM mnt_predictive_limits WHERE predictive_id=$1 ORDER BY id', [row.id]);
    const notes = await pool.query(`SELECT * FROM mnt_notes WHERE owner_kind='KESTIRIMCI' AND owner_id=$1 ORDER BY id`, [row.id]);
    row.limitler = lim.rows;
    row.notlar = notes.rows;
  }
  return row;
}

function filledRows(rows, keys) {
  if (!Array.isArray(rows)) return null;
  return rows.filter((r) => r && keys.some((k) => r[k] !== undefined && r[k] !== null && String(r[k]).trim() !== ''));
}

async function persistExtras(db, name, row, body) {
  if (!row) return;
  if (name === 'lokasyonlar' || name === 'ekipmanlar') {
    const rows = filledRows(body.kategoriler, ['value_text', 'def_id']);
    if (!rows) return;
    const table = name === 'lokasyonlar' ? 'mnt_location_category_values' : 'mnt_equipment_category_values';
    const col = name === 'lokasyonlar' ? 'location_id' : 'equipment_id';
    const conflict = name === 'lokasyonlar' ? '(location_id, def_id)' : '(equipment_id, def_id)';
    for (const item of rows) {
      const defId = item.def_id || item.id;
      if (!defId) continue;
      await db.query(
        `INSERT INTO ${table} (company_id, ${col}, def_id, value_text)
         VALUES ($1,$2,$3,$4)
         ON CONFLICT ${conflict} DO UPDATE SET value_text=EXCLUDED.value_text`,
        [row.company_id, row.id, defId, item.value_text || null],
      );
    }
  }
  if (name === 'ekipler') {
    const rows = filledRows(body.personeller, ['employee_id']);
    if (!rows) return;
    const keep = [];
    for (const item of rows) {
      const emp = await db.query('SELECT company_id FROM hr_employees WHERE id=$1', [item.employee_id]);
      if (!emp.rows[0] || Number(emp.rows[0].company_id) !== Number(row.company_id)) {
        throw svc.fail('Personel firma ile uyumlu değil.');
      }
      const saved = await db.query(
        `INSERT INTO mnt_team_members (company_id, team_id, employee_id, duty_name, is_active)
         VALUES ($1,$2,$3,$4,true)
         ON CONFLICT (team_id, employee_id) DO UPDATE SET duty_name=EXCLUDED.duty_name, is_active=true
         RETURNING id`,
        [row.company_id, row.id, item.employee_id, item.duty_name || null],
      );
      keep.push(saved.rows[0].id);
    }
    if (keep.length) {
      await db.query('DELETE FROM mnt_team_members WHERE team_id=$1 AND NOT (id = ANY($2::int[]))', [row.id, keep]);
    }
  }
  if (name === 'periyodik') {
    const calRows = filledRows(body.takvim_periyot, ['cycle_value']);
    if (calRows && calRows[0]) {
      const b = calRows[0];
      const base = b.last_order_date || new Date().toISOString().slice(0, 10);
      const rawNext = svc.addCycle(String(base).slice(0, 10), b.cycle_value, b.cycle_unit || 'Ay');
      const next = await svc.shiftWorkday(db, rawNext, b.calendar_id || row.calendar_id || null, b.holiday_rule || 'sonraki');
      await db.query(
        `INSERT INTO mnt_periodic_calendar (company_id, plan_id, cycle_value, cycle_unit, last_order_date, next_order_date, calendar_id, holiday_rule)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
         ON CONFLICT (plan_id) DO UPDATE SET cycle_value=EXCLUDED.cycle_value, cycle_unit=EXCLUDED.cycle_unit,
           last_order_date=EXCLUDED.last_order_date, next_order_date=EXCLUDED.next_order_date,
           calendar_id=EXCLUDED.calendar_id, holiday_rule=EXCLUDED.holiday_rule`,
        [row.company_id, row.id, b.cycle_value, b.cycle_unit || 'Ay', base, next, b.calendar_id || row.calendar_id || null, b.holiday_rule || 'sonraki'],
      );
      await db.query('UPDATE mnt_periodic_plans SET next_order_date=$2, last_order_date=$3 WHERE id=$1', [row.id, next, base]);
    }
    const meaRows = filledRows(body.olcum_periyot, ['measure_id', 'cycle_value']);
    if (meaRows && meaRows[0]?.measure_id && meaRows[0]?.cycle_value) {
      const b = meaRows[0];
      const measure = await db.query('SELECT measure_type FROM mnt_measurements WHERE id=$1', [b.measure_id]);
      const last = Number(b.last_value || 0);
      const current = Number(b.current_value || last);
      const nextVal = last + Number(b.cycle_value);
      const pct = svc.completionPct(last, current, b.cycle_value);
      await db.query(
        `INSERT INTO mnt_periodic_measure (company_id, plan_id, measure_id, measure_type, cycle_value, last_value, current_value, next_value, completion_pct)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
         ON CONFLICT (plan_id) DO UPDATE SET measure_id=EXCLUDED.measure_id, cycle_value=EXCLUDED.cycle_value,
           last_value=EXCLUDED.last_value, current_value=EXCLUDED.current_value, next_value=EXCLUDED.next_value, completion_pct=EXCLUDED.completion_pct`,
        [row.company_id, row.id, b.measure_id, measure.rows[0]?.measure_type || null, b.cycle_value, last, current, nextVal, pct],
      );
    }
  }
  if (name === 'kestirimci') {
    const rows = filledRows(body.limitler, ['measure_id']);
    if (rows) {
      const keep = [];
      for (const item of rows) {
        if (item.id) {
          await db.query(
            `UPDATE mnt_predictive_limits SET measure_id=$2, periodic_plan_id=$3, lower_limit=$4, upper_limit=$5, action_kind=$6
             WHERE id=$1 AND predictive_id=$7`,
            [item.id, item.measure_id, item.periodic_plan_id || null, item.lower_limit ?? null, item.upper_limit ?? null, item.action_kind || 'UYARI', row.id],
          );
          keep.push(Number(item.id));
        } else {
          const measure = await db.query('SELECT measure_type FROM mnt_measurements WHERE id=$1', [item.measure_id]);
          const ins = await db.query(
            `INSERT INTO mnt_predictive_limits
              (company_id, predictive_id, measure_id, measure_type, periodic_plan_id, lower_limit, upper_limit, action_kind)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
            [row.company_id, row.id, item.measure_id, measure.rows[0]?.measure_type || null, item.periodic_plan_id || null,
              item.lower_limit ?? null, item.upper_limit ?? null, item.action_kind || 'UYARI'],
          );
          keep.push(ins.rows[0].id);
        }
      }
      await db.query(
        `DELETE FROM mnt_predictive_limits WHERE predictive_id=$1 AND NOT (id = ANY($2::int[]))`,
        [row.id, keep.length ? keep : [0]],
      );
    }
    const notes = filledRows(body.notlar, ['note_text']);
    if (notes) {
      for (const item of notes) {
        if (item.id) continue;
        await db.query(
          `INSERT INTO mnt_notes (company_id, owner_kind, owner_id, note_text, created_by) VALUES ($1,'KESTIRIMCI',$2,$3,$4)`,
          [row.company_id, row.id, item.note_text, body._user || null],
        );
      }
    }
  }
}

async function syncOrderLines(client, orderId, body) {
  const kinds = [
    ['iscilik', 'iscilik', ['task_name']],
    ['yedek_parca', 'yedek-parca', ['item_id']],
    ['hizmet', 'hizmet', ['partner_id', 'item_id']],
    ['alet', 'alet', ['tool_name']],
  ];
  for (const [key, kind, required] of kinds) {
    const rows = filledRows(body[key], required);
    if (!rows) continue;
    const existing = await client.query(`SELECT id FROM ${svc.LINE_TABLE[kind]} WHERE order_id=$1`, [orderId]);
    const keep = [];
    for (const item of rows) {
      const saved = await svc.saveLine(client, kind, orderId, item, item.id || null);
      if (saved?.id) keep.push(saved.id);
    }
    const removable = existing.rows.map((r) => r.id).filter((id) => !keep.includes(id));
    if (removable.length) {
      if (kind === 'yedek-parca') {
        await client.query(`DELETE FROM mnt_order_parts WHERE order_id=$1 AND issued=false AND id = ANY($2::int[])`, [orderId, removable]);
      } else {
        await client.query(`DELETE FROM ${svc.LINE_TABLE[kind]} WHERE order_id=$1 AND id = ANY($2::int[])`, [orderId, removable]);
      }
    }
  }
  const notes = filledRows(body.notlar, ['note_text']);
  if (notes) {
    const order = await client.query('SELECT company_id FROM maintenance_orders WHERE id=$1', [orderId]);
    for (const item of notes) {
      if (item.id) continue;
      await client.query(
        `INSERT INTO mnt_notes (company_id, owner_kind, owner_id, note_text) VALUES ($1,'IS_EMRI',$2,$3)`,
        [order.rows[0].company_id, orderId, item.note_text],
      );
    }
  }
}

for (const [name, def] of Object.entries(RESOURCES)) {
  router.get(`/${name}`, async (req, res) => {
    try {
      const companyId = companyOf(req);
      if (companyId && (def.table === 'mnt_location_category_defs' || def.table === 'mnt_equipment_category_defs')) {
        await svc.ensureCategoryDefs(pool, companyId);
      }
      const params = [];
      let sql = `${listSql(def)} WHERE 1=1`;
      const alias = def.table === 'mnt_location_equipment' ? 'le' : def.table === 'mnt_roof_locations' ? 'rl' : null;
      const col = (c) => (alias ? `${alias}.${c}` : c);
      if (companyId) { params.push(companyId); sql += ` AND ${col('company_id')}=$${params.length}`; }
      if (req.query.aktif === '1' && def.fields.includes('is_active')) sql += ` AND ${col('is_active')}=true`;
      if (req.query.q && def.search.length) {
        params.push(`%${req.query.q}%`);
        sql += ` AND (${def.search.map((f) => `${col(f)} ILIKE $${params.length}`).join(' OR ')})`;
      }
      if (req.query.roof_id && def.fields.includes('roof_id')) { params.push(req.query.roof_id); sql += ` AND ${col('roof_id')}=$${params.length}`; }
      if (req.query.roof_id && def.table === 'mnt_locations') {
        params.push(req.query.roof_id);
        sql += ` AND id IN (SELECT location_id FROM mnt_roof_locations WHERE roof_id=$${params.length} AND is_active=true AND location_id IS NOT NULL)`;
      }
      if (req.query.location_id && def.table === 'mnt_equipment') {
        params.push(req.query.location_id);
        sql += ` AND id IN (SELECT equipment_id FROM mnt_location_equipment WHERE location_id=$${params.length} AND is_active=true)`;
      }
      if (req.query.company_id && def.fields.includes('company_id')) { params.push(req.query.company_id); sql += ` AND ${col('company_id')}=$${params.length}`; }
      if (req.query.plant_id && def.fields.includes('plant_id')) { params.push(req.query.plant_id); sql += ` AND ${col('plant_id')}=$${params.length}`; }
      const sort = String(req.query.sort || 'id').replace(/[^a-z_]/g, '');
      const dir = String(req.query.dir || 'desc').toLowerCase() === 'asc' ? 'ASC' : 'DESC';
      sql += ` ORDER BY ${alias ? alias + '.' : ''}${sort || 'id'} ${dir}`;
      const limit = Math.min(Number(req.query.limit) || 300, 500);
      const offset = Math.max(Number(req.query.offset) || 0, 0);
      params.push(limit, offset);
      sql += ` LIMIT $${params.length - 1} OFFSET $${params.length}`;
      const r = await pool.query(sql, params);
      res.json(r.rows);
    } catch (err) { sendErr(res, err); }
  });

  router.get(`/${name}/:id`, async (req, res) => {
    try {
      if (!/^\d+$/.test(req.params.id)) return res.status(404).json({ hata: 'Kayıt bulunamadı.' });
      const r = await pool.query(`SELECT * FROM ${def.table} WHERE id=$1`, [req.params.id]);
      if (!r.rows[0]) return res.status(404).json({ hata: 'Kayıt bulunamadı.' });
      const companyId = companyOf(req);
      if (companyId && r.rows[0].company_id && Number(r.rows[0].company_id) !== Number(companyId)) {
        return res.status(404).json({ hata: 'Kayıt bulunamadı.', kod: 'FIRMA_KAPSAM' });
      }
      if (r.rows[0].api_key_hash) delete r.rows[0].api_key_hash;
      res.json(await enrichRecord(name, r.rows[0]));
    } catch (err) { sendErr(res, err); }
  });

  if (def.readonly) continue;

  router.post(`/${name}`, async (req, res) => {
    try {
      const body = { ...(req.body || {}) };
      const companyId = companyOf(req, body) || body.company_id;
      if (!companyId && def.fields.includes('company_id')) throw svc.fail('Firma zorunlu.');
      body.company_id = companyId;
      for (const f of def.required) {
        if (body[f] == null || body[f] === '') throw svc.fail(`${f} zorunlu.`);
      }
      const row = await withTx(async (client) => {
        if (body.plant_id) await svc.assertPlant(client, companyId, body.plant_id);
        if (name === 'lokasyonlar') {
          body.location_code = await svc.nextLocationCode(client, companyId, body.location_type_id);
        }
        if (name === 'ekipmanlar') {
          await svc.assertEquipmentLinks(client, companyId, body.plant_id, body.item_id, body.work_station_id);
          body.equipment_code = await svc.nextEquipmentCode(client, companyId, body.equipment_type_id);
        }
        if (name === 'periyodik') {
          const seq = await svc.nextCounter(client, companyId, 'PLAN');
          body.plan_no = body.plan_no || `PB${String(seq).padStart(5, '0')}`;
          if (body.equipment_id) await svc.assertActive(client, 'mnt_equipment', body.equipment_id, 'ekipman');
          if (body.location_id) await svc.assertActive(client, 'mnt_locations', body.location_id, 'lokasyon');
        }
        if (name === 'kestirimci') {
          const seq = await svc.nextCounter(client, companyId, 'PRED');
          body.predictive_code = body.predictive_code || `KM${String(seq).padStart(5, '0')}`;
        }
        if (name === 'ekip-personel') {
          const emp = await client.query('SELECT company_id FROM hr_employees WHERE id=$1', [body.employee_id]);
          if (!emp.rows[0]) throw svc.fail('Personel bulunamadı.');
          if (Number(emp.rows[0].company_id) !== Number(companyId)) throw svc.fail('Personel firma ile uyumlu değil.');
        }
        if (name === 'olcumler') {
          if (!['ARTAN_DEGER', 'OLCULEN_DEGER', 'NITELIK'].includes(body.measure_type)) throw svc.fail('Ölçüm tipi geçersiz.');
          if (body.measure_type !== 'NITELIK' && !body.unit_id) throw svc.fail('Ölçüm birimi zorunlu.');
          if (body.unit_id) {
            const u = await client.query('SELECT id FROM units_of_measure WHERE id=$1 AND is_active IS DISTINCT FROM false', [body.unit_id]);
            if (!u.rows[0]) throw svc.fail('Ölçüm birimi bulunamadı.');
          }
        }
        if (name === 'lokasyon-kategorileri' || name === 'ekipman-kategorileri') {
          if (!body.field_no) {
            const t = name === 'lokasyon-kategorileri' ? 'mnt_location_category_defs' : 'mnt_equipment_category_defs';
            const mx = await client.query(`SELECT COALESCE(MAX(field_no), 0) + 1 AS n FROM ${t} WHERE company_id=$1`, [companyId]);
            body.field_no = mx.rows[0].n;
          }
        }
        let generatedKey = null;
        if (name === 'cihazlar') {
          generatedKey = body.api_key || cryptoKey();
          body.api_key_hash = svc.hashKey(generatedKey);
        }
        const fields = def.fields.filter((f) => body[f] !== undefined || f === 'company_id');
        if (name === 'cihazlar') fields.push('api_key_hash');
        const values = fields.map((f) => (body[f] === '' ? null : body[f]));
        const ph = fields.map((_, i) => `$${i + 1}`);
        const ins = await client.query(
          `INSERT INTO ${def.table} (${fields.join(',')}) VALUES (${ph.join(',')}) RETURNING *`,
          values,
        );
        if (generatedKey) ins.rows[0].api_key = generatedKey;
        if (ins.rows[0].api_key_hash) delete ins.rows[0].api_key_hash;
        await persistExtras(client, name, ins.rows[0], body);
        return ins.rows[0];
      });
      res.status(201).json(row);
    } catch (err) { sendErr(res, err); }
  });

  router.put(`/${name}/:id`, async (req, res) => {
    try {
      const body = req.body || {};
      const kodAlanlari = def.fields.filter((f) => f.endsWith('_code'));
      if (kodAlanlari.some((f) => body[f] !== undefined)) {
        const mevcutKod = await pool.query(`SELECT * FROM ${def.table} WHERE id=$1`, [req.params.id]);
        if (!mevcutKod.rows[0]) return res.status(404).json({ hata: 'Kayıt bulunamadı.' });
        const { assertTanimKodSabit } = require('../src/utils/tanimKod');
        for (const f of kodAlanlari) assertTanimKodSabit(mevcutKod.rows[0][f], body[f], 'Tanım kodu');
      }
      const fields = def.fields.filter((f) => f !== 'company_id' && body[f] !== undefined && !f.endsWith('_code'));
      if (!fields.length) {
        const current = await pool.query(`SELECT * FROM ${def.table} WHERE id=$1`, [req.params.id]);
        if (!current.rows[0]) return res.status(404).json({ hata: 'Kayıt bulunamadı.' });
        await persistExtras(pool, name, current.rows[0], body);
        return res.json(await enrichRecord(name, current.rows[0]));
      }
      const sets = fields.map((f, i) => `${f}=$${i + 2}`);
      const values = fields.map((f) => (body[f] === '' ? null : body[f]));
      const r = await pool.query(
        `UPDATE ${def.table} SET ${sets.join(', ')}${def.fields.includes('updated_at') || true ? '' : ''} WHERE id=$1 RETURNING *`,
        [req.params.id, ...values],
      );
      if (!r.rows[0]) return res.status(404).json({ hata: 'Kayıt bulunamadı.' });
      if (r.rows[0].api_key_hash) delete r.rows[0].api_key_hash;
      await persistExtras(pool, name, r.rows[0], body);
      res.json(await enrichRecord(name, r.rows[0]));
    } catch (err) { sendErr(res, err); }
  });

  router.delete(`/${name}/:id`, async (req, res) => {
    try {
      const tanim = def.fields.some((f) => /_code$/.test(f)) && !def.fields.includes('status');
      if (tanim) {
        await require('../src/utils/tanimKod').assertTanimKayitKullanilmiyor(pool, {
          table: def.table,
          id: Number(req.params.id),
          mesaj: 'Tanım kullanımda; silinemez. Pasife alın.',
        });
      }
      if (def.fields.includes('is_active')) {
        const r = await pool.query(`UPDATE ${def.table} SET is_active=false WHERE id=$1 RETURNING id`, [req.params.id]);
        if (!r.rows[0]) return res.status(404).json({ hata: 'Kayıt bulunamadı.' });
        return res.json({ ok: true, pasif: true });
      }
      await pool.query(`DELETE FROM ${def.table} WHERE id=$1`, [req.params.id]);
      res.json({ ok: true });
    } catch (err) { sendErr(res, err); }
  });
}

function cryptoKey() {
  return require('crypto').randomBytes(24).toString('hex');
}

router.ingestDevice = ingestDevice;
module.exports = router;
