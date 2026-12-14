/**
 * Bordro motoru — matematiksel doğrulama. Beklenen değerler motordan bağımsız bir referans hesabıyla
 * (tamsayı kuruş aritmetiği, dilim sabit tutarları) ve resmî 2026 asgari ücret tablosuyla üretilir.
 * Tüm personel verisi sentetiktir.
 */
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { params2026, BRACKETS_2026 } = require('./helpers/bordroParam2026');
const { hesaplaBordro } = require('../src/services/bordro/motor');
const { netiBruteCevir } = require('../src/services/bordro/netBrut');
const { asgariUcretIstisnasi, toplamGelirVergisi, tarifeTutarliMi } = require('../src/services/bordro/vergi');
const { hesaplaTazminat, hizmetSuresi, ihbarHaftasi } = require('../src/services/bordro/tazminat');
const { round2 } = require('../src/services/bordro/yuvarla');
const { makeParamContext } = require('../src/services/bordro/parametre');

const P = params2026();

/* ---------------- Bağımsız referans (kuruş tamsayı) ---------------- */
const cents = (x) => Math.round(x * 100 + 1e-7);
const halfUp = (num, den) => Math.floor((2 * num + den) / (2 * den)); // negatif olmayan için
const RATE_PCT = [[190000, 15], [400000, 20], [1500000, 27], [5300000, 35], [Infinity, 40]];
function refTaxScaled(cumC) { // sonuç: kuruş × 100 (yuvarlama yok)
  let rem = cumC; let lower = 0; let acc = 0;
  for (const [up, pct] of RATE_PCT) {
    const span = Math.min(rem, cents(up === Infinity ? 1e12 : up) - lower);
    if (span <= 0) break;
    acc += span * pct; rem -= span; lower = cents(up === Infinity ? 1e12 : up);
  }
  return acc;
}
const OFFICIAL_ISTISNA = { 1: 421133, 2: 421133, 3: 421133, 4: 421133, 5: 421133, 6: 421133, 7: 453775, 8: 561510, 9: 561510, 10: 561510, 11: 561510, 12: 561510 };
const DAMGA_ISTISNA_C = 25070;

function ref({ month, wage, extraSgk = 0, extraTax = 0, exempt = 0, prevCum = 0, days = 30, employerPoints = 5, sgdp = false, pkgDeductions = 0 }) {
  const gross = cents(wage) + cents(extraSgk) + cents(extraTax) + cents(exempt);
  const sgkRaw = cents(wage) + cents(extraSgk);
  const floor = Math.round((cents(33030) * days) / 30);
  const ceil = Math.round((cents(297270) * days) / 30);
  const sgkBase = days === 0 ? 0 : Math.min(Math.max(sgkRaw, floor), ceil);
  const sgkEmp = halfUp(sgkBase * (sgdp ? 75 : 140), 1000);
  const unEmp = sgdp ? 0 : halfUp(sgkBase * 10, 1000);
  const itBaseMonth = Math.max(0, cents(wage) + cents(extraSgk) + cents(extraTax) - sgkEmp - unEmp);
  const cumC = cents(prevCum);
  const tax = halfUp(refTaxScaled(cumC + itBaseMonth) - refTaxScaled(cumC), 100);
  const incomeTax = tax - Math.min(tax, OFFICIAL_ISTISNA[month]);
  const stampBase = cents(wage) + cents(extraSgk) + cents(extraTax);
  const stampCalc = halfUp(stampBase * 759, 100000);
  const stamp = stampCalc - Math.min(stampCalc, DAMGA_ISTISNA_C);
  const netLegal = gross - sgkEmp - unEmp - incomeTax - stamp;
  const rate = sgdp ? 2475 : 2175 - employerPoints * 100; // on binde onda (x/10000)
  const sgkEr = halfUp(sgkBase * rate, 10000);
  const unEr = sgdp ? 0 : halfUp(sgkBase * 200, 10000);
  return {
    gross: gross / 100, sgkBase: sgkBase / 100, sgkEmp: sgkEmp / 100, unEmp: unEmp / 100, itBase: itBaseMonth / 100,
    incomeTax: incomeTax / 100, stamp: stamp / 100, netLegal: netLegal / 100, net: (netLegal - cents(pkgDeductions)) / 100,
    sgkEr: sgkEr / 100, unEr: unEr / 100, cost: (gross + sgkEr + unEr) / 100,
  };
}

