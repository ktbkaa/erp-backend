'use strict';

const crypto = require('crypto');
const pool = require('../../db');
const { nextDocumentNo } = require('../utils/belgeNo');
const { createStockMovement } = require('./stokHareketService');

const STATUSES = ['Yeni', 'Planlandi', 'Atandi', 'Devam Ediyor', 'Beklemede', 'Tamamlandi', 'Iptal Edildi', 'Kapatildi'];
const TRANSITIONS = {
  Yeni: ['Planlandi', 'Atandi', 'Iptal Edildi'],
  Planlandi: ['Atandi', 'Devam Ediyor', 'Iptal Edildi'],
  Atandi: ['Devam Ediyor', 'Beklemede', 'Iptal Edildi'],
  'Devam Ediyor': ['Beklemede', 'Tamamlandi', 'Iptal Edildi'],
  Beklemede: ['Devam Ediyor', 'Iptal Edildi'],
  Tamamlandi: ['Kapatildi'],
  'Iptal Edildi': [],
  Kapatildi: [],
  Acik: ['Devam', 'Planlandi', 'Atandi', 'Iptal', 'Iptal Edildi'],
  Devam: ['Tamam', 'Tamamlandi', 'Beklemede', 'Iptal'],
  Tamam: ['Kapali', 'Kapatildi'],
  Kapali: [],
  Iptal: [],
};

function fail(message, status = 400, kod = 'BAKIM_HATA') {
  const err = new Error(message);
  err.status = status;
  err.kod = kod;
  return err;
}

function userCode(req) {
  return req?.user?.user_code || req?.get?.('x-kullanici-kodu') || null;
}

async function nextCounter(client, companyId, scopeKey) {
  const r = await client.query(
    `INSERT INTO mnt_number_counters (company_id, scope_key, last_number)
     VALUES ($1, $2, 1)
     ON CONFLICT (company_id, scope_key)
     DO UPDATE SET last_number = mnt_number_counters.last_number + 1
     RETURNING last_number`,
    [companyId, scopeKey],
  );
  return Number(r.rows[0].last_number);
}

async function assertPlant(client, companyId, plantId) {
  if (!plantId) return;
  const r = await client.query('SELECT company_id FROM plants WHERE id=$1', [plantId]);
  if (!r.rows[0]) throw fail('İş yeri bulunamadı.');
  if (Number(r.rows[0].company_id) !== Number(companyId)) throw fail('İş yeri firma ile uyumlu değil.', 400, 'FIRMA_UYUMSUZ');
}

async function assertActive(client, table, id, label) {
  if (!id) return null;
  const r = await client.query(`SELECT * FROM ${table} WHERE id=$1`, [id]);
  if (!r.rows[0]) throw fail(`${label} bulunamadı.`);
  if (r.rows[0].is_active === false) throw fail(`Pasif ${label} yeni işlemde seçilemez.`, 400, 'PASIF_KAYIT');
  return r.rows[0];
}

