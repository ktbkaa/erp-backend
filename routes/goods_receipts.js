const express = require('express');
const router = express.Router();
const pool = require('../db');
const { sinir, baslik } = require('../src/utils/listeSiniri');
const { companyIdFromReq } = require('../src/utils/firmaScope');
const { withTransaction } = require('../src/utils/withTransaction');
const { assertNotPending } = require('../src/services/onayKapisiService');
const { nextDocumentNo } = require('../src/utils/belgeNo');
const { createStockMovement, assertItemWarehouseAllowed } = require('../src/services/stokHareketService');
const { resolveReceivingWarehouse, resolveIncomingQcWarehouse } = require('../src/services/kaliteService');
const { parametreAl } = require('../src/utils/yetki');
const { belgeSil, kilitHatasiYanit, BelgeKilitHatasi } = require('../src/services/belgeKilitService');
const { sendRouteError } = require('../src/middleware/errorHandler');

function wantsDraft(status) {
    const s = String(status || '').trim();
    return s === 'Taslak' || s === 'DRAFT';
}

async function insertDraftGoodsReceipt(client, ctx) {
    const {
        purchase_order_id, hedefDepoId, firmaId, plantId, kabulSatirlari,
        vendor_delivery_note_no, delivery_date, vendor_invoice_no, receipt_date,
        description, internal_note, incoming_qc_required, received_by, vendor_delivery_note_id,
    } = ctx;
    const kabulNo = await nextDocumentNo(client, 'MAL_KABUL');
    const kabul = await client.query(
        `INSERT INTO goods_receipts (
            receipt_no, purchase_order_id, warehouse_id, company_id, plant_id,
            vendor_delivery_note_no, delivery_date, vendor_invoice_no,
            receipt_date, description, internal_note, incoming_qc_required, received_by, status,
            vendor_delivery_note_id
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,COALESCE($9,CURRENT_DATE),$10,$11,$12,$13,'Taslak',$14)
         RETURNING id`,
        [
            kabulNo, purchase_order_id, hedefDepoId, firmaId, plantId,
            vendor_delivery_note_no || null, delivery_date || null, vendor_invoice_no || null,
            receipt_date || null, description || null, internal_note || null,
            incoming_qc_required !== false, received_by || null, vendor_delivery_note_id || null,
        ],
    );
    const kabulId = kabul.rows[0].id;
    let subtotal = 0;
    let taxAmount = 0;
    for (const s of kabulSatirlari) {
        const item = await client.query(`SELECT uom_code FROM items WHERE id=$1`, [s.item_id]);
        const miktar = Number(s.quantity || 0);
        const fiyat = Number(s.unit_price ?? 0);
        const iskonto = Number(s.discount_rate ?? 0);
        const kdvOran = Number(s.vat_rate ?? 20);
        const net = miktar * fiyat * (1 - iskonto / 100);
        const kdvTutar = Math.round(net * kdvOran) / 100;
        subtotal += net;
        taxAmount += kdvTutar;
        await client.query(
            `INSERT INTO goods_receipt_lines (
                receipt_id, order_line_id, item_id, quantity, accepted_quantity, rejected_qty,
                uom_code, unit_price, lot_id, lot_no, serial_no, stock_status, bin_code,
                expiry_date, line_description, vat_rate, discount_rate, vat_amount
             ) VALUES ($1,$2,$3,$4,$5,0,$6,$7,$8,$9,$10,'Kullanilabilir',$11,$12,$13,$14,$15,$16)`,
            [
                kabulId, s.order_line_id || null, s.item_id, miktar, s.accepted_quantity ?? miktar,
                s.uom_code || item.rows[0]?.uom_code || null, fiyat,
                s.lot_id || null, s.lot_no || null, s.serial_no || null,
                s.bin_code || null, s.expiry_date || null, s.line_description || null,
                kdvOran, iskonto, kdvTutar,
            ],
        );
    }
    await client.query(
        `UPDATE goods_receipts SET subtotal=$2, tax_amount=$3, grand_total=$4 WHERE id=$1`,
        [kabulId, subtotal, taxAmount, subtotal + taxAmount],
    );
    return kabulId;
}

async function getGoodsReceipt(id) {
    const k = await pool.query(`
        SELECT mk.*, sas.order_no, sas.partner_id, d.warehouse_code, d.warehouse_name
        FROM goods_receipts mk
        JOIN purchase_orders sas ON sas.id = mk.purchase_order_id
        JOIN warehouses d ON d.id = mk.warehouse_id
        WHERE mk.id = $1
    `, [id]);
    if (!k.rows[0]) return null;
    const satirlar = await pool.query(`
        SELECT mks.*, st.item_code, st.item_name
        FROM goods_receipt_lines mks
        JOIN items st ON st.id = mks.item_id
        WHERE mks.receipt_id = $1 ORDER BY mks.id
    `, [id]);
    return { ...k.rows[0], satirlar: satirlar.rows };
}

router.get('/', async (req, res) => {
    try {
        const liste = await (() => { const firmaId = companyIdFromReq(req); const params = []; let sql = 'SELECT id, COUNT(*) OVER() AS _toplam FROM goods_receipts'; if (firmaId) { params.push(firmaId); sql += ' WHERE company_id = $' + params.length; } sql += ' ORDER BY id DESC' + sinir(req).tail; return pool.query(sql, params); })();
        const result = [];
        for (const r of liste.rows) result.push(await getGoodsReceipt(r.id));
        baslik(res, liste.rows);
        res.json(result);
    } catch (err) {
        if (err.code === '23503') {
                    return res.status(409).json({
                        hata: 'Kayıt bağlı veriler nedeniyle silinemedi veya güncellenemedi. Önce ilişkili kayıtları kaldırın.',
                        kod: 'ERR-FK-23503',
                    });
                }
        sendRouteError(res, err);
    }
});

/**
 * Satınalma siparişinden mal kabul + Ana Depo stok girişi
 * Body: { purchase_order_id, warehouse_id, satirlar?: [{ order_line_id, quantity }] }
 * satirlar yoksa kalan miktarın tamamı alınır.
 */
