'use strict';

/**
 * İK/bordro veri güvenliği: iş yeri / departman kapsamı (hr_user_scopes) ve hassas alan maskeleme.
 * Yönetici ve tam yetkili kullanıcı kısıtsızdır; kapsam satırı olmayan kullanıcı firma içinde kısıtsız sayılır.
 */
const pool = require('../../../db');
const { isFullAccess } = require('../../middleware/authorize');

async function personelKapsami(req, companyId, db = pool) {
  const user = req.user;
  if (!user || isFullAccess(user)) return { kisitli: false, plants: [], depts: [] };
  const key = `_hrKapsam_${companyId || 0}`;
  if (req[key]) return req[key];
  const rows = (await db.query(
    `SELECT plant_id, department_id FROM hr_user_scopes WHERE user_id=$1 AND ($2::int IS NULL OR company_id=$2)`,
    [user.id, companyId || null],
  )).rows;
  const out = rows.length
    ? { kisitli: true, plants: [...new Set(rows.map((r) => r.plant_id).filter((x) => x != null))], depts: [...new Set(rows.map((r) => r.department_id).filter((x) => x != null))], tamPlant: rows.some((r) => r.plant_id == null && r.department_id == null) }
    : { kisitli: false, plants: [], depts: [] };
  req[key] = out;
  return out;
}

/** WHERE parçası üretir: alias hr_employees takma adıdır. */
function andKapsam(kapsam, alias, params) {
  if (!kapsam.kisitli || kapsam.tamPlant) return '';
  const parts = [];
  if (kapsam.plants.length) {
    params.push(kapsam.plants);
    parts.push(`${alias}.plant_id = ANY($${params.length}::int[])`);
  }
  if (kapsam.depts.length) {
    params.push(kapsam.depts);
    parts.push(`${alias}.department_id = ANY($${params.length}::int[])`);
  }
  return parts.length ? ` AND (${parts.join(' OR ')})` : ' AND FALSE';
}

async function hassasGorebilir(req) {
  const user = req.user;
  if (!user) return true;
  if (isFullAccess(user)) return true;
  const rows = (await pool.query(
    `SELECT 1 FROM user_screen_permissions WHERE user_id=$1 AND screen_id='hr-hassas-veri' AND erisim IS NOT FALSE LIMIT 1`,
    [user.id],
  )).rows;
  return rows.length > 0;
}

function maskeleIban(v) {
  if (!v) return v;
  const s = String(v).replace(/\s+/g, '');
  return s.length <= 8 ? '••••' : `${s.slice(0, 4)}${'•'.repeat(s.length - 8)}${s.slice(-4)}`;
}
function maskeleKimlik(v) {
  if (!v) return v;
  const s = String(v);
  return s.length <= 4 ? '••••' : `${'•'.repeat(s.length - 3)}${s.slice(-3)}`;
}

const HASSAS_ALANLAR = {
  iban: maskeleIban,
  national_id: maskeleKimlik,
  social_security_no: maskeleKimlik,
};

function maskeleSatir(row) {
  if (!row || typeof row !== 'object') return row;
  const out = { ...row };
  for (const [k, fn] of Object.entries(HASSAS_ALANLAR)) if (k in out) out[k] = fn(out[k]);
  return out;
}

module.exports = { personelKapsami, andKapsam, hassasGorebilir, maskeleSatir, maskeleIban, maskeleKimlik, HASSAS_ALANLAR };
