#!/usr/bin/env node
/**
 * Bordro demo verisi (SENTETİK): "BORDRO-DEMO" firması, 24 personel, Mayıs–Kasım 2026 bordroları.
 * Sunucu ayakta olmalı (npm start). Canlı / gerçek firma verisine dokunmaz.
 *
 *   node scripts/demo-bordro-2026.js            # kurar (varsa atlar)
 *   node scripts/demo-bordro-2026.js --temizle  # yalnız bu demo firmasının verisini siler
 */
require('dotenv').config();
const pool = require('../db');

const BASE = process.env.ERP_BASE_URL || `http://127.0.0.1:${process.env.PORT || 3000}`;
const KOD = 'BORDRO-DEMO';

async function api(method, url, body, firmaId) {
  const res = await fetch(`${BASE}${url}`, {
    method,
    headers: { 'Content-Type': 'application/json', 'X-Firma-Id': String(firmaId), 'X-Kullanici-Kodu': 'owner' },
    body: body ? JSON.stringify(body) : undefined,
  });
  const txt = await res.text();
  let json = null;
  try { json = txt ? JSON.parse(txt) : null; } catch (_) { json = txt; }
  if (!res.ok) throw new Error(`${method} ${url} → ${res.status} ${txt.slice(0, 300)}`);
  return json;
}

async function temizle() {
  const f = (await pool.query(`SELECT id FROM companies WHERE company_code=$1`, [KOD])).rows[0];
  if (!f) { console.log('Demo firma yok.'); return; }
  const c = await pool.connect();
  try {
    await c.query(`SET session_replication_role = replica`);
    const id = f.id;
    for (const sql of [
      `DELETE FROM hr_payroll_payments WHERE company_id=$1`,
      `DELETE FROM hr_payroll_line_items WHERE run_id IN (SELECT id FROM hr_payroll_runs WHERE company_id=$1)`,
      `DELETE FROM hr_payroll_lines WHERE company_id=$1`,
      `DELETE FROM hr_payroll_run_events WHERE company_id=$1`,
      `UPDATE hr_payroll_runs SET journal_entry_id=NULL WHERE company_id=$1`,
      `DELETE FROM hr_payroll_runs WHERE company_id=$1 AND run_type<>'Normal'`,
      `DELETE FROM hr_payroll_runs WHERE company_id=$1`,
      `DELETE FROM hr_payroll_entries WHERE company_id=$1`,
      `DELETE FROM hr_timesheets WHERE company_id=$1`,
      `DELETE FROM hr_debts WHERE company_id=$1`,
      `DELETE FROM hr_advances WHERE company_id=$1`,
      `DELETE FROM hr_employee_components WHERE company_id=$1`,
      `DELETE FROM hr_payroll_account_map WHERE company_id=$1`,
      `DELETE FROM hr_payroll_periods WHERE company_id=$1`,
      `DELETE FROM hr_attendance_days WHERE company_id=$1`,
      `DELETE FROM hr_leave_requests WHERE company_id=$1`,
      `DELETE FROM hr_terminations WHERE company_id=$1`,
      `DELETE FROM hr_employment_history WHERE company_id=$1`,
      `DELETE FROM hr_employee_salaries WHERE company_id=$1`,
      `DELETE FROM hr_employee_ytd_opening WHERE company_id=$1`,
      `DELETE FROM hr_employees WHERE company_id=$1`,
      `DELETE FROM journal_entry_lines WHERE document_id IN (SELECT id FROM journal_entries WHERE company_id=$1)`,
      `DELETE FROM journal_entries WHERE company_id=$1`,
      `DELETE FROM gl_accounts WHERE company_id=$1`,
      `DELETE FROM accounting_periods WHERE company_id=$1`,
      `DELETE FROM fiscal_years WHERE company_id=$1`,
      `DELETE FROM plants WHERE company_id=$1`,
      `DELETE FROM companies WHERE id=$1`,
    ]) await c.query(sql, [id]);
    await c.query(`SET session_replication_role = DEFAULT`);
  } finally { c.release(); }
  console.log('Demo firma ve bordro verisi silindi.');
}

