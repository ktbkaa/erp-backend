'use strict';

/**
 * Bordro çalışması iş akışı: Hazırlanıyor → (Puantaj bekliyor) → Hesaplandı → Kontrol bekliyor → Onaylandı
 * → Kesinleşti → Ödemeye aktarıldı → Muhasebeleştirildi (veya İptal). Her geçiş olay günlüğüne yazılır.
 */
const { round2 } = require('./yuvarla');
const { olayYaz, hesaplaCalisma, oncekiKumulatif, httpErr } = require('./hesapService');
const { mahsuplariUygula, mahsuplariGeriAl } = require('./borcService');
const { createJournalEntry, fisTersKayit } = require('../muhasebeMotorService');
const { nextSequenceCode } = require('../../utils/kodUretici');

const ONCE_KESIN = ['Hazirlaniyor', 'PuantajBekliyor', 'Hesaplandi', 'KontrolBekliyor', 'Onaylandi'];
const KESIN_VE_SONRASI = ['Kesin', 'OdemeAktarildi', 'Muhasebelesti'];

async function getRun(client, runId, { lock = true } = {}) {
  const r = await client.query(
    `SELECT r.*, p.year_no, p.month_no, p.start_date, p.end_date, p.period_code
     FROM hr_payroll_runs r JOIN hr_payroll_periods p ON p.id=r.period_id
     WHERE r.id=$1 ${lock ? 'FOR UPDATE OF r' : ''}`,
    [runId],
  );
  if (!r.rows[0]) throw httpErr(404, 'Bordro çalışması bulunamadı.');
  return r.rows[0];
}

async function setStatus(client, run, to, { userCode, type, note = null, payload = null, extra = '', extraVals = [], periodStatus = undefined }) {
  await client.query(`UPDATE hr_payroll_runs SET status=$2 ${extra} WHERE id=$1`, [run.id, to, ...extraVals]);
  if (periodStatus !== null && run.run_type === 'Normal') {
    await client.query(`UPDATE hr_payroll_periods SET status=$2 WHERE id=$1`, [run.period_id, periodStatus || to]);
  }
  await olayYaz(client, { runId: run.id, periodId: run.period_id, companyId: run.company_id, type, from: run.status, to, userCode, note, payload });
}

async function olustur(client, { companyId, periodId, userCode, description = null, runType = 'Normal', parentRunId = null }) {
  const period = (await client.query(`SELECT * FROM hr_payroll_periods WHERE id=$1 AND company_id=$2`, [periodId, companyId])).rows[0];
  if (!period) throw httpErr(404, 'Dönem bulunamadı.');
  if (period.status === 'Iptal') throw httpErr(409, 'İptal edilmiş dönem için çalışma açılamaz.');
  if (runType === 'Normal') {
    if (KESIN_VE_SONRASI.includes(period.status)) {
      throw httpErr(409, 'Kesinleşmiş dönem için yeni çalışma açılamaz; fark/düzeltme bordrosu kullanın.', 'DONEM_KESIN');
    }
    const act = (await client.query(
      `SELECT id, run_no FROM hr_payroll_runs WHERE period_id=$1 AND run_type='Normal' AND status <> 'Iptal'`, [periodId],
    )).rows[0];
    if (act) throw httpErr(409, `Bu dönemde aktif bordro çalışması zaten var (${act.run_no}).`, 'AKTIF_CALISMA_VAR', { mevcut_id: act.id });
  } else {
    const parent = (await client.query(`SELECT * FROM hr_payroll_runs WHERE id=$1 AND company_id=$2`, [parentRunId, companyId])).rows[0];
    if (!parent || !KESIN_VE_SONRASI.includes(parent.status)) throw httpErr(409, 'Fark bordrosu yalnızca kesinleşmiş bir çalışmaya bağlanabilir.');
  }
  const no = await nextSequenceCode(client, 'HR_PAYROLL_RUN');
  const ins = await client.query(
    `INSERT INTO hr_payroll_runs (company_id, period_id, run_no, status, param_set_id, description, run_type, parent_run_id)
     VALUES ($1,$2,$3,'Hazirlaniyor',$4,$5,$6,$7) RETURNING *`,
    [companyId, periodId, no, runType === 'Normal' ? period.param_set_id : null, description, runType, parentRunId],
  );
  await olayYaz(client, { runId: ins.rows[0].id, periodId, companyId, type: 'OLUSTURULDU', to: 'Hazirlaniyor', userCode, payload: { run_type: runType, parent_run_id: parentRunId } });
  return ins.rows[0];
}

