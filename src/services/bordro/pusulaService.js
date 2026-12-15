'use strict';

/** Bordro pusulası: tek personel/dönem için kazanç, kesinti, matrah, istisna, net ve işveren maliyeti dökümü. */
const PDFDocument = require('pdfkit');
const { round2 } = require('./yuvarla');
const { maskeleIban, maskeleKimlik } = require('./yetkiKapsam');

const FONT = '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf';
const FONT_BOLD = '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf';

async function pusulaVerisi(db, lineId, { hassas = false } = {}) {
  const l = (await db.query(
    `SELECT l.*, r.run_no, r.status AS run_status, r.run_type, r.param_set_id, r.param_snapshot, r.calc_version,
            p.period_code, p.start_date, p.end_date, p.year_no, p.month_no,
            e.employee_no, e.first_name, e.last_name, e.national_id, e.iban, e.bank_name, e.hire_date, e.social_security_no,
            e.cost_center_code, d.department_name, pos.position_name,
            c.company_name, c.tax_id AS company_tax_id
     FROM hr_payroll_lines l
     JOIN hr_payroll_runs r ON r.id=l.run_id
     JOIN hr_payroll_periods p ON p.id=r.period_id
     JOIN hr_employees e ON e.id=l.employee_id
     LEFT JOIN hr_departments d ON d.id=e.department_id
     LEFT JOIN hr_positions pos ON pos.id=e.position_id
     JOIN companies c ON c.id=l.company_id
     WHERE l.id=$1`,
    [lineId],
  )).rows[0];
  if (!l) return null;
  const items = (await db.query(`SELECT * FROM hr_payroll_line_items WHERE line_id=$1 ORDER BY id`, [lineId])).rows;
  const kazanc = items.filter((i) => i.kind === 'Kazanc').map((i) => ({
    kod: i.component_code, ad: i.component_name, miktar: i.quantity != null ? Number(i.quantity) : null,
    tutar: Number(i.amount), sgk_matrahi: Number(i.sgk_amount), gv_matrahi: Number(i.income_tax_amount),
    damga_matrahi: Number(i.stamp_amount), istisna: Number(i.exempt_amount), not: i.note,
  }));
  const kesinti = items.filter((i) => i.kind === 'Kesinti').map((i) => ({
    kod: i.component_code, ad: i.component_name, tutar: Number(i.amount), ertelenen: Number(i.deferred_amount), tur: i.ref_type === 'YASAL' ? 'Yasal' : 'Kişisel',
  }));
  const snap = l.param_snapshot || {};
  return {
    line_id: l.id, run_id: l.run_id, run_no: l.run_no, durum: l.run_status, bordro_tipi: l.run_type,
    sirket: { ad: l.company_name, vergi_no: l.company_tax_id },
    donem: { kod: l.period_code, baslangic: l.start_date, bitis: l.end_date },
    personel: {
      id: l.employee_id, sicil: l.employee_no, ad_soyad: `${l.first_name} ${l.last_name}`, departman: l.department_name,
      pozisyon: l.position_name, ise_giris: l.hire_date, masraf_merkezi: l.cost_center_code,
      tc_kimlik: hassas ? l.national_id : maskeleKimlik(l.national_id),
      sgk_sicil: hassas ? l.social_security_no : maskeleKimlik(l.social_security_no),
      iban: hassas ? l.iban : maskeleIban(l.iban), banka: l.bank_name,
      sigortalilik: l.insured_type,
    },
    ucret: { tip: l.wage_type, esas: l.wage_basis, odenen_gun: l.pay_days != null ? Number(l.pay_days) : null, sgk_gunu: l.sgk_days != null ? Number(l.sgk_days) : null },
    kazanclar: kazanc,
    kesintiler: kesinti,
    matrahlar: {
      sgk_matrahi: Number(l.sgk_base),
      gv_matrahi_aylik: Number(l.income_tax_base),
      onceki_kumulatif_matrah: Number(l.previous_cumulative_base),
      kumulatif_gv_matrahi: Number(l.cumulative_tax_base),
      damga_matrahi: Number(l.stamp_tax_base),
    },
    vergi: {
      hesaplanan_gelir_vergisi: Number(l.income_tax_calculated),
      asgari_ucret_gv_istisnasi: Number(l.income_tax_exemption),
      odenecek_gelir_vergisi: Number(l.income_tax),
      damga_istisnasi: Number(l.stamp_tax_exemption),
      odenecek_damga_vergisi: Number(l.stamp_tax),
    },
    toplamlar: {
      brut_toplam: Number(l.gross_wage),
      yasal_kesintiler: Number(l.legal_deductions),
      yasal_net: Number(l.net_legal),
      kisisel_kesintiler: Number(l.total_personal_deductions),
      net_odenecek: Number(l.net_wage),
    },
    isveren: {
      sgk_isveren: Number(l.social_security_employer),
      issizlik_isveren: Number(l.unemployment_employer),
      teshvik_tutari: Number(l.employer_incentive_amount),
      toplam_maliyet: Number(l.employer_cost),
    },
    uyarilar: l.warnings || [],
    parametre: { set: snap.set_code || null, hesap_surumu: l.calc_version },
  };
}

