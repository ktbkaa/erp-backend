'use strict';

const { round2 } = require('./yuvarla');

/** Kümülatif matrah için toplam gelir vergisi (artan oranlı tarife, dilimlerin oranlarıyla yürüyerek). */
function toplamGelirVergisi(cumulativeBase, brackets) {
  let remaining = Math.max(0, Number(cumulativeBase) || 0);
  let lower = 0;
  let tax = 0;
  for (const b of brackets) {
    const upper = b.up_to_amount == null ? Infinity : Number(b.up_to_amount);
    if (remaining <= 0) break;
    const span = Math.min(remaining, upper - lower);
    if (span > 0) tax += span * Number(b.rate);
    remaining -= span;
    lower = upper;
    if (!Number.isFinite(upper)) break;
  }
  return tax;
}

/** Önceki kümülatif matrah üzerine eklenen aylık matrahın vergisi (kuruş yuvarlamalı). */
function artisGelirVergisi(previousCumulative, monthBase, brackets) {
  const before = toplamGelirVergisi(previousCumulative, brackets);
  const after = toplamGelirVergisi((Number(previousCumulative) || 0) + Math.max(0, Number(monthBase) || 0), brackets);
  return round2(after - before);
}

/**
 * Asgari ücret istisnaları (aylık). GV istisnası, asgari ücretin SGK + işsizlik işçi payı düşülmüş
 * matrahının, yıl başından beri kümülatif tarifeyle hesaplanan vergisidir; bu yüzden ay ay değişir.
 */
function asgariUcretIstisnasi({ year, month, params }) {
  let cum = 0;
  let gv = 0;
  const series = [];
  for (let m = 1; m <= month; m += 1) {
    const d = `${year}-${String(m).padStart(2, '0')}-01`;
    const wage = params.value('MIN_WAGE_GROSS', d);
    const sgk = round2(wage * params.value('SGK_EMPLOYEE_RATE', d));
    const unemp = round2(wage * params.value('UNEMP_EMPLOYEE_RATE', d));
    const base = round2(wage - sgk - unemp);
    const before = toplamGelirVergisi(cum, params.brackets);
    cum = round2(cum + base);
    const after = toplamGelirVergisi(cum, params.brackets);
    gv = round2(after - before);
    series.push({ month: m, min_wage: wage, base, cumulative_base: cum, income_tax_exemption: gv });
  }
  const dEnd = `${year}-${String(month).padStart(2, '0')}-01`;
  const damga = round2(params.value('MIN_WAGE_GROSS', dEnd) * params.value('STAMP_TAX_RATE', dEnd));
  return { income_tax: gv, stamp_tax: damga, series };
}

/** Tarife içi tutarlılık denetimi: dilim sabit tutarları yürüyüşle uyuşmalı. */
function tarifeTutarliMi(brackets) {
  const sorunlar = [];
  let lower = 0;
  let acc = 0;
  for (const b of brackets) {
    if (Math.abs(acc - (Number(b.fixed_amount) || 0)) > 0.01 && b.fixed_amount != null) {
      sorunlar.push(`Dilim ${b.line_no}: sabit tutar ${b.fixed_amount} ≠ hesaplanan ${round2(acc)}`);
    }
    if (b.up_to_amount != null) {
      acc += (Number(b.up_to_amount) - lower) * Number(b.rate);
      lower = Number(b.up_to_amount);
    }
  }
  return sorunlar;
}

module.exports = { toplamGelirVergisi, artisGelirVergisi, asgariUcretIstisnasi, tarifeTutarliMi };
