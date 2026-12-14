# MARVEL — 3 aylık süreç sınaması ve tüm ekran taraması

Tarih: 29–30 Kasım 2026 · Firma: Metal Marvel Figür Sanayi A.Ş. (MARVEL) · Ortam: `main` + bu sınamanın düzeltmeleri

## 1. Özet

| Ölçüt | İlk durum | Son durum |
|---|---:|---:|
| 3 aylık süreç API çağrısı | 732 | 982 |
| Başarısız çağrı | **118** (8 grup) | **0** |
| Arayüz taraması: ekran | 195 | 195 |
| Arayüz taraması: HATA (JS / 5xx / eksik uç) | **30** | **0** |
| Kullanıcıya gösterilen hata mesajı | 26 (çoğu gerçek hata) | 14 (hepsi beklenen doğrulama) |
| Arayüz taraması: uyarı | 10 | 0 |
| Firma sızıntısı (liste uçları, seçili firma dışı kayıt) | **9 uç** | **0** |
| `npm test` | 316/316 | 322/322 |

## 2. 3 aylık süreç (13 hafta, 31 Ağustos – 28 Kasım 2026)

`node scripts/demo-metal-marvel-sim.js --hafta=13 --baslangic=2026-08-31`

Her hafta, departman kullanıcılarıyla (marvel.satis, marvel.sa, marvel.planlama, marvel.uretim.dokum/cnc, marvel.kalite, marvel.depo, marvel.finans, marvel.ik, marvel.proje):

1. **CRM → Satış:** aday → fırsat → satış teklifi → satış siparişi (müşteriler dönüşümlü, miktar değişken)
2. **Satınalma:** direkt PO (paketleme) + talep → RFQ → tedarikçi teklifi → PO → onay akışı (>50K)
3. **Mal kabul:** kısmi mal kabul (600/800 kg) → giriş kontrol → GKK onayı → hammadde deposu; hafta sonunda kalan 200 kg
4. **Üretim:** döküm iş emri (siparişe bağlı) + CNC iş emri → başlat → operasyon tamamla → CKK onayı → CKK→mamul transferi
5. **Proje:** kalıp projesi + 4 iş paketi (atamalı)
6. **Sevk:** sevk emri → irsaliye (adres + taşıyıcı) → onay → e-İrsaliye (mükellef müşteri) / matbu irsaliye (mükellef olmayan)
7. **Fatura:** irsaliyeden satış faturası → muhasebeleştir → e-Fatura / e-Arşiv; mal kabulden alış faturası → 3'lü eşleştirme → muhasebeleştir
8. **İK:** işe alım ilanı → aday → işe al; izin talebi → onay; puantaj giriş/çıkış → işle; ay sonunda bordro dönemi + çalışma + hesapla
9. **Kalite:** NCR → CAPA; periyodik kalibrasyon
10. **Planlama:** MRP Çalıştır
11. **Ay sonu:** açık faturalara tahsilat/ödeme (+onay), hammadde sayımı (fire) + onay, fason sipariş + emanet deposuna stok bağı + fason sevk, (2. ay) satış iadesi

Oluşan veri (MARVEL):

| Kayıt | Adet | Kayıt | Adet |
|---|---:|---|---:|
| CRM aday / fırsat | 13 / 13 | Satış teklifi / siparişi | 13 / 14 |
| SA talebi / RFQ / teklif | 13 / 13 / 13 | SA siparişi | 39 |
| Mal kabul / giriş kontrol | 26 / 26 | KK emri (GKK+CKK) | 65 |
| Üretim emri | 26 | Stok hareketi | 403 |
| Sevk emri / irsaliye | 14 / 14 | Fatura (satış+alış) | 26 |
| Muhasebe fişi | 26 | e-Belge kaydı | 21 |
| Tahsilat / ödeme | 26 | Sayım / fason sipariş / fason sevk | 3 / 3 / 3 |
| Proje / iş paketi | 13 / 52 | Personel | 533 |
| NCR / CAPA / kalibrasyon | 13 / 13 / 16 | Onay kaydı | 39 |
| MRP çalışması | 13 | | |

Tüm çağrılar `docs/metal-marvel/evidence/marvel-sim-api-log.json` dosyasında; başarısızlar uç noktaya göre gruplanır.

## 3. Arayüz tam taraması

`node scripts/qa/ui-tam-tarama.mjs` (Playwright, headless Chromium, 1440×900)

Her ekranda: liste yükleme → **Uygula / Temizle** → **CSV / Excel / Word / PDF** → ilk satırı seç → **İncele** (yeni sekmede form, sekmeler, Bilgi menüsü, e-Belge / Detay Doldur / BOM-Rota düğmeleri) → **Düzelt + Kaydet** → **Kopyala** → **Sil** (onay penceresi iptal edilir; kayıt silinmez) → **Yeni + boş Kaydet** (doğrulama mesajı beklenir).

