const express = require('express');
const router = express.Router();
const pool = require('../db');
const { companyIdFromReq } = require('../src/utils/firmaScope');
const { withTransaction } = require('../src/utils/withTransaction');
const { createStockMovement } = require('../src/services/stokHareketService');
const { findMovementCode, BELGE_TIPI } = require('../src/utils/belgeOmurga');
const { createQcOrdersFromMovementCode } = require('../src/services/kaliteService');
const { belgeGuncellemeKontrol, belgeSil, belgeIptal, kilitHatasiYanit } = require('../src/services/belgeKilitService');
const { sendRouteError } = require('../src/middleware/errorHandler');

function movementHazirla(h, satirRows) {
    const lines = satirRows.map((s) => {
        const qty = Number(s.quantity) || 0;
        const yon = Number(s.direction) || 1;
        const unit = Number(s.unit_price != null ? s.unit_price : s.uom_cost) || 0;
        const mal = Number(s.amount_cost) || Number((qty * unit).toFixed(2));
        const kdv = Number((mal * ((Number(s.vat_rate) || 0) / 100)).toFixed(2));
        return {
            ...s,
            quantity_in: yon > 0 ? qty : 0,
            quantity_out: yon < 0 ? qty : 0,
            line_goods_amount: mal,
            line_tax_amount: kdv,
            warehouse_code: h.warehouse_code,
            warehouse_name: h.warehouse_name,
            hedef_depo_kodu: h.hedef_depo_kodu,
            hedef_depo_adi: h.hedef_depo_adi,
        };
    });
    const qtyNet = lines.reduce((a, s) => a + (Number(s.quantity) || 0) * (Number(s.direction) || 1), 0);
    const qtyIn = lines.reduce((a, s) => a + (Number(s.quantity_in) || 0), 0);
    const qtyOut = lines.reduce((a, s) => a + (Number(s.quantity_out) || 0), 0);
    const goods = Number(h.goods_amount) || lines.reduce((a, s) => a + (Number(s.line_goods_amount) || 0), 0);
    const tax = Number(h.tax_amount) || lines.reduce((a, s) => a + (Number(s.line_tax_amount) || 0), 0);
    const cost = Number(h.cost_total) || goods;
    const grand = Number(h.grand_total) || (goods + tax);
    const signedLabel = qtyNet > 0 ? `+${qtyNet}` : String(qtyNet);
    return {
        ...h,
        satirlar: lines,
        kalemler: lines,
        quantity_net: qtyNet,
        quantity_signed: signedLabel,
        quantity_in: qtyIn,
        quantity_out: qtyOut,
        goods_amount: Number(goods.toFixed?.(2) ?? goods),
        tax_amount: Number(tax.toFixed?.(2) ?? tax),
        cost_total: Number(cost.toFixed?.(2) ?? cost),
        grand_total: Number(grand.toFixed?.(2) ?? grand),
    };
}

/** Birden çok hareketi iki sorguyla (başlık + satır) getirir; sıra verilen kimlik sırasıdır. */
async function getStockMovements(ids) {
    if (!ids.length) return [];
    const h = await pool.query(
        `
        SELECT h.*, d.warehouse_code, d.warehouse_name,
               hd.warehouse_code AS hedef_depo_kodu, hd.warehouse_name AS hedef_depo_adi,
               hk.movement_code, hk.movement_name, hk.direction AS hareket_yon
        FROM stock_movements h
        LEFT JOIN warehouses d ON h.warehouse_id = d.id
        LEFT JOIN warehouses hd ON h.target_warehouse_id = hd.id
        LEFT JOIN movement_codes hk ON hk.id = h.movement_code_id
        WHERE h.id = ANY($1::int[])
        `,
        [ids]
    );
    const satirlar = await pool.query(
        `
        SELECT s.*, st.item_code, st.item_name, st.uom_code AS stok_birim,
               COALESCE(s.lot_no, p.lot_no) AS lot_no,
               vk.tax_code, vk.tax_name
        FROM stock_movement_lines s
        JOIN items st ON s.item_id = st.id
        LEFT JOIN item_lots p ON p.id = s.lot_id
        LEFT JOIN fin_tax_codes vk ON vk.id = s.tax_code_id
        WHERE s.movement_id = ANY($1::int[])
        ORDER BY s.movement_id, s.id
        `,
        [ids]
    );
    const satirMap = new Map();
    for (const s of satirlar.rows) {
        if (!satirMap.has(s.movement_id)) satirMap.set(s.movement_id, []);
        satirMap.get(s.movement_id).push(s);
    }
    const basMap = new Map(h.rows.map((r) => [r.id, r]));
    return ids.filter((id) => basMap.has(id)).map((id) => movementHazirla(basMap.get(id), satirMap.get(id) || []));
}

