'use strict';

/**
 * KTB ERP — Denetim Kapanış Raporu (UTF-8 PDF).
 * Bağımsız "Detaylı Sistem Değerlendirme" raporundaki iddiaların doğrulanması, düzeltmeler ve önce/sonra ölçümleri.
 *
 *   node scripts/build-denetim-kapanis-raporu.js
 * Önkoşul: MARVEL verisi (npm run demo:marvel-4ay), /tmp/npm-test-final.log (isteğe bağlı), evidence/yuk-testi.json,
 * evidence/drill-*.json.
 */
require('dotenv').config();
const fs = require('fs');
const path = require('path');
const pool = require('../db');
const { createReport } = require('./lib/raporPdf');

const ROOT = path.join(__dirname, '..');
const EV = path.join(ROOT, 'docs', 'metal-marvel', 'evidence');
const OUT = path.join(ROOT, 'docs', 'metal-marvel', 'KTB_ERP_Denetim_Kapanis_Raporu.pdf');
const ART = '/opt/cursor/artifacts/KTB_ERP_Denetim_Kapanis_Raporu.pdf';
const FIRMA = 8;

const tr = (v, d = 0) => (v == null || v === '' ? '—' : Number(v).toLocaleString('tr-TR', { minimumFractionDigits: d, maximumFractionDigits: d }));
const q = async (sql, p = []) => (await pool.query(sql, p)).rows;
const one = async (sql, p = []) => (await q(sql, p))[0] || {};

function testSonucu() {
  try {
    const t = fs.readFileSync('/tmp/npm-test-final.log', 'utf8');
    const g = (k) => Number((t.match(new RegExp(`^# ${k} (\\d+)`, 'm')) || [])[1] || 0);
    return { toplam: g('tests'), gecen: g('pass'), kalan: g('fail') };
  } catch (_) { return null; }
}

function sonDosya(prefix, ext) {
  try {
    return fs.readdirSync(EV).filter((f) => f.startsWith(prefix) && f.endsWith(ext)).sort().pop();
  } catch (_) { return null; }
}

