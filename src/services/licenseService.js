const pool = require('../../db');

const MODULE_MAP = {
  ANA_VERI: 'ana-veri',
  CARI: 'cari',
  STOK: 'stok',
  DEPO: 'stok',
  SATINALMA: 'satinalma',
  SATIS: 'satis',
  URETIM: 'uretim',
  MRP: 'uretim',
  BAKIM: 'uretim',
  KALITE: 'kalite',
  KALIBRASYON: 'kalite',
  FINANS: 'finans',
  MUHASEBE: 'finans',
  CRM: 'crm',
  PROJE: 'proje',
  ARGE: 'proje',
  IK: 'insan-kaynaklari',
  HR: 'insan-kaynaklari',
  ONAY: 'onay',
  SISTEM: 'sistem',
  LISANS: 'sistem',
  API: 'api',
};

function maskLicenseKey(value) {
  if (value == null || value === '') return value;
  const text = String(value);
  if (text.length <= 4) return '*'.repeat(text.length);
  return `${'*'.repeat(Math.max(4, text.length - 4))}${text.slice(-4)}`;
}

function publicLicense(row) {
  if (!row) return row;
  return { ...row, license_key: maskLicenseKey(row.license_key), license_key_masked: true };
}

function licenseError(err) {
  if (err.status) return { status: err.status, body: { hata: err.message, kod: err.code || err.kod || null } };
  if (err.code === '23505') return { status: 409, body: { hata: 'Bu lisans kodu zaten kayıtlı.', kod: 'LISANS_KOD_VAR' } };
  if (err.code === '23514') return { status: 400, body: { hata: 'Lisans değerleri izin verilen sınırların dışında.', kod: 'LISANS_KISIT' } };
  if (err.code === '23503') return { status: 409, body: { hata: 'Lisans bağlı kayıtlar nedeniyle kaydedilemedi.', kod: 'LISANS_BAGLI' } };
  return { status: 400, body: { hata: 'Lisans kaydı işlenemedi.', kod: 'LISANS_KAYIT' } };
}

function bad(message, status = 400, code = null) {
  const err = new Error(message);
  err.status = status;
  err.code = code;
  err.kod = code;
  return err;
}

function validateLicenseInput(body, { partial = false } = {}) {
  const b = body || {};
  if (!partial && (!b.license_code || !b.license_name)) {
    throw bad('Lisans kodu ve lisans adı zorunludur.');
  }
  if (b.edition != null && !['Standard', 'Professional', 'Enterprise'].includes(b.edition)) {
    throw bad('Lisans sürümü Standard, Professional veya Enterprise olmalıdır.');
  }
  for (const key of ['max_named_users', 'max_concurrent_users', 'max_companies', 'seat_named']) {
    if (b[key] == null || b[key] === '') continue;
    const n = Number(b[key]);
    if (!Number.isFinite(n) || n < 0) throw bad('Lisans limitleri negatif olamaz.');
  }
  if (b.max_companies != null && b.max_companies !== '' && Number(b.max_companies) < 1) {
    throw bad('En fazla firma sayısı en az 1 olmalıdır.');
  }
  if (b.valid_from && b.valid_until && String(b.valid_until).slice(0, 10) < String(b.valid_from).slice(0, 10)) {
    throw bad('Lisans bitiş tarihi başlangıç tarihinden önce olamaz.');
  }
}

async function countNamedSeats(companyId, client = pool) {
  const r = await client.query(
    `SELECT COUNT(*)::int AS n
     FROM user_company_permissions p
     JOIN users u ON u.id = p.user_id
     WHERE p.company_id = $1
       AND COALESCE(u.is_active, TRUE) = TRUE
       AND COALESCE(u.group_code, '') <> 'ADMIN'
       AND COALESCE(u.user_type, 'kullanici') <> 'servis'`,
    [companyId],
  );
  return r.rows[0].n;
}

