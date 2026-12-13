'use strict';

/**
 * MARVEL — Doküman Yönetimi (DOC) 4 aylık veri.
 * Belgeler gerçek PDF olarak üretilir (PDFKit, DejaVu Sans, UTF-8). İçerikler zamak döküm kalite ölçütleri
 * ve basınçlı döküm makinesi bakım kontrol listeleri gibi yayımlanmış kaynaklardan uyarlanmıştır.
 */
const PDFDocument = require('pdfkit');
const {
  START, addDays, workday, ts, step, post, get, rows, log, pool,
} = require('./marvel-ek-common');

const FONT = '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf';
const FONT_BOLD = '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf';

function pdfBase64(title, subtitle, sections) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 56, info: { Title: title, Author: 'Metal Marvel Figür Sanayi A.Ş.' } });
    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks).toString('base64')));
    doc.on('error', reject);
    doc.registerFont('B', FONT);
    doc.registerFont('BB', FONT_BOLD);
    doc.font('BB').fontSize(16).fillColor('#0b3d5c').text(title);
    doc.moveDown(0.2).font('B').fontSize(9).fillColor('#64748b').text(subtitle);
    doc.moveDown(0.8);
    for (const [head, body] of sections) {
      doc.font('BB').fontSize(11).fillColor('#1e4d6b').text(head);
      doc.moveDown(0.2).font('B').fontSize(10).fillColor('#1a2330');
      for (const line of [].concat(body)) doc.text(line, { paragraphGap: 3 });
      doc.moveDown(0.6);
    }
    doc.end();
  });
}