async function getStockMovement(id) {
    const sonuc = await getStockMovements([Number(id)]);
    return sonuc[0] || null;
}

function mapMovementType(hareketKodu) {
    const belge = hareketKodu?.document_type || '';
    const direction = hareketKodu?.direction || '';
    if (belge === 'Transfer' || direction === 'Transfer') return 'TRANSFER';
    if (belge === 'Sayim') return 'SAYIM';
    if (belge === 'StokGiris' || (direction === 'Giris' && belge === 'Duzeltme')) return 'STOK_GIRIS';
    if (belge === 'StokCikis' || belge === 'Fire') return 'STOK_CIKIS';
    if (direction === 'Giris') return 'STOK_GIRIS';
    if (direction === 'Cikis') return 'STOK_CIKIS';
    return 'DUZELTME';
}

function lineDirection(hareketTipi, hareketKodu) {
    if (hareketTipi === 'TRANSFER' || hareketTipi === 'STOK_CIKIS' || hareketTipi === 'SATIS_CIKIS') return -1;
    if (hareketKodu?.direction === 'Cikis') return -1;
    return 1;
}

async function withSavepoint(client, name, fn) {
    const sp = String(name || 'sp').replace(/[^a-zA-Z0-9_]/g, '_');
    await client.query(`SAVEPOINT ${sp}`);
    try {
        const out = await fn();
        await client.query(`RELEASE SAVEPOINT ${sp}`);
        return out;
    } catch (_) {
        await client.query(`ROLLBACK TO SAVEPOINT ${sp}`);
        await client.query(`RELEASE SAVEPOINT ${sp}`).catch(() => {});
        return null;
    }
}

/**
 * Barkod okutma izi + parti/seri arka plan kayıtları (ekranda görünmez; rapor için).
 */
