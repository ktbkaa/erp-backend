const express = require('express');
const router = express.Router();
const pool = require('../db');
const { companyIdFromReq } = require('../src/utils/firmaScope');
const { listWarehouseBalances } = require('../src/services/stokHareketService');
const { sendRouteError } = require('../src/middleware/errorHandler');

router.get('/', async (req, res) => {
    try {
        const yalnizca = req.query.yalnizca_stokta;
        const firmaId = companyIdFromReq(req);
        const params = [];
        const where = ['1=1'];
        if (firmaId) {
            params.push(firmaId);
            where.push(`b.company_id = $${params.length}`);
        }
        if (req.query.warehouse_id) {
            params.push(Number(req.query.warehouse_id));
            where.push(`b.warehouse_id = $${params.length}`);
        }
        if (req.query.item_id) {
            params.push(Number(req.query.item_id));
            where.push(`b.item_id = $${params.length}`);
        }
        if (req.query.stock_status) {
            params.push(req.query.stock_status);
            where.push(`b.stock_status = $${params.length}`);
        }
        if (req.query.warehouse_code) {
            params.push(`%${req.query.warehouse_code}%`);
            where.push(`d.warehouse_code ILIKE $${params.length}`);
        }
        if (req.query.item_code) {
            params.push(`%${req.query.item_code}%`);
            where.push(`st.item_code ILIKE $${params.length}`);
        }
        if (req.query.item_name) {
            params.push(`%${req.query.item_name}%`);
            where.push(`st.item_name ILIKE $${params.length}`);
        }
        if (req.query.item_type) {
            params.push(req.query.item_type);
            where.push(`st.item_type = $${params.length}`);
        }
        if (req.query.lot_no) {
            params.push(`%${req.query.lot_no}%`);
            where.push(`p.lot_no ILIKE $${params.length}`);
        }
        const onlyStock = yalnizca == null || yalnizca === '1' || yalnizca === 'true' || yalnizca === 'Evet';
        if (onlyStock) where.push('b.quantity <> 0');
        const listed = await pool.query(
            `SELECT b.id, b.company_id, c.company_code, b.warehouse_id, d.warehouse_code, d.warehouse_name,
                    b.bin_id, wb.bin_code, b.item_id, st.item_code, st.item_name, st.item_type,
                    b.lot_id, p.lot_no, b.stock_status,
                    b.quantity AS bakiye, b.quantity AS fiziksel_miktar,
                    b.reserved_quantity AS rezerve,
                    (b.quantity - b.reserved_quantity) AS kullanilabilir,
                    st.safety_stock,
                    b.avg_unit_cost, b.total_cost,
                    p.expiry_date
             FROM stock_balances b
             JOIN items st ON st.id = b.item_id
             JOIN warehouses d ON d.id = b.warehouse_id
             LEFT JOIN companies c ON c.id = b.company_id
             LEFT JOIN warehouse_bins wb ON wb.id = b.bin_id
             LEFT JOIN item_lots p ON p.id = b.lot_id
             WHERE ${where.join(' AND ')}
             ORDER BY d.warehouse_code, st.item_code, b.stock_status, p.lot_no NULLS FIRST`,
            params,
        );
        res.json(listed.rows);
        return;
        const liste = await listWarehouseBalances(pool, {
            depoId: req.query.warehouse_id ? Number(req.query.warehouse_id) : null,
            stokId: req.query.item_id ? Number(req.query.item_id) : null,
            stokStatu: req.query.stock_status || null,
            firmaId: companyIdFromReq(req),
            depoKodu: req.query.warehouse_code || null,
            stokKodu: req.query.item_code || null,
            stokAdi: req.query.item_name || null,
            stokTipi: req.query.item_type || null,
            partiNo: req.query.lot_no || null,
            yalnizcaStokta: yalnizca == null || yalnizca === '1' || yalnizca === 'true' || yalnizca === 'Evet',
        });
        // Rezerve / kullanılabilir kolonları (INV-004)
        const enriched = [];
        for (const row of liste) {
            let rezerve = 0;
            try {
                const r = await pool.query(
                    `SELECT COALESCE(SUM(remaining_quantity),0)::numeric AS rezerve
                     FROM item_reservations
                     WHERE item_id=$1 AND status='Aktif'
                       AND ($2::int IS NULL OR warehouse_id IS NULL OR warehouse_id=$2)`,
                    [row.item_id, row.warehouse_id]
                );
                rezerve = Number(r.rows[0].rezerve);
            } catch (_) { /* tablo yoksa 0 */ }
            const bakiye = Number(row.bakiye);
            enriched.push({
                ...row,
                rezerve,
                kullanilabilir: bakiye - rezerve,
            });
        }
        res.json(enriched);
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

router.post('/statu-degistir', async (req, res) => {
    try {
        const body = req.body || {};
        const itemId = Number(body.item_id);
        const warehouseId = Number(body.warehouse_id);
        const quantity = Number(body.quantity);
        const fromStatus = body.from_status || body.stock_status || 'Kullanilabilir';
        const toStatus = body.to_status;
        const reason = String(body.reason_code || body.reason || '').trim();
        if (!itemId || !warehouseId || !(quantity > 0) || !toStatus) {
            return res.status(400).json({ hata: 'item_id, warehouse_id, quantity ve to_status zorunlu.' });
        }
        if (!reason) return res.status(400).json({ hata: 'Neden kodu zorunlu.' });
        const allowed = new Set(['Kullanilabilir', 'Bloke']);
        if (!allowed.has(fromStatus) || !allowed.has(toStatus) || fromStatus === toStatus) {
            return res.status(400).json({ hata: 'Yalnız Kullanilabilir ve Bloke arasında geçiş yapılabilir.' });
        }
        const { withTransaction } = require('../src/utils/withTransaction');
        const { createStockMovement } = require('../src/services/stokHareketService');
        const result = await withTransaction(pool, async (client) => {
            const kod = await client.query(
                `SELECT id FROM movement_codes WHERE movement_code='DUZ-01' AND is_active IS DISTINCT FROM FALSE ORDER BY id LIMIT 1`,
            );
            return createStockMovement(client, {
                hareketTipi: 'DUZELTME',
                depoId: warehouseId,
                belgeTipi: 'DUZELTME',
                description: `Statü değişimi ${fromStatus} → ${toStatus} (${reason})`,
                hareketKoduId: kod.rows[0]?.id || null,
                firmaId: companyIdFromReq(req),
                satirlar: [
                    {
                        item_id: itemId,
                        quantity,
                        direction: -1,
                        lot_id: body.lot_id || null,
                        bin_id: body.bin_id || null,
                        stock_status: fromStatus,
                        statu_cikis_izin: true,
                    },
                    {
                        item_id: itemId,
                        quantity,
                        direction: 1,
                        lot_id: body.lot_id || null,
                        bin_id: body.bin_id || null,
                        stock_status: toStatus,
                    },
                ],
            });
        });
        res.json({ ok: true, hareket: result.hareket, satirlar: result.satirlar, reason_code: reason });
    } catch (err) {
        sendRouteError(res, err);
    }
});

module.exports = router;