const fmt = (n) => Number(n || 0).toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function pusulaPdf(p) {
  const doc = new PDFDocument({ size: 'A4', margin: 36, info: { Title: `Bordro Pusulası ${p.personel.sicil} ${p.donem.kod}`, Author: 'KTB ERP' } });
  doc.registerFont('B', FONT);
  doc.registerFont('BB', FONT_BOLD);
  doc.font('BB').fontSize(14).text('BORDRO PUSULASI', { align: 'center' });
  doc.font('B').fontSize(9).text(`${p.sirket.ad} · Dönem ${p.donem.kod} · ${p.run_no}${p.bordro_tipi !== 'Normal' ? ` (${p.bordro_tipi} bordrosu)` : ''}`, { align: 'center' });
  doc.moveDown(0.6);
  doc.font('BB').fontSize(9).text('Personel');
  doc.font('B').fontSize(9)
    .text(`Sicil: ${p.personel.sicil}   Ad Soyad: ${p.personel.ad_soyad}   Departman: ${p.personel.departman || '-'}   Pozisyon: ${p.personel.pozisyon || '-'}`)
    .text(`TC Kimlik: ${p.personel.tc_kimlik || '-'}   SGK Sicil: ${p.personel.sgk_sicil || '-'}   IBAN: ${p.personel.iban || '-'}`)
    .text(`Ödenen gün: ${p.ucret.odenen_gun}   SGK günü: ${p.ucret.sgk_gunu}   Ücret: ${p.ucret.tip}/${p.ucret.esas}`);
  doc.moveDown(0.5);
  const table = (title, rows, cols) => {
    doc.font('BB').fontSize(9).text(title);
    doc.font('B').fontSize(8);
    for (const r of rows) {
      const y = doc.y;
      doc.text(r[0], 36, y, { width: 260 });
      doc.text(r[1], 300, y, { width: 80, align: 'right' });
      if (cols > 2) doc.text(r[2] || '', 385, y, { width: 80, align: 'right' });
      if (cols > 3) doc.text(r[3] || '', 470, y, { width: 90, align: 'right' });
    }
    doc.moveDown(0.4);
  };
  table('Kazançlar', [['Kalem', 'Tutar', 'SGK matrahı', 'GV matrahı'], ...p.kazanclar.map((k) => [k.ad || k.kod, fmt(k.tutar), fmt(k.sgk_matrahi), fmt(k.gv_matrahi)])], 4);
  table('Kesintiler', [['Kalem', 'Tutar'], ...p.kesintiler.map((k) => [k.ad || k.kod, fmt(k.tutar)])], 2);
  table('Matrahlar ve vergi', [
    ['SGK matrahı', fmt(p.matrahlar.sgk_matrahi)],
    ['Aylık GV matrahı', fmt(p.matrahlar.gv_matrahi_aylik)],
    ['Kümülatif GV matrahı', fmt(p.matrahlar.kumulatif_gv_matrahi)],
    ['Hesaplanan gelir vergisi', fmt(p.vergi.hesaplanan_gelir_vergisi)],
    ['Asgari ücret GV istisnası', fmt(p.vergi.asgari_ucret_gv_istisnasi)],
    ['Damga vergisi istisnası', fmt(p.vergi.damga_istisnasi)],
  ], 2);
  doc.font('BB').fontSize(10)
    .text(`Brüt toplam: ${fmt(p.toplamlar.brut_toplam)}   Yasal kesinti: ${fmt(p.toplamlar.yasal_kesintiler)}   Kişisel kesinti: ${fmt(p.toplamlar.kisisel_kesintiler)}`)
    .text(`NET ÖDENECEK: ${fmt(p.toplamlar.net_odenecek)}`);
  doc.moveDown(0.4);
  doc.font('B').fontSize(8)
    .text(`İşveren maliyeti: SGK işveren ${fmt(p.isveren.sgk_isveren)} · İşsizlik işveren ${fmt(p.isveren.issizlik_isveren)} · Teşvik/indirim ${fmt(p.isveren.teshvik_tutari)} · Toplam ${fmt(p.isveren.toplam_maliyet)}`)
    .text(`Parametre seti: ${p.parametre.set || '-'} · Motor: ${p.parametre.hesap_surumu || '-'}`);
  return doc;
}

module.exports = { pusulaVerisi, pusulaPdf, round2 };
