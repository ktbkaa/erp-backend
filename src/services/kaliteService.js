const { nextDocumentNo } = require('../utils/belgeNo');
const { parametreAl } = require('../utils/yetki');
const { transferBetweenWarehouses } = require('./stokHareketService');

async function findWarehouseByCodeOrRole(client, { kodParam, role, plantId = null }) {
    const kod = await parametreAl(client, kodParam, null);
    if (kod) {
        const params = [kod];
        let sql = `SELECT * FROM warehouses WHERE warehouse_code=$1 AND is_active=TRUE`;
        if (plantId) {
            params.push(plantId);
            sql += ` AND plant_id=$${params.length}`;
        }
        sql += ' LIMIT 1';
        const r = await client.query(sql, params);
        if (r.rows[0]) return r.rows[0];
        // Parametre kodu başka tesisin deposu olabilir; rol ile devam et
    }
    if (role) {
        const params = [role];
        let sql = `SELECT * FROM warehouses WHERE warehouse_role=$1 AND is_active=TRUE`;
        if (plantId) {
            params.push(plantId);
            sql += ` AND plant_id=$${params.length}`;
        }
        sql += ' ORDER BY id LIMIT 1';
        const r = await client.query(sql, params);
        if (r.rows[0]) return r.rows[0];
    }
    return null;
}

async function resolveOutgoingQcTargetWarehouse(client, itemId, plantId = null) {
    const st = await client.query(`SELECT item_type FROM items WHERE id=$1`, [itemId]);
    const tip = st.rows[0]?.item_type || 'Mamul';
    if (tip === 'YariMamul') {
        return findWarehouseByCodeOrRole(client, {
            kodParam: 'YARIMAMUL_DEPO_KODU',
            role: 'YariMamul',
            plantId,
        });
    }
    return findWarehouseByCodeOrRole(client, {
        kodParam: 'MAMUL_DEPO_KODU',
        role: 'Mamul',
        plantId,
    });
}

async function findItemQcPlan(client, stokId, direction) {
    const r = await client.query(
        `
        SELECT sp.*, p.plan_code, p.plan_name
        FROM qc_item_plans sp
        JOIN qc_control_plans p ON p.id = sp.plan_id
        WHERE sp.item_id=$1 AND sp.direction=$2 AND sp.is_active=TRUE
        LIMIT 1
        `,
        [stokId, direction]
    );
    if (r.rows[0]) return r.rows[0];
    // Varsayılan plan
    const defKod = direction === 'GKK' ? 'STD-GKK' : 'STD-CKK';
    const p = await client.query(`SELECT * FROM qc_control_plans WHERE plan_code=$1`, [defKod]);
    return p.rows[0] ? { plan_id: p.rows[0].id, ...p.rows[0] } : null;
}

/**
 * Stok girişinden sonra KK gerekliyse emir oluştur.
 * Çağıran, stoku zaten Kalitede + GKK/CKK deposuna almış olmalı.
 */
async function createQcOrder(client, {
    direction,
    stokId,
    partiId = null,
    depoId,
    hedefDepoId = null,
    quantity,
    kaynakTipi,
    kaynakId,
    stokHareketId = null,
    description = null,
    projectCode = null,
    companyId = null,
    orderNo = null,
    planId = null,
}) {
    const plan = planId
        ? { plan_id: planId, id: planId }
        : await findItemQcPlan(client, stokId, direction);
    const emirNo = orderNo || await nextDocumentNo(client, 'KK_EMIR');
    let firmaId = companyId || null;
    if (!firmaId && stokId) {
        const fr = await client.query(`SELECT company_id FROM items WHERE id=$1`, [stokId]);
        firmaId = fr.rows[0]?.company_id || null;
    }
    if (!firmaId && depoId) {
        const fr = await client.query(
            `SELECT p.company_id FROM warehouses w JOIN plants p ON p.id=w.plant_id WHERE w.id=$1`,
            [depoId]
        );
        firmaId = fr.rows[0]?.company_id || null;
    }
    const r = await client.query(
        `
        INSERT INTO qc_orders
            (order_no, direction, item_id, lot_id, warehouse_id, target_warehouse_id, plan_id,
             quantity, status, source_type, source_id, item_movement_id, description, project_code,
             company_id, plant_id)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'Acik',$9,$10,$11,$12,$13,$14,
                (SELECT plant_id FROM warehouses WHERE id=$5))
        RETURNING *
        `,
        [
            emirNo, direction, stokId, partiId, depoId, hedefDepoId, plan?.plan_id || plan?.id || null,
            quantity, kaynakTipi, kaynakId, stokHareketId, description, projectCode || null,
            firmaId,
        ]
    );
    return r.rows[0];
}

