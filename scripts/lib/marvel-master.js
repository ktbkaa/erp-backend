/**
 * Metal Marvel — stok, cari, BOM, rota, fiyat
 */
const { nextSequenceCode, itemTypeFromSeriesCode, partnerTypeFromSeriesCode } = require('../../src/utils/kodUretici');
const { TAG, log } = require('./marvel-common');

async function createPartner(client, { name, type, companyId, plantId, tag }) {
  const kod = await nextSequenceCode(client, partnerTypeFromSeriesCode(type));
  const existing = (await client.query(
    `SELECT * FROM partners WHERE partner_code=$1 AND company_id=$2`,
    [kod, companyId],
  )).rows[0];
  if (existing) return existing;
  return (await client.query(
    `INSERT INTO partners (
       partner_code, partner_name, partner_type, phone, email, province, country, currency_code,
       payment_due_days, is_active, company_id, plant_id, notes,
       billing_address, address, authorized_person
     ) VALUES ($1,$2,$3,'02125550200',$4,'Kocaeli','Türkiye','TRY',30,TRUE,$5,$6,$7,$8,$9,$10)
     RETURNING *`,
    [
      kod, name, type, `${kod.toLowerCase()}@metalmarvel.demo`, companyId, plantId, tag,
      `${name} Fatura Adresi`, `${name} Sevk Adresi Gebze`, 'Yetkili',
    ],
  )).rows[0];
}

async function createItem(client, {
  name, type, uom, price, companyId, plantId, girisWh, cikisWh, tag, qc = false, itemCode = null,
}) {
  const kod = itemCode || await nextSequenceCode(client, itemTypeFromSeriesCode(type));
  const existing = (await client.query(
    `SELECT * FROM items WHERE item_code=$1 AND company_id=$2`,
    [kod, companyId],
  )).rows[0];
  if (existing) return existing;
  const tedarik = type === 'Mamul' || type === 'YariMamul' ? 'Uretim' : 'Satinalma';
  const lotPolicy = (type === 'Mamul' || type === 'Hammadde') ? 'IstegeBagli' : 'Takipsiz';
  const ins = (await client.query(
    `INSERT INTO items (
       item_code, item_name, uom_code, sales_price, item_type, procurement_type,
       is_active, company_id, default_receipt_warehouse_id, default_issue_warehouse_id,
       quality_control_required, description, lead_time_days, safety_stock, lot_policy
     ) VALUES ($1,$2,$3,$4,$5,$6,TRUE,$7,$8,$9,$10,$11,3,50,$12)
     RETURNING *`,
    [kod, name, uom, price || 0, type, tedarik, companyId, girisWh, cikisWh, !!qc, `[${tag}] ${name}`, lotPolicy],
  )).rows[0];
  await client.query(
    `INSERT INTO item_plants (item_id, plant_id, is_active) VALUES ($1,$2,TRUE)
     ON CONFLICT (item_id, plant_id) DO UPDATE SET is_active=TRUE`,
    [ins.id, plantId],
  ).catch(() => null);
  for (const wid of [girisWh, cikisWh].filter(Boolean)) {
    await client.query(
      `INSERT INTO item_warehouses (item_id, warehouse_id, plant_id, is_active)
       SELECT $1,$2,$3,TRUE WHERE NOT EXISTS (
         SELECT 1 FROM item_warehouses WHERE item_id=$1 AND warehouse_id=$2)`,
      [ins.id, wid, plantId],
    ).catch(() => null);
  }
  return ins;
}

