const { nextDocumentNo, nextStockMovementNo } = require('../utils/belgeNo');
const { isNegativeStockAllowed, onerilenDepolar } = require('../utils/belgeOmurga');
const { resolveLot } = require('./partiService');

const STATULER = ['Kullanilabilir', 'Kalitede', 'Bloke'];

/**
 * Merkezi stok hareket oluşturucu.
 * quantity pozitif; direction +1 giriş / -1 çıkış.
 * stock_status: Kullanilabilir | Kalitede | Bloke (çıkışta yalnızca Kullanilabilir)
 * lot_id / lot_no / otomatikParti desteklenir.
 */
async function createStockMovement(client, {
    hareketTipi,
    isYeriId = null,
    depoId,
    hedefDepoId = null,
    belgeTipi = null,
    belgeId = null,
    description = null,
    hareketKoduId = null,
    hareketNo: hareketNoOpt = null,
    satirlar,
    bagliHareketId = null,
    depoZorunluAtla = false,
    firmaId = null,
    cariId = null,
    kullaniciKodu = null,
    referansNo = null,
    projectCode = null,
}) {
    if (!depoId) throw new Error('Stok hareketi için warehouse_id zorunludur.');
    if (!Array.isArray(satirlar) || satirlar.length === 0) {
        throw new Error('Stok hareketi için en az bir satır gerekli.');
    }

    let hareketKodu = null;
    if (hareketKoduId) {
        const hk = await client.query(`SELECT * FROM movement_codes WHERE id=$1`, [hareketKoduId]);
        hareketKodu = hk.rows[0] || null;
        if (!hareketKodu) throw new Error(`Hareket kodu bulunamadı: id=${hareketKoduId}`);
    }

    const paramNegatif = await isNegativeStockAllowed(client);
    const eksiIzin = Boolean(hareketKodu?.allow_negative_balance) || paramNegatif;
    // Kural: stok o depoya tanımlı değilse işlem yapılamaz.
    // depoZorunluAtla artık atlamaz (geriye dönük imza korunur).
    void depoZorunluAtla;
    const depoZorunlu = true;

    let hareketNo = String(hareketNoOpt || '').trim() || null;
    if (hareketNo) {
        const clash = await client.query(
            `SELECT id FROM stock_movements WHERE movement_no = $1 LIMIT 1`,
            [hareketNo]
        );
        if (clash.rows[0]) hareketNo = null;
    }
    if (!hareketNo && hareketKodu?.movement_code) {
        hareketNo = await nextStockMovementNo(client, hareketKodu.movement_code);
    }
    if (!hareketNo) {
        hareketNo = await nextDocumentNo(client, 'STOK_HAREKET');
    }

    const cols = ['movement_no', 'movement_type', 'plant_id', 'warehouse_id', 'document_type', 'document_id', 'description', 'movement_code_id'];
    const vals = [hareketNo, hareketTipi, isYeriId, depoId, belgeTipi, belgeId, description, hareketKoduId || null];
    // target_warehouse_id / linked_movement_id 015'te
    // company_id: açık parametre veya stok satırından türet
    let resolvedFirmaId = firmaId || null;
    if (!resolvedFirmaId && satirlar[0]?.item_id) {
        const fr = await client.query(`SELECT company_id FROM items WHERE id=$1`, [satirlar[0].item_id]);
        resolvedFirmaId = fr.rows[0]?.company_id || null;
    }

    const hareketRes = await client.query(
        `
        INSERT INTO stock_movements
            (movement_no, movement_type, plant_id, warehouse_id, document_type, document_id, description, movement_code_id,
             target_warehouse_id, linked_movement_id, company_id, partner_id, user_code, ref_no, project_code)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)
        RETURNING *;
        `,
        [
            ...vals, hedefDepoId || null, bagliHareketId || null,
            resolvedFirmaId, cariId || null, kullaniciKodu || null, referansNo || null,
            projectCode || null,
        ]
    );
    const hareket = hareketRes.rows[0];

    const eklenen = [];
    for (const s of satirlar) {
        if (!s.item_id || !s.quantity || !s.direction) {
            throw new Error('Hareket satırında item_id, quantity ve direction zorunludur.');
        }
        if (Number(s.quantity) <= 0) throw new Error('Hareket miktarı 0 dan büyük olmalı.');
        if (![1, -1].includes(Number(s.direction))) throw new Error('direction sadece 1 veya -1 olabilir.');

        const statu = s.stock_status || (Number(s.direction) === 1 ? 'Kullanilabilir' : 'Kullanilabilir');
        if (!STATULER.includes(statu)) {
            throw new Error(`Geçersiz stock_status: ${statu}`);
        }

        if (depoZorunlu) {
            await assertItemWarehouseAllowed(client, s.item_id, depoId);
            if (hedefDepoId) await assertItemWarehouseAllowed(client, s.item_id, hedefDepoId);
        }

        let partiId = s.lot_id || null;
        const { itemLotPolicy } = require('./partiService');
        const stokPolitika = await itemLotPolicy(client, s.item_id);
        const lotPolitika = stokPolitika.lot_policy || 'Takipsiz';

        if (Number(s.direction) === 1) {
            const coz = await resolveLot(client, {
                stokId: s.item_id,
                partiId: s.lot_id,
                partiNo: s.lot_no,
                otomatik: s.otomatik_parti !== false,
                kaynakTipi: belgeTipi,
                kaynakId: belgeId,
            });
            partiId = coz.partiId;
        } else if (partiId) {
            const p = await client.query(
                `SELECT id FROM item_lots WHERE id=$1 AND item_id=$2`,
                [partiId, s.item_id]
            );
            if (!p.rows[0]) throw new Error(`Çıkış partisi stok ile uyuşmuyor: ${partiId}`);
        } else if (lotPolitika === 'Zorunlu') {
            // BUG-008: parti zorunlu stokta lotsuz çıkış engeli
            const err = new Error(
                `Parti zorunlu stokta çıkış için lot_id gerekli. item_id=${s.item_id} (${stokPolitika.item_code})`
            );
            err.code = 'PARTI_ZORUNLU';
            err.status = 400;
            throw err;
        } else if (lotPolitika !== 'Takipsiz') {
            // Lot'lu bakiye varken lotsuz çıkış → negatif null-lot kovası (BUG-008)
            const lotlu = await client.query(
                `
                SELECT COALESCE(SUM(s.quantity * s.direction), 0)::numeric AS bakiye
                FROM stock_movement_lines s
                JOIN stock_movements h ON h.id = s.movement_id
                WHERE h.warehouse_id=$1 AND s.item_id=$2 AND s.lot_id IS NOT NULL
                  AND COALESCE(s.stock_status,'Kullanilabilir')=$3
                `,
                [depoId, s.item_id, s.stock_status || 'Kullanilabilir']
            );
            if (Number(lotlu.rows[0].bakiye) > 1e-9) {
                const err = new Error(
                    `Lot'lu stok bakiyesi varken lotsuz çıkış engellendi (BUG-008). `
                    + `item_id=${s.item_id}, depo=${depoId}, lotlu_bakiye=${lotlu.rows[0].bakiye}. lot_id seçin.`
                );
                err.code = 'PARTI_CIKIS_ENGEL';
                err.status = 400;
                throw err;
            }
        }

        // Çıkış: yalnızca Kullanilabilir (veya açıkça verilen statü bakiyesi)
        const cikisStatu = s.stock_status || 'Kullanilabilir';
        if (Number(s.direction) === -1) {
            if (cikisStatu !== 'Kullanilabilir' && !s.statu_cikis_izin) {
                const err = new Error(
                    `Kalitede/Bloke stok çıkışa kapalı. item_id=${s.item_id}, statu=${cikisStatu}`
                );
                err.code = 'STATU_CIKIS_ENGEL';
                throw err;
            }
            if (!eksiIzin) {
                const bakiye = await warehouseItemBalance(client, depoId, s.item_id, {
                    stokStatu: cikisStatu,
                    partiId,
                    // parti yoksa yalnız lot_id IS NULL kovası (lot'lu stoku fungible sayma)
                    matchNullLot: partiId == null,
                });
                if (bakiye + 1e-9 < Number(s.quantity)) {
                    const oneriler = await onerilenDepolar(client, s.item_id, Number(s.quantity), depoId);
                    const err = new Error(
                        `Yetersiz kullanılabilir stok. Depo=${depoId}, item_id=${s.item_id}, statu=${cikisStatu}, bakiye=${bakiye}, istenen=${s.quantity}.`
                    );
                    err.code = 'YETERSIZ_STOK';
                    err.detay = { warehouse_id: depoId, item_id: s.item_id, bakiye, istenen: Number(s.quantity), stock_status: cikisStatu, onerilen_depolar: oneriler };
                    throw err;
                }
            }
        }

        const satirRes = await client.query(
            `
            INSERT INTO stock_movement_lines
                (movement_id, item_id, quantity, direction, uom_code, lot_id, stock_status, bin_code, location_code)
            VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
            RETURNING *;
            `,
            [
                hareket.id, s.item_id, s.quantity, s.direction, s.uom_code || null, partiId,
                Number(s.direction) === -1 ? cikisStatu : statu,
                s.bin_code || null, s.location_code || null,
            ]
        );
        eklenen.push(satirRes.rows[0]);

        // Ortalama maliyet (INV-011) — girişte uom_cost verilirse
        if (Number(s.direction) === 1 && s.uom_cost != null) {
            try {
                const { updateCostOnReceipt } = require('./maliyetService');
                await updateCostOnReceipt(client, {
                    stokId: s.item_id,
                    quantity: s.quantity,
                    birimMaliyet: s.uom_cost,
                    hareketId: hareket.id,
                });
            } catch (_) { /* maliyet tablosu yoksa sessiz */ }
        }

        // Stok → GL (parametre STOK_MUHASEBE=Evet)
        try {
            const { maybePostStockJournal } = require('./stokMuhasebeService');
            await maybePostStockJournal(client, {
                hareket,
                satir: { ...s, lot_id: partiId, id: eklenen[eklenen.length - 1]?.id },
                kullaniciKodu,
            });
        } catch (_) { /* hesap/parametre yoksa sessiz */ }
    }

    // PRJ otomatik maliyet (çıkış → proje)
    if (hareket.project_code || projectCode) {
        try {
            const { fromStockMovement } = require('./prjCostService');
            await fromStockMovement(client, {
                hareket,
                satirlar: eklenen.map((s, i) => ({
                    ...s,
                    uom_cost: satirlar[i]?.uom_cost,
                    unit_price: satirlar[i]?.unit_price,
                })),
                projectCode: projectCode || hareket.project_code,
            });
        } catch (_) { /* PRJ yoksa sessiz */ }
    }

    return { hareket, satirlar: eklenen };
}

