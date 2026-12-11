/**
 * Sistem / firma lisans yönetimi
 */
const express = require('express');
const router = express.Router();
const pool = require('../db');
const { companyIdFromReq } = require('../src/utils/firmaScope');
const { withTransaction } = require('../src/utils/withTransaction');
const { sendRouteError } = require('../src/middleware/errorHandler');
const { isAdminUser } = require('../src/utils/yetki');
const { allowedCompanyIdsForReq, isCompanyAllowed } = require('../src/utils/firmaYetki');
const { auditYaz } = require('../src/services/auditService');
const { assertLicenseKey, verifyLicenseKey } = require('../src/services/licenseCryptoService');
const lisans = require('../src/services/licenseService');

function fail(res, err) {
  const mapped = lisans.licenseError(err);
  res.status(mapped.status).json(mapped.body);
}

async function getLicense(id) {
  const r = await pool.query(`SELECT * FROM system_licenses WHERE id=$1`, [id]);
  return r.rows[0] || null;
}

async function getCompanyLicense(id) {
  const r = await pool.query(
    `SELECT cl.*, sl.license_code, sl.license_name, sl.edition, sl.max_named_users,
            sl.valid_from, sl.valid_until, sl.modules_json, c.company_code, c.company_name
     FROM company_licenses cl
     JOIN system_licenses sl ON sl.id = cl.system_license_id
     JOIN companies c ON c.id = cl.company_id
     WHERE cl.id=$1`,
    [id],
  );
  if (!r.rows[0]) return null;
  const mods = await pool.query(
    `SELECT * FROM license_module_seats WHERE company_license_id=$1 ORDER BY module_code`,
    [id],
  );
  return { ...r.rows[0], modules: mods.rows };
}

async function assertCompanyVisible(req, companyId) {
  if (isAdminUser(req.user)) return;
  const allowed = await allowedCompanyIdsForReq(req);
  const selected = companyIdFromReq(req);
  if (selected && Number(selected) !== Number(companyId)) {
    const err = new Error('Kayıt bulunamadı (firma kapsamı).');
    err.status = 404;
    err.code = 'FIRMA_KAPSAM';
    throw err;
  }
  if (!isCompanyAllowed(allowed, companyId)) {
    const err = new Error('Kayıt bulunamadı (firma kapsamı).');
    err.status = 404;
    err.code = 'FIRMA_KAPSAM';
    throw err;
  }
}

async function assignCompanyLicense(b, companyId) {
  lisans.validateLicenseInput(b, { partial: true });
  return withTransaction(pool, async (client) => {
    const sl = await client.query(`SELECT * FROM system_licenses WHERE id=$1`, [b.system_license_id]);
    if (!sl.rows[0]) {
      const err = new Error('Sistem lisansı bulunamadı.');
      err.status = 404;
      throw err;
    }
    const seat = Number(b.seat_named ?? sl.rows[0].max_named_users ?? 0);
    if (seat > Number(sl.rows[0].max_named_users || 0)) {
      const err = new Error('Adlı koltuk sayısı lisansın kullanıcı limitini aşıyor.');
      err.status = 409;
      err.code = 'LISANS_KOLTUK_LIMITI';
      throw err;
    }
    const firms = await client.query(
      `SELECT COUNT(DISTINCT company_id)::int AS n FROM company_licenses
       WHERE system_license_id=$1 AND is_active=TRUE AND company_id <> $2`,
      [b.system_license_id, companyId],
    );
    if (firms.rows[0].n + 1 > Number(sl.rows[0].max_companies || 1)) {
      const err = new Error('Bu lisansın firma limiti dolu.');
      err.status = 409;
      err.code = 'LISANS_FIRMA_LIMITI';
      throw err;
    }
    const ins = await client.query(
      `INSERT INTO company_licenses (company_id, system_license_id, seat_named, seat_used, is_active, notes)
       VALUES ($1,$2,$3,0,COALESCE($4,TRUE),$5)
       ON CONFLICT (company_id, system_license_id) DO UPDATE SET
         seat_named = EXCLUDED.seat_named,
         is_active = EXCLUDED.is_active,
         notes = EXCLUDED.notes
       RETURNING id`,
      [companyId, b.system_license_id, seat, b.is_active !== false, b.notes || null],
    );
    const clId = ins.rows[0].id;
    const mods = Array.isArray(b.modules) ? b.modules
      : (Array.isArray(sl.rows[0].modules_json) ? sl.rows[0].modules_json : []);
    await lisans.syncModuleSeats(client, clId, mods);
    return clId;
  });
}