async function getQcOrder(pool, id) {
    const e = await pool.query(
        `
        SELECT e.*, s.item_code, s.item_name, d.warehouse_code, d.warehouse_name,
               hd.warehouse_code AS hedef_depo_kodu, p.lot_no, pl.plan_code, pl.plan_name
        FROM qc_orders e
        JOIN items s ON s.id = e.item_id
        JOIN warehouses d ON d.id = e.warehouse_id
        LEFT JOIN warehouses hd ON hd.id = e.target_warehouse_id
        LEFT JOIN item_lots p ON p.id = e.lot_id
        LEFT JOIN qc_control_plans pl ON pl.id = e.plan_id
        WHERE e.id=$1
        `,
        [id]
    );
    if (!e.rows[0]) return null;
    const [olcumler, gecmis, uygunsuz] = await Promise.all([
        pool.query(
            `
            SELECT o.*, k.criterion_code, k.criterion_name, k.measurement_type, k.min_value, k.max_value, k.is_required
            FROM qc_measurements o
            JOIN qc_criteria k ON k.id = o.criterion_id
            WHERE o.order_id=$1 ORDER BY k.line_no
            `,
            [id]
        ),
        pool.query(`SELECT * FROM qc_approval_history WHERE order_id=$1 ORDER BY id`, [id]),
        pool.query(
            `
            SELECT u.*, r.reason_code, r.reason_name
            FROM qc_nonconformances u
            LEFT JOIN qc_rejection_reasons r ON r.id = u.rejection_reason_id
            WHERE u.order_id=$1 ORDER BY u.id
            `,
            [id]
        ),
    ]);
    let kriterler = [];
    if (e.rows[0].plan_id) {
        const kr = await pool.query(
            `SELECT * FROM qc_criteria WHERE plan_id=$1 ORDER BY line_no`,
            [e.rows[0].plan_id]
        );
        kriterler = kr.rows;
    }
    return {
        ...e.rows[0],
        olcumler: olcumler.rows,
        gecmis: gecmis.rows,
        uygunsuzluklar: uygunsuz.rows,
        kriterler,
    };
}

