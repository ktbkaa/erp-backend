# Pilot kabul testi, yük testi ve geri dönüş tatbikatı

Canlıya geçiş öncesi, kod dışı kanıt gerektiren üç başlık. Her başlıkta nasıl çalıştırılacağı, geçme ölçütü ve
sonucun nereye yazılacağı verilmiştir. Sonuçlar `docs/metal-marvel/evidence/` altına kaydedilir.

## 1. Yük ve yanıt boyutu duman testi

```bash
npm start                                   # sunucu ayakta
npm run qa:yuk -- --firma=8 --istek=60 --es=10
```

- 14 ana liste ucuna 10 eşzamanlı istekle toplam 60 GET gönderir.
- Geçme ölçütü: her uçta **p95 ≤ 1500 ms**, **hata 0**, **yanıt ≤ 5 MB**. İhlalde çıkış kodu 1.
- Çıktı: `docs/metal-marvel/evidence/yuk-testi.json`.
- Bilinen sınır: liste uçlarının çoğu sayfalama parametresi almaz, SPA sayfalamayı istemci tarafında yapar. Yalnız
  `/stok-hareketleri` `limit` (vars. 500, en çok 2000) ve `offset` destekler. Veri hacmi büyüdüğünde en büyük yanıtlar
  ilk darboğazdır; test bu boyutu raporlar ve eşiği aşan ucu işaretler. Sunucu tarafı sayfalama eşik aşıldığında
  ilk iş olarak planlanmalıdır.
- Geçmiş bulgu: ilk koşuda `/stok-hareketleri` p95 1.719 ms idi (her hareket için ayrı sorgu); toplu yüklemeyle 305 ms'ye indi.

## 2. Yedekten geri dönüş tatbikatı (RPO / RTO)

Hedefler (işletmeyle onaylanmalı): **RPO ≤ 24 saat**, **RTO ≤ 1 saat**.

```bash
npm run db:backup                           # yedek al
npm run db:drill -- --fresh                 # boş DB'ye geri yükle, birebir doğrula, sil
```

- Tatbikat çıktısındaki `ok: true`, `backup_age_hours` ve `rto_estimate_s` değerleri tutanağa yazılır.
- Geçme ölçütü: `ok: true`, `rto_estimate_s` ≤ 3600, tablo satır sayıları kaynakla eşit.
- Haftalık otomatik tatbikat: `.github/workflows/db-restore-drill.yml`.
- Tutanak şablonu: tarih/saat · yedek dosyası · yedek yaşı · geri yükleme süresi · doğrulayan kişi · sonuç.

## 3. Pilot kullanıcı kabul testi (UAT)

Gerçek kullanıcılar, kendi görevlerini **test ortamında** tamamlar. Her senaryo bir belge zinciri ve bir kontrol
sorgusu içerir; kabul için kontrol sorgusunun sonucu kullanıcı tarafından da görülmelidir.

| # | Rol | Senaryo | Kabul kanıtı |
|---|-----|---------|--------------|
| 1 | Satış | Teklif → sipariş → sevk → irsaliye → fatura | Belge numaraları zinciri; fatura tutarı = sipariş tutarı |
| 2 | Satınalma | Talep → sipariş → mal kabul → giriş kalite | Stok bakiyesi Kalitede → onayla Kullanılabilir |
| 3 | Depo | Transfer, sayım farkı, negatif çıkış denemesi | Negatif çıkış reddedilir; sayım farkı hareket olarak görünür |
| 4 | Üretim | İş emri → operasyon tamamlama → üretim girişi | Tüm planlı bileşenler tüketilmiş; kapanışta maliyet kartı dolu |
| 5 | Kalite | Uygunsuzluk → CAPA | CAPA bir uygunsuzluğa veya tanımlı kaynağa bağlı |
| 6 | Finans | Fatura muhasebeleştirme → tahsilat → yaşlandırma | Fiş dengeli; yaşlandırmada kapanan fatura yok |
| 7 | Finans | İade faturası | Ters fiş ve cari hareketi oluşur |
| 8 | İK | İzin talebi, bakiye yetersizliği | Bakiyesiz izin reddedilir |
| 9 | Yönetici | Kullanıcı kilidi aç, MFA sıfırla | Kilitli hesap yeniden girer |
| 10 | Yetkisiz kullanıcı | Başka modül ekranı / başka firma kaydı | 403 ve denetim kaydı |

Kabul tutanağı: senaryo no · kullanıcı · tarih · sonuç (geçti/kaldı) · açıklama · imza. Tüm senaryolar geçmeden
canlıya geçiş onaylanmaz.

## Otomatik doğrulamalar (her PR'da)

`npm test` içinde: `tests/denetim_mutabakat.test.js` (fiş dengesi, alt defter = genel muhasebe, stok defteri = bakiye,
dönemsel dağılım), `tests/denetim_stok_butunluk.test.js` (eşzamanlı çıkış, rollback),
`tests/denetim_mrp_referans.test.js` (elle hesaplanmış MRP), `tests/denetim_yetki_senaryolari.test.js` (rol bazlı ret,
kimlik sahteciliği), `tests/hesap_guvenligi.test.js` (kilitleme, MFA, parola politikası).