async function hesapla(client, runId, { userCode }) {
  return hesaplaCalisma(client, runId, { userCode });
}

/** Puantaj onaysız olduğunda (işlem geri alındıktan sonra) durumu kalıcı olarak işaretler. */
async function puantajBekliyorIsaretle(db, runId, { userCode, adet }) {
  const run = (await db.query(`SELECT * FROM hr_payroll_runs WHERE id=$1`, [runId])).rows[0];
  if (!run || !['Hazirlaniyor', 'PuantajBekliyor', 'Hesaplandi', 'KontrolBekliyor'].includes(run.status)) return;
  await db.query(`UPDATE hr_payroll_runs SET status='PuantajBekliyor' WHERE id=$1`, [runId]);
  if (run.run_type === 'Normal') await db.query(`UPDATE hr_payroll_periods SET status='PuantajBekliyor' WHERE id=$1 AND status IN ('Hazirlaniyor','PuantajBekliyor','Hesaplandi','KontrolBekliyor')`, [run.period_id]);
  await olayYaz(db, { runId, periodId: run.period_id, companyId: run.company_id, type: 'PUANTAJ_BEKLIYOR', from: run.status, to: 'PuantajBekliyor', userCode, payload: { eksik: adet } });
}

/** Kontrol listesi: engelleyenler onayı durdurur, uyarılar bilgi amaçlıdır. */
async function kontrolListesi(client, runId) {
  const run = await getRun(client, runId, { lock: false });
  const blocking = [];
  const warnings = [];
  const lines = (await client.query(
    `SELECT l.*, e.employee_no, e.first_name, e.last_name, e.iban FROM hr_payroll_lines l JOIN hr_employees e ON e.id=l.employee_id WHERE l.run_id=$1`,
    [runId],
  )).rows;
  const sum = lines.reduce((a, l) => ({ gross: a.gross + Number(l.gross_wage), net: a.net + Number(l.net_wage), er: a.er + Number(l.employer_cost) }), { gross: 0, net: 0, er: 0 });
  if (round2(sum.gross) !== round2(run.total_gross) || round2(sum.net) !== round2(run.total_net) || round2(sum.er) !== round2(run.total_employer_cost)) {
    blocking.push({ kod: 'TOPLAM_UYUSMAZ', mesaj: 'Satır toplamları çalışma toplamlarıyla uyuşmuyor; yeniden hesaplayın.' });
  }
  for (const l of lines) {
    const who = `${l.employee_no} ${l.first_name} ${l.last_name}`;
    if (Number(l.net_wage) < 0) blocking.push({ kod: 'NEGATIF_NET', employee_id: l.employee_id, mesaj: `${who}: negatif net ücret` });
    const diff = round2(Number(l.gross_wage) - Number(l.social_security_employee) - Number(l.unemployment_employee) - Number(l.income_tax) - Number(l.stamp_tax) - Number(l.total_personal_deductions) - Number(l.net_wage));
    if (Math.abs(diff) > 0.01 && run.run_type === 'Normal') blocking.push({ kod: 'NET_DENKLEM', employee_id: l.employee_id, mesaj: `${who}: brüt − kesintiler ≠ net (${diff})` });
    for (const w of l.warnings || []) warnings.push({ kod: w, employee_id: l.employee_id, mesaj: `${who}: ${w}` });
    if (!l.iban && Number(l.net_wage) > 0 && run.run_type === 'Normal') warnings.push({ kod: 'IBAN_YOK', employee_id: l.employee_id, mesaj: `${who}: IBAN tanımsız (ödeme listesine alınamaz)` });
  }
  const aktifIds = (await client.query(
    `SELECT e.id, e.employee_no FROM hr_employees e
     WHERE e.company_id=$1 AND e.is_active=TRUE AND e.hire_date <= $2::date AND (e.termination_date IS NULL OR e.termination_date >= $3::date)
       AND NOT EXISTS (SELECT 1 FROM hr_payroll_lines l WHERE l.run_id=$4 AND l.employee_id=e.id)`,
    [run.company_id, run.end_date, run.start_date, runId],
  )).rows;
  if (run.run_type === 'Normal' && aktifIds.length) {
    blocking.push({ kod: 'UCRETSIZ_PERSONEL', mesaj: `${aktifIds.length} aktif personel bordroya alınamadı (ücret tanımı yok): ${aktifIds.slice(0, 10).map((x) => x.employee_no).join(', ')}` });
  }
  const bekleyen = (await client.query(
    `SELECT COUNT(*)::int AS n FROM hr_payroll_entries WHERE period_id=$1 AND status='Bekliyor'`, [run.period_id],
  )).rows[0].n;
  if (bekleyen > 0) blocking.push({ kod: 'EK_KALEM_ONAY_BEKLIYOR', mesaj: `${bekleyen} ek kazanç/kesinti kalemi onay bekliyor.` });
  const prev = (await client.query(
    `SELECT l.employee_id, l.net_wage FROM hr_payroll_lines l JOIN hr_payroll_runs r ON r.id=l.run_id JOIN hr_payroll_periods p ON p.id=r.period_id
     WHERE p.company_id=$1 AND r.run_type='Normal' AND r.status IN ('Kesin','OdemeAktarildi','Muhasebelesti')
       AND (p.year_no*12+p.month_no) = $2`,
    [run.company_id, run.year_no * 12 + run.month_no - 1],
  )).rows;
  const pm = new Map(prev.map((x) => [x.employee_id, Number(x.net_wage)]));
  for (const l of lines) {
    const pv = pm.get(l.employee_id);
    if (pv && pv > 0 && Math.abs(Number(l.net_wage) - pv) / pv > 0.4) {
      warnings.push({ kod: 'NET_DEGISIM_YUKSEK', employee_id: l.employee_id, mesaj: `${l.employee_no}: net ücret önceki aya göre %${Math.round(((Number(l.net_wage) - pv) / pv) * 100)} değişti` });
    }
  }
  return { run_id: runId, status: run.status, ok: blocking.length === 0, blocking, warnings, line_count: lines.length };
}