async function history(client, companyId, eventKind, entityKind, entityId, detail, by, fromStatus, toStatus) {
  await client.query(
    `INSERT INTO mnt_history (company_id, event_kind, entity_kind, entity_id, from_status, to_status, detail, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
    [companyId, eventKind, entityKind, entityId, fromStatus || null, toStatus || null, detail || null, by || null],
  );
}

async function ensureCategoryDefs(client, companyId) {
  await client.query(
    `INSERT INTO mnt_location_category_defs (company_id, field_no, field_code, field_name)
     SELECT $1, n, 'LKAT' || lpad(n::text, 2, '0'), 'Lokasyon kategori ' || n
     FROM generate_series(1, 20) n
     WHERE NOT EXISTS (SELECT 1 FROM mnt_location_category_defs d WHERE d.company_id=$1 AND d.field_no=n)`,
    [companyId],
  );
  await client.query(
    `INSERT INTO mnt_equipment_category_defs (company_id, field_no, field_code, field_name)
     SELECT $1, n, 'EKAT' || lpad(n::text, 2, '0'), 'Ekipman kategori ' || n
     FROM generate_series(1, 20) n
     WHERE NOT EXISTS (SELECT 1 FROM mnt_equipment_category_defs d WHERE d.company_id=$1 AND d.field_no=n)`,
    [companyId],
  );
}

async function nextLocationCode(client, companyId, typeId) {
  const company = await client.query('SELECT company_code FROM companies WHERE id=$1', [companyId]);
  if (!company.rows[0]) throw fail('Firma bulunamadı.');
  const prefix = String(company.rows[0].company_code || 'XX').replace(/[^A-Za-z]/g, '').slice(0, 2).toUpperCase().padEnd(2, 'X');
  const seq = await nextCounter(client, companyId, `LOC:${typeId}`);
  return `${prefix}-${String(typeId).padStart(4, '0')}-${String(seq).padStart(4, '0')}`;
}

async function nextEquipmentCode(client, companyId, typeId) {
  const t = await client.query('SELECT type_code FROM mnt_equipment_types WHERE id=$1 AND company_id=$2', [typeId, companyId]);
  if (!t.rows[0]) throw fail('Ekipman tipi bulunamadı.');
  const letters = String(t.rows[0].type_code || 'EQ').replace(/[^A-Za-z]/g, '').slice(0, 2).toUpperCase().padEnd(2, 'X');
  const seq = await nextCounter(client, companyId, `EQ:${typeId}`);
  return `${letters}${String(seq).padStart(4, '0')}`;
}

async function assertEquipmentLinks(client, companyId, plantId, itemId, stationId) {
  if (itemId) {
    const item = await client.query('SELECT company_id, is_active FROM items WHERE id=$1', [itemId]);
    if (!item.rows[0]) throw fail('Stok kartı bulunamadı.');
    if (companyId && !(await require('../utils/firmaScope').assertItemCompanyRecord(client, itemId, companyId))) {
      throw fail('Stok kartı firma ile uyumlu değil.', 400, 'FIRMA_UYUMSUZ');
    }
  }
  if (stationId) {
    const st = await client.query(
      `SELECT ws.company_id, wc.company_id AS center_company
       FROM work_stations ws
       LEFT JOIN work_centers wc ON wc.id = ws.work_center_id
       WHERE ws.id=$1`,
      [stationId],
    );
    if (!st.rows[0]) throw fail('İş istasyonu bulunamadı.');
    const sid = st.rows[0].company_id || st.rows[0].center_company;
    if (sid && Number(sid) !== Number(companyId)) throw fail('İş istasyonu firma ile uyumlu değil.', 400, 'FIRMA_UYUMSUZ');
  }
  if (plantId) await assertPlant(client, companyId, plantId);
}

function hashKey(value) {
  return crypto.createHash('sha256').update(String(value)).digest('hex');
}

function validateReading(measure, body) {
  if (measure.measure_type === 'NITELIK') {
    const text = String(body.text_value || body.value || '').trim();
    if (!text) throw fail('Nitelik ölçümü için metin değer zorunlu.');
    return { numeric: null, text };
  }
  const n = Number(body.numeric_value ?? body.value);
  if (!Number.isFinite(n)) throw fail('Ölçüm değeri sayısal olmalı.');
  return { numeric: n, text: null };
}

function addCycle(dateStr, value, unit) {
  const d = new Date(`${dateStr}T00:00:00Z`);
  if (unit === 'Gun') d.setUTCDate(d.getUTCDate() + Number(value));
  else if (unit === 'Hafta') d.setUTCDate(d.getUTCDate() + Number(value) * 7);
  else if (unit === 'Ay') d.setUTCMonth(d.getUTCMonth() + Number(value));
  else d.setUTCFullYear(d.getUTCFullYear() + Number(value));
  return d.toISOString().slice(0, 10);
}

function isoWeekday(dateStr) {
  const d = new Date(`${dateStr}T00:00:00Z`).getUTCDay();
  return d === 0 ? 7 : d;
}

async function shiftWorkday(client, dateStr, calendarId, rule) {
  if (!calendarId || rule === 'planlanan' || !rule) return dateStr;
  const cal = await client.query('SELECT work_days FROM work_calendars WHERE id=$1', [calendarId]);
  const days = String(cal.rows[0]?.work_days || '1,2,3,4,5').split(',').map((x) => Number(x.trim()));
  const holidays = await client.query('SELECT holiday_date FROM work_calendar_holidays WHERE calendar_id=$1', [calendarId]);
  const holidaySet = new Set(holidays.rows.map((h) => String(h.holiday_date).slice(0, 10)));
  const step = rule === 'onceki' ? -1 : 1;
  let cur = dateStr;
  for (let i = 0; i < 31; i += 1) {
    if (days.includes(isoWeekday(cur)) && !holidaySet.has(cur)) return cur;
    const d = new Date(`${cur}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + step);
    cur = d.toISOString().slice(0, 10);
  }
  return dateStr;
}

function completionPct(last, current, cycle) {
  const span = Number(cycle) || 0;
  if (span <= 0) return 0;
  const done = Number(current) - Number(last);
  return Math.max(0, Math.min(100, Math.round((done / span) * 10000) / 100));
}

