const express = require('express');
const router = express.Router();
const pool = require('../db');
const { sinir, baslik } = require('../src/utils/listeSiniri');
const { withTransaction } = require('../src/utils/withTransaction');
const { sendRouteError } = require('../src/middleware/errorHandler');
const {
    nextSequenceCode,
    partnerTypeFromSeriesCode,
    isPartnerSupplier,
    isPartnerCustomer,
} = require('../src/utils/kodUretici');

function trimOrNull(v) {
    if (v === undefined || v === null) return null;
    if (typeof v === 'string') {
        const t = v.trim();
        return t === '' ? null : t;
    }
    return v;
}

function nonempty(v) {
    return trimOrNull(v) !== null;
}

async function assertLookup(client, table, id, label) {
    if (id === undefined || id === null || id === '') return null;
    const n = Number(id);
    if (!Number.isFinite(n)) {
        const err = new Error(`${label}: geçersiz kimlik.`);
        err.status = 400;
        err.alan = label;
        throw err;
    }
    const r = await client.query(`SELECT id FROM ${table} WHERE id = $1`, [n]);
    if (!r.rows[0]) {
        const err = new Error(`${label}: kayıt bulunamadı (${n}).`);
        err.status = 400;
        err.alan = label;
        throw err;
    }
    return n;
}

function rowHasContent(row, keys) {
    return keys.some((k) => {
        const v = row[k];
        if (typeof v === 'boolean') return v;
        return nonempty(v);
    });
}

async function replaceChildRows(client, cariId, table, rows, insertSql, mapRow) {
    await client.query(`DELETE FROM ${table} WHERE partner_id = $1`, [cariId]);
    if (!Array.isArray(rows)) return;
    let sira = 0;
    for (const raw of rows) {
        const mapped = mapRow(raw, ++sira);
        if (!mapped) continue;
        await client.query(insertSql, mapped);
    }
}

async function getPartner(id) {
    const c = await pool.query(
        `
        SELECT c.*,
               i.plant_code, i.plant_name,
               f.company_code, f.company_name
        FROM partners c
        LEFT JOIN plants i ON i.id = c.plant_id
        LEFT JOIN companies f ON f.id = c.company_id
        WHERE c.id = $1
        `,
        [id]
    );
    if (!c.rows[0]) return null;
    const [detaylar, banks, sevkler, languages, firmaParams] = await Promise.all([
        pool.query('SELECT * FROM partner_details WHERE partner_id = $1 ORDER BY id', [id]),
        pool.query('SELECT * FROM partner_bank_accounts WHERE partner_id = $1 ORDER BY line_no, id', [id]),
        pool.query('SELECT * FROM partner_ship_to_addresses WHERE partner_id = $1 ORDER BY line_no, id', [id]),
        pool.query('SELECT * FROM partner_languages WHERE partner_id = $1 ORDER BY id', [id]),
        pool.query(
            `SELECT p.*, f.company_code, f.company_name
             FROM partner_company_params p
             JOIN companies f ON f.id = p.company_id
             WHERE p.partner_id = $1 ORDER BY p.id`,
            [id]
        ),
    ]);
    const row = c.rows[0];
    const flat = flattenPartnerSlots(row);
    return {
        ...row,
        ...flat,
        tedarikci_mi: isPartnerSupplier(row.partner_type),
        musteri_mi: isPartnerCustomer(row.partner_type),
        partner_details: detaylar.rows,
        banka_bilgileri: banks.rows,
        sevk_adresleri: sevkler.rows,
        dil_tanimlari: languages.rows,
        firma_parametreleri: firmaParams.rows,
    };
}

/** category_slots / extra_fields JSON → form alanları */
function flattenPartnerSlots(row) {
    const cats = row.category_slots && typeof row.category_slots === 'object' ? row.category_slots : {};
    const extras = row.extra_fields && typeof row.extra_fields === 'object' ? row.extra_fields : {};
    const out = {};
    for (let i = 1; i <= 30; i += 1) {
        const ck = `category_${String(i).padStart(2, '0')}`;
        const ek = `ek_alan_${String(i).padStart(2, '0')}`;
        out[ck] = cats[ck] || null;
        out[ek] = extras[ek] || null;
    }
    return out;
}