async function kontrolGonder(client, runId, { userCode }) {
  const run = await getRun(client, runId);
  if (run.status !== 'Hesaplandi') throw httpErr(409, `Kontrole yalnızca Hesaplandı durumundaki çalışma gönderilebilir (${run.status}).`);
  const k = await kontrolListesi(client, runId);
  await setStatus(client, run, 'KontrolBekliyor', { userCode, type: 'KONTROLE_GONDERILDI', payload: { engelleyen: k.blocking.length, uyari: k.warnings.length } });
  return k;
}

async function onayla(client, runId, { userCode, note = null }) {
  let run = await getRun(client, runId);
  if (!['Hesaplandi', 'KontrolBekliyor'].includes(run.status)) {
    throw httpErr(409, `Yalnızca Hesaplandı/Kontrol bekliyor durumundaki çalışma onaylanabilir (${run.status}).`);
  }
  const k = await kontrolListesi(client, runId);
  if (!k.ok) throw httpErr(409, 'Kontrol listesinde engelleyen bulgular var; onaylanamaz.', 'KONTROL_ENGELLI', { detay: k });
  if (run.status === 'Hesaplandi') {
    await setStatus(client, run, 'KontrolBekliyor', { userCode, type: 'KONTROLE_GONDERILDI', payload: { otomatik: true } });
    run = await getRun(client, runId);
  }
  await setStatus(client, run, 'Onaylandi', { userCode, type: 'ONAYLANDI', note, extra: ', approved_by=$3, approved_at=CURRENT_TIMESTAMP', extraVals: [userCode] });
  return getRun(client, runId, { lock: false });
}

