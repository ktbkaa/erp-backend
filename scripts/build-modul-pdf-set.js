'use strict';

const fs = require('fs');
const path = require('path');
const PDFDocument = require('pdfkit');

const FONT = '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf';
const FONT_BOLD = '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf';
const OUT_DIR = '/opt/cursor/artifacts';
const DOC_DIR = path.join(__dirname, '..', 'docs', 'modul-rehberleri');
const IMG = path.join(DOC_DIR, 'gorseller');

function createDoc(title) {
  const doc = new PDFDocument({
    size: 'A4',
    margin: 42,
    bufferPages: true,
    info: { Title: title, Author: 'KTB ERP' },
  });
  doc.registerFont('Body', FONT);
  doc.registerFont('Bold', FONT_BOLD);
  doc.font('Body');
  return doc;
}

function cover(doc, kicker, title, lines) {
  doc.font('Bold').fontSize(11).fillColor('#5b6b7a').text(kicker);
  doc.moveDown(0.5);
  doc.font('Bold').fontSize(22).fillColor('#0b3d5c').text(title);
  doc.moveDown(0.6);
  doc.font('Body').fontSize(11).fillColor('#334155');
  for (const line of lines) {
    doc.text(line);
    doc.moveDown(0.25);
  }
  doc.moveDown(0.6);
  doc.fontSize(9).fillColor('#64748b').text('KTB ERP  ·  Modül belgesi ve kullanım kılavuzu  ·  11.12.2026');
  doc.moveDown(0.3);
  doc.text('Ekran görüntüleri çalışan uygulamadan, Metal Marvel Figür Sanayi A.Ş. firmasında alınmıştır.');
  doc.addPage();
}

function ensure(doc, need) {
  if (doc.y + need > 760) doc.addPage();
}

function h2(doc, text) {
  ensure(doc, 36);
  doc.moveDown(0.45);
  doc.font('Bold').fontSize(13).fillColor('#0b3d5c').text(text, 42, doc.y, { width: 511 });
  doc.moveDown(0.25);
  doc.font('Body').fontSize(10).fillColor('#1a2330');
}

function h3(doc, text) {
  ensure(doc, 28);
  doc.moveDown(0.28);
  doc.font('Bold').fontSize(11).fillColor('#1e4d6b').text(text, 42, doc.y, { width: 511 });
  doc.moveDown(0.15);
  doc.font('Body').fontSize(10).fillColor('#1a2330');
}

function p(doc, text) {
  doc.font('Body').fontSize(10).fillColor('#1a2330').text(text, 42, doc.y, { width: 511, align: 'left' });
  doc.moveDown(0.28);
}

function bullets(doc, items) {
  for (const item of items) {
    ensure(doc, 22);
    doc.font('Body').fontSize(10).fillColor('#1a2330').text(`•  ${item}`, 50, doc.y, { width: 500 });
  }
  doc.moveDown(0.28);
}

function steps(doc, items) {
  items.forEach((item, i) => {
    ensure(doc, 22);
    doc.font('Body').fontSize(10).fillColor('#1a2330').text(`${i + 1}.  ${item}`, 50, doc.y, { width: 500 });
  });
  doc.moveDown(0.28);
}

function table(doc, headers, rows, widths) {
  const left = 42;
  const cols = headers.length;
  const colW = widths || headers.map(() => 511 / cols);
  const drawRow = (cells, bold) => {
    doc.font(bold ? 'Bold' : 'Body').fontSize(8);
    const heights = cells.map((c, i) => doc.heightOfString(String(c ?? ''), { width: colW[i] - 8 }));
    const h = Math.max(15, ...heights) + 6;
    if (doc.y + h > 760) doc.addPage();
    const y = doc.y;
    let x = left;
    cells.forEach((c, i) => {
      doc.rect(x, y, colW[i], h).stroke('#c9d5e0');
      doc.font(bold ? 'Bold' : 'Body').fontSize(8).fillColor('#1a2330')
        .text(String(c ?? ''), x + 4, y + 3, { width: colW[i] - 8 });
      x += colW[i];
    });
    doc.y = y + h;
    doc.x = left;
  };
  drawRow(headers, true);
  for (const row of rows) drawRow(row, false);
  doc.moveDown(0.4);
  doc.x = left;
}

function fields(doc, rows) {
  table(doc, ['Alan', 'Zorunlu', 'Ne yazılır / ne işe yarar'], rows, [130, 58, 323]);
}

function shot(doc, file, caption) {
  const full = path.join(IMG, file);
  if (!fs.existsSync(full)) {
    p(doc, `Ekran görüntüsü bulunamadı: ${file}`);
    return;
  }
  const maxH = 292;
  ensure(doc, maxH + 28);
  const y = doc.y;
  doc.image(full, 42, y, { fit: [511, maxH], align: 'center' });
  doc.y = y + maxH + 4;
  doc.font('Body').fontSize(8).fillColor('#475569').text(caption, 42, doc.y, { width: 511 });
  doc.moveDown(0.35);
  doc.x = 42;
}

function finish(doc, fileName) {
  const range = doc.bufferedPageRange();
  for (let i = 0; i < range.count; i += 1) {
    doc.switchToPage(i);
    const bottom = doc.page.margins.bottom;
    doc.page.margins.bottom = 0;
    doc.font('Body').fontSize(8).fillColor('#64748b')
      .text(`${fileName}  ·  ${i + 1} / ${range.count}`, 42, 812, { width: 511, align: 'right', lineBreak: false });
    doc.page.margins.bottom = bottom;
  }
  fs.mkdirSync(OUT_DIR, { recursive: true });
  fs.mkdirSync(DOC_DIR, { recursive: true });
  const artifact = path.join(OUT_DIR, fileName);
  const local = path.join(DOC_DIR, fileName);
  const stream = fs.createWriteStream(artifact);
  doc.pipe(stream);
  doc.end();
  return new Promise((resolve, reject) => {
    stream.on('finish', () => {
      fs.copyFileSync(artifact, local);
      resolve(artifact);
    });
    stream.on('error', reject);
  });
}

function commonUse(doc) {
  h2(doc, 'Ortak ekran kullanımı');
  p(doc, 'Bu bölüm, bu modüldeki liste ve kart ekranlarının ortak davranışını anlatır. Modüle özel adımlar sonraki kullanım bölümündedir.');
  bullets(doc, [
    'Üst çubuktaki firma adından çalışılacak firmayı seçin. Listeler seçili firmaya göre gelir.',
    'Sol menüden ekranı açın. Açık ekranlar alt sekmede kalır.',
    'Liste üstünde İncele, Düzelt, Kopyala ve Sil vardır. Salt okunur ekranlarda yalnız İncele bulunur.',
    'Filtre alanında alan seçilir, karşılaştırma biçimi seçilir ve değer yazılır. Temizle filtreyi kaldırır.',
    'Kolon başlığının altındaki arama kutusu o kolonu süzer.',
    'Yeni kayıt Yeni ile açılır. Kaydet kaydı yazar ve inceleme görünümüne geçer.',
    'Kaydet ve kapat formu kapatır. Kaydet ve yeni, kayıttan sonra boş yeni form açar.',
    'İncele kaydı değiştirmeden gösterir. Düzelt alanları açar.',
    'Zorunlu alanın etiketinde yıldız vardır. Eksik zorunlu alan kaydı durdurur.',
    'Tarih alanları gün/ay/yıl biçimindedir. Saat varsa tarih ile birlikte yazılır.',
    'Lookup alanında Yazarak ara kutusuna en az birkaç karakter yazılır ve açılan listeden seçim yapılır.',
    'Pasif kutusunun işaretli olması kaydı pasif yapar. Listede Aktif Evet olan kayıt kullanımdadır.',
    'CSV, Excel, Word ve PDF listeyi dışa aktarır.',
  ]);
}