function karsilastir(sonuc, beklenen, etiket) {
  const map = [
    ['gross_total', 'gross'], ['sgk_base', 'sgkBase'], ['social_security_employee', 'sgkEmp'], ['unemployment_employee', 'unEmp'],
    ['income_tax_base', 'itBase'], ['income_tax', 'incomeTax'], ['stamp_tax', 'stamp'], ['net_legal', 'netLegal'],
    ['net_wage', 'net'], ['social_security_employer', 'sgkEr'], ['unemployment_employer', 'unEr'], ['employer_cost', 'cost'],
  ];
  for (const [a, b] of map) assert.equal(round2(sonuc[a]), round2(beklenen[b]), `${etiket}: ${a} motor=${sonuc[a]} referans=${beklenen[b]}`);
}

const hesap = (o) => hesaplaBordro({ params: P, year: 2026, month: 1, incentiveCode: 'IND5', ...o });

describe('Resmî 2026 parametre doğrulaması', () => {
  it('GV tarifesi iç tutarlılığı (dilim sabit tutarları)', () => {
    assert.deepEqual(tarifeTutarliMi(BRACKETS_2026), []);
  });
  it('asgari ücret GV istisnası aylık değerleri resmî tabloyla aynı (4.211,33 / 4.537,75 / 5.615,10)', () => {
    for (let m = 1; m <= 12; m += 1) {
      const r = asgariUcretIstisnasi({ year: 2026, month: m, params: P });
      assert.equal(r.income_tax, OFFICIAL_ISTISNA[m] / 100, `ay ${m}`);
      assert.equal(r.stamp_tax, 250.7);
    }
  });
  it('asgari ücret yıllık GV istisnası toplamı', () => {
    let t = 0;
    for (let m = 1; m <= 12; m += 1) t += OFFICIAL_ISTISNA[m];
    assert.equal(round2(t / 100), 57881.23);
  });
  it('GV tarifesi sınır değerleri (190.000 → 28.500, 400.000 → 70.500)', () => {
    assert.equal(round2(toplamGelirVergisi(190000, P.brackets)), 28500);
    assert.equal(round2(toplamGelirVergisi(400000, P.brackets)), 70500);
    assert.equal(round2(toplamGelirVergisi(1500000, P.brackets)), 367500);
  });
});