async function createOrder(client, body, by) {
  const companyId = Number(body.company_id);
  if (!companyId) throw fail('Firma zorunlu.');
  await assertPlant(client, companyId, body.plant_id);
  if (body.equipment_id) {
    const eq = await assertActive(client, 'mnt_equipment', body.equipment_id, 'ekipman');
    if (Number(eq.company_id) !== companyId) throw fail('Ekipman başka firmaya ait.', 403, 'FIRMA_KAPSAM');
  }
  if (body.location_id) await assertActive(client, 'mnt_locations', body.location_id, 'lokasyon');
  if (body.roof_id) await assertActive(client, 'mnt_roofs', body.roof_id, 'çatı');
  const no = await nextDocumentNo(client, 'BAKIM_EMIR').catch(async () => {
    const seq = await nextCounter(client, companyId, 'WO');
    return `BK${String(seq).padStart(5, '0')}`;
  });
  const eq = body.equipment_id
    ? (await client.query('SELECT equipment_code, equipment_name FROM mnt_equipment WHERE id=$1', [body.equipment_id])).rows[0]
    : null;
  const r = await client.query(
    `INSERT INTO maintenance_orders
      (company_id, plant_id, order_no, order_type, status, equipment_code, equipment_name, description,
       created_by, roof_id, location_id, equipment_id, order_type_id, document_date, team_id,
       planned_start, planned_end, fault_id, periodic_plan_id, predictive_id, cycle_key, source_kind, early_trigger)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23)
     RETURNING *`,
    [
      companyId, body.plant_id || null, no, body.order_type || 'Ariza', body.status || 'Yeni',
      eq?.equipment_code || body.equipment_code || null, eq?.equipment_name || body.equipment_name || null,
      body.description || null, by || null, body.roof_id || null, body.location_id || null,
      body.equipment_id || null, body.order_type_id || null, body.document_date || new Date().toISOString().slice(0, 10),
      body.team_id || null, body.planned_start || null, body.planned_end || null, body.fault_id || null,
      body.periodic_plan_id || null, body.predictive_id || null, body.cycle_key || null,
      body.source_kind || 'MANUEL', Boolean(body.early_trigger),
    ],
  );
  await history(client, companyId, 'OLUSTUR', 'IS_EMRI', r.rows[0].id, no, by, null, r.rows[0].status);
  return r.rows[0];
}

async function changeStatus(client, id, next, by, extra = {}) {
  const cur = await client.query('SELECT * FROM maintenance_orders WHERE id=$1 FOR UPDATE', [id]);
  if (!cur.rows[0]) throw fail('İş emri bulunamadı.', 404);
  const from = cur.rows[0].status;
  if (extra.reopen) {
    if (from !== 'Tamamlandi' && from !== 'Kapatildi' && from !== 'Tamam') {
      throw fail('Yalnız tamamlanan veya kapatılan iş emri yeniden açılabilir.');
    }
  } else {
    const allowed = TRANSITIONS[from] || [];
    if (from === 'Tamamlandi' && next === 'Planlandi') throw fail('Tamamlanan iş emri doğrudan planlanamaz.');
    if (!allowed.includes(next) && from !== next) throw fail(`Durum geçişi geçersiz: ${from} → ${next}`, 400, 'DURUM_GECIS');
  }
  const status = extra.reopen ? 'Devam Ediyor' : next;
  const r = await client.query(
    `UPDATE maintenance_orders SET status=$2,
       close_reason=COALESCE($3, close_reason),
       actual_start=CASE WHEN $2::varchar='Devam Ediyor' THEN COALESCE(actual_start, NOW()) ELSE actual_start END,
       actual_end=CASE WHEN $2::varchar IN ('Tamamlandi','Kapatildi','Tamam') THEN COALESCE(actual_end, NOW()) ELSE actual_end END,
       completed_at=CASE WHEN $2::varchar IN ('Tamamlandi','Kapatildi','Tamam') THEN COALESCE(completed_at, NOW()) ELSE completed_at END,
       updated_at=NOW()
     WHERE id=$1 RETURNING *`,
    [id, status, extra.close_reason || null],
  );
  await history(client, cur.rows[0].company_id, extra.reopen ? 'YENIDEN_AC' : 'DURUM', 'IS_EMRI', id, extra.close_reason || null, by, from, status);
  return r.rows[0];
}

function laborTotal(b) {
  return Number(b.person_count || 0) * Number(b.work_hours || 0) * Number(b.unit_price || 0) * Number(b.exchange_rate || 1);
}
function serviceTotal(b) {
  return Number(b.quantity || 0) * Number(b.unit_price || 0) * Number(b.exchange_rate || 1);
}
function toolTotal(b) {
  return Number(b.work_hours || 0) * Number(b.quantity || 0) * Number(b.unit_price || 0) * Number(b.exchange_rate || 1);
}

