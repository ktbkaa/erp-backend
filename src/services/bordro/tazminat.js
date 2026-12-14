'use strict';

/**
 * İşten çıkış hesapları: kıdem tazminatı (1475 md.14), ihbar tazminatı (4857 md.17),
 * kullanılmamış yıllık izin ücreti (4857 md.59), ödenmemiş diğer alacaklar.
 *
 * Kıdem tazminatı yalnızca damga vergisine tabidir; ihbar tazminatı gelir vergisi + damga vergisine
 * tabidir (SGK primi yoktur); izin ücreti ve diğer ücret alacakları normal ücret gibi SGK + GV + DV'ye tabidir.
 */
const { round2 } = require('./yuvarla');
const { artisGelirVergisi } = require('./vergi');
const { hesaplaBordro } = require('./motor');

/** Çıkış nedeni → hak matrisi (veritabanındaki çıkış nedeni satırı bunu geçersiz kılabilir). */
const NEDEN_KURALLARI = {
  IsverenFeshi: { kidem: true, ihbar: 'Isveren', aciklama: 'İşveren feshi (haksız veya geçerli neden)' },
  IsciHakliFesih: { kidem: true, ihbar: 'Yok', aciklama: 'İşçinin haklı nedenle feshi (md.24)' },
  IsverenHakliFesih: { kidem: false, ihbar: 'Yok', aciklama: 'İşverenin haklı nedenle feshi (md.25/II)' },
  Istifa: { kidem: false, ihbar: 'Isci', aciklama: 'İşçi istifası' },
  Emeklilik: { kidem: true, ihbar: 'Yok', aciklama: 'Emeklilik / yaşlılık aylığı için ayrılış' },
  Askerlik: { kidem: true, ihbar: 'Yok', aciklama: 'Askerlik nedeniyle ayrılış' },
  Evlilik: { kidem: true, ihbar: 'Yok', aciklama: 'Kadın işçinin evlilik tarihinden itibaren 1 yıl içinde ayrılışı' },
  Olum: { kidem: true, ihbar: 'Yok', aciklama: 'İşçinin ölümü (mirasçılara)' },
  Anlasmali: { kidem: true, ihbar: 'Yok', aciklama: 'Karşılıklı anlaşma (kıdem sözleşmeye göre ödenir)' },
  DenemeSuresi: { kidem: false, ihbar: 'Yok', aciklama: 'Deneme süresi içinde fesih' },
  Diger: { kidem: false, ihbar: 'Yok', aciklama: 'Diğer — uzman kontrolü gerekir' },
};

function parseDate(s) {
  const [y, m, d] = String(s).slice(0, 10).split('-').map(Number);
  return { y, m, d };
}

/** İşe giriş (dahil) ile çıkış (dahil) arasındaki hizmet süresi: yıl/ay/gün. */
function hizmetSuresi(hireDate, termDate) {
  const a = parseDate(hireDate);
  const b = parseDate(termDate);
  // çıkış günü dahil → bitiş = çıkış + 1 gün
  const end = new Date(Date.UTC(b.y, b.m - 1, b.d + 1));
  const ey = end.getUTCFullYear();
  const em = end.getUTCMonth() + 1;
  const ed = end.getUTCDate();
  let years = ey - a.y;
  let months = em - a.m;
  let days = ed - a.d;
  if (days < 0) {
    months -= 1;
    const prevMonthDays = new Date(Date.UTC(ey, em - 1, 0)).getUTCDate();
    days += prevMonthDays;
  }
  if (months < 0) {
    years -= 1;
    months += 12;
  }
  const totalMonths = years * 12 + months;
  return { years, months, days, total_months: totalMonths, decimal_years: years + months / 12 + days / 365 };
}

/** 4857 md.17 ihbar süreleri (hafta). */
function ihbarHaftasi(totalMonths) {
  if (totalMonths < 6) return 2;
  if (totalMonths < 18) return 4;
  if (totalMonths < 36) return 6;
  return 8;
}

/**
 * @param {object} i
 *  hire_date, termination_date, reason {code, severance?, notice_payer?},
 *  bare_monthly_gross, fringe_monthly (giydirme: sürekli yan haklar aylık), notice_worked (bool),
 *  unused_leave_days, other_earnings (ücret niteliğinde ödenmemiş alacaklar), other_deductions,
 *  previous_cumulative_base (yıl içi kümülatif GV matrahı), params, insured_type, incentive_code
 */
