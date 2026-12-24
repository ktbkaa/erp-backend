const express = require('express');
const router = express.Router();
const pool = require('../db');
const { withTransaction } = require('../src/utils/withTransaction');
const { companyIdFromReq } = require('../src/utils/firmaScope');
const { sendRouteError } = require('../src/middleware/errorHandler');
const { bomComponentNeed } = require('../src/services/bomExplosion');

/** Seçili firmaya ait ağaçlar (ua.company_id veya mamul stok firması) */
function bomCompanyClause(firmaId, params) {
    if (!firmaId) return { sql: ' AND FALSE', /* firma seçilmeden veri yok */ params };
    params.push(firmaId);
    const p = `$${params.length}`;
    return {
        sql: ` AND (ua.company_id = ${p} OR s.company_id = ${p})`,
        params,
    };
}

async function getBomTreeLines(agacId) {
    const result = await pool.query(
        `
        SELECT s.*, st.item_code, st.item_name, st.item_type
        FROM bom_lines s
        JOIN items st ON st.id = s.component_item_id
        WHERE s.product_bom_id = $1
        ORDER BY s.line_no, s.id
        `,
        [agacId]
    );
    return result.rows;
}

function nest(rows, parentId = null, level = 1, path = []) {
    const out = [];
    const children = rows.filter((r) => {
        const p = r.parent_line_id == null ? null : Number(r.parent_line_id);
        return p === parentId;
    });
    for (const c of children) {
        const nodePath = [...path, c.item_code];
        const node = {
            level,
            agac_id: c.product_bom_id,
            satir_id: c.id,
            item_id: c.component_item_id,
            item_code: c.item_code,
            item_name: c.item_name,
            item_type: c.item_type,
            quantity: c.quantity,
            uom_code: c.uom_code,
            request_path: nodePath.join(' > '),
        };
        out.push(node);
        out.push(...nest(rows, Number(c.id), level + 1, nodePath));
    }
    return out;
}

/** Mamul/yarı için varsayılan (aktif) ürün ağacı — iş emri varsayılanı öncelikli */
async function pickBomForItem(itemId, firmaId, quantity) {
    if (!itemId) return null;
    const params = [itemId];
    let sql = `
        SELECT ua.*, s.item_code AS mamul_kodu, s.item_name AS mamul_adi, s.item_type AS mamul_tipi
        FROM boms ua
        JOIN items s ON s.id = ua.finished_good_item_id
        WHERE ua.finished_good_item_id = $1
          AND ua.is_active IS DISTINCT FROM FALSE
          AND COALESCE(ua.is_deleted, FALSE) = FALSE`;
    if (firmaId) {
        params.push(firmaId);
        sql += ` AND (ua.company_id = $${params.length} OR s.company_id = $${params.length})`;
    }
    if (quantity != null && Number.isFinite(Number(quantity))) {
        params.push(Number(quantity));
        sql += ` AND $${params.length}::numeric >= COALESCE(ua.min_quantity, 0)
                 AND (ua.max_quantity IS NULL OR $${params.length}::numeric <= ua.max_quantity)`;
    }
    sql += `
        ORDER BY ua.is_default_for_wo DESC NULLS LAST, ua.alternative_no ASC, ua.id DESC
        LIMIT 1`;
    const r = await pool.query(sql, params);
    return r.rows[0] || null;
}

/**
 * BOM patlatma — mamul miktarına göre çok seviyeli ağaç + çapraz ağaç (yarı mamul BOM).
 * Query: agac_id | finished_good_item_id | bom_code, quantity (varsayılan 1),
 *        cross_bom=1 (varsayılan), max_depth=12
 */