async function geriAl(client, runId, { userCode, reason }) {
  const run = await getRun(client, runId);
  if (!['KontrolBekliyor', 'Onaylandi'].includes(run.status)) throw httpErr(409, `Geri alınamaz: ${run.status}`);
  if (!reason) throw httpErr(400, 'Geri alma gerekçesi zorunludur.');
  await setStatus(client, run, 'Hesaplandi', { userCode, type: 'GERI_ALINDI', note: reason, extra: ', approved_by=NULL, approved_at=NULL' });
  return getRun(client, runId, { lock: false });
}

async function kesinlestir(client, runId, { userCode }) {
  const run = await getRun(client, runId);
  if (run.status !== 'Onaylandi') throw httpErr(409, `Yalnızca Onaylandı durumundaki çalışma kesinleştirilebilir (${run.status}).`);
  if (run.run_type === 'Normal') {
    const once = (await client.query(
      `SELECT r.run_no, p.period_code FROM hr_payroll_runs r JOIN hr_payroll_periods p ON p.id=r.period_id
       WHERE p.company_id=$1 AND p.year_no=$2 AND p.month_no < $3 AND r.run_type='Normal' AND r.status = ANY($4::text[])`,
      [run.company_id, run.year_no, run.month_no, ONCE_KESIN],
    )).rows;
    if (once.length) {
      throw httpErr(409, `Önceki dönem(ler) kesinleşmeden bu dönem kesinleştirilemez (kümülatif vergi sırası): ${once.map((o) => o.period_code).join(', ')}`, 'ONCEKI_DONEM_KESIN_DEGIL');
    }
    const lines = (await client.query(`SELECT employee_id, previous_cumulative_base FROM hr_payroll_lines WHERE run_id=$1`, [runId])).rows;
    const fresh = await oncekiKumulatif(client, { employeeIds: lines.map((l) => l.employee_id), year: run.year_no, month: run.month_no, companyId: run.company_id });
    const stale = lines.filter((l) => round2(fresh.get(l.employee_id) || 0) !== round2(l.previous_cumulative_base));
    if (stale.length) {
      throw httpErr(409, `${stale.length} satırda önceki dönem kümülatif matrahı değişmiş; çalışmayı yeniden hesaplayın.`, 'KUMULATIF_ESKI');
    }
    await mahsuplariUygula(client, { runId });
  }
  await setStatus(client, run, 'Kesin', { userCode, type: 'KESINLESTIRILDI', extra: ', finalized_at=CURRENT_TIMESTAMP, finalized_by=$3', extraVals: [userCode] });
  const sonuc = await getRun(client, runId, { lock: false });
  if (run.run_type === 'Fark') {
    await client.query('SAVEPOINT ileri_etki');
    try {
      sonuc.ileri_etki = await ileriEtkiUygula(client, runId, { userCode });
      await client.query('RELEASE SAVEPOINT ileri_etki');
    } catch (err) {
      await client.query('ROLLBACK TO SAVEPOINT ileri_etki');
      sonuc.ileri_etki = { hata: err.message, kod: err.code || null };
      await olayYaz(client, { runId, periodId: run.period_id, companyId: run.company_id, type: 'ILERI_ETKI_HATA', userCode, note: String(err.message).slice(0, 300) });
    }
  }
  return sonuc;
}

/**
 * Kesinleşen fark bordrosunun önceki-ay kümülatif matrah değişimi, aynı yılın sonraki aylarında zaten kesinleşmiş
 * normal bordroların gelir vergisini etkiler. Bu aylar için otomatik "Fark" çalışması açılır ve hesaplanır
 * (onay/kesinleştirme kullanıcıda kalır). Etkisiz çıkan çalışma iptal edilir; açık/kesin bir fark çalışması olan
 * aya dokunulmaz (çift sayım olmasın diye elle işlem gerekir). Açık (kesin olmayan) sonraki çalışmalar yalnızca
 * raporlanır: kesinleştirmeleri KUMULATIF_ESKI ile zaten durur.
 */
