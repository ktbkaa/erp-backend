const express = require('express');
const router = express.Router();
const pool = require('../db');
const { sinir, baslik } = require('../src/utils/listeSiniri');
const { companyIdFromReq } = require('../src/utils/firmaScope');
const { withTransaction } = require('../src/utils/withTransaction');
const { canRewriteLines } = require('../src/utils/lineGuard');
const { nextDocumentNo } = require('../src/utils/belgeNo');
const { sendRouteError } = require('../src/middleware/errorHandler');
const { assertPutDurumSabit } = require('../src/utils/putDurum');

async function getShipment(id) {
    const s = await pool.query(
        `
        SELECT se.*, c.partner_code, c.partner_name, sp.order_no,
               d.warehouse_code, d.warehouse_name, hk.movement_code, hk.movement_name
        FROM shipment_orders se
        JOIN partners c ON c.id = se.partner_id
        JOIN sales_orders sp ON sp.id = se.sales_order_id
        JOIN warehouses d ON d.id = se.warehouse_id
        LEFT JOIN movement_codes hk ON hk.id = se.movement_code_id
        WHERE se.id = $1
        `,
        [id]
    );
    if (!s.rows[0]) return null;
    const satirlar = await pool.query(
        `
        SELECT ss.*, st.item_code, st.item_name
        FROM shipment_order_lines ss
        JOIN items st ON st.id = ss.item_id
        WHERE ss.ship_id = $1
        ORDER BY ss.line_no, ss.id
        `,
        [id]
    );
    return { ...s.rows[0], satirlar: satirlar.rows, kalemler: satirlar.rows };
}