const BELGELER = [
  // [tip, ad, başlık, alt, bölümler, kaynak modül|null, kaynak seçici, gün ofseti, geçerlilik bitiş, hashtag]
  ['MNT', 'dm-gunluk-bakim-kontrol-listesi.pdf', 'Döküm Makinesi Günlük Bakım Kontrol Listesi', 'MNT-TLM-001 · Rev.02', [
    ['Amaç', 'Vardiya başında döküm makinelerinin güvenli ve kararlı çalışmasını sağlamak.'],
    ['Kontroller', [
      '1. Hidrolik yağ seviyesi ve sıcaklığı göstergeden okunur; olağan değerin üzerindeki sıcaklık kayda geçirilir.',
      '2. Makine altı ve çevresinde yağ kaçağı aranır (hortum bağlantıları, silindirler, kapama ünitesi).',
      '3. Güvenlik kapıları, emniyet kilitleri ve acil stop ilk atıştan önce denenir.',
      '4. Piston ucu ve şot kovanı aşınma, çizilme ve metal birikmesi yönünden incelenir; onaylı yağlayıcı uygulanır.',
      '5. Kalıp soğutma ve sprey hatları tıkanıklık yönünden kontrol edilir; sprey deseni, süresi ve miktarı doğrulanır.',
      '6. İlk çevrimlerde pompa ve kapama ünitesindeki olağan dışı sesler dinlenir.',
    ]],
    ['Kayıt', 'Her makine için tarih, kontrolü yapan, okunan değerler ve değişen parçalar kayıt altına alınır.'],
  ], 'EKIPMAN', 0, 365, '#bakim #dokum #gunluk'],
  ['MNT', 'dm-haftalik-aylik-bakim-plani.pdf', 'Haftalık ve Aylık Bakım Planı', 'MNT-TLM-002 · Rev.01', [
    ['Haftalık', ['Hortum ve bağlantı elemanlarında çatlak, aşınma, sızıntı kontrolü', 'Tie-bar ve toggle yağlama hatları', 'Yağ soğutucu ve su hatlarında kireç/tıkanma', 'Kalıp bağlama cıvataları ve ejektör plakası bağlantıları']],
    ['Aylık', ['Hidrolik yağ numunesi: kirlilik, su içeriği, renk değişimi', 'Akümülatör azot ön basıncı', 'Platen paralelliği ve kapama kuvveti', 'Tüm gresleme noktaları (lityum ve molibden disülfür gres)']],
    ['Sayaç bazlı', 'Piston ucu, şot kovanı ve toggle burçları takvime ek olarak atış sayacına göre izlenir.'],
  ], 'EKIPMAN', 1, 365, '#bakim #plan'],
  ['MNT', 'hidrolik-yag-analiz-raporu-2026-10.pdf', 'Hidrolik Yağ Analiz Raporu — Ekim 2026', 'MNT-LAB-014', [
    ['Numune', 'DM-01 hidrolik tankı, 10.10.2026, tank altından alınmıştır.'],
    ['Sonuç', ['Su içeriği: %0,06 (sınır %0,10)', 'Temizlik sınıfı ISO 4406: 18/16/13', 'Viskozite: değişim yok', 'Karar: yağ uygun, filtre elemanı bir sonraki planlı bakımda değiştirilecek.']],
  ], 'EKIPMAN', 0, 180, '#bakim #analiz'],
  ['MNT', 'kompresor-servis-formu-2026-11.pdf', 'Vidalı Kompresör Servis Formu', 'MNT-SRV-021', [
    ['Yapılan işler', ['Emiş filtresi ve ayırıcı eleman değiştirildi', 'Kondens tahliye vanası temizlendi', 'Yağ ve filtre değişimi yapıldı']],
    ['Not', 'Bir sonraki servis 4.000 çalışma saati veya 6 ay sonra.'],
  ], 'EKIPMAN', 11, 365, '#bakim #servis'],
  ['KALITE', 'zamak-gorsel-muayene-kabul-kriterleri.pdf', 'Zamak Döküm Figür Görsel Muayene Kabul Kriterleri', 'KK-PLN-007 · Rev.03', [
    ['Kapsam', 'Tüm döküm figürler %100 görsel muayeneden geçer. Kozmetik yüzeyler A bölgesi, görünmeyen yüzeyler C bölgesi olarak sınıflandırılır.'],
    ['Kusurlar', [
      'Gaz porozitesi: yuvarlak, düzgün cidarlı kabarcık. A bölgesinde kabul edilmez; boya sonrası kabarma riski vardır.',
      'Çekme porozitesi: kalın kesitlerde düzensiz boşluk. Gerekirse kesit alınarak veya X-ray ile doğrulanır.',
      'Soğuk birleşme: iki metal cephesinin kaynaşmadığı keskin çizgi; çatlakla karıştırılabilir. A bölgesinde kabul edilmez.',
      'Çapak: ayrım çizgisi boyunca ince metal zar. Kalıp kapama kuvveti ve kalıp aşınması incelenir.',
      'Eksik dolum: ince kenar veya ayrıntının tamamlanmaması.',
    ]],
    ['Aksiyon', 'Kusur tekrarında yalnızca basınç artırılmaz; yolluk, havalandırma, ısıl denge ve metal durumu birlikte değerlendirilir.'],
  ], 'KALITE', null, 730, '#kalite #muayene'],
  ['KALITE', 'giris-kontrol-plani-alasim.pdf', 'Giriş Kontrol Planı — Zn-Al Alaşım Külçe', 'KK-PLN-003', [
    ['Kontroller', ['Sertifika ve parti numarası doğrulaması', 'Kimyasal bileşim (Al, Mg, Cu, Pb, Cd, Sn) laboratuvar raporu', 'Külçe yüzey temizliği ve nem', 'Örnekleme: parti başına 5 külçe']],
    ['Karar', 'Kabul / koşullu kabul / red. Red kararında tedarikçiye uygunsuzluk bildirimi (NCR) açılır.'],
  ], 'KALITE', null, 730, '#kalite #giris'],
  ['KALITE', 'kalibrasyon-sertifikasi-kumpas.pdf', 'Kalibrasyon Sertifikası — Dijital Kumpas 0–150 mm', 'KAL-2026-0412', [
    ['Cihaz', 'Dijital kumpas, seri no DK-0412, çözünürlük 0,01 mm.'],
    ['Sonuç', 'Ölçüm belirsizliği ±0,02 mm. Cihaz kullanıma uygundur. Sonraki kalibrasyon: 12 ay sonra.'],
  ], 'FIRMA', null, 120, '#kalite #kalibrasyon'],
  ['KALITE', 'iso9001-sertifika-ozeti.pdf', 'ISO 9001:2015 Kalite Yönetim Sistemi Sertifikası (Özet)', 'SRT-2025-118', [
    ['Kapsam', 'Çinko alaşımlı ve alüminyum koleksiyon figürlerinin tasarımı, dökümü, CNC işlemesi, yüzey işlemi ve montajı.'],
    ['Geçerlilik', 'İlk belgelendirme 15.03.2025; gözetim denetimi her yıl.'],
  ], 'FIRMA', null, 400, '#kalite #iso'],
  ['PRD', 'dokum-proses-parametre-karti-ironman.pdf', 'Döküm Proses Parametre Kartı — Iron Man 1/6', 'PRD-PRM-011 · Rev.04', [
    ['Alaşım', 'Zamak 3 (ASTM B86 AG-40A), ergime aralığı 381–387 °C; ergiyik sıcaklığı 415–430 °C.'],
    ['Parametreler', ['Kalıp sıcaklığı 180–220 °C', 'Enjeksiyon hızı: yavaş faz 0,3 m/s, hızlı faz 1,6 m/s', 'Kalıp ayırıcı sprey: 1,2 sn, seyreltme 1:80', 'Çevrim süresi hedefi: 14 sn']],
    ['Notlar', 'Soğuk birleşme gözlenirse yolluk kesiti, kalıp sıcaklığı ve sprey süresi birlikte gözden geçirilir.'],
  ], 'URETIM_EMRI', 0, 365, '#uretim #parametre'],
  ['PRD', 'cnc-islem-plani-spiderman.pdf', 'CNC İşleme Planı — Spider-Man 1/6 Gövde', 'PRD-CNC-006', [
    ['Hammadde', 'Alüminyum 6061-T6 çubuk, Ø60.'],
    ['Operasyonlar', ['OP10 yüzey tornalama', 'OP20 kaba frezeleme', 'OP30 hassas frezeleme (±0,05)', 'OP40 çapak alma ve eloksal hazırlık']],
  ], 'URETIM_EMRI', 1, 365, '#uretim #cnc'],
  ['PRD', 'boya-hatti-is-talimati.pdf', 'Boya ve Kurutma Hattı İş Talimatı', 'PRD-BYA-002', [
    ['Hazırlık', 'Yağ giderme, kumlama ve ön ısıtma sonrasında parçalar askıya alınır.'],
    ['Boya', 'Metalik boya püskürtme kabininde iki kat; ara kurutma 12 dk, son kurutma parça sıcaklığında 180 °C / 10–20 dk (toz boya veri sayfası aralığı).'],
  ], 'FIRMA', null, 365, '#uretim #boya'],
  ['SAL', 'kaplan-cerceve-satis-sozlesmesi.pdf', 'Çerçeve Satış Sözleşmesi — Kaplan Koleksiyon Dünyası', 'SZL-2026-014', [
    ['Taraflar', 'Metal Marvel Figür Sanayi A.Ş. (satıcı) ve Kaplan Koleksiyon Dünyası (alıcı).'],
    ['Şartlar', ['Sipariş başına asgari 100 adet', 'Ödeme: fatura tarihinden 30 gün', 'Teslim: fabrika teslim, kutulu ve numaralı', 'Fiyat listesi çeyrek dönemlerde güncellenir']],
  ], 'CARI', 'musteri', 365, '#satis #sozlesme'],
  ['SOZLESME', 'geekzone-bayi-sozlesmesi.pdf', 'Bayi Sözleşmesi — GeekZone Figür Mağazaları', 'SZL-2026-019', [
    ['Kapsam', 'Perakende zinciri için limited seri figür dağıtımı, vitrin ve iade koşulları.'],
    ['İade', 'Hasarlı teslim 10 gün içinde bildirilir; kalite iade akışı ile işlenir.'],
  ], 'CARI', 'musteri2', 365, '#satis #bayi'],
  ['PUR', 'alasim-tedarik-anlasmasi.pdf', 'Alaşım Tedarik Anlaşması — Anadolu Alaşım Tedarik A.Ş.', 'TED-2026-007', [
    ['Kapsam', 'Zamak 3 külçe, aylık çekiş 4–6 ton, LME bazlı fiyat formülü.'],
    ['Kalite', 'Her partide kimyasal analiz sertifikası zorunludur; uygunsuz parti iade edilir.'],
  ], 'CARI', 'tedarikci', 365, '#satinalma #anlasma'],
  ['PUR', 'ambalaj-tedarik-teklifi.pdf', 'Ambalaj Tedarik Teklifi — Hero Paketleme', 'TKL-2026-033', [
    ['Ürün', 'Limited Edition kutu, EVA iç taşıyıcı, numaralı sertifika kartı.'],
    ['Fiyat', 'Adet fiyatı 85 TL; 500 adet üzeri %6 iskonto.'],
  ], 'CARI', 'tedarikci3', 200, '#satinalma #teklif'],
  ['FIN', 'teminat-mektubu-ozeti.pdf', 'Teminat Mektubu Özeti', 'TM-2026-005', [
    ['Bilgiler', 'Garanti Bankası Gebze Şubesi, tutar 250.000 TL, vade 12 ay.'],
  ], 'FIRMA', null, 300, '#finans #teminat'],
  ['IK', 'is-sagligi-guvenligi-egitim-katilim-formu.pdf', 'İş Sağlığı ve Güvenliği Eğitimi Katılım Formu', 'IK-ISG-2026-04', [
    ['Konular', ['Sıcak metal ile çalışma ve KKD', 'Kalıp değişiminde kilitleme-etiketleme', 'Yangın ve acil durum tahliye planı']],
    ['Katılım', '86 çalışan katıldı; sertifikalar özlük dosyalarına işlenmiştir.'],
  ], 'PERSONEL', 0, 365, '#ik #isg'],
  ['IK', 'is-sozlesmesi-sablonu.pdf', 'Belirsiz Süreli İş Sözleşmesi Şablonu', 'IK-SZL-001', [
    ['Not', 'Şablon, işe alım sürecinde kullanılır; kişisel bilgiler dosyaya işlenmez.'],
  ], 'PERSONEL', 1, 365, '#ik #sablon'],
  ['INV', 'depo-yerlesim-plani.pdf', 'Depo Yerleşim ve Raf Planı', 'DEP-PLN-003', [
    ['Bölgeler', ['Giriş: mal kabul ve kontrol bekleme alanı', 'Hammadde: alaşım külçe ve alüminyum çubuk', 'Mamul ve sevk: kutulama ve sevk hazırlık']],
  ], 'FIRMA', null, 365, '#depo #plan'],
  ['GEN', 'tesis-acil-durum-plani.pdf', 'Tesis Acil Durum Planı', 'GEN-ADP-001', [
    ['Senaryolar', ['Yangın', 'Hidrolik yağ sızıntısı', 'Eritme ocağı taşması', 'Elektrik kesintisi']],
    ['Sorumlu', 'İSG uzmanı ve vardiya amirleri.'],
  ], 'IS_YERI', null, 365, '#genel #acil'],
  ['GEN', 'kalip-bakim-talimati.pdf', 'Kalıp Bakım ve Saklama Talimatı', 'KLP-TLM-004', [
    ['Temizlik', 'Her 5.000 atışta ayırma çizgisi ve havalandırma kanalları temizlenir.'],
    ['Saklama', 'Kalıplar antipas yağı ile rafta saklanır; kalıp kartı güncellenir.'],
  ], 'LOKASYON', 2, 365, '#kalip #bakim'],
  ['GEN', 'musteri-sikayet-proseduru.pdf', 'Müşteri Şikâyeti ve İade Prosedürü', 'GEN-PRS-009', [
    ['Akış', 'Şikâyet kaydı → kök neden → düzeltici faaliyet (CAPA) → müşteri bilgilendirmesi.'],
  ], 'FIRMA', null, 365, '#kalite #sikayet'],
  ['FIN', 'kur-riski-politikasi.pdf', 'Döviz ve Kur Riski Politikası', 'FIN-POL-002', [
    ['Esas', 'İhracat tahsilatlarında TCMB döviz alış kuru esas alınır; kur farkı muhasebeleştirilir.'],
  ], 'FIRMA', null, 365, '#finans #politika'],
  ['MNT', 'toz-boya-firin-bakim-talimati.pdf', 'Toz Boya Fırını Bakım Talimatı', 'MNT-TLM-008', [
    ['Haftalık', 'Isıtıcı elemanlar, sirkülasyon fanı ve termokupl okumaları kontrol edilir.'],
    ['Aylık', 'Fırın içi temizlenir; sıcaklık dağılımı ölçülür.'],
  ], 'EKIPMAN', 9, 365, '#bakim #firin'],
];