async function saveLine(client, kind, orderId, body, lineId) {
  const order = await client.query('SELECT * FROM maintenance_orders WHERE id=$1', [orderId]);
  if (!order.rows[0]) throw fail('İş emri bulunamadı.', 404);
  const companyId = order.rows[0].company_id;
  if (kind === 'iscilik') {
    if (!body.task_name) throw fail('Görev adı zorunlu.');
    if (body.employee_id) {
      const emp = await client.query('SELECT company_id FROM hr_employees WHERE id=$1', [body.employee_id]);
      if (!emp.rows[0]) throw fail('Personel bulunamadı.');
      if (Number(emp.rows[0].company_id) !== Number(companyId)) throw fail('Personel firma ile uyumlu değil.');
    }
    const total = laborTotal(body);
    const vals = [companyId, orderId, body.task_name, body.description || null, body.position_id || null, body.skill_level || null,
      body.employee_id || null, body.person_count || 1, body.work_hours || 0, body.unit_price || 0,
      body.currency_code || 'TRY', body.exchange_rate || 1, total];
    if (lineId) {
      const r = await client.query(
        `UPDATE mnt_order_labor SET task_name=$3, description=$4, position_id=$5, skill_level=$6, employee_id=$7,
          person_count=$8, work_hours=$9, unit_price=$10, currency_code=$11, exchange_rate=$12, line_total=$13, updated_at=NOW()
         WHERE id=$14 AND order_id=$2 AND $1::int IS NOT NULL RETURNING *`,
        [...vals, lineId],
      );
      return r.rows[0];
    }
    const r = await client.query(
      `INSERT INTO mnt_order_labor (company_id, order_id, task_name, description, position_id, skill_level, employee_id,
        person_count, work_hours, unit_price, currency_code, exchange_rate, line_total)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING *`,
      vals,
    );
    return r.rows[0];
  }
  if (kind === 'yedek-parca') {
    if (!body.item_id || !body.warehouse_id) throw fail('Stok ve depo zorunlu.');
    if (!(Number(body.quantity) > 0)) throw fail('Miktar zorunlu.');
    const item = await client.query('SELECT uom_code, stock_tracking_uom, lot_policy, brand_name, company_id FROM items WHERE id=$1', [body.item_id]);
    if (!item.rows[0]) throw fail('Stok kartı bulunamadı.');
    const wh = await client.query('SELECT company_id, plant_id FROM warehouses WHERE id=$1', [body.warehouse_id]);
    if (!wh.rows[0]) throw fail('Depo bulunamadı.');
    if (!require('../utils/firmaScope').kayitFirmaEslesir(companyId, wh.rows[0].company_id)) throw fail('Depo firma ile uyumlu değil.');
    const vals = [companyId, orderId, body.task_name || null, body.description || null, body.warehouse_id, body.item_id,
      body.quantity, body.uom_code || item.rows[0].stock_tracking_uom || item.rows[0].uom_code,
      body.lot_no || null, body.revision_no || null, body.brand_name || item.rows[0].brand_name || null, body.attributes || null];
    if (lineId) {
      const r = await client.query(
        `UPDATE mnt_order_parts SET task_name=$3, description=$4, warehouse_id=$5, item_id=$6, quantity=$7, uom_code=$8,
          lot_no=$9, revision_no=$10, brand_name=$11, attributes=$12, updated_at=NOW()
         WHERE id=$13 AND order_id=$2 AND issued=false AND $1::int IS NOT NULL RETURNING *`,
        [...vals, lineId],
      );
      return r.rows[0];
    }
    const r = await client.query(
      `INSERT INTO mnt_order_parts (company_id, order_id, task_name, description, warehouse_id, item_id, quantity, uom_code, lot_no, revision_no, brand_name, attributes)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING *`,
      vals,
    );
    return r.rows[0];
  }
  if (kind === 'hizmet') {
    if (!body.partner_id || !body.item_id) throw fail('Cari ve hizmet zorunlu.');
    const total = serviceTotal(body);
    const vals = [companyId, orderId, body.task_name || null, body.description || null, body.partner_id, body.item_id,
      body.quantity || 0, body.uom_code || null, body.unit_price || 0, body.currency_code || 'TRY', body.exchange_rate || 1, total];
    if (lineId) {
      const r = await client.query(
        `UPDATE mnt_order_services SET task_name=$3, description=$4, partner_id=$5, item_id=$6, quantity=$7, uom_code=$8,
          unit_price=$9, currency_code=$10, exchange_rate=$11, line_total=$12, updated_at=NOW()
         WHERE id=$13 AND order_id=$2 AND $1::int IS NOT NULL RETURNING *`,
        [...vals, lineId],
      );
      return r.rows[0];
    }
    const r = await client.query(
      `INSERT INTO mnt_order_services (company_id, order_id, task_name, description, partner_id, item_id, quantity, uom_code, unit_price, currency_code, exchange_rate, line_total)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING *`,
      vals,
    );
    return r.rows[0];
  }
  if (kind === 'alet') {
    if (!body.tool_name) throw fail('Alet adı zorunlu.');
    const total = toolTotal(body);
    const vals = [companyId, orderId, body.task_name || null, body.description || null, body.tool_name,
      body.work_hours || 0, body.quantity || 1, body.unit_price || 0, body.currency_code || 'TRY', body.exchange_rate || 1, total];
    if (lineId) {
      const r = await client.query(
        `UPDATE mnt_order_tools SET task_name=$3, description=$4, tool_name=$5, work_hours=$6, quantity=$7,
          unit_price=$8, currency_code=$9, exchange_rate=$10, line_total=$11, updated_at=NOW()
         WHERE id=$12 AND order_id=$2 AND $1::int IS NOT NULL RETURNING *`,
        [...vals, lineId],
      );
      return r.rows[0];
    }
    const r = await client.query(
      `INSERT INTO mnt_order_tools (company_id, order_id, task_name, description, tool_name, work_hours, quantity, unit_price, currency_code, exchange_rate, line_total)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *`,
      vals,
    );
    return r.rows[0];
  }
  throw fail('Satır türü geçersiz.');
}