async function saveQcOrder(client, emirId, { olcumler = [], uygunMiktar, uygunsuzMiktar, numuneMiktar, description, kullanici }) {
    const emir = await client.query(`SELECT * FROM qc_orders WHERE id=$1 FOR UPDATE`, [emirId]);
    if (!emir.rows[0]) throw Object.assign(new Error('KK emri bulunamadı.'), { status: 404 });
    if (['Onayli', 'Red', 'Iptal'].includes(emir.rows[0].status)) {
        throw Object.assign(new Error(`Emir is_locked: ${emir.rows[0].status}`), { status: 400 });
    }

    for (const o of olcumler) {
        if (!o.criterion_id) continue;
        await client.query(
            `
            INSERT INTO qc_measurements (order_id, criterion_id, measured_value, numeric_value, accepted, description)
            VALUES ($1,$2,$3,$4,$5,$6)
            ON CONFLICT (order_id, criterion_id) DO UPDATE SET
                measured_value = EXCLUDED.measured_value,
                numeric_value = EXCLUDED.numeric_value,
                accepted = EXCLUDED.accepted,
                description = EXCLUDED.description
            `,
            [
                emirId,
                o.criterion_id,
                o.measured_value ?? null,
                o.measured_value != null && o.measured_value !== '' && Number.isFinite(Number(o.measured_value))
                    ? Number(o.measured_value)
                    : null,
                o.accepted ?? null,
                o.description ?? null,
            ]
        );
    }

    const u = uygunMiktar != null ? Number(uygunMiktar) : Number(emir.rows[0].quantity);
    const x = uygunsuzMiktar != null ? Number(uygunsuzMiktar) : 0;
    await client.query(
        `
        UPDATE qc_orders SET
            accepted_quantity=$2,
            rejected_quantity=$3,
            sample_quantity=COALESCE($4, sample_quantity),
            description=COALESCE($5, description),
            status='Kaydedildi'
        WHERE id=$1
        `,
        [emirId, u, x, numuneMiktar ?? null, description ?? null]
    );

    await client.query(
        `
        INSERT INTO qc_approval_history (order_id, action, user_id, user_code, accepted_quantity, rejected_quantity, description)
        VALUES ($1,'Kaydet',$2,$3,$4,$5,$6)
        `,
        [emirId, kullanici?.id || null, kullanici?.user_code || null, u, x, description || null]
    );
}

/**
 * Onay: accepted miktarı hedef depoya Kullanilabilir transfer; uygunsuz Bloke kalır / bloke depoya.
 * Mükerrer onay engeli: status Onayli/Red/Kismi ve transfer_movement_id doluysa reddet.
 */