async function assertItemWarehouseAllowed(client, stokId, depoId) {
    const r = await client.query(
        `SELECT 1 FROM item_warehouses WHERE item_id=$1 AND warehouse_id=$2 AND is_active=TRUE`,
        [stokId, depoId]
    );
    if (!r.rows[0]) {
        const meta = await client.query(
            `SELECT s.item_code, s.item_name, w.warehouse_code, w.warehouse_name
             FROM items s
             CROSS JOIN warehouses w
             WHERE s.id=$1 AND w.id=$2`,
            [stokId, depoId]
        );
        const m = meta.rows[0] || {};
        const stokLabel = m.item_code
            ? `${m.item_code}${m.item_name ? ` (${m.item_name})` : ''}`
            : `item_id=${stokId}`;
        const depoLabel = m.warehouse_code
            ? `${m.warehouse_code}${m.warehouse_name ? ` (${m.warehouse_name})` : ''}`
            : `warehouse_id=${depoId}`;
        const err = new Error(
            `Stok bu depoya tanımlı değil: ${stokLabel} → ${depoLabel}. `
            + 'İşlem yapılamaz. Tanımlamak için Stok → Depo (stok-depo) ekranından '
            + 'stok-depo bağını ekleyin veya stok kartındaki varsayılan giriş/çıkış depolarını kaydedin.'
        );
        err.code = 'STOK_DEPO_YOK';
        err.status = 400;
        err.item_id = stokId;
        err.warehouse_id = depoId;
        err.item_code = m.item_code || null;
        err.warehouse_code = m.warehouse_code || null;
        throw err;
    }
}