async function saveBarcodeScans(client, {
    hareket,
    satirlar,
    kaynakSatirlar,
    depoId,
    movementType,
    kullanici,
    firmaId,
}) {
    if (!hareket?.id || !Array.isArray(satirlar) || !Array.isArray(kaynakSatirlar)) return;
    for (let i = 0; i < kaynakSatirlar.length; i += 1) {
        const src = kaynakSatirlar[i];
        const line = satirlar[i];
        if (!src || !line) continue;
        const okumalar = Array.isArray(src.barkod_okumalar) && src.barkod_okumalar.length
            ? src.barkod_okumalar
            : (src.barcode ? [{ barcode: src.barcode, quantity: 1 }] : []);
        for (const o of okumalar) {
            const barkod = String(o?.barcode || '').trim();
            if (!barkod) continue;
            const qty = Number(o.quantity);
            await withSavepoint(client, 'barkod_scan', async () => {
                await client.query(
                    `
                    INSERT INTO item_barcode_scans (
                        company_id, movement_id, movement_line_id, barcode, item_id,
                        warehouse_id, quantity, movement_type, result, message, scanned_by
                    ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'Ok',NULL,$9)
                    `,
                    [
                        firmaId || hareket.company_id || null,
                        hareket.id,
                        line.id,
                        barkod,
                        line.item_id,
                        depoId || hareket.warehouse_id || null,
                        Number.isFinite(qty) && qty > 0 ? qty : 1,
                        movementType || hareket.movement_type || null,
                        kullanici || null,
                    ]
                );
            });

            await withSavepoint(client, 'barkod_seri_parti', async () => {
                const st = await client.query(
                    `SELECT serial_policy, lot_policy FROM items WHERE id=$1`,
                    [line.item_id]
                );
                const pol = st.rows[0] || {};
                if (/zorunlu|istege/i.test(String(pol.serial_policy || ''))) {
                    const mevcut = await client.query(
                        `SELECT id FROM item_serials WHERE item_id=$1 AND serial_no=$2`,
                        [line.item_id, barkod]
                    );
                    let sid = mevcut.rows[0]?.id || null;
                    if (!sid) {
                        const ins = await client.query(
                            `
                            INSERT INTO item_serials (serial_no, item_id, lot_id, warehouse_id, status, last_movement_id)
                            VALUES ($1,$2,$3,$4,'Depoda',$5) RETURNING id
                            `,
                            [barkod, line.item_id, line.lot_id || null, depoId || null, hareket.id]
                        );
                        sid = ins.rows[0]?.id || null;
                    } else {
                        await client.query(
                            `UPDATE item_serials SET warehouse_id=COALESCE($2, warehouse_id),
                                lot_id=COALESCE($3, lot_id), last_movement_id=$4, status='Depoda'
                             WHERE id=$1`,
                            [sid, depoId || null, line.lot_id || null, hareket.id]
                        );
                    }
                    if (sid && !line.series_id) {
                        await client.query(
                            `UPDATE stock_movement_lines SET series_id=$2, serial_no=COALESCE(serial_no,$3) WHERE id=$1`,
                            [line.id, sid, barkod]
                        );
                    }
                }
                if (/zorunlu|istege/i.test(String(pol.lot_policy || '')) && !line.lot_id) {
                    const lot = await client.query(
                        `SELECT id FROM item_lots WHERE item_id=$1 AND lot_no=$2`,
                        [line.item_id, barkod]
                    );
                    let lid = lot.rows[0]?.id || null;
                    if (!lid) {
                        const ins = await client.query(
                            `
                            INSERT INTO item_lots (item_id, lot_no, source_type, source_id)
                            VALUES ($1,$2,'STOK_HAREKET',$3) RETURNING id
                            `,
                            [line.item_id, barkod, hareket.id]
                        );
                        lid = ins.rows[0]?.id || null;
                    }
                    if (lid) {
                        await client.query(
                            `UPDATE stock_movement_lines SET lot_id=$2 WHERE id=$1`,
                            [line.id, lid]
                        );
                    }
                }
            });
        }
    }
}

router.get('/', async (req, res) => {
    try {
        const { type, warehouse_id } = req.query;
        const { suzgecAktif } = require('../src/utils/listeSiniri');
        const filtreli = suzgecAktif(req);
        const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 500, 1), 2000);
        const offset = Math.max(parseInt(req.query.offset, 10) || 0, 0);
        const sayfaSql = filtreli ? '' : `LIMIT ${limit} OFFSET ${offset}`;
        const where = [];
        const params = [];
        if (type) {
            params.push(type);
            where.push(`h.movement_type = $${params.length}`);
        }
        if (warehouse_id) {
            params.push(Number(warehouse_id));
            where.push(`h.warehouse_id = $${params.length}`);
        }
        const firmaId = companyIdFromReq(req);
        if (firmaId) {
            params.push(firmaId);
            where.push(`h.company_id = $${params.length}`);
        }
        const sql = `
            SELECT h.id
            FROM stock_movements h
            ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
            ORDER BY h.id DESC
            ${sayfaSql}
        `;
        const liste = await pool.query(sql, params);
        res.json(await getStockMovements(liste.rows.map((r) => r.id)));
    } catch (err) {
        console.error('Stok hareket listeleme hatası:', err);
        res.status(500).json({
            hata: 'Stok hareketleri çekilirken bir pürüz çıktı.',
            detay: err.message,
        });
    }
});