async function createGoodsReceipt(req, res) {
    try {
        const {
            purchase_order_id, warehouse_id, satirlar, company_id,
            vendor_delivery_note_no, delivery_date, vendor_invoice_no,
            receipt_date, description, internal_note, incoming_qc_required, received_by,
            status: kabulDurum, vendor_delivery_note_id,
        } = req.body;
        if (!purchase_order_id) {
            return res.status(400).json({ hata: 'purchase_order_id zorunlu.' });
        }
        // vendor_invoice_no zorunlu değil — yalnızca irsaliye/sipariş ile kabul yapılabilir
        // warehouse_id artık opsiyonel: stok her zaman Giriş Depo'ya alınır

        const id = await withTransaction(pool, async (client) => {
            const siparis = await client.query(
                'SELECT * FROM purchase_orders WHERE id = $1 FOR UPDATE',
                [purchase_order_id]
            );
            if (!siparis.rows[0]) throw new Error('Sipariş bulunamadı.');
            if (['Iptal', 'Kapali'].includes(siparis.rows[0].status)) {
                throw new Error(`Sipariş kapalı/iptal: ${siparis.rows[0].status}`);
            }
            await assertNotPending(client, 'SATINALMA_SIPARIS', siparis.rows[0], 'mal kabul');

            if (vendor_delivery_note_id && Array.isArray(satirlar)) {
                for (const ks of satirlar) {
                    const qty = Number(ks.quantity || 0);
                    const line = await client.query(
                        `SELECT id, quantity, COALESCE(accepted_quantity, 0) AS accepted_quantity, item_id, order_line_id
                         FROM vendor_delivery_note_lines
                         WHERE delivery_note_id = $1
                           AND (
                             ($2::int IS NOT NULL AND order_line_id = $2)
                             OR ($3::int IS NOT NULL AND item_id = $3)
                           )
                         ORDER BY id LIMIT 1`,
                        [vendor_delivery_note_id, ks.order_line_id || null, ks.item_id || null],
                    );
                    const irs = line.rows[0];
                    if (irs && Number(irs.accepted_quantity) + qty > Number(irs.quantity) + 1e-9) {
                        const err = new Error(`Mal kabul miktarı irsaliye miktarını aşıyor (irsaliye satırı ${irs.id}).`);
                        err.status = 400;
                        err.code = 'IRSALIYE_MIKTAR_ASILDI';
                        throw err;
                    }
                }
            }

            const siparisSatirlari = await client.query(
                'SELECT * FROM purchase_order_lines WHERE purchase_order_id = $1 FOR UPDATE',
                [purchase_order_id]
            );

            let kabulSatirlari = satirlar;
            if (!Array.isArray(kabulSatirlari) || kabulSatirlari.length === 0) {
                if (vendor_delivery_note_id) {
                    const irsSat = await client.query(
                        `SELECT * FROM vendor_delivery_note_lines WHERE delivery_note_id=$1 ORDER BY id`,
                        [vendor_delivery_note_id]
                    );
                    kabulSatirlari = irsSat.rows
                        .map((s) => ({
                            order_line_id: s.order_line_id,
                            item_id: s.item_id,
                            quantity: Number(s.quantity) - Number(s.accepted_quantity ?? s.accepted_flag ?? 0),
                            uom_code: s.uom_code,
                            unit_price: s.unit_price,
                            _irsaliye_satir_id: s.id,
                        }))
                        .filter((s) => s.quantity > 0 && s.order_line_id);
                } else {
                    kabulSatirlari = siparisSatirlari.rows
                        .map((s) => ({
                            order_line_id: s.id,
                            quantity: Number(s.quantity) - Number(s.received_quantity),
                        }))
                        .filter((s) => s.quantity > 0);
                }
            } else {
                // UI serbest satır: item_id → order_line_id eşle
                kabulSatirlari = kabulSatirlari.map((ks) => {
                    if (ks.order_line_id) return ks;
                    const hit = siparisSatirlari.rows.find(
                        (s) => Number(s.item_id) === Number(ks.item_id)
                            && Number(s.quantity) - Number(s.received_quantity) > 0
                    );
                    return hit ? { ...ks, order_line_id: hit.id } : ks;
                }).filter((ks) => ks.order_line_id && Number(ks.quantity) > 0);
            }
            if (kabulSatirlari.length === 0) throw new Error('Kabul edilecek kalan miktar yok.');

            if (vendor_delivery_note_id) {
                const ir = await client.query(
                    `SELECT * FROM vendor_delivery_notes WHERE id=$1 FOR UPDATE`,
                    [vendor_delivery_note_id]
                );
                if (!ir.rows[0]) throw new Error('Tedarikçi irsaliyesi bulunamadı.');
                if (['Kapali', 'Iptal'].includes(ir.rows[0].status)) {
                    throw new Error(`İrsaliye kapalı/iptal: ${ir.rows[0].status}`);
                }
                if (Number(ir.rows[0].partner_id) !== Number(siparis.rows[0].partner_id)) {
                    throw new Error('İrsaliye tedarikçisi sipariş tedarikçisi ile uyuşmuyor.');
                }
            }

            const hareketSatirlari = [];
            const islenen = [];
            const plantId = siparis.rows[0].plant_id || null;
            const girisDepo = await resolveReceivingWarehouse(client, plantId);
            if (!girisDepo) {
                throw new Error('Giriş deposu tanımlı değil (GIRIS_DEPO_KODU / warehouse_role=Giris).');
            }
            // Mal kabul her zaman Giriş Depo'ya düşer; miktar kontrolü → GKK → Hammadde
            const hedefDepoId = girisDepo.id;
            const depoZorunlu = String(await parametreAl(client, 'STOK_DEPO_ZORUNLU', 'Evet')).toLowerCase() === 'evet';

            if (wantsDraft(kabulDurum)) {
                let firmaId = company_id || siparis.rows[0].company_id || companyIdFromReq(req) || null;
                if (!firmaId && plantId) {
                    const pf = await client.query(`SELECT company_id FROM plants WHERE id=$1`, [plantId]);
                    firmaId = pf.rows[0]?.company_id || null;
                }
                for (const ks of kabulSatirlari) {
                    const satir = siparisSatirlari.rows.find((x) => x.id === Number(ks.order_line_id));
                    if (!satir) throw new Error(`Sipariş satırı yok: ${ks.order_line_id}`);
                    const kalan = Number(satir.quantity) - Number(satir.received_quantity);
                    if (Number(ks.quantity) - kalan > 1e-9) {
                        throw new Error(`Fazla kabul engellendi. Satır=${satir.id}, kalan=${kalan}, istenen=${ks.quantity}`);
                    }
                    if (depoZorunlu) await assertItemWarehouseAllowed(client, satir.item_id, hedefDepoId);
                    ks.item_id = satir.item_id;
                    ks.uom_code = ks.uom_code || satir.uom_code || null;
                    if (ks.unit_price == null) ks.unit_price = satir.unit_price;
                }
                return insertDraftGoodsReceipt(client, {
                    purchase_order_id, hedefDepoId, firmaId, plantId, kabulSatirlari,
                    vendor_delivery_note_no, delivery_date, vendor_invoice_no, receipt_date,
                    description, internal_note, incoming_qc_required, received_by, vendor_delivery_note_id,
                });
            }

            for (const ks of kabulSatirlari) {
                const satir = siparisSatirlari.rows.find((x) => x.id === Number(ks.order_line_id));
                if (!satir) throw new Error(`Sipariş satırı yok: ${ks.order_line_id}`);
                const kalan = Number(satir.quantity) - Number(satir.received_quantity);
                const quantity = Number(ks.quantity);
                if (quantity <= 0) throw new Error('Kabul miktarı > 0 olmalı.');
                if (quantity - kalan > 1e-9) {
                    throw new Error(`Fazla kabul engellendi. Satır=${satir.id}, kalan=${kalan}, istenen=${quantity}`);
                }

                const stok = await client.query(
                    `SELECT id, uom_code, quality_control_required, default_receipt_warehouse_id, lot_policy,
                            item_code, item_name
                     FROM items WHERE id=$1`,
                    [satir.item_id]
                );
                if (!stok.rows[0]) throw new Error(`Stok yok: ${satir.item_id}`);

                if (depoZorunlu) {
                    // Stok bu depoya tanımlı değilse işlem yapılmaz (otomatik oluşturma yok)
                    await assertItemWarehouseAllowed(client, satir.item_id, hedefDepoId);
                }

                await client.query(
                    `UPDATE purchase_order_lines
                     SET received_quantity = received_quantity + $1 WHERE id = $2`,
                    [quantity, satir.id]
                );

                const uiLot = Array.isArray(kabulSatirlari)
                    ? kabulSatirlari.find((x) => Number(x.order_line_id) === Number(satir.id)
                        || Number(x.item_id) === Number(satir.item_id))
                    : null;
                hareketSatirlari.push({
                    item_id: satir.item_id,
                    quantity,
                    direction: 1,
                    uom_code: satir.uom_code || stok.rows[0].uom_code,
                    stock_status: (req.body.incoming_qc_required === true
                        || (req.body.incoming_qc_required !== false && stok.rows[0].quality_control_required))
                        ? 'Kalitede'
                        : 'Kullanilabilir',
                    lot_id: uiLot?.lot_id || null,
                    lot_no: uiLot?.lot_no || null,
                    warehouse_id: hedefDepoId,
                    order_line_id: satir.id,
                    ordered_quantity: Number(satir.quantity),
                    item_code: satir.item_code || stok.rows[0].item_code,
                    item_name: satir.item_name || stok.rows[0].item_name,
                });
                islenen.push({
                    order_line_id: satir.id,
                    item_id: satir.item_id,
                    quantity,
                    warehouse_id: hedefDepoId,
                    ordered_quantity: Number(satir.quantity),
                    item_code: satir.item_code || stok.rows[0].item_code,
                    item_name: satir.item_name || stok.rows[0].item_name,
                    uom_code: satir.uom_code || stok.rows[0].uom_code,
                });
            }

            const { findMovementCode, BELGE_TIPI } = require('../src/utils/belgeOmurga');
            const hk = await findMovementCode(client, BELGE_TIPI.MAL_KABUL);
            const hareket = await createStockMovement(client, {
                hareketTipi: 'SATINALMA_GIRIS',
                isYeriId: plantId,
                depoId: hedefDepoId,
                belgeTipi: 'MAL_KABUL',
                description: `SAS ${siparis.rows[0].order_no} mal kabul → Giriş Depo`,
                hareketKoduId: hk?.id || null,
                satirlar: hareketSatirlari,
            });
            const anaHareketId = hareket.hareket.id;

            const kabulNo = await nextDocumentNo(client, 'MAL_KABUL');
            let firmaId = company_id || siparis.rows[0].company_id || companyIdFromReq(req) || null;
            if (!firmaId && plantId) {
                const pf = await client.query(`SELECT company_id FROM plants WHERE id=$1`, [plantId]);
                firmaId = pf.rows[0]?.company_id || null;
            }
            const gkkDepo = await resolveIncomingQcWarehouse(client, plantId);
            const kabul = await client.query(
                `INSERT INTO goods_receipts (
                    receipt_no, purchase_order_id, warehouse_id, item_movement_id, company_id, plant_id,
                    vendor_delivery_note_no, delivery_date, vendor_invoice_no,
                    receipt_date, description, internal_note, incoming_qc_required, received_by, status,
                    vendor_delivery_note_id
                 ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,COALESCE($10,CURRENT_DATE),$11,$12,$13,$14,COALESCE($15,'Onayli'),$16)
                 RETURNING id`,
                [
                    kabulNo, purchase_order_id, hedefDepoId, anaHareketId, firmaId, plantId,
                    vendor_delivery_note_no || null, delivery_date || null, vendor_invoice_no || null,
                    receipt_date || null, description || null, internal_note || null,
                    req.body.incoming_qc_required !== false,
                    received_by || null, kabulDurum || 'Onayli',
                    vendor_delivery_note_id || null,
                ]
            );
            const kabulId = kabul.rows[0].id;
            const receiptLineIds = [];

            for (const s of islenen) {
                const uiSat = Array.isArray(kabulSatirlari)
                    ? kabulSatirlari.find((x) => Number(x.order_line_id) === Number(s.order_line_id)
                        || Number(x.item_id) === Number(s.item_id))
                    : null;
                const lineIns = await client.query(
                    `INSERT INTO goods_receipt_lines (
                        receipt_id, order_line_id, item_id, quantity,
                        accepted_quantity, rejected_qty, uom_code, unit_price, lot_id, lot_no, serial_no,
                        stock_status, bin_code, expiry_date, line_description
                     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)
                     RETURNING id`,
                    [
                        kabulId, s.order_line_id, s.item_id, s.quantity,
                        uiSat?.accepted_quantity ?? uiSat?.accepted_flag ?? s.quantity, uiSat?.rejected_qty ?? 0,
                        uiSat?.uom_code || s.uom_code || null, uiSat?.unit_price ?? s.unit_price ?? null,
                        hareket.satirlar?.[receiptLineIds.length]?.lot_id || uiSat?.lot_id || null,
                        uiSat?.lot_no || null, uiSat?.serial_no || null,
                        hareketSatirlari[receiptLineIds.length]?.stock_status || 'Kullanilabilir',
                        uiSat?.bin_code || null, uiSat?.expiry_date || null,
                        uiSat?.line_description || null,
                    ]
                );
                const fiyat = Number(uiSat?.unit_price ?? s.unit_price ?? 0);
                const miktar = Number(s.quantity || 0);
                const iskonto = Number(uiSat?.discount_rate ?? s.discount_rate ?? 0);
                const kdvOran = Number(uiSat?.vat_rate ?? s.vat_rate ?? 20);
                const net = miktar * fiyat * (1 - iskonto / 100);
                const kdvTutar = Math.round(net * kdvOran) / 100;
                await client.query(
                    `UPDATE goods_receipt_lines
                     SET vat_rate=$2, discount_rate=$3, vat_amount=$4
                     WHERE id=$1`,
                    [lineIns.rows[0].id, kdvOran, iskonto, kdvTutar],
                );
                receiptLineIds.push({
                    ...s,
                    receipt_line_id: lineIns.rows[0].id,
                    uiSat,
                });
                if (vendor_delivery_note_id) {
                    const irsSatId = uiSat?._irsaliye_satir_id;
                    if (irsSatId) {
                        await client.query(
                            `UPDATE vendor_delivery_note_lines
                             SET accepted_quantity = COALESCE(accepted_quantity,0) + $1 WHERE id=$2`,
                            [s.quantity, irsSatId]
                        );
                    } else {
                        await client.query(
                            `UPDATE vendor_delivery_note_lines
                             SET accepted_quantity = COALESCE(accepted_quantity,0) + $1
                             WHERE delivery_note_id=$2 AND (
                               order_line_id=$3 OR (order_line_id IS NULL AND item_id=$4)
                             )`,
                            [s.quantity, vendor_delivery_note_id, s.order_line_id, s.item_id]
                        );
                    }
                }
            }

            const tutar = await client.query(
                `SELECT COALESCE(SUM(quantity * COALESCE(unit_price,0) * (1 - COALESCE(discount_rate,0)/100)), 0) AS subtotal,
                        COALESCE(SUM(COALESCE(vat_amount,0)), 0) AS tax_amount
                 FROM goods_receipt_lines WHERE receipt_id=$1`,
                [kabulId],
            );
            const subtotal = Number(tutar.rows[0].subtotal);
            const taxAmount = Number(tutar.rows[0].tax_amount);
            await client.query(
                `UPDATE goods_receipts SET subtotal=$2, tax_amount=$3, grand_total=$4 WHERE id=$1`,
                [kabulId, subtotal, taxAmount, subtotal + taxAmount],
            );

            if (vendor_delivery_note_id) {
                const kalan = await client.query(
                    `SELECT COUNT(*)::int AS n FROM vendor_delivery_note_lines
                     WHERE delivery_note_id=$1 AND COALESCE(accepted_quantity,0) + 1e-9 < quantity`,
                    [vendor_delivery_note_id]
                );
                const yeniDurum = kalan.rows[0].n === 0 ? 'Kapali' : 'Kismi';
                await client.query(
                    `UPDATE vendor_delivery_notes SET status=$2 WHERE id=$1`,
                    [vendor_delivery_note_id, yeniDurum]
                );
            }

            // Giriş kontrol belgesi: miktar/ürün doğrulaması sonrası GKK'ya aktarım
            const inspNo = await nextDocumentNo(client, 'GIRIS_KONTROL');
            const insp = await client.query(
                `INSERT INTO incoming_inspections (
                    inspection_no, company_id, plant_id, purchase_order_id, goods_receipt_id,
                    source_warehouse_id, target_warehouse_id, status, description
                 ) VALUES ($1,$2,$3,$4,$5,$6,$7,'Acik',$8) RETURNING id`,
                [
                    inspNo, firmaId, plantId, purchase_order_id, kabulId,
                    hedefDepoId, gkkDepo?.id || null,
                    `Mal kabul ${kabulNo} giriş kontrolü`,
                ]
            );
            let lineNo = 1;
            for (const s of receiptLineIds) {
                const matchOk = Math.abs(Number(s.ordered_quantity) - Number(s.quantity)) < 1e-9;
                await client.query(
                    `INSERT INTO incoming_inspection_lines (
                        inspection_id, line_no, order_line_id, receipt_line_id, item_id,
                        ordered_quantity, received_quantity, accepted_quantity, rejected_quantity,
                        uom_code, match_ok, item_code, item_name, lot_id
                     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,0,$9,$10,$11,$12,$13)`,
                    [
                        insp.rows[0].id, lineNo++, s.order_line_id, s.receipt_line_id, s.item_id,
                        s.ordered_quantity, s.quantity, s.quantity,
                        s.uom_code || null, matchOk, s.item_code || null, s.item_name || null,
                        (await client.query(`SELECT lot_id FROM goods_receipt_lines WHERE id=$1`, [s.receipt_line_id])).rows[0]?.lot_id || null,
                    ]
                );
            }

            // Sipariş durumu
            const guncel = await client.query(
                'SELECT quantity, received_quantity FROM purchase_order_lines WHERE purchase_order_id = $1',
                [purchase_order_id]
            );
            const hepsi = guncel.rows.every((r) => Number(r.received_quantity) + 1e-9 >= Number(r.quantity));
            const hic = guncel.rows.every((r) => Number(r.received_quantity) === 0);
            const status = hepsi ? 'Kapali' : hic ? 'Onayli' : 'KismiTeslim';
            await client.query('UPDATE purchase_orders SET status = $1 WHERE id = $2', [status, purchase_order_id]);

            if (anaHareketId) {
                await client.query(
                    'UPDATE stock_movements SET document_id = $1 WHERE id = $2',
                    [kabulId, anaHareketId]
                );
            }

            return kabulId;
        });

        res.status(201).json(await getGoodsReceipt(id));
    } catch (err) {
        res.status(400).json({ hata: err.message });
    }
}

