'use strict';

/**
 * MARVEL — İK yan ekranları, proje backlog/sprint/risk, onay yetki devri ve zorunlu alan tanımları.
 */
const {
  START, addDays, workday, step, post, get, rows, log, pool, rng,
} = require('./marvel-ek-common');

async function seedIk(ctx) {
  log('\n=== İK, proje ve yetki yan ekranları ===');
  const f = ctx.firma;
  const out = {};
  const r = rng(8501);
  const emp = ctx.employees;

  // Vardiya atamaları (döküm A / CNC B)
  const vardiyalar = rows(await get(ctx, '/hr-takvim/vardiyalar'));
  const hedef = emp.filter((e) => ['Üretim Döküm', 'Üretim CNC'].includes(e.department_name)).slice(0, 36);
  for (const [i, e] of hedef.entries()) {
    const v = vardiyalar[i % Math.max(vardiyalar.length, 1)];
    if (!v) break;
    await step(`vardiya atama ${e.employee_no}`, () => post(ctx, '/hr-takvim/vardiya-atamalari', {
      employee_id: e.id, shift_id: v.id, start_date: addDays(START, 0), end_date: i % 6 === 0 ? addDays(START, 60) : null,
    }, 'marvel.ik'));
  }

  // Avanslar
  for (const [i, e] of emp.filter((x) => x.department_name !== 'Yönetim').slice(0, 8).entries()) {
    const av = await step(`avans ${e.employee_no}`, () => post(ctx, '/hr-bordro/avanslar', {
      employee_id: e.id, request_date: workday(addDays(START, 20 + i * 11)), amount: 3000 + i * 750, currency_code: 'TRY',
      description: ['Acil ihtiyaç', 'Kira avansı', 'Eğitim gideri', 'Sağlık gideri'][i % 4],
    }, 'marvel.ik'));
    if (av?.id && i < 5) await step(`avans onay ${av.id}`, () => post(ctx, `/hr-bordro/avanslar/${av.id}/onayla`, {}, 'marvel.ik'));
  }

  // Zimmetler
  const varliklar = [['LP-001', 'Dizüstü bilgisayar'], ['TEL-014', 'Cep telefonu'], ['EL-032', 'El terminali (barkod)'], ['KKD-210', 'Kişisel koruyucu donanım seti'], ['ARC-02', 'Şirket aracı'], ['KRT-101', 'Kartlı geçiş kartı']];
  for (const [i, [kod, ad]] of varliklar.entries()) {
    const e = emp[(i * 7) % emp.length];
    await step(`zimmet ${kod}`, () => post(ctx, '/hr-ise-alim/zimmetler', {
      employee_id: e.id, asset_code: kod, asset_name: ad, assigned_at: workday(addDays(START, 8 + i * 9)), description: 'İşe başlangıç zimmeti',
    }, 'marvel.ik'));
  }

  // İşten çıkış
  let nedenler = rows(await get(ctx, '/hr-ise-alim/cikis-nedenleri'));
  if (!nedenler.length) {
    for (const [kod, ad, kidem] of [['ISTIFA', 'İstifa', false], ['SONLANDIRMA', 'İşveren feshi', true], ['EMEKLILIK', 'Emeklilik', true]]) {
      const n = await step(`çıkış nedeni ${kod}`, () => post(ctx, '/hr-ise-alim/cikis-nedenleri', {
        reason_code: kod, reason_name: ad, severance_default: kidem, notice_default: kidem, requires_document: kidem, is_active: true,
      }, 'marvel.ik'));
      if (n) nedenler.push(n);
    }
  }
  for (const [i, e] of emp.filter((x) => x.department_name === 'Üretim CNC').slice(0, 3).entries()) {
    const neden = nedenler[i % Math.max(nedenler.length, 1)];
    await step(`işten çıkış ${e.employee_no}`, () => post(ctx, '/hr-ise-alim/cikislar', {
      employee_id: e.id, notice_date: addDays('2026-10-01', i * 12), last_work_date: addDays('2026-10-15', i * 12), termination_date: addDays('2026-10-15', i * 12),
      reason_code: neden?.reason_code || 'ISTIFA', reason_name: neden?.reason_name || 'İstifa', unused_leave_days: 4 + i, status: i < 2 ? 'Onayli' : 'Taslak',
      description: 'Çıkış mülakatı yapıldı, zimmetler teslim alındı.',
    }, 'marvel.ik'));
  }

  // Proje backlog / sprint / risk (mevcut projelere)
  const projeler = (await pool.query('SELECT id, project_code FROM projects WHERE company_id=$1 ORDER BY id', [f.id])).rows;
  const proje = projeler[0];
  if (proje) {
    for (const [i, baslik] of ['Yeni seri kalıp tasarımı', 'Boya hattı verim iyileştirme', 'Atış sayacı entegrasyonu', 'Müşteri portalı gereksinimleri', 'Depo barkod geçişi', 'Enerji tüketimi izleme'].entries()) {
      await step(`proje işi ${i}`, () => post(ctx, '/prj-isler', {
        project_id: proje.id, title: baslik, plan_start_date: addDays(START, 30 + i * 12), plan_end_date: addDays(START, 55 + i * 12), estimated_hours: 24 + i * 8,
        assignee_user_id: ctx.users['marvel.proje']?.id || ctx.users.owner?.id,
      }, 'marvel.proje'));
    }
    for (const [i, p] of projeler.slice(0, 4).entries()) {
      const sp = await step(`sprint ${i}`, () => post(ctx, '/prj-sprintler', {
        project_id: p.id, sprint_name: `Sprint ${i + 1} — ${['Tasarım', 'Prototip', 'Pilot üretim', 'Seri üretim'][i]}`, start_date: addDays(START, i * 14 + 1), end_date: addDays(START, i * 14 + 14),
        capacity_hours: 80, goal: 'Dönem hedeflerini tamamla',
      }, 'marvel.proje'));
      await step(`risk ${i}`, () => post(ctx, '/prj-riskler', {
        project_id: p.id, title: ['Tedarik süresi sapması', 'Kalıp aşınması', 'Boya renk tutarsızlığı', 'Kur riski'][i], probability: ['Medium', 'High', 'Low', 'Medium'][i], impact: ['High', 'High', 'Medium', 'Medium'][i],
        mitigation: ['Alternatif tedarikçi', 'Yedek kalıp ve önleyici bakım', 'Parti bazlı renk onayı', 'Sözleşmede kur sabitleme'][i], description: 'Proje risk kaydı',
      }, 'marvel.proje'));
    }
  }

  // Onay yetki devri
  const kul = ctx.users;
  await step('yetki devri 1', () => post(ctx, '/onay-yetki-devirleri', {
    delegator_user_id: kul['marvel.finans']?.id, delegate_user_id: kul.owner?.id, start_date: '2026-12-14', end_date: '2026-12-26', description: 'Yıllık izin dönemi vekâleti', is_active: true,
  }));
  await step('yetki devri 2', () => post(ctx, '/onay-yetki-devirleri', {
    delegator_user_id: kul['marvel.sa']?.id, delegate_user_id: kul['marvel.planlama']?.id, start_date: '2026-10-05', end_date: '2026-10-16', description: 'Eğitim dönemi vekâleti', is_active: false,
  }));

  // Zorunlu alan tanımları
  for (const [ekran, alan, etiket] of [
    ['mnt-ekipman', 'serial_no', 'Seri numarası'], ['mnt-ariza', 'description', 'Arıza açıklaması'], ['doc-dokumanlar', 'aciklama', 'Açıklama'],
    ['cari-kartlari', 'tax_id', 'Vergi numarası'], ['hr-personel', 'iban', 'IBAN'],
  ]) {
    await step(`zorunlu alan ${ekran}.${alan}`, () => post(ctx, '/zorunlu-alan-tanimlari', {
      screen_id: ekran, screen_title: ekran, field_key: alan, field_label: etiket, is_required: true, is_active: true,
    }));
  }
  log('  İK ve yetki yan ekranları tamam');
  return out;
}

module.exports = { seedIk };