const LINE_TABLE = {
  iscilik: 'mnt_order_labor',
  'yedek-parca': 'mnt_order_parts',
  hizmet: 'mnt_order_services',
  alet: 'mnt_order_tools',
};

async function issuePart(client, orderId, lineId, approved, by) {
  if (!approved) throw fail('Yedek parça çıkışı için onay gerekli.', 409, 'ONAY_GEREKLI');
  const line = await client.query('SELECT * FROM mnt_order_parts WHERE id=$1 AND order_id=$2 FOR UPDATE', [lineId, orderId]);
  if (!line.rows[0]) throw fail('Yedek parça satırı bulunamadı.', 404);
  if (line.rows[0].issued) return line.rows[0];
  const order = await client.query('SELECT * FROM maintenance_orders WHERE id=$1', [orderId]);
  const item = await client.query('SELECT lot_policy FROM items WHERE id=$1', [line.rows[0].item_id]);
  const policy = item.rows[0]?.lot_policy || 'Takipsiz';
  if (policy !== 'Takipsiz' && !line.rows[0].lot_no) throw fail('Parti takipli stok için parti kodu zorunlu.');
  const moved = await createStockMovement(client, {
    hareketTipi: 'STOK_CIKIS',
    isYeriId: order.rows[0].plant_id,
    depoId: line.rows[0].warehouse_id,
    belgeTipi: 'BAKIM_IS_EMRI',
    belgeId: orderId,
    description: `Bakım yedek parça ${order.rows[0].order_no}`,
    firmaId: order.rows[0].company_id,
    kullaniciKodu: by,
    satirlar: [{
      item_id: line.rows[0].item_id,
      quantity: Number(line.rows[0].quantity),
      direction: -1,
      uom_code: line.rows[0].uom_code,
      lot_no: line.rows[0].lot_no,
    }],
  });
  const r = await client.query(
    'UPDATE mnt_order_parts SET issued=true, movement_id=$2, updated_at=NOW() WHERE id=$1 RETURNING *',
    [lineId, moved.hareket.id],
  );
  await history(client, order.rows[0].company_id, 'STOK_CIKIS', 'IS_EMRI', orderId, String(moved.hareket.id), by);
  return r.rows[0];
}

async function createFault(client, body, by) {
  const companyId = Number(body.company_id);
  if (!companyId || !body.equipment_id) throw fail('Firma ve ekipman zorunlu.');
  await assertPlant(client, companyId, body.plant_id);
  if (body.roof_id) await assertActive(client, 'mnt_roofs', body.roof_id, 'çatı');
  if (body.location_id) {
    await assertActive(client, 'mnt_locations', body.location_id, 'lokasyon');
    if (body.roof_id) {
      const link = await client.query(
        `SELECT 1 FROM mnt_roof_locations WHERE roof_id=$1 AND location_id=$2 AND is_active=true
         UNION SELECT 1 FROM mnt_location_equipment WHERE location_id=$2 AND equipment_id=$3`,
        [body.roof_id, body.location_id, body.equipment_id],
      );
      if (!link.rows[0]) {
        const any = await client.query('SELECT 1 FROM mnt_roof_locations WHERE roof_id=$1 AND is_active=true LIMIT 1', [body.roof_id]);
        if (any.rows[0]) throw fail('Lokasyon seçilen çatıya bağlı değil.', 400, 'HIYERARSI');
      }
    }
  }
  const eq = await assertActive(client, 'mnt_equipment', body.equipment_id, 'ekipman');
  if (Number(eq.company_id) !== companyId) throw fail('Ekipman başka firmaya ait.', 403, 'FIRMA_KAPSAM');
  if (body.location_id) {
    const rel = await client.query(
      'SELECT 1 FROM mnt_location_equipment WHERE location_id=$1 AND equipment_id=$2 AND is_active=true',
      [body.location_id, body.equipment_id],
    );
    const hasRel = await client.query('SELECT 1 FROM mnt_location_equipment WHERE equipment_id=$1 LIMIT 1', [body.equipment_id]);
    if (hasRel.rows[0] && !rel.rows[0]) throw fail('Ekipman seçilen lokasyonda değil.', 400, 'HIYERARSI');
  }
  const seq = await nextCounter(client, companyId, 'FAULT');
  const docNo = `AR${String(seq).padStart(6, '0')}`;
  const fault = await client.query(
    `INSERT INTO mnt_faults
      (company_id, plant_id, roof_id, location_id, equipment_id, fault_type_id, order_type_id, document_no,
       document_date, fault_start, fault_end, team_id, description, batch_id, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) RETURNING *`,
    [companyId, body.plant_id || null, body.roof_id || null, body.location_id || null, body.equipment_id,
      body.fault_type_id || null, body.order_type_id || null, docNo, body.document_date || new Date().toISOString().slice(0, 10),
      body.fault_start || new Date().toISOString(), body.fault_end || null, body.team_id || null, body.description || null,
      body.batch_id || null, by || null],
  );
  const order = await createOrder(client, {
    ...body,
    company_id: companyId,
    order_type: 'Ariza',
    fault_id: fault.rows[0].id,
    source_kind: 'ARIZA',
    status: 'Yeni',
  }, by);
  await client.query('UPDATE mnt_faults SET maintenance_order_id=$2 WHERE id=$1', [fault.rows[0].id, order.id]);
  fault.rows[0].maintenance_order_id = order.id;
  return { fault: fault.rows[0], order };
}