function hesaplaTazminat(i) {
  const { params } = i;
  const term = String(i.termination_date).slice(0, 10);
  const [year, month] = term.split('-').map(Number);
  const rule = { ...(NEDEN_KURALLARI[i.reason?.code] || NEDEN_KURALLARI.Diger) };
  if (typeof i.reason?.severance === 'boolean') rule.kidem = i.reason.severance;
  if (i.reason?.notice_payer) rule.ihbar = i.reason.notice_payer;

  const svc = hizmetSuresi(i.hire_date, term);
  const bare = round2(i.bare_monthly_gross || 0);
  const fringe = round2(i.fringe_monthly || 0);
  const dressed = round2(bare + fringe);
  const stampRate = params.value('STAMP_TAX_RATE', term);
  const monthDays = params.value('MONTH_DAYS', term, { required: false, fallback: 30 });
  const warnings = [];

  const ceiling = params.value('SEVERANCE_CEILING', term);
  const daysPerYear = params.value('SEVERANCE_DAYS_PER_YEAR', term, { required: false, fallback: 30 });

  const kidemHak = rule.kidem && svc.years >= 1;
  if (rule.kidem && svc.years < 1) warnings.push('KIDEM_1_YIL_DOLMADI');
  const kidemBase = Math.min(dressed, ceiling);
  const ceilingApplied = dressed > ceiling;
  const kidemGross = kidemHak
    ? round2((svc.years + svc.months / 12 + svc.days / 365) * (kidemBase * daysPerYear / 30))
    : 0;
  const kidemStamp = round2(kidemGross * stampRate);
  const kidemNet = round2(kidemGross - kidemStamp);

  const noticeWeeks = ihbarHaftasi(svc.total_months);
  const noticeGross = (rule.ihbar === 'Isveren' && !i.notice_worked)
    ? round2(noticeWeeks * 7 * (dressed / monthDays))
    : 0;
  const noticeReceivable = (rule.ihbar === 'Isci' && !i.notice_worked)
    ? round2(noticeWeeks * 7 * (dressed / monthDays))
    : 0;
  const prevCum = round2(i.previous_cumulative_base || 0);
  const noticeIt = noticeGross > 0 ? artisGelirVergisi(prevCum, noticeGross, params.brackets) : 0;
  const noticeStamp = round2(noticeGross * stampRate);
  const noticeNet = round2(noticeGross - noticeIt - noticeStamp);

  const unusedDays = Number(i.unused_leave_days || 0);
  const leaveGross = round2(unusedDays * (bare / monthDays));
  const otherEarn = round2(i.other_earnings || 0);
  const wageItems = [];
  if (leaveGross > 0) wageItems.push({ code: 'IZIN_UCRETI', name: 'Kullanılmamış yıllık izin ücreti', amount: leaveGross });
  if (otherEarn > 0) wageItems.push({ code: 'DIGER_ALACAK', name: 'Ödenmemiş diğer ücret alacakları', amount: otherEarn });
  let wageResult = null;
  const cumAfterNotice = round2(prevCum + (noticeGross > 0 ? noticeGross : 0));
  if (wageItems.length) {
    wageResult = hesaplaBordro({
      params, year, month,
      insuredType: i.insured_type || 'Normal',
      incentiveCode: i.incentive_code || null,
      paidDays: 30, sgkDays: 30, applySgkFloor: false, skipMinWageExemption: true,
      wage: null,
      items: wageItems,
      previousCumulativeBase: cumAfterNotice,
    });
  }
  const wageNet = wageResult ? wageResult.net_legal : 0;
  const deductions = round2(i.other_deductions || 0);
  const totalGross = round2(kidemGross + noticeGross + leaveGross + otherEarn);
  const totalNet = round2(kidemNet + noticeNet + wageNet - deductions);

  return {
    termination_date: term,
    reason_code: i.reason?.code || null,
    reason_rule: rule,
    service: svc,
    wage_basis: { bare_monthly_gross: bare, fringe_monthly: fringe, dressed_monthly_gross: dressed },
    severance: {
      eligible: kidemHak, ceiling, ceiling_applied: ceilingApplied, base_for_calc: kidemBase,
      gross: kidemGross, stamp_tax: kidemStamp, net: kidemNet,
      formula: 'hizmet yılı × min(giydirilmiş brüt, tavan) × 30/30; yalnız damga vergisi',
    },
    notice: {
      weeks: noticeWeeks, payer: rule.ihbar, worked: !!i.notice_worked,
      gross: noticeGross, income_tax: noticeIt, stamp_tax: noticeStamp, net: noticeNet,
      employee_owed_amount: noticeReceivable,
      formula: 'hafta × 7 × giydirilmiş brüt / 30; GV + damga vergisi; SGK yok',
    },
    unused_leave: {
      days: unusedDays, gross: leaveGross,
      formula: 'gün × çıplak brüt / 30; SGK + GV + damga vergisine tabi (son bordroya eklenir)',
    },
    other_earnings: otherEarn,
    wage_items_result: wageResult ? {
      gross_total: wageResult.gross_total, social_security_employee: wageResult.social_security_employee,
      unemployment_employee: wageResult.unemployment_employee, income_tax: wageResult.income_tax,
      stamp_tax: wageResult.stamp_tax, net: wageResult.net_legal,
    } : null,
    deductions,
    totals: { gross: totalGross, net: totalNet },
    warnings,
  };
}

module.exports = { hesaplaTazminat, hizmetSuresi, ihbarHaftasi, NEDEN_KURALLARI };