router.post('/', createGoodsReceipt);

router.get('/:id', async (req, res) => {
    try {
        const row = await getGoodsReceipt(req.params.id);
        if (!row) return res.status(404).json({ hata: 'Mal kabul bulunamadı.' });
        const { companyIdFromReq, assertCompanyRecord } = require('../src/utils/firmaScope');
        const firmaId = companyIdFromReq(req);
        if (firmaId && !(await assertCompanyRecord(require('../db'), 'goods_receipts', row.id, firmaId))) {
            return res.status(404).json({ hata: 'Mal kabul bulunamadı (firma kapsamı).' });
        }
        res.json(row);
    } catch (err) {
        if (err.code === '23503') {
                    return res.status(409).json({
                        hata: 'Kayıt bağlı veriler nedeniyle silinemedi veya güncellenemedi. Önce ilişkili kayıtları kaldırın.',
                        kod: 'ERR-FK-23503',
                    });
                }
        sendRouteError(res, err);
    }
});

router.put('/:id', async (req, res) => {
    try {
        const cur = await pool.query(
            `SELECT id, status, item_movement_id FROM goods_receipts WHERE id=$1`,
            [req.params.id],
        );
        if (!cur.rows[0]) return res.status(404).json({ hata: 'Mal kabul bulunamadı.' });
        if (cur.rows[0].item_movement_id || String(cur.rows[0].status || '') !== 'Taslak') {
            return kilitHatasiYanit(res, new BelgeKilitHatasi(
                'Mal kabul stok hareketi üretir; düzenlenemez. Düzeltme için «İade» işlemi yapıp yeni mal kabul girin.',
                { kod: 'BELGE_STOK_ISLENMIS', tablo: 'goods_receipts', id: Number(req.params.id), alternatif: `İade: POST /mal-kabuller/${req.params.id}/iade` }
            ), req);
        }
        const body = req.body || {};
        await withTransaction(pool, async (client) => {
            await client.query(
                `UPDATE goods_receipts
                 SET description=COALESCE($2, description),
                     receipt_date=COALESCE($3::date, receipt_date),
                     internal_note=COALESCE($4, internal_note)
                 WHERE id=$1`,
                [req.params.id, body.description ?? null, body.receipt_date || null, body.internal_note ?? null],
            );
            if (Array.isArray(body.satirlar)) {
                if (!body.satirlar.length) throw Object.assign(new Error('satirlar zorunlu.'), { status: 400 });
                await client.query(`DELETE FROM goods_receipt_lines WHERE receipt_id=$1`, [req.params.id]);
                for (const s of body.satirlar) {
                    if (!s.item_id || !(Number(s.quantity) > 0)) continue;
                    const item = await client.query(`SELECT uom_code FROM items WHERE id=$1`, [s.item_id]);
                    await client.query(
                        `INSERT INTO goods_receipt_lines (
                            receipt_id, order_line_id, item_id, quantity, accepted_quantity, rejected_qty,
                            uom_code, unit_price, lot_no, line_description
                         ) VALUES ($1,$2,$3,$4,$4,0,$5,$6,$7,$8)`,
                        [
                            req.params.id, s.order_line_id || null, s.item_id, Number(s.quantity),
                            s.uom_code || item.rows[0]?.uom_code || null,
                            s.unit_price ?? 0, s.lot_no || null, s.line_description || null,
                        ],
                    );
                }
            }
        });
        res.json(await getGoodsReceipt(req.params.id));
    } catch (err) {
        sendRouteError(res, err);
    }
});

