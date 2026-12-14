'use strict';

const { describe, it, before } = require('node:test');
const assert = require('node:assert/strict');
const { createApp, request } = require('./helpers/app');
require('./helpers/testVeriTemizligi').kur();

describe('bakım yönetimi', () => {
  let app;
  let pool;
  let companyId = 1;
  let otherCompanyId = 2;
  let plantId = 5;
  let companyCode = 'ME';
  let headers = { 'x-firma-id': String(companyId) };
  const stamp = Date.now().toString().slice(-6);
  const ctx = {};

  before(async () => {
    ({ app, pool } = createApp());
    const plant = await pool.query(
      `SELECT p.id, p.company_id, c.company_code
       FROM plants p
       JOIN companies c ON c.id = p.company_id
       WHERE EXISTS (SELECT 1 FROM plants p2 WHERE p2.company_id <> p.company_id)
       ORDER BY p.id LIMIT 1`,
    );
    if (plant.rows[0]) {
      companyId = plant.rows[0].company_id;
      plantId = plant.rows[0].id;
      companyCode = String(plant.rows[0].company_code || 'XX').replace(/[^A-Za-z]/g, '').slice(0, 2).toUpperCase().padEnd(2, 'X');
    }
    const other = await pool.query('SELECT id FROM companies WHERE id <> $1 ORDER BY id LIMIT 1', [companyId]);
    otherCompanyId = other.rows[0]?.id || companyId;
    headers = { 'x-firma-id': String(companyId) };
  });

  function post(url, body, extra = {}) {
    return request(app, 'POST', url, { body, headers: { ...headers, ...extra } });
  }
  function get(url, extra = {}) {
    return request(app, 'GET', url, { headers: { ...headers, ...extra } });
  }

  it('çatı, ekip ve personel ataması', async () => {
    const roof = await post('/bakim/catilar', {
      company_id: companyId, plant_id: plantId, roof_code: `CT${stamp}`, roof_name: 'Ana Çatı', description: 'Test', is_active: true,
    });
    assert.equal(roof.status, 201, JSON.stringify(roof.json));
    ctx.roofId = roof.json.id;

    const team = await post('/bakim/ekipler', {
      company_id: companyId, roof_id: ctx.roofId, team_code: `EL${stamp}`, team_name: 'Elektrik Ekibi', is_active: true,
    });
    assert.equal(team.status, 201, JSON.stringify(team.json));
    ctx.teamId = team.json.id;

    let emp = await pool.query('SELECT id FROM hr_employees WHERE company_id=$1 ORDER BY id LIMIT 1', [companyId]);
    if (!emp.rows[0]) {
      emp = await pool.query(
        `INSERT INTO hr_employees (company_id, plant_id, employee_no, first_name, last_name, hire_date)
         VALUES ($1,$2,$3,'Bakim','Personel', CURRENT_DATE) RETURNING id`,
        [companyId, plantId, `BP${stamp}`],
      );
    }
    ctx.employeeId = emp.rows[0].id;
    const member = await post('/bakim/ekip-personel', {
      company_id: companyId, team_id: ctx.teamId, employee_id: ctx.employeeId, duty_name: 'Teknisyen',
    });
    assert.equal(member.status, 201, JSON.stringify(member.json));
  });

  it('lokasyon tipi, otomatik kod ve çatı/lokasyon', async () => {
    const typ = await post('/bakim/lokasyon-tipleri', {
      company_id: companyId, type_code: `LT${stamp}`, type_name: 'Hat', is_active: true,
    });
    assert.equal(typ.status, 201, JSON.stringify(typ.json));
    ctx.locTypeId = typ.json.id;
    const loc = await post('/bakim/lokasyonlar', {
      company_id: companyId, plant_id: plantId, location_name: 'Pres Hattı', location_type_id: ctx.locTypeId,
      address1: 'Atölye', is_active: true,
    });
    assert.equal(loc.status, 201, JSON.stringify(loc.json));
    assert.match(loc.json.location_code, new RegExp(`^${companyCode}-\\d{4}-\\d{4}$`));
    ctx.locationId = loc.json.id;
    ctx.locationCode = loc.json.location_code;

    const link = await post('/bakim/cati-lokasyonlar', {
      company_id: companyId, plant_id: plantId, roof_id: ctx.roofId, location_id: ctx.locationId,
      group_code: `GL${stamp}`, group_name: 'Hat bakımı', address: 'Atölye', is_active: true,
    });
    assert.equal(link.status, 201, JSON.stringify(link.json));
  });

  it('eşzamanlı lokasyon kodları çakışmaz', async () => {
    const [a, b] = await Promise.all([
      post('/bakim/lokasyonlar', { company_id: companyId, plant_id: plantId, location_name: 'Eş 1', location_type_id: ctx.locTypeId }),
      post('/bakim/lokasyonlar', { company_id: companyId, plant_id: plantId, location_name: 'Eş 2', location_type_id: ctx.locTypeId }),
    ]);
    assert.equal(a.status, 201, JSON.stringify(a.json));
    assert.equal(b.status, 201, JSON.stringify(b.json));
    assert.notEqual(a.json.location_code, b.json.location_code);
  });

  it('ekipman tipi, kod, stok bağlantısı ve lokasyon ilişkisi', async () => {
    const typ = await post('/bakim/ekipman-tipleri', {
      company_id: companyId, type_code: 'UR', type_name: 'Üretim', is_active: true,
    });
    assert.ok(typ.status === 201 || typ.status === 400, JSON.stringify(typ.json));
    if (typ.status === 201) ctx.eqTypeId = typ.json.id;
    else {
      const found = await pool.query(`SELECT id FROM mnt_equipment_types WHERE company_id=$1 AND type_code='UR'`, [companyId]);
      ctx.eqTypeId = found.rows[0].id;
    }
    const item = await pool.query('SELECT id FROM items WHERE company_id=$1 ORDER BY id LIMIT 1', [companyId]);
    const eq = await post('/bakim/ekipmanlar', {
      company_id: companyId, plant_id: plantId, equipment_type_id: ctx.eqTypeId, equipment_name: 'Pres 1',
      serial_no: `SN${stamp}`, item_id: item.rows[0]?.id || null, is_active: true,
    });
    assert.equal(eq.status, 201, JSON.stringify(eq.json));
    assert.match(eq.json.equipment_code, /^UR\d{4}$/);
    ctx.equipmentId = eq.json.id;

    const foreignStation = await pool.query(
      'SELECT id FROM work_stations WHERE company_id IS NOT NULL AND company_id <> $1 ORDER BY id LIMIT 1',
      [companyId],
    );
    const wrong = await post('/bakim/ekipmanlar', {
      company_id: companyId, equipment_type_id: ctx.eqTypeId, equipment_name: 'Yanlış istasyon',
      work_station_id: foreignStation.rows[0]?.id || 99999999, is_active: true,
    });
    assert.equal(wrong.status, 400);

    const rel = await post('/bakim/lokasyon-ekipmanlar', {
      company_id: companyId, plant_id: plantId, location_id: ctx.locationId, equipment_id: ctx.equipmentId, is_active: true,
    });
    assert.equal(rel.status, 201, JSON.stringify(rel.json));

    const eq2 = await post('/bakim/ekipmanlar', {
      company_id: companyId, plant_id: plantId, equipment_type_id: ctx.eqTypeId, equipment_name: 'Pres 2', is_active: true,
    });
    assert.equal(eq2.status, 201, JSON.stringify(eq2.json));
    ctx.equipmentId2 = eq2.json.id;
    await post('/bakim/lokasyon-ekipmanlar', {
      company_id: companyId, plant_id: plantId, location_id: ctx.locationId, equipment_id: ctx.equipmentId2, is_active: true,
    });
  });

  it('ölçüm tanımı birim doğrular', async () => {
    const bad = await post('/bakim/olcumler', {
      company_id: companyId, roof_id: ctx.roofId, measure_code: `BAD${stamp}`, measure_name: 'Eksik', measure_type: 'OLCULEN_DEGER',
    });
    assert.equal(bad.status, 400);
    const ok = await post('/bakim/olcumler', {
      company_id: companyId, roof_id: ctx.roofId, measure_code: `MS${stamp}`, measure_name: 'Sıcaklık',
      measure_type: 'OLCULEN_DEGER', unit_id: 1, is_active: true,
    });
    assert.equal(ok.status, 201, JSON.stringify(ok.json));
    ctx.measureId = ok.json.id;
    const km = await post('/bakim/olcumler', {
      company_id: companyId, roof_id: ctx.roofId, measure_code: `KM${stamp}`, measure_name: 'Kilometre',
      measure_type: 'ARTAN_DEGER', unit_id: 1, is_active: true,
    });
    assert.equal(km.status, 201, JSON.stringify(km.json));
    ctx.kmMeasureId = km.json.id;
  });

  it('cihaz anahtarı saklanmaz ve cihaz verisi alınır', async () => {
    const dev = await post('/bakim/cihazlar', {
      company_id: companyId, roof_id: ctx.roofId, location_id: ctx.locationId, equipment_id: ctx.equipmentId,
      measure_id: ctx.measureId, device_code: `DV${stamp}`, device_name: 'Sensör', protocol: 'HTTP',
    });
    assert.equal(dev.status, 201, JSON.stringify(dev.json));
    assert.ok(dev.json.api_key);
    assert.equal(dev.json.api_key_hash, undefined);
    const stored = await pool.query('SELECT api_key_hash FROM mnt_devices WHERE id=$1', [dev.json.id]);
    assert.notEqual(stored.rows[0].api_key_hash, dev.json.api_key);

    const denied = await post('/bakim/cihaz-verisi', { device_code: `DV${stamp}`, numeric_value: 12 });
    assert.equal(denied.status, 401);

    const sent = await request(app, 'POST', '/bakim/cihaz-verisi', {
      headers: { 'x-device-code': `DV${stamp}`, 'x-device-key': dev.json.api_key },
      body: { numeric_value: 42.5, reading_at: new Date().toISOString(), idempotency_key: `idem-${stamp}`, unit_id: 1 },
    });
    assert.equal(sent.status, 201, JSON.stringify(sent.json));
    const again = await request(app, 'POST', '/bakim/cihaz-verisi', {
      headers: { 'x-device-code': `DV${stamp}`, 'x-device-key': dev.json.api_key },
      body: { numeric_value: 42.5, idempotency_key: `idem-${stamp}`, unit_id: 1 },
    });
    assert.equal(again.status, 200);
    assert.equal(again.json.duplicate, true);
  });

  it('manuel ölçüm kaydı', async () => {
    const rec = await post('/bakim/olcum-kayitlari', {
      measure_id: ctx.measureId, equipment_id: ctx.equipmentId, numeric_value: 36.2, unit_id: 1,
    });
    assert.equal(rec.status, 201, JSON.stringify(rec.json));
    const badUnit = await post('/bakim/olcum-kayitlari', {
      measure_id: ctx.measureId, equipment_id: ctx.equipmentId, numeric_value: 10, unit_id: 2,
    });
    assert.equal(badUnit.status, 400);
  });

  it('iş emri ve satır sekmeleri kaydedilir', async () => {
    const order = await post('/bakim/is-emirleri', {
      company_id: companyId, plant_id: plantId, roof_id: ctx.roofId, location_id: ctx.locationId,
      equipment_id: ctx.equipmentId, team_id: ctx.teamId, description: 'Satır testi',
    });
    assert.equal(order.status, 201, JSON.stringify(order.json));
    ctx.orderId = order.json.id;
    const labor = await post(`/bakim/is-emirleri/${ctx.orderId}/iscilik`, {
      task_name: 'Kontrol', person_count: 2, work_hours: 3, unit_price: 100, currency_code: 'TRY', exchange_rate: 1,
      employee_id: ctx.employeeId,
    });
    assert.equal(labor.status, 201, JSON.stringify(labor.json));
    assert.equal(Number(labor.json.line_total), 600);
    const wh = await pool.query('SELECT id FROM warehouses WHERE plant_id=$1 OR company_id=$2 ORDER BY id LIMIT 1', [plantId, companyId]);
    const item = await pool.query('SELECT id FROM items WHERE company_id=$1 OR company_id IS NULL ORDER BY id LIMIT 1', [companyId]);
    if (wh.rows[0] && item.rows[0]) {
      const part = await post(`/bakim/is-emirleri/${ctx.orderId}/yedek-parca`, {
        task_name: 'Parça', warehouse_id: wh.rows[0].id, item_id: item.rows[0].id, quantity: 2,
      });
      assert.equal(part.status, 201, JSON.stringify(part.json));
      assert.equal(part.json.issued, false);
      assert.equal(part.json.movement_id, null);
      const noApprove = await post(`/bakim/is-emirleri/${ctx.orderId}/yedek-parca/${part.json.id}/cikis`, { onay: false });
      assert.equal(noApprove.status, 409);
    }
    const partner = await pool.query('SELECT id FROM partners ORDER BY id LIMIT 1');
    if (partner.rows[0]) {
      const svcLine = await post(`/bakim/is-emirleri/${ctx.orderId}/hizmet`, {
        task_name: 'Servis', partner_id: partner.rows[0].id, item_id: item.rows[0].id, quantity: 1, unit_price: 50,
      });
      assert.equal(svcLine.status, 201, JSON.stringify(svcLine.json));
    }
    const tool = await post(`/bakim/is-emirleri/${ctx.orderId}/alet`, {
      task_name: 'Alet', tool_name: 'Tork', work_hours: 2, quantity: 1, unit_price: 15,
    });
    assert.equal(tool.status, 201, JSON.stringify(tool.json));
    const detail = await get(`/bakim/is-emirleri/${ctx.orderId}`);
    assert.equal(detail.status, 200);
    assert.equal(detail.json.iscilik.length, 1);
    assert.equal(detail.json.alet.length, 1);
  });

  it('arıza bildirimi aynı işlemde iş emri açar', async () => {
    const fault = await post('/bakim/arizalar', {
      company_id: companyId, plant_id: plantId, roof_id: ctx.roofId, location_id: ctx.locationId,
      equipment_id: ctx.equipmentId, team_id: ctx.teamId, description: 'Ses var',
    });
    assert.equal(fault.status, 201, JSON.stringify(fault.json));
    assert.ok(fault.json.fault.maintenance_order_id);
    assert.equal(fault.json.order.fault_id, fault.json.fault.id);
    ctx.faultOrderId = fault.json.order.id;
  });

  it('toplu arıza her ekipman için ayrı iş emri açar ve hatalıyı raporlar', async () => {
    const bulk = await post('/bakim/toplu-ariza', {
      company_id: companyId, plant_id: plantId, roof_id: ctx.roofId, team_id: ctx.teamId, description: 'Toplu',
      kalemler: [
        { location_id: ctx.locationId, equipment_id: ctx.equipmentId },
        { location_id: ctx.locationId, equipment_id: ctx.equipmentId2 },
        { location_id: ctx.locationId, equipment_id: 99999999 },
      ],
    });
    assert.equal(bulk.status, 201, JSON.stringify(bulk.json));
    assert.equal(bulk.json.basarili.length, 2);
    assert.equal(bulk.json.hatali.length, 1);
    assert.notEqual(bulk.json.basarili[0].order_id, bulk.json.basarili[1].order_id);
  });

  it('takvim ve ölçüm periyodu aynı döngüde tek iş emri açar', async () => {
    const cal = await post('/bakim/takvimler', {
      company_id: companyId, plant_id: plantId, calendar_code: `TK${stamp}`, calendar_name: 'Bakım takvimi',
      work_days: '1,2,3,4,5', holiday_rule: 'sonraki', is_active: true,
    });
    assert.equal(cal.status, 201, JSON.stringify(cal.json));
    const plan = await post('/bakim/periyodik', {
      company_id: companyId, plant_id: plantId, roof_id: ctx.roofId, location_id: ctx.locationId,
      equipment_id: ctx.equipmentId, team_id: ctx.teamId, calendar_id: cal.json.id,
    });
    assert.equal(plan.status, 201, JSON.stringify(plan.json));
    ctx.planId = plan.json.id;
    const period = await post(`/bakim/periyodik/${ctx.planId}/takvim`, {
      cycle_value: 3, cycle_unit: 'Ay', last_order_date: '2026-01-01', calendar_id: cal.json.id, holiday_rule: 'sonraki',
    });
    assert.equal(period.status, 201, JSON.stringify(period.json));
    assert.equal(String(period.json.next_order_date).slice(0, 10), '2026-04-01');
    await pool.query(`UPDATE mnt_periodic_calendar SET next_order_date=CURRENT_DATE WHERE plan_id=$1`, [ctx.planId]);
    const measurePeriod = await post(`/bakim/periyodik/${ctx.planId}/olcum-periyot`, {
      measure_id: ctx.kmMeasureId, cycle_value: 10000, last_value: 30000, current_value: 35000,
    });
    assert.equal(measurePeriod.status, 201, JSON.stringify(measurePeriod.json));
    assert.equal(Number(measurePeriod.json.next_value), 40000);
    assert.equal(Number(measurePeriod.json.completion_pct), 50);

    const first = await post(`/bakim/periyodik/${ctx.planId}/tetikle`, {});
    assert.equal(first.status, 200, JSON.stringify(first.json));
    assert.ok(first.json.order?.id);
    const second = await post(`/bakim/periyodik/${ctx.planId}/tetikle`, {});
    assert.equal(second.status, 200, JSON.stringify(second.json));
    const orders = await pool.query(
      `SELECT id FROM maintenance_orders WHERE periodic_plan_id=$1 AND source_kind='PERIYODIK'`,
      [ctx.planId],
    );
    assert.equal(orders.rows.length, 1);

    await pool.query(`UPDATE mnt_periodic_measure SET current_value=50000, next_value=40000 WHERE plan_id=$1`, [ctx.planId]);
    const measureTrig = await post('/bakim/olcum-kayitlari', {
      measure_id: ctx.kmMeasureId, equipment_id: ctx.equipmentId, numeric_value: 50000, unit_id: 1,
    });
    assert.equal(measureTrig.status, 201, JSON.stringify(measureTrig.json));
  });

  it('ölçüm bazlı periyot eşik aşılınca iş emri açar', async () => {
    const eq = await post('/bakim/ekipmanlar', {
      company_id: companyId, plant_id: plantId, equipment_type_id: ctx.eqTypeId, equipment_name: 'Sayaçlı', is_active: true,
    });
    const plan = await post('/bakim/periyodik', {
      company_id: companyId, plant_id: plantId, equipment_id: eq.json.id,
    });
    assert.equal(plan.status, 201, JSON.stringify(plan.json));
    await post(`/bakim/periyodik/${plan.json.id}/olcum-periyot`, {
      measure_id: ctx.kmMeasureId, cycle_value: 100, last_value: 0, current_value: 10,
    });
    const reading = await post('/bakim/olcum-kayitlari', {
      measure_id: ctx.kmMeasureId, equipment_id: eq.json.id, numeric_value: 120, unit_id: 1,
    });
    assert.equal(reading.status, 201, JSON.stringify(reading.json));
    const orders = await pool.query(
      `SELECT id FROM maintenance_orders WHERE periodic_plan_id=$1 AND source_kind='PERIYODIK'`,
      [plan.json.id],
    );
    assert.equal(orders.rows.length, 1);
    const back = await post('/bakim/olcum-kayitlari', {
      measure_id: ctx.kmMeasureId, equipment_id: eq.json.id, numeric_value: 10, unit_id: 1,
    });
    assert.equal(back.status, 400);
  });

  it('kestirimci limit aşımı periyodik plana bağlanır ve döngüyü sıfırlamaz', async () => {
    const pred = await post('/bakim/kestirimci', {
      company_id: companyId, plant_id: plantId, roof_id: ctx.roofId, predictive_name: 'Sıcaklık izleme',
      location_id: ctx.locationId, equipment_id: ctx.equipmentId, team_id: ctx.teamId,
    });
    assert.equal(pred.status, 201, JSON.stringify(pred.json));
    assert.match(pred.json.predictive_code, /^KM\d{5}$/);
    const before = await pool.query('SELECT cycle_seq, last_cycle_key FROM mnt_periodic_plans WHERE id=$1', [ctx.planId]);
    const lim = await post(`/bakim/kestirimci/${pred.json.id}/limitler`, {
      measure_id: ctx.measureId, periodic_plan_id: ctx.planId, lower_limit: 10, upper_limit: 80, action_kind: 'IS_EMRI',
    });
    assert.equal(lim.status, 201, JSON.stringify(lim.json));
    const breach = await post('/bakim/olcum-kayitlari', {
      measure_id: ctx.measureId, equipment_id: ctx.equipmentId, numeric_value: 95, unit_id: 1,
    });
    assert.equal(breach.status, 201, JSON.stringify(breach.json));
    const linked = await pool.query(
      `SELECT * FROM maintenance_orders WHERE predictive_id=$1 AND periodic_plan_id=$2`,
      [pred.json.id, ctx.planId],
    );
    assert.ok(linked.rows.length >= 1);
    const after = await pool.query('SELECT cycle_seq, last_cycle_key FROM mnt_periodic_plans WHERE id=$1', [ctx.planId]);
    assert.equal(after.rows[0].cycle_seq, before.rows[0].cycle_seq);
    assert.equal(after.rows[0].last_cycle_key, before.rows[0].last_cycle_key);
    const note = await post(`/bakim/kestirimci/${pred.json.id}/notlar`, { note_text: 'Limit aşıldı' });
    assert.equal(note.status, 201, JSON.stringify(note.json));
    const again = await post('/bakim/olcum-kayitlari', {
      measure_id: ctx.measureId, equipment_id: ctx.equipmentId, numeric_value: 96, unit_id: 1,
    });
    assert.equal(again.status, 201, JSON.stringify(again.json));
    const linked2 = await pool.query(`SELECT id FROM maintenance_orders WHERE predictive_id=$1`, [pred.json.id]);
    assert.equal(linked2.rows.length, linked.rows.length);
  });

  it('pasif ekipman yeni arızada seçilemez', async () => {
    await pool.query('UPDATE mnt_equipment SET is_active=false WHERE id=$1', [ctx.equipmentId2]);
    const fault = await post('/bakim/arizalar', {
      company_id: companyId, plant_id: plantId, location_id: ctx.locationId, equipment_id: ctx.equipmentId2,
    });
    assert.equal(fault.status, 400);
    assert.equal(fault.json.kod, 'PASIF_KAYIT');
  });

  it('firma kapsamı başka firmanın kaydını gizler', async () => {
    const other = await request(app, 'GET', `/bakim/catilar/${ctx.roofId}`, {
      headers: { 'x-firma-id': String(otherCompanyId) },
    });
    assert.equal(other.status, 404);
    const list = await request(app, 'GET', '/bakim/catilar', { headers: { 'x-firma-id': String(otherCompanyId) } });
    assert.equal(list.status, 200);
    assert.equal(list.json.some((r) => r.id === ctx.roofId), false);
  });

  it('iş emri kapatma tarihçe yazar ve tamamlanan planlanamaz', async () => {
    const id = ctx.orderId;
    for (const status of ['Planlandi', 'Atandi', 'Devam Ediyor', 'Tamamlandi']) {
      const step = await post(`/bakim/is-emirleri/${id}/durum`, { status });
      assert.equal(step.status, 200, `${status} ${JSON.stringify(step.json)}`);
    }
    const bad = await post(`/bakim/is-emirleri/${id}/durum`, { status: 'Planlandi' });
    assert.equal(bad.status, 400);
    const closed = await post(`/bakim/is-emirleri/${id}/durum`, { status: 'Kapatildi', close_reason: 'İş bitti' });
    assert.equal(closed.status, 200, JSON.stringify(closed.json));
    const hist = await pool.query(`SELECT * FROM mnt_history WHERE entity_kind='IS_EMRI' AND entity_id=$1`, [id]);
    assert.ok(hist.rows.length >= 2);
  });

  it('yetkisiz kullanıcı bakım tanımına yazamaz', async () => {
    const group = `MNTX${stamp}`;
    await pool.query(
      `INSERT INTO user_groups (group_code, group_name, module_permissions, is_active) VALUES ($1,$2,$3,true)`,
      [group, 'Bakım yok', '["stok"]'],
    );
    const user = await pool.query(
      `INSERT INTO users (user_code, username, first_name, last_name, role, group_code, is_active)
       VALUES ($1,$1,'Yetkisiz','Kullanici','Kullanici',$2,true) RETURNING user_code`,
      [`mntx${stamp}`, group],
    );
    const res = await request(app, 'POST', '/bakim/catilar', {
      headers: { 'x-kullanici-kodu': user.rows[0].user_code },
      body: { company_id: companyId, roof_code: `NO${stamp}`, roof_name: 'Yasak' },
    });
    assert.equal(res.status, 403);
  });

  it('iş emri satırları form kaydıyla korunur', async () => {
    const order = await post('/bakim/is-emirleri', {
      company_id: companyId, plant_id: plantId, roof_id: ctx.roofId, location_id: ctx.locationId,
      equipment_id: ctx.equipmentId, description: 'Form satırı',
      iscilik: [{ task_name: 'Kaynak', person_count: 1, work_hours: 2, unit_price: 50, currency_code: 'TRY', exchange_rate: 1 }],
      alet: [{ task_name: 'Alet', tool_name: 'Anahtar', work_hours: 1, quantity: 1, unit_price: 10 }],
    });
    assert.equal(order.status, 201, JSON.stringify(order.json));
    const detail = await get(`/bakim/is-emirleri/${order.json.id}`);
    assert.equal(detail.status, 200);
    assert.equal(detail.json.iscilik.length, 1);
    assert.equal(Number(detail.json.iscilik[0].line_total), 100);
    assert.equal(detail.json.alet.length, 1);
    const updated = await request(app, 'PUT', `/bakim/is-emirleri/${order.json.id}`, {
      headers,
      body: {
        description: 'Form satırı güncel',
        iscilik: [{ ...detail.json.iscilik[0], work_hours: 4 }],
        alet: detail.json.alet,
      },
    });
    assert.equal(updated.status, 200, JSON.stringify(updated.json));
    const again = await get(`/bakim/is-emirleri/${order.json.id}`);
    assert.equal(Number(again.json.iscilik[0].work_hours), 4);
    assert.equal(Number(again.json.iscilik[0].line_total), 200);
  });

  it('lokasyon kategori değeri kaydedilir', async () => {
    const detail = await get(`/bakim/lokasyonlar/${ctx.locationId}`);
    assert.equal(detail.status, 200, JSON.stringify(detail.json));
    assert.ok(detail.json.kategoriler.length >= 20);
    const first = detail.json.kategoriler[0];
    const saved = await request(app, 'PUT', `/bakim/lokasyonlar/${ctx.locationId}`, {
      headers,
      body: { kategoriler: [{ def_id: first.def_id, value_text: 'Hat-A' }] },
    });
    assert.equal(saved.status, 200, JSON.stringify(saved.json));
    const again = await get(`/bakim/lokasyonlar/${ctx.locationId}`);
    assert.equal(again.json.kategoriler.find((c) => c.def_id === first.def_id).value_text, 'Hat-A');
  });

  it('eksik zorunlu alan reddedilir', async () => {
    const res = await post('/bakim/catilar', { company_id: companyId, roof_name: 'Kodsuz' });
    assert.equal(res.status, 400);
  });
});