describe('Bordro motoru — 20+ senaryo (referans hesapla karşılaştırma)', () => {
  it('S01 asgari ücretli (Ocak): net 28.075,50, vergi 0', () => {
    const r = hesap({ wage: { type: 'Aylik', basis: 'Brut', amount: 33030 } });
    assert.equal(r.net_wage, 28075.5);
    assert.equal(r.income_tax, 0);
    assert.equal(r.stamp_tax, 0);
    karsilastir(r, ref({ month: 1, wage: 33030 }), 'S01');
  });

  it('S02 asgari ücretli (Temmuz, kümülatif 6 ay): net yine 28.075,50', () => {
    const prev = 6 * 28075.5;
    const r = hesap({ month: 7, wage: { type: 'Aylik', basis: 'Brut', amount: 33030 }, previousCumulativeBase: prev });
    assert.equal(r.net_wage, 28075.5);
    karsilastir(r, ref({ month: 7, wage: 33030, prevCum: prev }), 'S02');
  });

  it('S03 yüksek brüt 60.000 (Ocak): net 47.356,63; GV 3.438,67; DV 204,70', () => {
    const r = hesap({ wage: { type: 'Aylik', basis: 'Brut', amount: 60000 } });
    assert.equal(r.net_wage, 47356.63);
    assert.equal(r.income_tax, 3438.67);
    assert.equal(r.stamp_tax, 204.7);
    karsilastir(r, ref({ month: 1, wage: 60000 }), 'S03');
  });

  it('S04 yıl içi vergi dilimi değişimi: 100.000 brüt, 12 ay, her ay referansla eşleşir', () => {
    let cum = 0; let refCum = 0;
    let toplamGV = 0; let refGV = 0;
    for (let m = 1; m <= 12; m += 1) {
      const r = hesap({ month: m, wage: { type: 'Aylik', basis: 'Brut', amount: 100000 }, previousCumulativeBase: cum });
      const e = ref({ month: m, wage: 100000, prevCum: refCum });
      karsilastir(r, e, `S04/ay${m}`);
      cum = r.cumulative_tax_base; refCum = round2(refCum + e.itBase);
      toplamGV += r.income_tax; refGV += e.incomeTax;
    }
    assert.equal(round2(toplamGV), round2(refGV));
    assert.equal(cum, refCum);
  });

  it('S05 net ücretli (50.000 net): net→brüt→net gidiş dönüş kuruşu tutar', () => {
    const s = netiBruteCevir({ params: P, year: 2026, month: 3, incentiveCode: 'IND5', paidDays: 30, previousCumulativeBase: 2 * 60000, wage: { type: 'Aylik', basis: 'Net', amount: 50000 } });
    assert.ok(Math.abs(s.net_difference) <= 0.01, `fark ${s.net_difference}`);
    assert.ok(Math.abs(s.result.net_legal - 50000) <= 0.01);
    const geri = hesap({ month: 3, wage: { type: 'Aylik', basis: 'Brut', amount: s.gross_unit }, previousCumulativeBase: 2 * 60000 });
    assert.equal(geri.net_legal, s.result.net_legal);
  });

  it('S06 netten brüte: asgari ücret net 28.075,50 → brüt 33.030', () => {
    const s = netiBruteCevir({ params: P, year: 2026, month: 1, incentiveCode: 'IND5', paidDays: 30, wage: { type: 'Aylik', basis: 'Net', amount: 28075.5 } });
    assert.equal(s.gross_unit, 33030);
  });

  it('S07 eksik gün (20/30 gün): ücret ve SGK günü orantılı', () => {
    const r = hesap({ paidDays: 20, wage: { type: 'Aylik', basis: 'Brut', amount: 45000 } });
    assert.equal(r.base_wage, 30000);
    karsilastir(r, ref({ month: 1, wage: 30000, days: 20 }), 'S07');
  });

  it('S08 ücretsiz izin (25 gün ödenen)', () => {
    const r = hesap({ paidDays: 25, wage: { type: 'Aylik', basis: 'Brut', amount: 40000 } });
    assert.equal(r.base_wage, round2(40000 * 25 / 30));
    karsilastir(r, ref({ month: 1, wage: round2(40000 * 25 / 30), days: 25 }), 'S08');
  });

  it('S09 raporlu (8 gün rapor → 22 gün ücret/SGK günü)', () => {
    const r = hesap({ paidDays: 22, wage: { type: 'Aylik', basis: 'Brut', amount: 36000 } });
    karsilastir(r, ref({ month: 1, wage: round2(36000 * 22 / 30), days: 22 }), 'S09');
    assert.equal(r.sgk_days, 22);
  });

  it('S10 fazla mesai (20 saat × saat ücreti × 1,5)', () => {
    const saat = 45000 / 225;
    const fm = round2(20 * saat * 1.5);
    assert.equal(fm, 6000);
    const r = hesap({ wage: { type: 'Aylik', basis: 'Brut', amount: 45000 }, items: [{ code: 'FAZLA_MESAI', amount: fm }] });
    karsilastir(r, ref({ month: 1, wage: 45000, extraSgk: 6000 }), 'S10');
    assert.equal(r.gross_total, 51000);
  });

  it('S11 hafta tatili çalışması (2 gün × yevmiye × 1,5)', () => {
    const tutar = round2(2 * (45000 / 30) * 1.5);
    assert.equal(tutar, 4500);
    const r = hesap({ wage: { type: 'Aylik', basis: 'Brut', amount: 45000 }, items: [{ code: 'HAFTA_TATILI', amount: tutar }] });
    karsilastir(r, ref({ month: 1, wage: 45000, extraSgk: 4500 }), 'S11');
  });

  it('S12 bayram/genel tatil çalışması (1 gün ilave yevmiye)', () => {
    const tutar = round2(45000 / 30);
    const r = hesap({ wage: { type: 'Aylik', basis: 'Brut', amount: 45000 }, items: [{ code: 'UBGT', amount: tutar }] });
    karsilastir(r, ref({ month: 1, wage: 45000, extraSgk: 1500 }), 'S12');
  });

  it('S13 prim / ikramiye: tüm matrahlara dahil', () => {
    const r = hesap({ month: 4, wage: { type: 'Aylik', basis: 'Brut', amount: 50000 }, items: [{ code: 'PRIM', amount: 25000 }], previousCumulativeBase: 3 * 42500 });
    karsilastir(r, ref({ month: 4, wage: 50000, extraSgk: 25000, prevCum: 3 * 42500 }), 'S13');
  });

  it('S14 yemek yardımı istisnası: 22 gün × 300 = 6.600 vergi ve SGK dışı', () => {
    const r = hesap({ wage: { type: 'Aylik', basis: 'Brut', amount: 50000 }, items: [{ code: 'YEMEK', amount: 7700, quantity: 22, exemption_type: 'YemekGunluk' }] });
    // 7.700 − 6.600 = 1.100 aşan kısım matrahlara girer
    karsilastir(r, ref({ month: 1, wage: 50000, extraSgk: 1100, exempt: 6600 }), 'S14');
    assert.equal(r.earnings.find((e) => e.code === 'YEMEK').exempt_amount, 6600);
  });

  it('S15 yol yardımı (nakdi, istisnasız) tam matrahlı', () => {
    const r = hesap({ wage: { type: 'Aylik', basis: 'Brut', amount: 50000 }, items: [{ code: 'YOL', amount: 3000 }] });
    karsilastir(r, ref({ month: 1, wage: 50000, extraSgk: 3000 }), 'S15');
  });

  it('S16 avans mahsubu net ücretten düşer, vergi değişmez', () => {
    const base = hesap({ wage: { type: 'Aylik', basis: 'Brut', amount: 50000 } });
    const r = hesap({ wage: { type: 'Aylik', basis: 'Brut', amount: 50000 }, personalDeductions: [{ code: 'AVANS_MAHSUP', kind: 'Avans', requested: 5000 }] });
    assert.equal(round2(base.net_wage - r.net_wage), 5000);
    assert.equal(r.income_tax, base.income_tax);
    karsilastir(r, ref({ month: 1, wage: 50000, pkgDeductions: 5000 }), 'S16');
  });

  it('S17 icra kesintisi net ücretin %25\'i ile sınırlı; kalan ertelenir', () => {
    const r = hesap({ wage: { type: 'Aylik', basis: 'Brut', amount: 33030 }, personalDeductions: [{ code: 'ICRA', kind: 'Icra', requested: 20000, priority: 10 }] });
    assert.equal(r.personal_deductions[0].applied, round2(28075.5 * 0.25));
    assert.equal(r.personal_deductions[0].deferred, round2(20000 - 7018.88));
    assert.ok(r.warnings.includes('KESINTI_SINIRLANDI:ICRA'));
  });

  it('S18 emekli çalışan (SGDP): işçi %7,5, işsizlik yok; işveren %24,75', () => {
    const r = hesap({ insuredType: 'EmekliSGDP', wage: { type: 'Aylik', basis: 'Brut', amount: 50000 } });
    karsilastir(r, ref({ month: 1, wage: 50000, sgdp: true }), 'S18');
    assert.equal(r.unemployment_employee, 0);
    assert.equal(r.unemployment_employer, 0);
    assert.equal(r.social_security_employee, 3750);
    assert.equal(r.social_security_employer, 12375);
  });

  it('S19 yeni başlayan (11. gün giriş → 20 gün) ve taban günlük oranlı', () => {
    const r = hesap({ paidDays: 20, wage: { type: 'Aylik', basis: 'Brut', amount: 33030 } });
    karsilastir(r, ref({ month: 1, wage: 22020, days: 20 }), 'S19');
    assert.equal(r.sgk_floor_applied, false);
  });

  it('S20 işten ayrılan (12 gün çalışma) ve tavan/taban', () => {
    const r = hesap({ paidDays: 12, wage: { type: 'Aylik', basis: 'Brut', amount: 90000 } });
    karsilastir(r, ref({ month: 1, wage: 36000, days: 12 }), 'S20');
  });

  it('S21 SGK tavanı: 400.000 brütte matrah 297.270 ile sınırlı', () => {
    const r = hesap({ wage: { type: 'Aylik', basis: 'Brut', amount: 400000 } });
    assert.equal(r.sgk_base, 297270);
    assert.equal(r.sgk_ceiling_applied, true);
    karsilastir(r, ref({ month: 1, wage: 400000 }), 'S21');
  });

  it('S22 SGK tabanı: asgari ücret altı kazançta taban uygulanır ve uyarı verir', () => {
    const r = hesap({ wage: { type: 'Aylik', basis: 'Brut', amount: 20000 } });
    assert.equal(r.sgk_base, 33030);
    assert.ok(r.warnings.includes('SGK_TABAN_UYGULANDI'));
  });

  it('S23 teşviksiz personel: işveren %21,75; 5 puanlı: %16,75', () => {
    const a = hesap({ incentiveCode: 'YOK', wage: { type: 'Aylik', basis: 'Brut', amount: 50000 } });
    const b = hesap({ incentiveCode: 'IND5', wage: { type: 'Aylik', basis: 'Brut', amount: 50000 } });
    assert.equal(a.social_security_employer, 10875);
    assert.equal(b.social_security_employer, 8375);
    assert.equal(a.employer_cost - b.employer_cost, 2500);
    assert.equal(b.employer_incentive_amount, 2500);
  });

  it('S24 günlük / saatlik / parça başı ücret tipleri', () => {
    assert.equal(hesap({ paidDays: 26, wage: { type: 'Gunluk', basis: 'Brut', amount: 1500, quantity: 26 } }).base_wage, 39000);
    assert.equal(hesap({ wage: { type: 'Saatlik', basis: 'Brut', amount: 200, quantity: 225 } }).base_wage, 45000);
    assert.equal(hesap({ wage: { type: 'ParcaBasi', basis: 'Brut', amount: 12.5, quantity: 3600 } }).base_wage, 45000);
  });

  it('S25 kuruş yuvarlama: 33.030,37 brüt', () => {
    const r = hesap({ wage: { type: 'Aylik', basis: 'Brut', amount: 33030.37 } });
    karsilastir(r, ref({ month: 1, wage: 33030.37 }), 'S25');
  });

  it('S26 çoklu firma / personel bağımsızlığı: kümülatif durum personele özeldir', () => {
    const a = hesap({ month: 6, wage: { type: 'Aylik', basis: 'Brut', amount: 80000 }, previousCumulativeBase: 400000 });
    const b = hesap({ month: 6, wage: { type: 'Aylik', basis: 'Brut', amount: 80000 }, previousCumulativeBase: 0 });
    assert.ok(a.income_tax > b.income_tax);
    karsilastir(a, ref({ month: 6, wage: 80000, prevCum: 400000 }), 'S26a');
    karsilastir(b, ref({ month: 6, wage: 80000, prevCum: 0 }), 'S26b');
  });

  it('toplamlar: brüt − tüm kesintiler = net; işveren maliyeti = brüt + işveren primleri', () => {
    const r = hesap({ wage: { type: 'Aylik', basis: 'Brut', amount: 72345.67 }, items: [{ code: 'PRIM', amount: 1234.56 }], personalDeductions: [{ kind: 'Borc', code: 'PERSONEL_BORCU', requested: 999.99 }] });
    assert.equal(round2(r.gross_total - r.social_security_employee - r.unemployment_employee - r.income_tax - r.stamp_tax - r.personal_deductions_total), r.net_wage);
    assert.equal(round2(r.gross_total + r.social_security_employer + r.unemployment_employer), r.employer_cost);
  });

  it('eksik parametre sessizce varsayılana düşmez, hata verir', () => {
    const bos = makeParamContext({ values: { MONTH_DAYS: 30 }, brackets: BRACKETS_2026 });
    assert.throws(() => hesaplaBordro({ params: bos, year: 2026, month: 1, wage: { type: 'Aylik', amount: 40000 } }), /Bordro parametresi bulunamadı/);
  });
});