function collectPartnerSlots(body) {
    const cats = {};
    const extras = {};
    for (let i = 1; i <= 30; i += 1) {
        const ck = `category_${String(i).padStart(2, '0')}`;
        const ek = `ek_alan_${String(i).padStart(2, '0')}`;
        const cv = trimOrNull(body[ck]);
        const ev = trimOrNull(body[ek]);
        if (cv) cats[ck] = cv;
        if (ev) extras[ek] = ev;
    }
    // Doğrudan JSON gelirse birleştir
    if (body.category_slots && typeof body.category_slots === 'object') {
        Object.assign(cats, body.category_slots);
    }
    if (body.extra_fields && typeof body.extra_fields === 'object') {
        Object.assign(extras, body.extra_fields);
    }
    return { category_slots: cats, extra_fields: extras };
}

function validateCreate(body) {
    const hatalar = [];
    const partner_name = trimOrNull(body.partner_name);
    const partner_type = trimOrNull(body.partner_type);
    if (!partner_name) hatalar.push({ alan: 'partner_name', hata: 'Cari adı zorunludur.' });
    if (!partner_type) hatalar.push({ alan: 'partner_type', hata: 'Cari tipi zorunludur.' });
    else if (!['Musteri', 'Tedarikci', 'HerIkisi'].includes(partner_type)) {
        hatalar.push({ alan: 'partner_type', hata: "partner_type 'Musteri', 'Tedarikci' veya 'HerIkisi' olmalı." });
    }
    return { hatalar, partner_name, partner_type, partner_code: trimOrNull(body.partner_code) };
}

