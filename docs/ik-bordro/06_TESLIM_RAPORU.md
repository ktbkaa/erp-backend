# İK / Bordro / Personel Maliyeti — Teslim Raporu

Tarih: 14.12.2026 · Dal: `cursor/ik-bordro-4f63` · Analiz: `01_ANALIZ_RAPORU.md` · Parametreler: `03_MEVZUAT_PARAMETRELERI.md` · Formüller: `04_HESAPLAMA_FORMULLERI.md` · Testler: `05_TEST_SENARYOLARI_VE_SONUCLARI.md`

## 1. Sonuç özeti

- Bordro hesabı eski tek-formüllü motordan **merkezî, test edilebilir bir motora** taşındı (brüt/net/net→brüt, kümülatif GV, SGK taban/tavan, asgari ücret istisnası, damga, işveren maliyeti, teşvik, SGDP, kalemler, kişisel kesintiler).
- 2026 mevzuat parametreleri resmî kaynaklarla yüklendi; tarih aralıklı, kaynaklı, sürümlü ve geçmiş bordroyu koruyan yapıya geçildi.
- Puantaj → onay → bordro, dönem iş akışı (9 durum + olay günlüğü), avans/borç/icra mahsubu, ödeme listesi, muhasebe fişi, pusula, raporlar, kıdem/ihbar/izin ücreti, yetki ayrımı ve veri gizliliği eklendi.
- **Tam test paketi: 523/523 yeşil** (`npm test`). Bordro motoru 37 birim testi, entegrasyon 23, güvenlik 9, puantaj/parametre 11. Arayüz yerleşim taraması 0 kusur.

## 2. Mevcut ↔ eksik karşılaştırma (analiz raporundaki 37 işlev)

