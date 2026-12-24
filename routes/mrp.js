const express = require('express');
const router = express.Router();
const pool = require('../db');
const {
    calculateMrp,
    mrpCalistir,
    defaultMrpParametre,
    buildMrpRapor,
} = require('../src/services/mrpService');
const { withTransaction } = require('../src/utils/withTransaction');
const { nextDocumentNo } = require('../src/utils/belgeNo');
const { nextSequenceCode } = require('../src/utils/kodUretici');
const { companyIdFromReq } = require('../src/utils/firmaScope');

function trimOrNull(v) {
    if (v === undefined || v === null) return null;
    if (typeof v === 'string') {
        const t = v.trim();
        return t === '' ? null : t;
    }
    return v;
}

function num(v) {
    if (v === null || v === undefined || v === '') return null;
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
}

/** Anlık MRP listesi (çalışma kaydetmeden) */
router.get('/', async (req, res, next) => {
    try {
        let parametre = {};
        if (req.query.parameter_set_id) {
            const set = await pool.query('SELECT * FROM mrp_parameter_sets WHERE id=$1', [Number(req.query.parameter_set_id)]);
            if (set.rows[0]) {
                parametre = {
                    ...(set.rows[0].parameters_json || {}),
                    start_date: set.rows[0].start_date || set.rows[0].parameters_json?.start_date,
                    end_date: set.rows[0].end_date || set.rows[0].parameters_json?.end_date,
                };
            }
        }
        const liste = await calculateMrp(pool, {
            isYeriId: req.query.plant_id ? Number(req.query.plant_id) : (parametre.plant_id || null),
            firmaId: req.query.company_id ? Number(req.query.company_id) : companyIdFromReq(req),
            stokId: req.query.item_id ? Number(req.query.item_id) : null,
            parametre,
        });
        res.json(liste);
    } catch (err) {
        next(err);
    }
});

/** Bağımsız ihtiyaç listesi */
router.get('/bagimsiz-ihtiyaclar', async (req, res, next) => {
    try {
        const where = ['1=1'];
        const params = [];
        if (req.query.is_active === 'true') where.push('b.is_active = TRUE');
        if (req.query.is_active === 'false') where.push('b.is_active = FALSE');
        const firmaId = companyIdFromReq(req);
        if (firmaId) {
            params.push(firmaId);
            where.push(`b.company_id = $${params.length}`);
        }
        if (req.query.item_id) {
            params.push(Number(req.query.item_id));
            where.push(`b.item_id = $${params.length}`);
        }
        if (req.query.plant_id) {
            params.push(Number(req.query.plant_id));
            where.push(`b.plant_id = $${params.length}`);
        }
        const r = await pool.query(
            `SELECT b.*, s.item_code, s.item_name, s.uom_code AS stok_birim
             FROM mrp_independent_requirements b
             JOIN items s ON s.id = b.item_id
             WHERE ${where.join(' AND ')}
             ORDER BY b.requirement_date, b.id DESC`,
            params
        );
        res.json(r.rows);
    } catch (err) {
        next(err);
    }
});

router.get('/bagimsiz-ihtiyaclar/:id', async (req, res, next) => {
    try {
        const r = await pool.query(
            `SELECT b.*, s.item_code, s.item_name
             FROM mrp_independent_requirements b
             JOIN items s ON s.id = b.item_id
             WHERE b.id = $1`,
            [req.params.id]
        );
        if (!r.rows[0]) return res.status(404).json({ hata: 'Bağımsız ihtiyaç bulunamadı.' });
        res.json(r.rows[0]);
    } catch (err) {
        next(err);
    }
});

router.post('/bagimsiz-ihtiyaclar', async (req, res, next) => {
    try {
        const item_id = num(req.body.item_id);
        const quantity = num(req.body.quantity);
        if (!item_id || !quantity || quantity <= 0) {
            return res.status(400).json({ hata: 'item_id ve miktar zorunlu.' });
        }
        const row = await withTransaction(pool, async (client) => {
            const kod = trimOrNull(req.body.requirement_no) || (await nextSequenceCode(client, 'MRP_BI'));
            const ins = await client.query(
                `INSERT INTO mrp_independent_requirements
                    (requirement_no, item_id, quantity, uom_code, requirement_date, source,
                     sales_order_id, company_id, plant_id, description, is_active)
                 VALUES ($1,$2,$3,$4,COALESCE($5::date,CURRENT_DATE),COALESCE($6,'Manuel'),
                         $7,$8,$9,$10,COALESCE($11,TRUE))
                 RETURNING *`,
                [
                    kod, item_id, quantity,
                    trimOrNull(req.body.uom_code),
                    req.body.requirement_date || null,
                    trimOrNull(req.body.source) || 'Manuel',
                    num(req.body.sales_order_id),
                    num(req.body.company_id),
                    num(req.body.plant_id),
                    trimOrNull(req.body.description),
                    typeof req.body.is_active === 'boolean' ? req.body.is_active : true,
                ]
            );
            return ins.rows[0];
        });
        res.status(201).json(row);
    } catch (err) {
        if (err.code === '23505') return res.status(409).json({ hata: 'İhtiyaç no zaten var.' });
        next(err);
    }
});