async function warehouseItemBalance(clientOrPool, depoId, stokId, {
    stokStatu = null,
    partiId = null,
    matchNullLot = false,
} = {}) {
    const params = [depoId, stokId];
    let extra = '';
    if (stokStatu) {
        params.push(stokStatu);
        extra += ` AND COALESCE(s.stock_status,'Kullanilabilir') = $${params.length}`;
    }
    if (partiId != null) {
        params.push(partiId);
        extra += ` AND s.lot_id = $${params.length}`;
    } else if (matchNullLot) {
        // BUG-008: lotsuz çıkış yalnız null-lot bakiyesinden düşülür
        extra += ` AND s.lot_id IS NULL`;
    }
    const res = await clientOrPool.query(
        `
        SELECT COALESCE(SUM(s.quantity * s.direction), 0)::numeric AS bakiye
        FROM stock_movement_lines s
        JOIN stock_movements h ON h.id = s.movement_id
        WHERE h.warehouse_id = $1 AND s.item_id = $2
        ${extra}
        `,
        params
    );
    return Number(res.rows[0].bakiye);
}

async function listWarehouseBalances(pool, depoIdOrOpts = null) {
    const opts = (depoIdOrOpts && typeof depoIdOrOpts === 'object')
        ? depoIdOrOpts
        : { depoId: depoIdOrOpts };
    const {
        depoId = null, stokStatu = null, stokId = null, firmaId = null,
        depoKodu = null, stokKodu = null, stokAdi = null, stokTipi = null,
        partiNo = null, yalnizcaStokta = true,
    } = opts;
    const params = [];
    const where = [];
    if (depoId) {
        params.push(depoId);
        where.push(`h.warehouse_id = $${params.length}`);
    }
    if (depoKodu) {
        params.push(`%${depoKodu}%`);
        where.push(`d.warehouse_code ILIKE $${params.length}`);
    }
    if (stokId) {
        params.push(stokId);
        where.push(`s.item_id = $${params.length}`);
    }
    if (stokKodu) {
        params.push(`%${stokKodu}%`);
        where.push(`st.item_code ILIKE $${params.length}`);
    }
    if (stokAdi) {
        params.push(`%${stokAdi}%`);
        where.push(`st.item_name ILIKE $${params.length}`);
    }
    if (stokTipi) {
        params.push(stokTipi);
        where.push(`st.item_type = $${params.length}`);
    }
    if (stokStatu) {
        params.push(stokStatu);
        where.push(`COALESCE(s.stock_status,'Kullanilabilir') = $${params.length}`);
    }
    if (partiNo) {
        params.push(`%${partiNo}%`);
        where.push(`p.lot_no ILIKE $${params.length}`);
    }
    if (firmaId) {
        params.push(firmaId);
        where.push(`(st.company_id = $${params.length} OR h.company_id = $${params.length})`);
    }
    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const havingSql = yalnizcaStokta
        ? 'HAVING COALESCE(SUM(s.quantity * s.direction), 0) <> 0'
        : '';

    const res = await pool.query(
        `
        SELECT
            h.warehouse_id,
            d.warehouse_code,
            d.warehouse_name,
            d.warehouse_role,
            s.item_id,
            st.item_code,
            st.item_name,
            st.item_type,
            st.safety_stock,
            COALESCE(s.stock_status, 'Kullanilabilir') AS stock_status,
            s.lot_id,
            p.lot_no,
            COALESCE(SUM(s.quantity * s.direction), 0)::numeric AS bakiye
        FROM stock_movement_lines s
        JOIN stock_movements h ON h.id = s.movement_id
        JOIN warehouses d ON d.id = h.warehouse_id
        JOIN items st ON st.id = s.item_id
        LEFT JOIN item_lots p ON p.id = s.lot_id
        ${whereSql}
        GROUP BY h.warehouse_id, d.warehouse_code, d.warehouse_name, d.warehouse_role,
                 s.item_id, st.item_code, st.item_name, st.item_type, st.safety_stock,
                 COALESCE(s.stock_status, 'Kullanilabilir'), s.lot_id, p.lot_no
        ${havingSql}
        ORDER BY d.warehouse_code, st.item_code, stock_status, p.lot_no NULLS FIRST
        `,
        params
    );
    // Liste seçimi için benzersiz satır anahtarı (id yoksa tüm satırlar selected olurdu)
    return res.rows.map((r) => ({
        ...r,
        id: [
            r.warehouse_id,
            r.item_id,
            r.stock_status || 'Kullanilabilir',
            r.lot_id || 0,
        ].join(':'),
    }));
}