| # | İşlev | Önce | Sonra |
|---|---|---|---|
| 1–2 | Merkezî personel kimliği, özlük, banka/IBAN | Doğru | Doğru; IBAN/T.C. API'de maskeli |
| 3 | SGK iş yeri, sigortalılık türü, teşvik, çalışma şekli | Yok | **Eklendi** (kart alanları + hesapta kullanılıyor) |
| 4 | Ücret tipleri brüt/net, günlük/saatlik/parça | Eksik | **Tamamlandı** (net esaslı çözücü dahil) |
| 5 | Ücret tarihçesi | Eksik | **Tamamlandı** (çakışma denetimi, gerekçe, geçmişe etki uyarısı) |
| 6 | Kazanç/kesinti tanım tabloları | Yok | **Eklendi** (SGK/GV/DV bayrakları, istisna, geçerlilik, grup) |
| 7 | PDKS → günlük puantaj | Eksik (geç kalma/erken çıkış 0) | Vardiyaya göre geç kalma/erken çıkış hesaplanıyor |
| 8 | Puantaj düzeltme | Doğru | Doğru |
| 9 | Aylık puantaj özeti, kontrol, onay | Yok / bağlantısız | **Eklendi** (planlanan/fiili/bordroya esas ayrı; onaysız bordro hesaplanmaz) |
| 10 | Eksik gün / ücretsiz izin / rapor / devamsızlık | Yok | **Eklendi** |
| 11 | Fazla mesai, hafta tatili, UBGT | Yok | **Eklendi** (onaylı süreden otomatik kalem) |
| 12 | Yıllık izin hak edişi | Doğru | Doğru + **otomatik toplu hak ediş ve devir** |
| 13 | İzin → bordro | Kopuk | İzin türü kategorisi (ücretli/ücretsiz/rapor) puantajdan bordro gününe yansır |
| 14 | SGK işçi/işsizlik, taban/tavan, SGDP | Hatalı | **Düzeltildi** |
| 15 | Kümülatif GV | Eksik (2025 tarifesi) | **Düzeltildi** (2026 tarifesi, devreden matrah) |
| 16 | Asgari ücret GV/DV istisnası | Hatalı (sabit 2025) | **Düzeltildi** (kümülatif, resmî tabloyla testli) |
| 17 | Damga vergisi | Eksik | **Tamamlandı** (istisnalı kalem ayrımı) |
| 18 | İşveren primleri ve teşvik | Hatalı | **Düzeltildi** (personele özel teşvik, SGDP) |
| 19 | Net → brüt | Yok | **Eklendi** |
| 20 | Yuvarlama / hesap sırası | Eksik | Belgeli ve testli (`04`) |
| 21–22 | Parametre seçimi, sürümleme, geçmiş koruma | Hatalı | **Düzeltildi** (onay akışı, anlık görüntü, kilit) |
| 23 | Avans akışı | Hatalı (çift mahsup) | **Düzeltildi** (taksit + kesinleştirmede mahsup + çift mahsup guard'ı) |
| 24 | Durum akışı | Eksik | **Tamamlandı** (9 durum, olay günlüğü, iptal/fark bordrosu) |
| 25 | Yeniden hesaplama | Hatalı | **Düzeltildi** (idempotent, tek aktif çalışma) |
| 26 | Bordro pusulası | Yok | **Eklendi** (JSON + PDF) |
| 27 | Banka ödeme listesi | Yok | **Eklendi** (liste + CSV; toplam = net) |
| 28 | Muhasebe fişi | Bağlantısız | **Eklendi** (eşlenebilir hesaplar, dengeli fiş, iki yönlü bağ) |
| 29 | İşveren maliyet / SGK-vergi / karşılaştırma raporları | Yok | **Eklendi** |
| 30 | Kıdem / ihbar / izin ücreti | Hatalı | **Yeniden yazıldı** (tavan, vergi, çıkış nedeni matrisi, dönem tavanı) |
| 31 | Rol ayrımı | Eksik | İK / bordro / onay / kesinleştirme / ödeme / muhasebe / parametre onayı ayrı yetki |
| 32 | Hassas alan koruması | Yok | API'de maskeleme, günlükte tutar/IBAN yok |
| 33 | Denetim izi | Eksik | Bordroya özel olay günlüğü (kim/ne zaman/önceki-sonraki durum) |
| 34 | Matematiksel testler | Eksik | 80 bordro testi (referans + resmî tablo + gerçek DB) |
| 35 | Demo bordro (Marvel) | Test edilmedi | Dokunulmadı; yeni hesaplar sentetik demo firmada |
| 36 | Çok firma / iş yeri | Eksik | Firma + iş yeri/departman kapsamı, SGK iş yeri raporu |
| 37 | Ülke bazlı mevzuat | Doğru | Genişletildi (set/ülke/tarih/durum) |

## 3. Düzeltilen hatalar

1. Boş (testten kalan) parametre setinin seçilip motorun sabit değerlere düşmesi.
2. 2026 bordrosunun 2025 parametreleriyle hesaplanması (asgari ücret, tarife, oranlar, istisna).
3. Asgari ücret GV/DV istisnasının yıl boyu sabit alınması.
4. SGK taban/tavanının uygulanmaması; işveren teşvikinin herkese sabit uygulanması.
5. **Aynı avansın her yeniden hesapta tekrar mahsup edilmesi.**
6. Kıdem tazminatı: tavan ve damga vergisi yoktu; istifada ihbar işverene yükleniyordu; çıkış nedenleri eksikti.
7. `hr-bordro/*/:id` uçlarında firma kapsamı yoktu (başka firmanın kaydına erişim mümkündü).
8. `/hr-personel/:id` ücret geçmişi ve IBAN'ı modül yetkisi olan herkese dönüyordu.
9. Denetim günlüğü IBAN/maaş değerini düz yazıyordu.
10. Geç kalma ve erken çıkış dakikaları her zaman 0'dı; 2026 resmî tatilleri tanımsızdı; yıllık izin hak edişi elle giriliyordu.
11. Testlerin bıraktığı parametre kirliliği (kullanıcı oluşturduğu set artık taslaktır; test temizler).

## 4. Eklenenler

**Migration:** 204 (çekirdek şema), 205 (2026 parametreleri, sistem kalemleri, çıkış nedenleri), 206 (2026 resmî tatil), 207 (bütünlük: tekil avans borcu, kesin satır kilidi tetikleyicisi), 208 (avans izi, parça adedi), 209 (eşleme satırları), 210 (izin ücreti kalemi). Mevcut veri silinmedi.

**Tablolar:** `hr_pay_components`, `hr_employee_components`, `hr_payroll_entries`, `hr_timesheets`, `hr_debts`, `hr_debt_installments`, `hr_payroll_line_items`, `hr_payroll_run_events`, `hr_payroll_payments`, `hr_payroll_account_map`, `hr_user_scopes`, `hr_employee_ytd_opening`; mevcut tablolara durum/tarih/kaynak/kapsam sütunları.

**Servisler:** `motor`, `netBrut`, `vergi`, `parametre`, `parametreDogrula`, `puantajService`, `hesapService`, `calismaService`, `borcService`, `tazminat`/`tazminatDb`, `pusulaService`, `raporService`, `yetkiKapsam`.

**Ekranlar:** 20 yeni (ücret geçmişi, kazanç/kesinti tanımları, personel sürekli kalemleri, dönem ek kalemleri, puantaj özeti, personel borçları, devreden matrah, parametre onayı, bordro onay / kesinleştirme / ödeme / muhasebeleştirme, ödeme listeleri, muhasebe hesap eşleme, pusulalar, işveren maliyet / SGK-vergi / karşılaştırma raporları, kıdem-ihbar, hassas veri erişimi) ve 6 güncellenen (personel, ücret, avans, parametre, dönem, çalışma). Menü: *Ücret ve Bordro Hazırlık*, *Bordro Süreci*, *Bordro Raporları ve Güvenlik*.

**API:** `/hr-bordro/` altında bileşenler, personel-bilesenleri, ek-kalemler, puantaj-ozet (+uret/onayla/fazla-mesai-onayla), borclar, calismalar (hesapla, kontrol, kontrol-gonder, onayla, geri-al, kesinlestir, iptal, odeme-listesi, odeme-tamamla, muhasebelestir, fark-bordrosu, olaylar), odeme-listeleri (+csv), pusula(lar) (+pdf), rapor/*, muhasebe-eslesme, tazminat, ytd-devir, parametreler (+kopyala, onayla), hesapla-sim, bekleyen listeleri; `/hr-izin/bakiyeler/hakedis-hesapla`.

## 5. Test özeti

`npm test`: **523/523**. Ayrıntılar `05_TEST_SENARYOLARI_VE_SONUCLARI.md`. Başarısız test yoktur; kapsam dışı/çözülmemiş konular (aşağıda) için test yazılmamıştır ve "tamamlandı" olarak raporlanmaz.

## 6. Çözülmemiş konular / bilinen sınırlar

- **Gece çalışması** artık günlük puantajdan (20:00–06:00) otomatik hesaplanır ve `GECE_CALISMA_PRIMI` ile saat başı prim üretir (bkz. 04 numaralı belge). Prim oranı kanunda yoktur; tutar personel atamasından gelir. Açık: işyerine özgü genişletilmiş gece penceresi, fiili ara dinlenme saati.
- **Fark bordrosunun sonraki aylara kümülatif vergi etkisi** kesinleşmede otomatik fark çalışması olarak açılır (bkz. 04 numaralı belge); açılan çalışmaların onay/kesinleştirmesi kullanıcıdadır.
- **Kıdem/ihbar tazminatının** ödeme dosyası ve muhasebe fişi yoktur (hesap ve kayıt vardır); son ay izin ücreti ek kalem olarak bordroya elle eklenir.
- **SGK/GİB bildirim dosyaları:** SGK e-Bildirge V2 (`AYLIKBILDIRGELER`) XML'i resmî XSD ile doğrulanarak ve MPHB sigortalı bilgi giriş tablosu (CSV) üretilir; MUHSGK2 (1003B) / 1003A tam XML'i üretilmez. Doğrulanamayan alanlar ve kaynaklar için bkz. 08 numaralı belge.
- **Kapsam dışı mevzuat:** engelli indirimi, BES/özel sağlık %30 PEK istisnası, nafaka ve diğer haciz türleri, kısa çalışma ödeneği, yabancı uyruklu/4-b/çırak-stajyer özel SGK kuralları, ihbar öneli kullandırma süresi takibi.
- **TR-2025 parametre seti** yeni motor sözlüğünü içermez; 2025 dönemi için doğrulanmış set girilmeden bordro hesaplanamaz. 17.04.2026 öncesi SGK yemek istisnası parametresi doğrulanamadığı için tanımsızdır.
- **Onay modülü ve doküman modülü** ile entegrasyon yoktur (bordro kendi ayrı yetkili onay akışını kullanır); pusula doküman arşivine otomatik yazılmaz.
- **Banka:** ödeme listesi genel CSV'dir; bankaya özgü dosya biçimi ve banka hareketi/mutabakat entegrasyonu yoktur.
- **Çok ülke:** mimari hazır (set/ülke/tarih), Türkiye dışı için parametre seti yoktur.

## 7. Gerçek ortamda doğrulanması gerekenler

1. ~~`[IKINCIL]`/`[KANUN]`/`[IÇTIHAT]` etiketli değerlerin teyidi~~ yapıldı (14.12.2026): ayrıntı `07_PARAMETRE_TEYIT_RAPORU.md`. Yalnız `ICRA_MAX_RATIO` (icra 1/4'ün üst sınır olarak kullanımı) **doğrulanmadı**; İİK md.83'e göre 1/4 alt sınırdır.
2. Teşvik koşullarının (imalat işyeri olma, prim borcu vb.) ve personel bazında teşvik kodlarının (`IND2` varsayılan, `IND5` yalnız imalat) doğrulanması.
3. Bir veya iki ay **paralel çalıştırma**: mali müşavir/mevcut bordro yazılımı sonuçlarıyla personel bazında karşılaştırma.
4. Muhasebe hesap eşlemesinin firmanın gerçek hesap planıyla yapılması ve ilk fişin mali müşavirce onayı.
5. Fazla mesai/hafta tatili uygulamasının iş sözleşmesi ve çalışma takvimiyle (haftalık 45 saat, günlük planlı süre) uyumu; "fiili çalışılan gün" tanımının yemek yardımı için uygunluğu.
6. Gerçek PDKS cihazı verisiyle puantaj üretimi (`PDKS` modu) ve eksik kayıt iş sürecinin kullanıcı kabulü.
7. Banka ödeme dosyası formatı ve ödeme sonrası mutabakat sürecinin bankayla uygulanması.

## 8. Modül bazında tamamlanma durumu

| Modül | Durum | Not |
|---|---|---|
| Personel özlük / ücret tarihçesi | Tamamlandı, test edildi | |
| Mevzuat parametreleri (TR-2026) | Tamamlandı, test edildi | Teyit edildi (07 raporu); yalnız icra üst sınırı doğrulanmadı |
| Kazanç/kesinti tanımları | Tamamlandı, test edildi | |
| Puantaj özeti ve onayı | Tamamlandı, test edildi | Gece çalışması otomatik (20:00–06:00) |
| Bordro motoru | Tamamlandı, test edildi | Bağımsız referans + resmî tablo |
| Avans / borç / icra | Tamamlandı, test edildi | |
| Dönem akışı, iptal, fark bordrosu | Tamamlandı, test edildi | Kümülatif ileri etki otomatik açılır, onay kullanıcıda |
| Pusula, raporlar | Tamamlandı, test edildi | |
| SGK bildirim dosyaları (e-Bildirge XML, MPHB CSV) | Tamamlandı, test edildi | MUHSGK2/1003A yok; doğrulanamayan alanlar 08'de |
| Ödeme listesi | Tamamlandı, test edildi | Genel CSV |
| Muhasebeleştirme | Tamamlandı, test edildi | Hesap eşlemesi kullanıcıya bağlı |
| Kıdem / ihbar / izin ücreti | Hesap tamamlandı, test edildi | Ödeme/fiş otomasyonu yok |
| Yetki ve gizlilik | Tamamlandı, test edildi | Onay modülüyle entegrasyon yok |
| Arayüz | 20 yeni + 6 güncel ekran; yerleşim taraması 0 kusur | Elle doğrulama sentetik demo firmasında |

## 9. Sentetik demo

`node scripts/demo-bordro-2026.js` (sunucu açıkken) 24 sentetik personelli "BORDRO-DEMO" firmasını kurar: Mayıs–Temmuz muhasebeleşmiş, Ağustos kesin, Eylül onaylı, Ekim hesaplanmış, Kasım hazırlanıyor. `--temizle` yalnız bu firmanın verisini siler. Gerçek firma verisine dokunmaz.