async function recordReading(client, body, sourceKind) {
  const measure = await client.query('SELECT * FROM mnt_measurements WHERE id=$1', [body.measure_id]);
  if (!measure.rows[0]) throw fail('Ölçüm tanımı bulunamadı.');
  if (measure.rows[0].is_active === false) throw fail('Pasif ölçüm yeni kayıt alamaz.', 400, 'PASIF_KAYIT');
  if (body.unit_id && measure.rows[0].unit_id && Number(body.unit_id) !== Number(measure.rows[0].unit_id)) {
    throw fail('Ölçüm birimi tanım ile uyumlu değil.', 400, 'BIRIM_UYUMSUZ');
  }
  if (body.unit_id) {
    const u = await client.query('SELECT id, is_active FROM units_of_measure WHERE id=$1', [body.unit_id]);
    if (!u.rows[0]) throw fail('Ölçüm birimi bulunamadı.');
  }
  const parsed = validateReading(measure.rows[0], body);
  if (measure.rows[0].measure_type === 'ARTAN_DEGER' && parsed.numeric != null && body.equipment_id && !body.allow_reset) {
    const prev = await client.query(
      `SELECT numeric_value FROM mnt_measurement_readings
       WHERE measure_id=$1 AND equipment_id=$2 AND numeric_value IS NOT NULL
       ORDER BY reading_at DESC, id DESC LIMIT 1`,
      [body.measure_id, body.equipment_id],
    );
    if (prev.rows[0] && Number(parsed.numeric) < Number(prev.rows[0].numeric_value)) {
      throw fail('Artan değer geriye düşemez. Sayaç değişimi için düzeltme gerekir.', 400, 'OLCUM_GERI');
    }
  }
  if (body.idempotency_key) {
    const dup = await client.query(
      'SELECT * FROM mnt_measurement_readings WHERE company_id=$1 AND idempotency_key=$2',
      [measure.rows[0].company_id, body.idempotency_key],
    );
    if (dup.rows[0]) return { reading: dup.rows[0], duplicate: true };
  }
  const readingAt = body.reading_at || new Date().toISOString();
  const ins = await client.query(
    `INSERT INTO mnt_measurement_readings
      (company_id, measure_id, equipment_id, device_id, reading_at, numeric_value, text_value, unit_id, source_kind, source_ref, idempotency_key)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *`,
    [measure.rows[0].company_id, body.measure_id, body.equipment_id || null, body.device_id || null, readingAt,
      parsed.numeric, parsed.text, body.unit_id || measure.rows[0].unit_id || null, sourceKind || 'MANUEL',
      body.source_ref || null, body.idempotency_key || null],
  );
  const effects = await applyReading(client, ins.rows[0], measure.rows[0]);
  return { reading: ins.rows[0], duplicate: false, effects };
}