router.get('/', async (req, res) => {
  try {
    if (req.user && !isAdminUser(req.user)) {
      return res.status(403).json({ hata: 'Sistem lisanslarını yalnız yönetici görebilir.', kod: 'YETKI_YOK' });
    }
    const r = await pool.query(`SELECT * FROM system_licenses ORDER BY id DESC`);
    res.json(r.rows.map((row) => ({
      ...lisans.publicLicense(row),
      signature_valid: row.license_key ? verifyLicenseKey(row.license_key, row).signature_valid : null,
    })));
  } catch (err) {
    fail(res, err);
  }
});

router.post('/', async (req, res) => {
  try {
    const b = req.body || {};
    lisans.validateLicenseInput(b);
    if (b.license_key) assertLicenseKey(b.license_key, { ...b, modules_json: b.modules_json || b.modules || [] });
    const r = await pool.query(
      `INSERT INTO system_licenses (
         license_code, license_name, vendor_name, edition,
         max_named_users, max_concurrent_users, max_companies,
         modules_json, issued_at, valid_from, valid_until,
         is_active, license_key, description
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,COALESCE($9::date,CURRENT_DATE),
                 COALESCE($10::date,CURRENT_DATE),$11,COALESCE($12,TRUE),$13,$14)
       RETURNING *`,
      [
        b.license_code, b.license_name, b.vendor_name || 'KTB ERP', b.edition || 'Enterprise',
        b.max_named_users ?? 50, b.max_concurrent_users || null, b.max_companies ?? 1,
        JSON.stringify(b.modules_json || b.modules || []),
        b.issued_at || null, b.valid_from || null, b.valid_until || null,
        b.is_active !== false, b.license_key || null, b.description || null,
      ],
    );
    await auditYaz(pool, {
      tablo: 'system_licenses',
      kayitId: r.rows[0].id,
      action: 'POST',
      kullaniciKodu: req.user?.user_code || null,
      yeni: lisans.publicLicense(r.rows[0]),
    });
    res.status(201).json(lisans.publicLicense(r.rows[0]));
  } catch (err) {
    fail(res, err);
  }
});

router.get('/firma/liste', async (req, res) => {
  try {
    const firmaId = companyIdFromReq(req);
    const params = [];
    let sql = `
      SELECT cl.*, sl.license_code, sl.license_name, sl.edition,
             sl.max_named_users, sl.valid_until, c.company_code, c.company_name
      FROM company_licenses cl
      JOIN system_licenses sl ON sl.id = cl.system_license_id
      JOIN companies c ON c.id = cl.company_id`;
    if (firmaId) {
      params.push(firmaId);
      sql += ` WHERE cl.company_id = $${params.length}`;
    } else if (req.user && !isAdminUser(req.user)) {
      const allowed = await allowedCompanyIdsForReq(req);
      if (Array.isArray(allowed)) {
        params.push(allowed);
        sql += ` WHERE cl.company_id = ANY($${params.length}::int[])`;
      }
    }
    sql += ' ORDER BY cl.id DESC';
    const rows = (await pool.query(sql, params)).rows;
    for (const row of rows) row.seat_used = await lisans.countNamedSeats(row.company_id);
    res.json(rows);
  } catch (err) {
    fail(res, err);
  }
});

