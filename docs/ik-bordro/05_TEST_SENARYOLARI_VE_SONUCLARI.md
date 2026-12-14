# Test Senaryoları ve Sonuçları

Tüm testler **sentetik** firma/personel ile çalışır; gerçek maaş veya hassas veriyle deneme yapılmamıştır. Test dosyaları `tests/` altındadır; `npm test` ile çalışır.

## 1. Doğrulama yöntemi

- **Bağımsız referans:** `tests/bordro_motor.test.js` içindeki `ref()` fonksiyonu motoru kullanmaz; tamsayı kuruş aritmetiği, dilim sabit tutarları ve **resmî aylık asgari ücret istisna tablosu** (4.211,33 / 4.537,75 / 5.615,10; damga 250,70) ile hesap yapar. Motor çıktısı kalem kalem (brüt, SGK matrahı, SGK/işsizlik işçi, GV matrahı, GV, DV, yasal net, net, SGK/işsizlik işveren, toplam maliyet) karşılaştırılır.
- **Resmî kontrol değerleri:** asgari ücretli net 28.075,50; 60.000 TL brüt Ocak neti 47.356,63; yıllık asgari ücret GV istisnası toplamı 57.881,23; tarife iç tutarlılığı.
- **Kümülatif vergi:** 100.000 TL brütlü personel 12 ay boyunca dilim geçişleriyle ay ay referansla eşleşir.
- **Veritabanı entegrasyonu:** gerçek PostgreSQL üzerinde, sentetik firma kurup uçtan uca akış; her test kendi verisini siler.

## 2. Senaryo matrisi (istenen ≥ 20 senaryo)

| # | Senaryo | Doğrulanan |
|---|---|---|
| S01 | Asgari ücretli (Ocak) | net 28.075,50; GV = DV = 0 |
| S02 | Asgari ücretli (Temmuz, 6 ay kümülatif) | net aynı kalır (istisna 4.537,75) |
| S03 | Yüksek brüt 60.000 | net 47.356,63; GV 3.438,67; DV 204,70 |
| S04 | Yıl içi vergi dilimi değişimi (100.000, 12 ay) | her ay referansla birebir; yıllık GV toplamı eşit |
| S05–S06 | Net ücretli (50.000 net; asgari net) | net→brüt→net kuruşu tutar; 28.075,50 net → 33.030 brüt |
| S07 | Eksik gün (20/30) | ücret/SGK günü orantılı |
| S08 | Ücretsiz izin (25 gün) | taban günlük orantılı |
| S09 | Raporlu (22 gün) | SGK günü 22 |
| S10 | Fazla mesai (20 sa × 1,5) | 6.000 TL; tüm matrahlara dahil |
| S11 | Hafta tatili çalışması | 2 gün × yevmiye × 1,5 |
| S12 | Bayram/genel tatil çalışması | 1 ilave yevmiye |
| S13 | Prim / ikramiye | tüm matrahlara dahil, kümülatif vergi |
| S14 | Yemek yardımı | 22 gün × 300 istisnası; aşan kısım matrahta |
| S15 | Yol yardımı (nakdi) | istisnasız |
| S16 | Avans mahsubu | net düşer, vergi değişmez |
| S17 | İcra kesintisi | net ücretin %25'i ile sınırlı, kalan ertelenir |
| S18 | Emekli çalışan (SGDP) | işçi %7,5, işsizlik yok, işveren %24,75 |
| S19 | Yeni başlayan (20 gün) | taban günlük orantılı |
| S20 | İşten ayrılan (12 gün) | ücret ve SGK günü 12 |
| S21 | SGK tavanı | 400.000 brütte matrah 297.270 |
| S22 | SGK tabanı | taban uygulanır + uyarı |
| S23 | Teşvik | 5 puan: işveren %16,75; yok: %21,75 |
| S24 | Günlük / saatlik / parça başı ücret | 39.000 / 45.000 / 45.000 |
| S25 | Kuruş yuvarlama (33.030,37) | referansla eşit |
| S26 | Çoklu firma / personel bağımsızlığı | kümülatif durum personele özel |
| K1–K5 | Kıdem / ihbar / izin ücreti | hizmet süresi, tavan (dönem), istifa, <1 yıl, izin ücreti SGK+vergi |
| P1–P7 | Puantaj | PDKS eksik kayıt, izin onayı, rapor, devamsızlık + hafta tatili kaybı, onaysız fazla mesai, cumartesi, ay içi giriş/çıkış |

## 3. Entegrasyon (gerçek DB) senaryoları — `tests/bordro_entegrasyon.test.js`