async function postDraftGoodsReceipt(client, receipt, req) {
    const siparis = await client.query(`SELECT * FROM purchase_orders WHERE id=$1 FOR UPDATE`, [receipt.purchase_order_id]);
    if (!siparis.rows[0]) throw Object.assign(new Error('Sipariş bulunamadı.'), { status: 404 });
    if (['Iptal', 'Kapali'].includes(siparis.rows[0].status)) {
        throw Object.assign(new Error(`Sipariş kapalı/iptal: ${siparis.rows[0].status}`), { status: 409 });
    }
    const poLines = await client.query(
        `SELECT * FROM purchase_order_lines WHERE purchase_order_id=$1 FOR UPDATE`,
        [receipt.purchase_order_id],
    );
    const plantId = receipt.plant_id || siparis.rows[0].plant_id || null;
    const girisDepo = await resolveReceivingWarehouse(client, plantId);
    if (!girisDepo) throw new Error('Giriş deposu tanımlı değil (GIRIS_DEPO_KODU / warehouse_role=Giris).');
    const hedefDepoId = girisDepo.id;
    const depoZorunlu = String(await parametreAl(client, 'STOK_DEPO_ZORUNLU', 'Evet')).toLowerCase() === 'evet';
    const gkkDepo = await resolveIncomingQcWarehouse(client, plantId);
    const hareketSatirlari = [];
    const islenen = [];
    for (const line of receipt.satirlar || []) {
        const satir = poLines.rows.find((x) => Number(x.id) === Number(line.order_line_id));
        if (!satir) throw new Error(`Sipariş satırı yok: ${line.order_line_id}`);
        const kalan = Number(satir.quantity) - Number(satir.received_quantity);
        const quantity = Number(line.quantity);
        if (!(quantity > 0)) throw new Error('Kabul miktarı > 0 olmalı.');
        if (quantity - kalan > 1e-9) {
            throw new Error(`Fazla kabul engellendi. Satır=${satir.id}, kalan=${kalan}, istenen=${quantity}`);
        }
        const stok = await client.query(
            `SELECT id, uom_code, quality_control_required, item_code, item_name FROM items WHERE id=$1`,
            [satir.item_id],
        );
        if (!stok.rows[0]) throw new Error(`Stok yok: ${satir.item_id}`);
        if (depoZorunlu) await assertItemWarehouseAllowed(client, satir.item_id, hedefDepoId);
        await client.query(
            `UPDATE purchase_order_lines SET received_quantity = received_quantity + $1 WHERE id=$2`,
            [quantity, satir.id],
        );
        const qc = receipt.incoming_qc_required === true
            || (receipt.incoming_qc_required !== false && stok.rows[0].quality_control_required);
        hareketSatirlari.push({
            item_id: satir.item_id,
            quantity,
            direction: 1,
            uom_code: line.uom_code || satir.uom_code || stok.rows[0].uom_code,
            stock_status: qc ? 'Kalitede' : 'Kullanilabilir',
            lot_id: line.lot_id || null,
            lot_no: line.lot_no || null,
            warehouse_id: hedefDepoId,
            order_line_id: satir.id,
        });
        islenen.push({ ...line, item_code: stok.rows[0].item_code, item_name: stok.rows[0].item_name, ordered_quantity: satir.quantity, stock_status: qc ? 'Kalitede' : 'Kullanilabilir' });
        await client.query(
            `UPDATE goods_receipt_lines SET stock_status=$2, uom_code=COALESCE(uom_code, $3) WHERE id=$1`,
            [line.id, qc ? 'Kalitede' : 'Kullanilabilir', line.uom_code || stok.rows[0].uom_code],
        );
    }
    const { findMovementCode, BELGE_TIPI } = require('../src/utils/belgeOmurga');
    const hk = await findMovementCode(client, BELGE_TIPI.MAL_KABUL);
    const hareket = await createStockMovement(client, {
        hareketTipi: 'SATINALMA_GIRIS',
        isYeriId: plantId,
        depoId: hedefDepoId,
        belgeTipi: 'MAL_KABUL',
        belgeId: receipt.id,
        description: `SAS ${siparis.rows[0].order_no} mal kabul → Giriş Depo`,
        hareketKoduId: hk?.id || null,
        firmaId: receipt.company_id,
        satirlar: hareketSatirlari,
    });
    if (receipt.vendor_delivery_note_id) {
        for (const s of islenen) {
            await client.query(
                `UPDATE vendor_delivery_note_lines
                 SET accepted_quantity = COALESCE(accepted_quantity,0) + $1
                 WHERE delivery_note_id=$2 AND (order_line_id=$3 OR (order_line_id IS NULL AND item_id=$4))`,
                [Number(s.quantity), receipt.vendor_delivery_note_id, s.order_line_id, s.item_id],
            );
        }
        const kalanDn = await client.query(
            `SELECT COUNT(*)::int AS n FROM vendor_delivery_note_lines
             WHERE delivery_note_id=$1 AND COALESCE(accepted_quantity,0) + 1e-9 < quantity`,
            [receipt.vendor_delivery_note_id],
        );
        await client.query(
            `UPDATE vendor_delivery_notes SET status=$2 WHERE id=$1`,
            [receipt.vendor_delivery_note_id, kalanDn.rows[0].n === 0 ? 'Kapali' : 'Kismi'],
        );
    }
    const inspNo = await nextDocumentNo(client, 'GIRIS_KONTROL');
    const insp = await client.query(
        `INSERT INTO incoming_inspections (
            inspection_no, company_id, plant_id, purchase_order_id, goods_receipt_id,
            source_warehouse_id, target_warehouse_id, status, description
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,'Acik',$8) RETURNING id`,
        [
            inspNo, receipt.company_id, plantId, receipt.purchase_order_id, receipt.id,
            hedefDepoId, gkkDepo?.id || null, `Mal kabul ${receipt.receipt_no} giriş kontrolü`,
        ],
    );
    let lineNo = 1;
    for (const s of islenen) {
        await client.query(
            `INSERT INTO incoming_inspection_lines (
                inspection_id, line_no, order_line_id, receipt_line_id, item_id,
                ordered_quantity, received_quantity, accepted_quantity, rejected_quantity,
                uom_code, match_ok, item_code, item_name, lot_id
             ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,0,$9,$10,$11,$12,$13)`,
            [
                insp.rows[0].id, lineNo++, s.order_line_id, s.id, s.item_id,
                s.ordered_quantity, s.quantity, s.quantity,
                s.uom_code || null, Math.abs(Number(s.ordered_quantity) - Number(s.quantity)) < 1e-9,
                s.item_code || null, s.item_name || null, s.lot_id || null,
            ],
        );
    }
    const guncel = await client.query(
        `SELECT quantity, received_quantity FROM purchase_order_lines WHERE purchase_order_id=$1`,
        [receipt.purchase_order_id],
    );
    const hepsi = guncel.rows.every((r) => Number(r.received_quantity) + 1e-9 >= Number(r.quantity));
    const hic = guncel.rows.every((r) => Number(r.received_quantity) === 0);
    await client.query(
        `UPDATE purchase_orders SET status=$1 WHERE id=$2`,
        [hepsi ? 'Kapali' : hic ? 'Onayli' : 'KismiTeslim', receipt.purchase_order_id],
    );
    await client.query(
        `UPDATE goods_receipts
         SET item_movement_id=$2, warehouse_id=$3, status='Onayli'
         WHERE id=$1`,
        [receipt.id, hareket.hareket.id, hedefDepoId],
    );
    void req;
}