async function bakimPdf() {
  const doc = createDoc('KTB ERP Bakım Yönetimi');
  cover(doc, 'MODÜL BELGESİ VE KULLANIM KILAVUZU', 'Bakım Yönetimi', [
    'Bu belge bakım modülünün ne işe yaradığını, menüdeki her ekranı, kart alanlarını ve günlük kullanım sırasını anlatır.',
    'Menü: Bakım. Tanımlamalar, Bakım İşlemleri ve Raporlar bölümleri vardır.',
    'Kullanım kılavuzu bu belgenin içindedir.',
  ]);

  h2(doc, '1. Modül ne yapar');
  p(doc, 'Bakım modülü, ekipmanın bulunduğu yeri, bakımı yapan ekibi, arızayı, planlı bakımı ve ölçüm sınırını aynı iş emri üzerinde toplar. Bir arıza kaydı açıldığında iş emri aynı işlemde oluşur. Yedek parça satırı stok düşmez; stok ancak çıkış onayından sonra hareket görür.');
  p(doc, 'Kayıtlar firma kapsamındadır. Pasif çatı, lokasyon ve ekipman geçmişte kalır, yeni işlemde seçilmez.');

  h2(doc, '2. Menü ve ekranlar');
  shot(doc, 'bakim-menu.png', 'Şekil 1. Bakım menüsü açıkken Çatı Tanımı listesi. Sol menüde Tanımlamalar ekranları görünür.');
  table(doc, ['Ekran', 'Ne için kullanılır'], [
    ['Çatı Tanımı', 'Firma ve iş yeri altındaki bakım organizasyonunun üst kaydı'],
    ['Çatı Sorumlu Grupları', 'Ekip kodu, adı, bağlı çatı ve personel görevleri'],
    ['Çatı/Lokasyon Tanımı', 'Çatı ile lokasyonu ve iş türünü bağlar'],
    ['Lokasyon Tanımı', 'Fiziksel alan, adres, ülke, şehir, ilçe ve koordinat'],
    ['Lokasyon Tipleri', 'Lokasyon kodunun tip parçasını belirler'],
    ['Lokasyon/Ekipman Tanımı', 'Lokasyon ile ekipman kartını bağlar'],
    ['Lokasyon Kategorileri', 'Lokasyona eklenecek kategori alanlarının tanımı'],
    ['Ekipman Tanımı', 'Makine, cihaz veya tesis kartı'],
    ['Ekipman Tipleri', 'Ekipman kodunun iki harfli tipini belirler'],
    ['Ekipman Kategorileri', 'Ekipmana eklenecek kategori alanlarının tanımı'],
    ['Ölçüm Tanımları', 'Artan değer, ölçülen değer ve nitelik ölçümleri'],
    ['Ölçüm Cihazları', 'Ölçümü gönderen cihazın kimliği'],
    ['Bakım İş Emri Tipleri', 'Arıza, periyodik veya kestirimci iş emri tipi'],
    ['Arıza Bildirim Tipleri', 'Arıza kaydının bildirim türü'],
    ['Çalışma Takvimleri', 'Çalışma günleri ve tatil kuralı'],
    ['Bakım İş Emirleri', 'Arıza, periyodik ve kestirimci işin ortak kaydı'],
    ['Arıza Bakım', 'Tek ekipman için arıza bildirimi'],
    ['Toplu Arıza Bildirimi', 'Aynı çatı altındaki birden fazla ekipman için bildirim'],
    ['Periyodik Bakım', 'Takvim veya ölçüm döngüsüyle plan'],
    ['Kestirimci Bakım', 'Ölçüm limitine göre uyarı veya iş emri'],
    ['Bakım Rapor Özeti', 'Durum ve tipe göre iş emri sayısı'],
    ['Bakım Tarihçesi', 'Oluşturma, durum, stok çıkışı ve tetikleme olayları'],
  ], [170, 341]);

  h2(doc, '3. Numaralar');
  bullets(doc, [
    'Lokasyon kodu kayıt sırasında üretilir. Biçim: firma kodunun ilk iki harfi, tip kimliğinin dört hanesi ve sıra. Örnek: MA-0006-0001.',
    'Ekipman kodu tipin iki harfi ve dört haneli sıradan oluşur. Örnek: UR0001.',
    'İş emri numarası BAKIM_EMIR serisinden gelir. Örnek: BK00120.',
    'Periyodik plan PB, kestirimci bakım KM, arıza belgesi AR ile başlar. Örnekler: PB00001, KM00001, AR000001.',
    'Kod alanları kartta üretilmiş değer olarak görünür; kullanıcı sonradan kodu değiştirmez.',
  ]);

  h2(doc, '4. Çatı Tanımı');
  p(doc, 'Çatı, bakım kayıtlarının bağlandığı üst organizasyondur. İş emri, ekip, periyodik plan ve kestirimci kayıt bu çatıya bağlanabilir.');
  shot(doc, 'bakim-cati-liste.png', 'Şekil 2. Çatı Tanımı listesi. Kolonlar Kod, Ad, İş yeri ve Pasif bilgisidir.');
  shot(doc, 'bakim-cati-incele.png', 'Şekil 3. CAT-UI-01 kodlu Gebze Bakım Çatısı kartı, inceleme görünümü.');
  fields(doc, [
    ['Firma', 'Evet', 'Çatının ait olduğu firma. Lookup ile seçilir.'],
    ['İş yeri', 'Hayır', 'Çatının bağlı olduğu iş yeri. Örnekte Gebze Fabrika.'],
    ['Çatı kodu', 'Evet', 'Kullanıcının verdiği kısa kod. Örnek: CAT-UI-01.'],
    ['Çatı adı', 'Evet', 'Listede görünen ad. Örnek: Gebze Bakım Çatısı.'],
    ['Açıklama', 'Hayır', 'Çatının neyi kapsadığını yazar.'],
    ['Pasif', 'Hayır', 'İşaretlenirse çatı yeni işlemde seçilmez.'],
  ]);
  shot(doc, 'bakim-cati-yeni.png', 'Şekil 4. Yeni çatı formu. Firma ve iş yeri seçili gelir; kod ve ad boş bırakılamaz.');

  h2(doc, '5. Çatı Sorumlu Grupları');
  p(doc, 'Sorumlu grup, iş emrine atanacak bakım ekibidir. Personel sekmesinde ekibe kişi ve görev yazılır.');
  shot(doc, 'bakim-ekip-liste.png', 'Şekil 5. Çatı Sorumlu Grupları listesi.');
  fields(doc, [
    ['Firma', 'Evet', 'Ekibin firması.'],
    ['Çatı', 'Hayır', 'Ekibin bağlı olduğu çatı.'],
    ['Ekip kodu', 'Evet', 'Ekibin kısa kodu. Örnek: MEK-01.'],
    ['Ekip adı', 'Evet', 'Örnek: Mekanik Bakım Ekibi.'],
    ['Açıklama', 'Hayır', 'Ekibin görev alanı.'],
    ['Pasif', 'Hayır', 'Pasif ekip yeni iş emrine atanmaz.'],
    ['Personel', 'Hayır', 'Personel sekmesinde sicil seçilir.'],
    ['Görev', 'Hayır', 'Kişinin ekipteki görevi. Örnek: Ekip sorumlusu.'],
    ['Ad / Soyad', 'Hayır', 'Personel seçilince gelir, elle yazılmaz.'],
  ]);
  shot(doc, 'bakim-ekip-personel.png', 'Şekil 6. Mekanik Bakım Ekibi personel sekmesi. Ahmet Yılmaz ekip sorumlusu, Mehmet Çelik bakım teknisyenidir.');

  h2(doc, '6. Lokasyon');
  h3(doc, 'Lokasyon Tipleri');
  p(doc, 'Lokasyon tipi, lokasyon kodunun tip parçasını belirler. Tip kodu ve tip adı zorunludur. Örnek tip: HAT / Hat.');
  shot(doc, 'bakim-lokasyon-tip-liste.png', 'Şekil 7. Lokasyon Tipleri listesi.');
  h3(doc, 'Lokasyon Tanımı');
  shot(doc, 'bakim-lokasyon-liste.png', 'Şekil 8. Lokasyon Tanımı listesi.');
  shot(doc, 'bakim-lokasyon-incele.png', 'Şekil 9. MA-0006-0001 kodlu Montaj Hattı kartı.');
  fields(doc, [
    ['Firma', 'Evet', 'Lokasyonun firması.'],
    ['İş yeri', 'Hayır', 'Seçilen firmaya ait iş yeri.'],
    ['Lokasyon kodu', 'Kayıtta üretilir', 'Kayıttan sonra görünür. Elle değiştirilmez.'],
    ['Lokasyon adı', 'Evet', 'Örnek: Montaj Hattı.'],
    ['Lokasyon tipi', 'Evet', 'Kod üretimine girer. Örnek: HAT — Hat.'],
    ['Adres 1 / Adres 2', 'Hayır', 'Açık adres.'],
    ['Ülke', 'Hayır', 'Ülke listesinden seçilir.'],
    ['Şehir', 'Hayır', 'Şehir listesinden seçilir.'],
    ['İlçe', 'Hayır', 'İlçe listesinden seçilir.'],
    ['Enlem / Boylam', 'Hayır', 'Konum koordinatı.'],
    ['Açıklama', 'Hayır', 'Lokasyonun kullanım amacı.'],
    ['Pasif', 'Hayır', 'Pasif lokasyonda yeni arıza açılamaz.'],
  ]);
  shot(doc, 'bakim-lokasyon-yeni.png', 'Şekil 10. Yeni lokasyon formu. Kod kayıt sırasında oluşacağı için boş bırakılır.');
  h3(doc, 'Lokasyon kategorileri');
  p(doc, 'Lokasyon Kategorileri ekranı alan kodu, alan adı ve sırayı tanımlar. Lokasyon kartındaki Kategoriler sekmesi bu tanımların değerini tutar.');
  shot(doc, 'bakim-lokasyon-kategori-liste.png', 'Şekil 11. Lokasyon kategori tanımları.');
  shot(doc, 'bakim-lokasyon-kategori.png', 'Şekil 12. Montaj Hattı kartının Kategoriler sekmesi.');
  fields(doc, [
    ['Sıra', 'Hayır', 'Kategori alanının sırası. Boşsa sonraki numara verilir.'],
    ['Alan kodu', 'Evet', 'Kısa kod. Örnek: HAT_TIPI.'],
    ['Alan adı', 'Evet', 'Ekranda görünen ad. Örnek: Hat tipi.'],
    ['Değer', 'Hayır', 'Bu lokasyon için girilen değer. Örnek: Montaj.'],
  ]);
  h3(doc, 'Çatı/Lokasyon ve Lokasyon/Ekipman');
  p(doc, 'Çatı/Lokasyon Tanımı, bir lokasyonu çatıya bağlar ve aynı konumdaki iş türünü ayırır. Lokasyon/Ekipman Tanımı, ekipmanın hangi lokasyonda durduğunu gösterir. Arıza formunda lokasyon listesi seçilen çatıya, ekipman listesi seçilen lokasyona göre daralır.');
  shot(doc, 'bakim-cati-lokasyon-liste.png', 'Şekil 13. Çatı/Lokasyon bağlantıları.');
  shot(doc, 'bakim-lokasyon-ekipman-liste.png', 'Şekil 14. Lokasyon ile ekipman bağlantıları.');
  fields(doc, [
    ['Firma', 'Evet', 'Bağlantının firması.'],
    ['İş yeri', 'Hayır', 'Bağlantının iş yeri.'],
    ['Çatı', 'Evet', 'Çatı/Lokasyon kaydında zorunludur.'],
    ['Lokasyon', 'Bağlantıya göre', 'Lokasyon/Ekipman kaydında zorunludur.'],
    ['Ekipman', 'Evet', 'Lokasyona bağlanan ekipman.'],
    ['Grup kodu / Grup adı', 'Evet', 'Çatı/Lokasyon kaydının kodu ve adı.'],
    ['İş türü', 'Hayır', 'Aynı konumdaki işi ayırır. Örnek: Mekanik.'],
    ['Adres', 'Hayır', 'Bağlantı kaydındaki adres notu.'],
    ['Pasif', 'Hayır', 'Pasif bağlantı yeni seçimde kullanılmaz.'],
  ]);

  h2(doc, '7. Ekipman');
  shot(doc, 'bakim-ekipman-tip-liste.png', 'Şekil 15. Ekipman Tipleri. Tip kodu iki harftir; kod bu harflerle başlar.');
  fields(doc, [
    ['Tip kodu', 'Evet', 'İki harfli kod. Örnek: UR.'],
    ['Tip adı', 'Evet', 'Örnek: Üretim.'],
    ['Pasif', 'Hayır', 'Pasif tip yeni ekipmanda seçilmez.'],
  ]);
  shot(doc, 'bakim-ekipman-liste.png', 'Şekil 16. Ekipman Tanımı listesi.');
  shot(doc, 'bakim-ekipman-incele.png', 'Şekil 17. UR0001 kodlu Montaj Presi MP-01 kartı.');
  fields(doc, [
    ['Firma', 'Evet', 'Ekipmanın firması.'],
    ['İş yeri', 'Hayır', 'Ekipmanın iş yeri.'],
    ['Ekipman tipi', 'Evet', 'Kodun ilk iki harfini belirler.'],
    ['Ekipman kodu', 'Kayıtta üretilir', 'Örnek: UR0001.'],
    ['Ekipman adı', 'Evet', 'Örnek: Montaj Presi MP-01.'],
    ['Seri numarası', 'Hayır', 'Üretici seri numarası.'],
    ['Garanti başlangıç', 'Hayır', 'Garanti başlangıç tarihi.'],
    ['Garanti bitiş', 'Hayır', 'Garanti bitiş tarihi.'],
    ['Stok kartı', 'Hayır', 'Ekipmanın bağlı olduğu stok kartı. Aynı firmaya ait olmalıdır.'],
    ['İş istasyonu', 'Hayır', 'Üretim iş istasyonu. Aynı firmaya ait olmalıdır.'],
    ['Açıklama', 'Hayır', 'Ekipmanın görevi.'],
    ['Pasif', 'Hayır', 'Pasif ekipmana yeni arıza açılamaz.'],
  ]);
  shot(doc, 'bakim-ekipman-yeni.png', 'Şekil 18. Yeni ekipman formu.');
  shot(doc, 'bakim-ekipman-kategori.png', 'Şekil 19. Ekipman kartının Kategoriler sekmesi.');
  shot(doc, 'bakim-ekipman-kategori-liste.png', 'Şekil 20. Ekipman kategori tanımları. Alan kodu ve alan adı zorunludur.');

  h2(doc, '8. Ölçüm, cihaz, iş emri tipi, arıza tipi ve takvim');
  shot(doc, 'bakim-olcum-liste.png', 'Şekil 21. Ölçüm Tanımları listesi.');
  shot(doc, 'bakim-olcum-incele.png', 'Şekil 22. Yatak sıcaklığı ölçüm kartı.');
  fields(doc, [
    ['Çatı', 'Hayır', 'Ölçümün bağlı olduğu çatı.'],
    ['Ölçüm kodu', 'Evet', 'Örnek: SICAKLIK.'],
    ['Ölçüm adı', 'Evet', 'Örnek: Yatak sıcaklığı.'],
    ['Açıklama', 'Hayır', 'Ölçümün neyi izlediği.'],
    ['Ölçüm tipi', 'Evet', 'ARTAN_DEGER, OLCULEN_DEGER veya NITELIK.'],
    ['Ölçüm birimi', 'Nitelik dışında evet', 'Birim listesinden seçilir. Nitelik ölçümünde birim aranmaz.'],
    ['Pasif', 'Hayır', 'Pasif ölçüm yeni planda seçilmez.'],
  ]);
  p(doc, 'Artan değer geriye düşemez. Sayaç değişiminde periyodik plan üzerindeki düzeltme kullanılır. Ölçülen değer anlık büyüklüktür. Nitelik ölçümü uygun veya uygunsuz sonuç tutar.');
  shot(doc, 'bakim-cihaz-liste.png', 'Şekil 23. Ölçüm Cihazları listesi.');
  shot(doc, 'bakim-cihaz-incele.png', 'Şekil 24. SNS-MP01 kodlu pres sıcaklık sensörü.');
  fields(doc, [
    ['Çatı / Lokasyon / Ekipman', 'Hayır', 'Cihazın bağlı olduğu yer ve ekipman.'],
    ['Ölçüm', 'Hayır', 'Cihazın gönderdiği ölçüm tanımı.'],
    ['Cihaz kodu', 'Evet', 'Cihazın gönderimde kullandığı kod.'],
    ['Cihaz adı', 'Evet', 'Ekranda görünen ad.'],
    ['Protokol', 'Hayır', 'Varsayılan HTTP.'],
    ['Pasif', 'Hayır', 'Pasif cihaz veri gönderemez.'],
  ]);
  p(doc, 'Cihaz kaydı oluşunca erişim anahtarı bir kez görünür. Sonraki açılışta anahtar gösterilmez. Cihaz, cihaz kodu ve anahtar ile ölçüm gönderir. Aynı gönderim anahtarı ikinci kez gelirse kayıt tekrar yazılmaz.');
  shot(doc, 'bakim-isemri-tip-liste.png', 'Şekil 25. Bakım İş Emri Tipleri. Süreç Arıza, Periyodik veya Kestirimci olabilir.');
  fields(doc, [
    ['Tip kodu', 'Evet', 'Örnek: ARZ, PER, KES.'],
    ['Tip adı', 'Evet', 'Örnek: Arıza iş emri.'],
    ['Süreç', 'Hayır', 'Ariza, Periyodik veya Prediktif.'],
    ['Pasif', 'Hayır', 'Pasif tip yeni belgede seçilmez.'],
  ]);
  shot(doc, 'bakim-ariza-tip-liste.png', 'Şekil 26. Arıza Bildirim Tipleri. Örnek: MEK / Mekanik arıza.');
  shot(doc, 'bakim-takvim-liste.png', 'Şekil 27. Çalışma Takvimleri.');
  fields(doc, [
    ['İş yeri', 'Hayır', 'Takvimin iş yeri.'],
    ['Takvim kodu', 'Evet', 'Örnek: GEBZE-HF.'],
    ['Takvim adı', 'Evet', 'Örnek: Gebze hafta içi.'],
    ['Çalışma günleri', 'Hayır', 'Gün numaraları. Varsayılan 1,2,3,4,5 yani pazartesi-cuma.'],
    ['Tatil kuralı', 'Hayır', 'sonraki, onceki veya planlanan.'],
    ['Pasif', 'Hayır', 'Pasif takvim yeni planda seçilmez.'],
  ]);
  p(doc, 'Hesaplanan tarih tatil veya çalışılmayan güne gelirse sonraki kural bir sonraki iş gününe, önceki kural bir önceki iş gününe, planlanan kural hesaplanan tarihe bırakır.');

  h2(doc, '9. Bakım iş emri');
  p(doc, 'İş emri, bakım işinin ortak belgesidir. Durum Yeni ile başlar. Akış Planlandı, Atandı, Devam Ediyor, Beklemede, Tamamlandı ve Kapatıldı yönündedir. İptal de mümkündür. Tamamlanan iş emri doğrudan yeniden planlanamaz. Yeniden açma ayrı işlemdir ve durumu Devam Ediyor yapar.');
  shot(doc, 'bakim-isemri-liste.png', 'Şekil 28. Bakım İş Emirleri listesi. Kolonlar Belge, Tip, Durum, Ekipman ve Tarih.');
  shot(doc, 'bakim-isemri-incele.png', 'Şekil 29. BK00120 numaralı iş emrinin Genel sekmesi.');
  fields(doc, [
    ['Firma', 'Evet', 'İş emrinin firması.'],
    ['İş yeri', 'Hayır', 'Seçilen firmaya bağlı iş yeri.'],
    ['İş emri tipi', 'Hayır', 'Tanımlı iş emri tipi. Örnek: ARZ — Arıza iş emri.'],
    ['Belge numarası', 'Kayıtta üretilir', 'Örnek: BK00120.'],
    ['Durum', 'Hayır', 'Yeni, Planlandı, Atandı, Devam Ediyor, Beklemede, Tamamlandı, İptal Edildi, Kapatıldı.'],
    ['Açıklama', 'Hayır', 'Yapılacak iş veya arıza özeti.'],
    ['Çatı', 'Hayır', 'İşin bağlı olduğu çatı.'],
    ['Lokasyon', 'Hayır', 'Seçilen çatıya bağlı lokasyon.'],
    ['Ekipman', 'Hayır', 'Seçilen lokasyona bağlı ekipman.'],
    ['Belge tarihi', 'Hayır', 'Belgenin tarihi.'],
    ['Sorumlu grup', 'Hayır', 'İşi yürütecek ekip.'],
    ['Kapatma nedeni', 'Hayır', 'Kapatma sırasında yazılan neden.'],
    ['Planlanan başlangıç', 'Hayır', 'Planlanan başlangıç zamanı.'],
    ['Planlanan bitiş', 'Hayır', 'Planlanan bitiş zamanı.'],
    ['Gerçekleşen başlangıç', 'Salt okunur', 'İş Devam Ediyor olduğunda yazılır.'],
    ['Gerçekleşen bitiş', 'Salt okunur', 'İş tamamlanınca veya kapanınca yazılır.'],
  ]);
  shot(doc, 'bakim-isemri-yeni.png', 'Şekil 30. Yeni bakım iş emri formu.');

  h3(doc, 'İşçilik');
  shot(doc, 'bakim-isemri-iscilik.png', 'Şekil 31. İşçilik sekmesi. Yatak kontrolü satırında kişi, saat, birim fiyat ve toplam görünür.');
  fields(doc, [
    ['Görev adı', 'Evet', 'Yapılan işçilik. Örnek: Yatak kontrolü.'],
    ['Açıklama', 'Hayır', 'İşçilik notu.'],
    ['Meslek grubu', 'Hayır', 'Meslek grubu numarası.'],
    ['Beceri düzeyi', 'Hayır', 'Örnek: Usta.'],
    ['Sicil', 'Hayır', 'İşi yapan personel. Aynı firmaya ait olmalıdır.'],
    ['Kişi sayısı', 'Hayır', 'Çalışan kişi sayısı.'],
    ['Çalışma saati', 'Hayır', 'Harcanan saat.'],
    ['Birim fiyat', 'Hayır', 'Saat birim fiyatı.'],
    ['Para birimi', 'Hayır', 'Örnek: TRY.'],
    ['Kur', 'Hayır', 'Para birimi kuru. Boşsa 1 kabul edilir.'],
    ['Toplam tutar', 'Salt okunur', 'Kişi sayısı × saat × birim fiyat × kur.'],
  ]);

  h3(doc, 'Yedek parça');
  shot(doc, 'bakim-isemri-yedek.png', 'Şekil 32. Yedek Parça sekmesi. Satır kaydı stok düşmez; çıkış ayrıca onaylanır.');
  fields(doc, [
    ['Görev adı', 'Hayır', 'Parçanın kullanıldığı iş.'],
    ['Açıklama', 'Hayır', 'Parça notu.'],
    ['Depo', 'Evet', 'Parçanın çıkacağı depo.'],
    ['Stok', 'Evet', 'Kullanılacak stok kartı.'],
    ['Miktar', 'Evet', 'Sıfırdan büyük olmalıdır.'],
    ['Birim', 'Hayır', 'Boşsa stok kartının birimi kullanılır.'],
    ['Parti kodu', 'Hayır', 'Lot takipli stokta parti.'],
    ['Revizyon', 'Hayır', 'Parça revizyonu.'],
    ['Marka', 'Hayır', 'Boşsa stok kartındaki marka yazılır.'],
    ['Özellikler', 'Hayır', 'Parçaya ait ek özellik.'],
    ['Çıkış yapıldı', 'Salt okunur', 'Onaylı çıkıştan sonra işaretlenir.'],
  ]);
  p(doc, 'Çıkış onaylanınca stok hareketi oluşur. Stok kartı o depoya tanımlı değilse çıkış yapılmaz. Bu bağı sistem kendiliğinden kurmaz; stok kartının Depolar sekmesinden tanımlanır. Çıkışı yapılmış satır değiştirilemez.');

  h3(doc, 'Hizmet, alet, not ve tarihçe');
  shot(doc, 'bakim-isemri-hizmet.png', 'Şekil 33. Hizmet sekmesi. Alt toplamlar satır tutarlarından gelir.');
  fields(doc, [
    ['Görev adı', 'Hayır', 'Alınan hizmet.'],
    ['Cari', 'Evet', 'Hizmeti veren cari.'],
    ['Hizmet', 'Evet', 'Hizmet stok kartı.'],
    ['Miktar', 'Hayır', 'Hizmet miktarı.'],
    ['Birim', 'Hayır', 'Miktar birimi.'],
    ['Birim fiyat', 'Hayır', 'Hizmet birim fiyatı.'],
    ['Para birimi / Kur', 'Hayır', 'Tutar hesabında kullanılır.'],
    ['Toplam tutar', 'Salt okunur', 'Miktar × birim fiyat × kur.'],
  ]);
  shot(doc, 'bakim-isemri-alet.png', 'Şekil 34. Aletler sekmesi.');
  fields(doc, [
    ['Görev adı', 'Hayır', 'Aletin kullanıldığı iş.'],
    ['Alet adı', 'Evet', 'Örnek: Hidrolik çektirme.'],
    ['Çalışma saati', 'Hayır', 'Aletin kullanım süresi.'],
    ['Miktar', 'Hayır', 'Kullanılan alet sayısı.'],
    ['Birim fiyat', 'Hayır', 'Alet kullanım fiyatı.'],
    ['Toplam tutar', 'Salt okunur', 'Saat × miktar × birim fiyat × kur.'],
  ]);
  shot(doc, 'bakim-isemri-notlar.png', 'Şekil 35. Notlar sekmesi. Not metni, kullanıcı ve tarih saklanır.');
  shot(doc, 'bakim-isemri-tarihce.png', 'Şekil 36. Tarihçe sekmesi. Oluşturma ve durum değişiklikleri burada durur.');
  fields(doc, [
    ['İşlem', 'Salt okunur', 'Oluşturma veya durum olayı.'],
    ['Önceki', 'Salt okunur', 'Değişiklikten önceki durum.'],
    ['Sonraki', 'Salt okunur', 'Değişiklikten sonraki durum.'],
    ['Detay', 'Salt okunur', 'Olay açıklaması.'],
    ['Kullanıcı', 'Salt okunur', 'İşlemi yapan kullanıcı.'],
    ['Tarih', 'Salt okunur', 'Olay zamanı.'],
  ]);
  shot(doc, 'bakim-ek-belge.png', 'Şekil 37. İş emri kartının altındaki Ek Belgeler bölümü. Bağlı bakım talimatı buradan indirilir veya görüntülenir.');

  h2(doc, '10. Arıza bakımı');
  p(doc, 'Arıza kaydı ile iş emri aynı işlem içinde oluşur. İş emri açılamazsa arıza kaydı da kalmaz. Belge numarası AR ile başlar.');
  shot(doc, 'bakim-ariza-liste.png', 'Şekil 38. Arıza Bakım listesi.');
  shot(doc, 'bakim-ariza-incele.png', 'Şekil 39. AR000001 numaralı konveyör arızası ve bağlı iş emri.');
  fields(doc, [
    ['Firma', 'Evet', 'Arızanın firması.'],
    ['İş yeri', 'Hayır', 'Arızanın iş yeri.'],
    ['Çatı', 'Hayır', 'Lokasyon listesini daraltır.'],
    ['Lokasyon', 'Hayır', 'Ekipman listesini daraltır.'],
    ['Ekipman', 'Evet', 'Arızalı ekipman.'],
    ['Arıza bildirim tipi', 'Hayır', 'Örnek: Mekanik arıza.'],
    ['İş emri tipi', 'Hayır', 'Açılacak iş emrinin tipi.'],
    ['Belge numarası', 'Kayıtta üretilir', 'Örnek: AR000001.'],
    ['Belge tarihi', 'Hayır', 'Bildirim tarihi.'],
    ['Arıza başlangıç', 'Hayır', 'Arızanın başladığı zaman.'],
    ['Arıza kapama', 'Hayır', 'Arızanın kapandığı zaman.'],
    ['Sorumlu grup', 'Hayır', 'Müdahale edecek ekip.'],
    ['Açıklama', 'Hayır', 'Arızanın anlatımı.'],
    ['İş emri', 'Salt okunur', 'Kayıtla birlikte açılan iş emri.'],
  ]);
  shot(doc, 'bakim-ariza-yeni.png', 'Şekil 40. Yeni arıza formu.');

  h2(doc, '11. Toplu arıza bildirimi');
  p(doc, 'Toplu bildirim, aynı çatı altındaki her ekipman için ayrı arıza ve ayrı iş emri açar. Bir satır hata verirse o satır geri alınır; başarılı satırlar kalır. Listede başarılı ve hatalı sayıları görünür.');
  shot(doc, 'bakim-toplu-liste.png', 'Şekil 41. Toplu Arıza Bildirimi listesi.');
  shot(doc, 'bakim-toplu-yeni.png', 'Şekil 42. Yeni toplu arıza formu. Ekipmanlar sekmesine lokasyon ve ekipman satırları yazılır.');
  fields(doc, [
    ['Firma', 'Evet', 'Bildirimin firması.'],
    ['İş yeri', 'Hayır', 'Bildirimin iş yeri.'],
    ['Çatı', 'Evet', 'Ekipmanların bağlı olduğu çatı.'],
    ['Arıza bildirim tipi', 'Hayır', 'Tüm satırlara uygulanan tip.'],
    ['İş emri tipi', 'Hayır', 'Açılacak iş emirlerinin tipi.'],
    ['Belge tarihi', 'Hayır', 'Bildirim tarihi.'],
    ['Arıza başlangıç', 'Hayır', 'Arızanın başladığı zaman.'],
    ['Sorumlu grup', 'Hayır', 'Müdahale ekibi.'],
    ['Açıklama', 'Hayır', 'Ortak arıza açıklaması.'],
    ['Lokasyon', 'Hayır', 'Satırdaki ekipmanın lokasyonu.'],
    ['Ekipman', 'Satırda evet', 'Arıza açılacak ekipman.'],
  ]);

  h2(doc, '12. Periyodik bakım');
  p(doc, 'Plan, takvim periyodu veya ölçüm periyodu ile iş emri üretir. Açılmış iş emri sayısı ve sonraki tarih kartta görünür. Sonraki tarih kullanıcı tarafından yazılmaz.');
  shot(doc, 'bakim-periyodik-liste.png', 'Şekil 43. Periyodik Bakım listesi.');
  shot(doc, 'bakim-periyodik-incele.png', 'Şekil 44. PB00001 numaralı periyodik plan.');
  fields(doc, [
    ['Firma', 'Evet', 'Planın firması.'],
    ['İş yeri', 'Hayır', 'Planın iş yeri.'],
    ['İş emri tipi', 'Hayır', 'Açılacak iş emrinin tipi.'],
    ['Belge numarası', 'Kayıtta üretilir', 'Örnek: PB00001.'],
    ['Çatı / Lokasyon', 'Hayır', 'Planın yeri.'],
    ['Ekipman', 'Evet', 'Bakımı yapılacak ekipman.'],
    ['Sorumlu grup', 'Hayır', 'Planı yürütecek ekip.'],
    ['Takvim', 'Hayır', 'Tatil kuralının uygulanacağı takvim.'],
    ['Açılmış iş emri sayısı', 'Salt okunur', 'Bu plandan oluşan iş emri sayısı.'],
    ['Sonraki iş emri tarihi', 'Salt okunur', 'Takvim periyodundan hesaplanır.'],
    ['Pasif', 'Hayır', 'Pasif plan iş emri üretmez.'],
  ]);
  shot(doc, 'bakim-periyodik-takvim.png', 'Şekil 45. Takvim Periyodu sekmesi. Döngü 1 ay, tatil kuralı sonraki.');
  fields(doc, [
    ['Döngü değeri', 'Evet', 'Kaç birimde bir bakım yapılacağı.'],
    ['Döngü birimi', 'Evet', 'Gün, Hafta, Ay veya Yıl.'],
    ['Son iş emri tarihi', 'Hayır', 'Döngünün başladığı tarih.'],
    ['Sonraki iş emri tarihi', 'Salt okunur', 'Döngü ve tatil kuralıyla hesaplanır.'],
    ['Takvim', 'Hayır', 'Çalışma takvimi.'],
    ['Tatil kuralı', 'Hayır', 'sonraki, onceki veya planlanan.'],
  ]);
  shot(doc, 'bakim-periyodik-olcum.png', 'Şekil 46. Ölçüm Periyodu sekmesi.');
  fields(doc, [
    ['Ölçüm', 'Evet', 'Periyodu izleyen ölçüm.'],
    ['Ölçüm tipi', 'Salt okunur', 'Seçilen ölçümden gelir.'],
    ['Döngü değeri', 'Evet', 'Sonraki iş emrine kadar beklenen artış.'],
    ['Son ölçüm değeri', 'Hayır', 'Döngünün başladığı değer.'],
    ['Mevcut değer', 'Hayır', 'Son okunan değer.'],
    ['Sonraki iş emri ölçümü', 'Salt okunur', 'Son değer ile döngü değerinin toplamı.'],
    ['Tamamlanma %', 'Salt okunur', 'Mevcut değerin döngüye göre yüzdesi.'],
  ]);
  p(doc, 'Takvim ve ölçüm aynı planda ise ilk dolan tetikleyici o döngü için tek iş emri açar. Aynı tetikleme tekrarlanırsa ikinci iş emri oluşmaz. Vadesi gelen planlar saatte bir taranır.');
  shot(doc, 'bakim-periyodik-yeni.png', 'Şekil 47. Yeni periyodik bakım formu.');

  h2(doc, '13. Kestirimci bakım');
  p(doc, 'Kestirimci kayıt, ölçüm limiti aşıldığında uyarı verir veya iş emri açar. Limit satırı periyodik plana bağlanabilir. Bu bağ periyodik döngüyü sıfırlamaz.');
  shot(doc, 'bakim-kestirimci-liste.png', 'Şekil 48. Kestirimci Bakım listesi.');
  shot(doc, 'bakim-kestirimci-incele.png', 'Şekil 49. KM00001 kodlu Pres yatak sıcaklığı kaydı.');
  fields(doc, [
    ['Firma', 'Evet', 'Kaydın firması.'],
    ['İş yeri', 'Hayır', 'Kaydın iş yeri.'],
    ['İş emri tipi', 'Hayır', 'Limit aşılınca açılacak iş emri tipi.'],
    ['Çatı', 'Hayır', 'Kaydın çatısı.'],
    ['Kestirimci bakım kodu', 'Kayıtta üretilir', 'Örnek: KM00001.'],
    ['Kestirimci bakım adı', 'Evet', 'Örnek: Pres yatak sıcaklığı.'],
    ['Lokasyon', 'Hayır', 'İzlenen lokasyon.'],
    ['Ekipman', 'Hayır', 'İzlenen ekipman.'],
    ['Sorumlu grup', 'Hayır', 'Müdahale ekibi.'],
    ['Pasif', 'Hayır', 'Pasif kayıt tetiklenmez.'],
  ]);
  shot(doc, 'bakim-kestirimci-limit.png', 'Şekil 50. Ölçüm Limitleri. Alt limit 35, üst limit 78, aksiyon iş emri.');
  fields(doc, [
    ['Ölçüm', 'Evet', 'İzlenecek ölçüm.'],
    ['Ölçüm tipi', 'Salt okunur', 'Ölçüm tanımından gelir.'],
    ['Periyodik bakım', 'Hayır', 'Bağlanacak periyodik plan.'],
    ['Alt uyarı limiti', 'Hayır', 'Bu değerin altına düşünce kural çalışır.'],
    ['Üst uyarı limiti', 'Hayır', 'Bu değerin üstüne çıkınca kural çalışır.'],
    ['Son ölçüm değeri', 'Salt okunur', 'Son gelen ölçüm.'],
    ['Son ölçüm tarihi', 'Salt okunur', 'Son ölçüm zamanı.'],
    ['Durum', 'Salt okunur', 'Limit karşılaştırmasının sonucu.'],
    ['Aksiyon', 'Hayır', 'UYARI veya IS_EMRI.'],
  ]);
  shot(doc, 'bakim-kestirimci-not.png', 'Şekil 51. İşlem Notları sekmesi.');
  shot(doc, 'bakim-kestirimci-yeni.png', 'Şekil 52. Yeni kestirimci bakım formu.');
  p(doc, 'Alt limitin altına düşme, üst limitin üstüne çıkma veya nitelik ölçümünde uygunsuz sonuç kuralı çalıştırır. Kestirimci iş emri bağlı periyodik plana yazılır. Planlanan tarihten önce açılan iş emri erken tetik olarak tarihçeye yazılır. Aynı gün için ikinci kestirimci iş emri açılmaz.');

  h2(doc, '14. Rapor ve tarihçe');
  shot(doc, 'bakim-rapor.png', 'Şekil 53. Bakım Rapor Özeti. Durum, tip ve adet gösterilir.');
  shot(doc, 'bakim-tarihce.png', 'Şekil 54. Bakım Tarihçesi. Olay, kayıt, detay ve tarih kolonları vardır.');

  h2(doc, '15. Yetki');
  p(doc, 'Bakım ekranları Bakım modülüne bağlıdır. Yeni kayıt yeni yetkisi, değişiklik düzelt yetkisi, silme sil yetkisi ister. Başka firmanın kaydı seçili firmada açılmaz. İş yeri, stok kartı, iş istasyonu ve personel aynı firmaya ait olmalıdır.');

  commonUse(doc);

  h2(doc, 'Kullanım kılavuzu');
  h3(doc, 'İlk kurulum sırası');
  steps(doc, [
    'Üst çubuktan firmayı seçin.',
    'Bakım → Lokasyon Tipleri ekranında tip kodu ve adını kaydedin.',
    'Bakım → Ekipman Tipleri ekranında iki harfli tip kodunu kaydedin. Örnek: UR.',
    'Bakım → Çatı Tanımı ekranında Yeni ile çatı kodu ve adını girin, kaydedin.',
    'Bakım → Lokasyon Tanımı ekranında adı ve tipi seçip kaydedin. Kod kendiliğinden gelir.',
    'Gerekirse lokasyon kartının Kategoriler sekmesine değer yazın.',
    'Bakım → Çatı/Lokasyon Tanımı ile lokasyonu çatıya bağlayın.',
    'Bakım → Ekipman Tanımı ile ekipmanı kaydedin. Kod kendiliğinden gelir.',
    'Bakım → Lokasyon/Ekipman Tanımı ile ekipmanı lokasyona bağlayın.',
    'Bakım → Çatı Sorumlu Grupları ile ekibi açın ve Personel sekmesine kişileri ekleyin.',
    'Bakım → Bakım İş Emri Tipleri ve Arıza Bildirim Tipleri tanımlarını yapın.',
    'Periyodik bakım kullanacaksanız Çalışma Takvimleri ekranında çalışma günlerini kaydedin.',
    'Ölçüm kullanacaksanız Ölçüm Tanımları ekranında tip ve birimi kaydedin.',
  ]);

  h3(doc, 'Arıza bildirmek');
  steps(doc, [
    'Bakım → Arıza Bakım ekranını açın ve Yeni seçin.',
    'Firma, iş yeri, çatı, lokasyon ve ekipmanı seçin.',
    'Bildirim tipi, iş emri tipi, tarih, başlangıç zamanı ve sorumlu grubu girin.',
    'Açıklamaya arızayı yazın ve Kaydet seçin.',
    'Kayıt açılınca İş emri alanında oluşan iş emrini kontrol edin.',
    'Bakım İş Emirleri listesinden oluşan belgeyi açın.',
    'İşçilik, Yedek Parça, Hizmet ve Aletler sekmelerini doldurup kaydedin.',
    'Durumu sırasıyla Planlandı, Atandı ve Devam Ediyor yapın.',
    'İş bitince Tamamlandı, ardından Kapatıldı yapın. Kapatma nedenini yazın.',
  ]);

  h3(doc, 'Yedek parça çıkışı');
  steps(doc, [
    'İş emrinin Yedek Parça sekmesine depo, stok ve miktarı yazıp kaydedin.',
    'Stok kartının o depoya tanımlı olduğunu kontrol edin.',
    'Çıkışı onaylayın. Onaydan sonra satırda çıkış yapıldığı görünür ve stok hareketi oluşur.',
    'Yanlış satırı çıkıştan önce düzeltin. Çıkışı yapılmış satır değiştirilemez.',
  ]);

  h3(doc, 'Toplu arıza');
  steps(doc, [
    'Bakım → Toplu Arıza Bildirimi ekranında Yeni seçin.',
    'Çatıyı seçin ve Ekipmanlar sekmesine her ekipman için bir satır ekleyin.',
    'Kaydedin. Başarılı ve hatalı satır sayılarını kontrol edin.',
    'Hatalı satırın ekipmanını, lokasyon bağını ve aktifliğini kontrol edip yeniden bildirin.',
  ]);

  h3(doc, 'Periyodik plan');
  steps(doc, [
    'Bakım → Periyodik Bakım ekranında Yeni seçin.',
    'Ekipmanı, tipi, ekibi ve takvimi seçip kaydedin.',
    'Takvim Periyodu sekmesine döngü değeri, birim, son tarih ve tatil kuralını yazın.',
    'Ölçüme bağlı bakım varsa Ölçüm Periyodu sekmesine ölçüm, döngü ve değerleri yazın.',
    'Sonraki tarih ve tamamlanma yüzdesinin hesaplandığını kontrol edin.',
    'Oluşan iş emrini Bakım İş Emirleri listesinden izleyin.',
  ]);

  h3(doc, 'Kestirimci limit');
  steps(doc, [
    'Bakım → Kestirimci Bakım ekranında adı, lokasyonu ve ekipmanı kaydedin.',
    'Ölçüm Limitleri sekmesine ölçüm, alt limit, üst limit ve aksiyonu yazın.',
    'Gerekirse satırı bir periyodik plana bağlayın.',
    'İşlem notunu İşlem Notları sekmesine yazın.',
    'Limit aşıldığında açılan iş emrini veya uyarıyı kontrol edin.',
  ]);

  h3(doc, 'Sık karşılaşılan durumlar');
  table(doc, ['Durum', 'Ne kontrol edilir'], [
    ['Lokasyon listesi boş', 'Çatı/Lokasyon bağlantısı ve lokasyonun aktif olduğu'],
    ['Ekipman listesi boş', 'Lokasyon/Ekipman bağlantısı ve ekipmanın aktif olduğu'],
    ['Pasif kayıt seçilemiyor', 'Karttaki Pasif işaretinin kaldırılması'],
    ['İş yeri uyumsuz', 'İş yerinin seçili firmaya ait olduğu'],
    ['Stok depo tanımı yok', 'Stok kartının Depolar sekmesinde deponun tanımlı olduğu'],
    ['Durum değişmiyor', 'Mevcut durumdan izin verilen sonraki durum'],
    ['Yedek parça kaydolmuyor', 'Depo, stok ve sıfırdan büyük miktar'],
    ['İşçilik kaydolmuyor', 'Görev adının dolu olduğu'],
  ], [160, 351]);

  h3(doc, 'Dikkat edilecekler');
  bullets(doc, [
    'Stok miktarı yalnız onaylı çıkış hareketiyle değişir.',
    'Sistem, stok ile depo bağını kendiliğinden oluşturmaz.',
    'Pasif lokasyon veya ekipman ile yeni arıza açılmaz.',
    'Cihaz anahtarı yalnız kayıt oluşturulduğu anda görünür; bu belgede anahtar değeri yer almaz.',
    'Tamamlanan iş emri yeniden açılmadan planlanmaz.',
  ]);

  return finish(doc, 'KTB_ERP_Bakim_Yonetimi.pdf');
}