async function approveQcOrder(client, emirId, {
    onay = true,
    uygunMiktar = null,
    uygunsuzMiktar = null,
    hedefDepoId = null,
    blokeDepoId = null,
    retNedenId = null,
    description = null,
    kullanici = null,
}) {
    const emirRes = await client.query(`SELECT * FROM qc_orders WHERE id=$1 FOR UPDATE`, [emirId]);
    const emir = emirRes.rows[0];
    if (!emir) throw Object.assign(new Error('KK emri bulunamadı.'), { status: 404 });
    if (emir.transfer_movement_id) {
        throw Object.assign(new Error('Bu emir zaten transfer edilmiş (mükerrer onay engellendi).'), { status: 409 });
    }
    if (['Onayli', 'Red', 'Iptal'].includes(emir.status) && emir.status !== 'Kaydedildi') {
        // Kaydedildi veya Acik/Kismi'den onaylanabilir; Onayli/Red tekrar olmaz
        if (['Onayli', 'Red'].includes(emir.status)) {
            throw Object.assign(new Error(`Emir zaten ${emir.status}.`), { status: 409 });
        }
    }

    const toplam = Number(emir.quantity);
    let accepted = uygunMiktar != null ? Number(uygunMiktar) : Number(emir.accepted_quantity) || (onay ? toplam : 0);
    let uygunsuz = uygunsuzMiktar != null ? Number(uygunsuzMiktar) : Number(emir.rejected_quantity) || (onay ? 0 : toplam);
    if (accepted < 0 || uygunsuz < 0) throw new Error('Miktarlar negatif olamaz.');
    if (accepted + uygunsuz - toplam > 1e-6) {
        throw new Error(`Uygun+uygunsuz (${accepted + uygunsuz}) emir miktarını (${toplam}) aşamaz.`);
    }

    let hedef = hedefDepoId || emir.target_warehouse_id;
    if (!hedef && onay && accepted > 0) {
        let d = null;
        if (emir.direction === 'GKK') {
            d = await findWarehouseByCodeOrRole(client, { kodParam: 'HAMMADDE_DEPO_KODU', role: 'Hammadde' });
            if (!d) throw new Error('Hedef depo bulunamadı (HAMMADDE_DEPO_KODU / Hammadde).');
        } else {
            d = await resolveOutgoingQcTargetWarehouse(client, emir.item_id);
            if (!d) throw new Error('Hedef depo bulunamadı (Mamul / YariMamul).');
        }
        hedef = d.id;
    }

    let transferId = null;
    if (accepted > 0 && onay !== false) {
        const { transferStockStatus } = require('./stokHareketService');
        const sameWh = Number(emir.warehouse_id) === Number(hedef);
        if (sameWh) {
            // Aynı depoda yalnız statü: Kalitede → Kullanilabilir (fason GKK fallback)
            await transferStockStatus(client, {
                depoId: hedef,
                stokId: emir.item_id,
                quantity: accepted,
                partiId: emir.lot_id,
                kaynakStatu: 'Kalitede',
                hedefStatu: 'Kullanilabilir',
                belgeTipi: 'KK_EMIR',
                belgeId: emirId,
                description: `KK onay → Kullanilabilir ${emir.order_no}`,
            });
            transferId = emir.item_movement_id || null;
        } else {
            const tr = await transferBetweenWarehouses(client, {
                kaynakDepoId: emir.warehouse_id,
                hedefDepoId: hedef,
                stokId: emir.item_id,
                quantity: accepted,
                partiId: emir.lot_id,
                stokStatu: 'Kalitede',
                belgeTipi: 'KK_EMIR',
                belgeId: emirId,
                description: `KK onay transfer ${emir.order_no}`,
                statuCikisIzin: true,
                depoZorunluAtla: true,
            });
            // BUG-009: hedefte Kalitede→Kullanilabilir audit izli (raw UPDATE yerine)
            await transferStockStatus(client, {
                depoId: hedef,
                stokId: emir.item_id,
                quantity: accepted,
                partiId: emir.lot_id,
                kaynakStatu: 'Kalitede',
                hedefStatu: 'Kullanilabilir',
                belgeTipi: 'KK_EMIR',
                belgeId: emirId,
                description: `KK onay → Kullanilabilir ${emir.order_no}`,
            });
            transferId = tr.giris.hareket.id;
        }
    }

    if (uygunsuz > 0) {
        const { transferStockStatus } = require('./stokHareketService');
        await transferStockStatus(client, {
            depoId: emir.warehouse_id,
            stokId: emir.item_id,
            quantity: uygunsuz,
            partiId: emir.lot_id,
            kaynakStatu: 'Kalitede',
            hedefStatu: 'Bloke',
            belgeTipi: 'KK_EMIR',
            belgeId: emirId,
            description: `KK uygunsuz ${emir.order_no}`,
        });

        if (retNedenId || description) {
            await client.query(
                `
                INSERT INTO qc_nonconformances (order_id, rejection_reason_id, quantity, description)
                VALUES ($1,$2,$3,$4)
                `,
                [emirId, retNedenId || null, uygunsuz, description || null]
            );
        }
    }

    let status = 'Onayli';
    let action = 'Onay';
    if (!onay || (accepted <= 0 && uygunsuz > 0)) {
        status = 'Red';
        action = 'Red';
    } else if (accepted > 0 && uygunsuz > 0) {
        status = 'Kismi';
        action = 'Kismi';
    }

    await client.query(
        `
        UPDATE qc_orders SET
            accepted_quantity=$2,
            rejected_quantity=$3,
            target_warehouse_id=COALESCE($4, target_warehouse_id),
            status=$5,
            transfer_movement_id=COALESCE($6, transfer_movement_id),
            approved_by_user_id=$7,
            approved_at=CURRENT_TIMESTAMP,
            description=COALESCE($8, description)
        WHERE id=$1
        `,
        [emirId, accepted, uygunsuz, hedef, status, transferId, kullanici?.id || null, description || null]
    );

    await client.query(
        `
        INSERT INTO qc_approval_history (order_id, action, user_id, user_code, accepted_quantity, rejected_quantity, description)
        VALUES ($1,$2,$3,$4,$5,$6,$7)
        `,
        [emirId, action, kullanici?.id || null, kullanici?.user_code || null, accepted, uygunsuz, description || null]
    );

    // PRJ otomatik kalite fire maliyeti
    if (uygunsuz > 0 && emir.project_code) {
        try {
            const { fromQcOrder } = require('./prjCostService');
            const refreshed = await client.query(`SELECT * FROM qc_orders WHERE id=$1`, [emirId]);
            await fromQcOrder(client, { order: refreshed.rows[0] });
        } catch (_) { /* PRJ yoksa sessiz */ }
    }

    // Fason teslimat → GKK onayını sipariş/operasyon kabul miktarına yansıt
    if (emir.source_type === 'FASON_TESLIMAT' && emir.source_id) {
        try {
            const { applyQcResult } = require('./fasonService');
            let rl = await client.query(
                `SELECT id FROM subcontract_receipt_lines WHERE qc_order_id=$1 ORDER BY id LIMIT 1`,
                [emirId],
            );
            if (!rl.rows[0]) {
                rl = await client.query(
                    `
                    SELECT id FROM subcontract_receipt_lines
                    WHERE receipt_id=$1 AND item_id=$2 AND (lot_id IS NOT DISTINCT FROM $3)
                    ORDER BY id LIMIT 1
                    `,
                    [emir.source_id, emir.item_id, emir.lot_id || null],
                );
            }
            if (rl.rows[0]) {
                await applyQcResult(client, {
                    receiptLineId: rl.rows[0].id,
                    acceptedQty: accepted,
                    rejectedQty: uygunsuz,
                    userCode: kullanici?.user_code || null,
                });
            }
        } catch (err) {
            // Stok transferi oldu; fason yansıması başarısızsa işlemi düşürme — logla
            console.error('[kalite] FASON_TESLIMAT applyQcResult:', err.message);
            throw err;
        }
    }

    return emirId;
}