router.post('/:id/onayla', async (req, res) => {
    try {
        const cur = await getGoodsReceipt(req.params.id);
        if (!cur) return res.status(404).json({ hata: 'Mal kabul bulunamadı.' });
        const firmaId = companyIdFromReq(req);
        if (firmaId && Number(cur.company_id) !== Number(firmaId)) {
            return res.status(404).json({ hata: 'Mal kabul bulunamadı (firma kapsamı).', kod: 'FIRMA_KAPSAM' });
        }
        if (String(cur.status || '') !== 'Taslak' || cur.item_movement_id) {
            return res.status(409).json({ hata: `Mal kabul onaylanamaz (durum: ${cur.status}).`, kod: 'MK_ONAY_YOK' });
        }
        await withTransaction(pool, async (client) => {
            const locked = await client.query(`SELECT * FROM goods_receipts WHERE id=$1 FOR UPDATE`, [cur.id]);
            if (!locked.rows[0] || locked.rows[0].status !== 'Taslak' || locked.rows[0].item_movement_id) {
                throw Object.assign(new Error('Mal kabul onaylanamaz.'), { status: 409, kod: 'MK_ONAY_YOK' });
            }
            await postDraftGoodsReceipt(client, { ...locked.rows[0], satirlar: cur.satirlar }, req);
        });
        res.json(await getGoodsReceipt(cur.id));
    } catch (err) {
        sendRouteError(res, err);
    }
});

