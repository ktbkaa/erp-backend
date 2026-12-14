'use strict';

/**
 * İki UTF-8 PDF üretir:
 *   1) KTB ERP — Sistem Raporu (dal/PR durumu, modül haritası, bulunan hatalar, test ve ekran kapsamı)
 *   2) Metal Marvel — 4 Aylık Canlı Sistem Örneği Raporu (veri, süreç zinciri, ekran görüntüleri)
 *
 *   node scripts/build-marvel-4ay-rapor.js
 * Önkoşul: npm run demo:marvel-4ay -- --tarama çalışmış olmalı (veri + ekran görüntüleri).
 */
require('dotenv').config();
const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');
const pool = require('../db');
const { createReport } = require('./lib/raporPdf');

const ROOT = path.join(__dirname, '..');
const EV = path.join(ROOT, 'docs', 'metal-marvel', 'evidence');
const SHOT = path.join(EV, 'tarama');
const OUT_DIR = path.join(ROOT, 'docs', 'metal-marvel');
const ART_DIR = '/opt/cursor/artifacts';
const FIRMA = 8;

const tr = (v, d = 0) => (v == null || v === '' ? '—' : Number(v).toLocaleString('tr-TR', { minimumFractionDigits: d, maximumFractionDigits: d }));
const tl = (v) => (v == null ? '—' : `${tr(v, 0)} TL`);
const tarih = (v) => (v ? String(v).slice(0, 10).split('-').reverse().join('.') : '—');
const liste = (shot) => path.join(SHOT, 'liste', `${shot}.png`);
const form = (shot) => path.join(SHOT, 'form', `${shot}.png`);

async function q(sql, params = []) {
  return (await pool.query(sql, params)).rows;
}
async function one(sql, params = []) {
  return (await q(sql, params))[0] || {};
}

