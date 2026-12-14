'use strict';

/**
 * Merkezî bordro hesaplama motoru (saf fonksiyon — veritabanı / HTTP bilmez).
 *
 * Hesap sırası (her adımda kuruşa yuvarlanır):
 *  1. Kazanç kalemleri → brüt toplam (istisna edilen kısımlar dahil)
 *  2. SGK matrahı = SGK'ya tabi kısımların toplamı, günlük taban/tavan arasına çekilir
 *  3. SGK işçi + işsizlik işçi
 *  4. GV matrahı (aylık) = GV'ye tabi kısım − işçi SGK − işçi işsizlik
 *  5. Kümülatif matrah üzerinden GV; asgari ücret GV istisnası (hesaplanan vergiyi aşamaz)
 *  6. Damga vergisi = damga matrahı × oran − asgari ücret damga istisnası
 *  7. Yasal net = brüt − işçi SGK − işsizlik − GV − DV
 *  8. Kişisel kesintiler (icra → avans/borç → diğer), yasal netten fazla olamaz
 *  9. İşveren SGK + işsizlik (teşvik puanı düşülür) → toplam işveren maliyeti
 */
const { round2 } = require('./yuvarla');
const { artisGelirVergisi, asgariUcretIstisnasi } = require('./vergi');

const SGDP = 'EmekliSGDP';