async function companyLicenseSummary(companyId, client = pool) {
  const rows = await client.query(
    `SELECT cl.*, sl.license_code, sl.license_name, sl.edition, sl.max_named_users,
            sl.max_concurrent_users, sl.max_companies, sl.valid_from, sl.valid_until,
            sl.is_active AS license_active, sl.modules_json, sl.license_key
     FROM company_licenses cl
     JOIN system_licenses sl ON sl.id = cl.system_license_id
     WHERE cl.company_id = $1 AND cl.is_active = TRUE
     ORDER BY cl.id DESC`,
    [companyId],
  );
  const active = rows.rows;
  if (!active.length) return { license: null, modules: [], assignments: [] };
  const ids = active.map((r) => r.id);
  const mods = await client.query(
    `SELECT module_code, MAX(module_name) AS module_name,
            BOOL_OR(enabled) AS enabled, COALESCE(SUM(max_users), 0)::int AS max_users
     FROM license_module_seats
     WHERE company_license_id = ANY($1::int[])
     GROUP BY module_code
     ORDER BY module_code`,
    [ids],
  );
  const latest = active[0];
  const validUntil = active
    .map((r) => r.valid_until)
    .filter(Boolean)
    .sort()
    .at(-1) || null;
  const seatNamed = active.reduce((s, r) => s + Number(r.seat_named || 0), 0);
  return {
    license: {
      ...latest,
      valid_until: validUntil || latest.valid_until,
      seat_named: seatNamed,
      assignment_count: active.length,
    },
    modules: mods.rows,
    assignments: active,
  };
}

function dateOnly(value) {
  if (!value) return null;
  return String(value).slice(0, 10);
}

function isLicenseCurrent(license, today = new Date().toISOString().slice(0, 10), graceDays = 0) {
  if (!license || license.is_active === false || license.license_active === false) return false;
  const from = dateOnly(license.valid_from);
  const until = dateOnly(license.valid_until);
  if (from && from > today) return false;
  if (!until) return true;
  if (until >= today) return true;
  if (!graceDays) return false;
  const end = new Date(`${until}T00:00:00Z`);
  end.setUTCDate(end.getUTCDate() + Number(graceDays));
  return end.toISOString().slice(0, 10) >= today;
}

async function syncModuleSeats(client, companyLicenseId, modules) {
  const list = Array.isArray(modules) ? modules : [];
  const codes = [];
  for (const m of list) {
    let code = typeof m === 'string' ? m : m.module_code || m.code;
    if (!code) continue;
    if (code === 'HR') code = 'IK';
    codes.push(code);
    const name = typeof m === 'string' ? m : m.module_name || m.name || code;
    await client.query(
      `INSERT INTO license_module_seats (company_license_id, module_code, module_name, enabled, max_users)
       VALUES ($1,$2,$3,COALESCE($4,TRUE),$5)
       ON CONFLICT (company_license_id, module_code) DO UPDATE SET
         module_name = EXCLUDED.module_name,
         enabled = EXCLUDED.enabled,
         max_users = EXCLUDED.max_users`,
      [companyLicenseId, code, name, typeof m === 'string' ? true : m.enabled !== false, typeof m === 'string' ? null : m.max_users || null],
    );
  }
  if (codes.length) {
    await client.query(
      `DELETE FROM license_module_seats WHERE company_license_id=$1 AND NOT (module_code = ANY($2::text[]))`,
      [companyLicenseId, codes],
    );
  } else {
    await client.query(`DELETE FROM license_module_seats WHERE company_license_id=$1`, [companyLicenseId]);
  }
}

async function syncCompanyModulesFromLicense(client, systemLicenseId, modules) {
  const rows = await client.query(`SELECT id FROM company_licenses WHERE system_license_id=$1`, [systemLicenseId]);
  for (const row of rows.rows) await syncModuleSeats(client, row.id, modules);
}

async function assertSeatLimit(client, userId, companyIds) {
  const user = await client.query(
    `SELECT id, is_active, group_code, user_type FROM users WHERE id=$1`,
    [userId],
  );
  const u = user.rows[0];
  if (!u || u.group_code === 'ADMIN' || u.user_type === 'servis' || u.is_active === false) return;
  for (const companyId of companyIds) {
    const lic = await client.query(
      `SELECT COALESCE(SUM(seat_named),0)::int AS seat_named
       FROM company_licenses WHERE company_id=$1 AND is_active=TRUE`,
      [companyId],
    );
    const limit = Number(lic.rows[0]?.seat_named || 0);
    if (!limit) continue;
    const used = await countNamedSeats(companyId, client);
    const already = await client.query(
      `SELECT 1 FROM user_company_permissions WHERE user_id=$1 AND company_id=$2`,
      [userId, companyId],
    );
    const next = used + (already.rows[0] ? 0 : 1);
    if (next > limit) throw bad('Firma lisansındaki adlı kullanıcı koltuğu dolu.', 409, 'LISANS_KOLTUK_DOLU');
  }
}