router.put('/bagimsiz-ihtiyaclar/:id', async (req, res, next) => {
    try {
        const quantity = num(req.body.quantity);
        if (!quantity || quantity <= 0) return res.status(400).json({ hata: 'miktar zorunlu.' });
        const upd = await pool.query(
            `UPDATE mrp_independent_requirements SET
                item_id = COALESCE($2, item_id),
                quantity = $3,
                uom_code = COALESCE($4, uom_code),
                requirement_date = COALESCE($5::date, requirement_date),
                source = COALESCE($6, source),
                company_id = COALESCE($7, company_id),
                plant_id = COALESCE($8, plant_id),
                description = COALESCE($9, description),
                is_active = COALESCE($10, is_active)
             WHERE id = $1 RETURNING *`,
            [
                req.params.id,
                num(req.body.item_id),
                quantity,
                trimOrNull(req.body.uom_code),
                req.body.requirement_date || null,
                trimOrNull(req.body.source),
                num(req.body.company_id),
                num(req.body.plant_id),
                trimOrNull(req.body.description),
                typeof req.body.is_active === 'boolean' ? req.body.is_active : null,
            ]
        );
        if (!upd.rows[0]) return res.status(404).json({ hata: 'Bağımsız ihtiyaç bulunamadı.' });
        res.json(upd.rows[0]);
    } catch (err) {
        next(err);
    }
});

router.delete('/bagimsiz-ihtiyaclar/:id', async (req, res, next) => {
    try {
        const r = await pool.query(
            'DELETE FROM mrp_independent_requirements WHERE id=$1 RETURNING id',
            [req.params.id]
        );
        if (!r.rows[0]) return res.status(404).json({ hata: 'Bağımsız ihtiyaç bulunamadı.' });
        res.json({ is_deleted: true, id: Number(req.params.id) });
    } catch (err) {
        next(err);
    }
});

/** Çalışma listesi */
router.get('/calismalar', async (req, res, next) => {
    try {
        const params = [];
        const where = ['1=1'];
        const firmaId = companyIdFromReq(req);
        if (firmaId) {
            params.push(firmaId);
            where.push(`company_id = $${params.length}`);
        }
        if (req.query.run_no) {
            params.push(`%${String(req.query.run_no).trim()}%`);
            where.push(`run_no ILIKE $${params.length}`);
        }
        const r = await pool.query(
            `SELECT * FROM mrp_runs WHERE ${where.join(' AND ')}
             ORDER BY CASE WHEN status = 'Tamamlandi' THEN 0 ELSE 1 END, id DESC
             ${require('../src/utils/listeSiniri').listeKuyruk(req, 'LIMIT 100')}`,
            params,
        );
        res.json(r.rows);
    } catch (err) {
        next(err);
    }
});

router.get('/calismalar/:id', async (req, res, next) => {
    try {
        const c = await pool.query('SELECT * FROM mrp_runs WHERE id=$1', [req.params.id]);
        if (!c.rows[0]) return res.status(404).json({ hata: 'MRP çalışması bulunamadı.' });
        const firmaId = companyIdFromReq(req);
        if (firmaId && Number(c.rows[0].company_id) !== Number(firmaId)) {
            return res.status(404).json({ hata: 'Kayıt bulunamadı (firma kapsamı).', kod: 'FIRMA_KAPSAM' });
        }
        const s = await pool.query(
            `SELECT ms.*, st.item_code, st.item_name, st.procurement_type,
                    ks.item_code AS kaynak_stok_kodu
             FROM mrp_results ms
             JOIN items st ON st.id = ms.item_id
             LEFT JOIN items ks ON ks.id = ms.source_item_id
             WHERE ms.run_id = $1
             ORDER BY ms.net_requirement DESC, st.item_code`,
            [req.params.id]
        );
        const msgs = await pool.query(
            `SELECT * FROM mrp_run_messages WHERE run_id=$1 ORDER BY id`,
            [req.params.id]
        ).catch(() => ({ rows: [] }));
        const row = c.rows[0];
        const parametre = defaultMrpParametre(row.parameters_json || {});
        res.json({
            ...row,
            parametre,
            messages: msgs.rows,
            sonuclar: s.rows,
        });
    } catch (err) {
        next(err);
    }
});

router.get('/calismalar/:id/sonuclar', async (req, res, next) => {
    try {
        const s = await pool.query(
            `SELECT ms.*, st.item_code, st.item_name, st.procurement_type,
                    ks.item_code AS kaynak_stok_kodu
             FROM mrp_results ms
             JOIN items st ON st.id = ms.item_id
             LEFT JOIN items ks ON ks.id = ms.source_item_id
             WHERE ms.run_id = $1
             ORDER BY ms.net_requirement DESC, st.item_code`,
            [req.params.id]
        );
        res.json(s.rows);
    } catch (err) {
        next(err);
    }
});

router.get('/calismalar/:id/mesajlar', async (req, res, next) => {
    try {
        const msgs = await pool.query(
            `SELECT * FROM mrp_run_messages WHERE run_id=$1 ORDER BY id`,
            [req.params.id]
        );
        res.json(msgs.rows);
    } catch (err) {
        next(err);
    }
});