function lastDay(year, month) {
  const d = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return `${year}-${String(month).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

function monthDate(year, month) {
  return lastDay(year, month);
}

function incentivePoints(params, code, d) {
  if (!code || code === 'YOK') return 0;
  const key = `SGK_INCENTIVE_POINTS_${code}`;
  return params.value(key, d, { required: false, fallback: 0 }) || 0;
}

function itemPortions(item, ctx) {
  const amount = round2(item.amount);
  let exemptIt = 0;
  let exemptSgk = 0;
  const type = item.exemption_type || 'Yok';
  const qty = Number(item.quantity || 0);
  if (type === 'YemekGunluk') {
    exemptIt = Math.min(amount, round2(ctx.params.value('MEAL_EXEMPT_DAILY_IT', ctx.d) * qty));
    exemptSgk = Math.min(amount, round2(ctx.params.value('MEAL_EXEMPT_DAILY_SGK', ctx.d) * qty));
  } else if (type === 'SabitLimit') {
    const lim = Number(item.exemption_limit || 0);
    exemptIt = Math.min(amount, lim);
    exemptSgk = Math.min(amount, lim);
  } else if (type === 'Tam') {
    exemptIt = amount;
    exemptSgk = amount;
  }
  const sgkAmount = item.sgk === false ? 0 : round2(amount - exemptSgk);
  const itAmount = item.income_tax === false ? 0 : round2(amount - exemptIt);
  const stampAmount = item.stamp === false ? 0 : round2(amount - exemptIt);
  return { amount, exemptIt, exemptSgk, sgkAmount, itAmount, stampAmount };
}

function resolveBaseWage(wage, paidDays, monthDays) {
  const amount = Number(wage.amount || 0);
  switch (wage.type) {
    case 'Toplam':
      return { amount: round2(amount), note: 'dönem toplamı' };
    case 'Gunluk': {
      const qty = wage.quantity != null ? Number(wage.quantity) : paidDays;
      return { amount: round2(amount * qty), note: `${amount} × ${qty} gün` };
    }
    case 'Saatlik': {
      const qty = Number(wage.quantity || 0);
      return { amount: round2(amount * qty), note: `${amount} × ${qty} saat` };
    }
    case 'ParcaBasi': {
      const qty = Number(wage.quantity || 0);
      return { amount: round2(amount * qty), note: `${amount} × ${qty} adet` };
    }
    case 'Aylik':
    default:
      return { amount: round2((amount * paidDays) / monthDays), note: `${amount} × ${paidDays}/${monthDays}` };
  }
}

/**
 * @param {object} input
 * @returns {object} bordro sonucu (brüt/net, matrahlar, kesintiler, işveren maliyeti, uyarılar, detay)
 */
function hesaplaBordro(input) {
  const {
    params, year, month,
    insuredType = 'Normal',
    incentiveCode = null,
    paidDays = 30,
    sgkDays = null,
    wage,
    items = [],
    previousCumulativeBase = 0,
    personalDeductions = [],
    applySgkFloor = true,
    skipMinWageExemption = false,
  } = input;
  if (!params) throw new Error('hesaplaBordro: params zorunlu');
  const d = monthDate(year, month);
  const monthDays = params.value('MONTH_DAYS', d, { required: false, fallback: 30 });
  const sgkGun = sgkDays == null ? paidDays : sgkDays;
  const warnings = [];
  const ctx = { params, d };
  const isSgdp = insuredType === SGDP;

  const base = wage ? resolveBaseWage(wage, paidDays, monthDays) : { amount: 0, note: '' };
  const earnings = [];
  if (wage && base.amount !== 0) {
    earnings.push({
      code: 'NORMAL_UCRET', name: 'Normal ücret', amount: base.amount, system: true,
      sgk_amount: base.amount, income_tax_amount: base.amount, stamp_amount: base.amount, exempt_amount: 0, note: base.note,
    });
  }
  for (const it of items) {
    const p = itemPortions(it, ctx);
    earnings.push({
      code: it.code, name: it.name || it.code, amount: p.amount, component_id: it.component_id || null,
      sgk_amount: p.sgkAmount, income_tax_amount: p.itAmount, stamp_amount: p.stampAmount,
      exempt_amount: round2(p.amount - p.itAmount), quantity: it.quantity || null, note: it.note || null, source: it.source || null,
    });
  }

  const grossTotal = round2(earnings.reduce((s, e) => s + e.amount, 0));
  const sgkRaw = round2(earnings.reduce((s, e) => s + e.sgk_amount, 0));
  const floorDaily = params.value('SGK_FLOOR_MONTHLY', d) / monthDays;
  const ceilDaily = params.value('SGK_CEILING_MONTHLY', d) / monthDays;
  const floorAmt = round2(floorDaily * sgkGun);
  const ceilAmt = round2(ceilDaily * sgkGun);
  let sgkBase = sgkRaw;
  let floorApplied = false;
  let ceilingApplied = false;
  if (sgkGun > 0 && sgkRaw > 0) {
    if (applySgkFloor && sgkRaw < floorAmt) { sgkBase = floorAmt; floorApplied = true; warnings.push('SGK_TABAN_UYGULANDI'); }
    if (sgkRaw > ceilAmt) { sgkBase = ceilAmt; ceilingApplied = true; }
  } else {
    sgkBase = 0;
  }

  const empRate = isSgdp ? params.value('SGDP_EMPLOYEE_RATE', d) : params.value('SGK_EMPLOYEE_RATE', d);
  const sgkEmployee = round2(sgkBase * empRate);
  const unempEmployee = isSgdp ? 0 : round2(sgkBase * params.value('UNEMP_EMPLOYEE_RATE', d));

  const itGross = round2(earnings.reduce((s, e) => s + e.income_tax_amount, 0));
  const itBase = Math.max(0, round2(itGross - sgkEmployee - unempEmployee));
  const cumBefore = round2(previousCumulativeBase);
  const cumAfter = round2(cumBefore + itBase);
  const itCalculated = artisGelirVergisi(cumBefore, itBase, params.brackets);
  const exemption = skipMinWageExemption
    ? { income_tax: 0, stamp_tax: 0, series: [] }
    : asgariUcretIstisnasi({ year, month, params });
  const itExemptionApplied = Math.min(itCalculated, exemption.income_tax);
  const incomeTax = round2(itCalculated - itExemptionApplied);

  const stampBase = round2(earnings.reduce((s, e) => s + e.stamp_amount, 0));
  const stampRate = params.value('STAMP_TAX_RATE', d);
  const stampCalculated = round2(stampBase * stampRate);
  const stampExemptionApplied = Math.min(stampCalculated, exemption.stamp_tax);
  const stampTax = round2(stampCalculated - stampExemptionApplied);

  const legalDeductions = round2(sgkEmployee + unempEmployee + incomeTax + stampTax);
  const netLegal = round2(grossTotal - legalDeductions);

  const queue = [...personalDeductions].sort((a, b) => (a.priority ?? 50) - (b.priority ?? 50));
  let remaining = Math.max(0, netLegal);
  const personal = [];
  for (const q of queue) {
    const requested = round2(q.requested);
    let cap = remaining;
    if (q.kind === 'Icra') {
      cap = Math.min(cap, round2(Math.max(0, netLegal) * params.value('ICRA_MAX_RATIO', d)));
    }
    if (q.max_ratio_of_net != null) {
      cap = Math.min(cap, round2(Math.max(0, netLegal) * Number(q.max_ratio_of_net)));
    }
    const applied = round2(Math.max(0, Math.min(requested, cap)));
    remaining = round2(remaining - applied);
    if (applied < requested) warnings.push(`KESINTI_SINIRLANDI:${q.code || q.kind}`);
    personal.push({ ...q, requested, applied, deferred: round2(requested - applied) });
  }
  const personalTotal = round2(personal.reduce((s, x) => s + x.applied, 0));
  const netPayable = round2(netLegal - personalTotal);

  let sgkEmployer;
  let unempEmployer;
  let points = 0;
  let incentiveAmount = 0;
  if (isSgdp) {
    sgkEmployer = round2(sgkBase * params.value('SGDP_EMPLOYER_RATE', d));
    unempEmployer = 0;
  } else {
    points = incentivePoints(params, incentiveCode, d);
    const rate = Math.round((params.value('SGK_EMPLOYER_RATE_FULL', d) - points / 100) * 1e6) / 1e6;
    sgkEmployer = round2(sgkBase * rate);
    incentiveAmount = round2(sgkBase * points / 100);
    unempEmployer = round2(sgkBase * params.value('UNEMP_EMPLOYER_RATE', d));
  }
  const employerCost = round2(grossTotal + sgkEmployer + unempEmployer);

  return {
    year, month,
    paid_days: paidDays, sgk_days: sgkGun, insured_type: insuredType,
    base_wage: base.amount,
    earnings,
    gross_total: grossTotal,
    sgk_base_raw: sgkRaw, sgk_base: sgkBase, sgk_floor_applied: floorApplied, sgk_ceiling_applied: ceilingApplied,
    sgk_floor: floorAmt, sgk_ceiling: ceilAmt,
    social_security_employee: sgkEmployee, unemployment_employee: unempEmployee,
    income_tax_gross: itGross, income_tax_base: itBase,
    previous_cumulative_base: cumBefore, cumulative_tax_base: cumAfter,
    income_tax_calculated: itCalculated, income_tax_exemption_available: exemption.income_tax,
    income_tax_exemption: itExemptionApplied, income_tax: incomeTax,
    stamp_tax_base: stampBase, stamp_tax_calculated: stampCalculated,
    stamp_tax_exemption_available: exemption.stamp_tax, stamp_tax_exemption: stampExemptionApplied, stamp_tax: stampTax,
    legal_deductions: legalDeductions, net_legal: netLegal,
    personal_deductions: personal, personal_deductions_total: personalTotal,
    net_wage: netPayable,
    social_security_employer: sgkEmployer, unemployment_employer: unempEmployer,
    employer_incentive_points: points, employer_incentive_amount: incentiveAmount,
    employer_cost: employerCost,
    warnings,
    calc_detail: {
      engine: 'bordro-motor/2',
      order: ['kazanc', 'sgk_matrah', 'sgk_isci', 'gv_matrah', 'kumulatif_gv', 'istisna', 'damga', 'net', 'kesinti', 'isveren'],
      rates: {
        employee: empRate, stamp: stampRate,
        employer_full: isSgdp ? null : params.value('SGK_EMPLOYER_RATE_FULL', d),
      },
      min_wage_exemption_series: exemption.series.map((s) => ({ month: s.month, income_tax_exemption: s.income_tax_exemption })),
    },
  };
}

module.exports = { hesaplaBordro, SGDP };
