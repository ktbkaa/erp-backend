'use strict';

/**
 * KTB ERP — Arayüz Yerleşim Raporu (UTF-8 PDF): kullanıcı geri bildirimi, bulgular, düzeltmeler ve önce/sonra görüntüleri.
 *   node scripts/build-yerlesim-raporu.js
 * Girdi: docs/metal-marvel/evidence/ekran-yerlesim.json (npm run qa:yerlesim çıktısı) ve evidence/yerlesim/{once,sonra}/*.png
 */
const fs = require('fs');
const path = require('path');
const { createReport } = require('./lib/raporPdf');

const ROOT = path.join(__dirname, '..');
const EV = path.join(ROOT, 'docs', 'metal-marvel', 'evidence');
const IMG = path.join(EV, 'yerlesim');
const OUT = path.join(ROOT, 'docs', 'metal-marvel', 'KTB_ERP_Arayuz_Yerlesim_Raporu.pdf');
const ART = '/opt/cursor/artifacts/KTB_ERP_Arayuz_Yerlesim_Raporu.pdf';

const tr = (v) => Number(v).toLocaleString('tr-TR');

async function main() {
  const r = createReport('KTB ERP Arayüz Yerleşim Raporu');
  const tara = JSON.parse(fs.readFileSync(path.join(EV, 'ekran-yerlesim.json'), 'utf8'));
  const ekranSayisi = new Set(tara.sonuc.map((x) => x.ekran)).size;
  const boyutlar = tara.boyutlar.join(', ');

  r.cover('KTB ERP · 14 Aralık 2026', 'Arayüz Yerleşim Raporu', [
    'Kullanıcı geri bildirimi: pencere boyutu değiştikçe iç içe geçen alanlar, alanların altında "hayalet" kutu, sekmeli olması gereken ekranların tek sayfada olması ve süzgeçte tablodan seçim yapılamaması.',
    `Yöntem: ${ekranSayisi} menü ekranının liste ve ilk kaydın formu ${tara.boyutlar.length} pencere boyutunda (${boyutlar}) tarayıcıda açılıp otomatik ölçüldü (npm run qa:yerlesim).`,
    'Sonuç: düzeltmelerden sonra tüm görünümlerde kusur 0; ana ekranlar her test koşusunda yeniden sınanır.',
  ]);

  r.h1('1. Sonuç özeti');
  r.table(['Ölçü', 'Değer'], [
    ['Taranan ekran', tr(ekranSayisi)],
    ['Pencere boyutları', boyutlar],
    ['Ölçülen görünüm (liste + form)', tr(tara.goruntulenen)],
    ['Kusurlu görünüm (düzeltme sonrası)', tr(tara.kusurlu)],
    ['İlk tarama (1440×900) kusurlu görünüm', '191 (çoğu hayalet kutu ve süzgeç değer kutusunun gizli kalması)'],
  ], [250, 261]);
  r.bullets([
    'Dört şikâyetin dördü de yeniden üretildi, kök nedenleri bulundu ve giderildi.',
    'Ölçüm bir kez değil kalıcı araç olarak eklendi: yeni ekran veya bileşen aynı kusurları getirirse test kırılır.',
  ]);

  r.h1('2. Bulgular ve düzeltmeler');
  r.table(['#', 'Belirti', 'Kök neden', 'Düzeltme'], [
    ['1', 'Alanların altında boş "hayalet" kutu', 'Bileşenlerin display:flex/grid tanımı hidden niteliğini eziyordu; "Arasında" operatörü için gizli ikinci değer kutusu görünür kalıyordu', 'Genel [hidden]{display:none!important} kuralı'],
    ['2', 'Süzgeçte değer kutusu yok; "Ağaç no" tablodan seçilemiyor', 'Operatör boşken değer kutusu gizleniyordu; Ağaç no düz metin alanıydı', 'Değer kutuları her zaman görünür; değer girilince operatör otomatik dolar; Ağaç no / Mamul stok / Bileşen stok tablodan seçilir; süzgeçler sunucuya gider'],
    ['3', 'Süzgeç etiketleri ("Mamul miktar") alanın üstüne biniyor', 'Etiket sütunu sabit 3,6 rem ve kırılmayan metin', 'Etiket sütunu genişleyebilir, uzun etiket satır kırar'],
    ['4', 'Dar pencerede ekran başlığı firma adının üstüne biniyor', 'Başlık kısalmıyordu', 'Önce başlık, sonra firma adı kısaltılır'],
    ['5', '800 px altında form sekmeleri içeriğin altında kayboluyor', 'Izgara alanları tek sütuna geçerken iki adlı alan şablonu kalıyordu', 'Sekme şeridi yatay, içerik altında'],
    ['6', 'Ek Belgeler paneli başka ekranların üstünde görünüyor', 'Panel formun değil ana kapsayıcının sonuna ekleniyordu', 'Panel formun içine eklenir, ekran değişince kaldırılır, kart olarak biçimlendirildi'],
    ['7', 'Açık trace penceresi sonraki ekranlarda kalıyor', 'Ekran geçişinde kapanmıyordu', 'Ekran açılırken kapatılır'],
    ['8', 'Kısa/dar pencerede süzgeç içeriği listenin üstüne taşıyor', 'Sabit yüksekliğe sıkıştırılan kutu içeriği dışarı taşırıyordu', 'Orta yükseklikte sınır kalkar ve sayfa kayar; çok kısa pencerede kutu kendi içinde kayar'],
    ['9', 'Dar pencerede aksiyon çubuğu süzgeçle çakışıyor', 'Sarılan düğmeler "auto" satıra sığmıyordu', 'Satır yüksekliği içeriğe göre (max-content)'],
    ['10', 'Belge başlığı kısa pencerede küçük kaydırma kutusuna sıkışıyor', 'Başlığa 28vh üst sınır konmuştu', 'Başlık tam görünür, form bütün olarak kayar'],
    ['11', 'Onay kutusu etiketleri komşu alana biniyor', 'Etiket tek satıra zorlanıyordu', 'Uzun etiket satır kırar'],
    ['12', 'Sayfa Sorguları araç çubuğu listenin altında kalıyor', 'Izgarada üç çocuk, iki satır tanımlıydı', 'Üç satırlı ızgara'],
    ['13', 'MRP Konsol: parametre, kapsam ve sonuç tek uzun sayfada', 'Üç bölüm alt alta yerleştirilmişti', 'Parametreler / Kapsam / Sonuçlar sekmeleri; parametre bölümleri alt sekmeler'],
    ['14', 'Cari Kartı gibi formlarda 6 başlık tek sayfada', 'Bölümler sekmesiz alt alta', 'Dört ve üzeri bölümlü sayfalar bölüm sekmeleriyle gösterilir; zorunlu alan uyarısı gizli bölümü açar'],
  ], [18, 140, 170, 183], { size: 7.5 });

  const cift = [
    ['bom-once-1440.png', 'bom-sonra-1440.png', 'Ürün Ağacı Patlatma — süzgeç (hayalet kutu ve gizli değer kutuları → görünür, tablodan seçilebilir alanlar)'],
    ['bom-once-800.png', 'bom-sonra-800.png', 'Ürün Ağacı Patlatma, 800 px — kırpılan süzgeç ve çakışan başlık → düzgün yerleşim'],
    ['mrp-once-1440.png', 'mrp-sonra-1440.png', 'MRP Konsol — tek uzun sayfa → Parametreler / Kapsam / Sonuçlar sekmeleri'],
    ['stok-once-800.png', 'stok-sonra-800.png', 'Stok Kartı formu, 800 px — sekmeler içeriğin altında → yatay sekme şeridi'],
    ['ek-once-1440.png', 'ek-sonra-1440.png', 'Ölçü Birimleri listesi — başka ekrandan sızan Ek Belgeler paneli → temiz liste'],
    ['fason-once-1440.png', 'fason-sonra-1440.png', 'Fason Parametreleri — üst üste binen onay kutusu etiketleri → satır kıran etiketler'],
    ['agac-once-800.png', 'agac-sonra-800.png', 'Ürün Ağacı listesi, 800 px — listenin üstüne taşan süzgeç → sığan süzgeç'],
  ];
  r.h1('3. Önce / sonra');
  for (const [o, s, ac] of cift) {
    const po = path.join(IMG, 'once', o);
    const ps = path.join(IMG, 'sonra', s);
    r.h3(ac);
    if (fs.existsSync(po)) r.shot(po, 'Önce');
    if (fs.existsSync(ps)) r.shot(ps, 'Sonra');
  }

  r.h1('4. Denetim aracı ve tekrar');
  r.bullets([
    'npm run qa:yerlesim: tüm menü ekranlarını liste ve form olarak 3 boyutta açar (--boyut=1440x900,1024x700,800x600,1920x1080,640x800 ile genişletilir); çıktı docs/metal-marvel/evidence/ekran-yerlesim.json.',
    'Ölçülen kusurlar: üst üste binen alan/etiket/düğme, görünür kalan [hidden] öğe, yatay sayfa taşması, çakışan üst bar öğeleri, kırpılan etiket, değer kutusu gizli süzgeç, aynı kutuda 4+ bölüm başlığı sekmesiz.',
    'tests/ekran_yerlesim.test.js: ana ekranlar 3 boyutta kusursuz olmalı; Ağaç no seçimi, MRP sekmeleri ve bölüm sekmeleri tarayıcıda uçtan uca sınanır. Chrome veya MARVEL verisi yoksa atlanır.',
    'Sınır: otomatik ölçüm yerleşim kusurlarını yakalar; renk, yazı tipi ve bilgi mimarisi gibi görsel tercihler insan gözüyle değerlendirilmelidir.',
  ]);

  await r.finish([OUT, ART], 'KTB_ERP_Arayuz_Yerlesim_Raporu.pdf');
  console.log(OUT, (fs.statSync(OUT).size / 1024).toFixed(0), 'KB');
}

main().catch((e) => { console.error(e); process.exit(1); });