/**
 * Statü transferi: aynı depoda Kalitede→Kullanilabilir veya Bloke vb.
 * Çıkış (eski statü -1) + giriş (yeni statü +1) aynı harekette.
 */
async function transferStockStatus(client, {
    depoId,
    isYeriId = null,
    stokId,
    quantity,
    uom_code = null,
    partiId = null,
    kaynakStatu,
    hedefStatu,
    belgeTipi = null,
    belgeId = null,
    description = null,
}) {
    if (!STATULER.includes(kaynakStatu) || !STATULER.includes(hedefStatu)) {
        throw new Error('Geçersiz statü transferi.');
    }
    let parcalar = [{ lot_id: partiId, quantity }];
    if (!partiId) {
        const { allocateConsumptionLots } = require('./partiService');
        const alloc = await allocateConsumptionLots(client, {
            depoId,
            itemId: stokId,
            quantity,
            stokStatu: kaynakStatu,
        });
        if (alloc.tracked) parcalar = alloc.lines.map((l) => ({ lot_id: l.lot_id, quantity: l.quantity }));
    }
    return createStockMovement(client, {
        hareketTipi: 'DUZELTME',
        isYeriId,
        depoId,
        belgeTipi,
        belgeId,
        description: description || `Statü ${kaynakStatu} → ${hedefStatu}`,
        depoZorunluAtla: true,
        satirlar: parcalar.flatMap((p) => [
            {
                item_id: stokId,
                quantity: p.quantity,
                direction: -1,
                uom_code,
                lot_id: p.lot_id,
                stock_status: kaynakStatu,
                statu_cikis_izin: true,
            },
            {
                item_id: stokId,
                quantity: p.quantity,
                direction: 1,
                uom_code,
                lot_id: p.lot_id,
                stock_status: hedefStatu,
                otomatik_parti: false,
            },
        ]),
    });
}

