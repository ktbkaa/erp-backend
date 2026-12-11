'use strict';

const fs = require('fs');
const path = require('path');
const PDFDocument = require('pdfkit');

const FONT = '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf';
const FONT_BOLD = '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf';
const OUT_DIR = '/opt/cursor/artifacts';
const DOC_DIR = path.join(__dirname, '..', 'docs', 'modul-rehberleri');

function createDoc(title) {
  const doc = new PDFDocument({ size: 'A4', margin: 48, bufferPages: true, info: { Title: title, Author: 'KTB ERP' } });
  doc.registerFont('Body', FONT);
  doc.registerFont('Bold', FONT_BOLD);
  doc.font('Body');
  return doc;
}

function cover(doc, kicker, title, lines) {
  doc.font('Bold').fontSize(11).fillColor('#5b6b7a').text(kicker);
  doc.moveDown(0.6);
  doc.font('Bold').fontSize(22).fillColor('#0b3d5c').text(title);
  doc.moveDown(0.8);
  doc.font('Body').fontSize(11).fillColor('#334155');
  for (const line of lines) doc.text(line);
  doc.moveDown(1.2);
  doc.fontSize(9).fillColor('#64748b').text('KTB ERP  ·  Türkçe kullanım ve modül belgesi  ·  11.12.2026');
  doc.addPage();
}

function h2(doc, text) {
  if (doc.y > 740) doc.addPage();
  doc.moveDown(0.6);
  doc.font('Bold').fontSize(13).fillColor('#0b3d5c').text(text);
  doc.moveDown(0.3);
  doc.font('Body').fontSize(10).fillColor('#1a2330');
}

function h3(doc, text) {
  if (doc.y > 750) doc.addPage();
  doc.moveDown(0.35);
  doc.font('Bold').fontSize(11).fillColor('#1e4d6b').text(text);
  doc.moveDown(0.2);
  doc.font('Body').fontSize(10).fillColor('#1a2330');
}

function p(doc, text) {
  doc.font('Body').fontSize(10).fillColor('#1a2330').text(text, { align: 'left' });
  doc.moveDown(0.35);
}

function bullets(doc, items) {
  for (const item of items) {
    if (doc.y > 760) doc.addPage();
    doc.font('Body').fontSize(10).fillColor('#1a2330').text(`•  ${item}`, { indent: 8 });
  }
  doc.moveDown(0.35);
}

function table(doc, headers, rows) {
  const left = 48;
  const width = 499;
  const cols = headers.length;
  const colW = width / cols;
  const drawRow = (cells, bold) => {
    const heights = cells.map((c) => doc.heightOfString(String(c), { width: colW - 8 }));
    const h = Math.max(16, ...heights) + 6;
    if (doc.y + h > 780) doc.addPage();
    const y = doc.y;
    cells.forEach((c, i) => {
      doc.rect(left + i * colW, y, colW, h).stroke('#c9d5e0');
      doc.font(bold ? 'Bold' : 'Body').fontSize(8).fillColor('#1a2330')
        .text(String(c), left + i * colW + 4, y + 3, { width: colW - 8 });
    });
    doc.y = y + h;
  };
  drawRow(headers, true);
  for (const row of rows) drawRow(row, false);
  doc.moveDown(0.5);
  doc.x = left;
}