Denenen düğmeler (son tarama): Uygula / Temizle / CSV / Excel / Word / PDF 190'ar ekran; İncele 121; Düzelt + Kaydet 109; Kopyala 103; Sil 104; Yeni + boş Kaydet 147. Rapor ekranlarında var olmayan uca giden İncele/Yeni düğmeleri kaldırıldığı için İncele sayısı ilk taramadan (137) düşüktür.

Raporlar: `docs/qa/ui-tarama/rapor-ilk.md` (düzeltmeden önce), `docs/qa/ui-tarama/rapor.md` (son). Ekran görüntüleri depoya girmez (`/opt/cursor/artifacts/ui-tarama/`).

## 4. Bulunan ve düzeltilen hatalar

| Alan | Hata | Etki | Düzeltme |
|---|---|---|---|
| Stok / lot | Giriş kontrol ve KK onayı, transfer, statü değişimi, irsaliye sevki, sayım farkı, fason sevk lot'lu stoğu **lotsuz** taşımaya çalışıyordu (BUG-008 kuralı reddediyordu) | Alaşım GKK'dan çıkamıyor, üretim "yetersiz stok", lot'lu mamul sevk edilemiyor, sayım farkı kapanmıyor | Parti seçilmezse FIFO parti dağıtımı (tek noktada: transfer + statü + sevk + sayım + fason) |
| e-Belge | Arayüzde e-Belge gönderme, firma e-Belge ayarı ve mükellef kaydı **yoktu**; irsaliyeden fatura e-İrsaliye gönderimine bağlı | Kullanıcı irsaliyeden fatura kesemiyordu | **e-Belge Ayarları**, **e-Belge Mükellefleri** ekranları; irsaliye/fatura formunda **e-Belge Gönder**; matbu irsaliye (seri+sıra) ile faturalama |
| Firma izolasyonu | Sipariş→iş emri adayları, stok rezervasyonları, MRP bağımsız ihtiyaç, fason sevk/tüketim, fiyat listeleri, proje riskleri, cari hareket listesi, CAPA başka firmaların kayıtlarını listeliyordu; üretim parametrelerinde `is_active OR TRUE AND company_id` öncelik hatası | Firma A kullanıcısı firma B verisini görüyordu | Liste uçlarına firma filtresi; `scripts/qa/firma-sizinti-denetimi.js` ile 186 uç doğrulandı |
| Hata yanıtları | 462 rota `catch` bloğu ham Postgres mesajıyla 500 dönüyordu | Kullanıcı "duplicate key value violates…" görüyor, logda iz yok | Kısıt/zorunlu/biçim → 400, tekrar/FK → 409, stok iş kodları → 400; 500'ler loglanır |
| Form alanları | Boş tarih `""` (22007), boş seçim `""` → `Number("")=0` → FK hatası | CAPA, fiyat listesi, İK personel, çalışma takvimi, proje işi, onay rotası, MRP parametre kaydedilemiyordu | İstek gövdesinde tarih ve `*_id` alanlarında `""` → `null` |
| Fason | Emanet deposu sevk işleminin içinde açılıp hata halinde geri alınıyordu | Ürün emanet deposuna bağlanamadığı için fason sevk **hiç** yapılamıyordu | Emanet deposu fason siparişte açılır |
| Belge künyesi | İrsaliyeye alıcı VKN/vergi dairesi yazılmıyor, okuma cariden dolduruyordu | Onaylı belgede değişiklik yapmadan Kaydet "tax_id değişmek istendi" kilidine takılıyordu | Migration 170: tetikleyici + geriye dönük doldurma |
| Kalite / İK | CAPA firma kapsamı yok, geçersiz durum 500; bordro dönemi tekrarı 500, ay sonu tarihi UTC+3'te bir gün geri | Yanlış liste, okunmaz hata, yanlış bordro bitiş tarihi | Kapsam + doğrulama; 409; UTC hesap |
| Ekranlar | Rapor ekranlarında (mizan, bilanço, kokpit, proje panoları, puantaj…) İncele, fason türev listelerinde Yeni, muhasebe dönemi / Onaylarım Düzelt var olmayan uçlara gidiyordu | 404 / boş form | Geçersiz düğmeler kaldırıldı; onay ekranları onay kaydından okur |
| Mesajlar | Kilitli belge mesajında API yolu ve kolon adı ("POST /sales_orders/33/iptal", "ship_country"); "partner_id zorunlu." gibi teknik doğrulama metinleri | Son kullanıcıya anlamsız | "«İptal» işlemi · durumu «Kapali» yapın", "Cari zorunlu.", "En az bir satır girin." |
| Seçim alanları | İki seçenekli alan (ör. onay kuralı "Ret sonucu (boş = varsayılan)") mevcut kayıtta boşsa ilk seçenek gösterilip kaydediliyordu; boş tarih "" gönderiliyordu | Değişiklik yapmadan Kaydet doğrulamaya takılıyor / değer uyduruluyor | Mevcut kayıtta boş değer boş kalır; boş tarih null |
| Kilit uyarısı | Kilitli belgede kullanıcı düzenleyip ancak Kaydet'te kilit hatası görüyordu | Emek kaybı | Düzelt açılırken uyarı |
| Demo verisi | `npm run demo:marvel` firma temizliğinde ortak (company_id boş) hesap planı ve dönemleri siliyordu | Her demo çalıştırmasında diğer firmaların muhasebesi bozuluyordu | Ortak kayıt temizliği yalnız `--null-temizle` ile |