router.get('/patlatma', async (req, res) => {
    try {
        const miktarBaz = Math.max(0, Number(req.query.quantity) || 1);
        const { agac_id, finished_good_item_id, bom_code } = req.query;
        const firmaId = companyIdFromReq(req);
        const crossBom = String(req.query.cross_bom ?? '1') !== '0';
        const maxDepth = Math.min(20, Math.max(1, Number(req.query.max_depth) || 12));

        let agacSql = `
            SELECT ua.*, s.item_code AS mamul_kodu, s.item_name AS mamul_adi, s.item_type AS mamul_tipi,
                   s.uom_code AS mamul_uom
            FROM boms ua
            JOIN items s ON s.id = ua.finished_good_item_id
            WHERE ua.is_active IS DISTINCT FROM FALSE
              AND COALESCE(ua.is_deleted, FALSE) = FALSE`;
        const params = [];
        agacSql += bomCompanyClause(firmaId, params).sql;
        if (agac_id) {
            params.push(agac_id);
            agacSql += ` AND ua.id = $${params.length}`;
        } else if (finished_good_item_id) {
            params.push(finished_good_item_id);
            agacSql += ` AND ua.finished_good_item_id = $${params.length}`;
        } else if (bom_code) {
            params.push(String(bom_code).trim());
            agacSql += ` AND UPPER(ua.bom_code) = UPPER($${params.length})`;
        }
        agacSql += ' ORDER BY ua.is_default_for_wo DESC NULLS LAST, ua.bom_code, ua.id';
        const agaclar = await pool.query(agacSql, params);
        if (!agaclar.rows.length) {
            return res.json([]);
        }

        const bomCache = new Map();
        async function linesForBom(bomId) {
            if (bomCache.has(bomId)) return bomCache.get(bomId);
            const rows = await getBomTreeLines(bomId);
            bomCache.set(bomId, rows);
            return rows;
        }

        async function explodeTree(rows, parentId, level, path, parentQty, rootAgac, visitedBomIds) {
            const out = [];
            if (level > maxDepth) return out;
            const children = rows.filter((r) => {
                const p = r.parent_line_id == null ? null : Number(r.parent_line_id);
                return p === parentId;
            });
            for (let idx = 0; idx < children.length; idx += 1) {
                const c = children[idx];
                const birimMiktar = Number(c.quantity) || 0;
                const scrap = Math.max(0, Number(c.scrap_pct) || 0);
                const toplam = bomComponentNeed({
                    parentQty,
                    componentQty: birimMiktar,
                    baseQty: 1,
                    scrapPct: scrap,
                });
                const nodePath = [...path, c.item_code];
                const line = {
                    level,
                    sira: idx + 1,
                    agac_id: rootAgac.id,
                    bom_code: rootAgac.bom_code,
                    bom_name: rootAgac.bom_name,
                    mamul_kodu: rootAgac.mamul_kodu,
                    mamul_adi: rootAgac.mamul_adi,
                    satir_id: c.id,
                    item_id: c.component_item_id,
                    item_code: c.item_code,
                    item_name: c.item_name,
                    item_type: c.item_type,
                    component_type: c.component_type || 'Stok',
                    scrap_pct: scrap,
                    operation_seq: c.operation_seq,
                    birim_miktar: birimMiktar,
                    quantity: toplam,
                    uom_code: c.uom_code,
                    request_path: nodePath.join(' > '),
                    list_code: `${rootAgac.bom_code}-L${level}-${c.id}`,
                    description: `${nodePath.join(' › ')} × ${toplam}`,
                };
                out.push(line);

                // Patlatmayı durdur — alt seviye / çapraz BOM yok
                if (c.stop_explosion) continue;

                // Aynı ağaç içinde nested satırlar
                out.push(...await explodeTree(rows, Number(c.id), level + 1, nodePath, toplam, rootAgac, visitedBomIds));

                // Çapraz BOM: yarı mamul/mamul kendi ağacına patlar
                if (crossBom && !c.is_phantom && /mamul|yarı|yari/i.test(String(c.item_type || ''))) {
                    const childBom = await pickBomForItem(c.component_item_id, firmaId, toplam);
                    if (childBom && !visitedBomIds.has(childBom.id)) {
                        const nextVisited = new Set(visitedBomIds);
                        nextVisited.add(childBom.id);
                        const childRows = await linesForBom(childBom.id);
                        const childBase = Number(childBom.quantity) || 1;
                        const childFactor = toplam / childBase;
                        out.push(...await explodeTree(
                            childRows, null, level + 1, nodePath, childFactor, rootAgac, nextVisited
                        ));
                    }
                }
            }
            return out;
        }

        const result = [];
        for (const a of agaclar.rows) {
            const satirlar = await linesForBom(a.id);
            const bazAgac = Number(a.quantity) || 1;
            const kokCarpan = miktarBaz / bazAgac;
            result.push({
                level: 0,
                sira: 0,
                agac_id: a.id,
                bom_code: a.bom_code,
                bom_name: a.bom_name,
                category: a.category,
                alternative_no: a.alternative_no,
                mamul_kodu: a.mamul_kodu,
                mamul_adi: a.mamul_adi,
                satir_id: null,
                item_id: a.finished_good_item_id,
                item_code: a.mamul_kodu,
                item_name: a.mamul_adi,
                item_type: a.mamul_tipi || 'Mamul',
                birim_miktar: bazAgac,
                quantity: miktarBaz,
                uom_code: a.uom_code || a.mamul_uom || null,
                request_path: a.mamul_kodu,
                list_code: `${a.bom_code}-KOK`,
                description: `Mamul ${a.mamul_kodu} × ${miktarBaz}`,
            });
            const visited = new Set([a.id]);
            result.push(...await explodeTree(satirlar, null, 1, [a.mamul_kodu], kokCarpan, a, visited));
        }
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

/** BOMT05 — ürün ağacı level listesi (tüm ağaçların düz level dökümü; where-used / level raporu) */
router.get('/level-listesi', async (req, res) => {
    try {
        const { agac_id } = req.query;
        const firmaId = companyIdFromReq(req);
        const params = [];
        let sql = `
            SELECT ua.*, s.item_code AS mamul_kodu, s.item_name AS mamul_adi
            FROM boms ua
            JOIN items s ON s.id = ua.finished_good_item_id
            WHERE 1=1`;
        sql += bomCompanyClause(firmaId, params).sql;
        if (agac_id) {
            params.push(agac_id);
            sql += ` AND ua.id = $${params.length}`;
        }
        sql += ' ORDER BY ua.id';
        const agaclar = await pool.query(sql, params);
        const result = [];
        for (const a of agaclar.rows) {
            const satirlar = await getBomTreeLines(a.id);
            const hasParent = satirlar.some((r) => r.parent_line_id != null);
            let levels;
            if (hasParent) {
                levels = nest(satirlar, null, 1, [a.mamul_kodu]);
            } else {
                levels = satirlar.map((c) => ({
                    level: 1,
                    agac_id: a.id,
                    satir_id: c.id,
                    item_id: c.component_item_id,
                    item_code: c.item_code,
                    item_name: c.item_name,
                    item_type: c.item_type,
                    quantity: c.quantity,
                    uom_code: c.uom_code,
                    request_path: `${a.mamul_kodu} > ${c.item_code}`,
                }));
            }
            for (const L of levels) {
                result.push({
                    ...L,
                    bom_code: a.bom_code,
                    bom_name: a.bom_name,
                    mamul_kodu: a.mamul_kodu,
                    list_code: `${a.bom_code}-${L.satir_id}`,
                    description: L.request_path,
                });
            }
        }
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

/** BOMT03 — malzeme değişikliği */
router.post('/malzeme-degistir', async (req, res) => {
    try {
        const { eski_stok_id, yeni_stok_id, agac_id } = req.body;
        if (!eski_stok_id || !yeni_stok_id) {
            return res.status(400).json({ hata: 'eski_stok_id ve yeni_stok_id zorunlu.' });
        }
        if (Number(eski_stok_id) === Number(yeni_stok_id)) {
            return res.status(400).json({ hata: 'Eski ve yeni stok aynı olamaz.' });
        }
        const result = await withTransaction(pool, async (client) => {
            const yeni = await client.query('SELECT id, item_code FROM items WHERE id=$1', [yeni_stok_id]);
            if (!yeni.rows[0]) throw new Error('Yeni stok bulunamadı.');
            const params = [eski_stok_id, yeni_stok_id];
            let sql = `
                UPDATE bom_lines bl
                SET component_item_id = $2
                FROM boms b
                WHERE bl.product_bom_id = b.id
                  AND bl.component_item_id = $1
                  AND COALESCE(b.is_deleted, false) = false
                  AND COALESCE(b.is_active, true) = true
                  AND COALESCE(b.bom_status, 'Aktif') IN ('Aktif', 'Onayli')
            `;
            if (agac_id) {
                params.push(agac_id);
                sql += ` AND bl.product_bom_id = $3`;
            }
            sql += ' RETURNING bl.id, bl.product_bom_id, bl.quantity, bl.company_id';
            const upd = await client.query(sql, params);
            const actor = req.user?.user_code || req.get?.('x-kullanici-kodu') || null;
            for (const row of upd.rows) {
                await client.query(
                    `INSERT INTO bom_change_logs
                        (company_id, old_item_id, new_item_id, affected_bom_id, affected_bom_line_id,
                         old_quantity, new_quantity, reason, changed_by)
                     VALUES ($1,$2,$3,$4,$5,$6,$6,$7,$8)`,
                    [row.company_id, eski_stok_id, yeni_stok_id, row.product_bom_id, row.id, row.quantity, null, actor],
                );
            }
            return {
                guncellenen_satir: upd.rowCount,
                satir_idler: upd.rows.map((r) => r.id),
                yeni_stok_kodu: yeni.rows[0].item_code,
            };
        });
        res.json({ ok: true, ...result });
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

/** UI: malzeme değişikliği işlem geçmişi (oturum içi değil — sonuç kaydı döner) */
const degisiklikLog = [];

router.get('/malzeme-degisikligi', async (req, res) => {
    try {
        const r = await pool.query(
            `SELECT l.*, l.id AS islem_kodu, e.item_code AS old_item_code, n.item_code AS yeni_stok_kodu
             FROM bom_change_logs l
             LEFT JOIN items e ON e.id = l.old_item_id
             LEFT JOIN items n ON n.id = l.new_item_id
             ORDER BY l.changed_at DESC, l.id DESC
             ${require('../src/utils/listeSiniri').listeKuyruk(req, 'LIMIT 500')}`,
        );
        res.json(r.rows);
    } catch (err) {
        sendRouteError(res, err);
    }
});

router.get('/malzeme-degisikligi/:id', async (req, res) => {
    try {
        const r = await pool.query(
            `SELECT l.*, l.id AS islem_kodu, e.item_code AS old_item_code, n.item_code AS yeni_stok_kodu
             FROM bom_change_logs l
             LEFT JOIN items e ON e.id = l.old_item_id
             LEFT JOIN items n ON n.id = l.new_item_id
             WHERE l.id = $1`,
            [Number(req.params.id)],
        );
        if (!r.rows[0]) return res.status(404).json({ hata: 'Kayıt bulunamadı.' });
        res.json(r.rows[0]);
    } catch (err) {
        sendRouteError(res, err);
    }
});

router.post('/malzeme-degisikligi', async (req, res) => {
    try {
        const { eski_stok_id, yeni_stok_id, agac_id, description } = req.body;
        if (!eski_stok_id || !yeni_stok_id) {
            return res.status(400).json({ hata: 'eski_stok_id ve yeni_stok_id zorunlu.' });
        }
        req.url = '/malzeme-degistir';
        const result = await withTransaction(pool, async (client) => {
            const eski = await client.query('SELECT item_code FROM items WHERE id=$1', [eski_stok_id]);
            const yeni = await client.query('SELECT item_code FROM items WHERE id=$1', [yeni_stok_id]);
            if (!eski.rows[0] || !yeni.rows[0]) throw new Error('Stok bulunamadı.');
            const params = [eski_stok_id, yeni_stok_id];
            let sql = `
                UPDATE bom_lines bl
                SET component_item_id=$2
                FROM boms b
                WHERE bl.product_bom_id = b.id
                  AND bl.component_item_id=$1
                  AND COALESCE(b.is_deleted, false) = false
                  AND COALESCE(b.is_active, true) = true
                  AND COALESCE(b.bom_status, 'Aktif') IN ('Aktif', 'Onayli')`;
            if (agac_id) {
                params.push(agac_id);
                sql += ` AND bl.product_bom_id=$3`;
            }
            sql += ' RETURNING bl.id, bl.product_bom_id, bl.quantity, bl.company_id';
            const upd = await client.query(sql, params);
            const actor = req.user?.user_code || req.get?.('x-kullanici-kodu') || null;
            for (const row of upd.rows) {
                await client.query(
                    `INSERT INTO bom_change_logs
                        (company_id, old_item_id, new_item_id, affected_bom_id, affected_bom_line_id,
                         old_quantity, new_quantity, reason, changed_by)
                     VALUES ($1,$2,$3,$4,$5,$6,$6,$7,$8)`,
                    [row.company_id, eski_stok_id, yeni_stok_id, row.product_bom_id, row.id, row.quantity,
                        description || null, actor],
                );
            }
            return {
                id: degisiklikLog.length + 1,
                islem_kodu: `MD${String(degisiklikLog.length + 1).padStart(5, '0')}`,
                eski_stok_id,
                yeni_stok_id,
                old_item_code: eski.rows[0].item_code,
                yeni_stok_kodu: yeni.rows[0].item_code,
                agac_id: agac_id || null,
                guncellenen_satir: upd.rowCount,
                description: description || `${eski.rows[0].item_code} → ${yeni.rows[0].item_code}`,
                created_at: new Date().toISOString(),
            };
        });
        degisiklikLog.push(result);
        res.status(201).json(result);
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

module.exports = router;