async function main() {
  const r = createReport('KTB ERP Denetim Kapanış Raporu');

  const aylik = await q(
    `WITH ay AS (SELECT to_char(g, 'YYYY-MM') a FROM generate_series('2026-08-01'::date, '2026-12-01'::date, '1 month') g)
     SELECT ay.a,
       (SELECT count(*) FROM sales_orders WHERE company_id=$1 AND to_char(order_date,'YYYY-MM')=ay.a) siparis,
       (SELECT count(*) FROM invoices WHERE company_id=$1 AND to_char(invoice_date,'YYYY-MM')=ay.a) fatura,
       (SELECT count(*) FROM stock_movements WHERE company_id=$1 AND to_char(movement_date,'YYYY-MM')=ay.a) stok_hareket,
       (SELECT count(*) FROM journal_entries WHERE company_id=$1 AND to_char(document_date,'YYYY-MM')=ay.a) fis,
       (SELECT round(COALESCE(sum(payable_amount),0)) FROM invoices WHERE company_id=$1 AND invoice_type='Satis' AND to_char(invoice_date,'YYYY-MM')=ay.a) satis_tl
     FROM ay ORDER BY ay.a`, [FIRMA]);
  const fis = await one(
    `SELECT count(*)::int adet, COALESCE(sum((SELECT sum(debit) FROM journal_entry_lines l WHERE l.document_id=j.id)),0) borc,
            COALESCE(sum((SELECT sum(credit) FROM journal_entry_lines l WHERE l.document_id=j.id)),0) alacak,
            count(*) FILTER (WHERE (SELECT COALESCE(sum(debit)-sum(credit),0) FROM journal_entry_lines l WHERE l.document_id=j.id)<>0)::int dengesiz,
            count(*) FILTER (WHERE status='Onayli' AND is_locked)::int kesin
       FROM journal_entries j WHERE company_id=$1`, [FIRMA]);
  const altDefter = await one(
    `SELECT (SELECT COALESCE(SUM(CASE WHEN direction ILIKE 'bor%' THEN amount_try ELSE -amount_try END),0) FROM partner_ledger_entries WHERE company_id=$1) cari,
            (SELECT COALESCE(SUM(l.debit-l.credit),0) FROM journal_entry_lines l JOIN journal_entries j ON j.id=l.document_id JOIN gl_accounts a ON a.id=l.account_id
              WHERE j.company_id=$1 AND (a.account_code LIKE '120%' OR a.account_code LIKE '320%')) gl`, [FIRMA]);
  const stok = await one(
    `WITH h AS (SELECT s.item_id, h.warehouse_id, COALESCE(s.stock_status,'Kullanilabilir') st, SUM(s.quantity*COALESCE(s.direction,1)) q
                  FROM stock_movement_lines s JOIN stock_movements h ON h.id=s.movement_id WHERE h.company_id=$1 GROUP BY 1,2,3),
          b AS (SELECT item_id, warehouse_id, stock_status st, SUM(quantity) q FROM stock_balances WHERE company_id=$1 GROUP BY 1,2,3)
     SELECT count(*)::int satir, count(*) FILTER (WHERE abs(COALESCE(h.q,0)-COALESCE(b.q,0))>0.0001)::int farkli,
            (SELECT count(*) FROM stock_balances WHERE company_id=$1 AND quantity<0)::int negatif
       FROM h FULL JOIN b USING (item_id, warehouse_id, st)`, [FIRMA]);
  const maliyet = await one(
    `SELECT count(*)::int emir, COALESCE(sum(standard_cost),0) std, COALESCE(sum(actual_material_cost),0) mat,
            COALESCE(sum(actual_operation_cost),0) op, COALESCE(sum(variance_amount),0) sapma,
            COALESCE(sum(unconsumed_component_count),0)::int eksik_tuketim, COALESCE(sum(zero_cost_item_count),0)::int sifir_maliyet
       FROM production_cost_variances WHERE company_id=$1`, [FIRMA]);
  const kalite = await one(
    `SELECT (SELECT count(*) FROM qc_nonconformances WHERE company_id=$1)::int uygunsuzluk,
            (SELECT count(*) FROM qc_capa WHERE company_id=$1)::int capa,
            (SELECT count(*) FROM qc_capa WHERE company_id=$1 AND nonconformance_id IS NULL AND source_type IS NULL)::int kaynaksiz`, [FIRMA]);
  const personel = await one(
    `SELECT count(*)::int toplam, count(*) FILTER (WHERE collar_type='BeyazYaka')::int beyaz, count(*) FILTER (WHERE collar_type='MaviYaka')::int mavi
       FROM hr_employees WHERE company_id=$1`, [FIRMA]);
  const fatura = await one(
    `SELECT count(*) FILTER (WHERE status='Onayli' AND abs(total_amount-net_amount)>0.01)::int tutarsiz_toplam,
            count(*) FILTER (WHERE invoice_type LIKE '%Iade' AND is_posted)::int iade_fisli,
            count(*) FILTER (WHERE invoice_type LIKE '%Iade')::int iade
       FROM invoices WHERE company_id=$1`, [FIRMA]);
  const yas = await one(
    `SELECT COALESCE(SUM(CASE WHEN invoice_type='SatisIade' THEN -remaining_amount ELSE remaining_amount END),0) acik
       FROM invoices WHERE company_id=$1 AND invoice_type IN ('Satis','SatisIade') AND status<>'Taslak' AND remaining_amount>0.004`, [FIRMA]);

  const test = testSonucu();
  const yukDosya = path.join(EV, 'yuk-testi.json');
  const yuk = fs.existsSync(yukDosya) ? JSON.parse(fs.readFileSync(yukDosya, 'utf8')) : null;
  const drillAd = sonDosya('drill-', '.json');
  const drill = drillAd ? JSON.parse(fs.readFileSync(path.join(EV, drillAd), 'utf8')) : null;
  const tarama = (() => {
    try { return Object.values(JSON.parse(fs.readFileSync(path.join(EV, 'tarama', 'tarama-ozet.json'), 'utf8')).ekranlar); } catch (_) { return []; }
  })();

  r.cover('KTB ERP · 14 Aralık 2026', 'Denetim Kapanış Raporu', [
    'Bağımsız "Detaylı Sistem Değerlendirme ve Ticari Kullanıma Hazırlık Raporu"ndaki bulguların doğrulanması, giderilmesi ve önce/sonra ölçümleri.',
    'Yöntem: her iddia, kaynak kod ve MARVEL veritabanı üzerinde sorgu veya test ile sınandı; yanlış çıkan iddia da açıkça yazıldı. Düzeltme yapılan her bulgu için otomatik test eklendi.',
    'Veri: Metal Marvel Figür Sanayi A.Ş. · 17.08.2026 – 13.12.2026 · yeniden üretilmiş örnek veri (belge tarihleri takvime hizalı).',
  ]);

  r.h1('1. Sonuç özeti');
  r.bullets([
    'Raporun 10 ana iddiasından 6\'sı doğru, 3\'ü kısmen doğru, 1\'i yanlış okuma çıktı. Doğru çıkanların hepsi giderildi.',
    'Doğrulama sırasında rapordan bağımsız olarak iki ciddi güvenlik/doğruluk hatası bulundu ve kapatıldı: iş kuralı yetkisinin sahte kullanıcı başlığıyla aşılabilmesi ve MRP\'nin bileşen ihtiyacını üst mamul stoğunu düşmeden hesaplaması.',
    `Test paketi: ${test ? `${test.gecen}/${test.toplam} geçti, ${test.kalan} kalan` : '—'} (başlangıçta 389). Eklenen testler: mutabakat, stok bütünlüğü/eşzamanlılık, MRP referansı, rol bazlı yetki, hesap güvenliği, rapor ekranı sözleşmesi, detay ve firma kapsamı.`,
    'Hâlâ eksik olan ve kod dışı kanıt gerektiren işler (pilot kullanıcı kabulü, RPO/RTO onayı, üretim hacmi yükü) bölüm 7\'de; canlı geçiş kararı için tamamlanmaları gerekir.',
  ]);

  r.h1('2. Rapor iddiaları ve sonuçları');
  r.table(['#', 'İddia', 'Sonuç', 'Kanıt / yapılan'], [
    ['1', 'Belgelerin dönemsel dağılımı tutarsız (Ağu–Kas fatura/üretim 0)', 'Doğru', 'Tüm stok hareketleri ve faturalar Aralık tarihliydi. Simülasyon her haftanın belgelerini takvime hizalayacak şekilde düzeltildi; fiş dönemleri de taşındı (bölüm 3).'],
    ['2', 'Maliyet sapması (%24,7) açıklanmamış', 'Doğru', 'Sapma verimlilik değil hesaplama sorunuydu: işçilik/makine maliyeti 0, operasyona atanmamış bileşenler tüketilmiyordu. Motor ve örnek veri düzeltildi (bölüm 4).'],
    ['3', 'MM-EPOXY son maliyeti 0', 'Doğru', 'Fiyatsız stok girişi ortalama maliyeti sıfırlıyordu. Motor düzeltildi; kapanışta sıfır maliyet uyarısı eklendi.'],
    ['4', '38 rapor ekranında ilk satırda 404', 'Sayı doğru, şiddet abartılı', 'Veri kaybı yok, ancak gereksiz kayıt isteği atılıyordu. 36 ekran işaretlendi, 2 ekrana ve 1 log ekranına detay ucu eklendi; tarama 0 sorun.'],
    ['5', 'Personel 537, alt toplam 520', 'Doğru', 'Veride 137 + 400 = 537 tutarlıydı; rapor metnindeki sabit 120 yanlıştı, artık veriden hesaplanıyor.'],
    ['6', 'Uygunsuzluk 0 / CAPA 17', 'Doğru (kök neden farklı)', 'Uygunsuzluk kayıtları firma damgası taşımıyordu ve liste firmalar arası karışıyordu. Düzeltildi, geri dolduruldu; CAPA kaynağı zorunlu oldu.'],
    ['7', 'Finansal mutabakat kanıtsız', 'Kısmen doğru', 'Kanıt raporda yoktu; sorgularla doğrulandı: fişler dengeli, alt defter = genel muhasebe, stok defteri = bakiye. Gerçek açıklar (iade fişi, yaşlandırma, tutar anlamı) giderildi. Kontroller artık CI testi.'],
    ['8', 'Yetki negatif testi yok', 'Kısmen yanlış', 'Mevcut testler vardı, ancak rol senaryoları ve kimlik sahteciliği eksikti. Yeni testler bir ciddi açığı (yetki yükseltme) ortaya çıkardı ve kapatıldı.'],
    ['9', '2 kalite trace hatası', 'Yanlış okuma', 'Bilerek üretilmiş negatif sınama kayıtlarıdır; rapora açıklama eklendi.'],
    ['10', 'Yedek, yük, eşzamanlılık, MFA kanıtı yok', 'Kısmen doğru', 'Yedek/tatbikat vardı ve çalıştırılıp kaydedildi. Eşzamanlı çıkış, rollback, yük ve MRP referans testi eklendi; MFA ve hesap kilitleme geliştirildi.'],
  ], [18, 150, 80, 263], { size: 7.5 });

  r.h1('3. Dönemsel dağılım (önce → sonra)');
  r.p('Önce: 510 stok hareketinin tamamı ve tüm faturalar Aralık 2026 tarihliydi. Sonra: her belge türü simülasyon haftasının tarihine yayılır; vade, fiş dönemi ve cari hareket tarihleri birlikte kayar.');
  r.table(['Ay', 'Satış siparişi', 'Fatura', 'Stok hareketi', 'Muhasebe fişi', 'Satış faturası (TL)'],
    aylik.map((x) => [x.a, tr(x.siparis), tr(x.fatura), tr(x.stok_hareket), tr(x.fis), tr(x.satis_tl)]), [70, 85, 70, 90, 90, 106]);
  r.table(['Mutabakat', 'Sonuç'], [
    ['Muhasebe fişi', `${tr(fis.adet)} fiş · borç ${tr(fis.borc)} TL = alacak ${tr(fis.alacak)} TL · dengesiz ${tr(fis.dengesiz)} · kesinleşmiş ${tr(fis.kesin)}`],
    ['Cari alt defter = 120 + 320 hesapları', `${tr(altDefter.cari, 2)} TL = ${tr(altDefter.gl, 2)} TL`],
    ['Stok defteri = stok bakiyesi', `${tr(stok.satir)} (madde, depo, statü) satırı · fark ${tr(stok.farkli)} · negatif bakiye ${tr(stok.negatif)}`],
    ['İade faturaları', `${tr(fatura.iade)} iade · muhasebeleşmiş ${tr(fatura.iade_fisli)}`],
    ['Fatura tutar anlamı', `total_amount ≠ net_amount olan onaylı fatura: ${tr(fatura.tutarsiz_toplam)} (tüm yollarda KDV hariç)`],
    ['Açık alacak (iade düşülmüş)', `${tr(yas.acik, 2)} TL (yaşlandırma ekranı ile aynı)`],
  ], [190, 321]);

  r.h1('4. Üretim maliyeti');
  r.p('Önce: standart 912.330 TL, gerçekleşen 686.700 TL (−%24,7). Operasyon maliyeti sıfırdı; planlı ambalaj ve boya bileşenleri hiçbir operasyonda tüketilmiyor, emir yine de kapanıyordu.');
  r.bullets([
    'İş merkezi süre ve saatlik maliyet (işçilik + makine + genel gider) örnek veriye işlendi; operasyon maliyeti artık hesaba girer.',
    'Hiçbir operasyona atanmamış ürün ağacı kalemleri otomatik tüketilir: ilk operasyonda, ürün bir operasyonun çıktısı (yarı mamul) ise o operasyondan sonraki ilk operasyonda.',
    'Üretim parametresi "malzeme tüketimi zorunlu" açıkken, planlı bileşen tüketilmeden emir kapatılamaz.',
    'Fiyatsız stok girişi ortalama maliyeti değiştirmez. Kapanış kaydına tüketilmeyen bileşen sayısı, sıfır maliyetli malzeme sayısı ve uyarı metni yazılır.',
  ]);
  r.table(['Ölçü', 'Sonra'], [
    ['Kapanan emir (maliyet kaydı)', tr(maliyet.emir)],
    ['Standart maliyet', `${tr(maliyet.std, 2)} TL`],
    ['Gerçekleşen malzeme', `${tr(maliyet.mat, 2)} TL`],
    ['Gerçekleşen operasyon', `${tr(maliyet.op, 2)} TL`],
    ['Sapma', `${tr(maliyet.sapma, 2)} TL (planlı tüketim = gerçekleşen; fark yalnız elle girilen tüketimlerde oluşur)`],
    ['Tüketilmeden kapanan bileşen / sıfır maliyetli kalem', `${tr(maliyet.eksik_tuketim)} / ${tr(maliyet.sifir_maliyet)}`],
  ], [230, 281]);

  r.h1('5. Güvenlik');
  r.h3('Bulunan açıklar');
  r.bullets([
    'Yetki yükseltme (rapor dışı bulgu): satınalma onayı gibi iş kuralı yetkileri kullanıcıyı X-Kullanici-Kodu başlığından veya gövdedeki user_code alanından okuyordu. Yetkisiz bir kullanıcı, kendi geçerli oturumuyla yetkili birinin kodunu göndererek onay verebiliyordu. Kimlik artık yalnızca doğrulanmış oturumdan alınır; ilgili test düzeltmeden önce kırmızı, sonra yeşildir.',
    'Faturalar (/invoices, /belge-yonetimi) oturum açan her kullanıcıya okunabiliyordu; okuma artık modül yetkisi ister.',
    'MFA/OTP kodları denetim kaydında maskelenmiyordu; maskeleme eklendi. Kullanıcı yanıtlarından MFA gizli anahtarı ayıklanır.',
  ]);
  r.h3('Eklenen özellikler');
  r.bullets([
    'Hesap kilitleme: 5 hatalı parola sonrası 15 dakika kilit (423 HESAP_KILITLI); yönetici kilidi açabilir. Eşikler sistem parametresiyle değişir.',
    'İki adımlı doğrulama (TOTP, RFC 6238 test vektörüyle doğrulandı): kurulum, etkinleştirme, girişte kod, kapatma, yönetici sıfırlaması. Giriş ekranı kodu ister.',
    'Parola politikası: uzunluk + en az bir harf ve rakam.',
  ]);

  r.h1('6. Doğruluk ve bütünlük kanıtları (otomatik testler)');
  r.table(['Test dosyası', 'Kanıtladığı'], [
    ['denetim_mutabakat', 'Fiş dengesi, alt defter = genel muhasebe, stok defteri = bakiye, dönemsel dağılım, yaşlandırma = açık bakiye, maliyet kalitesi, uygunsuzluk/CAPA, personel dağılımı'],
    ['denetim_stok_butunluk', '8 paralel çıkış, bakiye 10: tam 3 başarılı; negatif bakiye yok; hatalı belge hiçbir iz bırakmaz (rollback); stok-depo bağı zorunluluğu'],
    ['denetim_mrp_referans', 'Elle hesaplanmış senaryo: mamul net 70, bileşen brüt 140 / net 90, emniyet stoku ile 100'],
    ['denetim_yetki_senaryolari', 'Depo kullanıcısı finans/İK/fatura ucunda 403 + denetim kaydı; onay yetkisi; kimlik sahteciliği; sahte ve süresi dolmuş token'],
    ['hesap_guvenligi', 'TOTP vektörü, parola politikası, kilitleme ve açma, MFA kurulum/giriş/kapatma/sıfırlama'],
    ['denetim_ekran_detay_ve_kapsam', 'Fason detay uçları, uygunsuzluğun firma damgası ve izolasyonu, CAPA kaynağı'],
    ['denetim_rapor_ekran_sozlesmesi', 'Rapor ekranlarında detay isteği atılmaması sözleşmesi'],
  ], [150, 361], { size: 8 });
  r.p(`Ekran taraması: ${tarama.length} ekran · satırı olmayan ${tarama.filter((x) => x.satir === 0).length} · hatalı ${tarama.filter((x) => (x.api_hata || []).length || (x.sayfa_hata || []).length).length} · kayıt-detay 404 ${tarama.filter((x) => (x.detay_yok || []).length).length}.`);

  r.h1('7. Yük, yedek ve geriye kalan işler');
  if (yuk) {
    r.table(['Uç', 'p50 (ms)', 'p95 (ms)', 'Yanıt (KB)', 'Durum'], yuk.sonuclar.map((x) => [x.uc, x.p50_ms, x.p95_ms, Math.round(x.yanit_bayt / 1024), x.ihlal.length ? x.ihlal.join(', ') : 'Geçti']), [190, 60, 60, 80, 121], { size: 8 });
    r.p(`Yük testi: ${yuk.istek_basina_uc} istek / uç, ${yuk.eszamanli} eşzamanlı; eşik p95 ≤ ${yuk.esikler.p95_ms} ms, hata 0. İlk koşuda /stok-hareketleri p95 1.719 ms ile eşiği aştı: her hareket için ayrı sorgu atılıyordu (N+1). İki sorguda toplu yükleme ile p95 305 ms'ye indi ve limit/offset eklendi.`);
  }
  const olcekDosya = path.join(EV, 'yuk-testi-olcek.json');
  if (fs.existsSync(olcekDosya)) {
    const o = JSON.parse(fs.readFileSync(olcekDosya, 'utf8'));
    r.h3('Ölçek testi (sentetik hacim)');
    r.p('Ayrı bir veritabanına 200.000 stok hareketi (+ satır), 60.000 fatura, 30.000 satış siparişi, 15.000 üretim emri, 30.000 kalite emri, 60.000 fiş (+120.000 satır), 80.000 cari hareket ve 300.000 denetim kaydı eklendi (scripts/sql/olcek-veri.sql). İlk koşuda dört uç eşiği aştı: /invoices 45 sn ve 168 MB, /sales_orders 67 sn ve 37 MB, /uretim-emirleri 148 sn ve 17 MB (sınırsız liste + kayıt başına sorgu), /stok-hareket-raporu p95 2,3 sn (planlayıcı tüm tabloyu birleştirip sonradan süzüyordu). Düzeltmeler: liste uçlarına güvenli üst sınır (en yeni 1.500; limit/offset; toplam X-Total-Count; arayüz kesilmeyi bildirir), sipariş ve üretim emri listeleri için toplu yükleme, rapor sorgusunda önce dar kimlik seçimi.');
    r.table(['Uç', 'p50 (ms)', 'p95 (ms)', 'Yanıt (KB)', 'Durum'], o.sonuclar.map((x) => [x.uc, x.p50_ms, x.p95_ms, Math.round(x.yanit_bayt / 1024), x.ihlal.length ? x.ihlal.join(', ') : 'Geçti']), [190, 60, 60, 80, 121], { size: 8 });
    r.p(`Ölçek koşusu: ${o.istek_basina_uc} istek / uç, ${o.eszamanli} eşzamanlı kullanıcı; ihlal ${o.ihlal_sayisi}.`);
  }
  if (drill) {
    r.p(`Geri yükleme tatbikatı: ${drill.ok ? 'başarılı' : 'BAŞARISIZ'} · ${tr(drill.verify.tables_checked)} tablo · ${tr(drill.verify.rows_actual)} / ${tr(drill.verify.rows_expected)} satır eşit · tahmini RTO ${drill.rto_estimate_s} sn (hedef ≤ 3600 sn). Bu değer yerel veri hacmindedir; canlı veri hacminde yeniden ölçülmelidir.`);
  }
  r.h3('Canlıya geçiş öncesi kalanlar');
  r.bullets([
    'Pilot kullanıcı kabul testi (10 senaryo, docs/go-live/PILOT_KABUL_VE_YUK_TESTI.md) gerçek kullanıcılarla yapılmalı ve imzalanmalı.',
    'RPO/RTO hedefleri işletmeyle onaylanmalı; tatbikat canlı veri hacminde ve ayrı sunucuda tekrarlanmalı.',
    'Büyük liste uçları güvenli üst sınırla (en yeni 1.500, limit/offset) çalışır ve arayüz kesilmeyi bildirir; tüm uçlarda genel sayfalama için page_size/page parametresi vardır. Süzgeçler henüz istemci tarafındadır: çok eski kayıtlara ulaşmak için sunucu tarafı süzgeç ileride gerekir.',
    'Örnek veri tek bir firma ve 17 haftalıktır; üretim ölçeğinde (yıllar, yüz binlerce hareket) performans ayrıca ölçülmelidir.',
    'Bu rapor bir mali müşavir görüşü, sızma testi veya bağımsız denetim sertifikası değildir.',
  ]);

  r.h1('8. Dürüstlük notları');
  r.bullets([
    'Önceki turda 38 ekran uyarısını "beklenen" diye geçmiştim; bu, kullanıcıya yansıyan gereksiz istek olduğu için doğru bir sınıflandırma değildi. Düzeltildi.',
    'Değerlendirme sırasında "muhasebe fişleri kesinleşmemiş" demiştim; yanlıştı. Fişler onaylı, kilitli ve yevmiye numaralıdır; journal_entries.is_posted eski bir bayraktır ve motor tarafından kullanılmaz.',
    'MARVEL verisi yeniden üretildi; eski ekran görüntüleri ve rakamlar bu raporun değerleriyle değişmiştir. Sistem ve Örnek Çalışma raporları güncel veriyle yeniden oluşturuldu.',
  ]);

  await r.finish([OUT, ART], 'KTB_ERP_Denetim_Kapanis_Raporu.pdf');
  await pool.end();
  console.log(OUT, (fs.statSync(OUT).size / 1024).toFixed(0), 'KB');
}

main().catch(async (e) => { console.error(e); await pool.end().catch(() => null); process.exit(1); });