async function applyReading(client, reading, measure) {
  const created = [];
  if (reading.numeric_value != null && reading.equipment_id) {
    const periods = await client.query(
      `SELECT pm.*, p.company_id, p.equipment_id
       FROM mnt_periodic_measure pm
       JOIN mnt_periodic_plans p ON p.id = pm.plan_id
       WHERE pm.measure_id=$1 AND p.equipment_id=$2 AND p.is_active=true`,
      [reading.measure_id, reading.equipment_id],
    );
    for (const pm of periods.rows) {
      const current = Number(reading.numeric_value);
      const pct = completionPct(pm.last_value, current, pm.cycle_value);
      await client.query(
        'UPDATE mnt_periodic_measure SET current_value=$2, completion_pct=$3 WHERE id=$1',
        [pm.id, current, pct],
      );
    }
  }
  if (reading.equipment_id) {
    const order = await triggerPeriodic(client, null, reading.equipment_id, 'OLCUM');
    if (order) created.push(order);
  }
  const limits = await client.query(
    `SELECT l.*, p.equipment_id, p.company_id AS pred_company, p.location_id, p.roof_id, p.plant_id, p.order_type_id, p.team_id
     FROM mnt_predictive_limits l
     JOIN mnt_predictive p ON p.id = l.predictive_id
     WHERE l.measure_id=$1 AND l.is_active=true AND p.is_active=true
       AND ($2::int IS NULL OR p.equipment_id=$2)`,
    [reading.measure_id, reading.equipment_id || null],
  );
  for (const lim of limits.rows) {
    let breach = false;
    if (measure.measure_type === 'NITELIK') {
      const t = String(reading.text_value || '').toLowerCase();
      breach = ['hayir', 'hayır', 'uygun degil', 'uygun değil', 'uygunsuz', 'false', '0'].includes(t);
    } else if (reading.numeric_value != null) {
      const v = Number(reading.numeric_value);
      if (lim.lower_limit != null && v < Number(lim.lower_limit)) breach = true;
      if (lim.upper_limit != null && v > Number(lim.upper_limit)) breach = true;
    }
    await client.query(
      `UPDATE mnt_predictive_limits SET last_value=$2, last_text=$3, last_reading_at=$4, status=$5 WHERE id=$1`,
      [lim.id, reading.numeric_value, reading.text_value, reading.reading_at, breach ? 'LimitAsimi' : 'Normal'],
    );
    if (!breach) continue;
    await history(client, lim.pred_company, 'KESTIRIMCI_LIMIT', 'KESTIRIMCI', lim.predictive_id, String(reading.id), null);
    if (lim.action_kind !== 'IS_EMRI') continue;
    const cycleKey = `PRED:${lim.id}:${String(reading.reading_at).slice(0, 10)}`;
    const exists = await client.query(
      `SELECT id FROM maintenance_orders WHERE predictive_id=$1 AND cycle_key=$2 AND status NOT IN ('Iptal Edildi','Iptal') LIMIT 1`,
      [lim.predictive_id, cycleKey],
    );
    if (exists.rows[0]) continue;
    let early = false;
    if (lim.periodic_plan_id) {
      const plan = await client.query('SELECT * FROM mnt_periodic_plans WHERE id=$1 FOR UPDATE', [lim.periodic_plan_id]);
      if (plan.rows[0]?.next_order_date && String(plan.rows[0].next_order_date).slice(0, 10) > new Date().toISOString().slice(0, 10)) {
        early = true;
      }
      const open = await client.query(
        `SELECT id FROM maintenance_orders WHERE periodic_plan_id=$1 AND predictive_id=$2 AND status NOT IN ('Iptal Edildi','Iptal','Kapatildi','Kapali') LIMIT 1`,
        [lim.periodic_plan_id, lim.predictive_id],
      );
      if (open.rows[0]) continue;
      const order = await createOrder(client, {
        company_id: lim.pred_company,
        plant_id: lim.plant_id,
        roof_id: lim.roof_id,
        location_id: lim.location_id,
        equipment_id: lim.equipment_id,
        order_type_id: lim.order_type_id,
        team_id: lim.team_id,
        order_type: 'Prediktif',
        periodic_plan_id: lim.periodic_plan_id,
        predictive_id: lim.predictive_id,
        cycle_key: cycleKey,
        source_kind: 'KESTIRIMCI',
        early_trigger: early,
      }, null);
      if (plan.rows[0]) {
        await client.query(
          'UPDATE mnt_periodic_plans SET order_count=order_count+1, last_order_date=CURRENT_DATE, updated_at=NOW() WHERE id=$1',
          [lim.periodic_plan_id],
        );
      }
      if (early) {
        await history(client, lim.pred_company, 'KESTIRIMCI_ARALIK_DISI', 'PERIYODIK', lim.periodic_plan_id, `Erken iş emri ${order.order_no}`, null);
      }
      created.push(order);
    } else {
      const order = await createOrder(client, {
        company_id: lim.pred_company,
        plant_id: lim.plant_id,
        roof_id: lim.roof_id,
        location_id: lim.location_id,
        equipment_id: lim.equipment_id,
        order_type_id: lim.order_type_id,
        team_id: lim.team_id,
        order_type: 'Prediktif',
        predictive_id: lim.predictive_id,
        cycle_key: cycleKey,
        source_kind: 'KESTIRIMCI',
      }, null);
      created.push(order);
    }
  }
  return created;
}

