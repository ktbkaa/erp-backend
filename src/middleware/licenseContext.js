const pool = require('../../db');
const { companyIdFromReq } = require('../utils/firmaScope');
const { findRoutePolicy, modulesOfScreens } = require('../auth/permissionMap');
const { companyLicenseSummary, isLicenseCurrent, MODULE_MAP } = require('../services/licenseService');
const { localLicenseBypass } = require('../utils/yerelCalisma');

const WRITE = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const EXEMPT = [/^\/auth(\/|$)/, /^\/health$/, /^\/ready$/, /^\/lisanslar(\/|$)/];

function enforceMode() {
  return String(process.env.LICENSE_ENFORCE_MODE || 'enforce').toLowerCase();
}

function pathOf(req) {
  return String(req.originalUrl || req.path || '').split('?')[0];
}

async function licenseContext(req, res, next) {
  try {
    const mode = enforceMode();
    if (mode === 'off') return next();
    const path = pathOf(req);
    if (EXEMPT.some((re) => re.test(path) || re.test(req.path || ''))) return next();
    const companyId = companyIdFromReq(req) || req.firmaId || null;
    if (!companyId) return next();
    const summary = await companyLicenseSummary(companyId);
    const grace = Number(process.env.LICENSE_GRACE_DAYS || 7);
    const valid = summary.license && isLicenseCurrent(summary.license, new Date().toISOString().slice(0, 10), grace);
    req.license = summary;
    req.licenseReadonly = !valid;
    if (!valid && WRITE.has(req.method) && !localLicenseBypass()) {
      if (mode === 'audit') {
        console.warn('[lisans] AUDIT', req.method, path);
        return next();
      }
      return res.status(402).json({ hata: 'Firma lisansı geçersiz veya süresi dolmuş.', kod: 'LISANS_GECERSIZ' });
    }
    if (summary.modules.length) {
      const policy = findRoutePolicy(path);
      const mods = modulesOfScreens(policy?.screens || []);
      const wanted = mods[0] || (path.startsWith('/api') ? 'api' : null);
      if (wanted && wanted !== 'sistem' && wanted !== 'ana-veri' && wanted !== 'cari') {
        const related = summary.modules.filter((m) => (MODULE_MAP[m.module_code] || m.module_code) === wanted);
        if (related.length && related.every((m) => m.enabled === false) && !localLicenseBypass()) {
          if (mode === 'audit') {
            console.warn('[lisans] AUDIT modul', wanted);
            return next();
          }
          return res.status(403).json({ hata: 'Bu modül firma lisansında kapalı.', kod: 'LISANS_MODUL_YOK' });
        }
      }
    }
    return next();
  } catch (err) {
    next(err);
  }
}

module.exports = { licenseContext, enforceMode };