/**
 * İzlenebilir MRP raporu (tüm stoklar: ihtiyaç, SA, iş emri, giriş/çıkış).
 * ?format=json | html (yazdır/PDF)
 */
router.get('/calismalar/:id/rapor', async (req, res, next) => {
    try {
        const rapor = await buildMrpRapor(pool, Number(req.params.id));
        const format = String(req.query.format || 'json').toLowerCase();
        if (format === 'html' || format === 'pdf') {
            res.setHeader('Content-Type', 'text/html; charset=utf-8');
            return res.send(renderMrpRaporHtml(rapor));
        }
        res.json(rapor);
    } catch (err) {
        next(err);
    }
});

function esc(s) {
    return String(s ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

function n4(v) {
    const n = Number(v);
    if (!Number.isFinite(n)) return '0';
    return n.toLocaleString('tr-TR', { maximumFractionDigits: 4 });
}

function renderMrpRaporHtml(rapor) {
    const c = rapor.calisma || {};
    const o = rapor.ozet || {};
    const ufuk = rapor.ufuk || {};
    const rows = (rapor.satirlar || []).map((r) => `<tr>
      <td class="mono">${esc(r.item_code)}</td>
      <td>${esc(r.item_name)}</td>
      <td>${esc(r.procurement_type || r.item_type || '')}</td>
      <td class="num">${n4(r.independent_demand)}</td>
      <td class="num">${n4(r.dependent_demand)}</td>
      <td class="num">${n4(r.available_stock)}</td>
      <td class="num">${n4(r.min_stock)}</td>
      <td class="num">${n4(r.max_stock)}</td>
      <td class="num">${n4(r.target_average)}</td>
      <td class="num">${n4(r.open_purchase_qty)}</td>
      <td class="num">${n4(r.planned_production)}</td>
      <td class="num">${n4(r.receipt_total)}</td>
      <td class="num">${n4(r.issue_total)}</td>
      <td class="num">${n4(r.net_requirement)}</td>
      <td class="num">${n4(r.suggested_quantity)}</td>
      <td>${esc(r.suggestion)}</td>
    </tr>`).join('');
    return `<!DOCTYPE html>
<html lang="tr"><head><meta charset="utf-8" />
<title>MRP Raporu ${esc(c.run_no || '')}</title>
<style>
  body{font-family:Segoe UI,system-ui,sans-serif;margin:24px;color:#1a1a1a}
  h1{font-size:1.25rem;margin:0 0 .25rem}
  .meta{color:#555;margin-bottom:1rem;font-size:.9rem}
  .ozet{display:flex;flex-wrap:wrap;gap:.75rem;margin:0 0 1rem}
  .ozet span{background:#f3f4f6;border:1px solid #e5e7eb;border-radius:6px;padding:.35rem .65rem;font-size:.85rem}
  table{width:100%;border-collapse:collapse;font-size:.78rem}
  th,td{border:1px solid #d1d5db;padding:.35rem .4rem;vertical-align:top}
  th{background:#f9fafb;text-align:left;position:sticky;top:0}
  .num{text-align:right;font-variant-numeric:tabular-nums}
  .mono{font-family:ui-monospace,Consolas,monospace}
  .actions{margin:0 0 1rem}
  @media print{.actions{display:none} body{margin:8px} th{position:static}}
</style></head><body>
  <div class="actions">
    <button onclick="window.print()">Yazdır / PDF</button>
  </div>
  <h1>MRP İhtiyaç Raporu — ${esc(c.run_no || '')}</h1>
  <div class="meta">
    Ufuk: ${esc(ufuk.start_date || '—')} → ${esc(ufuk.end_date || '—')}
    · Durum: ${esc(c.status || '')}
    · ${esc(c.description || '')}
  </div>
  <div class="ozet">
    <span>Satır: <b>${o.satir_sayisi || 0}</b></span>
    <span>Net&gt;0: <b>${o.net_positive_only || 0}</b></span>
    <span>SA öneri: <b>${o.satinalma_oneri || 0}</b></span>
    <span>Üretim öneri: <b>${o.uretim_oneri || 0}</b></span>
    <span>Toplam giriş: <b>${n4(o.toplam_giris)}</b></span>
    <span>Toplam çıkış: <b>${n4(o.toplam_cikis)}</b></span>
    <span>Toplam önerilen: <b>${n4(o.toplam_onerilen)}</b></span>
  </div>
  <table>
    <thead><tr>
      <th>Stok</th><th>Ad</th><th>Tedarik</th>
      <th>Bağımsız</th><th>Bağımlı</th><th>Eldeki</th>
      <th>Min</th><th>Max</th><th>Hedef ort.</th>
      <th>Açık SA</th><th>Açık IE</th>
      <th>Girişler</th><th>Çıkışlar</th>
      <th>Net</th><th>Öneri qty</th><th>Öneri</th>
    </tr></thead>
    <tbody>${rows || '<tr><td colspan="16">Satır yok</td></tr>'}</tbody>
  </table>
</body></html>`;
}

/** Varsayılan parametre şablonu (UI bootstrap) */
router.get('/parametre-varsayilan', async (_req, res) => {
    res.json(defaultMrpParametre({}));
});

function mapParametreSetRow(row) {
    if (!row) return null;
    const parametre = defaultMrpParametre({
        ...(row.parameters_json || {}),
        parameter_code: row.parameter_code || (row.parameters_json || {}).parameter_code,
        start_date: String(row.start_date || (row.parameters_json || {}).start_date || '').slice(0, 10) || null,
        end_date: String(row.end_date || (row.parameters_json || {}).end_date || '').slice(0, 10) || null,
        notes: row.notes != null ? row.notes : (row.parameters_json || {}).notes,
    });
    return {
        ...row,
        parametre,
        parameters_json: parametre,
    };
}

/** Kaydedilebilir MRP parametre setleri */
router.get('/parametreler', async (req, res, next) => {
    try {
        const where = ['1=1'];
        const params = [];
        if (req.query.is_active === 'true') where.push('is_active = TRUE');
        if (req.query.is_active === 'false') where.push('is_active = FALSE');
        if (req.query.company_id) {
            params.push(Number(req.query.company_id));
            where.push(`company_id = $${params.length}`);
        }
        const r = await pool.query(
            `SELECT * FROM mrp_parameter_sets
             WHERE ${where.join(' AND ')}
             ORDER BY parameter_code`,
            params
        );
        res.json(r.rows.map(mapParametreSetRow));
    } catch (err) {
        next(err);
    }
});

router.get('/parametreler/:id', async (req, res, next) => {
    try {
        const r = await pool.query('SELECT * FROM mrp_parameter_sets WHERE id=$1', [req.params.id]);
        if (!r.rows[0]) return res.status(404).json({ hata: 'MRP parametre seti bulunamadı.' });
        res.json(mapParametreSetRow(r.rows[0]));
    } catch (err) {
        next(err);
    }
});

router.post('/parametreler', async (req, res, next) => {
    try {
        const bodyParam = req.body.parametre && typeof req.body.parametre === 'object'
            ? req.body.parametre
            : (req.body.parameters_json && typeof req.body.parameters_json === 'object'
                ? req.body.parameters_json
                : {});
        if (req.body.start_date) bodyParam.start_date = req.body.start_date;
        if (req.body.end_date) bodyParam.end_date = req.body.end_date;
        if (req.body.notes != null) bodyParam.notes = req.body.notes;
        if (req.body.parameter_code) bodyParam.parameter_code = req.body.parameter_code;
        const parametre = defaultMrpParametre(bodyParam);
        const row = await withTransaction(pool, async (client) => {
            const kod = trimOrNull(req.body.parameter_code)
                || trimOrNull(parametre.parameter_code)
                || (await nextSequenceCode(client, 'MRP_PARAM'));
            parametre.parameter_code = kod;
            const ins = await client.query(
                `INSERT INTO mrp_parameter_sets
                    (parameter_code, description, company_id, plant_id, parameters_json,
                     start_date, end_date, notes, is_active, created_by)
                 VALUES ($1,$2,$3,$4,$5::jsonb,$6::date,$7::date,$8,COALESCE($9,TRUE),$10)
                 RETURNING *`,
                [
                    kod,
                    trimOrNull(req.body.description),
                    num(req.body.company_id) || companyIdFromReq(req),
                    num(req.body.plant_id),
                    JSON.stringify(parametre),
                    String(parametre.start_date || '').slice(0, 10) || null,
                    String(parametre.end_date || '').slice(0, 10) || null,
                    parametre.notes || null,
                    typeof req.body.is_active === 'boolean' ? req.body.is_active : true,
                    trimOrNull(req.user?.user_code) || trimOrNull(req.headers['x-kullanici-kodu']) || trimOrNull(req.body.created_by),
                ]
            );
            return ins.rows[0];
        });
        res.status(201).json(mapParametreSetRow(row));
    } catch (err) {
        if (err.code === '23505') return res.status(409).json({ hata: 'Parametre kodu zaten var.' });
        next(err);
    }
});

router.put('/parametreler/:id', async (req, res, next) => {
    try {
        const existing = await pool.query('SELECT * FROM mrp_parameter_sets WHERE id=$1', [req.params.id]);
        if (!existing.rows[0]) return res.status(404).json({ hata: 'MRP parametre seti bulunamadı.' });
        const prev = existing.rows[0];
        const bodyParam = req.body.parametre && typeof req.body.parametre === 'object'
            ? req.body.parametre
            : (req.body.parameters_json && typeof req.body.parameters_json === 'object'
                ? req.body.parameters_json
                : (prev.parameters_json || {}));
        if (req.body.start_date) bodyParam.start_date = req.body.start_date;
        if (req.body.end_date) bodyParam.end_date = req.body.end_date;
        if (req.body.notes != null) bodyParam.notes = req.body.notes;
        if (req.body.parameter_code) bodyParam.parameter_code = req.body.parameter_code;
        const parametre = defaultMrpParametre(bodyParam);
        const kod = trimOrNull(req.body.parameter_code) || prev.parameter_code;
        parametre.parameter_code = kod;
        const upd = await pool.query(
            `UPDATE mrp_parameter_sets SET
                parameter_code = $2,
                description = $3,
                company_id = $4,
                plant_id = $5,
                parameters_json = $6::jsonb,
                start_date = $7::date,
                end_date = $8::date,
                notes = $9,
                is_active = COALESCE($10, is_active),
                updated_at = CURRENT_TIMESTAMP
             WHERE id = $1
             RETURNING *`,
            [
                req.params.id,
                kod,
                trimOrNull(req.body.description),
                num(req.body.company_id) != null ? num(req.body.company_id) : prev.company_id,
                num(req.body.plant_id) != null ? num(req.body.plant_id) : prev.plant_id,
                JSON.stringify(parametre),
                String(parametre.start_date || '').slice(0, 10) || null,
                String(parametre.end_date || '').slice(0, 10) || null,
                parametre.notes || null,
                typeof req.body.is_active === 'boolean' ? req.body.is_active : null,
            ]
        );
        res.json(mapParametreSetRow(upd.rows[0]));
    } catch (err) {
        if (err.code === '23505') return res.status(409).json({ hata: 'Parametre kodu zaten var.' });
        next(err);
    }
});

router.delete('/parametreler/:id', async (req, res, next) => {
    try {
        const del = await pool.query(
            'DELETE FROM mrp_parameter_sets WHERE id=$1 RETURNING id, parameter_code',
            [req.params.id]
        );
        if (!del.rows[0]) return res.status(404).json({ hata: 'MRP parametre seti bulunamadı.' });
        res.json({ ok: true, ...del.rows[0] });
    } catch (err) {
        next(err);
    }
});

/** MRP çalıştır ve kaydet */
router.post('/calistir', async (req, res, next) => {
    try {
        let bodyParam = req.body.parametre && typeof req.body.parametre === 'object'
            ? { ...req.body.parametre }
            : {};
        let parameterSetId = num(req.body.parameter_set_id);
        let setRow = null;
        if (parameterSetId) {
            const pr = await pool.query('SELECT * FROM mrp_parameter_sets WHERE id=$1', [parameterSetId]);
            setRow = pr.rows[0] || null;
            if (!setRow) return res.status(400).json({ hata: 'Seçilen MRP parametre seti bulunamadı.' });
            bodyParam = {
                ...(setRow.parameters_json || {}),
                ...bodyParam,
                parameter_code: setRow.parameter_code,
                start_date: bodyParam.start_date || setRow.start_date,
                end_date: bodyParam.end_date || setRow.end_date,
                notes: bodyParam.notes != null ? bodyParam.notes : setRow.notes,
            };
        }
        // Üst seviye ufuk alanlarını parametreye taşı
        if (req.body.start_date) bodyParam.start_date = req.body.start_date;
        if (req.body.end_date) bodyParam.end_date = req.body.end_date;
        if (req.body.notes != null) bodyParam.notes = req.body.notes;
        const result = await withTransaction(pool, async (client) => mrpCalistir(client, {
            firmaId: num(req.body.company_id)
                || (setRow && setRow.company_id)
                || (req.headers['x-firma-id'] ? Number(req.headers['x-firma-id']) : null),
            isYeriId: num(req.body.plant_id) || (setRow && setRow.plant_id) || null,
            description: trimOrNull(req.body.description)
                || (setRow && setRow.description)
                || null,
            created_by: trimOrNull(req.user?.user_code) || trimOrNull(req.headers['x-kullanici-kodu']) || trimOrNull(req.body.created_by),
            parametre: bodyParam,
            notes: trimOrNull(req.body.notes) || (setRow && setRow.notes) || null,
            parameterSetId,
        }));
        res.status(201).json(result);
    } catch (err) {
        next(err);
    }
});

/**
 * Net ihtiyaçtan satınalma talebi
 * body: { stok_idler?, run_id?, plant_id? }
 */
router.post('/talep-olustur', async (req, res, next) => {
    try {
        const filtreIds = Array.isArray(req.body.stok_idler)
            ? req.body.stok_idler.map(Number)
            : (req.body.item_id ? [Number(req.body.item_id)] : null);
        const calismaId = num(req.body.run_id);

        let adaylar;
        if (calismaId) {
            const r = await pool.query(
                `SELECT ms.*, st.uom_code, st.item_code, st.item_name
                 FROM mrp_results ms
                 JOIN items st ON st.id = ms.item_id
                 WHERE ms.run_id = $1
                   AND ms.suggestion = 'Satınalma'
                   AND ms.net_requirement > 0
                   AND COALESCE(ms.converted_quantity, 0) < COALESCE(ms.suggested_quantity, 0)`,
                [calismaId]
            );
            adaylar = r.rows.filter((row) => !filtreIds || filtreIds.includes(Number(row.item_id)));
            if (num(req.body.result_id)) adaylar = adaylar.filter((row) => Number(row.id) === Number(req.body.result_id));
        } else {
            const liste = await calculateMrp(pool, {
                isYeriId: num(req.body.plant_id),
                firmaId: num(req.body.company_id),
            });
            adaylar = liste.filter((row) => {
                if (row.net_requirement <= 0 || row.suggestion !== 'Satınalma') return false;
                if (filtreIds && !filtreIds.includes(Number(row.item_id))) return false;
                return true;
            }).map((row) => ({
                ...row,
                suggested_quantity: row.suggested_quantity || row.net_requirement,
            }));
        }

        if (!adaylar.length) {
            return res.status(400).json({ hata: 'Satınalma önerisi olan net ihtiyaç satırı yok.' });
        }

        const talepId = await withTransaction(pool, async (client) => {
            const no = await nextDocumentNo(client, 'SATINALMA_TALEP');
            let isYeriId = num(req.body.plant_id);
            if (!isYeriId) {
                const iy = await client.query('SELECT id FROM plants ORDER BY id LIMIT 1');
                isYeriId = iy.rows[0]?.id || null;
            }
            const firmaId = num(req.body.company_id) || companyIdFromReq(req) || null;
            const t = await client.query(
                `INSERT INTO purchase_requisitions (requisition_no, plant_id, status, description, company_id)
                 VALUES ($1,$2,'Acik',$3,$4) RETURNING id`,
                [no, isYeriId, `MRP — ${adaylar.length} kalem`, firmaId]
            );
            const id = t.rows[0].id;
            for (const a of adaylar) {
                const remaining = Math.max(0, Number(a.suggested_quantity || a.net_requirement || 0) - Number(a.converted_quantity || 0));
                const requested = req.body.quantity != null && adaylar.length === 1 ? Number(req.body.quantity) : remaining;
                if (!(requested > 0) || requested - remaining > 1e-9) {
                    throw new Error('Dönüşüm miktarı kalan öneriden büyük olamaz.');
                }
                await client.query(
                    `INSERT INTO purchase_requisition_lines (requisition_id, item_id, quantity, uom_code)
                     VALUES ($1,$2,$3,$4)`,
                    [id, a.item_id, requested, a.uom_code || null]
                );
                if (a.id && calismaId) {
                    await client.query(
                        `UPDATE mrp_results SET
                            converted_quantity = COALESCE(converted_quantity, 0) + $4,
                            donusturuldu = (COALESCE(converted_quantity, 0) + $4) >= COALESCE(suggested_quantity, 0),
                            donusum_type = 'SatinAlmaTalep',
                            donusum_document_id = $2,
                            donusum_document_no = $3
                         WHERE id = $1`,
                        [a.id, id, no, requested]
                    );
                }
            }
            if (calismaId) {
                const run = await client.query('SELECT run_no FROM mrp_runs WHERE id=$1', [calismaId]);
                await client.query(
                    `UPDATE purchase_requisitions
                     SET source_document_type = 'MRP', source_document_id = $2, description = COALESCE(description, '') 
                     WHERE id = $1`,
                    [id, calismaId],
                );
                void run;
            }
            return id;
        });

        const talep = await pool.query('SELECT * FROM purchase_requisitions WHERE id=$1', [talepId]);
        const satirlar = await pool.query(
            `SELECT ts.*, s.item_code, s.item_name FROM purchase_requisition_lines ts
             JOIN items s ON s.id = ts.item_id WHERE ts.requisition_id=$1 ORDER BY ts.id`,
            [talepId]
        );
        res.status(201).json({ ...talep.rows[0], satirlar: satirlar.rows, source: 'MRP' });
    } catch (err) {
        next(err);
    }
});

/**
 * Üretim önerisinden üretim emri oluştur
 * body: { stok_idler?, run_id?, plant_id?, component_warehouse_id?, fg_warehouse_id? }
 */
router.post('/uretim-emri-olustur', async (req, res, next) => {
    try {
        const filtreIds = Array.isArray(req.body.stok_idler)
            ? req.body.stok_idler.map(Number)
            : (req.body.item_id ? [Number(req.body.item_id)] : null);
        const calismaId = num(req.body.run_id);

        let adaylar;
        if (calismaId) {
            const r = await pool.query(
                `SELECT ms.*, st.uom_code, st.item_code
                 FROM mrp_results ms
                 JOIN items st ON st.id = ms.item_id
                 WHERE ms.run_id = $1
                   AND ms.suggestion = 'Üretim emri'
                   AND ms.net_requirement > 0
                   AND COALESCE(ms.converted_quantity, 0) < COALESCE(ms.suggested_quantity, 0)`,
                [calismaId]
            );
            adaylar = r.rows.filter((row) => !filtreIds || filtreIds.includes(Number(row.item_id)));
            if (num(req.body.result_id)) adaylar = adaylar.filter((row) => Number(row.id) === Number(req.body.result_id));
        } else {
            const liste = await calculateMrp(pool, {
                isYeriId: num(req.body.plant_id),
                firmaId: num(req.body.company_id),
            });
            adaylar = liste.filter((row) => {
                if (row.net_requirement <= 0 || row.suggestion !== 'Üretim emri') return false;
                if (filtreIds && !filtreIds.includes(Number(row.item_id))) return false;
                return true;
            }).map((row) => ({
                ...row,
                suggested_quantity: row.suggested_quantity || row.net_requirement,
            }));
        }

        if (!adaylar.length) {
            return res.status(400).json({ hata: 'Üretim önerisi olan satır yok.' });
        }

        // production_orders.emirOlustur'u kullanmak için route içi tekrar yerine doğrudan SQL + bom
        const { withTransaction: wt } = require('../src/utils/withTransaction');
        const created = await wt(pool, async (client) => {
            const out = [];
            let isYeriId = num(req.body.plant_id);
            if (!isYeriId) {
                const iy = await client.query('SELECT id FROM plants ORDER BY id LIMIT 1');
                isYeriId = iy.rows[0]?.id || null;
            }
            let hmDepo = num(req.body.component_warehouse_id);
            let mamDepo = num(req.body.fg_warehouse_id);
            if (!hmDepo || !mamDepo) {
                const d = await client.query(
                    `SELECT id, warehouse_code FROM warehouses
                     WHERE ($1::int IS NULL OR plant_id = $1)
                     ORDER BY id LIMIT 10`,
                    [isYeriId]
                );
                const rows = d.rows;
                if (!hmDepo) {
                    hmDepo = rows.find((x) => /HMD|HAM/i.test(x.warehouse_code))?.id || rows[0]?.id;
                }
                if (!mamDepo) {
                    mamDepo = rows.find((x) => /MAM/i.test(x.warehouse_code))?.id || rows[rows.length - 1]?.id || rows[0]?.id;
                }
            }

            for (const a of adaylar) {
                const bom = await client.query(
                    `SELECT id FROM boms WHERE finished_good_item_id=$1 AND is_active IS DISTINCT FROM FALSE ORDER BY id LIMIT 1`,
                    [a.item_id]
                );
                const rota = await client.query(
                    `SELECT id FROM routings WHERE item_id=$1 AND is_active IS DISTINCT FROM FALSE ORDER BY id LIMIT 1`,
                    [a.item_id]
                );
                if (!bom.rows[0] || !rota.rows[0]) {
                    throw new Error(`${a.item_code || a.item_id}: ürün ağacı veya rota yok.`);
                }
                const no = await nextDocumentNo(client, 'URETIM_EMRI');
                const remaining = Math.max(0, Number(a.suggested_quantity || a.net_requirement || 0) - Number(a.converted_quantity || 0));
                const quantity = req.body.quantity != null && adaylar.length === 1 ? Number(req.body.quantity) : remaining;
                if (!(quantity > 0) || quantity - remaining > 1e-9) {
                    throw new Error('Dönüşüm miktarı kalan öneriden büyük olamaz.');
                }
                const firmaId = num(req.body.company_id) || companyIdFromReq(req) || null;
                const wipDepo = num(req.body.wip_warehouse_id) || null;
                const emir = await client.query(
                    `INSERT INTO production_orders
                        (order_no, item_id, product_bom_id, route_id, plant_id, company_id,
                         component_warehouse_id, wip_warehouse_id, fg_warehouse_id, planned_quantity, status, planned_firm,
                         description, source_document_type, source_document_id)
                     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'Acik','Planli',$11,'MRP',$12)
                     RETURNING id, order_no`,
                    [
                      no, a.item_id, bom.rows[0].id, rota.rows[0].id, isYeriId, firmaId,
                      hmDepo, wipDepo, mamDepo, quantity,
                      `MRP üretim emri ${a.item_code || a.item_id}`,
                      calismaId,
                    ]
                );
                // bileşenler BOM'dan
                const agac = await client.query('SELECT quantity FROM boms WHERE id=$1', [bom.rows[0].id]);
                const carpan = Number(quantity) / Number(agac.rows[0]?.quantity || 1);
                const sat = await client.query(
                    `SELECT component_item_id, quantity, uom_code FROM bom_lines
                     WHERE product_bom_id=$1 AND parent_line_id IS NULL`,
                    [bom.rows[0].id]
                );
                for (const s of sat.rows) {
                    await client.query(
                        `INSERT INTO production_order_components (order_id, item_id, planned_quantity, uom_code)
                         VALUES ($1,$2,$3,$4)`,
                        [emir.rows[0].id, s.component_item_id, Number(s.quantity) * carpan, s.uom_code]
                    );
                }
                if (a.id && calismaId) {
                    await client.query(
                        `UPDATE mrp_results SET
                            converted_quantity = COALESCE(converted_quantity, 0) + $4,
                            donusturuldu = (COALESCE(converted_quantity, 0) + $4) >= COALESCE(suggested_quantity, 0),
                            donusum_type = 'UretimEmri',
                            donusum_document_id = $2,
                            donusum_document_no = $3
                         WHERE id = $1`,
                        [a.id, emir.rows[0].id, emir.rows[0].order_no, quantity]
                    );
                }
                out.push(emir.rows[0]);
            }
            return out;
        });

        res.status(201).json({ olusan: created.length, emirler: created, source: 'MRP' });
    } catch (err) {
        next(err);
    }
});

router.get('/:stokId', async (req, res, next) => {
    try {
        // sayısal id değilse diğer route'lara düşmesin diye kontrol
        if (!/^\d+$/.test(String(req.params.stokId))) {
            return res.status(404).json({ hata: 'Endpoint bulunamadı.' });
        }
        const liste = await calculateMrp(pool, { stokId: Number(req.params.stokId) });
        res.json(liste[0] || null);
    } catch (err) {
        next(err);
    }
});

router.put('/calismalar/:id', (req, res) => {
  res.status(409).json({ hata: 'MRP çalışması düzeltilemez. Parametreleri değiştirip yeniden çalıştırın.' });
});

router.post('/calismalar/:id/iptal', async (req, res, next) => {
  try {
    const { belgeIptal } = require('../src/services/belgeKilitService');
    const firmaId = companyIdFromReq(req);
    const runId = Number(req.params.id);
    const sonuc = await withTransaction(pool, async (client) => {
      const c = await client.query('SELECT * FROM mrp_runs WHERE id=$1 FOR UPDATE', [runId]);
      if (!c.rows[0]) {
        const err = new Error('MRP çalışması bulunamadı.');
        err.status = 404;
        throw err;
      }
      if (firmaId && Number(c.rows[0].company_id) !== Number(firmaId)) {
        const err = new Error('Kayıt bulunamadı (firma kapsamı).');
        err.status = 404;
        err.kod = 'FIRMA_KAPSAM';
        throw err;
      }
      if (!['Taslak', 'Tamamlandi', 'Hata'].includes(String(c.rows[0].status))) {
        const err = new Error(`MRP çalışması bu durumda iptal edilemez: ${c.rows[0].status}`);
        err.status = 409;
        err.kod = 'BELGE_DURUM_GECISI';
        throw err;
      }

      const talepler = await client.query(
        `SELECT id, status FROM purchase_requisitions
         WHERE (source_document_type='MRP' AND source_document_id=$1)
            OR id IN (
              SELECT donusum_document_id FROM mrp_results
              WHERE run_id=$1 AND donusum_type='SatinAlmaTalep' AND donusum_document_id IS NOT NULL
            )`,
        [runId],
      );
      const talepIds = talepler.rows.map((r) => r.id);
      const siparisler = await client.query(
        `SELECT id, status FROM purchase_orders
         WHERE (source_document_type='MRP' AND source_document_id=$1)
            OR (cardinality($2::int[]) > 0 AND requisition_id = ANY($2::int[]))`,
        [runId, talepIds],
      );
      const emirler = await client.query(
        `SELECT id, status FROM production_orders
         WHERE (source_document_type='MRP' AND source_document_id=$1)
            OR id IN (
              SELECT donusum_document_id FROM mrp_results
              WHERE run_id=$1 AND donusum_type='UretimEmri' AND donusum_document_id IS NOT NULL
            )`,
        [runId],
      );

      for (const po of siparisler.rows) {
        if (String(po.status) === 'Iptal') continue;
        if (!['Taslak', 'Onayli'].includes(String(po.status))) {
          const err = new Error(`Teslim alınmış satınalma siparişi MRP iptaliyle geri alınamaz (durum: ${po.status}). Önce mal kabul iadesi veya sipariş kapatma gerekir.`);
          err.status = 409;
          err.kod = 'MRP_IPTAL_BAGLI';
          throw err;
        }
        await belgeIptal(client, 'purchase_orders', po.id, { req, aciklama: `MRP ${c.rows[0].run_no} iptali` });
      }
      for (const emir of emirler.rows) {
        if (String(emir.status) === 'Iptal') continue;
        if (['Uretimde', 'Kapali'].includes(String(emir.status))) {
          const err = new Error(`Üretime geçmiş üretim emri MRP iptaliyle geri alınamaz (durum: ${emir.status}).`);
          err.status = 409;
          err.kod = 'MRP_IPTAL_BAGLI';
          throw err;
        }
        await belgeIptal(client, 'production_orders', emir.id, { req, aciklama: `MRP ${c.rows[0].run_no} iptali` });
      }
      for (const talep of talepler.rows) {
        if (String(talep.status) === 'Iptal') continue;
        const acikSiparis = await client.query(
          `SELECT id, status FROM purchase_orders
           WHERE requisition_id=$1 AND COALESCE(status,'') <> 'Iptal'
           LIMIT 1`,
          [talep.id],
        );
        if (acikSiparis.rows[0]) {
          const err = new Error(`Bağlı satınalma siparişi iptal edilemedi (durum: ${acikSiparis.rows[0].status}).`);
          err.status = 409;
          err.kod = 'MRP_IPTAL_BAGLI';
          throw err;
        }
        const ipt = await client.query(
          `UPDATE purchase_requisitions SET status='Iptal'
           WHERE id=$1 AND status IN ('Acik', 'Onayli', 'SipariseDonustu') RETURNING id`,
          [talep.id],
        );
        if (!ipt.rows[0]) {
          const err = new Error(`Bağlı satınalma talebi iptal edilemez (durum: ${talep.status}).`);
          err.status = 409;
          err.kod = 'MRP_IPTAL_BAGLI';
          throw err;
        }
      }

      await client.query(
        `UPDATE mrp_results SET
            converted_quantity=0, donusturuldu=FALSE,
            donusum_type=NULL, donusum_document_id=NULL, donusum_document_no=NULL
         WHERE run_id=$1`,
        [runId],
      );
      const upd = await client.query(
        `UPDATE mrp_runs SET status='Iptal', end_ts=COALESCE(end_ts, CURRENT_TIMESTAMP) WHERE id=$1 RETURNING *`,
        [runId],
      );
      return upd.rows[0];
    });
    res.json(sonuc);
  } catch (err) {
    if (err.status) return res.status(err.status).json({ hata: err.message, kod: err.kod || err.code });
    next(err);
  }
});

module.exports = router;