Beklenen doğrulamalar (hata sayılmadı): boş formda "satirlar zorunlu", "partner_id zorunlu", "Vergi kodu zorunlu"; onaylı GKK/CKK ve giriş kontrolünde "Belge kilitli"; stok hareketi üretmiş mal kabulde düzenleme engeli; iş kuralı gereği alış faturasında 3'lü eşleştirme şartı.

## 5. Açık kalan konular ve öneriler

1. **Kilitli belgede Düzelt:** Düzelt açılırken artık uyarı gösteriliyor (`GET /belge-kilit/:tablo/:id`; ne değiştirilemez, hangi işlem yapılır). Düzelt düğmesi bilinçli olarak açık bırakıldı; kilitli belgelerde not alanları ve durum (kalan kapatma) hâlâ güncellenebiliyor. Giriş kontrol / KK emri / tahsilat / sayım ekranları kendi kilit mesajlarını kullanıyor; bunlar da aynı uyarıya bağlanabilir.
2. **Fatura tarihi:** İrsaliyeden / mal kabulden fatura oluştururken tarih seçilemiyor (bugün). Dönem sonu faturalaması için tarih alanı eklenmeli.
3. ~~**Yarı mamul WIP tüketim kuralı**~~ (çözüldü): yarı mamul bileşenler WIP deposundan düşer (`tests/uretim_yari_mamul_tuketim_deposu.test.js`).
4. **Geliştirme DB'si ve testler:** `npm test` geliştirme veritabanına test kayıtları (TST* firmaları, firmasız faturalar) yazıyor. Testler için `npm run test:isolated -- --docker --fresh` kullanılmalı.
5. **GİB canlı:** gönderimler sandbox (MOCK). Canlı için entegratör kimlik bilgileri + `GIB_CANLI=Evet`; firma e-Belge ayarları ve müşteri VKN/il/ilçe verisi tamamlanmalı.
6. **Kâğıt irsaliye numarası:** matbu seri/sıra onaydan önce girilmeli (onay sonrası belge kilitli).

## 6. Canlıya geçiş kontrol listesi

- [ ] `main` güncel; `npm run migrate` (170'e kadar) ve `npm run predeploy`
- [ ] `NODE_ENV=production`, güçlü `JWT_SECRET`, `DATABASE_URL`; `ERP_AUTH_SOFT` / `SEED_DEMO_DATA` **tanımsız**
- [ ] Her firma için **e-Belge Ayarları** (adres il/ilçe, gönderici etiketleri); müşteri kartlarında VKN/TCKN, vergi dairesi, il/ilçe
- [ ] e-Fatura / e-İrsaliye mükellef listesi (entegratör sorgusu veya **e-Belge Mükellefleri** ekranı)
- [ ] Stok kartı ↔ depo bağları (Stok-Depo ekranı); fasoncu emanet depolarına ürün bağları
- [ ] Kullanıcı yetki grupları (SATINALMA onay, KALITE, FINANS…) ve firma yetkileri
- [ ] `npm test`, `npm run qa:smoke`, `node scripts/qa/firma-sizinti-denetimi.js`, `node scripts/qa/ui-tam-tarama.mjs` temiz
- [ ] Yedek + geri dönüş tatbikatı (`npm run db:drill`)

## 7. Tekrar çalıştırma

```bash
npm run migrate && npm start
node scripts/demo-metal-marvel-sim.js --hafta=13 --baslangic=2026-08-31
node scripts/qa/firma-sizinti-denetimi.js --firma=MARVEL
npx playwright install chromium && node scripts/qa/ui-tam-tarama.mjs
```
