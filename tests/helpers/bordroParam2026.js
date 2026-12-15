'use strict';

/**
 * Test sabiti: 2026 TR bordro parametreleri (resmî kaynaklarla doğrulanan değerler).
 * Bu dosya motor testlerinde bağımsız referans olarak kullanılır; üretim kodu bunu okumaz.
 */
const { makeParamContext } = require('../../src/services/bordro/parametre');

const BRACKETS_2026 = [
  { line_no: 10, up_to_amount: 190000, rate: 0.15, fixed_amount: 0 },
  { line_no: 20, up_to_amount: 400000, rate: 0.20, fixed_amount: 28500 },
  { line_no: 30, up_to_amount: 1500000, rate: 0.27, fixed_amount: 70500 },
  { line_no: 40, up_to_amount: 5300000, rate: 0.35, fixed_amount: 367500 },
  { line_no: 50, up_to_amount: null, rate: 0.40, fixed_amount: 1697500 },
];

const VALUES_2026 = {
  MONTH_DAYS: 30,
  MIN_WAGE_GROSS: 33030,
  SGK_FLOOR_MONTHLY: 33030,
  SGK_CEILING_MONTHLY: 297270,
  SGK_EMPLOYEE_RATE: 0.14,
  UNEMP_EMPLOYEE_RATE: 0.01,
  SGK_EMPLOYER_RATE_FULL: 0.2175,
  UNEMP_EMPLOYER_RATE: 0.02,
  SGK_INCENTIVE_POINTS_IND5: 5,
  SGK_INCENTIVE_POINTS_IND2: 2,
  SGDP_EMPLOYEE_RATE: 0.075,
  SGDP_EMPLOYER_RATE: 0.2475,
  STAMP_TAX_RATE: 0.00759,
  MEAL_EXEMPT_DAILY_IT: 300,
  MEAL_EXEMPT_DAILY_SGK: 300,
  ICRA_MAX_RATIO: 0.25,
  OVERTIME_MULTIPLIER: 1.5,
  OVERTIME_SHORT_MULTIPLIER: 1.25,
  HOLIDAY_EXTRA_DAYS: 1,
  WEEKLY_REST_EXTRA_DAYS: 1.5,
  MONTHLY_HOURS_DIVISOR: 225,
  SEVERANCE_DAYS_PER_YEAR: 30,
};

function params2026(extra = {}) {
  return makeParamContext({
    setCode: 'TR-2026-TEST',
    values: { ...VALUES_2026, ...extra },
    brackets: BRACKETS_2026,
    rows: [
      { param_key: 'SEVERANCE_CEILING', param_value: 64948.77, valid_from: '2026-01-01', valid_to: '2026-06-30' },
      { param_key: 'SEVERANCE_CEILING', param_value: 73729.87, valid_from: '2026-07-01', valid_to: '2026-12-31' },
    ],
  });
}

module.exports = { BRACKETS_2026, VALUES_2026, params2026 };