router.post('/firma/liste', async (req, res) => {
  try {
    const b = req.body || {};
    const companyId = companyIdFromReq(req) || b.company_id;
    if (!companyId || !b.system_license_id) {
      return res.status(400).json({ hata: 'Firma ve sistem lisansı zorunludur.' });
    }
    const id = await assignCompanyLicense(b, companyId);
    const row = await getCompanyLicense(id);
    await auditYaz(pool, {
      tablo: 'company_licenses',
      kayitId: id,
      action: 'POST',
      kullaniciKodu: req.user?.user_code || null,
      yeni: row,
    });
    res.status(201).json(row);
  } catch (err) {
    fail(res, err);
  }
});

router.post('/firma', async (req, res) => {
  try {
    const b = req.body || {};
    const companyId = companyIdFromReq(req) || b.company_id;
    if (!companyId || !b.system_license_id) {
      return res.status(400).json({ hata: 'Firma ve sistem lisansı zorunludur.' });
    }
    const id = await assignCompanyLicense(b, companyId);
    res.status(201).json(await getCompanyLicense(id));
  } catch (err) {
    fail(res, err);
  }
});

router.get('/uyari', async (req, res) => {
  try {
    const firmaId = companyIdFromReq(req) || req.query.company_id;
    res.json(await lisans.licenseWarning(firmaId));
  } catch (err) {
    fail(res, err);
  }
});

router.get('/ozet/kullanim', async (req, res) => {
  try {
    const firmaId = companyIdFromReq(req) || req.query.company_id;
    if (!firmaId) return res.status(400).json({ hata: 'Firma seçimi gerekli.' });
    await assertCompanyVisible(req, firmaId);
    const used = await lisans.countNamedSeats(firmaId);
    const summary = await lisans.companyLicenseSummary(firmaId);
    const row = summary.license;
    const today = new Date().toISOString().slice(0, 10);
    res.json({
      company_id: Number(firmaId),
      named_users_assigned: used,
      seat_used: used,
      license: row ? lisans.publicLicense(row) : null,
      modules: summary.modules,
      seat_ok: row ? used <= Number(row.seat_named || row.max_named_users || 0) : false,
      valid: row ? lisans.isLicenseCurrent(row, today, 0) : false,
    });
  } catch (err) {
    fail(res, err);
  }
});

router.get('/firma/:id', async (req, res) => {
  try {
    const row = await getCompanyLicense(req.params.id);
    if (!row) return res.status(404).json({ hata: 'Firma lisansı bulunamadı.' });
    await assertCompanyVisible(req, row.company_id);
    row.seat_used = await lisans.countNamedSeats(row.company_id);
    res.json(row);
  } catch (err) {
    fail(res, err);
  }
});

router.put('/firma/:id', async (req, res) => {
  try {
    const current = await getCompanyLicense(req.params.id);
    if (!current) return res.status(404).json({ hata: 'Firma lisansı bulunamadı.' });
    const b = req.body || {};
    lisans.validateLicenseInput(b, { partial: true });
    await withTransaction(pool, async (client) => {
      await client.query(
        `UPDATE company_licenses SET
           seat_named = COALESCE($2, seat_named),
           is_active = COALESCE($3, is_active),
           notes = COALESCE($4, notes)
         WHERE id=$1`,
        [req.params.id, b.seat_named, b.is_active, b.notes],
      );
      if (Array.isArray(b.modules)) await lisans.syncModuleSeats(client, Number(req.params.id), b.modules);
    });
    const after = await getCompanyLicense(req.params.id);
    await auditYaz(pool, {
      tablo: 'company_licenses',
      kayitId: Number(req.params.id),
      action: 'PUT',
      kullaniciKodu: req.user?.user_code || null,
      eski: current,
      yeni: after,
    });
    res.json(after);
  } catch (err) {
    fail(res, err);
  }
});

router.delete('/firma/:id/modul/:code', async (req, res) => {
  try {
    const current = await getCompanyLicense(req.params.id);
    if (!current) return res.status(404).json({ hata: 'Firma lisansı bulunamadı.' });
    await pool.query(
      `DELETE FROM license_module_seats WHERE company_license_id=$1 AND module_code=$2`,
      [req.params.id, req.params.code],
    );
    res.json({ ok: true });
  } catch (err) {
    fail(res, err);
  }
});