async function ileriEtkiUygula(client, farkRunId, { userCode }) {
  const fark = await getRun(client, farkRunId, { lock: false });
  if (fark.run_type !== 'Fark' || !KESIN_VE_SONRASI.includes(fark.status)) {
    throw httpErr(409, 'İleri etki yalnızca kesinleşmiş fark bordrosu için hesaplanır.', 'ILERI_ETKI_UYGUN_DEGIL');
  }
  const plant = (await client.query(`SELECT plant_id FROM hr_payroll_periods WHERE id=$1`, [fark.period_id])).rows[0]?.plant_id ?? null;
  const sonraki = (await client.query(
    `SELECT r.id, r.run_no, r.status, p.id AS period_id, p.month_no, p.period_code
     FROM hr_payroll_runs r JOIN hr_payroll_periods p ON p.id=r.period_id
     WHERE r.company_id=$1 AND r.run_type='Normal' AND r.status <> 'Iptal'
       AND p.year_no=$2 AND p.month_no > $3 AND p.plant_id IS NOT DISTINCT FROM $4
     ORDER BY p.month_no, r.id`,
    [fark.company_id, fark.year_no, fark.month_no, plant],
  )).rows;
  const sonuc = { acilan: [], etkisiz: [], atlanan: [], yeniden_hesaplanacak: [] };
  for (const n of sonraki) {
    if (!KESIN_VE_SONRASI.includes(n.status)) {
      sonuc.yeniden_hesaplanacak.push({ run_id: n.id, run_no: n.run_no, period_code: n.period_code, durum: n.status });
      continue;
    }
    const mevcut = (await client.query(
      `SELECT id, run_no, status FROM hr_payroll_runs WHERE parent_run_id=$1 AND run_type='Fark' AND status <> 'Iptal'`, [n.id],
    )).rows;
    if (mevcut.length) {
      sonuc.atlanan.push({ run_id: n.id, period_code: n.period_code, neden: 'FARK_CALISMASI_VAR', fark_run_no: mevcut.map((m) => m.run_no) });
      continue;
    }
    const yeni = await olustur(client, {
      companyId: fark.company_id, periodId: n.period_id, userCode, runType: 'Fark', parentRunId: n.id,
      description: `İleri etki: ${fark.period_code} fark bordrosu (${fark.run_no}) sonrası kümülatif vergi farkı`,
    });
    const h = await hesaplaCalisma(client, yeni.id, { userCode });
    if (!h.employee_count) {
      await iptal(client, yeni.id, { userCode, reason: 'Kümülatif etki yok (otomatik iptal)' });
      sonuc.etkisiz.push({ period_code: n.period_code, run_no: n.run_no });
    } else {
      sonuc.acilan.push({ period_code: n.period_code, parent_run_no: n.run_no, fark_run_id: yeni.id, fark_run_no: yeni.run_no, personel: h.employee_count });
    }
  }
  await olayYaz(client, {
    runId: farkRunId, periodId: fark.period_id, companyId: fark.company_id, type: 'ILERI_ETKI', userCode,
    payload: { acilan: sonuc.acilan.length, etkisiz: sonuc.etkisiz.length, atlanan: sonuc.atlanan.length, yeniden_hesaplanacak: sonuc.yeniden_hesaplanacak.length },
  });
  return sonuc;
}