router.get('/:id', async (req, res) => {
    try {
        const hareket = await getStockMovement(req.params.id);
        if (!hareket) return res.status(404).json({ hata: 'Stok hareketi bulunamadı.' });
        res.json(hareket);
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

function prepareLines(body, satirlar) {
    const satirHazir = [];
    for (let i = 0; i < satirlar.length; i += 1) {
        const s = satirlar[i] || {};
        const itemId = Number(s.item_id);
        const qty = Number(s.quantity);
        const empty = (!Number.isFinite(itemId) || !itemId)
            && (s.quantity == null || s.quantity === '' || !Number.isFinite(qty) || qty === 0)
            && !String(s.barcode || '').trim()
            && !String(s.bin_code || '').trim()
            && !String(s.location_code || '').trim();
        if (empty) continue;
        if (!Number.isFinite(itemId) || !itemId) {
            throw new Error(`Satır ${i + 1}: stok seçimi zorunlu.`);
        }
        if (!Number.isFinite(qty) || qty <= 0) {
            throw new Error(`Satır ${i + 1}: miktar 0'dan büyük olmalı.`);
        }
        const unitPrice = s.unit_price != null && s.unit_price !== '' ? Number(s.unit_price) : 0;
        const taxCodeId = s.tax_code_id != null && s.tax_code_id !== '' ? Number(s.tax_code_id) : null;
        satirHazir.push({
            item_id: itemId,
            quantity: qty,
            uom_code: s.uom_code || null,
            bin_code: s.bin_code || body.bin_code || null,
            location_code: s.location_code || body.location_code || null,
            lot_id: s.lot_id || null,
            lot_no: s.lot_no || null,
            serial_no: s.serial_no || null,
            serial_numbers: Array.isArray(s.serial_numbers)
                ? s.serial_numbers
                : (typeof s.serial_numbers === 'string' && s.serial_numbers.trim()
                    ? s.serial_numbers.split(/[,;\n]+/).map((x) => x.trim()).filter(Boolean)
                    : null),
            series_ids: Array.isArray(s.series_ids) ? s.series_ids : null,
            stock_status: s.stock_status || null,
            bin_id: s.bin_id || null,
            direction: s.direction != null ? Number(s.direction) : null,
            barkod_okumalar: Array.isArray(s.barkod_okumalar) ? s.barkod_okumalar : null,
            barcode: s.barcode || null,
            unit_price: Number.isFinite(unitPrice) ? unitPrice : 0,
            uom_cost: Number.isFinite(unitPrice) ? unitPrice : 0,
            currency_code: s.currency_code || body.currency_code || 'TRY',
            rate_type: s.rate_type || body.rate_type || 'TCMB-ALIS',
            exchange_rate: s.exchange_rate != null && s.exchange_rate !== '' ? Number(s.exchange_rate) : 1,
            vat_rate: s.vat_rate != null && s.vat_rate !== '' ? Number(s.vat_rate) : 0,
            tax_code_id: Number.isFinite(taxCodeId) && taxCodeId ? taxCodeId : null,
        });
    }
    if (!satirHazir.length) {
        throw new Error('En az bir satırda stok ve miktar girin.');
    }
    return satirHazir;
}

async function resolveMovementCode(client, body) {
    const hk = await findMovementCode(
        client,
        body.belge_tipi_kod || BELGE_TIPI.STOK_HAREKET,
        body.movement_code_id || null
    );
    let hareketKodu = hk;
    if (!hareketKodu && body.movement_code_id) {
        const r = await client.query(`SELECT * FROM movement_codes WHERE id=$1`, [body.movement_code_id]);
        hareketKodu = r.rows[0] || null;
    }
    if (!hareketKodu && body.movement_code_id) {
        throw new Error('Hareket kodu bulunamadı.');
    }
    if (!hareketKodu) {
        const d = await client.query(
            `SELECT * FROM movement_codes WHERE document_type='StokGiris' AND is_active ORDER BY id LIMIT 1`
        );
        hareketKodu = d.rows[0];
    }
    if (!hareketKodu) throw new Error('Hareket kodu seçin (STG/STC/TRF/SAY…).');
    return hareketKodu;
}

/**
 * Manuel stok hareketi oluştur (POST / PUT ortak).
 * @param {object} opts.hareketNoOpt — düzeltmede mevcut hareket no korunur
 */
async function createManualMovement(client, body, req, { hareketNoOpt = null } = {}) {
    const satirlar = body.satirlar || body.kalemler;
    if (!body.warehouse_id) throw Object.assign(new Error('warehouse_id zorunlu.'), { status: 400 });
    if (!Array.isArray(satirlar) || !satirlar.length) {
        throw Object.assign(new Error('satirlar zorunlu.'), { status: 400 });
    }

    const hareketKodu = await resolveMovementCode(client, body);
    const type = mapMovementType(hareketKodu);
    if (type === 'TRANSFER' && !body.target_warehouse_id) {
        throw new Error('Transfer için hedef depo zorunlu.');
    }
    if (type === 'TRANSFER' && Number(body.target_warehouse_id) === Number(body.warehouse_id)) {
        throw new Error('Kaynak ve hedef depo aynı olamaz.');
    }

    const yonCikis = -1;
    const yonGiris = 1;
    const satirHazir = prepareLines(body, satirlar);
    const kullanici = body.user_code || req.user?.username || req.user?.user_code || null;

    if (type === 'TRANSFER') {
        const cikis = await createStockMovement(client, {
            hareketTipi: 'TRANSFER',
            depoId: body.warehouse_id,
            belgeTipi: 'TRANSFER',
            description: body.description || `Transfer → depo ${body.target_warehouse_id}`,
            hareketKoduId: hareketKodu.id,
            hareketNo: hareketNoOpt,
            satirlar: satirHazir.map((s) => ({ ...s, direction: yonCikis })),
        });
        await client.query(
            `UPDATE stock_movements SET target_warehouse_id=$2 WHERE id=$1`,
            [cikis.hareket.id, body.target_warehouse_id]
        );
        const giris = await createStockMovement(client, {
            hareketTipi: 'TRANSFER',
            depoId: body.target_warehouse_id,
            belgeTipi: 'TRANSFER',
            belgeId: cikis.hareket.id,
            description: body.description || `Transfer ← depo ${body.warehouse_id}`,
            hareketKoduId: hareketKodu.id,
            satirlar: satirHazir.map((s) => ({ ...s, direction: yonGiris })),
        });
        await client.query(
            `UPDATE stock_movements SET linked_movement_id=$2, target_warehouse_id=$3 WHERE id=$1`,
            [cikis.hareket.id, giris.hareket.id, body.target_warehouse_id]
        );
        await client.query(
            `UPDATE stock_movements SET linked_movement_id=$2 WHERE id=$1`,
            [giris.hareket.id, cikis.hareket.id]
        );
        await saveBarcodeScans(client, {
            hareket: cikis.hareket,
            satirlar: cikis.satirlar || [],
            kaynakSatirlar: satirHazir,
            depoId: body.warehouse_id,
            movementType: type,
            kullanici,
            firmaId: cikis.hareket.company_id || null,
        });
        return cikis.hareket.id;
    }

    const direction = lineDirection(type, hareketKodu);
    const hareket = await createStockMovement(client, {
        hareketTipi: type,
        depoId: body.warehouse_id,
        belgeTipi: type,
        description: body.description || `${hareketKodu.movement_name}`,
        hareketKoduId: hareketKodu.id,
        hareketNo: hareketNoOpt,
        satirlar: satirHazir.map((s) => ({
            ...s,
            direction: hareketKodu.direction === 'CiftYonlu' && (s.direction === 1 || s.direction === -1)
                ? s.direction
                : direction,
        })),
    });
    await saveBarcodeScans(client, {
        hareket: hareket.hareket,
        satirlar: hareket.satirlar || [],
        kaynakSatirlar: satirHazir,
        depoId: body.warehouse_id,
        movementType: type,
        kullanici,
        firmaId: hareket.hareket.company_id || null,
    });
    if (hareketKodu.create_incoming_qc_order || hareketKodu.create_outgoing_qc_order) {
        await createQcOrdersFromMovementCode(client, {
            hareketKodu,
            hareket: hareket.hareket,
            satirlar: hareket.satirlar || [],
            plantId: hareket.hareket.plant_id || body.plant_id || null,
        });
    }
    return hareket.hareket.id;
}

/**
 * Manuel stok hareketi oluştur.
 * Body: movement_code_id, warehouse_id, target_warehouse_id? (transfer), description?, satirlar[...]
 */
router.post('/', async (req, res) => {
    try {
        const body = req.body || {};
        const id = await withTransaction(pool, async (client) => createManualMovement(client, body, req, {
            // Yeni kayıtta no sunucuda üretilir
            hareketNoOpt: null,
        }));
        res.status(201).json(await getStockMovement(id));
    } catch (err) {
        const status = err.status || 400;
        res.status(status).json({
            hata: err.message,
            kod: err.code || undefined,
            detay: err.detay || undefined,
        });
    }
});

/**
 * Stok hareketi bakiyeye işlenmiştir; satır/miktar/depo değişikliği yapılmaz.
 * Yalnız açıklama / referans alanları güncellenir; düzeltme için ters hareket (iptal).
 */
router.put('/:id', async (req, res) => {
    try {
        const sonuc = await withTransaction(pool, (client) => belgeGuncellemeKontrol(
            client, 'stock_movements', Number(req.params.id), req.body || {}, { req }
        ));
        if (!sonuc.row) return res.status(404).json({ hata: 'Stok hareketi bulunamadı.' });
        res.json(await getStockMovement(req.params.id));
    } catch (err) {
        if (kilitHatasiYanit(res, err, req)) return;
        res.status(err.status || 400).json({ hata: err.message, kod: err.code || undefined });
    }
});

/**
 * POST /stok-hareketleri/:id/iptal — manuel hareketin ters hareketini üretir (transfer çifti dahil).
 */
router.post('/:id/iptal', async (req, res) => {
    try {
        const r = await withTransaction(pool, (client) => belgeIptal(client, 'stock_movements', Number(req.params.id), {
            req, aciklama: req.body?.aciklama || req.body?.description || null,
        }));
        if (!r) return res.status(404).json({ hata: 'Stok hareketi bulunamadı.' });
        const tersIdler = r.sonuc?.ters_hareket_idleri || [];
        const tersler = [];
        for (const tid of tersIdler) tersler.push(await getStockMovement(tid));
        res.status(201).json({ orijinal: await getStockMovement(req.params.id), ters_hareketler: tersler });
    } catch (err) {
        if (kilitHatasiYanit(res, err, req)) return;
        res.status(err.status || 400).json({ hata: err.message, kod: err.code || undefined, detay: err.detay || undefined });
    }
});

router.delete('/:id', async (req, res) => {
    try {
        const r = await withTransaction(pool, (client) => belgeSil(client, 'stock_movements', Number(req.params.id), { req }));
        if (!r) return res.status(404).json({ hata: 'Stok hareketi bulunamadı.' });
        res.json({ is_deleted: true, id: Number(req.params.id) });
    } catch (err) {
        if (kilitHatasiYanit(res, err, req)) return;
        sendRouteError(res, err);
    }
});

module.exports = router;