router.get('/:id', async (req, res) => {
  try {
    if (!/^\d+$/.test(String(req.params.id))) {
      return res.status(404).json({ hata: 'Lisans bulunamadı.' });
    }
    if (req.user && !isAdminUser(req.user)) {
      return res.status(403).json({ hata: 'Sistem lisanslarını yalnız yönetici görebilir.', kod: 'YETKI_YOK' });
    }
    const row = await getLicense(req.params.id);
    if (!row) return res.status(404).json({ hata: 'Lisans bulunamadı.' });
    res.json({
      ...lisans.publicLicense(row),
      signature_valid: row.license_key ? verifyLicenseKey(row.license_key, row).signature_valid : null,
    });
  } catch (err) {
    fail(res, err);
  }
});

router.put('/:id', async (req, res) => {
  try {
    const b = req.body || {};
    lisans.validateLicenseInput(b, { partial: true });
    const before = await getLicense(req.params.id);
    if (!before) return res.status(404).json({ hata: 'Lisans bulunamadı.' });
    const nextFrom = b.valid_from || before.valid_from;
    const nextUntil = b.valid_until === undefined ? before.valid_until : b.valid_until;
    if (nextFrom && nextUntil && String(nextUntil).slice(0, 10) < String(nextFrom).slice(0, 10)) {
      return res.status(400).json({ hata: 'Lisans bitiş tarihi başlangıç tarihinden önce olamaz.' });
    }
    const keyProvided = b.license_key != null && !String(b.license_key).includes('*');
    if (keyProvided) assertLicenseKey(b.license_key, { ...before, ...b, modules_json: b.modules_json || b.modules || before.modules_json });
    const updated = await withTransaction(pool, async (client) => {
      const r = await client.query(
        `UPDATE system_licenses SET
           license_name = COALESCE($2, license_name),
           vendor_name = COALESCE($3, vendor_name),
           edition = COALESCE($4, edition),
           max_named_users = COALESCE($5, max_named_users),
           max_concurrent_users = COALESCE($6, max_concurrent_users),
           max_companies = COALESCE($7, max_companies),
           modules_json = COALESCE($8::jsonb, modules_json),
           valid_from = COALESCE($9::date, valid_from),
           valid_until = COALESCE($10::date, valid_until),
           is_active = COALESCE($11, is_active),
           license_key = COALESCE($12, license_key),
           description = COALESCE($13, description),
           updated_at = CURRENT_TIMESTAMP
         WHERE id=$1 RETURNING *`,
        [
          req.params.id, b.license_name, b.vendor_name, b.edition,
          b.max_named_users, b.max_concurrent_users, b.max_companies,
          b.modules_json != null || b.modules != null
            ? JSON.stringify(b.modules_json || b.modules)
            : null,
          b.valid_from, b.valid_until,
          b.is_active, keyProvided ? b.license_key : null, b.description,
        ],
      );
      const row = r.rows[0];
      if (String(lisans.dateOnly(before.valid_from) || '') !== String(lisans.dateOnly(row.valid_from) || '')
        || String(lisans.dateOnly(before.valid_until) || '') !== String(lisans.dateOnly(row.valid_until) || '')) {
        await client.query(
          `INSERT INTO license_renewals
            (system_license_id, old_valid_from, old_valid_until, new_valid_from, new_valid_until, order_ref, notes, renewed_by)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
          [row.id, before.valid_from, before.valid_until, row.valid_from, row.valid_until, b.order_ref || null, b.notes || null, req.user?.id || null],
        );
      }
      if (b.modules_json != null || b.modules != null) {
        await lisans.syncCompanyModulesFromLicense(client, row.id, b.modules_json || b.modules || []);
      }
      return row;
    });
    await auditYaz(pool, {
      tablo: 'system_licenses',
      kayitId: updated.id,
      action: 'PUT',
      kullaniciKodu: req.user?.user_code || null,
      eski: lisans.publicLicense(before),
      yeni: lisans.publicLicense(updated),
    });
    res.json(lisans.publicLicense(updated));
  } catch (err) {
    fail(res, err);
  }
});

module.exports = router;
