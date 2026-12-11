const express = require('express');
const router = express.Router();
const pool = require('../db');
const { withTransaction } = require('../src/utils/withTransaction');
const { nextSequenceCode } = require('../src/utils/kodUretici');
const { companyIdFromReq } = require('../src/utils/firmaScope');
const { allowedCompanyIdsForReq } = require('../src/utils/firmaYetki');
const { ensureDemoFirms } = require('../src/bootstrap/ensureDemoFirms');
const { isDemoSeedEnabled } = require('../src/bootstrap/demoSeedPolicy');
const { sendRouteError } = require('../src/middleware/errorHandler');

let healOnce = null;
function healInBackground() {
    if (!isDemoSeedEnabled()) return null;
    if (healOnce) return healOnce;
    const { ensureDemoData } = require('../src/bootstrap/ensureDemoData');
    healOnce = (async () => {
        await ensureDemoFirms(pool);
        await ensureDemoData(pool);
    })().catch((err) => {
        console.error('[heal] companies:', err.message);
        healOnce = null;
    });
    return healOnce;
}

function trimOrNull(v) {
    if (v === undefined || v === null) return null;
    if (typeof v === 'string') {
        const t = v.trim();
        return t === '' ? null : t;
    }
    return v;
}

function parseIsProfile(v) {
    if (v === true || v === 1 || v === '1' || v === 'true' || v === 'evet' || v === 'Evet') return true;
    if (v === false || v === 0 || v === '0' || v === 'false' || v === 'hayir' || v === 'Hayır') return false;
    return null;
}

router.get('/', async (req, res) => {
    try {
        // SEED_DEMO_DATA=1 ise ilk liste çağrısında demo profilleri onar (veri silmez)
        await healInBackground();
        // X-Firma-Id varsa yalnız o firma; yoksa kullanıcının yetkili firmaları
        // (yönetici / oturumsuz soft mod: tüm liste — profil seçici / org ekranı)
        const firmaId = companyIdFromReq(req);
        const allowed = await allowedCompanyIdsForReq(req, pool);
        let result;
        if (firmaId) {
            if (allowed != null && !allowed.includes(firmaId)) return res.json([]);
            result = await pool.query('SELECT * FROM companies WHERE id = $1 ORDER BY id DESC', [firmaId]);
        } else {
            result = allowed == null
                ? await pool.query('SELECT * FROM companies ORDER BY id DESC')
                : await pool.query('SELECT * FROM companies WHERE id = ANY($1::int[]) ORDER BY id DESC', [allowed]);
        }
        res.json(result.rows);
    } catch (err) {
        res.status(500).json({ hata: 'Firmaları çekerken bir pürüz çıktı.' });
    }
});

router.get('/:id', async (req, res) => {
    try {
        const result = await pool.query('SELECT * FROM companies WHERE id = $1', [req.params.id]);
        if (!result.rows[0]) return res.status(404).json({ hata: 'Firma bulunamadı.' });
        res.json(result.rows[0]);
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
        const company_name = trimOrNull(req.body.company_name);
        const company_code_in = trimOrNull(req.body.company_code);
        if (!company_name) {
            return res.status(400).json({ hata: 'company_name zorunludur. company_code boşsa numaratörden üretilir.' });
        }
        const is_profile = parseIsProfile(req.body.is_profile) === true;
        const allowed = await allowedCompanyIdsForReq(req, pool);

        const row = await withTransaction(pool, async (client) => {
            await require('../src/services/licenseService').assertCompanyLimit(client);
            const kod = company_code_in || (await nextSequenceCode(client, 'FIRMA'));
            const result = await client.query(
                `INSERT INTO companies (company_code, company_name, is_profile) VALUES ($1, $2, $3) RETURNING *`,
                [kod, company_name, is_profile]
            );
            const firma = result.rows[0];
            // Yeni firmaya güvenli üretim parametreleri (fazla üretim kapalı)
            const exists = await client.query(
              `SELECT 1 FROM production_parameters WHERE company_id=$1 AND plant_id IS NULL LIMIT 1`,
              [firma.id]
            );
            if (!exists.rows[0]) {
              await client.query(
                `INSERT INTO production_parameters (
                   company_id, plant_id,
                   allow_over_production, over_production_pct,
                   allow_under_production, under_production_pct,
                   enforce_op_sequence, require_material_consume, auto_close_on_complete,
                   description, is_active
                 ) VALUES ($1, NULL, FALSE, 0, TRUE, 0, TRUE, TRUE, TRUE,
                           'Firma oluştururken otomatik', TRUE)`,
                [firma.id]
              );
            }
            // Kısıtlı kullanıcı oluşturduğu firmayı görebilsin
            if (allowed != null && req.user?.id) {
              await client.query(
                `INSERT INTO user_company_permissions (user_id, company_id)
                 VALUES ($1,$2) ON CONFLICT DO NOTHING`,
                [req.user.id, firma.id]
              );
            }
            return firma;
        });
        res.status(201).json(row);
    } catch (err) {
        if (err.status) return res.status(err.status).json({ hata: err.message, kod: err.code || null });
        if (err.code === '23505') return res.status(409).json({ hata: 'Firma kodu zaten var.' });
        sendRouteError(res, err);
    }
});

router.put('/:id', async (req, res) => {
    try {
        const company_name = trimOrNull(req.body.company_name);
        if (!company_name) return res.status(400).json({ hata: 'company_name zorunludur.' });
        const isProfileParsed = Object.prototype.hasOwnProperty.call(req.body, 'is_profile')
            ? (parseIsProfile(req.body.is_profile) === true)
            : null;
        const result = isProfileParsed === null
            ? await pool.query(
                `UPDATE companies SET company_name = $2 WHERE id = $1 RETURNING *`,
                [req.params.id, company_name]
            )
            : await pool.query(
                `UPDATE companies SET company_name = $2, is_profile = $3 WHERE id = $1 RETURNING *`,
                [req.params.id, company_name, isProfileParsed]
            );
        if (!result.rows[0]) return res.status(404).json({ hata: 'Firma bulunamadı.' });
        res.json(result.rows[0]);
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

router.delete('/:id', async (req, res) => {
    try {
        const result = await pool.query(`DELETE FROM companies WHERE id = $1 RETURNING id`, [req.params.id]);
        if (!result.rows[0]) return res.status(404).json({ hata: 'Firma bulunamadı.' });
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