router.delete('/:id', async (req, res) => {
    try {
        const result = await withTransaction(pool, (client) => belgeSil(client, 'goods_receipts', Number(req.params.id), { req }));
        if (!result) return res.status(404).json({ hata: 'Mal kabul bulunamadı.' });
        res.json({ is_deleted: true, id: Number(req.params.id) });
    } catch (err) {
        if (kilitHatasiYanit(res, err, req)) return;
        if (err.code === '23503') {
                    return res.status(409).json({
                        hata: 'Kayıt bağlı veriler nedeniyle silinemedi veya güncellenemedi. Önce ilişkili kayıtları kaldırın.',
                        kod: 'ERR-FK-23503',
                    });
                }
        sendRouteError(res, err);
    }
});

/**
 * Mal kabul → Alış faturası (REQ-PUR-006 / REQ-FIN-001 / P13)
 * POST /mal-kabuller/:id/fatura-olustur
 */
router.post('/:id/fatura-olustur', async (req, res, next) => {
    try {
        const kabulId = Number(req.params.id);
        const faturaId = await withTransaction(pool, async (client) => {
            const kLock = await client.query(
                `SELECT * FROM goods_receipts WHERE id = $1 FOR UPDATE`,
                [kabulId]
            );
            if (!kLock.rows[0]) throw Object.assign(new Error('Mal kabul bulunamadı.'), { status: 404 });
            const k = await client.query(
                `SELECT mk.*, sas.partner_id, sas.id AS purchase_order_id, sas.order_no
                 FROM goods_receipts mk
                 JOIN purchase_orders sas ON sas.id = mk.purchase_order_id
                 WHERE mk.id = $1`,
                [kabulId]
            );
            const mevcut = await client.query(
                `SELECT id FROM invoices WHERE goods_receipt_id = $1 LIMIT 1`,
                [kabulId]
            );
            if (mevcut.rows[0]) {
                throw Object.assign(new Error(`Bu mal kabul zaten faturalandı (fatura id=${mevcut.rows[0].id}).`), { status: 409 });
            }
            const satirlar = await client.query(
                `SELECT mks.*, COALESCE(ss.unit_price, 0) AS unit_price, ss.uom_code
                 FROM goods_receipt_lines mks
                 LEFT JOIN purchase_order_lines ss ON ss.id = mks.order_line_id
                 WHERE mks.receipt_id = $1 ORDER BY mks.id`,
                [kabulId]
            );
            if (!satirlar.rows.length) throw Object.assign(new Error('Mal kabul satırı yok.'), { status: 400 });

            const no = await nextDocumentNo(client, 'ALIS_FATURA');
            let toplam = 0;
            let toplamKdv = 0;
            const kdvOran = Number(req.body.vat_rate ?? 20);
            for (const s of satirlar.rows) {
                const satir = Number(s.quantity) * Number(s.unit_price || 0);
                toplam += satir;
                toplamKdv += satir * (kdvOran / 100);
            }
            const f = await client.query(
                `INSERT INTO invoices (
                    invoice_no, partner_id, invoice_type, total_amount,
                    net_amount, tax_amount, payable_amount,
                    goods_receipt_id, source_document_type, source_document_id,
                    status, payment_term_code, currency_code, exchange_rate, company_id,
                    description
                 ) VALUES ($1,$2,'Alis',$3,$3,$4,$5,$6,'MAL_KABUL',$6,'Taslak',$7,'TRY',1,$8,$9)
                 RETURNING id`,
                [
                    no, k.rows[0].partner_id, toplam, toplamKdv, toplam + toplamKdv,
                    kabulId, req.body.payment_term_code || null,
                    k.rows[0].company_id || null,
                    req.body.description || `Mal kabul ${k.rows[0].receipt_no || kabulId}`,
                ]
            );
            const id = f.rows[0].id;
            for (const s of satirlar.rows) {
                const satir = Number(s.quantity) * Number(s.unit_price || 0);
                await client.query(
                    `INSERT INTO invoice_lines
                      (invoice_id, item_id, quantity, unit_price, total_amount, uom_code, vat_rate, vat_amount, goods_service_amount)
                     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
                    [
                        id, s.item_id, s.quantity, s.unit_price || 0, satir,
                        s.uom_code || null, kdvOran, satir * (kdvOran / 100), satir,
                    ]
                );
            }
            return id;
        });
        const fatura = await pool.query(
            `SELECT f.*, c.partner_code, c.partner_name FROM invoices f
             JOIN partners c ON c.id = f.partner_id WHERE f.id = $1`,
            [faturaId]
        );
        const kalemler = await pool.query(
            `SELECT fd.*, s.item_code, s.item_name FROM invoice_lines fd
             JOIN items s ON s.id = fd.item_id WHERE fd.invoice_id = $1 ORDER BY fd.id`,
            [faturaId]
        );
        res.status(201).json({ ...fatura.rows[0], kalemler: kalemler.rows, satirlar: kalemler.rows });
    } catch (err) {
        next(err);
    }
});

/**
 * POST /mal-kabuller/:id/iade — alış iade (stok çıkışı)
 */
router.post('/:id/iade', async (req, res, next) => {
    try {
        const { createStockMovement } = require('../src/services/stokHareketService');
        const kabulId = Number(req.params.id);
        const result = await withTransaction(pool, async (client) => {
            const k = await client.query(`SELECT * FROM goods_receipts WHERE id=$1`, [kabulId]);
            if (!k.rows[0]) throw Object.assign(new Error('Mal kabul bulunamadı.'), { status: 404 });
            const satirlar = await client.query(
                `SELECT * FROM goods_receipt_lines WHERE receipt_id=$1`,
                [kabulId]
            );
            if (!satirlar.rows.length) throw Object.assign(new Error('Satır yok.'), { status: 400 });
            const { allocateConsumptionLots } = require('../src/services/partiService');
            const kabul = k.rows[0];
            let depoId = req.body.warehouse_id ? Number(req.body.warehouse_id) : null;
            if (!depoId) {
                const qc = await client.query(
                    `SELECT status, warehouse_id, target_warehouse_id
                     FROM qc_orders
                     WHERE source_id = $1 AND (source_type ILIKE '%MAL%' OR source_type ILIKE '%KABUL%' OR source_type = 'MAL_KABUL' OR source_type = 'GKK')
                     ORDER BY id DESC LIMIT 1`,
                    [kabulId],
                );
                const kalite = qc.rows[0];
                const insp = await client.query(
                    `SELECT status, target_warehouse_id FROM incoming_inspections
                     WHERE goods_receipt_id = $1 ORDER BY id DESC LIMIT 1`,
                    [kabulId],
                );
                const kontrol = insp.rows[0];
                const tamamDurum = ['Tamamlandi', 'Onayli', 'Kapali', 'Tamam', 'Kabul', 'Onaylandi'];
                const tamam = (kalite && tamamDurum.includes(String(kalite.status)))
                    || (kontrol && tamamDurum.includes(String(kontrol.status)));
                const devam = kabul.incoming_qc_required === true && !tamam;
                if (kabul.incoming_qc_required === true && tamam) {
                    const hmd = await client.query(
                        `SELECT id FROM warehouses WHERE warehouse_code = 'MARVEL-HMD' LIMIT 1`,
                    );
                    depoId = kalite?.target_warehouse_id || kontrol?.target_warehouse_id || hmd.rows[0]?.id || null;
                } else if (tamam) {
                    const hmd = await client.query(
                        `SELECT id FROM warehouses WHERE warehouse_code = 'MARVEL-HMD' LIMIT 1`,
                    );
                    depoId = kalite.target_warehouse_id || hmd.rows[0]?.id || null;
                } else if (devam) {
                    const gkk = await client.query(
                        `SELECT id FROM warehouses WHERE warehouse_code = 'MARVEL-GKK' LIMIT 1`,
                    );
                    depoId = kalite.warehouse_id || gkk.rows[0]?.id || null;
                }
                if (!depoId) {
                    const bakiye = await client.query(
                        `SELECT warehouse_id
                         FROM stock_balances
                         WHERE item_id = $1 AND quantity > 0
                         ORDER BY quantity DESC, warehouse_id
                         LIMIT 1`,
                        [satirlar.rows[0].item_id],
                    );
                    depoId = bakiye.rows[0]?.warehouse_id || kabul.warehouse_id;
                }
            }
            const hareketSatirlari = [];
            const ayrilan = new Map();
            if (!req.body.warehouse_id && satirlar.rows[0]) {
                const guncelDepo = await client.query(
                    `SELECT h.warehouse_id, SUM(l.quantity * l.direction) AS bakiye
                     FROM stock_movement_lines l
                     JOIN stock_movements h ON h.id = l.movement_id
                     WHERE l.item_id = $1
                     GROUP BY h.warehouse_id
                     HAVING SUM(l.quantity * l.direction) > 0
                     ORDER BY SUM(l.quantity * l.direction) DESC, h.warehouse_id
                     LIMIT 1`,
                    [satirlar.rows[0].item_id],
                );
                if (guncelDepo.rows[0]?.warehouse_id) depoId = guncelDepo.rows[0].warehouse_id;
            }
            for (const s of satirlar.rows) {
                const quantity = req.body.miktarlar?.[s.id] != null
                    ? Number(req.body.miktarlar[s.id])
                    : Number(s.quantity);
                if (!(quantity > 0)) continue;
                const mevcut = await client.query(
                    `SELECT h.warehouse_id, l.lot_id, SUM(l.quantity * l.direction) AS bakiye
                     FROM stock_movement_lines l
                     JOIN stock_movements h ON h.id = l.movement_id
                     WHERE l.item_id = $1
                     GROUP BY h.warehouse_id, l.lot_id
                     HAVING SUM(l.quantity * l.direction) > 0
                     ORDER BY h.warehouse_id, l.lot_id`,
                    [s.item_id],
                );
                const toplam = mevcut.rows.reduce((n, r) => n + Number(r.bakiye || 0), 0);
                if (toplam + 1e-9 < quantity) {
                    const detay = mevcut.rows.map((r) => `depo ${r.warehouse_id} parti ${r.lot_id || '-'} bakiye ${Number(r.bakiye)}`).join('; ') || 'kullanılabilir bakiye yok';
                    const err = new Error(`İade için stok yetersiz. İstenen ${quantity}, kullanılabilir ${toplam}. ${detay}`);
                    err.status = 409;
                    err.code = 'YETERSIZ_STOK';
                    throw err;
                }
                const depoBakiye = mevcut.rows.filter((r) => Number(r.warehouse_id) === Number(depoId)).reduce((n, r) => n + Number(r.bakiye || 0), 0);
                if (depoBakiye + 1e-9 < quantity && mevcut.rows[0]) {
                    const uygun = mevcut.rows.find((r) => Number(r.bakiye) + 1e-9 >= quantity) || mevcut.rows[0];
                    depoId = uygun.warehouse_id;
                }
                const dagitim = await allocateConsumptionLots(client, {
                    depoId,
                    itemId: s.item_id,
                    quantity,
                    lotId: req.body.lot_id || null,
                    lotNo: req.body.lot_no || null,
                    reserved: ayrilan,
                });
                for (const p of dagitim.lines) {
                    hareketSatirlari.push({
                        item_id: s.item_id,
                        quantity: p.quantity,
                        direction: -1,
                        lot_id: p.lot_id || null,
                        lot_no: p.lot_no || null,
                        serial_no: s.serial_no || null,
                        uom_code: s.uom_code || null,
                    });
                }
                if (s.order_line_id) {
                    await client.query(
                        `UPDATE purchase_order_lines
                         SET received_quantity = GREATEST(0, COALESCE(received_quantity, 0) - $2)
                         WHERE id = $1`,
                        [s.order_line_id, quantity],
                    );
                }
            }
            const hareket = await createStockMovement(client, {
                hareketTipi: 'IADE_CIKIS',
                depoId,
                belgeTipi: 'ALIS_IADE',
                belgeId: kabulId,
                description: `Alış iade ← MK ${kabul.receipt_no}`,
                depoZorunluAtla: true,
                satirlar: hareketSatirlari,
            });
            if (kabul.purchase_order_id) {
                const guncel = await client.query(
                    `SELECT quantity, received_quantity FROM purchase_order_lines WHERE purchase_order_id = $1`,
                    [kabul.purchase_order_id],
                );
                const hic = guncel.rows.every((r) => Number(r.received_quantity) <= 0);
                const hepsi = guncel.rows.every((r) => Number(r.received_quantity) + 1e-9 >= Number(r.quantity));
                const durum = hepsi ? 'Kapali' : (hic ? 'Onayli' : 'KismiTeslim');
                await client.query(
                    `UPDATE purchase_orders SET status = $2 WHERE id = $1 AND status IN ('Kapali', 'KismiTeslim', 'Onayli')`,
                    [kabul.purchase_order_id, durum],
                );
            }
            const iadeKayit = await client.query(
                `INSERT INTO goods_receipt_returns (goods_receipt_id, stock_movement_id, company_id)
                 VALUES ($1,$2,$3) RETURNING id`,
                [kabulId, hareket.hareket.id, kabul.company_id || null],
            );
            await client.query(
                `UPDATE invoices
                 SET goods_receipt_return_id = $1,
                     source_document_id = COALESCE(source_document_id, $2),
                     source_document_type = COALESCE(source_document_type, 'MAL_KABUL_IADE')
                 WHERE goods_receipt_id = $2 AND invoice_type = 'AlisIade'`,
                [iadeKayit.rows[0].id, kabulId],
            );
            return {
                goods_receipt_id: kabulId,
                goods_receipt_return_id: iadeKayit.rows[0].id,
                warehouse_id: depoId,
                stock_movement_id: hareket.hareket.id,
                movement_no: hareket.hareket.movement_no,
            };
        });
        res.status(201).json(result);
    } catch (err) {
        if (err.status) return res.status(err.status).json({ hata: err.message, kod: err.code || null });
        next(err);
    }
});

module.exports = router;
module.exports.createGoodsReceipt = createGoodsReceipt;