/**
 * Depo transferi: source depodan -1, hedef depoya +1 (aynı statü).
 */
async function transferBetweenWarehouses(client, {
    kaynakDepoId,
    hedefDepoId,
    isYeriId = null,
    stokId,
    quantity,
    uom_code = null,
    partiId = null,
    stokStatu = 'Kullanilabilir',
    belgeTipi = null,
    belgeId = null,
    description = null,
    statuCikisIzin = false,
    depoZorunluAtla = false,
}) {
    // Lot verilmediyse lot takipli stokta kaynak depodaki partiler FIFO taşınır; aksi halde
    // lot'lu bakiye varken lotsuz çıkış kuralı (BUG-008) transferi reddeder.
    let parcalar = [{ lot_id: partiId, quantity }];
    if (!partiId) {
        const { allocateConsumptionLots } = require('./partiService');
        const alloc = await allocateConsumptionLots(client, {
            depoId: kaynakDepoId,
            itemId: stokId,
            quantity,
            stokStatu,
        });
        if (alloc.tracked) parcalar = alloc.lines.map((l) => ({ lot_id: l.lot_id, quantity: l.quantity }));
    }
    const cikis = await createStockMovement(client, {
        hareketTipi: 'TRANSFER',
        isYeriId,
        depoId: kaynakDepoId,
        hedefDepoId,
        belgeTipi,
        belgeId,
        description: description || `Transfer → depo ${hedefDepoId}`,
        depoZorunluAtla,
        satirlar: parcalar.map((p) => ({
            item_id: stokId,
            quantity: p.quantity,
            direction: -1,
            uom_code,
            lot_id: p.lot_id,
            stock_status: stokStatu,
            statu_cikis_izin: statuCikisIzin,
        })),
    });
    const giris = await createStockMovement(client, {
        hareketTipi: 'TRANSFER',
        isYeriId,
        depoId: hedefDepoId,
        belgeTipi,
        belgeId,
        description: description || `Transfer ← depo ${kaynakDepoId}`,
        bagliHareketId: cikis.hareket.id,
        depoZorunluAtla,
        satirlar: parcalar.map((p) => ({
            item_id: stokId,
            quantity: p.quantity,
            direction: 1,
            uom_code,
            lot_id: p.lot_id,
            stock_status: stokStatu,
            otomatik_parti: false,
        })),
    });
    return { cikis, giris };
}

module.exports = {
    createStockMovement,
    warehouseItemBalance,
    listWarehouseBalances,
    transferStockStatus,
    transferBetweenWarehouses,
    assertItemWarehouseAllowed,
    STATULER,
};