async function odemeListesiOlustur(client, runId, { userCode, izinVerEksikIban = false }) {
  const run = await getRun(client, runId);
  if (!['Kesin', 'Muhasebelesti'].includes(run.status)) throw httpErr(409, `Ödeme listesi yalnızca kesinleşmiş çalışmadan üretilir (${run.status}).`);
  const var_ = (await client.query(`SELECT COUNT(*)::int AS n FROM hr_payroll_payments WHERE run_id=$1 AND status <> 'Iptal'`, [runId])).rows[0].n;
  if (var_ > 0) throw httpErr(409, 'Bu çalışma için ödeme listesi zaten oluşturulmuş.', 'ODEME_LISTESI_VAR');
  const lines = (await client.query(
    `SELECT l.id, l.employee_id, l.net_wage, e.iban, e.bank_name, e.employee_no, e.first_name, e.last_name
     FROM hr_payroll_lines l JOIN hr_employees e ON e.id=l.employee_id WHERE l.run_id=$1 AND l.net_wage > 0 ORDER BY e.employee_no`,
    [runId],
  )).rows;
  const eksik = lines.filter((l) => !l.iban);
  if (eksik.length && !izinVerEksikIban) {
    throw httpErr(409, `${eksik.length} personelin IBAN bilgisi yok.`, 'IBAN_EKSIK', { detay: eksik.slice(0, 50).map((x) => ({ employee_id: x.employee_id, employee_no: x.employee_no })) });
  }
  const batch = await nextSequenceCode(client, 'HR_PAY_BATCH');
  for (const l of lines) {
    await client.query(
      `INSERT INTO hr_payroll_payments (company_id, run_id, line_id, employee_id, payment_batch_no, iban, bank_name, amount)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
       ON CONFLICT (run_id, employee_id) DO UPDATE SET status='Bekliyor', amount=EXCLUDED.amount, payment_batch_no=EXCLUDED.payment_batch_no,
         iban=EXCLUDED.iban, bank_name=EXCLUDED.bank_name, line_id=EXCLUDED.line_id, paid_at=NULL`,
      [run.company_id, runId, l.id, l.employee_id, batch, l.iban, l.bank_name, l.net_wage],
    );
  }
  const tot = (await client.query(`SELECT COALESCE(SUM(amount),0) AS t, COUNT(*)::int AS n FROM hr_payroll_payments WHERE run_id=$1 AND status<>'Iptal'`, [runId])).rows[0];
  if (run.status === 'Kesin') {
    await setStatus(client, run, 'OdemeAktarildi', { userCode, type: 'ODEMEYE_AKTARILDI', payload: { batch, adet: tot.n, toplam: Number(tot.t) } });
  } else {
    await olayYaz(client, { runId, periodId: run.period_id, companyId: run.company_id, type: 'ODEME_LISTESI', userCode, payload: { batch, adet: tot.n, toplam: Number(tot.t) } });
  }
  return { batch_no: batch, adet: tot.n, toplam: round2(tot.t), eksik_iban: eksik.length };
}

async function odemeTamamla(client, runId, { userCode, paymentIds = null }) {
  const run = await getRun(client, runId);
  if (!['OdemeAktarildi', 'Muhasebelesti'].includes(run.status)) throw httpErr(409, `Ödeme tamamlanamaz: ${run.status}`);
  const r = await client.query(
    `UPDATE hr_payroll_payments SET status='Odendi', paid_at=CURRENT_TIMESTAMP
     WHERE run_id=$1 AND status='Bekliyor' ${paymentIds ? 'AND id = ANY($2::int[])' : ''} RETURNING id, amount`,
    paymentIds ? [runId, paymentIds] : [runId],
  );
  const kalan = (await client.query(`SELECT COUNT(*)::int AS n FROM hr_payroll_payments WHERE run_id=$1 AND status='Bekliyor'`, [runId])).rows[0].n;
  if (kalan === 0) await client.query(`UPDATE hr_payroll_runs SET paid_at=CURRENT_TIMESTAMP WHERE id=$1`, [runId]);
  await olayYaz(client, { runId, periodId: run.period_id, companyId: run.company_id, type: 'ODEME_YAPILDI', userCode, payload: { adet: r.rows.length, kalan } });
  return { odenen: r.rows.length, toplam: round2(r.rows.reduce((s, x) => s + Number(x.amount), 0)), kalan };
}

const MAP_ZORUNLU = ['GIDER_UCRET', 'GIDER_ISVEREN_SGK', 'SGK_ODENECEK', 'GELIR_VERGISI_ODENECEK', 'PERSONEL_BORC'];