function sh(cmd) {
  try { return execSync(cmd, { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch (_) { return ''; }
}

const MODUL_SIRA = ['Ana Veri', 'Cari', 'Stok', 'Satınalma', 'Satış', 'Üretim', 'Kalite', 'Finans', 'CRM', 'Proje Yönetimi', 'İnsan Kaynakları', 'Onay Yönetimi', 'Bakım', 'Doküman', 'Sistem'];

async function veri() {
  const d = {};
  d.firma = await one(`SELECT * FROM companies WHERE id=$1`, [FIRMA]);
  d.plant = await one(`SELECT * FROM plants WHERE company_id=$1 ORDER BY id LIMIT 1`, [FIRMA]);
  d.depolar = await q(`SELECT warehouse_code, warehouse_name, warehouse_role FROM warehouses WHERE company_id=$1 ORDER BY id`, [FIRMA]);
  d.is_merkezleri = await q(`SELECT wc.center_code, wc.center_name, (SELECT count(*) FROM work_stations s WHERE s.work_center_id=wc.id)::int AS istasyon FROM work_centers wc WHERE wc.plant_id IN (SELECT id FROM plants WHERE company_id=$1) ORDER BY wc.id`, [FIRMA]);
  d.stoklar = await q(`SELECT item_code, item_name, item_type, uom_code, last_cost, sales_price FROM items WHERE company_id=$1 ORDER BY item_type DESC, item_code`, [FIRMA]);
  d.cariler = await q(`SELECT partner_code, partner_name, partner_type, province, currency_code FROM partners WHERE company_id=$1 ORDER BY partner_type, partner_code`, [FIRMA]);
  d.sayim = await one(`SELECT
      (SELECT count(*) FROM items WHERE company_id=$1) stok, (SELECT count(*) FROM partners WHERE company_id=$1) cari,
      (SELECT count(*) FROM boms WHERE company_id=$1) bom, (SELECT count(*) FROM routings WHERE company_id=$1) rota,
      (SELECT count(*) FROM crm_leads WHERE company_id=$1) aday, (SELECT count(*) FROM crm_opportunities WHERE company_id=$1) firsat,
      (SELECT count(*) FROM crm_contacts WHERE company_id=$1) kontak, (SELECT count(*) FROM crm_activities WHERE company_id=$1) faaliyet,
      (SELECT count(*) FROM sales_quotations WHERE company_id=$1) teklif, (SELECT count(*) FROM sales_orders WHERE company_id=$1) siparis,
      (SELECT count(*) FROM shipment_orders WHERE company_id=$1) sevk, (SELECT count(*) FROM delivery_notes WHERE company_id=$1) irsaliye,
      (SELECT count(*) FROM invoices WHERE company_id=$1 AND invoice_type='Satis') satis_fatura,
      (SELECT count(*) FROM invoices WHERE company_id=$1 AND invoice_type='Alis') alis_fatura,
      (SELECT count(*) FROM invoices WHERE company_id=$1 AND invoice_type IN ('SatisIade','AlisIade')) iade_fatura,
      (SELECT count(*) FROM purchase_requisitions WHERE company_id=$1) sa_talep, (SELECT count(*) FROM purchase_orders WHERE company_id=$1) sa_siparis,
      (SELECT count(*) FROM goods_receipts WHERE company_id=$1) mal_kabul, (SELECT count(*) FROM incoming_inspections WHERE company_id=$1) giris_kontrol,
      (SELECT count(*) FROM production_orders WHERE company_id=$1) uretim_emri, (SELECT count(*) FROM production_receipts pr JOIN production_orders po ON po.id=pr.order_id WHERE po.company_id=$1) uretim_giris,
      (SELECT count(*) FROM qc_orders WHERE company_id=$1) kk_emri, (SELECT count(*) FROM qc_nonconformances WHERE company_id=$1) uygunsuzluk,
      (SELECT count(*) FROM qc_capa WHERE company_id=$1) capa, (SELECT count(*) FROM mrp_runs WHERE company_id=$1) mrp_calisma,
      (SELECT count(*) FROM subcontract_orders WHERE company_id=$1) fason_siparis, (SELECT count(*) FROM stock_movements WHERE company_id=$1) stok_hareket,
      (SELECT count(*) FROM journal_entries WHERE company_id=$1) yevmiye, (SELECT count(*) FROM receipts_payments WHERE company_id=$1) tahsilat,
      (SELECT count(*) FROM hr_employees WHERE company_id=$1) personel,
      (SELECT count(*) FROM hr_employees WHERE company_id=$1 AND collar_type='BeyazYaka') beyaz_yaka,
      (SELECT count(*) FROM hr_employees WHERE company_id=$1 AND collar_type='MaviYaka') mavi_yaka, (SELECT count(*) FROM hr_payroll_runs WHERE company_id=$1) bordro,
      (SELECT count(*) FROM hr_leave_requests WHERE company_id=$1) izin, (SELECT count(*) FROM projects WHERE company_id=$1) proje,
      (SELECT count(*) FROM maintenance_orders WHERE company_id=$1) bakim_is_emri, (SELECT count(*) FROM mnt_equipment WHERE company_id=$1) ekipman,
      (SELECT count(*) FROM mnt_faults WHERE company_id=$1) ariza, (SELECT count(*) FROM mnt_periodic_plans WHERE company_id=$1) periyodik,
      (SELECT count(*) FROM dokumanlar WHERE company_id=$1) dokuman, (SELECT count(*) FROM dokuman_revizyonlari r JOIN dokumanlar d ON d.id=r.dokuman_id WHERE d.company_id=$1) revizyon,
      (SELECT count(*) FROM trace_sessions WHERE company_id=$1) trace, (SELECT count(*) FROM user_sessions WHERE company_id=$1) oturum`, [FIRMA]);
  d.aylik = await q(`
    WITH ay AS (SELECT to_char(g, 'YYYY-MM') AS ay FROM generate_series('2026-08-01'::date, '2026-12-01'::date, interval '1 month') g)
    SELECT ay.ay,
      (SELECT count(*) FROM sales_orders s WHERE s.company_id=$1 AND to_char(s.order_date,'YYYY-MM')=ay.ay) siparis,
      (SELECT COALESCE(sum(total_amount),0) FROM invoices i WHERE i.company_id=$1 AND i.invoice_type='Satis' AND to_char(i.invoice_date,'YYYY-MM')=ay.ay) satis_tutar,
      (SELECT COALESCE(sum(total_amount),0) FROM invoices i WHERE i.company_id=$1 AND i.invoice_type='Alis' AND to_char(i.invoice_date,'YYYY-MM')=ay.ay) alis_tutar,
      (SELECT count(*) FROM purchase_orders p WHERE p.company_id=$1 AND to_char(p.order_date,'YYYY-MM')=ay.ay) sa,
      (SELECT count(*) FROM production_orders p WHERE p.company_id=$1 AND to_char(p.created_at,'YYYY-MM')=ay.ay) uretim,
      (SELECT count(*) FROM maintenance_orders m WHERE m.company_id=$1 AND to_char(m.document_date,'YYYY-MM')=ay.ay) bakim,
      (SELECT count(*) FROM dokumanlar dk WHERE dk.company_id=$1 AND to_char(dk.olusturma_tarihi,'YYYY-MM')=ay.ay) dokuman
    FROM ay ORDER BY ay.ay`, [FIRMA]);
  d.siparis_ornek = await q(`SELECT order_no, order_date, status, total_amount, (SELECT partner_name FROM partners p WHERE p.id=s.partner_id) musteri FROM sales_orders s WHERE company_id=$1 ORDER BY id LIMIT 4`, [FIRMA]);
  d.zincir = await one(`
    SELECT so.order_no AS siparis, (SELECT shipment_no FROM shipment_orders WHERE sales_order_id=so.id ORDER BY id LIMIT 1) sevk,
           (SELECT dn.delivery_note_no FROM delivery_notes dn WHERE dn.source_document_id IN (SELECT id FROM shipment_orders WHERE sales_order_id=so.id) ORDER BY dn.id LIMIT 1) irsaliye,
           (SELECT invoice_no FROM invoices i WHERE i.company_id=$1 AND i.invoice_type='Satis' ORDER BY id LIMIT 1) fatura
    FROM sales_orders so WHERE so.company_id=$1 ORDER BY so.id LIMIT 1`, [FIRMA]).catch(() => ({}));
  d.uretim_ornek = await q(`SELECT order_no, (SELECT item_code FROM items i WHERE i.id=po.item_id) urun, planned_quantity, produced_quantity, status FROM production_orders po WHERE company_id=$1 ORDER BY id LIMIT 6`, [FIRMA]);
  d.maliyet = await one(`SELECT count(*)::int adet, COALESCE(sum(standard_cost),0) standart, COALESCE(sum(actual_material_cost+actual_operation_cost),0) gercek FROM production_cost_variances WHERE company_id=$1`, [FIRMA]);
  d.bakiye = await q(`SELECT w.warehouse_code, w.warehouse_name, count(DISTINCT sb.item_id)::int kalem, COALESCE(sum(sb.quantity),0) miktar FROM stock_balances sb JOIN warehouses w ON w.id=sb.warehouse_id WHERE sb.company_id=$1 AND sb.quantity<>0 GROUP BY 1,2 ORDER BY 1`, [FIRMA]);
  d.ekipman = await q(`SELECT e.equipment_code, e.equipment_name, t.type_name, e.serial_no, e.warranty_end FROM mnt_equipment e JOIN mnt_equipment_types t ON t.id=e.equipment_type_id WHERE e.company_id=$1 ORDER BY e.id`, [FIRMA]);
  d.bakim_ozet = await q(`SELECT order_type, status, count(*)::int adet FROM maintenance_orders WHERE company_id=$1 GROUP BY 1,2 ORDER BY 1,2`, [FIRMA]);
  d.bakim_maliyet = await one(`SELECT
      (SELECT COALESCE(sum(line_total),0) FROM mnt_order_labor WHERE company_id=$1) iscilik,
      (SELECT COALESCE(sum(line_total),0) FROM mnt_order_services WHERE company_id=$1) hizmet,
      (SELECT COALESCE(sum(line_total),0) FROM mnt_order_tools WHERE company_id=$1) alet,
      (SELECT count(*) FROM mnt_order_parts WHERE company_id=$1 AND issued)::int parca_cikis`, [FIRMA]);
  d.bakim_ornek = await q(`SELECT m.order_no, m.document_date, m.status, e.equipment_code, m.description FROM maintenance_orders m LEFT JOIN mnt_equipment e ON e.id=m.equipment_id WHERE m.company_id=$1 AND m.order_type='Ariza' ORDER BY m.document_date, m.id LIMIT 10`, [FIRMA]);
  d.dokumanlar = await q(`SELECT d.dokuman_no, d.dosya_adi, d.dokuman_tipi, d.aktif_revizyon_no, d.olusturma_tarihi, d.silindi_mi, (SELECT string_agg(b.kaynak_modul||':'||COALESCE(b.kaynak_kodu,''), ', ') FROM dokuman_baglantilari b WHERE b.dokuman_id=d.id) baglanti FROM dokumanlar d WHERE d.company_id=$1 ORDER BY d.id`, [FIRMA]);
  d.finans = await one(`SELECT
      (SELECT COALESCE(sum(total_amount),0) FROM invoices WHERE company_id=$1 AND invoice_type='Satis') satis,
      (SELECT COALESCE(sum(total_amount),0) FROM invoices WHERE company_id=$1 AND invoice_type='Alis') alis,
      (SELECT COALESCE(sum(amount),0) FROM receipts_payments WHERE company_id=$1) tahsilat_odeme,
      (SELECT count(*) FROM fixed_assets WHERE company_id=$1) sabit_kiymet,
      (SELECT COALESCE(sum(acquisition_cost),0) FROM fixed_assets WHERE company_id=$1) sabit_kiymet_tutar,
      (SELECT count(*) FROM fin_cash_movements WHERE company_id=$1) nakit_hareket,
      (SELECT count(*) FROM gl_budgets WHERE company_id=$1) butce`, [FIRMA]).catch(() => ({}));
  d.ik = await q(`SELECT d.department_name, count(e.id)::int adet FROM hr_departments d LEFT JOIN hr_employees e ON e.department_id=d.id WHERE d.company_id=$1 GROUP BY 1 ORDER BY 2 DESC`, [FIRMA]);
  d.kullanicilar = await q(`SELECT u.user_code, u.first_name, u.last_name, u.group_code, u.role FROM users u WHERE u.user_code LIKE 'marvel.%' OR u.user_code='owner' ORDER BY u.user_code`);
  d.oturumlar = await q(`SELECT user_code, status, login_at, ip_address, device_info, browser_name, license_held FROM user_sessions WHERE company_id=$1 OR user_code LIKE 'marvel.%' ORDER BY id DESC LIMIT 12`, [FIRMA]);
  d.izModul = await q(`SELECT COALESCE(e.module_name,'—') modul, count(*) olay, round(avg(e.duration_ms))::int ort_ms, count(*) FILTER (WHERE e.severity IN ('ERROR','CRITICAL','Hata','Kritik') OR e.error_code IS NOT NULL) hata, count(DISTINCT e.correlation_id) korelasyon FROM trace_events e JOIN trace_sessions t ON t.id=e.trace_id WHERE t.company_id=$1 GROUP BY 1 ORDER BY 2 DESC LIMIT 12`, [FIRMA]).catch(() => []);
  d.izler = await q(`SELECT trace_no, status, started_at, event_count, error_count, critical_count, result_text, (SELECT user_code FROM users WHERE id=t.user_id) kullanici FROM trace_sessions t WHERE company_id=$1 ORDER BY id DESC LIMIT 8`, [FIRMA]);
  d.lisans = await one(`SELECT license_code, license_name, edition, max_named_users, max_concurrent_users, valid_from, valid_until FROM system_licenses ORDER BY id LIMIT 1`);
  d.audit = fs.existsSync(path.join(EV, 'ekran-veri-denetimi.json')) ? JSON.parse(fs.readFileSync(path.join(EV, 'ekran-veri-denetimi.json'), 'utf8')) : null;
  d.tarama = fs.existsSync(path.join(SHOT, 'tarama-ozet.json')) ? JSON.parse(fs.readFileSync(path.join(SHOT, 'tarama-ozet.json'), 'utf8')) : null;
  d.ek = fs.existsSync(path.join(EV, 'marvel-ek-veri-ozet.json')) ? JSON.parse(fs.readFileSync(path.join(EV, 'marvel-ek-veri-ozet.json'), 'utf8')) : null;
  d.sim = fs.existsSync(path.join(EV, 'marvel-sim-ozet.json')) ? JSON.parse(fs.readFileSync(path.join(EV, 'marvel-sim-ozet.json'), 'utf8')) : null;
  return d;
}

const MODUL_GORSEL = {
  'Ana Veri': [['firmalar', 'Firma kartı'], ['is-yerleri', 'İş yerleri'], ['depolar', 'Depolar'], ['odeme-kosulu-tanimi', 'Ödeme koşulları']],
  Cari: [['cari-kartlari', 'Cari kartları'], ['cari-mutabakat', 'Cari mutabakat']],
  Stok: [['stok-karti', 'Stok kartları'], ['depo-bakiye', 'Depo bakiyeleri'], ['stok-hareketleri', 'Stok hareketleri'], ['stok-serileri', 'Stok serileri'], ['sayim-belgeleri', 'Sayım belgeleri']],
  Satınalma: [['satin-alma-talepleri', 'Satınalma talepleri'], ['satin-alma-siparisleri', 'Satınalma siparişleri'], ['mal-kabuller', 'Mal kabuller'], ['satin-alma-anlasmalari', 'Satınalma anlaşmaları'], ['tedarikci-irsaliyeleri', 'Alış irsaliyeleri'], ['alis-iade-faturalari', 'Alış iade faturaları']],
  Satış: [['satis-teklifleri', 'Satış teklifleri'], ['satis-siparisleri', 'Satış siparişleri'], ['sevk-emirleri', 'Sevk emirleri'], ['satis-faturalari', 'Satış faturaları'], ['satis-iade-faturalari', 'Satış iade faturaları']],
  Üretim: [['bom-agaci', 'Ürün ağacı'], ['uretim-emirleri', 'Üretim emirleri'], ['uretim-planlari', 'Üretim planları'], ['mrp-sonuclar', 'MRP sonuçları'], ['is-istasyonlari', 'İş istasyonları'], ['fason-siparisleri', 'Fason siparişleri'], ['fason-fiyatlari', 'Fason fiyat tarifeleri'], ['hizli-uretim-girisi', 'Hızlı üretim girişi']],
  Kalite: [['kk-emirleri-gkk', 'Giriş kalite kontrol'], ['kk-emirleri-ckk', 'Çıkış kalite kontrol'], ['kk-capa', 'CAPA'], ['kk-stok-planlari', 'Stok kalite planları']],
  Finans: [['muhasebe-belgeleri', 'Muhasebe belgeleri'], ['finans-nakit-hareketleri', 'Nakit hareketleri'], ['banka-mutabakat', 'Banka mutabakatı'], ['sabit-kiymetler', 'Sabit kıymetler'], ['gl-butceler', 'GL bütçeler'], ['finans-yaslandirma', 'Cari yaşlandırma'], ['mizan', 'Mizan']],
  CRM: [['crm-adaylar', 'Adaylar'], ['crm-firsatlar', 'Fırsatlar'], ['crm-kontaklar', 'Kontaklar'], ['crm-faaliyetler', 'Faaliyetler'], ['crm-ajanda', 'Ajanda']],
  'Proje Yönetimi': [['prj-projeler', 'Projeler'], ['prj-backlog', 'Backlog'], ['prj-sprintler', 'Sprintler'], ['prj-riskler', 'Riskler']],
  'İnsan Kaynakları': [['hr-personel', 'Personel'], ['hr-vardiya-atamalari', 'Vardiya atamaları'], ['hr-avanslar', 'Avanslar'], ['hr-zimmetler', 'Zimmetler'], ['hr-isten-cikis', 'İşten çıkış']],
  'Onay Yönetimi': [['onay-yetki-devri', 'Onay yetki devri']],
  Bakım: [['mnt-cati', 'Çatı tanımı'], ['mnt-ekipman', 'Ekipman tanımı'], ['mnt-is-emirleri', 'Bakım iş emirleri'], ['mnt-ariza', 'Arıza bakım'], ['mnt-periyodik', 'Periyodik bakım'], ['mnt-kestirimci', 'Kestirimci bakım'], ['mnt-rapor', 'Bakım rapor özeti']],
  Doküman: [['doc-dokumanlar', 'Doküman yönetimi'], ['doc-tipleri', 'Doküman tipleri'], ['doc-klasorler', 'Klasör tanımları'], ['doc-bildirimler', 'Doküman bildirimleri']],
  Sistem: [['kullanicilar', 'Kullanıcılar'], ['kullanici-takip', 'Kullanıcı takip'], ['trace-izleme', 'Trace izleme'], ['sistem-lisanslar', 'Sistem lisansları'], ['zorunlu-alan-tanimlari', 'Zorunlu alanlar']],
};

/* ---------------------------------------------------------------------- */

async function sistemRaporu(d) {
  const r = createReport('KTB ERP Sistem Raporu');
  const prler = (() => { try { return JSON.parse(sh('gh pr list --state merged --limit 20 --json number,title,mergedAt')); } catch (_) { return []; } })();
  const acik = (() => { try { return JSON.parse(sh('gh pr list --state closed --limit 40 --json number,title,mergedAt')).filter((p) => !p.mergedAt && p.number >= 180 && p.number <= 193).sort((a, b) => b.number - a.number); } catch (_) { return []; } })();
  const mainSon = sh('git log -1 --format=%h\\ %s origin/main');
  const modSay = {};
  if (d.audit) for (const e of d.audit.ekranlar) { modSay[e.modul] = modSay[e.modul] || { toplam: 0, dolu: 0, bos: 0, nesne: 0, hata: 0 }; modSay[e.modul].toplam += 1; modSay[e.modul][e.durum === 'dolu' ? 'dolu' : e.durum === 'bos' ? 'bos' : e.durum === 'nesne' ? 'nesne' : 'hata'] += 1; }

  r.cover('SİSTEM RAPORU', 'KTB ERP — Sistem Durumu ve Doğrulama Raporu', [
    'Bu rapor sistemin son durumunu, dalların ve pull request\'lerin ne olduğunu, bu turda 17 haftalık Marvel sınamasıyla bulunup düzeltilen hataları, test sonuçlarını ve 227 ekranın veri kapsamını anlatır.',
    `Tarih: 13.12.2026 · main: ${mainSon || '—'}`,
    'Kapsam: üretim, MRP, stok, depo/kalite/fason, satış, satınalma, irsaliye, fatura/finans, kullanıcı takip, trace, lisans, bakım ve doküman modülleri.',
  ]);

  r.h1('1. Özet');
  r.bullets([
    'Üretimden dokümana kadar 14 modül dilimi, PR #179–#193 yığını olarak açıktı ve main\'e yansımamıştı. Bu turda yığının tepesi main\'e hızlı ileri sarma ile alındı; PR #179 birleşti, kalan PR\'lerin içeriği artık main\'de.',
    'Marvel firması için 17 haftalık (17.08.2026 – 13.12.2026) sınama koşuldu. Sınama, daha önce testlerin görmediği 29 hata veya eksik buldu (sunucu, veritabanı ve ekran düzeyinde); hepsi düzeltildi ve kritik olanlar için regresyon testi eklendi.',
    `Ekran veri kapsamı: ${d.audit ? d.audit.ozet.dolu : '—'} / ${d.audit ? d.audit.ekranlar.length : '—'} ekran veri içeriyor; kalan ekranlar süzgeç ister (rapor ekranları) veya yardımcı sayfadır.`,
    'Tüm test paketi çalıştırıldı; bu turda eklenen testler dahil sonuçlar bölüm 6\'dadır.',
  ]);

  r.h1('2. Dallar ve pull request durumu');
  r.p('Yığın dallar birbirinin üstüne kuruluydu; her dal bir öncekinin tüm commit\'lerini içerir. En üstteki dal main\'in doğrudan devamı olduğundan birleştirme çakışmasız ve hızlı ileri sarma ile yapıldı.');
  r.table(['PR', 'Başlık', 'Durum'], [
    ...prler.slice(0, 7).map((p) => [`#${p.number}`, p.title, `Birleşti ${tarih(p.mergedAt)}`]),
    ...acik.map((p) => [`#${p.number}`, p.title, 'Kapatıldı (içeriği main\'de)']),
  ], [50, 360, 101]);
  r.p('Bu PR\'lerin base dalları main\'e alındığı için yeni değişiklik taşımıyorlardı; kullanıcı onayıyla 14.12.2026\'da kapatıldı.');
  r.h3('Eski özellik dalları');
  r.p('Uzaktaki eski cursor/* dalları (yaklaşık 186) içerikleri main\'e alındığı için kullanıcı onayıyla 14.12.2026\'da silindi; uzakta yalnız main kaldı.');

  r.h1('3. Modül ve ekran haritası');
  r.p('Aşağıdaki tablo, tarayıcıdaki ekran kataloğunun (MODULES) her ekranını MARVEL firması bağlamında çağırarak üretildi (scripts/audit-ekran-veri.js).');
  r.table(['Modül', 'Ekran', 'Veri var', 'Süzgeç ister / boş', 'Nesne/özet', 'Hata'],
    MODUL_SIRA.filter((m) => modSay[m]).map((m) => [m, modSay[m].toplam, modSay[m].dolu, modSay[m].bos, modSay[m].nesne, modSay[m].hata]),
    [150, 60, 70, 100, 70, 61]);
  const bos = d.audit ? d.audit.ekranlar.filter((e) => e.durum === 'bos' || e.durum === 'hata') : [];
  if (bos.length) {
    r.h3('Veri içermeyen ekranlar ve nedenleri');
    const neden = {
      'stok-hareket-raporu': 'Stok seçilmeden rapor üretmez (zorunlu süzgeç).',
      'mrp-hareket-raporu': 'MRP çalışma no/id seçilmeden rapor üretmez (zorunlu süzgeç).',
      'prj-backlog': 'Bu turda proje seçilmediyse firmanın tüm projelerinin backlog\'unu getirecek şekilde düzeltildi.',
      'sayfa-sorgulari': 'Liste değil, ekran/uç nokta gezgini; liste uç noktası yoktur.',
    };
    r.table(['Ekran', 'Neden'], bos.map((e) => [`${e.modul} / ${e.baslik}`, neden[e.id] || 'Süzgeç gerekir']), [200, 311]);
  }

  r.h1('4. Bu turda bulunan ve düzeltilen hatalar');
  r.p('Hatalar, 17 haftalık Marvel sınaması sırasında sunucu tarafında ve ekranlarda ortaya çıktı. Sınama öncesi 386 testin tamamı geçiyordu; bu hatalar mevcut testlerin görmediği yollardaydı.');
  r.table(['#', 'Belirti', 'Kök neden', 'Düzeltme'], [
    ['1', 'Mal kabul sonrası onaylı kaydı güncelleyince "record new has no field partner_id"', 'PL/pgSQL tetikleyicisi alanı olmayan tabloda NEW.partner_id başvurusunu ifade çözümlenirken doğruluyor; TG_TABLE_NAME koşulu yetmiyor', 'Migration 197: alanlar jsonb üzerinden okunur'],
    ['2', 'Giriş kontrol onayı "Yetersiz kullanılabilir stok" veriyor', 'Kalite kontrollü stok mal kabulde Kalitede girer; onay Kullanilabilir statüsünden çıkış deniyordu', 'incoming_inspections.js: bakiye Kalitede ise o statüden, izinle çıkış'],
    ['3', 'Üretim emri son operasyonda "current transaction is aborted"', 'Maliyet sapması sorgusu olmayan sütunlara (unit_cost, standard_cost) başvuruyordu; hata yutulunca işlem kopuyordu', 'recordCostVariance yeniden yazıldı: gerçek ve standart maliyet kalem son maliyetinden ve iş merkezi saat ücretinden'],
    ['4', 'MRP talep sorgusu hata veriyor', 'Kaldırılmış delivered_quantity_x sütunu', 'delivered_quantity kullanıldı'],
    ['5', 'Bakım yedek parça çıkışı reddediliyor', 'Hareket tipi "Cikis" geçerli değil', 'STOK_CIKIS; test eklendi'],
    ['6', 'Hesap belirleme kuralı oluşturulamıyor', 'company_id zorunlu yapılmıştı, rota yazmıyordu', 'Rota firma bağlamını yazar ve listeler'],
    ['7', 'Vergi kodu ve ödeme koşulu başka firmaya yazılıyor', 'Rota company_id yazmıyor; tetikleyici ilk firmayı veriyordu; kod tekilliği firmalar arası', 'Rotalar firma yazar; migration 198/199: tekillik firma bazlı'],
    ['8', 'Doküman Bildirimleri hep boş', 'Uç nokta nesne dönüyor, liste ekranı dizi bekliyor', 'Düz liste (duz=1) ve ekran güncellendi'],
    ['9', 'Yeni firmada doküman tipi/kuralı yok', 'Tip tohumlaması yalnız belge yüklemede çalışıyordu', 'Liste uçları ilk kullanımda varsayılanları üretir; modül kuralları da tohumlanır'],
    ['10', 'Cari Yaşlandırma ekranı hiç satır göstermiyor', 'Ekran tanımı yanıt anahtarını (satirlar) yanlış alan adıyla veriyordu; satırlarda yön alanı da yoktu', 'listResponseKey düzeltildi, varsayılan yön alacak, satırlara yön eklendi'],
    ['11', 'Proje Backlog/Gantt proje seçilmeden boş', 'Proje zorunlu varsayılıyordu', 'Backlog firmanın tüm projelerini, Gantt son projeyi gösterir'],
    ['12', 'Doküman tanım ekranlarında detay 404', 'Tip/etiket/klasör/kural için tek kayıt ucu yoktu', 'GET /:id uçları eklendi'],
    ['13', 'Onay tipi seçili doküman revizyonu kimse onaylamadan bekliyor', 'Onaycı belirtilmezse hiç onaycı atanmıyordu', 'Onay grubu varsa grup üyeleri atanır'],
    ['14', 'PRJ testleri yerel veritabanında rastgele kırılıyor', 'Test "ilk aktif kullanıcıyı" sıralamasız seçiyordu', 'owner öncelikli, sıralı seçim'],
    ['15', 'Marvel sınaması stok-depo bağı hatalarıyla duruyor', 'Master veri hammaddeyi mal kabul deposuna, mamulü WIP deposuna bağlamıyordu', 'Bağ kuralları süreçle uyumlu tanımlandı (bilinçli seed; sistem bağı kendiliğinden kurmaz)'],
    ['16', 'Stok Hareket Raporu ve MRP Hareket Raporu açılışta boş', 'Stok / MRP çalışması seçimi zorunluydu; ekran ilk açılışta hiçbir şey göstermiyordu', 'Stok seçilmezse firmanın son 300 hareketi, MRP çalışması seçilmezse son çalışma gösterilir; süzgeçler isteğe bağlı'],
    ['17', 'Hızlı üretim girişi reddediliyor', 'Üretim parametresi malzeme tüketimini zorunlu kılıyor; hat deposunda bakiye yoktu', 'Örnek veri hat besleme sayımı yapar, giriş tüketimle kaydedilir (parametre doğru çalışıyor)'],
    ['18', 'Kapanan üretim emirlerinde planlı bileşenler tüketilmemiş; maliyet sapması "tasarruf" görünüyor', 'Operasyona atanmamış ürün ağacı kalemleri hiçbir operasyonda tüketilmiyordu', 'İlk operasyonda (yarı mamulse üretildiği operasyondan sonra) otomatik tüketim; tüketilmeden kapanış üretim parametresi açıksa engellenir; sapma kaydına uyarı alanları'],
    ['19', 'Hammadde son maliyeti 0 oluyor', 'Fiyatsız stok girişi ortalama maliyeti sıfırlıyor/seyreltiyordu', 'Birim maliyeti 0/boş giriş maliyeti değiştirmez; kapanışta sıfır maliyet uyarısı'],
    ['20', 'İş kuralı yetkisi sahte başlıkla aşılabiliyor', 'Onay yetkisi X-Kullanici-Kodu başlığı / gövde user_code ile okunuyordu', 'Kimlik doğrulanmış kullanıcıdan alınır; regresyon testi eklendi'],
    ['21', 'Faturalar oturum açan her kullanıcıya okunuyor', 'Harita /invoices ve /belge-yonetimi için yalnız oturum istiyordu', 'Okuma modül yetkisi ister'],
    ['22', 'Uygunsuzluk kayıtları firmasız; listede firmalar karışıyor (rapor: 0 uygunsuzluk / 17 CAPA)', 'Kayıt company_id damgalamıyor, liste firma süzmüyordu', 'Firma damgası, firma süzgeci, eski kayıtlara geri doldurma (201), CAPA kaynağı zorunlu'],
    ['23', 'MRP bileşen ihtiyacını fazla hesaplıyor (140 yerine 200)', 'Üst mamulün eldeki stoku netlenmeden ürün ağacı patlatılıyordu', 'Eldeki stok + planlı üretim − emniyet havuzu patlatmadan önce düşülür; elle hesaplı referans testi'],
    ['24', 'Stok hareketleri listesi yavaş (500 sorgu, p95 1,7 sn)', 'Her hareket için ayrı başlık+satır sorgusu (N+1)', 'İki sorguda toplu yükleme (p95 0,3 sn); limit/offset eklendi'],
    ['25', 'Cari yaşlandırma tahsilatları ve iadeleri düşmüyor', 'Ödenecek tutar toplanıyor, açık bakiye kullanılmıyordu', 'Açık bakiye (remaining_amount); iade eksi kalem; as_of parametresi'],
    ['26', 'Fatura toplam tutarı oluşturma yoluna göre KDV dahil/hariç', 'İrsaliyeden fatura yolu KDV dahil tutarı total_amount\'a yazıyordu', 'Tüm yollarda total_amount = KDV hariç net; test eklendi'],
    ['27', 'Tüm stok hareketleri ve faturalar Aralık tarihli ("4 aylık" yalnız siparişlerde)', 'Simülasyon belgeleri API\'den bugünün tarihiyle yazıyordu', 'Her haftanın kayıtları simülasyon takvimine hizalanır (belge sırası ve vadeler korunur); fişler doğru döneme taşınır'],
    ['28', '38 rapor ekranında satır açılınca gereksiz 404', 'Salt okunur rapor ekranlarının kayıt-detay ucu yok', 'Bu ekranlar kayıt çağrısı yapmaz (noDetail); eksik 3 detay ucu eklendi; sözleşme testi'],
    ['29', 'Hesap güvenliği eksik', 'Hesap kilitleme, MFA ve parola karmaşıklığı yoktu', 'Hata sonrası geçici kilit, TOTP tabanlı MFA, parola politikası, yönetici kilit/MFA sıfırlama'],
  ], [24, 150, 166, 171]);

  r.h1('5. Marvel sınaması ve veri üretimi');
  r.p('Sınama tek komutla tekrarlanır: npm run demo:marvel-4ay (ekran görüntüleri için -- --tarama). Süreç: MARVEL işlem verisi temizlenir, 17 haftalık süreç koşulur, ardından bakım, doküman, fason, CRM, finans, İK ve sistem verileri eklenir, son olarak ekran kapsamı denetlenir.');
  r.table(['Adım', 'Çıktı'], [
    ['17 haftalık süreç', `${d.sim ? d.sim.api.toplam : '—'} API çağrısı · ${d.sim ? d.sim.api.basarisiz : '—'} beklenen ret (izin bakiyesi)`],
    ['Ek veriler', `${d.ek ? d.ek.istatistik.basarili : '—'} başarılı adım · ${d.ek ? d.ek.istatistik.hatali : '—'} hata`],
    ['Ekran taraması', d.tarama ? `${Object.keys(d.tarama.ekranlar).length} ekran açıldı · sayfa hatası ${Object.values(d.tarama.ekranlar).filter((x) => x.sayfa_hata.length).length}` : '—'],
  ], [160, 351]);

  r.h1('6. Test sonuçları');
  const testLog = fs.existsSync('/tmp/npm-test-final.log') ? fs.readFileSync('/tmp/npm-test-final.log', 'utf8') : '';
  const pick = (k) => (testLog.match(new RegExp(`^# ${k} (\\d+)`, 'm')) || [])[1] || '—';
  r.table(['Ölçü', 'Değer'], [
    ['Toplam test', pick('tests')], ['Geçen', pick('pass')], ['Kalan', pick('fail')], ['İptal', pick('cancelled')],
    ['Yeni regresyon testi', 'tests/marvel_dort_ay_duzeltmeleri.test.js (3 test)'],
  ], [200, 311]);
  r.p('Yerel veritabanında kullanıcı sıralaması değiştiği için ilk koşuda 4 PRJ test dosyası düşmüştü; test kullanıcı seçimi deterministik yapıldı ve yeniden koşuldu.');

  r.h1('7. Bilinen sınırlar ve sonraki işler');
  r.bullets([
    'Ödeme koşulu ve vergi kodu tekilliği firma bazlı oldu; mevcut firmaların eski kayıtları ilk firmada kalmıştır. Yeni firma açılırken standart KDV/ödeme koşulu setinin kopyalanması önerilir.',
    'e_document_events tablosu değiştirilemez olduğundan firma temizliği bu tablodaki olayları silemez; Marvel temizliğinde bu olaylar kalır.',
    'İzin bakiyesi olmayan personelin izni reddedilir (3 ret); bakiye tahakkuku için dönem başı tahakkuk çalıştırılmalıdır.',
    'Büyük liste uçları en yeni 1.500 kayıtla sınırlıdır (limit/offset ile sayfalanır, toplam X-Total-Count başlığında; arayüz kesilmeyi bildirir). Süzgeçler istemci tarafında olduğundan çok eski kayıtlar için sunucu tarafı süzgeç ileride gerekir.',
    'Yaşlandırma vade kovaları fatura vadesine göre hesaplanır; kısmi tahsilat bakiyeden düşer, ancak tahsilat-fatura eşleştirmesi manuel yapılan ödemelerde kullanıcıya bağlıdır.',
  ]);
  const out = path.join(OUT_DIR, 'KTB_ERP_Sistem_Raporu.pdf');
  await r.finish([out, path.join(ART_DIR, 'KTB_ERP_Sistem_Raporu.pdf')], 'KTB_ERP_Sistem_Raporu.pdf');
  return out;
}

/* ---------------------------------------------------------------------- */

async function marvelRaporu(d) {
  const r = createReport('Metal Marvel 4 Aylık Canlı Sistem Örneği');
  const s = d.sayim;
  r.cover('ÖRNEK ÇALIŞMA RAPORU', 'Metal Marvel Figür Sanayi A.Ş. — 4 Aylık Canlı Sistem Örneği', [
    'Dönem: 17.08.2026 – 13.12.2026 (17 hafta). Aynı firma için sipariş toplamadan üretime, kaliteden finansa, bakımdan dokümana, kullanıcı oturumlarından trace kayıtlarına kadar bütün modüller tek bir senaryoda çalıştırıldı.',
    'Bu raporun amacı ekranlara girildiğinde ne görüleceğini, her verinin hangi ekrandan ve hangi belge zincirinden geldiğini göstermektir.',
    'Veriler uygulamanın kendi API\'leri üzerinden girildi; stok yalnız belge ve hareketle değişti. Ekran görüntüleri çalışan uygulamadan alındı.',
  ]);

  r.h1('1. Firma ve yöntem');
  r.h2('1.1 Firma profili');
  r.p('Metal Marvel Figür Sanayi A.Ş., Gebze Organize Sanayi Bölgesi\'nde koleksiyon figürü üreten orta ölçekli bir firmadır. Zamak 3 (Zn-Al) basınçlı döküm ve alüminyum 6061 CNC işleme ile 1/6 ölçekli süperkahraman figürleri üretir; boya, montaj ve numaralı kutulama ile limited seri olarak satar.');
  r.table(['Alan', 'Değer'], [
    ['Firma', `${d.firma.company_code} — ${d.firma.company_name}`], ['İş yeri', `${d.plant.plant_code} — ${d.plant.plant_name}`],
    ['Personel', `${tr(s.personel)} (${tr(s.beyaz_yaka)} beyaz yaka, ${tr(s.mavi_yaka)} mavi yaka)`], ['Lisans', `${d.lisans.license_code} — ${d.lisans.edition}, ${d.lisans.max_named_users} adlı kullanıcı, geçerlilik ${tarih(d.lisans.valid_from)}–${tarih(d.lisans.valid_until)}`],
    ['Dönem', '17.08.2026 – 13.12.2026'],
  ], [130, 381]);
  r.h2('1.2 Yöntem ve kaynaklar');
  r.bullets([
    'Süreç simülasyonu 17 hafta boyunca her hafta CRM → teklif → sipariş → satınalma → mal kabul → kalite → üretim → sevk → irsaliye → fatura zincirini işletir; ay sonlarında tahsilat/ödeme, sayım, fason ve iade yapar.',
    'Ek veri betiği bakım, doküman, fason, CRM, finans, İK, proje, trace ve oturum kayıtlarını aynı döneme yayar.',
    'Kalite, bakım ve doküman içerikleri yayımlanmış kaynaklara dayanır (aşağıdaki bağlantılar).',
  ]);
  r.table(['Konu', 'Kaynak', 'Kullanıldığı yer'], [
    ['Zamak döküm kusurları (porozite, çapak, soğuk birleşme)', 'jaterson.com/manufacturing/zinc-die-casting-process-alloys-quality-control.html; micrometal.it (zinc die casting defects)', 'Görsel muayene kabul kriterleri dokümanı, NCR nedenleri'],
    ['Zamak 3 bileşimi ve sıcaklıkları (Al 3,7–4,3 %, Mg 0,02–0,06 %, ergime 381–387 °C, döküm 400–430 °C)', 'kastdiecast.com/materials/zamak-3-zinc; NADCA alaşım verisi; metallurgyzone.com', 'Giriş kontrol planı kriterleri, proses parametre kartı'],
    ['Döküm makinesi bakım kontrol listesi (günlük/haftalık/aylık, atış sayacı)', 'technocratsmachinery.com; fiss-machines.com; muju.com/knowledge/572', 'Periyodik bakım planları, bakım talimatları, kestirimci limitler'],
    ['Toz boya kürleme (180 °C, 10–20 dk), ön işlem sırası', 'Akzo Nobel Interpon ve IGP-DURA teknik veri sayfaları; ganeshmultitech.com', 'Boya hattı iş talimatı'],
  ], [165, 190, 156]);

  r.h1('2. Organizasyon ve ana veri');
  r.h2('2.1 Depolar ve iş merkezleri');
  r.table(['Depo', 'Ad', 'Rol'], d.depolar.map((x) => [x.warehouse_code, x.warehouse_name, x.warehouse_role]), [150, 220, 141]);
  r.table(['İş merkezi', 'Ad', 'İstasyon'], d.is_merkezleri.map((x) => [x.center_code, x.center_name, x.istasyon]), [130, 310, 71]);
  r.shot(liste('depolar'), 'Şekil 1. Depolar listesi.', { maxH: 230 });
  r.h2('2.2 Stok kartları');
  r.table(['Kod', 'Ad', 'Tip', 'Birim', 'Son maliyet', 'Satış fiyatı'], d.stoklar.map((x) => [x.item_code, x.item_name, x.item_type, x.uom_code, tr(x.last_cost, 0), tr(x.sales_price, 0)]), [95, 190, 65, 40, 60, 61]);
  r.shot(liste('stok-karti'), 'Şekil 2. Stok kartları listesi.', { maxH: 280 });
  r.h2('2.3 Cari kartlar');
  r.table(['Kod', 'Unvan', 'Tür', 'İl', 'PB'], d.cariler.filter((x, i, a) => a.findIndex((y) => y.partner_name === x.partner_name) === i).map((x) => [x.partner_code, x.partner_name, x.partner_type, x.province, x.currency_code]), [60, 240, 70, 80, 61]);
  r.shot(liste('cari-kartlari'), 'Şekil 3. Cari kartlar.', { maxH: 280 });

  r.h1('3. Satış, satınalma ve üretim zinciri');
  r.table(['Kayıt', 'Adet'], [
    ['CRM aday / fırsat / kontak / faaliyet', `${s.aday} / ${s.firsat} / ${s.kontak} / ${s.faaliyet}`], ['Satış teklifi / sipariş', `${s.teklif} / ${s.siparis}`],
    ['Sevk emri / irsaliye', `${s.sevk} / ${s.irsaliye}`], ['Satış faturası / iade faturası', `${s.satis_fatura} / ${s.iade_fatura}`],
    ['Satınalma talebi / sipariş / mal kabul', `${s.sa_talep} / ${s.sa_siparis} / ${s.mal_kabul}`], ['Giriş kontrol / kalite emri', `${s.giris_kontrol} / ${s.kk_emri}`],
    ['Üretim emri / üretim girişi', `${s.uretim_emri} / ${s.uretim_giris}`], ['MRP çalışması', s.mrp_calisma], ['Fason sipariş', s.fason_siparis], ['Stok hareketi', s.stok_hareket],
    ['Uygunsuzluk / CAPA', `${s.uygunsuzluk} / ${s.capa}`], ['Muhasebe fişi', s.yevmiye],
  ], [300, 211]);
  r.h2('3.1 Aylık özet');
  r.table(['Ay', 'Satış siparişi', 'Satış faturası', 'Alış faturası', 'SA siparişi', 'Üretim emri', 'Bakım iş emri', 'Doküman'],
    d.aylik.map((x) => [x.ay, x.siparis, tl(x.satis_tutar), tl(x.alis_tutar), x.sa, x.uretim, x.bakim, x.dokuman]), [55, 55, 90, 90, 55, 55, 55, 56]);
  r.h2('3.2 Örnek belge zinciri');
  r.p(`İlk haftanın zinciri: satış siparişi ${d.zincir.siparis || '—'} → sevk ${d.zincir.sevk || '—'} → irsaliye ${d.zincir.irsaliye || '—'} → fatura ${d.zincir.fatura || '—'}. Her halkada belge numarası numaratörden, firma ve iş yeri damgasıyla gelir.`);
  r.table(['Sipariş', 'Tarih', 'Müşteri', 'Durum', 'Tutar'], d.siparis_ornek.map((x) => [x.order_no, tarih(x.order_date), x.musteri, x.status, tl(x.total_amount)]), [70, 70, 200, 70, 101]);
  r.shot(liste('satis-siparisleri'), 'Şekil 4. Satış siparişleri.', { maxH: 270 });
  r.shot(form('satis-siparisleri'), 'Şekil 5. Satış siparişi kartı.', { maxH: 270 });
  r.shot(liste('satin-alma-siparisleri'), 'Şekil 6. Satınalma siparişleri.', { maxH: 270 });
  r.shot(liste('mal-kabuller'), 'Şekil 7. Mal kabuller.', { maxH: 270 });
  r.h2('3.3 Üretim, MRP ve maliyet');
  r.table(['Emir', 'Ürün', 'Planlanan', 'Üretilen', 'Durum'], d.uretim_ornek.map((x) => [x.order_no, x.urun, tr(x.planned_quantity), tr(x.produced_quantity), x.status]), [80, 140, 90, 90, 111]);
  r.p(`Kapanan ${d.maliyet.adet} üretim emri için maliyet sapması kaydı oluştu: standart ${tl(d.maliyet.standart)}, gerçekleşen ${tl(d.maliyet.gercek)}. Malzeme maliyeti kalem son maliyetinden, operasyon maliyeti iş merkezi saat ücretinden hesaplanır.`);
  r.shot(liste('uretim-emirleri'), 'Şekil 8. Üretim emirleri.', { maxH: 270 });
  r.shot(liste('mrp-sonuclar'), 'Şekil 9. MRP sonuçları.', { maxH: 270 });
  r.shot(liste('uretim-planlari'), 'Şekil 10. Üretim planları.', { maxH: 250 });
  r.shot(liste('fason-siparisleri'), 'Şekil 11. Fason siparişleri.', { maxH: 250 });
  r.shot(liste('fason-fiyatlari'), 'Şekil 12. Fason fiyat tarifeleri.', { maxH: 250 });
  r.h2('3.4 Stok bakiyeleri');
  r.table(['Depo', 'Ad', 'Kalem', 'Miktar'], d.bakiye.map((x) => [x.warehouse_code, x.warehouse_name, x.kalem, tr(x.miktar, 0)]), [130, 200, 60, 121]);
  r.shot(liste('depo-bakiye'), 'Şekil 13. Depo bakiyeleri.', { maxH: 250 });
  r.shot(liste('stok-hareketleri'), 'Şekil 14. Stok hareketleri.', { maxH: 250 });
  r.h2('3.5 Kalite');
  r.p('Giriş kontrol (alaşım külçe), çıkış kontrol (figür) ve uygunsuzluk/CAPA kayıtları kalite modülündedir. Giriş kontrol planı Zamak 3 bileşim sınırlarını (Al 3,7–4,3 %, Mg 0,02–0,06 %, Cu ≤ 0,10 %, Pb ≤ 0,005 %) kullanır.');
  r.shot(liste('kk-emirleri-gkk'), 'Şekil 15. Giriş kalite kontrol emirleri.', { maxH: 250 });
  r.shot(liste('kk-capa'), 'Şekil 16. CAPA kayıtları.', { maxH: 250 });

  r.h1('4. Bakım yönetimi');
  r.p(`Gebze fabrikasındaki ${s.ekipman} ekipman, 6 lokasyon ve 3 sorumlu ekip tanımlandı. Dört ayda ${s.ariza} arıza bildirimi (her biri aynı işlemde iş emri açtı), ${s.periyodik} periyodik plan ve kestirimci limitler çalıştırıldı; toplam ${s.bakim_is_emri} bakım iş emri oluştu.`);
  r.table(['Kod', 'Ekipman', 'Tip', 'Seri no', 'Garanti bitiş'], d.ekipman.map((x) => [x.equipment_code, x.equipment_name, x.type_name, x.serial_no, tarih(x.warranty_end)]), [50, 235, 80, 90, 56], { size: 7.5 });
  r.table(['İş emri tipi', 'Durum', 'Adet'], d.bakim_ozet.map((x) => [x.order_type, x.status, x.adet]), [200, 200, 111]);
  r.p(`Maliyet kalemleri: işçilik ${tl(d.bakim_maliyet.iscilik)}, dış hizmet ${tl(d.bakim_maliyet.hizmet)}, alet ${tl(d.bakim_maliyet.alet)}; ${d.bakim_maliyet.parca_cikis} yedek parça çıkışı stok hareketi oluşturdu.`);
  r.table(['İş emri', 'Tarih', 'Ekipman', 'Durum', 'Arıza'], d.bakim_ornek.map((x) => [x.order_no, tarih(x.document_date), x.equipment_code, x.status, x.description]), [60, 55, 55, 65, 276], { size: 7.5 });
  for (const [id, cap] of [['mnt-cati', 'Çatı tanımı'], ['mnt-lokasyon', 'Lokasyon tanımı'], ['mnt-ekipman', 'Ekipman tanımı'], ['mnt-is-emirleri', 'Bakım iş emirleri'], ['mnt-ariza', 'Arıza bakım'], ['mnt-periyodik', 'Periyodik bakım'], ['mnt-kestirimci', 'Kestirimci bakım'], ['mnt-olcum', 'Ölçüm tanımları'], ['mnt-cihaz', 'Ölçüm cihazları'], ['mnt-rapor', 'Bakım rapor özeti'], ['mnt-tarihce', 'Bakım tarihçesi']]) {
    r.shot(liste(id), `Şekil — ${cap} (liste).`, { maxH: 240 });
  }
  r.shot(form('mnt-is-emirleri'), 'Şekil — Bakım iş emri kartı.', { maxH: 270 });
  r.shot(form('mnt-ekipman'), 'Şekil — Ekipman kartı.', { maxH: 270 });

  r.h1('5. Doküman yönetimi');
  r.p(`${s.dokuman} doküman (${s.revizyon} revizyon dahil) tip, klasör, etiket ve ERP bağlantısı ile yüklendi. Belgeler gerçek PDF dosyalarıdır; bakım talimatları, kalite planları, sözleşmeler, sertifikalar ve prosedürler içerir. Bakım iş emirlerine ve ekipmanlara bağlı belgeler ilgili kartın Ek Belgeler bölümünde görünür.`);
  r.table(['No', 'Dosya', 'Tip', 'Rev.', 'Tarih', 'Bağlantı'], d.dokumanlar.map((x) => [x.dokuman_no, x.dosya_adi, x.dokuman_tipi, x.aktif_revizyon_no, tarih(x.olusturma_tarihi), (x.baglanti || '').slice(0, 40) + (x.silindi_mi ? ' (çöp)' : '')]), [70, 175, 45, 28, 55, 138], { size: 7 });
  for (const [id, cap] of [['doc-dokumanlar', 'Doküman yönetimi listesi'], ['doc-tipleri', 'Doküman tipleri'], ['doc-klasorler', 'Klasörler'], ['doc-kurallar', 'Uygulama doküman kuralları'], ['doc-bildirimler', 'Doküman bildirimleri (süresi yaklaşan/dolan, onay bekleyen)']]) {
    r.shot(liste(id), `Şekil — ${cap}.`, { maxH: 250 });
  }
  r.shot(form('doc-dokumanlar'), 'Şekil — Doküman kartı.', { maxH: 270 });

  r.h1('6. Finans, İK, CRM ve proje');
  r.table(['Gösterge', 'Değer'], [
    ['Satış faturaları toplamı', tl(d.finans.satis)], ['Alış faturaları toplamı', tl(d.finans.alis)], ['Tahsilat/ödeme hareketleri toplamı', tl(d.finans.tahsilat_odeme)],
    ['Sabit kıymet', `${d.finans.sabit_kiymet} kayıt · ${tl(d.finans.sabit_kiymet_tutar)}`], ['Nakit hareketi', d.finans.nakit_hareket], ['GL bütçesi', d.finans.butce],
    ['Bordro çalışması', s.bordro], ['İzin talebi', s.izin], ['Proje', s.proje],
  ], [260, 251]);
  r.table(['Departman', 'Personel'], d.ik.map((x) => [x.department_name, x.adet]), [350, 161]);
  for (const [id, cap] of [['muhasebe-belgeleri', 'Muhasebe belgeleri'], ['finans-nakit-hareketleri', 'Nakit hareketleri'], ['banka-mutabakat', 'Banka mutabakatı'], ['sabit-kiymetler', 'Sabit kıymetler'], ['gl-butceler', 'GL bütçeler'], ['finans-yaslandirma', 'Cari yaşlandırma'], ['hr-personel', 'Personel'], ['hr-vardiya-atamalari', 'Vardiya atamaları'], ['hr-avanslar', 'Avanslar'], ['crm-firsatlar', 'CRM fırsatlar'], ['crm-faaliyetler', 'CRM faaliyetler'], ['prj-projeler', 'Projeler'], ['prj-backlog', 'Proje backlog']]) {
    r.shot(liste(id), `Şekil — ${cap}.`, { maxH: 240 });
  }

  r.h1('7. Kullanıcı, oturum, trace ve lisans');
  r.table(['Kullanıcı', 'Ad', 'Grup', 'Rol'], d.kullanicilar.map((x) => [x.user_code, `${x.first_name || ''} ${x.last_name || ''}`.trim(), x.group_code, x.role]), [120, 180, 110, 101]);
  r.table(['Kullanıcı', 'Durum', 'Giriş', 'Tarayıcı', 'Lisans tutuyor'], d.oturumlar.map((x) => [x.user_code, x.status, String(x.login_at).slice(0, 16).replace('T', ' '), x.browser_name || '—', x.license_held ? 'Evet' : 'Hayır']), [110, 70, 120, 140, 71]);
  if (d.izModul && d.izModul.length) {
    r.p('Trace olayları modül bazında (toplam olay, ortalama süre, hata ve ayrı korelasyon kimliği sayısı):');
    r.table(['Modül', 'Olay', 'Ort. ms', 'Hata', 'Korelasyon'], d.izModul.map((x) => [x.modul, x.olay, x.ort_ms ?? '—', x.hata, x.korelasyon]), [200, 80, 80, 70, 81]);
  }
  r.p('Not: trace kayıtlarındaki iki "hata" bilerek üretilmiş negatif sınamadır (olmayan kayıt ve geçersiz tahsilat tarihi isteği); sistemin hatayı yakalayıp izlediğini göstermek içindir.');
  r.table(['Trace', 'Kullanıcı', 'Durum', 'Olay', 'Hata', 'Kritik', 'Sonuç'], d.izler.map((x) => [x.trace_no, x.kullanici, x.status, x.event_count, x.error_count, x.critical_count, x.result_text]), [110, 100, 70, 45, 45, 45, 96]);
  for (const [id, cap] of [['kullanicilar', 'Kullanıcılar'], ['kullanici-gruplari', 'Kullanıcı grupları'], ['kullanici-takip', 'Kullanıcı takip (açık oturumlar)'], ['trace-izleme', 'Trace izleme'], ['sistem-lisanslar', 'Sistem lisansları'], ['firma-lisanslar', 'Firma lisans atamaları'], ['audit-log', 'Denetim kaydı']]) {
    r.shot(liste(id), `Şekil — ${cap}.`, { maxH: 240 });
  }

  r.h1('8. Ekran galerisi');
  r.p('Her modülün öne çıkan ekranları, MARVEL firması seçiliyken alınmış görüntülerle aşağıdadır.');
  for (const mod of MODUL_SIRA) {
    const list = MODUL_GORSEL[mod];
    if (!list) continue;
    r.h2(mod);
    for (const [id, cap] of list) {
      if (!fs.existsSync(liste(id))) continue;
      r.shot(liste(id), `${mod} · ${cap}`, { maxH: 235 });
    }
  }

  r.h1('9. Kapsam ve tekrar');
  const tk = d.tarama ? Object.values(d.tarama.ekranlar) : [];
  r.table(['Ölçü', 'Değer'], [
    ['Taranan menü ekranı', tk.length], ['Satırı olan liste', tk.filter((x) => x.satir > 0).length],
    ['Süzgeç/parametre bekleyen liste', tk.filter((x) => x.satir === 0).length],
    ['Sayfa (JavaScript) hatası', tk.filter((x) => x.sayfa_hata && x.sayfa_hata.length).length],
    ['Kayıt detayı ucu olmayan salt okunur rapor ekranı (ilk satır açılınca 404)', tk.filter((x) => (x.detay_yok || []).length).length],
  ], [340, 171]);
  r.bullets([
    'Tekrarlama: npm run demo:marvel-4ay -- --tarama (sunucu ayakta). Sonra node scripts/build-marvel-4ay-rapor.js.',
    'Yalnız denetim: npm run qa:ekran-denetim · yalnız tarama: npm run qa:marvel-tarama.',
    'Betikler MARVEL işlem verisini temizler; firma, iş yeri ve depo iskeleti ile kullanıcı yetkileri korunur.',
  ]);
  const out = path.join(OUT_DIR, 'KTB_ERP_Marvel_4_Aylik_Ornek_Raporu.pdf');
  await r.finish([out, path.join(ART_DIR, 'KTB_ERP_Marvel_4_Aylik_Ornek_Raporu.pdf')], 'KTB_ERP_Marvel_4_Aylik_Ornek_Raporu.pdf');
  return out;
}

async function main() {
  const d = await veri();
  const a = await sistemRaporu(d);
  const b = await marvelRaporu(d);
  for (const f of [a, b]) console.log(f, (fs.statSync(f).size / 1048576).toFixed(1), 'MB');
  await pool.end();
}

main().catch(async (e) => { console.error(e); await pool.end().catch(() => null); process.exit(1); });