async function saveChildren(client, cariId, body) {
    if (Array.isArray(body.partner_details)) {
        await replaceChildRows(
            client,
            cariId,
            'partner_details',
            body.partner_details,
            `INSERT INTO partner_details (partner_id, address, billing_address, authorized_person, authorized_phone)
             VALUES ($1,$2,$3,$4,$5)`,
            (d) => {
                if (!rowHasContent(d, ['address', 'billing_address', 'authorized_person', 'authorized_phone'])) return null;
                return [
                    cariId,
                    trimOrNull(d.address),
                    trimOrNull(d.billing_address),
                    trimOrNull(d.authorized_person),
                    trimOrNull(d.authorized_phone),
                ];
            }
        );
    }

    if (Array.isArray(body.banka_bilgileri)) {
        await replaceChildRows(
            client,
            cariId,
            'partner_bank_accounts',
            body.banka_bilgileri,
            `INSERT INTO partner_bank_accounts (
                partner_id, line_no, iban, bank_code, bank_name, swift_no, currency_code, is_inactive,
                branch_code, branch_name, account_no, correspondent_account_no, description
             ) VALUES ($1,$2,$3,$4,$5,$6,$7,COALESCE($8,FALSE),$9,$10,$11,$12,$13)`,
            (d, sira) => {
                if (!rowHasContent(d, ['iban', 'bank_code', 'bank_name', 'account_no', 'swift_no'])) return null;
                return [
                    cariId, sira,
                    trimOrNull(d.iban), trimOrNull(d.bank_code), trimOrNull(d.bank_name),
                    trimOrNull(d.swift_no), trimOrNull(d.currency_code) || 'TRY',
                    Boolean(d.is_inactive),
                    trimOrNull(d.branch_code), trimOrNull(d.branch_name),
                    trimOrNull(d.account_no), trimOrNull(d.correspondent_account_no),
                    trimOrNull(d.description),
                ];
            }
        );
    }

    if (Array.isArray(body.sevk_adresleri)) {
        await replaceChildRows(
            client,
            cariId,
            'partner_ship_to_addresses',
            body.sevk_adresleri,
            `INSERT INTO partner_ship_to_addresses (
                partner_id, line_no, address_name, address_line_1, address_line_2, address_line_3,
                country, province, district, postal_code, phone, authorized_person, is_default, is_inactive
             ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,COALESCE($13,FALSE),COALESCE($14,FALSE))`,
            (d, sira) => {
                if (!rowHasContent(d, ['address_name', 'address_line_1', 'address_line_2', 'province', 'district', 'authorized_person'])) return null;
                return [
                    cariId, sira,
                    trimOrNull(d.address_name), trimOrNull(d.address_line_1), trimOrNull(d.address_line_2), trimOrNull(d.address_line_3),
                    trimOrNull(d.country), trimOrNull(d.province), trimOrNull(d.district), trimOrNull(d.postal_code),
                    trimOrNull(d.phone), trimOrNull(d.authorized_person),
                    Boolean(d.is_default), Boolean(d.is_inactive),
                ];
            }
        );
    }

    if (Array.isArray(body.dil_tanimlari)) {
        await replaceChildRows(
            client,
            cariId,
            'partner_languages',
            body.dil_tanimlari,
            `INSERT INTO partner_languages (
                partner_id, language_code, language_name, partner_name, description, is_default
             ) VALUES ($1,$2,$3,$4,$5,COALESCE($6,FALSE))`,
            (d) => {
                if (!nonempty(d.language_code)) return null;
                return [
                    cariId,
                    trimOrNull(d.language_code),
                    trimOrNull(d.language_name),
                    trimOrNull(d.partner_name),
                    trimOrNull(d.description),
                    Boolean(d.is_default),
                ];
            }
        );
    }

    if (Array.isArray(body.firma_parametreleri)) {
        await client.query('DELETE FROM partner_company_params WHERE partner_id = $1', [cariId]);
        const seen = new Set();
        for (const d of body.firma_parametreleri) {
            if (d && d.is_active === false) continue;
            const firmaId = await assertLookup(client, 'companies', d.company_id, 'company_id');
            if (!firmaId || seen.has(firmaId)) continue;
            seen.add(firmaId);
            const plantId = d.plant_id ? await assertLookup(client, 'plants', d.plant_id, 'plant_id') : null;
            await client.query(
                `INSERT INTO partner_company_params (
                    partner_id, company_id, plant_id, is_active,
                    gl_account_code, currency_code, partner_type,
                    risk_group_code, include_in_cash_flow, include_in_revaluation,
                    payment_due_days, credit_limit
                 ) VALUES ($1,$2,$3,COALESCE($4,TRUE),$5,$6,$7,$8,COALESCE($9,TRUE),COALESCE($10,FALSE),$11,$12)
                 ON CONFLICT (partner_id, company_id) DO UPDATE SET
                    plant_id = EXCLUDED.plant_id,
                    is_active = EXCLUDED.is_active,
                    gl_account_code = EXCLUDED.gl_account_code,
                    currency_code = EXCLUDED.currency_code,
                    partner_type = EXCLUDED.partner_type,
                    risk_group_code = EXCLUDED.risk_group_code,
                    include_in_cash_flow = EXCLUDED.include_in_cash_flow,
                    include_in_revaluation = EXCLUDED.include_in_revaluation,
                    payment_due_days = EXCLUDED.payment_due_days,
                    credit_limit = EXCLUDED.credit_limit`,
                [
                    cariId,
                    firmaId,
                    plantId,
                    d.is_active === false ? false : true,
                    trimOrNull(d.gl_account_code),
                    trimOrNull(d.currency_code) || 'TRY',
                    trimOrNull(d.partner_type),
                    trimOrNull(d.risk_group_code),
                    typeof d.include_in_cash_flow === 'boolean' ? d.include_in_cash_flow : true,
                    Boolean(d.include_in_revaluation),
                    d.payment_due_days != null && d.payment_due_days !== '' ? Number(d.payment_due_days) : null,
                    d.credit_limit != null && d.credit_limit !== '' ? Number(d.credit_limit) : null,
                ]
            );
        }
    }
}

function syncInvoice(m) {
    if (!nonempty(m.bill_address_1) && nonempty(m.billing_address)) m.bill_address_1 = m.billing_address;
    if (!nonempty(m.billing_address) && nonempty(m.bill_address_1)) m.billing_address = m.bill_address_1;
    return m;
}