async function kur() {
  const var_ = (await pool.query(`SELECT id FROM companies WHERE company_code=$1`, [KOD])).rows[0];
  if (var_) { console.log(`Demo firma zaten var (id=${var_.id}). Önce --temizle çalıştırın.`); return; }
  const F = (await pool.query(`INSERT INTO companies (company_code, company_name, is_profile) VALUES ($1,'Bordro Demo A.Ş. (sentetik)', TRUE) RETURNING id`, [KOD])).rows[0].id;
  const plant = (await pool.query(`INSERT INTO plants (company_id, plant_code, plant_name) VALUES ($1,'BD-ISYERI','Demo İş Yeri') RETURNING id`, [F])).rows[0].id;
  const fy = (await pool.query(`INSERT INTO fiscal_years (company_id, year, start_date, end_date) VALUES ($1,2026,'2026-01-01','2026-12-31') RETURNING id`, [F])).rows[0].id;
  for (let m = 1; m <= 12; m += 1) {
    const last = new Date(Date.UTC(2026, m, 0)).getUTCDate();
    await pool.query(`INSERT INTO accounting_periods (fiscal_year_id, company_id, period_no, start_date, end_date) VALUES ($1,$2,$3,$4,$5)`,
      [fy, F, m, `2026-${String(m).padStart(2, '0')}-01`, `2026-${String(m).padStart(2, '0')}-${last}`]);
  }
  const hesap = {};
  for (const [key, kod, ad] of [['GIDER_UCRET', '770.10', 'Ücret giderleri'], ['GIDER_ISVEREN_SGK', '770.11', 'İşveren SGK giderleri'], ['SGK_ODENECEK', '361.01', 'Ödenecek sosyal güvenlik kesintileri'],
    ['GELIR_VERGISI_ODENECEK', '360.10', 'Ödenecek gelir ve damga vergisi'], ['PERSONEL_BORC', '335.01', 'Personele borçlar'], ['AVANS', '196.01', 'Personel avansları'],
    ['PERSONEL_BORC_KESINTI', '136.01', 'Personelden alacaklar'], ['ICRA', '335.90', 'İcra kesintileri']]) {
    const r = await pool.query(`INSERT INTO gl_accounts (account_code, account_name, account_type, company_id) VALUES ($1,$2,'Dogrudan',$3) RETURNING id`, [`BD.${kod}`, ad, F]);
    hesap[key] = r.rows[0].id;
  }
  const kisiler = [
    ['Asgari ücretli', 33030], ['Üretim operatörü', 41000], ['Kalite uzmanı', 52000], ['Satış temsilcisi', 60000], ['Muhasebe uzmanı', 65000],
    ['Bakım teknisyeni', 47000], ['Depo sorumlusu', 38500], ['Planlama uzmanı', 72000], ['İK uzmanı', 58000], ['Satın alma uzmanı', 62000],
    ['Üretim şefi', 95000], ['Finans müdürü', 140000], ['Genel müdür yardımcısı', 320000], ['Operatör (net ücretli)', 50000, 'Net'],
    ['Emekli çalışan (SGDP)', 45000, 'Brut', 'EmekliSGDP'], ['Stajyer teknisyen', 34000], ['Forklift operatörü', 39000], ['Kaynakçı', 44000],
    ['Mühendis', 85000], ['Yazılım uzmanı', 90000], ['Güvenlik', 33030], ['Temizlik', 33030], ['Şoför', 36000], ['Çaycı', 33030],
  ];
  const E = [];
  for (let i = 0; i < kisiler.length; i += 1) {
    const [unvan, ucret, esas = 'Brut', sig = 'Normal'] = kisiler[i];
    const no = `BD${String(i + 1).padStart(3, '0')}`;
    const e = await pool.query(
      `INSERT INTO hr_employees (company_id, employee_no, first_name, last_name, hire_date, iban, bank_name, insured_type, plant_id, cost_center_code, employee_type, description)
       VALUES ($1,$2,$3,$4,'2024-02-01',$5,'Demo Bankası',$6,$7,$8,'Normal',$9) RETURNING id`,
      [F, no, `Demo${i + 1}`, unvan, `TR${String(100000000000000000000000 + i)}`.slice(0, 26), sig, plant, i < 12 ? 'CC-URETIM' : 'CC-GENEL', 'Sentetik bordro demo personeli'],
    );
    E.push(e.rows[0].id);
    await pool.query(`INSERT INTO hr_employee_salaries (employee_id, company_id, effective_from, wage_type, wage_basis, gross_amount) VALUES ($1,$2,'2024-02-01','Aylik',$3,$4)`, [e.rows[0].id, F, esas, ucret]);
  }
  for (const [k, id] of Object.entries(hesap)) {
    await pool.query(`INSERT INTO hr_payroll_account_map (company_id, map_key, account_id) VALUES ($1,$2,$3)`, [F, k, id]);
  }
  const yemek = (await api('GET', '/hr-bordro/bilesenler?kind=Kazanc', null, F)).find((x) => x.component_code === 'YEMEK');
  for (const id of E.slice(0, 16)) await api('POST', '/hr-bordro/personel-bilesenleri', { employee_id: id, component_id: yemek.id, amount: 300, start_date: '2026-05-01' }, F);

  const dongu = async (ay, hedef) => {
    const per = await api('POST', '/hr-bordro/donemler', { year_no: 2026, month_no: ay, timesheet_policy: 'Otomatik' }, F);
    const run = await api('POST', '/hr-bordro/calismalar', { period_id: per.id }, F);
    if (hedef === 'Hazirlaniyor') return { per, run };
    await api('POST', `/hr-bordro/calismalar/${run.id}/hesapla`, {}, F);
    if (hedef === 'Hesaplandi') return { per, run };
    await api('POST', `/hr-bordro/calismalar/${run.id}/onayla`, {}, F);
    if (hedef === 'Onaylandi') return { per, run };
    await api('POST', `/hr-bordro/calismalar/${run.id}/kesinlestir`, {}, F);
    if (hedef === 'Kesin') return { per, run };
    await api('POST', `/hr-bordro/calismalar/${run.id}/odeme-listesi`, {}, F);
    await api('POST', `/hr-bordro/calismalar/${run.id}/odeme-tamamla`, {}, F);
    await api('POST', `/hr-bordro/calismalar/${run.id}/muhasebelestir`, {}, F);
    return { per, run };
  };

  // Mayıs: avans taksitli; Haziran: ek prim
  const av = await api('POST', '/hr-bordro/avanslar', { employee_id: E[3], amount: 9000, installment_count: 3, description: 'Demo avans' }, F);
  await api('POST', `/hr-bordro/avanslar/${av.id}/onayla`, {}, F);
  await api('POST', `/hr-bordro/avanslar/${av.id}/ode`, { start_year: 2026, start_month: 5 }, F);
  await api('POST', '/hr-bordro/borclar', { employee_id: E[6], principal: 4000, installment_count: 4, start_year: 2026, start_month: 6, kind: 'Borc', description: 'Demo personel borcu' }, F);
  await api('POST', '/hr-bordro/borclar', { employee_id: E[16], principal: 12000, installment_count: 6, start_year: 2026, start_month: 6, kind: 'Icra', creditor: 'Demo İcra Dairesi', description: 'Demo icra' }, F);
  const prim = (await api('GET', '/hr-bordro/bilesenler?kind=Kazanc', null, F)).find((x) => x.component_code === 'PRIM');

  await dongu(5, 'Muhasebelesti');
  const p6 = await api('POST', '/hr-bordro/donemler', { year_no: 2026, month_no: 6, timesheet_policy: 'Otomatik' }, F);
  for (const id of [E[2], E[4], E[10]]) {
    const en = await api('POST', '/hr-bordro/ek-kalemler', { period_id: p6.id, employee_id: id, component_id: prim.id, amount: 12000, description: 'Demo performans primi' }, F);
    await api('POST', `/hr-bordro/ek-kalemler/${en.id}/onayla`, {}, F);
  }
  const r6 = await api('POST', '/hr-bordro/calismalar', { period_id: p6.id }, F);
  for (const a of ['hesapla', 'onayla', 'kesinlestir', 'odeme-listesi', 'odeme-tamamla', 'muhasebelestir']) await api('POST', `/hr-bordro/calismalar/${r6.id}/${a}`, {}, F);
  await dongu(7, 'Muhasebelesti');
  await dongu(8, 'Kesin');
  await dongu(9, 'Onaylandi');
  await dongu(10, 'Hesaplandi');
  await dongu(11, 'Hazirlaniyor');
  console.log(`Demo kuruldu: firma id=${F} (${KOD}). Mayıs–Temmuz muhasebeleşti, Ağustos kesin, Eylül onaylı, Ekim hesaplandı, Kasım hazırlanıyor.`);
}

(async () => {
  try {
    if (process.argv.includes('--temizle')) await temizle(); else await kur();
  } catch (e) {
    console.error('HATA:', e.message);
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
})();