async function hesapEslesmesi(client, companyId) {
  const rows = (await client.query(
    `SELECT m.map_key, m.account_id, a.account_code, a.account_name FROM hr_payroll_account_map m JOIN gl_accounts a ON a.id=m.account_id WHERE m.company_id=$1`, [companyId],
  )).rows;
  return new Map(rows.map((r) => [r.map_key, r]));
}

async function muhasebelestir(client, runId, { userCode }) {
  const run = await getRun(client, runId);
  if (!['Kesin', 'OdemeAktarildi'].includes(run.status)) throw httpErr(409, `Muhasebeleştirme için çalışma kesinleşmiş olmalı (${run.status}).`);
  if (run.journal_entry_id) throw httpErr(409, 'Bu çalışma zaten muhasebeleştirilmiş.', 'MUKERRER_FIS');
  const map = await hesapEslesmesi(client, run.company_id);
  const agg = (await client.query(
    `SELECT COALESCE(NULLIF(e.cost_center_code,''),'-') AS cc,
            SUM(l.gross_wage) AS gross, SUM(l.social_security_employer + l.unemployment_employer) AS er
     FROM hr_payroll_lines l JOIN hr_employees e ON e.id=l.employee_id WHERE l.run_id=$1 GROUP BY 1 ORDER BY 1`, [runId],
  )).rows;
  const t = (await client.query(
    `SELECT COALESCE(SUM(social_security_employee + unemployment_employee),0) AS sgk_emp,
            COALESCE(SUM(social_security_employer + unemployment_employer),0) AS sgk_er,
            COALESCE(SUM(income_tax),0) AS gv, COALESCE(SUM(stamp_tax),0) AS dv, COALESCE(SUM(net_wage),0) AS net,
            COALESCE(SUM(gross_wage),0) AS gross
     FROM hr_payroll_lines WHERE run_id=$1`, [runId],
  )).rows[0];
  const ded = (await client.query(
    `SELECT CASE WHEN i.component_code='AVANS_MAHSUP' THEN 'AVANS' WHEN i.component_code='ICRA' THEN 'ICRA' ELSE 'BORC' END AS grp, SUM(i.amount) AS amt
     FROM hr_payroll_line_items i WHERE i.run_id=$1 AND i.kind='Kesinti' AND i.ref_type IN ('DEBT_INST','ENTRY') GROUP BY 1`, [runId],
  )).rows;
  const dm = Object.fromEntries(ded.map((d) => [d.grp, round2(d.amt)]));
  const needed = [...MAP_ZORUNLU];
  if (dm.AVANS) needed.push('AVANS');
  if (dm.ICRA) needed.push('ICRA');
  if (dm.BORC) needed.push('PERSONEL_BORC_KESINTI');
  const eksik = needed.filter((k) => !map.has(k));
  if (eksik.length) throw httpErr(422, `Muhasebe hesap eşlemesi eksik: ${eksik.join(', ')}`, 'HESAP_ESLEME_EKSIK', { detay: { eksik } });
  const sign = (n) => Number(n);
  const lines = [];
  const desc = `Bordro ${run.period_code} ${run.run_no}`;
  for (const a of agg) {
    const cc = a.cc === '-' ? null : a.cc;
    if (sign(a.gross) !== 0) lines.push({ account_id: map.get('GIDER_UCRET').account_id, debit: round2(a.gross), credit: 0, description: `${desc} ücret gideri`, cost_center: cc });
    if (sign(a.er) !== 0) lines.push({ account_id: map.get('GIDER_ISVEREN_SGK').account_id, debit: round2(a.er), credit: 0, description: `${desc} işveren SGK/işsizlik`, cost_center: cc });
  }
  const cr = (key, amt, text) => { if (round2(amt) !== 0) lines.push({ account_id: map.get(key).account_id, debit: 0, credit: round2(amt), description: `${desc} ${text}` }); };
  cr('SGK_ODENECEK', round2(Number(t.sgk_emp) + Number(t.sgk_er)), 'SGK + işsizlik primleri');
  cr('GELIR_VERGISI_ODENECEK', t.gv, 'gelir vergisi');
  if (round2(t.dv) !== 0) cr(map.has('DAMGA_ODENECEK') ? 'DAMGA_ODENECEK' : 'GELIR_VERGISI_ODENECEK', t.dv, 'damga vergisi');
  if (dm.AVANS) cr('AVANS', dm.AVANS, 'avans mahsubu');
  if (dm.BORC) cr('PERSONEL_BORC_KESINTI', dm.BORC, 'personel borç kesintisi');
  if (dm.ICRA) cr('ICRA', dm.ICRA, 'icra kesintisi');
  cr('PERSONEL_BORC', t.net, 'net ödenecek ücret');
  // Fark bordrosunda negatif tutarlar taraf değiştirerek yazılır
  const norm = lines.map((l) => (l.debit < 0 || l.credit < 0 ? { ...l, debit: Math.abs(Math.min(l.credit, 0)) + Math.max(l.debit, 0), credit: Math.abs(Math.min(l.debit, 0)) + Math.max(l.credit, 0) } : l));
  const fis = await createJournalEntry(client, {
    firmaId: run.company_id, belgeTarihi: String(run.end_date).slice(0, 10), fisTipi: 'Mahsup',
    description: desc, lines: norm, kaynakBelgeTipi: 'HR_BORDRO', kaynakBelgeId: run.id,
    olusturanKullanici: userCode, kesinlestir: true,
  });
  await client.query(`UPDATE hr_payroll_runs SET journal_entry_id=$2, accounted_at=CURRENT_TIMESTAMP WHERE id=$1`, [runId, fis.id]);
  const fresh = await getRun(client, runId);
  await setStatus(client, fresh, 'Muhasebelesti', { userCode, type: 'MUHASEBELESTIRILDI', payload: { fis_id: fis.id, fis_no: fis.document_no, borc: fis.toplam_borc, alacak: fis.toplam_alacak } });
  return { ...fis, run_id: runId };
}