| Test | Kanıtlanan |
|---|---|
| Ücret tarihçesi | yeni ücret eskiyi kapatır; geriye dönük/çakışan kayıt `UCRET_CAKISMA`; geçersiz tip reddedilir |
| Bileşen ataması | yemek kalemi; kesinti sürekli atanamaz; gruba özel kalem başka gruba atanamaz |
| Puantaj özeti | planlanan/fiili/bordro günü ayrı; izin/rapor/devamsızlık/fazla mesai/hafta tatili/UBGT; ay içi giriş-çıkış |
| Puantaj onayı | onaysız hesap `PUANTAJ_ONAYLANMADI` ve durum `PuantajBekliyor`; satır yazılmaz |
| Hesaplama | A1–A10 satırları motor + referans girdisiyle bire bir (net ücretli, SGDP, eksik gün, yeni/ayrılan) |
| İdempotans | 3 kez hesap: satır/kalem/toplam/olay çoğalmaz, sonuç aynı |
| Mutabakat | bordro toplamı = personel toplamı; brüt − kesinti = net; kalem toplamı = brüt; maliyet = brüt + işveren primleri |
| Kontrol listesi | ücretsiz personel engel; giderilince onay |
| Avans/borç | taksitli borç; hesapta mahsup, kesinleşmede işlenir; çift ödeme reddi; iki taksit tamamlanınca kapanır; iptalde geri alınır |
| Kesinleştirme kilidi | kesin satır güncellenemez/silinemez (DB tetikleyicisi); olay günlüğü kullanıcı + zaman |
| Dönem sırası | önceki dönem kesin değilse kesinleştirme reddi; mükerrer mahsup guard'ı |
| Ödeme listesi | IBAN eksik engeli; toplam = bordro net; ikinci liste reddi; CSV toplamı = net |
| Muhasebe | eşleme yoksa 422; dengeli fiş (borç = alacak); fiş ↔ bordro iki yönlü bağ; net alacağı = net toplamı; mükerrer fiş engeli |
| Fark bordrosu | yalnız değişen personel; kalem düzeyinde fark; normal bordro etkilenmez; muhasebeleşir; mutabakat tamam |
| İptal | gerekçe zorunlu; mahsup geri alınır; ödemesi yapılmışsa reddedilir; döneme yeni çalışma açılabilir |
| Pusula / PDF | kazanç, kesinti, matrah, istisna, net, işveren maliyeti; PDF üretimi |
| Raporlar | işveren maliyeti, SGK/vergi, karşılaştırma bordro toplamlarıyla uyuşur |
| Tazminat | önizleme + çıkış kaydı motorla; istifada ihbar tazminatı yok |
| İzin hak edişi | md.53 tablosu, idempotans, devreden bakiye |
| Geç kalma / erken çıkış | vardiyaya göre dakika |

## 4. Güvenlik senaryoları — `tests/bordro_guvenlik.test.js`

İK kullanıcısı maaş/bordro/rapor/pusula uçlarına giremez (403); IBAN/T.C./SGK sicil/ücret API'de maskelenir ve ham değer sızmaz; maskeli değer kaydedilirse gerçek veri silinmez; hesaplama / onay / kesinleştirme / ödeme / muhasebe / parametre onayı ayrı yetkilerdir; yetkisiz deneme denetim kaydı bırakır; günlüklerde tutar/IBAN/kimlik değeri yoktur; iş yeri kapsamı (liste, pusula, çalışma satırları); başka firma kaydı `FIRMA_KAPSAM` / `FIRMA_YETKI_YOK`; hassas erişim listesi yalnız yöneticiye.

## 5. Parametre senaryoları — `tests/bordro_puantaj_parametre.test.js`

TR-2026 seti doğrulamadan geçer ve DB değerleri resmî sabitlerle aynıdır; her değer kaynak etiketi taşır ve doğrulama tarihi olmayanlar listelenir; boş/taslak set seçilmez; yeni sürüm taslak olarak kopyalanır; eksik anahtar / çakışan aralık onayı engeller; kesinleşmiş bordroda kullanılan set değiştirilemez.

## 6. Arayüz doğrulaması

- `tests/ekran_yerlesim.test.js` içine bordro ekranları eklendi (3 pencere boyutu, çakışma/hayalet kutu denetimi).
- `npm run qa:yerlesim`: 26 İK/bordro ekranı × 3 boyut = **0 kusur**; tüm ekranlar 1024×700'de **476 görünüm, 0 kusur**.
- Tarayıcıda elle doğrulama (sentetik demo firması): çalışma listesi, çalışma formu (detay satırları), iş akışı düğmeleri ve "Kontrol listesi" eylemi (`docs/ik-bordro` ile birlikte teslim edilen ekran görüntüleri).

## 7. Sonuçlar

Son tam çalıştırma sonuçları `06_TESLIM_RAPORU.md` içindedir.