function finish(doc, fileName) {
  const range = doc.bufferedPageRange();
  for (let i = 0; i < range.count; i += 1) {
    doc.switchToPage(i);
    doc.font('Body').fontSize(8).fillColor('#64748b')
      .text(`${fileName}  ·  ${i + 1} / ${range.count}`, 48, 800, { width: 499, align: 'right' });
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

async function bakimPdf() {
  const doc = createDoc('KTB ERP Bakım Yönetimi');
  cover(doc, 'MODÜL BELGESİ', 'Bakım Yönetimi (MNT)', [
    'Çatı, lokasyon, ekipman, ölçüm, iş emri, arıza, periyodik bakım ve kestirimci bakım süreçlerini anlatır.',
    'Menü: Bakım. Mevcut bakım emri kaydı maintenance_orders tablosunda durur ve yeni alanlarla genişletilmiştir.',
  ]);
  h2(doc, '1. Amaç');
  p(doc, 'Bakım modülü, ekipmanın bulunduğu yeri, bakımı yapan ekibi, arızayı, planlı bakımı ve ölçüm sınırını aynı iş emri üzerinde toplar. Pasif çatı, lokasyon ve ekipman geçmiş kayıtlarda kalır; yeni işlemde seçilemez.');
  h2(doc, '2. Tanımlar');
  table(doc, ['Ekran', 'Ne işe yarar'], [
    ['Çatı Tanımı', 'Firma ve iş yeri altındaki bakım organizasyonunun üst kaydı'],
    ['Çatı Sorumlu Grupları', 'Elektrik, mekanik gibi ekipler ve personel görevleri'],
    ['Çatı/Lokasyon Tanımı', 'Aynı konumdaki farklı iş türlerini ayırır'],
    ['Lokasyon Tanımı', 'Fiziksel alan, adres, ülke, şehir, ilçe ve koordinat'],
    ['Lokasyon Tipleri', 'Lokasyon kodunun tip parçasını belirler'],
    ['Lokasyon/Ekipman Tanımı', 'Lokasyon ile ekipman kartı arasındaki ilişki'],
    ['Lokasyon Kategorileri', 'Lokasyon için genişletilebilir kategori alanları'],
    ['Ekipman Tanımı', 'Makine, cihaz veya tesis; stok ve iş istasyonu bağlanabilir'],
    ['Ekipman Tipleri', 'Ekipman kodunun iki harfli tipini belirler'],
    ['Ekipman Kategorileri', 'Ekipmana özel kategori alanları'],
    ['Ölçüm Tanımları', 'Artan değer, ölçülen değer ve nitelik ölçümleri'],
    ['Ölçüm Cihazları', 'Cihaz kimliği ve ölçüm ilişkisi'],
    ['Bakım İş Emri Tipleri', 'Arıza, periyodik ve kestirimci iş emri tipi'],
    ['Arıza Bildirim Tipleri', 'Arıza kaydının bildirim türü'],
    ['Çalışma Takvimleri', 'Çalışma günleri, tatil ve tatil kuralı'],
  ]);
  h2(doc, '3. Numaralar');
  bullets(doc, [
    'Lokasyon kodu sunucuda üretilir. Biçim: firma kodunun ilk iki harfi, tip kimliğinin dört hanesi ve sıra. Örnek: MA-0006-0001.',
    'Ekipman kodu tipin iki harfi ve dört haneli sıradan oluşur. Örnek: UR0001.',
    'İş emri numarası BAKIM_EMIR serisinden gelir. Örnek: BK00099.',
    'Periyodik plan PB, kestirimci bakım KM, arıza belgesi AR ile başlar.',
    'Sayaçlar aynı anda gelen kayıtlarda aynı numarayı vermez.',
  ]);
  h2(doc, '4. İş emri');
  p(doc, 'Bakım İş Emirleri ekranı arıza, periyodik ve kestirimci süreçlerin ortak kaydıdır. Durumlar Yeni, Planlandı, Atandı, Devam Ediyor, Beklemede, Tamamlandı, İptal Edildi ve Kapatıldı aşamalarını kapsar. Tamamlanan iş emri doğrudan yeniden planlanamaz. Yeniden açma ayrı bir işlemdir.');
  bullets(doc, [
    'İşçilik sekmesi görev, meslek grubu, beceri, personel, kişi sayısı, saat, birim fiyat, para birimi ve kur tutar. Tutar kişi sayısı × saat × birim fiyat × kur olarak hesaplanır.',
    'Yedek parça sekmesi depo, stok, miktar, birim, parti, revizyon, marka ve özellik tutar. Satır kaydı stok düşmez.',
    'Yedek parça çıkışı onay ister ve stok hareketi oluşturur. Stok o depoya tanımlı değilse çıkış yapılmaz.',
    'Hizmet sekmesi cari, hizmet, miktar, birim ve tutar tutar.',
    'Aletler sekmesi alet adı, çalışma saati, miktar ve maliyeti tutar.',
    'Notlar kullanıcı ve tarih ile saklanır. Tarihçe durum değişikliklerini tutar.',
  ]);
  h2(doc, '5. Arıza bakımı');
  p(doc, 'Arıza kaydı firma, iş yeri, çatı, lokasyon, ekipman, bildirim tipi, iş emri tipi, tarih, sorumlu grup ve açıklama ile açılır. Lokasyon listesi seçilen çatıya, ekipman listesi seçilen lokasyona göre daralır. Kayıt ile iş emri aynı işlem içinde oluşur. İş emri açılamazsa arıza kaydı da kalmaz.');
  p(doc, 'Toplu arıza bildirimi aynı çatı altındaki birden fazla ekipman için ayrı arıza ve ayrı iş emri açar. Her ekipman kendi işleminde kaydedilir. Başarılı satırlar kalır, hatalı satırlar geri alınır ve sonuçta ayrı gösterilir.');
  h2(doc, '6. Periyodik bakım');
  p(doc, 'Plan ekranı açılmış iş emri sayısını gösterir. Takvim periyodu gün, hafta, ay veya yıl döngüsü kullanır. Sonraki tarih sunucuda hesaplanır. Tarih tatil veya çalışılmayan güne gelirse önceki iş günü, sonraki iş günü veya planlanan tarih kuralı uygulanır.');
  p(doc, 'Ölçüm periyodu döngü değeri, son ölçüm, mevcut değer, sonraki eşik ve tamamlanma yüzdesini tutar. Yüzde sunucuda hesaplanır. Artan ölçüm geriye düşerse kayıt reddedilir; sayaç değişimi için düzeltme kaydı vardır.');
  p(doc, 'Takvim ve ölçüm aynı planda ise ilk dolan tetikleyici o döngü için tek iş emri açar. Aynı tetikleme tekrar çalışırsa ikinci iş emri oluşmaz. Zamanlayıcı vadesi gelen planları saatte bir tarar.');
  h2(doc, '7. Kestirimci bakım');
  p(doc, 'Limit satırı ölçüm, periyodik plan, alt limit, üst limit, son değer, tarih, durum ve aksiyonu tutar. Aksiyon uyarı veya iş emri olabilir. Alt limitin altına düşme, üst limitin üstüne çıkma veya nitelik ölçümünde uygunsuz sonuç kuralı çalıştırır.');
  p(doc, 'Kestirimci iş emri bağlı periyodik plana yazılır ve planın iş emri sayısını günceller. Planlanan tarihten önce açılan iş emri erken tetik olarak tarihçeye yazılır. Bu işlem periyodik döngüyü sıfırlamaz ve aynı gün için ikinci kestirimci iş emri açmaz.');
  h2(doc, '8. Ölçüm cihazı');
  p(doc, 'Cihaz kaydı oluşturulunca anahtar bir kez döner. Veritabanında anahtarın kendisi değil özeti saklanır. Cihaz, X-Device-Code ve X-Device-Key başlıklarıyla ölçüm gönderir. Aynı idempotency anahtarı ikinci kez gelirse kayıt tekrar yazılmaz. Birim, ölçüm tanımındaki birimle uyuşmalıdır.');
  h2(doc, '9. Yetki ve firma');
  p(doc, 'Bakım ekranları Bakım modülüne bağlıdır. Yazma işlemi ekran yetkisine göre denetlenir. Liste, seçili firmaya göre süzülür. Başka firmanın kaydı bulunamadı olarak döner. İş yeri, stok kartı, iş istasyonu ve personel aynı firmaya ait olmalıdır.');
  h2(doc, '10. Rapor');
  p(doc, 'Bakım Rapor Özeti durum ve tipe göre iş emri sayısını gösterir. Tarihçe ekranı oluşturma, durum, stok çıkışı, periyodik tetikleme ve kestirimci olaylarını listeler. Ayrıntılı maliyet ve süre raporları için kayıtlar saklanır.');
  return finish(doc, 'KTB_ERP_Bakim_Yonetimi.pdf');
}

async function dokumanPdf() {
  const doc = createDoc('KTB ERP Doküman Yönetimi');
  cover(doc, 'MODÜL BELGESİ', 'Doküman Yönetimi (DOC)', [
    'Sözleşme, teknik belge, kalite belgesi, personel evrakı, bakım kaydı ve üretim belgesinin yaşam döngüsünü anlatır.',
    'Menü: Doküman. Dosya yolu istemciye açılmaz; indirme ve önizleme yetki kontrolünden geçer.',
  ]);
  h2(doc, '1. Ekranlar');
  table(doc, ['Ekran', 'İçerik'], [
    ['Doküman Yönetimi', 'Liste, arama, durum filtresi, yükleme ve kart sekmeleri'],
    ['Doküman Tipleri', 'GEN, FIN, SAL, PUR, INV, MNT, PRD, KALITE, IK, SOZLESME ve yeni tipler'],
    ['Doküman Etiket Tanımları', 'Yazı, sayı, tarih ve referans alanları'],
    ['Doküman Tipi Etiketleri', 'Tipe bağlanan etiket, sıra ve zorunluluk'],
    ['Doküman Tipi Yetkileri', 'Kullanıcı veya rol için görme, indirme, silme ve paylaşım'],
    ['Klasör Tanımları', 'Genel ve kullanıcıya özel klasör ağacı'],
    ['Uygulama Doküman Kuralları', 'Modülün kabul ettiği tipler ve üst kayıt ilişkisi'],
    ['Doküman Bildirimleri', 'Görev, onay, yaklaşan ve dolan geçerlilik'],
  ]);
  h2(doc, '2. Doküman yükleme');
  bullets(doc, [
    'Yeni kayıtta doküman tipi seçilir ve dosya yüklenir. Birden fazla dosya seçilebilir.',
    'Doküman numarası istemciden alınmaz. Örnek: GEN-00000001.',
    'Dosyanın SHA-256 özeti hesaplanır. Aynı firmada silinmemiş aynı özet varsa işlem 409 döner ve mevcut doküman numarası bildirilir.',
    'Zorla yükleme işaretlenirse ikinci kayıt açılır; mevcut kayıt korunur.',
    'Zorunlu etiket boş bırakılamaz. Sayı alanına metin, tarih alanına geçersiz değer yazılamaz.',
    'Çalıştırılabilir ve HTML benzeri dosyalar reddedilir. Boyut sınırı 10 MB’tır.',
    'Kayıt yazılamazsa diske alınan dosya silinir.',
  ]);
  h2(doc, '3. Kart');
  p(doc, 'Kartta genel bilgiler, etiketler, revizyonlar, onay süreci, görevler, ilişkili dokümanlar, ERP bağlantıları, notlar ve tarihçe bulunur. Önizleme adresi dosyayı satır içi açar. İndirme dosyayı ek olarak verir.');
  h2(doc, '4. Revizyon ve onay');
  bullets(doc, [
    'Üzerine alma kilidi, kilidi alan kullanıcı dışında yeni revizyonu engeller. Kilit sekiz saat sonra düşer.',
    'Revizyon numarası tipteki hane sayısına göre üretilir.',
    'Onay tipi ONAYSIZ ise revizyon doğrudan yayınlanır.',
    'HERHANGI_BIRI bir onay, YARIDAN_FAZLASI yarıdan fazla onay, HEPSI tüm onayları ister.',
    'Bir ret gelirse revizyon reddedilir. Aynı onaycı aynı revizyona ikinci kez karar veremez.',
    'Onaylanan revizyon geçerli olur, ana kart güncellenir ve kilit kalkar. Eski revizyonlar silinmez.',
    'Revizyon ve şifreleme politikası, tip kullanıldıktan sonra değiştirilemez.',
  ]);
  h2(doc, '5. Şifre, filigran ve paylaşım');
  p(doc, 'Şifreleme modu SIFRELENEMEZ, SIFRELENMELI veya TERCIHE_GORE olabilir. Dosya AES-256-GCM ile şifrelenir. Şifre bcrypt özeti olarak saklanır. Görüntüleme, indirme, paylaşma, değiştirme ve silme için tip tanımındaki şifre kuralı uygulanır.');
  p(doc, 'Filigran açıksa PDF önizleme ve indirmede kullanıcı, tarih, doküman numarası ve firma bilgisi basılır. Orijinal dosya değişmez.');
  p(doc, 'Dış paylaşım bağlantısı oturum istemez. Token özeti saklanır. Süre, şifre, erişim sayısı, yalnızca görüntüleme, iptal ve erişim kaydı kontrol edilir. Paylaşım uçlarında dakikada istek sınırı vardır.');
  h2(doc, '6. Silme');
  bullets(doc, [
    'Klasörden çıkarma yalnızca klasör ilişkisini kaldırır.',
    'Silme, dokümanı çöp kutusuna taşır. Dosya geri alınabilir durumda kalır.',
    'Geri alma kaydı yeniden aktif yapar.',
    'Kalıcı silme ayrı yetki ister. Saklama süresi dolmadan veya hukuki bekletme varken silinmez.',
    'Klasör silinince bağlı dokümanlar silinmez.',
  ]);
  h2(doc, '7. Arama ve metin');
  p(doc, 'PDF metni pdf-parse, DOCX metni mammoth, görsel metni tesseract ile çıkarılır. Metin; numara, dosya adı, açıklama, etiket ve çıkarılan içerikle birlikte Türkçe arama vektörüne yazılır. OCR başarısız olsa da doküman kaydı kalır ve OCR durumu görünür.');
  h2(doc, '8. ERP bağlantısı');
  p(doc, 'Doküman cari, stok, fatura, sipariş, satınalma, üretim emri, bakım emri, personel, kalite, iş yeri ve firma kaydına bağlanabilir. Kaynak kaydın firması kontrol edilir. Modül kuralı izin vermeyen tip bağlanamaz. Bir doküman birden fazla kayda bağlanabilir.');
  h2(doc, '9. Yaşam döngüsü');
  p(doc, 'Geçerlilik tarihi yaklaşan ve dolan belgeler için bildirim üretilir. Aynı bildirim tekrar çalışınca çoğalmaz. Arşiv süresi dolan belge arşivden çıkar. Saklama süresi dolan belge otomatik silinmez; kalıcı silme için işaretlenir.');
  return finish(doc, 'KTB_ERP_Dokuman_Yonetimi.pdf');
}

async function tracePdf() {
  const doc = createDoc('KTB ERP Trace İzleme');
  cover(doc, 'MODÜL BELGESİ', 'Trace ve Sistem Hata Analizi', [
    'Kullanıcı işlemini, istekleri, SQL çağrılarını ve hataları iz kaydı olarak toplar.',
    'Menü: Sistem → Kullanıcılar ve Yetkiler → Trace İzleme.',
  ]);
  h2(doc, '1. Ne kaydedilir');
  bullets(doc, [
    'İstek yolu, yöntem, süre ve sonuç.',
    'SQL metni ve maskelenmiş parametreler.',
    'Hata sınıfı, tablo adı ve olay sırası.',
    'Yavaş SQL için 500 ms, yavaş istek için 2000 ms eşiği kullanılır.',
    'Parola, token, sır, kimlik ve benzeri alanlar kayda *** olarak yazılır.',
    'E-posta maskelenir. Telefonun yalnız son iki hanesi kalır.',
  ]);
  h2(doc, '2. İz başlatma');
  p(doc, 'Trace İzleme ekranından iz başlatılır. Aktif iz kullanıcıya bağlanır. İz sürerken oluşan olaylar aynı kayıt altında sıralanır. İz durdurulunca kayıt kapanır. Ekran olayları ayrıca gönderilebilir.');
  h2(doc, '3. İnceleme');
  bullets(doc, [
    'Liste geçmiş izleri gösterir.',
    'Kayıt açılınca olaylar zaman sırasıyla görünür.',
    'Bir olayın çevresi, aynı izin önceki ve sonraki olaylarıyla incelenir.',
    'Sınıflandırma, hatayı türüne ayırır ve olası tabloyu SQL metninden çıkarır.',
    'Dışa aktarma iz kaydını indirir.',
    'Gereksiz iz silinebilir.',
  ]);
  h2(doc, '4. Saklama');
  p(doc, 'İz kayıtları varsayılan olarak 90 gün tutulur. Süre TRACE_RETENTION_DAYS ile değiştirilebilir. İz tablolarının kendi yazma işlemleri yeniden izlenmez; aksi halde kayıt kendini çoğaltırdı.');
  h2(doc, '5. Kullanım sırası');
  bullets(doc, [
    'Sistem menüsünden Trace İzleme ekranını açın.',
    'İzlemeyi başlatın.',
    'İncelenecek işlemi yapın.',
    'İzlemeyi durdurun.',
    'Kaydı açıp yavaş sorguyu, hatayı ve olay sırasını kontrol edin.',
    'Gerekirse kaydı dışa aktarın.',
  ]);
  h2(doc, '6. Yetki');
  p(doc, 'Trace ekranı Sistem modülündedir. İz başlatma ve inceleme oturumdaki kullanıcıya göre yapılır. Hassas değerler ekranda ve dışa aktarımda maskeli kalır.');
  return finish(doc, 'KTB_ERP_Trace_Izleme.pdf');
}

async function kullaniciPdf() {
  const doc = createDoc('KTB ERP Kullanıcı Takip');
  cover(doc, 'MODÜL BELGESİ', 'Kullanıcı Takip ve Yönetim', [
    'Kullanıcı kartı, grup, oturum, lisans ve ekran paylaşımını anlatır.',
    'Menü: Sistem → Kullanıcılar ve Yetkiler. Oturum ekranı Kullanıcı Takip adıyla açılır.',
  ]);
  h2(doc, '1. Kullanıcı ve grup');
  p(doc, 'Kullanıcılar ekranı kullanıcı kodu, ad, rol, grup ve aktiflik bilgisini tutar. Kullanıcı Grupları ekranı modül yetkisini belirler. Yönetici işlemleri, kullanıcı ve grup yazma dahil, yönetici kontrolünden geçer.');
  bullets(doc, [
    'ADMIN grubu, Yönetici rolü veya modül yetkisindeki * tam yetki verir.',
    'Ekran yetkisi satırı varsa yalnız o satırdaki yeni, düzelt, sil ve incele bayrakları geçerlidir.',
    'Ekran satırı yoksa grubun modül listesi geçerlidir.',
    'Modül yetkisindeki * yönetici sayılmaz. Kullanıcı yönetimi yine yönetici ister.',
  ]);
  h2(doc, '2. Oturum');
  p(doc, 'Giriş bir oturum açar ve lisansı tutar. Çıkış lisansı bırakır. Aynı cihaz ve tarayıcıdan yeniden giriş, önceki oturumu kapatır. Oturum; kullanıcı, firma, IP, cihaz, işletim sistemi ve tarayıcı bilgisini tutar.');
  table(doc, ['Durum', 'Anlamı'], [
    ['Aktif', 'Oturum açık ve işlem görüyor'],
    ['Pasif', 'Oturum açık, işlem yok'],
    ['Askıda', 'İşlemleri durdurulmuş oturum'],
    ['Koptu', 'Bir dakikadır sinyal gelmeyen oturum'],
    ['Atıldı', 'Beş dakika boşta kaldığı için kapatılan oturum'],
    ['Kapalı', 'Çıkış veya yönetici işlemiyle kapanan oturum'],
  ]);
  h2(doc, '3. Yönetici işlemleri');
  bullets(doc, [
    'Kullanıcı Takip listesi açık oturumları ve özeti gösterir.',
    'Oturum ayrıntısında geçmiş ve işlem geçmişi okunur.',
    'Oturum atılabilir. Atılan kullanıcı yeni işlem yapamaz.',
    'İşlemler durdurulabilir. Açık işlem geri alınır ve oturum açık kalır.',
    'İzin verilince kullanıcı yeniden işlem yapabilir.',
    'Oturum yenilenebilir.',
    'Sinyal gelmeyen oturumlar tarama ile kapatılır.',
  ]);
  h2(doc, '4. Ekran paylaşımı');
  p(doc, 'Yönetici ekran paylaşımı isteyebilir. Kullanıcı isteği kabul veya ret eder. Yanıt kayda yazılır. Paylaşım sinyali iletilir ve paylaşım sonlandırılabilir. Uzak kontrol durumu ayrıca okunur.');
  h2(doc, '5. Lisans');
  p(doc, 'Sistem Lisansları ekranı eşzamanlı kullanıcı, adlı kullanıcı ve firma sınırını tutar. Firma Lisans Atamaları lisansın firmaya bağlanmasını gösterir. Eşzamanlı giriş sınırı aşılırsa yeni giriş 409 ile reddedilir. Lisans dolu veya eşzamanlı limit kodu döner.');
  p(doc, 'Lisans denetimi varsayılan olarak uygulanır. Kapasite hesabında açık oturumların tuttuğu lisanslar sayılır. Girişler aynı anda gelse de kapasite aşılmaz.');
  h2(doc, '6. Giriş');
  p(doc, 'Üretim ortamında giriş zorunludur. Yerel geliştirmede aynı makineden gelen istek için muafiyet yalnız açıkça açılırsa çalışır. Test ortamında kullanıcı kodu başlığı kimlik olarak kullanılabilir. Canlıda Bearer oturum anahtarı gerekir.');
  h2(doc, '7. Kullanım sırası');
  bullets(doc, [
    'Kullanıcıyı ve grubunu tanımlayın.',
    'Gerekirse ekran yetkisi verin.',
    'Kullanıcı Takip ekranından açık oturumu bulun.',
    'Gerekirse işlemleri durdurun, izin verin veya oturumu kapatın.',
    'Lisans sınırını Sistem Lisansları ekranından kontrol edin.',
  ]);
  return finish(doc, 'KTB_ERP_Kullanici_Takip_Yonetim.pdf');
}

async function kilavuzPdf() {
  const doc = createDoc('KTB ERP Kullanma Kılavuzu');
  cover(doc, 'KULLANMA KILAVUZU', 'KTB ERP Kullanma Kılavuzu', [
    'Günlük kullanım, bakım, doküman, izleme ve kullanıcı yönetimi için kısa yol gösterir.',
    'Ekranlar sol menüden açılır. Kayıt kaydedildikten sonra inceleme görünümüne geçer.',
  ]);
  h2(doc, '1. Giriş ve firma');
  bullets(doc, [
    'Uygulamayı açın ve kullanıcı ile giriş yapın.',
    'Üst bardaki firma profilinden çalışılacak firmayı seçin.',
    'Listeler seçili firmaya göre gelir. Başka firmanın kaydı açılmaz.',
    'İş yeri seçimi firma seçimine bağlıdır.',
  ]);
  h2(doc, '2. Ortak ekran düzeni');
  bullets(doc, [
    'Liste ekranında filtre, sıralama, kolon araması ve sayfalama vardır.',
    'Yeni kayıt Yeni ile açılır. Kaydet kaydı yazar ve inceleme görünümüne geçer.',
    'İncele kaydı salt okunur açar. Düzelt değişikliğe izin verir.',
    'Tarih alanları gün/ay/yıl biçiminde kullanılır.',
    'Zorunlu alanlar yıldız ile gösterilir. Eksik alanda kayıt yazılmaz.',
    'Pasif kayıtlar listede kalabilir; yeni işlemde seçilmez.',
  ]);
  h2(doc, '3. Bakım kullanımı');
  bullets(doc, [
    'Önce çatı, lokasyon tipi, lokasyon, ekipman tipi ve ekipmanı tanımlayın.',
    'Lokasyonu çatıya, ekipmanı lokasyona bağlayın.',
    'Sorumlu ekibi oluşturun ve personeli ekleyin.',
    'Arıza için Bakım → Arıza Bakım ekranını kullanın. Kayıt iş emrini birlikte açar.',
    'Birden fazla ekipman için Toplu Arıza Bildirimi kullanın ve sonuçtaki hatalı satırları kontrol edin.',
    'İş emrinde İşçilik, Yedek Parça, Hizmet ve Aletler sekmelerini doldurup kaydedin.',
    'Yedek parça satırı stok düşmez. Çıkış için onay gerekir.',
    'Periyodik bakımda takvim veya ölçüm periyodunu tanımlayın.',
    'Kestirimci bakımda limit ve aksiyonu girin. İşlem notunu kullanıcı ve tarih ile saklayın.',
    'Pasif ekipman veya lokasyon ile yeni arıza açmayın.',
  ]);
  h2(doc, '4. Doküman kullanımı');
  bullets(doc, [
    'Doküman → Doküman Yönetimi ekranını açın.',
    'Yeni kayıtta tipi seçin, dosyayı yükleyin, açıklama ve etiketleri girin.',
    'Aynı dosya daha önce yüklendiyse sistem mevcut numarayı bildirir.',
    'Kartta revizyon için önce kilidi alın, sonra yeni dosyayı yükleyin.',
    'Onay bekleyen revizyonu onaylayın veya reddedin.',
    'Paylaşım bağlantısı gerekiyorsa süre ve gerekirse şifre verin.',
    'Silinen belge çöp kutusuna gider. Geri alma ile yeniden açılır.',
    'Kalıcı silme saklama süresi dolmadan yapılamaz.',
    'Cari, stok, fatura, sipariş, bakım veya personel kartındaki Ek Belgeler bölümünden bağlı belgeleri görün.',
  ]);
  h2(doc, '5. Trace kullanımı');
  bullets(doc, [
    'Sistem → Trace İzleme ekranını açın.',
    'İzlemeyi başlatın, işlemi yapın ve izlemeyi durdurun.',
    'Kaydı açıp hata, yavaş sorgu ve olay sırasını kontrol edin.',
    'Parola ve token gibi değerler maskeli görünür.',
  ]);
  h2(doc, '6. Kullanıcı yönetimi');
  bullets(doc, [
    'Kullanıcılar ve Kullanıcı Grupları ekranlarından yetkiyi düzenleyin.',
    'Kullanıcı Takip ekranından açık oturumları görün.',
    'Gerekirse işlemleri durdurun, yeniden izin verin veya oturumu kapatın.',
    'Ekran paylaşımı isteği kullanıcı tarafından kabul veya ret edilir.',
    'Eşzamanlı kullanıcı sınırı lisans kaydından gelir. Sınır doluysa yeni giriş reddedilir.',
  ]);
  h2(doc, '7. Sık karşılaşılan sonuçlar');
  table(doc, ['Durum', 'Ne yapılmalı'], [
    ['İş yeri firma ile uyumlu değil', 'İş yerinin seçili firmaya ait olduğunu kontrol edin'],
    ['Pasif kayıt seçilemez', 'Kaydı aktif yapın veya başka kayıt seçin'],
    ['Aynı dosya zaten var', 'Mevcut dokümanı kullanın veya zorla yükleyin'],
    ['Stok depo tanımı yok', 'Stok kartının Depolar sekmesinde depoyu tanımlayın'],
    ['Yetki yok', 'Grup veya ekran yetkisini yöneticiden isteyin'],
    ['Lisans dolu', 'Açık oturumların kapanmasını bekleyin veya lisans sınırını kontrol edin'],
    ['Paylaşım süresi doldu', 'Yeni paylaşım bağlantısı oluşturun'],
  ]);
  h2(doc, '8. Dikkat edilecekler');
  bullets(doc, [
    'Stok miktarı yalnız belge ve hareket üzerinden değişir.',
    'Sistem, stok ile depo bağını kendiliğinden oluşturmaz.',
    'Doküman dosyasının disk yolu kullanıcıya verilmez.',
    'Cihaz anahtarı yalnız oluşturulduğu anda görünür.',
    'Canlı ortamda giriş bilgisi olmadan işlem yapılmaz.',
  ]);
  return finish(doc, 'KTB_ERP_Kullanma_Kilavuzu.pdf');
}

async function main() {
  const files = [];
  files.push(await bakimPdf());
  files.push(await dokumanPdf());
  files.push(await tracePdf());
  files.push(await kullaniciPdf());
  files.push(await kilavuzPdf());
  for (const file of files) {
    const st = fs.statSync(file);
    console.log(`${file} ${st.size}`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