async function iptal(client, runId, { userCode, reason }) {
  const run = await getRun(client, runId);
  if (!reason || String(reason).trim().length < 3) throw httpErr(400, 'İptal gerekçesi zorunludur.');
  if (run.status === 'Iptal') throw httpErr(409, 'Çalışma zaten iptal edilmiş.');
  if (KESIN_VE_SONRASI.includes(run.status)) {
    const paid = (await client.query(`SELECT COUNT(*)::int AS n FROM hr_payroll_payments WHERE run_id=$1 AND status='Odendi'`, [runId])).rows[0].n;
    if (paid > 0) throw httpErr(409, 'Ödemesi yapılmış çalışma iptal edilemez; fark bordrosu kullanın.', 'ODEME_YAPILMIS');
    if (run.journal_entry_id) {
      await fisTersKayit(client, run.journal_entry_id, { kullaniciKodu: userCode, description: `Bordro iptali: ${reason}` });
    }
    await client.query(`UPDATE hr_payroll_payments SET status='Iptal' WHERE run_id=$1`, [runId]);
    if (run.run_type === 'Normal') await mahsuplariGeriAl(client, { runId });
  }
  await setStatus(client, run, 'Iptal', {
    userCode, type: 'IPTAL', note: reason, extra: ', cancelled_at=CURRENT_TIMESTAMP, cancel_reason=$3', extraVals: [reason],
    periodStatus: run.run_type === 'Normal' ? 'Hazirlaniyor' : null,
  });
  return getRun(client, runId, { lock: false });
}

async function farkBordrosuAc(client, runId, { userCode, description }) {
  const parent = await getRun(client, runId, { lock: false });
  return olustur(client, { companyId: parent.company_id, periodId: parent.period_id, userCode, description: description || `Fark bordrosu (${parent.run_no})`, runType: 'Fark', parentRunId: parent.id });
}

module.exports = {
  olustur, hesapla, puantajBekliyorIsaretle, kontrolListesi, kontrolGonder, onayla, geriAl, kesinlestir,
  odemeListesiOlustur, odemeTamamla, muhasebelestir, iptal, farkBordrosuAc, ileriEtkiUygula, getRun,
  hesapEslesmesi, MAP_ZORUNLU,
};