async function triggerPeriodic(client, planId, equipmentId, reason) {
  const plans = planId
    ? await client.query('SELECT * FROM mnt_periodic_plans WHERE id=$1 AND is_active=true FOR UPDATE', [planId])
    : await client.query('SELECT * FROM mnt_periodic_plans WHERE equipment_id=$1 AND is_active=true FOR UPDATE', [equipmentId]);
  let last = null;
  const today = new Date().toISOString().slice(0, 10);
  for (const plan of plans.rows) {
    const cal = (await client.query('SELECT * FROM mnt_periodic_calendar WHERE plan_id=$1 AND is_active=true', [plan.id])).rows[0];
    const mea = (await client.query('SELECT * FROM mnt_periodic_measure WHERE plan_id=$1 AND is_active=true', [plan.id])).rows[0];
    const calDue = Boolean(cal && cal.next_order_date && String(cal.next_order_date).slice(0, 10) <= today);
    const meaDue = Boolean(mea && Number(mea.current_value) >= Number(mea.next_value || (Number(mea.last_value) + Number(mea.cycle_value))));
    if (reason === 'TAKVIM' && !calDue) continue;
    if (reason === 'OLCUM' && !meaDue) continue;
    if (!calDue && !meaDue) continue;
    const cycleKey = `P${plan.id}:C${plan.cycle_seq}`;
    const exists = await client.query(
      `SELECT * FROM maintenance_orders WHERE periodic_plan_id=$1 AND cycle_key=$2 AND source_kind='PERIYODIK' LIMIT 1`,
      [plan.id, cycleKey],
    );
    if (exists.rows[0]) {
      last = exists.rows[0];
      continue;
    }
    const order = await createOrder(client, {
      company_id: plan.company_id,
      plant_id: plan.plant_id,
      roof_id: plan.roof_id,
      location_id: plan.location_id,
      equipment_id: plan.equipment_id,
      order_type_id: plan.order_type_id,
      team_id: plan.team_id,
      order_type: 'Periyodik',
      periodic_plan_id: plan.id,
      cycle_key: cycleKey,
      source_kind: 'PERIYODIK',
      status: 'Planlandi',
    }, null);
    const nextDate = cal
      ? await shiftWorkday(client, addCycle(today, cal.cycle_value, cal.cycle_unit), cal.calendar_id || plan.calendar_id, cal.holiday_rule)
      : null;
    await client.query(
      `UPDATE mnt_periodic_plans SET last_order_date=$2, next_order_date=$3, order_count=order_count+1,
        cycle_seq=cycle_seq+1, last_cycle_key=$4, updated_at=NOW() WHERE id=$1`,
      [plan.id, today, nextDate, cycleKey],
    );
    if (cal) {
      await client.query(
        'UPDATE mnt_periodic_calendar SET last_order_date=$2, next_order_date=$3 WHERE id=$1',
        [cal.id, today, nextDate],
      );
    }
    if (mea) {
      const lastVal = Number(mea.current_value);
      await client.query(
        `UPDATE mnt_periodic_measure SET last_value=$2, next_value=$3, completion_pct=0 WHERE id=$1`,
        [mea.id, lastVal, lastVal + Number(mea.cycle_value)],
      );
    }
    await history(client, plan.company_id, 'PERIYODIK_TETIK', 'PERIYODIK', plan.id, `${reason || 'AUTO'} ${order.order_no}`, null);
    last = order;
  }
  return last;
}

async function triggerDuePlans(companyId) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const plans = await client.query(
      `SELECT id FROM mnt_periodic_plans WHERE is_active=true AND ($1::int IS NULL OR company_id=$1) FOR UPDATE`,
      [companyId || null],
    );
    const created = [];
    for (const p of plans.rows) {
      const order = await triggerPeriodic(client, p.id, null, null);
      if (order && order.source_kind === 'PERIYODIK') created.push(order);
    }
    await client.query('COMMIT');
    return created;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

let timer = null;
function startScheduler() {
  if (timer || process.env.NODE_ENV === 'test') return;
  timer = setInterval(() => {
    triggerDuePlans(null).catch((err) => console.error('[bakim] periyodik tetik', err.message));
  }, 60 * 60 * 1000);
  if (timer.unref) timer.unref();
}

module.exports = {
  STATUSES,
  fail,
  userCode,
  nextCounter,
  assertPlant,
  assertActive,
  history,
  ensureCategoryDefs,
  nextLocationCode,
  nextEquipmentCode,
  assertEquipmentLinks,
  hashKey,
  createOrder,
  changeStatus,
  saveLine,
  LINE_TABLE,
  issuePart,
  createFault,
  recordReading,
  triggerPeriodic,
  triggerDuePlans,
  startScheduler,
  addCycle,
  shiftWorkday,
  completionPct,
  pool,
};
