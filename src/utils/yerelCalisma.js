'use strict';

/**
 * Yerel geliştirme ve test hazırlığı.
 * Üretimde lisans ve oturum kuralları değişmez.
 * node --test ve NODE_ENV=test lisans denetimini sürdürür.
 */
function isProduction() {
  return String(process.env.NODE_ENV || '').toLowerCase() === 'production';
}

function isTestRun() {
  const env = String(process.env.NODE_ENV || '').toLowerCase();
  return env === 'test' || Boolean(process.env.NODE_TEST_CONTEXT);
}

function localLicenseBypass() {
  if (isProduction()) return false;
  if (String(process.env.LICENSE_LOCAL_BYPASS || '').trim() === '0') return false;
  if (isTestRun() && String(process.env.LICENSE_LOCAL_BYPASS || '').trim() !== '1') return false;
  return true;
}

function localDefaultUserCode() {
  if (isProduction()) return null;
  const kod = String(process.env.ERP_LOCAL_DEFAULT_USER || '').trim();
  return kod || null;
}

module.exports = { isProduction, isTestRun, localLicenseBypass, localDefaultUserCode };