async function seedDokuman(ctx) {
  log('\n=== Doküman Yönetimi (4 ay) ===');
  const out = { belge: 0, revizyon: 0, paylasim: 0 };
  const f = ctx.firma;

  await step('tipleri hazırla', () => get(ctx, '/api/dokuman-tipleri'));
  const klasorler = {};
  for (const [ad, ust] of [['Bakım', null], ['Kalite', null], ['Üretim', null], ['Sözleşmeler', null], ['İnsan Kaynakları', null], ['Genel', null], ['Bakım / Talimatlar', 'Bakım'], ['Kalite / Planlar', 'Kalite']]) {
    klasorler[ad] = await step(`klasör ${ad}`, () => post(ctx, '/api/dokuman-klasorleri', {
      klasor_adi: ad.includes(' / ') ? ad.split(' / ')[1] : ad, klasor_tipi: 'GENEL', ust_klasor_id: ust ? klasorler[ust]?.id : null,
    }));
  }
  const etiketler = {};
  for (const [kod, ad, tip] of [['PROJE', 'Proje kodu', 'YAZI'], ['REV_TARIHI', 'Son gözden geçirme', 'TARIH'], ['SORUMLU', 'Sorumlu bölüm', 'YAZI'], ['SAYFA', 'Sayfa sayısı', 'SAYI']]) {
    etiketler[kod] = await step(`etiket ${kod}`, () => post(ctx, '/api/dokuman-etiketleri', { etiket_kodu: kod, etiket_adi: ad, veri_tipi: tip }));
  }
  const tipler = rows(await get(ctx, '/api/dokuman-tipleri'));
  const mnt = tipler.find((t) => t.tip_kodu === 'MNT');
  const kalite = tipler.find((t) => t.tip_kodu === 'KALITE');
  if (mnt && etiketler.SORUMLU) {
    await step('tip etiketi MNT', () => post(ctx, '/api/dokuman-tipi-etiketleri', { dokuman_tipi_id: mnt.id, etiket_id: etiketler.SORUMLU.id, sira_no: 1, zorunlu_mu: false }));
  }
  if (kalite && etiketler.REV_TARIHI) {
    await step('tip etiketi KALITE', () => post(ctx, '/api/dokuman-tipi-etiketleri', { dokuman_tipi_id: kalite.id, etiket_id: etiketler.REV_TARIHI.id, sira_no: 1, zorunlu_mu: false }));
  }
  const ik = tipler.find((t) => t.tip_kodu === 'IK');
  const adminUser = ctx.users.owner;
  for (const t of [mnt, kalite, ik].filter(Boolean)) {
    await step(`tip yetkisi ${t.tip_kodu}`, () => post(ctx, '/api/dokuman-tipi-yetkileri', {
      dokuman_tipi_id: t.id, rol_kodu: t.tip_kodu === 'IK' ? 'IK' : 'URETIM', gorebilir: true, indirebilir: t.tip_kodu !== 'IK', olusturabilir: true,
    }));
  }
  if (kalite) {
    await step('kalite onay tipi', () => pool.query(`UPDATE dokuman_tipleri SET varsayilan_onay_tipi='HERHANGI_BIRI' WHERE id=$1 AND son_numara=0`, [kalite.id]));
  }

  const eq = rows(await get(ctx, '/bakim/ekipmanlar'));
  const loc = rows(await get(ctx, '/bakim/lokasyonlar'));
  const orders = rows(await get(ctx, '/bakim/is-emirleri')).filter((o) => o.order_type === 'Ariza');
  const prods = (await pool.query('SELECT id, order_no FROM production_orders WHERE company_id=$1 ORDER BY id', [f.id])).rows;
  const musteri = ctx.partners.filter((p) => p.partner_type === 'Musteri');
  const tedarikci = ctx.partners.filter((p) => p.partner_type === 'Tedarikci');
  const emps = ctx.employees;

  const kurallar = {};
  for (const k of (await pool.query('SELECT modul_kodu, izinli_dokuman_tipleri FROM uygulama_dokuman_kurallari WHERE company_id=$1', [f.id])).rows) {
    kurallar[k.modul_kodu] = k.izinli_dokuman_tipleri;
  }
  const uygun = (modul, tip) => !modul || (kurallar[modul] || []).includes(tip);
  const uretilen = [];
  for (let i = 0; i < BELGELER.length; i += 1) {
    const [tip, dosya, baslik, alt, bolumler, modul, sec, gecerlilik, hashtag] = BELGELER[i];
    const gun = Math.floor((i / BELGELER.length) * 110) + 2;
    const tarih = workday(addDays(START, gun));
    let kaynak = {};
    if (modul === 'EKIPMAN' && eq[sec]) kaynak = { kaynak_modul: 'EKIPMAN', kaynak_id: eq[sec].id, kaynak_kodu: eq[sec].equipment_code };
    else if (modul === 'LOKASYON' && loc[sec]) kaynak = { kaynak_modul: 'LOKASYON', kaynak_id: loc[sec].id, kaynak_kodu: loc[sec].location_code };
    else if (modul === 'URETIM_EMRI' && prods[sec]) kaynak = { kaynak_modul: 'URETIM_EMRI', kaynak_id: prods[sec].id, kaynak_kodu: prods[sec].order_no };
    else if (modul === 'PERSONEL' && emps[sec]) kaynak = { kaynak_modul: 'PERSONEL', kaynak_id: emps[sec].id, kaynak_kodu: emps[sec].employee_no };
    else if (modul === 'FIRMA') kaynak = { kaynak_modul: 'FIRMA', kaynak_id: f.id, kaynak_kodu: f.company_code };
    else if (modul === 'IS_YERI') kaynak = { kaynak_modul: 'IS_YERI', kaynak_id: ctx.plant.id, kaynak_kodu: ctx.plant.plant_code };
    else if (modul === 'CARI') {
      const havuz = sec && sec.startsWith('musteri') ? musteri : tedarikci;
      const p = havuz[sec === 'musteri2' || sec === 'tedarikci3' ? 1 : 0] || havuz[0];
      if (p) kaynak = { kaynak_modul: 'CARI', kaynak_id: p.id, kaynak_kodu: p.partner_code };
    }
    let tipKodu = tip === 'SOZLESME' && modul === 'CARI' ? 'SOZLESME' : tip;
    if (kaynak.kaynak_modul === 'CARI' && tip === 'PUR') tipKodu = baslik.includes('Anlaşma') ? 'SOZLESME' : 'GEN';
    if (kaynak.kaynak_modul && !uygun(kaynak.kaynak_modul, tipKodu)) kaynak = {};
    const base64 = await pdfBase64(baslik, `${alt} · Metal Marvel Figür Sanayi A.Ş. · ${tarih.split('-').reverse().join('.')}`, bolumler);
    const klasor = tip === 'MNT' ? klasorler['Bakım / Talimatlar'] || klasorler['Bakım'] : tip === 'KALITE' ? klasorler['Kalite / Planlar'] || klasorler['Kalite'] : tip === 'PRD' ? klasorler['Üretim'] : (tip === 'SAL' || tip === 'SOZLESME' || tip === 'PUR') ? klasorler['Sözleşmeler'] : tip === 'IK' ? klasorler['İnsan Kaynakları'] : klasorler['Genel'];
    const d = await step(`doküman ${dosya}`, () => post(ctx, '/api/dokumanlar', {
      dokuman_tipi: tipKodu, dosya_adi: dosya, icerik_base64: base64, mime_tipi: 'application/pdf', aciklama: baslik, hashtags: hashtag,
      klasor_id: klasor?.id || null, onayci_idler: [ctx.users.owner?.id].filter(Boolean), gecerlilik_bitis_tarihi: addDays(tarih, gecerlilik), saklama_bitis_tarihi: addDays(tarih, 3650),
      etiket_json: tip === 'MNT' ? { SORUMLU: 'Bakım' } : (tip === 'KALITE' ? { REV_TARIHI: tarih } : undefined),
      ...kaynak,
    }, tip === 'IK' ? 'marvel.ik' : tip === 'KALITE' ? 'marvel.kalite' : 'owner'));
    if (!d) continue;
    out.belge += 1;
    uretilen.push({ ...d, tarih, tip, baslik, bolumler });
    await pool.query(
      `UPDATE dokumanlar SET olusturma_tarihi=$2::timestamptz, degistirme_tarihi=$2::timestamptz WHERE id=$1`,
      [d.id, ts(tarih, '10:15')],
    );
    await pool.query(`UPDATE dokuman_tarihce SET islem_tarihi=$2::timestamptz + (id % 3) * interval '4 minutes' WHERE dokuman_id=$1`, [d.id, ts(tarih, '10:15')]);
    await pool.query(`UPDATE dokuman_revizyonlari SET olusturma_tarihi=$2::timestamptz WHERE dokuman_id=$1`, [d.id, ts(tarih, '10:15')]).catch(() => null);
  }

  // Revizyonlar, onay akışı, notlar, görevler, ilişkili belgeler, paylaşım, çöp kutusu
  const rev = uretilen.filter((x) => x.tip === 'KALITE' || x.tip === 'MNT').slice(0, 5);
  for (const d of rev) {
    await step(`kilit ${d.id}`, () => post(ctx, `/api/dokumanlar/${d.id}/kilit`, { islem: 'al' }));
    const base64 = await pdfBase64(`${d.baslik} — Rev.02`, `Revizyon 02 · ${d.tarih}`, [...d.bolumler, ['Değişiklik özeti', 'Kontrol periyotları ve kabul kriterleri son denetim bulgularına göre güncellendi.']]);
    const r2 = await step(`revizyon ${d.id}`, () => post(ctx, `/api/dokumanlar/${d.id}/revizyonlar`, {
      dosya_adi: `rev02-${d.id}.pdf`, icerik_base64: base64, mime_tipi: 'application/pdf', revizyon_aciklamasi: 'Kontrol listesi güncellendi.',
      onayci_idler: [ctx.users.owner?.id].filter(Boolean),
    }));
    if (r2?.id || r2?.revizyon?.id) {
      const revId = r2.id || r2.revizyon.id;
      if (r2.onay_durumu === 'BEKLIYOR' && rev.indexOf(d) < 3) {
        await step(`revizyon onayı ${revId}`, () => post(ctx, `/api/dokumanlar/${d.id}/revizyonlar/${revId}/karar`, { karar: 'ONAYLA', yorum: 'İçerik uygundur.' }));
      }
      out.revizyon += 1;
    }
    await step(`kilit bırak ${d.id}`, () => post(ctx, `/api/dokumanlar/${d.id}/kilit`, { islem: 'birak' }));
  }
  for (let i = 0; i < uretilen.length; i += 1) {
    const d = uretilen[i];
    if (i % 3 === 0) await step(`not ${d.id}`, () => post(ctx, `/api/dokumanlar/${d.id}/notlar`, { not_metni: 'Belge gözden geçirildi, ilgili ekibe duyuruldu.' }));
    if (i % 4 === 1) {
      await step(`görev ${d.id}`, () => post(ctx, `/api/dokumanlar/${d.id}/gorevler`, {
        gorev_adi: 'Belgeyi oku ve onayla', gorev_turu: i % 8 === 1 ? 'OKUMA' : 'KONTROL', son_tarih: addDays(d.tarih, 21),
        kullanici_idler: [ctx.users['marvel.kalite']?.id, ctx.users['marvel.uretim.dokum']?.id].filter(Boolean),
      }));
    }
    if (i > 0 && i % 5 === 0) await step(`ilişkili ${d.id}`, () => post(ctx, `/api/dokumanlar/${d.id}/iliskili-dokumanlar`, { iliskili_dokuman_id: uretilen[i - 1].id }));
  }
  // Bakım iş emirlerine ek belge bağlantıları
  const mntBelgeler = uretilen.filter((x) => x.tip === 'MNT');
  for (const [i, o] of orders.slice(0, 6).entries()) {
    const d = mntBelgeler[i % Math.max(mntBelgeler.length, 1)];
    if (!d) continue;
    await step(`bağlantı BAKIM_EMRI ${o.order_no}`, () => post(ctx, `/api/dokumanlar/${d.id}/baglantilar`, { kaynak_modul: 'BAKIM_EMRI', kaynak_id: o.id, kaynak_kodu: o.order_no }));
  }
  // Paylaşım
  for (const d of uretilen.filter((x) => x.tip === 'SAL' || x.tip === 'PUR').slice(0, 2)) {
    const s = await step(`paylaşım ${d.id}`, () => post(ctx, `/api/dokumanlar/${d.id}/paylasim-linki`, {
      son_gecerlilik_tarihi: new Date(Date.now() + 14 * 86400000).toISOString(), sadece_goruntule: true, maksimum_erisim_sayisi: 10,
    }));
    if (s) out.paylasim += 1;
  }
  // Çöp kutusu örneği
  const silinecek = uretilen[uretilen.length - 1];
  if (silinecek) await step('çöp kutusuna taşı', () => api2(ctx, 'DELETE', `/api/dokumanlar/${silinecek.id}`));
  // Süresi yaklaşan belge: bildirim üretimi
  const yaklasan = uretilen.find((x) => x.tip === 'FIN');
  if (yaklasan) {
    await pool.query(`UPDATE dokumanlar SET gecerlilik_bitis_tarihi=CURRENT_DATE + 12 WHERE id=$1`, [yaklasan.id]);
  }
  const kal = uretilen.find((x) => x.baslik.includes('Kalibrasyon'));
  if (kal) await pool.query(`UPDATE dokumanlar SET gecerlilik_bitis_tarihi=CURRENT_DATE - 3 WHERE id=$1`, [kal.id]);
  await step('yaşam döngüsü', () => get(ctx, '/api/dokuman-bildirimleri'));
  out.toplam = uretilen.length;
  log(`  doküman: ${out.belge} belge, ${out.revizyon} revizyon, ${out.paylasim} paylaşım`);
  return out;
}

async function api2(ctx, method, path) {
  const { api } = require('./marvel-common');
  return api(method, path, null, ctx.firma.id, 'owner');
}

module.exports = { seedDokuman };