router.get('/', async (req, res) => {
    try {
        const liste = await (() => { const firmaId = companyIdFromReq(req); const params = []; let sql = 'SELECT id, COUNT(*) OVER() AS _toplam FROM shipment_orders'; if (firmaId) { params.push(firmaId); sql += ' WHERE company_id = $' + params.length; } sql += ' ORDER BY id DESC' + sinir(req).tail; return pool.query(sql, params); })();
        const result = [];
        for (const r of liste.rows) result.push(await getShipment(r.id));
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

router.get('/:id', async (req, res) => {
    try {
        const row = await getShipment(req.params.id);
        if (!row) return res.status(404).json({ hata: 'Sevk emri bulunamadı.' });
        const { companyIdFromReq, assertCompanyRecord } = require('../src/utils/firmaScope');
        const firmaId = companyIdFromReq(req);
        if (firmaId && !(await assertCompanyRecord(require('../db'), 'shipment_orders', row.id, firmaId))) {
            return res.status(404).json({ hata: 'Sevk emri bulunamadı (firma kapsamı).' });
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

router.post('/', async (req, res) => {
    try {
        const {
            sales_order_id, warehouse_id, ship_date, ship_to_address, ship_city, ship_district,
            ship_country, ship_postal_code, description, movement_code_id, status,
        } = req.body;
        let satirlar = req.body.satirlar || req.body.kalemler;

        if (!sales_order_id || !warehouse_id) {
            return res.status(400).json({ hata: 'sales_order_id ve warehouse_id zorunlu.' });
        }

        const id = await withTransaction(pool, async (client) => {
            const sip = await client.query(
                `SELECT s.*, c.partner_code, c.partner_name,
                        c.bill_address_1, c.address, c.province, c.district, c.country, c.postal_code
                 FROM sales_orders s JOIN partners c ON c.id = s.partner_id WHERE s.id=$1`,
                [sales_order_id]
            );
            if (!sip.rows[0]) throw new Error('Satış siparişi bulunamadı.');
            const siparis = sip.rows[0];

            if (!Array.isArray(satirlar) || !satirlar.length) {
                const kalemler = await client.query(
                    `SELECT * FROM sales_order_lines WHERE sales_order_id=$1 ORDER BY id`,
                    [sales_order_id]
                );
                satirlar = kalemler.rows.map((k, i) => ({
                    line_no: i + 1,
                    item_id: k.item_id,
                    sales_order_line_id: k.id,
                    quantity: k.quantity,
                    uom_code: k.stock_uom || k.uom_code,
                })).filter((x) => x.item_id);
                if (!satirlar.length) throw new Error('Siparişte item_id’li kalem yok.');
            }

            const no = await nextDocumentNo(client, 'SEVK_EMRI');
            let hk = movement_code_id || null;
            if (!hk) {
                const d = await client.query(
                    `SELECT id FROM movement_codes WHERE document_type='SevkEmri' AND is_active ORDER BY id LIMIT 1`
                );
                hk = d.rows[0]?.id || null;
            }

            const firmaId = req.body.company_id || siparis.company_id || companyIdFromReq(req) || null;
            const baslik = await client.query(
                `
                INSERT INTO shipment_orders
                    (shipment_no, sales_order_id, partner_id, warehouse_id, ship_date, ship_to_address,
                     ship_city, ship_district, ship_country, ship_postal_code, status, movement_code_id, description,
                     company_id, plant_id, public_note, project_code, region)
                VALUES ($1,$2,$3,$4,COALESCE($5::date,CURRENT_DATE),$6,$7,$8,$9,$10,
                        COALESCE($11,'Taslak'),$12,$13,$14,$15,$16,$17,$18)
                RETURNING id
                `,
                [
                    no, sales_order_id, siparis.partner_id, warehouse_id, ship_date || null,
                    ship_to_address || siparis.ship_to_address || siparis.bill_address_1 || siparis.address,
                    ship_city || siparis.province, ship_district || siparis.district,
                    ship_country || siparis.country || 'TR', ship_postal_code || siparis.postal_code,
                    status || 'Taslak', hk, description || `Sipariş ${siparis.order_no}`,
                    firmaId, req.body.plant_id || siparis.plant_id || null,
                    req.body.public_note || null, req.body.project_code || siparis.project_code || null,
                    req.body.region || null,
                ]
            );
            const sid = baslik.rows[0].id;
            for (const s of satirlar) {
                if (!s.item_id || !s.quantity) throw new Error('Satırda item_id ve miktar zorunlu.');
                await client.query(
                    `
                    INSERT INTO shipment_order_lines
                        (ship_id, line_no, item_id, sales_order_line_id, quantity, uom_code)
                    VALUES ($1,$2,$3,$4,$5,$6)
                    `,
                    [sid, s.line_no || 1, s.item_id, s.sales_order_line_id || null, s.quantity, s.uom_code || null]
                );
            }
            const telefon = req.body.driver_mobile || req.body.driver_phone || null;
            await client.query(
                `UPDATE shipment_orders SET
                   driver_name = COALESCE($2, driver_name),
                   driver_last_name = COALESCE($3, driver_last_name),
                   driver_national_id = COALESCE($4, driver_national_id),
                   driver_phone = COALESCE($5, driver_phone),
                   driver_mobile = COALESCE($5, driver_mobile),
                   vehicle_plate = COALESCE($6, vehicle_plate),
                   carrier_title = COALESCE($7, carrier_title),
                   carrier_tax_id = COALESCE($8, carrier_tax_id)
                 WHERE id=$1`,
                [
                    sid, req.body.driver_name || null, req.body.driver_last_name || null,
                    req.body.driver_national_id || null, telefon,
                    req.body.vehicle_plate || null, req.body.carrier_title || null, req.body.carrier_tax_id || null,
                ],
            );
            return sid;
        });
        res.status(201).json(await getShipment(id));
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
        const {
            warehouse_id, ship_date, ship_to_address, ship_city, ship_district, ship_country,
            ship_postal_code, description, movement_code_id, status,
        } = req.body;
        const raw = req.body.satirlar || req.body.kalemler;
        const allowed = ['Taslak', 'Onayli', 'IrsaliyeDonustu', 'Iptal', 'Kapali'];
        if (status && !allowed.includes(status)) return res.status(400).json({ hata: 'Geçersiz durum.' });

        const id = await withTransaction(pool, async (client) => {
            const mevcut = await client.query('SELECT id, status FROM shipment_orders WHERE id=$1 FOR UPDATE', [req.params.id]);
            if (!mevcut.rows[0]) {
                const e = new Error('Sevk emri bulunamadı.');
                e.status = 404;
                throw e;
            }
            assertPutDurumSabit(mevcut.rows[0].status, req.body);
            await client.query(
                `
                UPDATE shipment_orders SET
                    warehouse_id = COALESCE($2, warehouse_id),
                    ship_date = COALESCE($3::date, ship_date),
                    ship_to_address = COALESCE($4, ship_to_address),
                    ship_city = COALESCE($5, ship_city),
                    ship_district = COALESCE($6, ship_district),
                    ship_country = COALESCE($7, ship_country),
                    ship_postal_code = COALESCE($8, ship_postal_code),
                    status = COALESCE($9, status),
                    movement_code_id = COALESCE($10, movement_code_id),
                    description = COALESCE($11, description),
                    plant_id = COALESCE($12, plant_id),
                    public_note = COALESCE($13, public_note),
                    project_code = COALESCE($14, project_code),
                    region = COALESCE($15, region)
                WHERE id=$1
                `,
                [
                    req.params.id, warehouse_id || null, ship_date || null, ship_to_address ?? null,
                    ship_city ?? null, ship_district ?? null, ship_country ?? null, ship_postal_code ?? null,
                    null, movement_code_id || null, description ?? null,
                    req.body.plant_id || null, req.body.public_note ?? null,
                    req.body.project_code ?? null,                     req.body.region ?? null,
                ]
            );
            const telefon = req.body.driver_mobile || req.body.driver_phone || null;
            await client.query(
                `UPDATE shipment_orders SET
                   driver_name = COALESCE($2, driver_name),
                   driver_last_name = COALESCE($3, driver_last_name),
                   driver_national_id = COALESCE($4, driver_national_id),
                   driver_phone = COALESCE($5, driver_phone),
                   driver_mobile = COALESCE($5, driver_mobile),
                   vehicle_plate = COALESCE($6, vehicle_plate),
                   carrier_title = COALESCE($7, carrier_title),
                   carrier_tax_id = COALESCE($8, carrier_tax_id)
                 WHERE id=$1`,
                [
                    req.params.id, req.body.driver_name || null, req.body.driver_last_name || null,
                    req.body.driver_national_id || null, telefon,
                    req.body.vehicle_plate || null, req.body.carrier_title || null, req.body.carrier_tax_id || null,
                ],
            );
            if (Array.isArray(raw) && await canRewriteLines(client, {
                lineTable: 'shipment_order_lines', fkCol: 'ship_id', docId: Number(req.params.id),
                submitted: raw, orderBy: 'line_no, id', label: 'Sevk emrinin',
            })) {
                await client.query('DELETE FROM shipment_order_lines WHERE ship_id=$1', [req.params.id]);
                for (const s of raw) {
                    if (!s.item_id || !s.quantity) continue;
                    await client.query(
                        `
                        INSERT INTO shipment_order_lines
                            (ship_id, line_no, item_id, sales_order_line_id, quantity, uom_code)
                        VALUES ($1,$2,$3,$4,$5,$6)
                        `,
                        [req.params.id, s.line_no || 1, s.item_id, s.sales_order_line_id || null, s.quantity, s.uom_code || null]
                    );
                }
            }
            return Number(req.params.id);
        });
        res.json(await getShipment(id));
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

router.post('/:id/onayla', async (req, res) => {
    try {
        const r = await pool.query(
            `UPDATE shipment_orders SET status='Onayli'
             WHERE id=$1 AND COALESCE(status,'Taslak')='Taslak'
             RETURNING id`,
            [req.params.id],
        );
        if (!r.rows[0]) {
            const cur = await pool.query(`SELECT status FROM shipment_orders WHERE id=$1`, [req.params.id]);
            if (!cur.rows[0]) return res.status(404).json({ hata: 'Sevk emri bulunamadı.' });
            return res.status(409).json({ hata: `Sevk emri onaylanamaz (durum: ${cur.rows[0].status}).`, kod: 'SEVK_ONAY_YOK' });
        }
        res.json(await getShipment(r.rows[0].id));
    } catch (err) {
        sendRouteError(res, err);
    }
});

router.post('/:id/iptal', async (req, res) => {
    try {
        const r = await pool.query(
            `UPDATE shipment_orders SET status='Iptal'
             WHERE id=$1 AND COALESCE(status,'Taslak') IN ('Taslak','Onayli')
             RETURNING id`,
            [req.params.id],
        );
        if (!r.rows[0]) {
            const cur = await pool.query(`SELECT status FROM shipment_orders WHERE id=$1`, [req.params.id]);
            if (!cur.rows[0]) return res.status(404).json({ hata: 'Sevk emri bulunamadı.' });
            return res.status(409).json({ hata: `Sevk emri iptal edilemez (durum: ${cur.rows[0].status}).`, kod: 'SEVK_IPTAL_YOK' });
        }
        res.json(await getShipment(r.rows[0].id));
    } catch (err) {
        sendRouteError(res, err);
    }
});

router.post('/:id/irsaliye-olustur', (req, res, next) => {
    req.body = { ...(req.body || {}), shipment_order_id: Number(req.params.id) };
    req.url = '/sevk-emrinden';
    require('./delivery_notes')(req, res, next);
});

router.delete('/:id', async (req, res) => {
    try {
        const r = await pool.query('DELETE FROM shipment_orders WHERE id=$1 RETURNING id', [req.params.id]);
        if (!r.rows[0]) return res.status(404).json({ hata: 'Sevk emri bulunamadı.' });
        res.json({ is_deleted: true, id: Number(req.params.id) });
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
module.exports.getShipment = getShipment;