async function assertCompanyLimit(client = pool) {
  const lic = await client.query(
    `SELECT max_companies FROM system_licenses WHERE is_active IS DISTINCT FROM FALSE ORDER BY id DESC LIMIT 1`,
  );
  if (!lic.rows[0]) return;
  const max = Number(lic.rows[0].max_companies || 1);
  const count = await client.query(`SELECT COUNT(*)::int AS n FROM companies`);
  if (count.rows[0].n >= max) throw bad('Aktif lisansın firma limiti dolu.', 409, 'LISANS_FIRMA_LIMITI');
}

async function licenseWarning(companyId) {
  const { localLicenseBypass } = require('../utils/yerelCalisma');
  if (!companyId) return { uyari: null, salt_okunur: false, kalan_gun: null };
  if (localLicenseBypass()) {
    const summary = await companyLicenseSummary(companyId);
    const until = dateOnly(summary.license?.valid_until);
    return { uyari: null, salt_okunur: false, kalan_gun: null, valid_until: until, yerel: true };
  }
  const summary = await companyLicenseSummary(companyId);
  const lic = summary.license;
  if (!lic) return { uyari: 'Bu firma için geçerli lisans yok. Salt-okunur mod.', salt_okunur: true, kalan_gun: null };
  const today = new Date().toISOString().slice(0, 10);
  const until = dateOnly(lic.valid_until);
  if (!until) return { uyari: null, salt_okunur: false, kalan_gun: null, valid_until: null };
  const days = Math.round((Date.parse(`${until}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86400000);
  const grace = Number(process.env.LICENSE_GRACE_DAYS || 7);
  const readonly = !isLicenseCurrent(lic, today, grace);
  let uyari = null;
  if (readonly) uyari = 'Lisans süresi doldu. Salt-okunur mod.';
  else if (days <= 30) uyari = `Lisans bitişine ${days} gün kaldı`;
  return { uyari, salt_okunur: readonly, kalan_gun: days, valid_until: until };
}

async function queueExpiryReminders(client = pool) {
  const rows = await client.query(
    `SELECT id, license_code, valid_until FROM system_licenses
     WHERE is_active IS DISTINCT FROM FALSE AND valid_until IS NOT NULL`,
  );
  const today = new Date().toISOString().slice(0, 10);
  for (const lic of rows.rows) {
    const until = dateOnly(lic.valid_until);
    const days = Math.round((Date.parse(`${until}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86400000);
    if (![30, 15, 7].includes(days)) continue;
    const admins = await client.query(
      `SELECT email_address FROM users
       WHERE COALESCE(is_active, TRUE) = TRUE
         AND (group_code = 'ADMIN' OR lower(COALESCE(role, '')) IN ('yonetici', 'admin'))
         AND email_address IS NOT NULL`,
    );
    for (const admin of admins.rows) {
      const subject = `Lisans bitişine ${days} gün kaldı (${lic.license_code})`;
      const exists = await client.query(
        `SELECT 1 FROM email_dispatches WHERE subject=$1 AND recipient=$2 AND created_date::date = CURRENT_DATE LIMIT 1`,
        [subject, admin.email_address],
      );
      if (exists.rows[0]) continue;
      await client.query(
        `INSERT INTO email_dispatches (source_type, source_id, recipient, subject, body_text, status)
         VALUES ('lisans', $1, $2, $3, $4, 'Bekliyor')`,
        [lic.id, admin.email_address, subject, `${lic.license_code} lisansının bitişine ${days} gün kaldı.`],
      );
    }
  }
}

function startLicenseReminderScheduler() {
  const run = () => queueExpiryReminders().catch((err) => console.error('[lisans]', err.message));
  run();
  const timer = setInterval(run, 24 * 60 * 60 * 1000);
  if (timer.unref) timer.unref();
}

module.exports = {
  MODULE_MAP,
  maskLicenseKey,
  publicLicense,
  licenseError,
  validateLicenseInput,
  countNamedSeats,
  companyLicenseSummary,
  isLicenseCurrent,
  syncModuleSeats,
  syncCompanyModulesFromLicense,
  assertSeatLimit,
  assertCompanyLimit,
  licenseWarning,
  queueExpiryReminders,
  startLicenseReminderScheduler,
  dateOnly,
};