async function dokumanPdf() {
  const doc = createDoc('KTB ERP Doküman Yönetimi');
  cover(doc, 'MODÜL BELGESİ VE KULLANIM KILAVUZU', 'Doküman Yönetimi', [
    'Bu belge doküman tiplerini, yüklemeyi, kart sekmelerini, revizyonu, onayı, paylaşımı ve ERP bağlantısını anlatır.',
    'Menü: Doküman. Tanımlar ve Dokümanlar bölümleri vardır.',
    'Kullanım kılavuzu bu belgenin içindedir. Dosyanın disk yolu kullanıcıya gösterilmez.',
  ]);

  h2(doc, '1. Modül ne yapar');
  p(doc, 'Doküman modülü sözleşme, teknik belge, kalite belgesi, personel evrakı, bakım kaydı ve üretim belgesini saklar. Her dosya bir tipe bağlanır, numara alır ve firma kapsamında tutulur. Aynı dosyanın özeti daha önce yüklendiyse sistem mevcut doküman numarasını bildirir.');

  h2(doc, '2. Menü ve ekranlar');
  shot(doc, 'doc-menu.png', 'Şekil 1. Doküman Yönetimi listesi. Sol menüde Doküman bölümü bulunur.');
  table(doc, ['Ekran', 'Ne için kullanılır'], [
    ['Doküman Tipleri', 'Tip kodu, numara öneki, revizyon, onay, şifreleme ve filigran'],
    ['Doküman Etiket Tanımları', 'Yazı, sayı, tarih ve referans etiketleri'],
    ['Doküman Tipi Etiketleri', 'Tipe bağlanan etiket, sıra ve zorunluluk'],
    ['Doküman Tipi Yetkileri', 'Kullanıcı veya rol için görme, indirme, silme ve paylaşım'],
    ['Klasör Tanımları', 'Genel ve kullanıcıya özel klasör'],
    ['Uygulama Doküman Kuralları', 'Modülün kabul ettiği tipler ve üst kayıt ilişkisi'],
    ['Doküman Yönetimi', 'Yükleme, arama, kart ve yaşam döngüsü'],
    ['Doküman Bildirimleri', 'Görev, onay, yaklaşan ve dolan geçerlilik'],
  ], [170, 341]);

  h2(doc, '3. Doküman tipleri');
  shot(doc, 'doc-tipler.png', 'Şekil 2. Doküman Tipleri listesi. Örnek tipler GEN, FIN, MNT, PRD, KALITE ve IK.');
  shot(doc, 'doc-tip-incele.png', 'Şekil 3. Bakım doküman tipi kartı.');
  fields(doc, [
    ['Tip kodu', 'Evet', 'Kısa kod. Örnek: MNT, GEN, FIN.'],
    ['Açıklama', 'Hayır', 'Tipin adı. Örnek: Bakım.'],
    ['Numara öneki', 'Hayır', 'Doküman numarasının başı. Örnek: MNT.'],
    ['Revizyon aktif', 'Hayır', 'Açıksa yeni dosya revizyon olarak eklenir.'],
    ['Revizyon hane', 'Hayır', 'Revizyon numarasının hane sayısı.'],
    ['Onay tipi', 'Hayır', 'ONAYSIZ, HERHANGI_BIRI, YARIDAN_FAZLASI veya HEPSI.'],
    ['Şifreleme modu', 'Hayır', 'SIFRELENEMEZ, SIFRELENMELI veya TERCIHE_GORE.'],
    ['Filigran', 'Hayır', 'Açıksa PDF önizleme ve indirmede filigran basılır.'],
    ['Filigran şablonu', 'Hayır', 'Filigranda kullanılacak metin düzeni.'],
  ]);
  shot(doc, 'doc-tip-yeni.png', 'Şekil 4. Yeni doküman tipi formu.');
  p(doc, 'Bir tip kullanıldıktan sonra revizyon ve şifreleme politikası değiştirilemez. Numara, tip öneki ve sıradaki numaradan üretilir. Örnek: MNT-00000001.');

  h2(doc, '4. Etiket, klasör, yetki ve kural');
  shot(doc, 'doc-etiket.png', 'Şekil 5. Doküman Etiket Tanımları.');
  fields(doc, [
    ['Etiket kodu', 'Evet', 'Kısa kod. Örnek: PROJE.'],
    ['Etiket adı', 'Evet', 'Örnek: Proje kodu.'],
    ['Veri tipi', 'Hayır', 'YAZI, SAYI, TARIH veya REFERANS.'],
    ['Referans tablo', 'Referansta', 'Referans etiketin bakacağı tablo.'],
    ['Referans alan', 'Referansta', 'Referans etiketin bakacağı alan.'],
  ]);
  shot(doc, 'doc-tip-etiket.png', 'Şekil 6. Doküman Tipi Etiketleri. Tipe bağlanan etiket, sıra ve zorunluluk burada tutulur.');
  fields(doc, [
    ['Doküman tipi', 'Evet', 'Etiketin bağlandığı tip.'],
    ['Etiket', 'Evet', 'Bağlanan etiket tanımı.'],
    ['Sıra', 'Hayır', 'Formdaki sıra.'],
    ['Zorunlu', 'Hayır', 'İşaretliyse yüklemede değer istenir.'],
  ]);
  p(doc, 'Zorunlu etiket boş bırakılamaz. Sayı alanına metin, tarih alanına geçersiz değer yazılamaz.');
  shot(doc, 'doc-tip-yetki.png', 'Şekil 7. Doküman Tipi Yetkileri.');
  fields(doc, [
    ['Doküman tipi', 'Evet', 'Yetkinin geçerli olduğu tip.'],
    ['Kullanıcı', 'Hayır', 'Yetkinin verildiği kullanıcı.'],
    ['Rol kodu', 'Hayır', 'Yetkinin verildiği rol.'],
    ['Görebilir', 'Hayır', 'Kaydı görme.'],
    ['Oluşturabilir', 'Hayır', 'Yeni doküman açma.'],
    ['Değiştirebilir', 'Hayır', 'Kartı ve revizyonu değiştirme.'],
    ['Silebilir', 'Hayır', 'Çöp kutusuna taşıma.'],
    ['Kalıcı silebilir', 'Hayır', 'Kalıcı silme.'],
    ['İndirebilir', 'Hayır', 'Dosyayı indirme.'],
    ['Yayınlayabilir', 'Hayır', 'Revizyonu yayınlama.'],
    ['Dış paylaşabilir', 'Hayır', 'Dış paylaşım bağlantısı oluşturma.'],
  ]);
  shot(doc, 'doc-klasor.png', 'Şekil 8. Klasör Tanımları listesi.');
  shot(doc, 'doc-klasor-incele.png', 'Şekil 9. Bakım belgeleri klasörü.');
  fields(doc, [
    ['Klasör adı', 'Evet', 'Klasörün adı.'],
    ['Üst klasör', 'Hayır', 'Klasör ağacındaki üst kayıt.'],
    ['Klasör tipi', 'Hayır', 'GENEL veya OZEL_KULLANICI.'],
  ]);
  p(doc, 'Klasör silinince bağlı dokümanlar silinmez. Klasörden çıkarma yalnız klasör ilişkisini kaldırır.');
  shot(doc, 'doc-kural.png', 'Şekil 10. Uygulama Doküman Kuralları. Modül, üst modül ve üst bağlantı alanı görünür.');
  fields(doc, [
    ['Modül kodu', 'Evet', 'Örnek: BAKIM_EMRI, CARI, STOK, FIRMA.'],
    ['İzinli tipler', 'Hayır', 'Bu modüle bağlanabilecek tip kodları.'],
    ['Üst modül', 'Hayır', 'Üst kaydın modülü. Örnek: bakım emrinin üstü ekipman.'],
    ['Üst bağlantı alanı', 'Hayır', 'Üst kaydı bulan alan. Örnek: equipment_id.'],
  ]);
  table(doc, ['Modül', 'Bağlanabilen kayıt', 'İzinli tipler'], [
    ['CARI', 'Cari kartı', 'GEN, FIN, SAL, SOZLESME'],
    ['STOK', 'Stok kartı', 'GEN, INV, PRD'],
    ['FATURA', 'Fatura', 'GEN, FIN, SAL, PUR'],
    ['SIPARIS', 'Satış siparişi', 'GEN, SAL, SOZLESME'],
    ['SATINALMA', 'Satınalma siparişi', 'GEN, PUR'],
    ['URETIM_EMRI', 'Üretim emri', 'GEN, PRD'],
    ['BAKIM_EMRI', 'Bakım iş emri', 'GEN, MNT'],
    ['PERSONEL', 'Personel', 'GEN, IK'],
    ['KALITE', 'Kalite emri', 'GEN, KALITE'],
    ['IS_YERI', 'İş yeri', 'GEN'],
    ['FIRMA', 'Firma', 'GEN, SOZLESME'],
    ['EKIPMAN', 'Bakım ekipmanı', 'GEN, MNT'],
    ['LOKASYON', 'Bakım lokasyonu', 'GEN, MNT'],
  ], [110, 160, 241]);

  h2(doc, '5. Doküman listesi ve yükleme');
  shot(doc, 'doc-liste.png', 'Şekil 11. Doküman Yönetimi listesi. Numara, ad, tip, firma, ilgili modül, kayıt, revizyon ve oluşturan görünür.');
  p(doc, 'Listede doküman numarası, dosya adı, tip, durum ve arama ile süzülür. Durum seçenekleri AKTIF, ARSIV, COP_KUTUSU ve SURESI_YAKLASAN değerleridir.');
  shot(doc, 'doc-yeni.png', 'Şekil 12. Yeni doküman formu.');
  fields(doc, [
    ['Doküman tipi', 'Evet', 'Tip kodu. Yeni kayıtta varsayılan GEN.'],
    ['Dosya adı', 'Hayır', 'Görünen dosya adı. Boşsa yüklenen ad kullanılır.'],
    ['Dosya', 'Evet', 'Yüklenecek dosya. Birden fazla dosya seçilebilir.'],
    ['Açıklama', 'Hayır', 'Belgenin konusu.'],
    ['Hashtag', 'Hayır', 'Aramada kullanılan etiket. Örnek: #bakim #pres.'],
    ['Etiket değerleri', 'Tipe göre', 'Tip etiketlerinin değerleri.'],
    ['Klasör', 'Hayır', 'Belgenin konacağı klasör.'],
    ['ERP modül', 'Hayır', 'Bağlanacak kayıt türü. Örnek: BAKIM_EMRI.'],
    ['ERP kayıt', 'Bağlantıda', 'Bağlanacak kaydın numarası.'],
    ['ERP kayıt kodu', 'Hayır', 'Bağlanacak kaydın kodu. Örnek: BK00120.'],
    ['Geçerlilik bitiş', 'Hayır', 'Belgenin geçerlilik sonu.'],
    ['Saklama bitiş', 'Hayır', 'Saklama süresinin sonu.'],
    ['Şifre', 'Şifreleme kuralına göre', 'Belge şifresi. Mevcut kayıtta boş bırakılırsa şifre değişmez.'],
    ['Zorla yükle', 'Hayır', 'Aynı dosya varsa ikinci kaydı açar.'],
    ['Doküman no', 'Kayıtta üretilir', 'Örnek: MNT-00000001.'],
    ['Revizyon', 'Salt okunur', 'Geçerli revizyon numarası.'],
    ['OCR durumu', 'Salt okunur', 'Metin çıkarma sonucu. Örnek: TAMAM.'],
  ]);
  bullets(doc, [
    'Çalıştırılabilir ve HTML benzeri dosyalar kabul edilmez.',
    'Dosya boyutu sınırı 10 MB’tır.',
    'Aynı firmada silinmemiş aynı dosya özeti varsa işlem durur ve mevcut numara bildirilir.',
    'Zorla yükleme işaretlenirse yeni kayıt açılır; mevcut kayıt korunur.',
    'Kayıt yazılamazsa diske alınan dosya geri alınır.',
  ]);

  h2(doc, '6. Doküman kartı');
  shot(doc, 'doc-incele.png', 'Şekil 13. MNT-00000001 numaralı montaj presi bakım talimatı.');
  shot(doc, 'doc-etiketler.png', 'Şekil 14. Etiketler sekmesi.');
  shot(doc, 'doc-revizyon.png', 'Şekil 15. Revizyonlar sekmesi. Revizyon, dosya, onay ve geçerli bilgisi görünür.');
  shot(doc, 'doc-onay.png', 'Şekil 16. Onay Süreci sekmesi.');
  shot(doc, 'doc-gorev.png', 'Şekil 17. Görevler sekmesi.');
  shot(doc, 'doc-iliskili.png', 'Şekil 18. İlişkili Dokümanlar sekmesi.');
  shot(doc, 'doc-baglanti.png', 'Şekil 19. ERP Bağlantıları. Belge BAKIM_EMRI kaydı BK00120 ile bağlıdır.');
  shot(doc, 'doc-notlar.png', 'Şekil 20. Notlar sekmesi.');
  shot(doc, 'doc-tarihce.png', 'Şekil 21. Tarihçe sekmesi. Yükleme, bağlama ve diğer işlemler burada durur.');
  table(doc, ['Sekme', 'İçerik'], [
    ['Genel Bilgiler', 'Tip, dosya, açıklama, hashtag, klasör, ERP bağı, tarihler ve şifre'],
    ['Etiketler', 'Etiket kodu ve değeri'],
    ['Revizyonlar', 'Revizyon numarası, dosya, onay durumu ve geçerli işareti'],
    ['Onay Süreci', 'Onaycı, durum ve yorum'],
    ['Görevler', 'Görev numarası, adı ve türü'],
    ['İlişkili Dokümanlar', 'Bu belgeyle ilişkilendirilen diğer belgeler'],
    ['ERP Bağlantıları', 'Bağlı modül ve kayıt kodu'],
    ['Notlar', 'Not metni ve yazan kullanıcı'],
    ['Tarihçe', 'İşlem, detay ve zaman'],
  ], [150, 361]);

  h2(doc, '7. Revizyon ve onay');
  bullets(doc, [
    'Yeni revizyondan önce belge kilitlenir. Kilidi alan kullanıcı dışında yeni revizyon açılamaz.',
    'Kilit sekiz saat sonra düşer.',
    'Revizyon numarası tipteki hane sayısına göre üretilir.',
    'Onay tipi ONAYSIZ ise revizyon doğrudan yayınlanır.',
    'HERHANGI_BIRI bir onay, YARIDAN_FAZLASI yarıdan fazla onay, HEPSI tüm onayları ister.',
    'Bir ret gelirse revizyon reddedilir.',
    'Aynı onaycı aynı revizyona ikinci kez karar veremez.',
    'Onaylanan revizyon geçerli olur. Eski revizyonlar silinmez.',
  ]);

  h2(doc, '8. Şifre, filigran, indirme ve paylaşım');
  p(doc, 'Şifreleme modu SIFRELENEMEZ ise şifre istenmez. SIFRELENMELI ise şifre zorunludur. TERCIHE_GORE ise şifre isteğe bağlıdır. Dosya saklanırken şifrelenir. Şifrenin kendisi ekranda ve bu belgede gösterilmez.');
  p(doc, 'Filigran açıksa PDF önizleme ve indirmede kullanıcı, tarih, doküman numarası ve firma bilgisi basılır. Saklanan asıl dosya değişmez.');
  p(doc, 'İndirme ve önizleme yetki kontrolünden geçer. Önizleme dosyayı açar, indirme dosyayı ek olarak verir.');
  p(doc, 'Dış paylaşım bağlantısı oturum istemez. Süre, şifre, erişim sayısı, yalnızca görüntüleme ve iptal kontrol edilir. Her erişim kayda yazılır. Paylaşım uçlarında kısa sürede çok istek sınırlanır.');

  h2(doc, '9. Arama, silme ve yaşam döngüsü');
  p(doc, 'PDF, Word ve görsel dosyalardan metin çıkarılır. Arama; numara, dosya adı, açıklama, etiket ve çıkarılan metin üzerinde yapılır. Metin çıkarma başarısız olsa da doküman kaydı kalır ve OCR durumu görünür.');
  bullets(doc, [
    'Silme, dokümanı çöp kutusuna taşır. Dosya geri alınabilir durumda kalır.',
    'Geri alma kaydı yeniden aktif yapar.',
    'Kalıcı silme ayrı yetki ister.',
    'Saklama süresi dolmadan veya hukuki bekletme varken kalıcı silme yapılmaz.',
    'Geçerlilik tarihi yaklaşan ve dolan belgeler için bildirim üretilir. Aynı bildirim tekrarlanınca çoğalmaz.',
    'Arşiv süresi dolan belge arşivden çıkar.',
    'Saklama süresi dolan belge kendiliğinden silinmez; kalıcı silme için işaretlenir.',
  ]);
  shot(doc, 'doc-bildirim.png', 'Şekil 22. Doküman Bildirimleri. Doküman, revizyon ve durum izlenir.');

  h2(doc, '10. Kartlardaki Ek Belgeler');
  p(doc, 'Cari, stok, fatura, sipariş, satınalma, üretim emri, bakım iş emri, personel, kalite, iş yeri ve firma kartlarının altında Ek Belgeler bölümü vardır. Bağlı belgeler burada listelenir. İndir ve Görüntüle bağlantıları yetki kontrolünden geçer. İlişkiyi kaldır, belgeyi silmeden bağlantıyı kaldırır.');
  shot(doc, 'firma-ek-belge.png', 'Şekil 23. Firma kartı. Ek Belgeler bölümü kartın altındadır.');
  shot(doc, 'firma-ek-belge-panel.png', 'Şekil 24. Firma kartındaki Ek Belgeler satırı.');
  shot(doc, 'bakim-ek-belge-panel.png', 'Şekil 25. Bakım iş emrine bağlı belge satırı.');

  commonUse(doc);

  h2(doc, 'Kullanım kılavuzu');
  h3(doc, 'Tip ve klasör hazırlığı');
  steps(doc, [
    'Doküman → Doküman Tipleri ekranında kullanılacak tipi açın.',
    'Numara öneki, onay tipi, şifreleme modu ve filigran seçimini kontrol edin.',
    'Etiket gerekiyorsa önce etiket tanımını, sonra tip etiketini ve zorunluluğunu kaydedin.',
    'Kullanıcıya özel yetki gerekiyorsa Doküman Tipi Yetkileri ekranına satır ekleyin.',
    'Klasör Tanımları ekranında klasör adını kaydedin.',
    'Bir kayda belge bağlanacaksa Uygulama Doküman Kuralları ekranında o modülün izinli tiplerini kontrol edin.',
  ]);

  h3(doc, 'Belge yüklemek');
  steps(doc, [
    'Doküman → Doküman Yönetimi ekranını açın ve Yeni seçin.',
    'Doküman tipini seçin.',
    'Dosya alanından belgeyi seçin.',
    'Açıklama, hashtag, klasör ve tarihleri girin.',
    'Belge bir kayda bağlanacaksa ERP modül kodunu, kayıt numarasını ve kayıt kodunu yazın.',
    'Şifre gerekiyorsa şifreyi girin. Şifreyi bu ekranın dışında not alırken paylaşmayın.',
    'Kaydet seçin. Oluşan doküman numarasını ve OCR durumunu kontrol edin.',
    'Aynı dosya uyarısı gelirse mevcut numaradaki belgeyi kullanın. İkinci kayıt gerçekten gerekiyorsa Zorla yükle işaretleyip yeniden kaydedin.',
  ]);

  h3(doc, 'Revizyon yüklemek');
  steps(doc, [
    'Belgeyi açın ve kilidi alın.',
    'Yeni dosyayı revizyon olarak yükleyin.',
    'Onay gerekiyorsa Onay Süreci sekmesinden sonucu izleyin.',
    'Onaycıysanız onay veya ret verin. Ret gerekçesini yoruma yazın.',
    'Onaydan sonra Revizyonlar sekmesinde yeni revizyonun geçerli olduğunu kontrol edin.',
    'Kilit sizde değilse kilidi alan kullanıcının bitirmesini veya sekiz saatin dolmasını bekleyin.',
  ]);

  h3(doc, 'Aramak, indirmek ve bağlamak');
  steps(doc, [
    'Listede numara, dosya adı, tip veya durum ile süzün.',
    'Arama alanına belgede geçen bir sözcük yazın.',
    'Kaydı açıp önizleyin veya indirin.',
    'Şifreli belgede şifre istenirse belge şifresini girin.',
    'ERP Bağlantıları sekmesinden bağlı kaydı kontrol edin.',
    'İlgili kartı açıp Ek Belgeler bölümünden aynı belgeye ulaşın.',
  ]);

  h3(doc, 'Paylaşmak ve silmek');
  steps(doc, [
    'Dış paylaşım için süre verin. Gerekirse şifre, erişim sayısı ve yalnızca görüntüleme seçin.',
    'Oluşan bağlantıyı yalnız ilgili kişiye verin.',
    'Paylaşımı iptal etmeniz gerekirse bağlantıyı iptal edin.',
    'Kullanılmayan belgeyi silin. Belge çöp kutusuna gider.',
    'Yanlış silinen belgeyi geri alın.',
    'Kalıcı silmeyi yalnız saklama süresi dolduktan ve yetkiniz varsa yapın.',
  ]);

  h3(doc, 'Sık karşılaşılan durumlar');
  table(doc, ['Durum', 'Ne kontrol edilir'], [
    ['Aynı dosya zaten var', 'Bildirilen doküman numarası veya zorla yükleme'],
    ['Bu modül için tip izinli değil', 'Uygulama kuralındaki izinli tipler'],
    ['Kaynak modül desteklenmiyor', 'ERP modül kodunun listedeki kodlardan biri olduğu'],
    ['Zorunlu etiket eksik', 'Tip etiketindeki zorunlu alanın doldurulduğu'],
    ['Dosya reddedildi', 'Dosya türü ve 10 MB sınırı'],
    ['Revizyon açılamıyor', 'Kilidin başka kullanıcıda olup olmadığı'],
    ['İndirme reddedildi', 'Tip yetkisindeki indirme izni ve doküman yetkisi'],
    ['Kalıcı silme yapılamıyor', 'Saklama süresi, hukuki bekletme ve kalıcı silme yetkisi'],
  ], [180, 331]);

  h3(doc, 'Dikkat edilecekler');
  bullets(doc, [
    'Dosyanın disk yolu kullanıcıya verilmez.',
    'Belge şifresi ve paylaşım anahtarı ekran görüntülerinde ve bu belgede yer almaz.',
    'Tip kullanıldıktan sonra revizyon ve şifreleme kuralı değiştirilmez.',
    'Klasör silmek içindeki belgeleri silmez.',
    'Başka firmanın belgesi seçili firmada açılmaz.',
  ]);

  return finish(doc, 'KTB_ERP_Dokuman_Yonetimi.pdf');
}