/**
 * Mal kabul / üretim girişi için KK akışı yardımcıları.
 */
async function resolveReceivingWarehouse(client, plantId = null) {
    return findWarehouseByCodeOrRole(client, { kodParam: 'GIRIS_DEPO_KODU', role: 'Giris', plantId });
}
async function resolveIncomingQcWarehouse(client, plantId = null) {
    return findWarehouseByCodeOrRole(client, { kodParam: 'GKK_DEPO_KODU', role: 'GKK', plantId });
}
async function resolveOutgoingQcWarehouse(client, plantId = null) {
    return findWarehouseByCodeOrRole(client, { kodParam: 'CKK_DEPO_KODU', role: 'CKK', plantId });
}

/**
 * Hareket kodunda GKK/CKK tikleri açıksa stok hareketi satırlarından kalite emri üretir.
 * Giriş yönlü satırlar (direction>0) işlenir; gerekirse kalite deposuna aktarım yapılır.
 */
async function createQcOrdersFromMovementCode(client, {
    hareketKodu,
    hareket,
    satirlar = [],
    plantId = null,
}) {
    if (!hareketKodu || !hareket?.id) return [];
    const wantGkk = Boolean(hareketKodu.create_incoming_qc_order);
    const wantCkk = Boolean(hareketKodu.create_outgoing_qc_order);
    if (!wantGkk && !wantCkk) return [];

    const isYeri = plantId || hareket.plant_id || null;
    const emirler = [];
    // Giriş satırları (stok girişi / transfer girişi). Çıkış satırlarında emir üretilmez.
    const girisSatirlari = (satirlar || []).filter((s) => Number(s.direction) > 0 && Number(s.quantity) > 0);
    if (!girisSatirlari.length) {
        throw Object.assign(
            new Error('Kalite emri için giriş yönlü stok satırı yok (hareket kodu GKK/CKK işaretli).'),
            { status: 400 }
        );
    }

    for (const yon of [
        wantGkk ? 'GKK' : null,
        wantCkk ? 'CKK' : null,
    ].filter(Boolean)) {
        const kaliteDepo = yon === 'GKK'
            ? await resolveIncomingQcWarehouse(client, isYeri)
            : await resolveOutgoingQcWarehouse(client, isYeri);
        if (!kaliteDepo) {
            throw Object.assign(
                new Error(yon === 'GKK'
                    ? 'Giriş kalite deposu tanımlı değil (GKK_DEPO_KODU / warehouse_role=GKK).'
                    : 'Çıkış kalite deposu tanımlı değil (CKK_DEPO_KODU / warehouse_role=CKK).'),
                { status: 400 }
            );
        }
        const hedefDepo = yon === 'GKK'
            ? await findWarehouseByCodeOrRole(client, {
                kodParam: 'HAMMADDE_DEPO_KODU',
                role: 'Hammadde',
                plantId: isYeri,
            })
            : null;

        for (const s of girisSatirlari) {
            let depoId = Number(hareket.warehouse_id);
            let stokHareketId = hareket.id;
            let partiId = s.lot_id || null;

            if (Number(depoId) !== Number(kaliteDepo.id) && String(s.stock_status || '') !== 'Kalitede') {
                // BUG-009: lot_id aktarımda korunmalı (parti düşürülmesin)
                const tr = await transferBetweenWarehouses(client, {
                    kaynakDepoId: depoId,
                    hedefDepoId: kaliteDepo.id,
                    isYeriId: isYeri,
                    stokId: s.item_id,
                    quantity: Number(s.quantity),
                    uom_code: s.uom_code,
                    partiId: s.lot_id || null,
                    stokStatu: 'Kullanilabilir',
                    belgeTipi: yon === 'GKK' ? 'GKK_AKTAR' : 'CKK_AKTAR',
                    belgeId: hareket.id,
                    description: `${hareketKodu.movement_code || ''} → ${yon}`,
                    depoZorunluAtla: true,
                });
                stokHareketId = tr.giris.hareket.id;
                depoId = kaliteDepo.id;
                partiId = tr.giris.satirlar?.[0]?.lot_id || s.lot_id || partiId;
                // Kullanilabilir giriş → Kalitede (audit izli statü transferi)
                const { transferStockStatus } = require('./stokHareketService');
                await transferStockStatus(client, {
                    depoId,
                    isYeriId: isYeri,
                    stokId: s.item_id,
                    quantity: Number(s.quantity),
                    uom_code: s.uom_code,
                    partiId,
                    kaynakStatu: 'Kullanilabilir',
                    hedefStatu: 'Kalitede',
                    belgeTipi: yon === 'GKK' ? 'GKK_AKTAR' : 'CKK_AKTAR',
                    belgeId: hareket.id,
                    description: `${yon} statü → Kalitede`,
                });
            } else if (String(s.stock_status || '') !== 'Kalitede') {
                await client.query(
                    `UPDATE stock_movement_lines SET stock_status='Kalitede'
                     WHERE id=$1`,
                    [s.id]
                );
            }

            let hedefDepoId = hedefDepo?.id || null;
            if (yon === 'CKK') {
                const hd = await resolveOutgoingQcTargetWarehouse(client, s.item_id, isYeri);
                hedefDepoId = hd?.id || null;
            }

            const emir = await createQcOrder(client, {
                direction: yon,
                stokId: s.item_id,
                partiId,
                depoId,
                hedefDepoId,
                quantity: Number(s.quantity),
                kaynakTipi: 'STOK_HAREKET',
                kaynakId: hareket.id,
                stokHareketId,
                description: `${hareketKodu.movement_code || ''} ${hareketKodu.movement_name || ''} → ${yon}`,
                companyId: hareket.company_id || null,
            });
            emirler.push(emir);
        }
    }
    return emirler;
}

module.exports = {
    createQcOrder,
    getQcOrder,
    saveQcOrder,
    approveQcOrder,
    resolveReceivingWarehouse,
    resolveIncomingQcWarehouse,
    resolveOutgoingQcWarehouse,
    resolveOutgoingQcTargetWarehouse,
    findWarehouseByCodeOrRole,
    findItemQcPlan,
    createQcOrdersFromMovementCode,
};