async function seedMasterData(client, ctx) {
  const { firma, plant, wh, wc, tag = TAG.W1 } = ctx;
  const partners = {
    tedAlloy: await createPartner(client, {
      name: 'Anadolu Alaşım Tedarik A.Ş.', type: 'Tedarikci', companyId: firma.id, plantId: plant.id, tag,
    }),
    tedResin: await createPartner(client, {
      name: 'Epoksi & Reçine Kimya Ltd.', type: 'Tedarikci', companyId: firma.id, plantId: plant.id, tag,
    }),
    tedPack: await createPartner(client, {
      name: 'Hero Paketleme Sanayi', type: 'Tedarikci', companyId: firma.id, plantId: plant.id, tag,
    }),
    mus1: await createPartner(client, {
      name: 'Kaplan Koleksiyon Dünyası', type: 'Musteri', companyId: firma.id, plantId: plant.id, tag,
    }),
    mus2: await createPartner(client, {
      name: 'GeekZone Figür Mağazaları', type: 'Musteri', companyId: firma.id, plantId: plant.id, tag,
    }),
  };

  // Vergi / adres künyesi: e-Fatura, e-İrsaliye ve e-Arşiv için zorunlu alıcı bilgileri
  const kunye = {
    tedAlloy: ['1234567801', 'Gebze', 'Kocaeli', 'Gebze', '41400'],
    tedResin: ['1234567802', 'Tuzla', 'İstanbul', 'Tuzla', '34940'],
    tedPack: ['1234567803', 'Nilüfer', 'Bursa', 'Nilüfer', '16140'],
    mus1: ['1234567804', 'Kadıköy', 'İstanbul', 'Kadıköy', '34710'],
    mus2: ['1234567805', 'Çankaya', 'Ankara', 'Çankaya', '06690'],
  };
  for (const [k, [vkn, vd, il, ilce, pk]] of Object.entries(kunye)) {
    const r = await client.query(
      `UPDATE partners SET tax_id=$2, tax_office=$3, province=$4, district=$5, postal_code=$6
       WHERE id=$1 RETURNING *`,
      [partners[k].id, vkn, vd, il, ilce, pk],
    );
    partners[k] = r.rows[0] || partners[k];
  }

  const items = {};
  const hmSpecs = [
    ['MM-ZN-AL', 'Zn-Al Döküm Alaşımı', 'KG', 180],
    ['MM-AL-6061', 'Alüminyum 6061 CNC Çubuk', 'KG', 95],
    ['MM-EPOXY', 'Figür Epoksi Reçine', 'KG', 120],
    ['MM-PAK-KUTU', 'Limited Edition Kutu & EVA', 'AD', 85],
    ['MM-BOYA', 'Metalik Boya Seti', 'LT', 220],
  ];
  for (const [code, name, uom, price] of hmSpecs) {
    items[code] = await createItem(client, {
      itemCode: code, name, type: 'Hammadde', uom, price, companyId: firma.id, plantId: plant.id,
      girisWh: wh.hmd.id, cikisWh: wh.hmd.id, tag, qc: code.startsWith('MM-ZN') || code.startsWith('MM-AL'),
    });
  }

  const castFgs = [
    ['MM-MAM-IRONMAN', 'Döküm Iron Man Figürü 1/6', 4200],
    ['MM-MAM-THOR', 'Döküm Thor Çekiç Figürü', 3900],
    ['MM-MAM-HULK', 'Döküm Hulk Smash Figürü', 4500],
  ];
  const cncFgs = [
    ['MM-MAM-SPIDER', 'CNC Spider-Man Figürü 1/6', 5200],
    ['MM-MAM-PANTHER', 'CNC Black Panther Figürü', 5100],
    ['MM-MAM-CAP', 'CNC Captain America Figürü', 4800],
  ];
  const semi = ['MM-YM-DOK-GOVDE', 'Döküm Gövde Yarı Mamul', 650];
  const semiCnc = ['MM-YM-CNC-GOVDE', 'CNC İşlenmiş Gövde YM', 780];

  for (const [code, name, price] of castFgs) {
    items[code] = await createItem(client, {
      itemCode: code, name, type: 'Mamul', uom: 'AD', price, companyId: firma.id, plantId: plant.id,
      girisWh: wh.mam.id, cikisWh: wh.mam.id, tag, qc: true,
    });
  }
  for (const [code, name, price] of cncFgs) {
    items[code] = await createItem(client, {
      itemCode: code, name, type: 'Mamul', uom: 'AD', price, companyId: firma.id, plantId: plant.id,
      girisWh: wh.mam.id, cikisWh: wh.mam.id, tag, qc: true,
    });
  }
  items[semi[0]] = await createItem(client, {
    itemCode: semi[0], name: semi[1], type: 'YariMamul', uom: 'AD', price: semi[2],
    companyId: firma.id, plantId: plant.id, girisWh: wh.dok_wip.id, cikisWh: wh.dok_wip.id, tag,
  });
  items[semiCnc[0]] = await createItem(client, {
    itemCode: semiCnc[0], name: semiCnc[1], type: 'YariMamul', uom: 'AD', price: semiCnc[2],
    companyId: firma.id, plantId: plant.id, girisWh: wh.cnc_wip.id, cikisWh: wh.cnc_wip.id, tag,
  });

  const fgCast = items['MM-MAM-IRONMAN'];
  const fgCnc = items['MM-MAM-SPIDER'];

  const bomCastCode = await nextSequenceCode(client, 'URUN_AGACI').catch(() => `UA-MMC-${Date.now()}`);
  const bomCast = (await client.query(
    `INSERT INTO boms (
       finished_good_item_id, bom_code, bom_name, quantity, uom_code,
       company_id, plant_id, alternative_no, bom_type, design_department, bom_status, is_active,
       is_default_for_wo, fg_warehouse_id, notes
     ) VALUES ($1,$2,$3,1,'AD',$4,$5,'00','Uretim','UretimDokum','Onayli',TRUE,TRUE,$6,$7)
     RETURNING *`,
    [fgCast.id, bomCastCode, 'Iron Man Döküm BOM', firma.id, plant.id, wh.mam.id, tag],
  )).rows[0];

  const castLines = [
    [items['MM-ZN-AL'].id, 1.8, 'KG'],
    [items['MM-EPOXY'].id, 0.25, 'KG'],
    [items['MM-BOYA'].id, 0.1, 'LT'],
    [items['MM-PAK-KUTU'].id, 1, 'AD'],
  ];
  let ln = 10;
  for (const [itemId, qty, uom] of castLines) {
    await client.query(
      `INSERT INTO bom_lines (
         product_bom_id, line_no, component_item_id, quantity, uom_code, net_quantity, gross_quantity,
         scrap_pct, qty_entry_type, warehouse_id, line_type, goes_to_wo
       ) VALUES ($1,$2,$3,$4,$5,$4,$4,2,'Net',$6,'Malzeme',TRUE)`,
      [bomCast.id, ln, itemId, qty, uom, wh.hmd.id],
    );
    ln += 10;
  }

  const bomCncCode = await nextSequenceCode(client, 'URUN_AGACI').catch(() => `UA-MMN-${Date.now()}`);
  const bomCnc = (await client.query(
    `INSERT INTO boms (
       finished_good_item_id, bom_code, bom_name, quantity, uom_code,
       company_id, plant_id, alternative_no, bom_type, design_department, bom_status, is_active,
       is_default_for_wo, fg_warehouse_id, notes
     ) VALUES ($1,$2,$3,1,'AD',$4,$5,'00','Uretim','UretimCnc','Onayli',TRUE,TRUE,$6,$7)
     RETURNING *`,
    [fgCnc.id, bomCncCode, 'Spider-Man CNC BOM', firma.id, plant.id, wh.mam.id, tag],
  )).rows[0];

  const cncLines = [
    [items['MM-AL-6061'].id, 0.45, 'KG'],
    [items[semiCnc[0]].id, 1, 'AD'],
    [items['MM-BOYA'].id, 0.08, 'LT'],
    [items['MM-PAK-KUTU'].id, 1, 'AD'],
  ];
  ln = 10;
  for (const [itemId, qty, uom] of cncLines) {
    await client.query(
      `INSERT INTO bom_lines (
         product_bom_id, line_no, component_item_id, quantity, uom_code, net_quantity, gross_quantity,
         scrap_pct, qty_entry_type, warehouse_id, line_type, goes_to_wo
       ) VALUES ($1,$2,$3,$4,$5,$4,$4,1,'Net',$6,'Malzeme',TRUE)`,
      [bomCnc.id, ln, itemId, qty, uom, wh.hmd.id],
    );
    ln += 10;
  }

  const routeCastCode = await nextSequenceCode(client, 'ROTA');
  const rotaCast = (await client.query(
    `INSERT INTO routings (
       item_id, product_bom_id, route_code, route_name, template, is_default,
       company_id, plant_id, route_type, alternative_no, is_active, notes
     ) VALUES ($1,$2,$3,$4,FALSE,TRUE,$5,$6,'Uretim','00',TRUE,$7) RETURNING *`,
    [fgCast.id, bomCast.id, routeCastCode, 'Iron Man Döküm Rotası', firma.id, plant.id, tag],
  )).rows[0];

  const castOps = [
    { ln: 10, code: 'D10', name: 'Kalıp & Döküm', wc: wc.dokum.id, min: 45, next: 20, out: items[semi[0]].id },
    { ln: 20, code: 'D20', name: 'Tesviye & Boyama', wc: wc.boyama.id, min: 30, next: 30, out: null },
    { ln: 30, code: 'D30', name: 'Kalite & Paket', wc: wc.boyama.id, min: 15, next: null, out: fgCast.id },
  ];
  const opMap = {};
  for (const op of castOps) {
    const ins = await client.query(
      `INSERT INTO routing_operations (
         route_id, line_no, operation_code, operation_name, work_center_id,
         duration_minutes, op_time, op_time_uom, next_line_no, output_item_id, require_qc
       ) VALUES ($1,$2,$3,$4,$5,$6,$6,'dk',$7,$8,TRUE) RETURNING id`,
      [rotaCast.id, op.ln, op.code, op.name, op.wc, op.min, op.next, op.out],
    );
    opMap[op.code] = ins.rows[0].id;
  }
  await client.query(
    `INSERT INTO routing_operation_components (operation_id, item_id, quantity, uom_code) VALUES
     ($1,$2,1.8,'KG'), ($1,$3,0.25,'KG')`,
    [opMap.D10, items['MM-ZN-AL'].id, items['MM-EPOXY'].id],
  );

  const routeCncCode = await nextSequenceCode(client, 'ROTA');
  const rotaCnc = (await client.query(
    `INSERT INTO routings (
       item_id, product_bom_id, route_code, route_name, template, is_default,
       company_id, plant_id, route_type, alternative_no, is_active, notes
     ) VALUES ($1,$2,$3,$4,FALSE,TRUE,$5,$6,'Uretim','00',TRUE,$7) RETURNING *`,
    [fgCnc.id, bomCnc.id, routeCncCode, 'Spider-Man CNC Rotası', firma.id, plant.id, tag],
  )).rows[0];

  const cncOps = [
    { ln: 10, code: 'C10', name: 'CNC Freze', wc: wc.cnc.id, min: 55, next: 20, out: items[semiCnc[0]].id },
    { ln: 20, code: 'C20', name: 'Montaj & Boyama', wc: wc.boyama.id, min: 25, next: null, out: fgCnc.id },
  ];
  for (const op of cncOps) {
    await client.query(
      `INSERT INTO routing_operations (
         route_id, line_no, operation_code, operation_name, work_center_id,
         duration_minutes, op_time, op_time_uom, next_line_no, output_item_id, require_qc
       ) VALUES ($1,$2,$3,$4,$5,$6,$6,'dk',$7,$8,TRUE) RETURNING id`,
      [rotaCnc.id, op.ln, op.code, op.name, op.wc, op.min, op.next, op.out],
    );
  }

  const listCode = `MARVEL-SAT-${firma.id}`;
  const pl = (await client.query(
    `INSERT INTO price_lists (list_code, list_name, currency_code, start_date, is_active, company_id)
     VALUES ($1,'MARVEL Satış Fiyat Listesi','TRY',$2,TRUE,$3)
     ON CONFLICT DO NOTHING RETURNING *`,
    [listCode, '2026-11-01', firma.id],
  )).rows[0] || (await client.query(`SELECT * FROM price_lists WHERE list_code=$1`, [listCode])).rows[0];

  if (pl) {
    for (const it of Object.values(items)) {
      if (it.item_type === 'Mamul') {
        await client.query(
          `INSERT INTO price_list_lines (list_id, item_id, unit_price)
           SELECT $1,$2,COALESCE($3,0) WHERE NOT EXISTS (
             SELECT 1 FROM price_list_lines WHERE list_id=$1 AND item_id=$2)`,
          [pl.id, it.id, Number(it.sales_price) || 0],
        );
      }
    }
  }

  // Stok tipine göre depo bağları. Yanlış depoya giriş STOK_DEPO_YOK üretmelidir.
  const allowedFor = (it) => {
    if (it.item_type === 'Mamul') return [wh.mam, wh.svk, wh.dok_wip, wh.cnc_wip, wh.ckk].filter(Boolean);
    if (it.item_type === 'YariMamul') return [wh.dok_wip, wh.cnc_wip, wh.hmd, wh.gkk, wh.ckk, wh.mam].filter(Boolean);
    return [wh.giris, wh.gkk, wh.hmd, wh.dok_wip, wh.cnc_wip].filter(Boolean);
  };
  const marvelWhIds = [wh.giris, wh.hmd, wh.dok_wip, wh.cnc_wip, wh.mam, wh.gkk, wh.ckk, wh.svk]
    .filter(Boolean)
    .map((w) => w.id);
  for (const it of Object.values(items)) {
    const allowed = allowedFor(it);
    const allowedIds = allowed.map((w) => w.id);
    if (marvelWhIds.length) {
      await client.query(
        `DELETE FROM item_warehouses
         WHERE item_id=$1 AND warehouse_id = ANY($2::int[]) AND NOT (warehouse_id = ANY($3::int[]))`,
        [it.id, marvelWhIds, allowedIds.length ? allowedIds : [0]],
      ).catch(() => null);
    }
    for (const w of allowed) {
      await client.query(
        `INSERT INTO item_warehouses (item_id, warehouse_id, plant_id, is_active)
         SELECT $1,$2,$3,TRUE WHERE NOT EXISTS (
           SELECT 1 FROM item_warehouses WHERE item_id=$1 AND warehouse_id=$2)`,
        [it.id, w.id, plant.id],
      ).catch(() => null);
    }
  }

  const boyaAlt = await createItem(client, {
    itemCode: 'MM-BOYA-MAT',
    name: 'Mat Metalik Boya',
    type: 'Hammadde',
    uom: 'LT',
    price: 210,
    companyId: firma.id,
    plantId: plant.id,
    girisWh: wh.hmd.id,
    cikisWh: wh.hmd.id,
    tag,
  });
  items['MM-BOYA-MAT'] = boyaAlt;
  if (items['MM-BOYA'] && boyaAlt) {
    await client.query(
      `INSERT INTO item_substitutes (item_id, substitute_item_id, priority, description, conversion_factor, is_bidirectional)
       SELECT $1,$2,1,'Aynı litre ailesinde mat metalik boya',1,TRUE
       WHERE NOT EXISTS (
         SELECT 1 FROM item_substitutes WHERE item_id=$1 AND substitute_item_id=$2)`,
      [items['MM-BOYA'].id, boyaAlt.id],
    ).catch(() => null);
    await client.query(
      `DELETE FROM item_substitutes
       WHERE item_id=$1 AND substitute_item_id=$2`,
      [items['MM-BOYA'].id, items['MM-EPOXY']?.id || 0],
    ).catch(() => null);
  }

  const mamWh = wh.mam?.id;
  const fg = items['MM-MAM-IRONMAN'];
  if (fg && mamWh) {
    await client.query(
      `INSERT INTO item_reservations
         (reservation_no, item_id, warehouse_id, quantity, remaining_quantity, status, description)
       SELECT 'RZ-MARVEL-MAM', $1, $2, 2, 2, 'Aktif', 'Satılabilir mamul rezervasyonu MARVEL-MAM'
       WHERE NOT EXISTS (SELECT 1 FROM item_reservations WHERE reservation_no='RZ-MARVEL-MAM')`,
      [fg.id, mamWh],
    ).catch((err) => log(`  rezervasyon: ${err.message}`));
  }

  // Maliyet kartı: son alış maliyetleri (hammadde) ve standart birim maliyetler (yarı mamul / mamul)
  const maliyet = {
    'MM-ZN-AL': 175, 'MM-AL-6061': 92, 'MM-EPOXY': 118, 'MM-PAK-KUTU': 82, 'MM-BOYA': 215, 'MM-BOYA-MAT': 205,
    'MM-YM-DOK-GOVDE': 510, 'MM-YM-CNC-GOVDE': 620,
    'MM-MAM-IRONMAN': 3150, 'MM-MAM-THOR': 2900, 'MM-MAM-HULK': 3350, 'MM-MAM-SPIDER': 3900, 'MM-MAM-PANTHER': 3800, 'MM-MAM-CAP': 3600,
  };
  for (const [kod, tutar] of Object.entries(maliyet)) {
    await client.query(
      `UPDATE items SET last_cost=$3 WHERE item_code=$1 AND company_id=$2`,
      [kod, firma.id, tutar],
    ).catch(() => null);
  }

  log(`Master data: ${Object.keys(items).length} stok, ${Object.keys(partners).length} cari, 2 BOM, 2 rota`);
  return {
    partners,
    items,
    fgCast,
    fgCnc,
    bomCast,
    bomCnc,
    rotaCast,
    rotaCnc,
    priceList: pl,
  };
}

module.exports = { seedMasterData, createItem, createPartner };