async function tracePdf() {
  const doc = createDoc('KTB ERP Trace İzleme');
  cover(doc, 'MODÜL BELGESİ VE KULLANIM KILAVUZU', 'Trace İzleme', [
    'Bu belge iz kaydının ne tuttuğunu, listenin nasıl süzüldüğünü, inceleme penceresini ve hata analizini anlatır.',
    'Menü: Sistem → Kullanıcılar ve Yetkiler → Trace İzleme. İz, Ayarlar menüsündeki Trace Başlat ile açılır.',
    'Kullanım kılavuzu bu belgenin içindedir.',
  ]);

  h2(doc, '1. Modül ne yapar');
  p(doc, 'Trace, bir kullanıcının izleme süresince yaptığı işlemleri, API isteklerini, SQL çağrılarını ve hataları tek kayıt altında toplar. Kayıt numarası TRC ile başlar. İnceleme penceresi olayları sıra ile gösterir ve iz bitince özet üretir.');
  p(doc, 'Parola, oturum anahtarı, sır ve benzeri alanlar kayda maskelenerek yazılır. E-posta maskelenir. Telefonun yalnız son iki hanesi kalır.');

  h2(doc, '2. İz başlatma');
  p(doc, 'Sağ üstteki Ayarlar düğmesi açılır. Menüdeki Trace Başlat izlemeyi başlatır. İz sürerken üst çubukta Trace Durdur görünür. İz durdurulunca kayıt kapanır ve analiz üretilir.');
  shot(doc, 'trace-ayarlar.png', 'Şekil 1. Ayarlar menüsü ve Trace Başlat komutu.');
  bullets(doc, [
    'İz, başlatan kullanıcıya bağlanır.',
    'İz sürerken buton işlemleri, istekler ve sorgular aynı kayıt altında sıralanır.',
    'Aktif iz varken yeni iz, önceki iz kapanmadan ayrı yürür; kullanıcı kendi aktif izini durdurur.',
    'İz numarası başladıktan sonra bildirimde görünür.',
  ]);

  h2(doc, '3. Liste ve filtreler');
  shot(doc, 'trace-liste.png', 'Şekil 2. Trace İzleme listesi.');
  table(doc, ['Filtre', 'Ne süzer'], [
    ['Trace numarası', 'İz kaydının numarası'],
    ['Kullanıcı', 'İzi başlatan kullanıcı'],
    ['Firma', 'İzin bağlı olduğu firma'],
    ['İş yeri', 'İzin bağlı olduğu iş yeri'],
    ['Başlangıç', 'İzin başladığı tarih'],
    ['Durum', 'İzin durumu. Örnek: TAMAMLANDI'],
    ['Hata içeren', 'İçinde hata olan izler'],
    ['Kritik hata içeren', 'İçinde kritik hata olan izler'],
  ], [160, 351]);
  table(doc, ['Kolon', 'Anlamı'], [
    ['Trace no', 'İz numarası'],
    ['Kullanıcı adı', 'İzi başlatan kullanıcı'],
    ['Ad / Soyad', 'Kullanıcının adı'],
    ['Firma', 'İşlemin firması'],
    ['İş yeri', 'İşlemin iş yeri'],
    ['Başlangıç', 'İzin başladığı zaman'],
    ['Bitiş', 'İzin bittiği zaman'],
    ['Süre', 'İzin sürdüğü süre'],
    ['Durum', 'İzin durumu'],
    ['Olay', 'Kaydedilen olay sayısı'],
    ['Hata', 'Hata sayısı'],
    ['Kritik', 'Kritik hata sayısı'],
    ['Sonuç', 'İz sonucu'],
  ], [140, 371]);

  h2(doc, '4. İnceleme penceresi');
  p(doc, 'Listede satır seçilip İncele düğmesine basılınca veya satıra çift tıklanınca inceleme penceresi açılır. Pencere üç bölümden oluşur: üstte iz bilgisi ve sayaçlar, ortada özet ve hata analizi, altta olay kayıtları. Esc tuşu veya Kapat pencereyi kapatır.');
  shot(doc, 'trace-detay.png', 'Şekil 3. TRC-20261211-2FDE05 kaydının inceleme penceresi.');
  table(doc, ['Bölüm', 'İçerik'], [
    ['Başlık', 'İz numarası, hata durumu (Hatasız, Hata var, Kritik hata var, İzleme sürüyor), iz durumu, başlatan kullanıcı ve başlangıç/bitiş zamanı'],
    ['Sayaçlar', 'Süre, olay sayısı, hata sayısı, kritik hata sayısı ve sonuç'],
    ['Özet ve hata analizi', 'Renkli özet kutusu ile modül/ekran, hata zamanı, teknik açıklama, muhtemel neden, kullanıcıya etkisi, tamamlanma, transaction, çözüm önerisi ve ilgili hatalar'],
    ['Olay kayıtları', 'Saat, tür, işlem, ekran, süre ve HTTP kodu. Hata satırları renkli işaretlenir.'],
  ], [130, 381]);
  p(doc, 'Olay kayıtları ilk 100 olayla açılır. Daha fazla yükle düğmesi sonraki olayları getirir. Başlığın yanında yüklenen ve toplam olay sayısı görünür.');
  shot(doc, 'trace-olay-detay.png', 'Şekil 4. Hata filtresi, açılmış olay satırı ve hata çevresi.');
  table(doc, ['Süzgeç', 'Gösterdiği olaylar'], [
    ['Tümü', 'Tüm olaylar'],
    ['Kullanıcı', 'Kullanıcının ekranda yaptığı işlemler'],
    ['API', 'API istekleri ve yanıtları'],
    ['Backend', 'Servis ve arka uç işlemleri'],
    ['SQL', 'Çalışan sorgular'],
    ['Uyarı', 'Uyarı düzeyindeki olaylar'],
    ['Hata', 'Hata olayları'],
    ['Kritik', 'Kritik hata olayları'],
    ['Yavaş', 'Yavaş SQL (500 ms üstü) ve yavaş istekler (2000 ms üstü)'],
  ], [130, 381]);
  p(doc, 'Bir satıra tıklanınca satırın altında ayrıntı açılır. Ayrıntıda tür, önem, ekran, yöntem, adres, servis, tablo, SQL komutu, etkilenen satır, süre, HTTP kodu, hata kodu, transaction, correlation ve istek anahtarı görünür. Varsa hata mesajı, SQL metni, SQL parametreleri ve stack ayrı kutularda gösterilir. Hata satırında Hata çevresini göster düğmesi aynı izin önceki ve sonraki olaylarını listeler. Parametre ve anahtar değerleri maskelenmiş görünür.');

  h2(doc, '5. Hata analizi alanları');
  shot(doc, 'trace-analiz.png', 'Şekil 5. Hata içeren bir izin özeti ve analizi.');
  table(doc, ['Alan', 'Anlamı'], [
    ['Özet', 'İzin kısa sonucu. Hata yoksa işlem akışının kaydedildiği yazılır.'],
    ['Modül / ekran', 'Hatanın veya izlenen işin modülü ve ekranı'],
    ['Hata zamanı', 'Hatanın oluştuğu zaman'],
    ['Teknik açıklama', 'Hatanın teknik özeti'],
    ['Muhtemel neden', 'Analizin işaret ettiği neden'],
    ['Kullanıcıya etkisi', 'İşlemin kullanıcıya yansıması'],
    ['Tamamlandı', 'İzin tamamlanıp tamamlanmadığı'],
    ['Transaction', 'Kayıt işleminin sonucu'],
    ['Çözüm önerisi', 'Analizin önerdiği kontrol'],
    ['İlgili hatalar', 'İze bağlı hata kodu ve metinleri'],
  ], [130, 381]);
  p(doc, 'Özet, iz durdurulunca üretilir. Açık izde özet henüz oluşmamış olabilir. Boş alanlar çizgi ile gösterilir.');

  h2(doc, '6. Dışa aktarma, saklama ve yetki');
  p(doc, 'İnceleme penceresindeki Dışa aktar, iz kaydını JSON dosyası olarak indirir. Maskelenmiş değerler dışa aktarımda da maskeli kalır. Liste İncele ile açılır; bu ekranda yeni kayıt formu yoktur.');
  p(doc, 'İz kayıtları varsayılan olarak 90 gün tutulur. Süre ortam ayarıyla değiştirilebilir. İz tablolarına yazma işlemi yeniden izlenmez; aksi halde kayıt kendini çoğaltır.');
  p(doc, 'Trace ekranı Sistem modülündedir. İz başlatma ve inceleme oturumdaki kullanıcıya göre yapılır.');

  commonUse(doc);

  h2(doc, 'Kullanım kılavuzu');
  h3(doc, 'Bir işlemi izlemek');
  steps(doc, [
    'Sağ üstteki Ayarlar düğmesini açın.',
    'Trace Başlat seçin. Bildirimdeki iz numarasını not edin.',
    'İncelemek istediğiniz ekranı açın ve işlemi yapın.',
    'Üst çubuktaki Trace Durdur seçin.',
    'Sistem → Trace İzleme ekranını açın.',
    'İz numarası, kullanıcı veya tarih ile kaydı bulun.',
    'Satırı seçip İncele düğmesine basın veya satıra çift tıklayın.',
    'Olay kayıtlarında Hata, SQL veya Yavaş süzgecini seçin.',
    'Hata satırına tıklayıp Hata çevresini göster ile çevresindeki olayları okuyun.',
    'Özet, muhtemel neden ve çözüm önerisini kontrol edin.',
    'Gerekirse Dışa aktar ile kaydı indirin.',
  ]);

  h3(doc, 'Hata aramak');
  steps(doc, [
    'Trace İzleme listesinde Hata içeren filtresini kullanın.',
    'Kritik hatalar için Kritik hata içeren filtresini kullanın.',
    'Kaydı açıp ilk hata satırının sırasını, ekranını ve sorgu metnini okuyun.',
    'Hata çevresindeki önceki işlemin hangi ekrandan geldiğine bakın.',
    'Maskelenmiş alanları gerçek değer sanmayın. Parola ve anahtar kayda açık yazılmaz.',
  ]);

  h3(doc, 'Sık karşılaşılan durumlar');
  table(doc, ['Durum', 'Ne kontrol edilir'], [
    ['Listede kayıt yok', 'İzin başlatılıp durdurulduğu ve filtrenin boş olduğu'],
    ['Özet henüz oluşmadı', 'İzin durdurulduğu'],
    ['Olay görünmüyor', 'Süzgecin Tümü olduğu ve Daha fazla yükle ile sonraki olayların getirildiği'],
    ['Değerler yıldızlı', 'Hassas alanın maskelendiği'],
    ['Trace Durdur görünmüyor', 'Aktif izin olmadığı'],
  ], [170, 341]);

  h3(doc, 'Dikkat edilecekler');
  bullets(doc, [
    'İz, başlatıldıktan sonraki işlemleri kaydeder. Önceki işlemler bu izde yer almaz.',
    'İz bittikten sonra durdurulmazsa kayıt açık kalır ve özet gecikir.',
    'Dışa aktarılan kayıtta da parola ve anahtar maskeli kalır.',
    'Eski izler saklama süresi dolunca temizlenir.',
  ]);

  return finish(doc, 'KTB_ERP_Trace_Izleme.pdf');
}

