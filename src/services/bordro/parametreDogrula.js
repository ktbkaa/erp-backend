'use strict';

const { tarifeTutarliMi } = require('./vergi');

const ZORUNLU = [
  'MONTH_DAYS', 'MIN_WAGE_GROSS', 'SGK_FLOOR_MONTHLY', 'SGK_CEILING_MONTHLY', 'SGK_EMPLOYEE_RATE', 'UNEMP_EMPLOYEE_RATE',
  'SGK_EMPLOYER_RATE_FULL', 'UNEMP_EMPLOYER_RATE', 'STAMP_TAX_RATE', 'SGDP_EMPLOYEE_RATE', 'SGDP_EMPLOYER_RATE',
  'MEAL_EXEMPT_DAILY_IT', 'MEAL_EXEMPT_DAILY_SGK', 'ICRA_MAX_RATIO', 'OVERTIME_MULTIPLIER', 'WEEKLY_REST_EXTRA_DAYS',
  'HOLIDAY_EXTRA_DAYS', 'MONTHLY_HOURS_DIVISOR', 'SEVERANCE_CEILING', 'SEVERANCE_DAYS_PER_YEAR', 'SGK_INCENTIVE_POINTS_IND2',
];

/** Parametre setini denetler: eksik anahtar, tarife tutarlılığı, kaynağı doğrulanmamış değerler. */
function dogrula({ values, brackets }) {
  const keys = new Set(values.map((v) => v.param_key));
  const eksik = ZORUNLU.filter((k) => !keys.has(k));
  const hatalar = [];
  if (eksik.length) hatalar.push({ kod: 'ANAHTAR_EKSIK', mesaj: `Zorunlu parametre eksik: ${eksik.join(', ')}` });
  if (!brackets.length) hatalar.push({ kod: 'TARIFE_YOK', mesaj: 'Gelir vergisi tarifesi tanımsız.' });
  else {
    const sorun = tarifeTutarliMi(brackets);
    if (sorun.length) hatalar.push({ kod: 'TARIFE_TUTARSIZ', mesaj: sorun.join('; ') });
    if (brackets[brackets.length - 1].up_to_amount != null) hatalar.push({ kod: 'TARIFE_SON_DILIM', mesaj: 'Son dilim üst sınırsız olmalı.' });
  }
  const dogrulanmamis = values.filter((v) => !v.verified_at).map((v) => v.param_key);
  const kaynaksiz = values.filter((v) => !v.source_ref).map((v) => v.param_key);
  return {
    gecerli: hatalar.length === 0,
    hatalar,
    uyarilar: [
      ...(dogrulanmamis.length ? [{ kod: 'DOGRULANMAMIS', mesaj: `Resmî kaynaktan doğrulama tarihi girilmemiş: ${[...new Set(dogrulanmamis)].join(', ')}` }] : []),
      ...(kaynaksiz.length ? [{ kod: 'KAYNAKSIZ', mesaj: `Kaynak bilgisi girilmemiş: ${[...new Set(kaynaksiz)].join(', ')}` }] : []),
    ],
  };
}

module.exports = { dogrula, ZORUNLU };