router.get('/', async (req, res) => {
    try {
        const { tur, is_active, is_subcontractor } = req.query;
        const { companyIdFromReq, andPartnerCompany } = require('../src/utils/firmaScope');
        const where = [];
        const params = [];

        if (tur === 'Musteri') where.push(`partner_type IN ('Musteri', 'HerIkisi')`);
        else if (tur === 'Tedarikci') where.push(`partner_type IN ('Tedarikci', 'HerIkisi')`);
        else if (tur === 'MusteriOnly') where.push(`partner_type = 'Musteri'`);
        else if (tur === 'TedarikciOnly') where.push(`partner_type = 'Tedarikci'`);
        else if (tur === 'HerIkisi') where.push(`partner_type = 'HerIkisi'`);

        if (is_active === 'true') where.push('is_active = TRUE');
        if (is_active === 'false') where.push('is_active = FALSE');
        if (is_subcontractor === 'true') where.push('is_subcontractor = TRUE');
        if (is_subcontractor === 'false') where.push('is_subcontractor = FALSE');

        const companyClause = andPartnerCompany('partners', companyIdFromReq(req), params);
        if (companyClause) where.push(companyClause.replace(/^\s*AND\s+/i, ''));

        const liste = await pool.query(
            `
            SELECT id, COUNT(*) OVER() AS _toplam FROM partners
            ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
            ORDER BY id DESC${sinir(req).tail}
            `,
            params
        );
        const result = [];
        for (const r of liste.rows) result.push(await getPartner(r.id));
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
        const { companyIdFromReq, assertPartnerCompanyRecord } = require('../src/utils/firmaScope');
        const firmaId = companyIdFromReq(req);
        if (firmaId) {
            const ok = await assertPartnerCompanyRecord(pool, req.params.id, firmaId);
            if (!ok) return res.status(404).json({ hata: 'Cari bulunamadı.' });
        }
        const cari = await getPartner(req.params.id);
        if (!cari) return res.status(404).json({ hata: 'Cari bulunamadı.' });
        res.json(cari);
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

/** GET /partners/:id/ekstre — cari borç/credit ekstresi (FIN-005) */
router.get('/:id/ekstre', async (req, res) => {
    try {
        const { partnerStatement } = require('../src/services/cariHareketService');
        const cari = await getPartner(req.params.id);
        if (!cari) return res.status(404).json({ hata: 'Cari bulunamadı.' });
        const ekstre = await partnerStatement(pool, Number(req.params.id), {
            baslangic: req.query.baslangic || null,
            bitis: req.query.bitis || null,
        });
        const payload = {
            cari: { id: cari.id, partner_code: cari.partner_code, partner_name: cari.partner_name },
            baslangic: req.query.baslangic || null,
            bitis: req.query.bitis || null,
            ...ekstre,
        };
        const format = String(req.query.format || 'json').toLowerCase();
        if (format === 'html' || format === 'pdf') {
            res.setHeader('Content-Type', 'text/html; charset=utf-8');
            return res.send(renderPartnerStatementHtml(payload));
        }
        res.json(payload);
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

function escHtml(s) {
    return String(s ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

function renderPartnerStatementHtml(payload) {
    const c = payload.cari || {};
    const rows = (payload.hareketler || []).map((h) => `<tr>
      <td class="mono">${escHtml(h.movement_no)}</td>
      <td>${escHtml(h.movement_date)}</td>
      <td>${escHtml(h.direction)}</td>
      <td class="num">${escHtml(h.amount)}</td>
      <td>${escHtml(h.currency_code || '')}</td>
      <td>${escHtml(h.document_type || '')}</td>
      <td>${escHtml(h.description || '')}</td>
    </tr>`).join('');
    return `<!DOCTYPE html><html lang="tr"><head><meta charset="utf-8"/>
<title>Cari Ekstre ${escHtml(c.partner_code || '')}</title>
<style>
body{font-family:Segoe UI,system-ui,sans-serif;margin:24px;color:#111}
h1{font-size:1.2rem;margin:0 0 .35rem}
.meta{color:#555;margin-bottom:1rem;font-size:.9rem}
.ozet span{display:inline-block;margin-right:.75rem;background:#f3f4f6;border:1px solid #e5e7eb;border-radius:6px;padding:.3rem .55rem;font-size:.85rem}
table{width:100%;border-collapse:collapse;font-size:.8rem;margin-top:1rem}
th,td{border:1px solid #d1d5db;padding:.35rem .4rem}
th{background:#f9fafb;text-align:left}
.num{text-align:right;font-variant-numeric:tabular-nums}
.mono{font-family:ui-monospace,Consolas,monospace}
@media print{.noprint{display:none}}
</style></head><body>
<div class="noprint"><button onclick="window.print()">Yazdır / PDF</button></div>
<h1>Cari Ekstre — ${escHtml(c.partner_code || '')} ${escHtml(c.partner_name || '')}</h1>
<div class="meta">Tarih: ${escHtml(payload.baslangic || '…')} → ${escHtml(payload.bitis || '…')}</div>
<div class="ozet">
  <span>Borç: <b>${escHtml(payload.debit)}</b></span>
  <span>Alacak: <b>${escHtml(payload.credit)}</b></span>
  <span>Bakiye: <b>${escHtml(payload.bakiye)}</b></span>
</div>
<table><thead><tr>
  <th>No</th><th>Tarih</th><th>Yön</th><th>Tutar</th><th>PB</th><th>Belge</th><th>Açıklama</th>
</tr></thead><tbody>${rows || '<tr><td colspan="7">Hareket yok</td></tr>'}</tbody></table>
</body></html>`;
}

/** GET /partners/:id/skor — tedarikçi değerlendirme (PUR-008) */
router.get('/:id/skor', async (req, res) => {
    try {
        const r = await pool.query(
            `SELECT * FROM supplier_evaluations WHERE partner_id=$1 ORDER BY id DESC`,
            [req.params.id]
        );
        res.json(r.rows);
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
        const { hatalar, partner_name, partner_type, partner_code } = validateCreate(req.body);
        if (hatalar.length) {
            return res.status(400).json({ hata: hatalar[0].hata, hatalar });
        }

        const m = syncInvoice({ ...req.body, partner_name, partner_type });
        const { companyIdFromReq } = require('../src/utils/firmaScope');
        if (m.company_id == null || m.company_id === '') {
            m.company_id = companyIdFromReq(req);
        }

        const id = await withTransaction(pool, async (client) => {
            const isYeriId = await assertLookup(client, 'plants', m.plant_id, 'İş yeri');
            const firmaId = await assertLookup(client, 'companies', m.company_id, 'Firma');
            const kod = partner_code || (await nextSequenceCode(client, partnerTypeFromSeriesCode(partner_type)));

            const cariSonuc = await client.query(
                `
                INSERT INTO partners (
                    partner_code, partner_name, partner_name_2, description, partner_type,
                    phone, phone_2, mobile_phone, email, website, fax,
                    tax_id, tax_office, passport_no, first_name, last_name,
                    authorized_person, authorized_phone,
                    address, billing_address, bill_address_1, bill_address_2, bill_address_3,
                    province, district, country, postal_code, latitude, longitude,
                    currency_code, payment_due_days, is_active, notes,
                    plant_id, company_id,
                    industry_code, region_code, nace_code, founded_date, capital
                ) VALUES (
                    $1,$2,$3,$4,$5,
                    $6,$7,$8,$9,$10,$11,
                    $12,$13,$14,$15,$16,
                    $17,$18,
                    $19,$20,$21,$22,$23,
                    $24,$25,$26,$27,$28,$29,
                    $30,$31,COALESCE($32,TRUE),$33,
                    $34,$35,
                    $36,$37,$38,$39,$40
                )
                RETURNING id
                `,
                [
                    kod, partner_name, trimOrNull(m.partner_name_2), trimOrNull(m.description), partner_type,
                    trimOrNull(m.phone), trimOrNull(m.phone_2), trimOrNull(m.mobile_phone),
                    trimOrNull(m.email), trimOrNull(m.website), trimOrNull(m.fax),
                    trimOrNull(m.tax_id), trimOrNull(m.tax_office), trimOrNull(m.passport_no),
                    trimOrNull(m.first_name), trimOrNull(m.last_name),
                    trimOrNull(m.authorized_person), trimOrNull(m.authorized_phone),
                    trimOrNull(m.address), trimOrNull(m.billing_address),
                    trimOrNull(m.bill_address_1), trimOrNull(m.bill_address_2), trimOrNull(m.bill_address_3),
                    trimOrNull(m.province), trimOrNull(m.district), trimOrNull(m.country) || 'TR',
                    trimOrNull(m.postal_code), m.latitude ?? null, m.longitude ?? null,
                    trimOrNull(m.currency_code) || 'TRY', m.payment_due_days ?? 0,
                    typeof m.is_active === 'boolean' ? m.is_active : true,
                    trimOrNull(m.notes),
                    isYeriId, firmaId,
                    trimOrNull(m.industry_code), trimOrNull(m.region_code), trimOrNull(m.nace_code),
                    trimOrNull(m.founded_date), m.capital ?? null,
                ]
            );
            const cariId = cariSonuc.rows[0].id;
            if (m.is_subcontractor || m.subcontract_capacity_daily != null || m.subcontract_lead_days != null) {
                await client.query(
                    `
                    UPDATE partners SET
                      is_subcontractor = COALESCE($2, is_subcontractor),
                      subcontract_capacity_daily = COALESCE($3, subcontract_capacity_daily),
                      subcontract_lead_days = COALESCE($4, subcontract_lead_days),
                      subcontract_min_qty = COALESCE($5, subcontract_min_qty),
                      subcontract_pricing_method = COALESCE($6, subcontract_pricing_method),
                      subcontract_quality_score = COALESCE($7, subcontract_quality_score)
                    WHERE id=$1
                    `,
                    [
                        cariId,
                        typeof m.is_subcontractor === 'boolean' ? m.is_subcontractor : null,
                        m.subcontract_capacity_daily ?? null,
                        m.subcontract_lead_days ?? null,
                        m.subcontract_min_qty ?? null,
                        trimOrNull(m.subcontract_pricing_method),
                        m.subcontract_quality_score ?? null,
                    ],
                );
            }
            await saveChildren(client, cariId, req.body);
            const slots = collectPartnerSlots(req.body);
            await client.query(
                `UPDATE partners SET category_slots = $2::jsonb, extra_fields = $3::jsonb WHERE id = $1`,
                [cariId, JSON.stringify(slots.category_slots), JSON.stringify(slots.extra_fields)]
            );
            return cariId;
        });

        res.status(201).json(await getPartner(id));
    } catch (err) {
        if (err.code === '23505') {
            return res.status(409).json({ hata: 'Bu cari kodu zaten kullanılıyor.', alan: 'partner_code' });
        }
        res.status(err.status || 500).json({ hata: err.message, alan: err.alan, hatalar: err.hatalar });
    }
});

router.put('/:id', async (req, res) => {
    try {
        const partner_name = trimOrNull(req.body.partner_name);
        if (!partner_name) {
            return res.status(400).json({
                hata: 'Cari adı zorunludur.',
                hatalar: [{ alan: 'partner_name', hata: 'Cari adı zorunludur.' }],
            });
        }
        const partner_type = trimOrNull(req.body.partner_type);
        if (partner_type && !['Musteri', 'Tedarikci', 'HerIkisi'].includes(partner_type)) {
            return res.status(400).json({
                hata: "partner_type 'Musteri', 'Tedarikci' veya 'HerIkisi' olmalı.",
                hatalar: [{ alan: 'partner_type', hata: "partner_type 'Musteri', 'Tedarikci' veya 'HerIkisi' olmalı." }],
            });
        }

        const m = syncInvoice({ ...req.body, partner_name });

        await withTransaction(pool, async (client) => {
            const isYeriId = Object.prototype.hasOwnProperty.call(req.body, 'plant_id')
                ? await assertLookup(client, 'plants', m.plant_id, 'İş yeri')
                : undefined;
            const firmaId = Object.prototype.hasOwnProperty.call(req.body, 'company_id')
                ? await assertLookup(client, 'companies', m.company_id, 'Firma')
                : undefined;

            const upd = await client.query(
                `
                UPDATE partners SET
                    partner_name = $2,
                    partner_name_2 = $3,
                    description = $4,
                    partner_type = COALESCE($5, partner_type),
                    phone = $6,
                    phone_2 = $7,
                    mobile_phone = $8,
                    email = $9,
                    website = $10,
                    fax = $11,
                    tax_id = $12,
                    tax_office = $13,
                    passport_no = $14,
                    first_name = $15,
                    last_name = $16,
                    authorized_person = $17,
                    authorized_phone = $18,
                    address = $19,
                    billing_address = $20,
                    bill_address_1 = $21,
                    bill_address_2 = $22,
                    bill_address_3 = $23,
                    province = $24,
                    district = $25,
                    country = COALESCE($26, country),
                    postal_code = $27,
                    latitude = $28,
                    longitude = $29,
                    currency_code = COALESCE($30, currency_code),
                    payment_due_days = COALESCE($31, payment_due_days),
                    is_active = COALESCE($32, is_active),
                    notes = $33,
                    plant_id = COALESCE($34, plant_id),
                    company_id = COALESCE($35, company_id),
                    industry_code = $36,
                    region_code = $37,
                    nace_code = $38,
                    founded_date = $39,
                    capital = $40,
                    is_subcontractor = COALESCE($41, is_subcontractor),
                    subcontract_capacity_daily = COALESCE($42, subcontract_capacity_daily),
                    subcontract_lead_days = COALESCE($43, subcontract_lead_days),
                    subcontract_min_qty = COALESCE($44, subcontract_min_qty),
                    subcontract_pricing_method = COALESCE($45, subcontract_pricing_method),
                    subcontract_quality_score = COALESCE($46, subcontract_quality_score)
                WHERE id = $1
                RETURNING id
                `,
                [
                    req.params.id,
                    partner_name,
                    trimOrNull(m.partner_name_2),
                    trimOrNull(m.description),
                    partner_type,
                    trimOrNull(m.phone),
                    trimOrNull(m.phone_2),
                    trimOrNull(m.mobile_phone),
                    trimOrNull(m.email),
                    trimOrNull(m.website),
                    trimOrNull(m.fax),
                    trimOrNull(m.tax_id),
                    trimOrNull(m.tax_office),
                    trimOrNull(m.passport_no),
                    trimOrNull(m.first_name),
                    trimOrNull(m.last_name),
                    trimOrNull(m.authorized_person),
                    trimOrNull(m.authorized_phone),
                    trimOrNull(m.address),
                    trimOrNull(m.billing_address),
                    trimOrNull(m.bill_address_1),
                    trimOrNull(m.bill_address_2),
                    trimOrNull(m.bill_address_3),
                    trimOrNull(m.province),
                    trimOrNull(m.district),
                    trimOrNull(m.country),
                    trimOrNull(m.postal_code),
                    m.latitude ?? null,
                    m.longitude ?? null,
                    trimOrNull(m.currency_code),
                    m.payment_due_days ?? null,
                    typeof m.is_active === 'boolean' ? m.is_active : null,
                    trimOrNull(m.notes),
                    isYeriId === undefined ? null : isYeriId,
                    firmaId === undefined ? null : firmaId,
                    trimOrNull(m.industry_code),
                    trimOrNull(m.region_code),
                    trimOrNull(m.nace_code),
                    trimOrNull(m.founded_date),
                    m.capital ?? null,
                    typeof m.is_subcontractor === 'boolean' ? m.is_subcontractor : null,
                    m.subcontract_capacity_daily ?? null,
                    m.subcontract_lead_days ?? null,
                    m.subcontract_min_qty ?? null,
                    trimOrNull(m.subcontract_pricing_method),
                    m.subcontract_quality_score ?? null,
                ]
            );

            // COALESCE($34, plant_id) cannot clear to null when user clears lookup.
            // If body explicitly sent null/empty, force null.
            if (Object.prototype.hasOwnProperty.call(req.body, 'plant_id') && isYeriId === null) {
                await client.query('UPDATE partners SET plant_id = NULL WHERE id = $1', [req.params.id]);
            }
            if (Object.prototype.hasOwnProperty.call(req.body, 'company_id') && firmaId === null) {
                await client.query('UPDATE partners SET company_id = NULL WHERE id = $1', [req.params.id]);
            }

            if (!upd.rows[0]) throw Object.assign(new Error('Cari bulunamadı.'), { status: 404 });
            await saveChildren(client, Number(req.params.id), req.body);
            const slots = collectPartnerSlots(req.body);
            await client.query(
                `UPDATE partners SET category_slots = $2::jsonb, extra_fields = $3::jsonb WHERE id = $1`,
                [req.params.id, JSON.stringify(slots.category_slots), JSON.stringify(slots.extra_fields)]
            );
        });

        res.json(await getPartner(req.params.id));
    } catch (err) {
        if (err.code === '23505') {
            return res.status(409).json({ hata: 'Bu cari kodu zaten kullanılıyor.', alan: 'partner_code' });
        }
        res.status(err.status || 500).json({ hata: err.message, alan: err.alan });
    }
});

router.delete('/:id', async (req, res) => {
    try {
        const result = await pool.query(`DELETE FROM partners WHERE id = $1 RETURNING id`, [req.params.id]);
        if (!result.rows[0]) return res.status(404).json({ hata: 'Cari bulunamadı.' });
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