async function kullaniciPdf() {
  const doc = createDoc('KTB ERP Kullanıcı Takip');
  cover(doc, 'MODÜL BELGESİ VE KULLANIM KILAVUZU', 'Kullanıcı Takip ve Yönetim', [
    'Bu belge kullanıcı kartını, grubu, açık oturumu, yönetici işlemlerini, ekran paylaşımını ve lisansı anlatır.',
    'Menü: Sistem → Kullanıcılar ve Yetkiler. Lisans ekranları Sistem Lisansları ve Firma Lisans Atamalarıdır.',
    'Kullanım kılavuzu bu belgenin içindedir. Parola değerleri bu belgede yer almaz.',
  ]);

  h2(doc, '1. Modül ne yapar');
  p(doc, 'Kullanıcı yönetimi, kimin sisteme gireceğini ve hangi firmada hangi ekranı kullanacağını belirler. Kullanıcı Takip, açık oturumları gösterir. Yönetici oturumu kapatabilir, işlemleri durdurabilir, yeniden izin verebilir ve ekran paylaşımı isteyebilir. Lisans, aynı anda açık kalabilecek oturum sayısını sınırlar.');

  h2(doc, '2. Kullanıcılar');
  shot(doc, 'kullanici-liste.png', 'Şekil 1. Kullanıcılar listesi.');
  shot(doc, 'kullanici-incele.png', 'Şekil 2. owner kullanıcısının kartı.');
  fields(doc, [
    ['Ad', 'Evet', 'Kullanıcının adı.'],
    ['Soyad', 'Evet', 'Kullanıcının soyadı.'],
    ['Ünvan', 'Hayır', 'Görev ünvanı.'],
    ['E-posta', 'Hayır', 'İletişim e-postası.'],
    ['Kullanıcı adı', 'Evet', 'Girişte kullanılan ad. Örnek: owner.'],
    ['Şifre', 'Yeni kayıtta evet', 'Giriş şifresi. Mevcut kartta boş bırakılırsa şifre değişmez.'],
    ['Rol', 'Hayır', 'Yonetici, Personel, Satinalma, Uretim veya Finans.'],
    ['Grup', 'Evet', 'Yetki grubu. Örnek: ADMIN — Yöneticiler.'],
    ['Telefon', 'Hayır', 'İletişim telefonu.'],
    ['Kullanıcı kodu', 'Hayır', 'İsteğe bağlı kod.'],
    ['Pasif', 'Hayır', 'İşaretliyse kullanıcı pasiftir. Listede Aktif sütunu bunu gösterir.'],
    ['Profil resmi', 'Hayır', 'JPG veya PNG. Kayıtta küçültülür.'],
    ['Firma profil yetkisi', 'Hayır', 'Kullanıcının işlem yapabileceği firmalar satırdan işaretlenir.'],
  ]);
  shot(doc, 'kullanici-yeni.png', 'Şekil 3. Yeni kullanıcı formu.');
  p(doc, 'ADMIN grubunda boş yetki, yeni ekranlar dahil tüm ekranları açar. Firma yetkisinde hepsi veya boş kayıt, tüm firmalara izin anlamına gelir. SQL sorgu yetkileri kartın altındadır.');
  table(doc, ['Liste kolonu', 'Anlamı'], [
    ['Kullanıcı adı', 'Giriş adı'],
    ['Ad / Soyad', 'Kişinin adı'],
    ['Rol', 'Kullanıcı rolü'],
    ['Grup', 'Yetki grubu'],
    ['Şifre', 'Şifrenin tanımlı olup olmadığı. Şifrenin kendisi görünmez.'],
    ['Aktif', 'Kullanıcının aktif olup olmadığı'],
  ], [140, 371]);

  h2(doc, '3. Kullanıcı grupları');
  shot(doc, 'grup-liste.png', 'Şekil 4. Kullanıcı Grupları listesi.');
  shot(doc, 'grup-incele.png', 'Şekil 5. ADMIN grubu kartı.');
  fields(doc, [
    ['Grup kodu', 'Evet', 'Kısa kod. Örnek: ADMIN.'],
    ['Grup adı', 'Evet', 'Örnek: Yöneticiler.'],
    ['Açıklama', 'Hayır', 'Grubun görevi.'],
    ['SA talep oluşturabilir', 'Hayır', 'Satınalma talebi açma izni.'],
    ['SA onay yetkisi', 'Hayır', 'Satınalma onay izni.'],
    ['Kalite kontrol yetkisi', 'Hayır', 'Kalite kontrol izni.'],
    ['Modül yetkileri', 'Hayır', 'Modül listesi. Tam yetki için yıldız kullanılır.'],
    ['Depo yetkileri', 'Hayır', 'Tüm depolar veya depo kodları.'],
    ['Pasif', 'Hayır', 'Pasif grup yeni yetki vermez.'],
  ]);
  bullets(doc, [
    'ADMIN grubu, Yönetici rolü veya modül yetkisindeki yıldız tam yetki verir.',
    'Ekran yetkisi satırı varsa yalnız o satırdaki yeni, düzelt, sil ve incele bayrakları geçerlidir.',
    'Ekran satırı yoksa grubun modül listesi geçerlidir.',
    'Modül yetkisindeki yıldız yönetici sayılmaz. Kullanıcı ve grup yazma yine yönetici ister.',
    'Kullanıcı, grup ve sistem parametresi yazma yönetici kontrolünden geçer.',
  ]);

  h2(doc, '4. Kullanıcı Takip listesi');
  p(doc, 'Liste açık oturumları gösterir. Lisans kullanımı ve oturum sayıları listede değil, sağ üstteki Ayarlar menüsündeki Lisans ve Oturum Durumu penceresinde görünür.');
  shot(doc, 'takip-liste.png', 'Şekil 6. Kullanıcı Takip listesi.');
  shot(doc, 'lisans-oturum-durumu.png', 'Şekil 6a. Ayarlar → Lisans ve Oturum Durumu. Kapasite, kullanılan, boş, doluluk, aktif, pasif, askıda ve kopuk sayıları.');
  table(doc, ['Kolon', 'Anlamı'], [
    ['Kullanıcı adı', 'Oturumu açan kullanıcı'],
    ['Sicil', 'Bağlı personel sicili'],
    ['Ad / Soyad', 'Kullanıcının adı'],
    ['Firma', 'Oturumun firması'],
    ['İş yeri', 'Oturumun iş yeri'],
    ['Giriş', 'Oturumun açıldığı zaman'],
    ['Son aktivite', 'Son işlem zamanı'],
    ['IP', 'Bağlantı adresi'],
    ['Cihaz', 'Cihaz bilgisi'],
    ['İşletim sistemi', 'İstemci işletim sistemi'],
    ['Tarayıcı', 'İstemci tarayıcısı'],
    ['Oturum süresi', 'Oturumun açık kaldığı süre'],
    ['Durum', 'Oturum durumu'],
    ['Aktif işlem', 'Süren işlem'],
  ], [140, 371]);
  table(doc, ['Filtre', 'Ne süzer'], [
    ['Kullanıcı adı', 'Oturum kullanıcısı'],
    ['Firma', 'Oturum firması'],
    ['Durum', 'Oturum durumu'],
  ], [140, 371]);
  table(doc, ['Durum', 'Anlamı'], [
    ['Aktif', 'Oturum açık ve işlem görüyor'],
    ['Pasif', 'Oturum açık, işlem yok'],
    ['Askıda', 'İşlemleri durdurulmuş oturum'],
    ['Koptu', 'Bir dakikadır sinyal gelmeyen oturum'],
    ['Atıldı', 'Boşta kaldığı için kapatılan oturum'],
    ['Kapalı', 'Çıkış veya yönetici işlemiyle kapanan oturum'],
  ], [120, 391]);
  shot(doc, 'takip-incele.png', 'Şekil 7. Kapanmış bir oturumun inceleme görünümü.');
  fields(doc, [
    ['Kullanıcı adı', 'Salt okunur', 'Oturumun kullanıcısı.'],
    ['Durum', 'Salt okunur', 'Oturumun son durumu.'],
  ]);

  h2(doc, '5. Yönetici işlemleri');
  p(doc, 'Kullanıcı Takip listesinde satıra sağ tıklanınca işlem menüsü açılır. İşlemler seçili satıra uygulanır.');
  shot(doc, 'takip-menu.png', 'Şekil 8. Oturum satırının sağ tık menüsü.');
  table(doc, ['Menü', 'Ne yapar'], [
    ['Kullanıcıyı Sistemden At', 'Oturumu kapatır. Kullanıcı yeni işlem yapamaz.'],
    ['Aktif İşlemleri Durdur', 'Açık işlemi geri alır. Oturum açık kalır ve durum askıya geçer.'],
    ['İşlemleri Yeniden Başlat / Kullanıcıya İzin Ver', 'Durdurulan kullanıcıya yeniden işlem izni verir.'],
    ['Kullanıcı Oturum Bilgileri', 'Kullanıcı, IP ve durumu gösterir.'],
    ['Oturum Geçmişi', 'Oturum olaylarını listeler.'],
    ['Kullanıcı İşlem Geçmişi', 'Kullanıcının işlem kayıtlarını gösterir.'],
    ['Oturumu Yenile', 'Oturum kaydını yeniler.'],
    ['Ekran Paylaşım İsteği', 'Kullanıcıya ekran paylaşımı sorar.'],
  ], [220, 291]);
  bullets(doc, [
    'Giriş bir oturum açar ve lisansı tutar. Çıkış lisansı bırakır.',
    'Aynı cihaz ve tarayıcıdan yeniden giriş, önceki oturumu kapatır.',
    'Sinyal gelmeyen oturumlar tarama ile kapatılır.',
    'Eşzamanlı giriş sınırı aşılırsa yeni giriş reddedilir.',
  ]);

  h2(doc, '6. Ekran paylaşımı');
  p(doc, 'Yönetici ekran paylaşımı istediğinde kullanıcı isteği kabul veya ret eder. Yanıt kayda yazılır. Kabul edilirse paylaşım başlar. Yönetici paylaşımı sonlandırabilir. Kullanıcı onayı olmadan ekran görüntüsü açılmaz.');

  h2(doc, '7. Lisans');
  shot(doc, 'lisans-liste.png', 'Şekil 9. Sistem Lisansları listesi.');
  shot(doc, 'lisans-incele.png', 'Şekil 10. MARVEL-ENT-2026 lisans kartı.');
  fields(doc, [
    ['Lisans kodu', 'Evet', 'Lisansın kodu. Örnek: MARVEL-ENT-2026.'],
    ['Lisans adı', 'Evet', 'Lisansın adı.'],
    ['Sağlayıcı', 'Hayır', 'Lisansı veren taraf.'],
    ['Sürüm', 'Hayır', 'Örnek: Enterprise.'],
    ['Max adlı kullanıcı', 'Evet', 'Adlı kullanıcı sınırı.'],
    ['Max eşzamanlı', 'Hayır', 'Aynı anda açık oturum sınırı.'],
    ['Max firma', 'Hayır', 'Lisansın bağlanabileceği firma sayısı.'],
    ['Başlangıç', 'Hayır', 'Geçerlilik başlangıcı.'],
    ['Bitiş', 'Hayır', 'Geçerlilik bitişi.'],
    ['Lisans anahtarı', 'Hayır', 'Anahtar alanı. Değer bu belgede gösterilmez.'],
    ['Açıklama', 'Hayır', 'Lisans notu.'],
    ['Pasif', 'Hayır', 'Pasif lisans kullanılmaz.'],
  ]);
  shot(doc, 'firma-lisans.png', 'Şekil 11. Firma Lisans Atamaları. Firma, lisans, koltuk, kullanılan ve geçerlilik görünür.');
  p(doc, 'Kapasite hesabında açık oturumların tuttuğu lisanslar sayılır. Girişler aynı anda gelse de kapasite aşılmaz. Lisans doluysa yeni giriş reddedilir.');

  h2(doc, '8. Giriş');
  p(doc, 'Üretim ortamında giriş zorunludur. Yerel geliştirmede aynı makineden gelen istek kimlik istemeden çalışabilir. Canlı ortamda oturum anahtarı gerekir. Bu belge yerel geliştirme kolaylığını canlı kullanım kuralı olarak anlatmaz.');

  commonUse(doc);

  h2(doc, 'Kullanım kılavuzu');
  h3(doc, 'Kullanıcı açmak');
  steps(doc, [
    'Sistem → Kullanıcı Grupları ekranında grubun modül ve depo yetkisini kontrol edin.',
    'Sistem → Kullanıcılar ekranında Yeni seçin.',
    'Ad, soyad, kullanıcı adı, şifre, rol ve grubu girin.',
    'Gerekirse e-posta, telefon ve kullanıcı kodunu yazın.',
    'Firma profil yetkisinden kullanıcının çalışacağı firmaları işaretleyin.',
    'Kaydedin. Listede kullanıcının aktif olduğunu kontrol edin.',
    'Şifreyi değiştirmek için kartı Düzelt ile açın, yeni şifreyi yazın ve kaydedin. Boş bırakılan şifre alanı mevcut şifreyi korur.',
  ]);

  h3(doc, 'Yetki vermek');
  steps(doc, [
    'Kullanıcıyı ilgili gruba bağlayın.',
    'Grup kartında modül yetkisini yazın.',
    'Tek ekran için ayrı izin gerekiyorsa ekran yetkisinde yeni, düzelt, sil ve incele bayraklarını işaretleyin.',
    'Yönetici işlemi gereken kullanıcıya ADMIN grubu veya Yönetici rolü verin.',
    'Kullanıcının göreceği firmaları firma profil yetkisinden sınırlayın.',
  ]);

  h3(doc, 'Oturumu izlemek');
  steps(doc, [
    'Sistem → Kullanıcı Takip ekranını açın.',
    'Ayarlar → Lisans ve Oturum Durumu penceresinde kapasite, kullanılan lisans ve aktif oturum sayısını okuyun.',
    'Kullanıcı adı, firma veya durum ile süzün.',
    'İncele ile oturumun kullanıcı adını ve durumunu görün.',
    'Satıra sağ tıklayıp oturum bilgisi, oturum geçmişi veya işlem geçmişini açın.',
  ]);

  h3(doc, 'Oturuma müdahale etmek');
  steps(doc, [
    'Kullanıcı Takip listesinde ilgili satırı seçin.',
    'İşlemi kesmek için sağ tık menüsünden Aktif İşlemleri Durdur seçin.',
    'Kullanıcıya yeniden çalışma izni vermek için İşlemleri Yeniden Başlat / Kullanıcıya İzin Ver seçin.',
    'Oturumu kapatmak için Kullanıcıyı Sistemden At seçin.',
    'Kayıt güncel değilse Oturumu Yenile seçin ve listeyi yeniden okuyun.',
  ]);

  h3(doc, 'Ekran paylaşımı istemek');
  steps(doc, [
    'Kullanıcı Takip listesinde oturuma sağ tıklayın.',
    'Ekran Paylaşım İsteği seçin.',
    'Kullanıcının kabul veya ret yanıtını bekleyin.',
    'Kabul edilirse paylaşımı izleyin.',
    'İş bitince paylaşımı sonlandırın.',
  ]);

  h3(doc, 'Lisansı kontrol etmek');
  steps(doc, [
    'Sistem Lisansları ekranında geçerli lisansı, kullanıcı sınırını ve bitiş tarihini kontrol edin.',
    'Firma Lisans Atamaları ekranında lisansın firmaya bağlı olduğunu ve koltuk sayısını kontrol edin.',
    'Yeni giriş reddedilirse Ayarlar → Lisans ve Oturum Durumu penceresindeki kullanılan kapasiteyi kontrol edin.',
    'Kapanmış oturumların lisansı bıraktığını listeden doğrulayın.',
  ]);

  h3(doc, 'Sık karşılaşılan durumlar');
  table(doc, ['Durum', 'Ne kontrol edilir'], [
    ['Kullanıcı giremiyor', 'Kullanıcının aktif olduğu, şifrenin tanımlı olduğu ve lisans kapasitesi'],
    ['Ekran görünmüyor', 'Grup modül yetkisi ve ekran yetkisi'],
    ['Firma listede yok', 'Firma profil yetkisi'],
    ['Yetki yok uyarısı', 'Yeni, düzelt veya sil bayrağı'],
    ['Lisans dolu', 'Açık oturum sayısı ve eşzamanlı sınır'],
    ['Oturum askıda', 'İşlemlerin durdurulduğu; izin verilmeden işlem yapılamaz'],
    ['Oturum koptu', 'İstemciden sinyal gelmediği'],
    ['Paylaşım açılmıyor', 'Kullanıcının isteği kabul ettiği'],
  ], [160, 351]);

  h3(doc, 'Dikkat edilecekler');
  bullets(doc, [
    'Şifre listede ve kartta açık gösterilmez.',
    'Lisans anahtarı bu belgede yer almaz.',
    'Kullanıcıyı sistemden atmak açık işlemi sonlandırır. Önce işlemleri durdurmak daha kontrollüdür.',
    'Ekran paylaşımı kullanıcı onayı ister.',
    'Yönetici kalmazsa kullanıcı yetkisi yönetici atama işlemiyle düzeltilir.',
  ]);

  return finish(doc, 'KTB_ERP_Kullanici_Takip_Yonetim.pdf');
}

async function main() {
  const files = [];
  files.push(await bakimPdf());
  files.push(await dokumanPdf());
  files.push(await tracePdf());
  files.push(await kullaniciPdf());
  for (const file of files) {
    const st = fs.statSync(file);
    console.log(`${file} ${st.size}`);
  }
  const oldGuide = path.join(DOC_DIR, 'KTB_ERP_Kullanma_Kilavuzu.pdf');
  const oldArtifact = path.join(OUT_DIR, 'KTB_ERP_Kullanma_Kilavuzu.pdf');
  if (fs.existsSync(oldGuide)) fs.unlinkSync(oldGuide);
  if (fs.existsSync(oldArtifact)) fs.unlinkSync(oldArtifact);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