describe('Kıdem / ihbar / izin ücreti', () => {
  const baz = { params: P, bare_monthly_gross: 50000, fringe_monthly: 5000, previous_cumulative_base: 0 };

  it('hizmet süresi ve ihbar süreleri (md.17)', () => {
    assert.deepEqual(hizmetSuresi('2018-03-15', '2026-09-30'), { years: 8, months: 6, days: 16, total_months: 102, decimal_years: 8 + 6 / 12 + 16 / 365 });
    assert.equal(ihbarHaftasi(5), 2);
    assert.equal(ihbarHaftasi(6), 4);
    assert.equal(ihbarHaftasi(18), 6);
    assert.equal(ihbarHaftasi(36), 8);
  });

  it('işveren feshi: kıdem tavan altında, yalnız damga; ihbar GV+damga', () => {
    const r = hesaplaTazminat({ ...baz, hire_date: '2018-03-15', termination_date: '2026-09-30', reason: { code: 'IsverenFeshi' }, notice_worked: false });
    assert.equal(r.severance.eligible, true);
    assert.equal(r.severance.ceiling, 73729.87);
    assert.equal(r.severance.base_for_calc, 55000);
    const beklenenBrut = round2((8 + 6 / 12 + 16 / 365) * 55000);
    assert.equal(r.severance.gross, beklenenBrut);
    assert.equal(r.severance.stamp_tax, round2(beklenenBrut * 0.00759));
    assert.equal(r.notice.weeks, 8);
    assert.equal(r.notice.gross, round2(8 * 7 * 55000 / 30));
    assert.equal(r.notice.income_tax > 0, true);
  });

  it('kıdem tavanı aşıldığında tavan uygulanır; tarihe göre dönem tavanı seçilir', () => {
    const yuksek = { ...baz, bare_monthly_gross: 120000, fringe_monthly: 0, hire_date: '2020-01-01', reason: { code: 'Emeklilik' } };
    const h1 = hesaplaTazminat({ ...yuksek, termination_date: '2026-03-31' });
    const h2 = hesaplaTazminat({ ...yuksek, termination_date: '2026-09-30' });
    assert.equal(h1.severance.ceiling, 64948.77);
    assert.equal(h2.severance.ceiling, 73729.87);
    assert.equal(h1.severance.ceiling_applied, true);
    assert.equal(h1.severance.base_for_calc, 64948.77);
  });

  it('istifada kıdem yok, ihbar işçiden alacak olarak görünür; 1 yıldan az hizmette kıdem yok', () => {
    const r = hesaplaTazminat({ ...baz, hire_date: '2024-01-01', termination_date: '2026-06-30', reason: { code: 'Istifa' }, notice_worked: false });
    assert.equal(r.severance.eligible, false);
    assert.equal(r.notice.gross, 0);
    assert.ok(r.notice.employee_owed_amount > 0);
    const k = hesaplaTazminat({ ...baz, hire_date: '2026-01-10', termination_date: '2026-09-30', reason: { code: 'IsverenFeshi' }, notice_worked: true });
    assert.equal(k.severance.eligible, false);
    assert.ok(k.warnings.includes('KIDEM_1_YIL_DOLMADI'));
  });

  it('kullanılmamış izin ücreti çıplak ücret / 30 ile hesaplanır ve SGK + vergiye tabidir', () => {
    const r = hesaplaTazminat({ ...baz, hire_date: '2018-03-15', termination_date: '2026-09-30', reason: { code: 'IsciHakliFesih' }, unused_leave_days: 12 });
    assert.equal(r.unused_leave.gross, round2(12 * 50000 / 30));
    assert.ok(r.wage_items_result.social_security_employee > 0);
    assert.equal(r.notice.gross, 0);
  });
});
