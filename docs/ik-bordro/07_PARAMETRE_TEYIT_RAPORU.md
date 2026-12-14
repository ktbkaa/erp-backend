# Bordro parametre teyit raporu (TR-2026) — 14.12.2026

Kapsam: `06_TESLIM_RAPORU.md` §7'de "resmî metinden onaylanmalı" denen `[IKINCIL]` / `[KANUN]` / `[IÇTIHAT]` etiketli değerler. Yöntem: resmî kaynağın metnine erişip değeri okumak; erişilemeyen/yoruma açık noktayı **doğrulanmadı** bırakmak. Sonuçlar `db/migrations/211_ik_bordro_parametre_teyit.sql` ile `hr_payroll_param_values` tablosuna (`source_ref`, `source_url`, `verified_at`, `verification_status`) yazıldı; kodda sabit oran yoktur.

## Doğrulananlar

| Parametre | Değer | Sonuç | Kaynak |
|---|---|---|---|
| `SGDP_EMPLOYEE_RATE` | 0,075 | Doğrulandı | 5510 geç.14/a (SGDP = md.81/1-c oranı + %30; %30'un 1/4'ü sigortalı) ve SGK İşveren Prim Oranları tablosu: https://www.mevzuat.gov.tr/MevzuatMetin/1.5.5510.pdf · https://sgk.gov.tr/Content/Post/c7812ea8-5087-413f-aeb5-d3c1d153e11a/Isveren-Prim-Oranlari-2026-01-13-04-52-38 |
| `SGDP_EMPLOYER_RATE` | 0,2475 | Doğrulandı | Aynı kaynaklar: %30'un 3/4'ü = %22,5 + KVSK %2,25. Hazine indirimi (md.81/1-ı) SGDP'ye uygulanmaz; işsizlik primi yok |
| `SEVERANCE_CEILING` (01.01–30.06) | 64.948,77 | Doğrulandı | HMB Mali ve Sosyal Haklar Genelgesi 06.01.2026 Sıra No:1 md.3: https://ms.hmb.gov.tr/uploads/2026/01/2026-Yili-Ocak-Ayina-Ait-Mali-ve-Sosyal-Haklara-Iliskin-Genelge-f65182d63c880a4c.pdf |
| `SEVERANCE_CEILING` (01.07–31.12) | 73.729,87 | Doğrulandı | HMB Genelgesi Sıra No:5 md.2: https://ms.hmb.gov.tr/uploads/2026/07/2026-Yili-Temmuz-Ayina-Ait-Mali-ve-Sosyal-Haklara-Iliskin-Genelge-9b5304ed658d77cb.pdf |
| `SEVERANCE_DAYS_PER_YEAR` | 30 | Doğrulandı | 1475 md.14: https://www.mevzuat.gov.tr/MevzuatMetin/1.5.1475.htm |
| `OVERTIME_MULTIPLIER` | 1,5 | Doğrulandı | 4857 md.41/1: https://www.mevzuat.gov.tr/MevzuatMetin/1.5.4857.pdf · Fazla Çalışma Yönetmeliği md.4: https://www.mevzuat.gov.tr/MevzuatMetin/yonetmelik/7.5.6249.htm |
| `OVERTIME_SHORT_MULTIPLIER` | 1,25 | Doğrulandı | 4857 md.41/3 ve Yönetmelik md.4 (aynı URL'ler) |
| `HOLIDAY_EXTRA_DAYS` | 1 | Doğrulandı | 4857 md.47 |
| `MONTH_DAYS` | 30 | Doğrulandı | 5510 md.3/14 (ay = 30 gün) ve 1475 md.14. **Düzeltme:** önceki kaynak notu "4857 md.49" idi; md.49 30 günü yazmıyor |
| `MONTHLY_HOURS_DIVISOR` | 225 | Doğrulandı (içtihat) | Kanunda sabit bölen yok. Yargıtay 9. HD 2025/3595 E., 2025/4600 K.: https://mevzuat.adalet.gov.tr/ictihat/1173323000 (haftalık 45 saat için 225; yeraltı 187,5). Haftalık süresi 45 saatten farklı personelde bu parametre uygulanmaz |
| `WEEKLY_REST_EXTRA_DAYS` | 1,5 | Doğrulandı (içtihat) | 4857 md.46 oran düzenlemez. Yargıtay 9. HD 2016/7708 E., 2019/18054 K.: https://mevzuat.adalet.gov.tr/ictihat/553071400 — aylık ücretliye ilave 1,5 yevmiye; 2,5 yevmiye hesabı mükerrer |
| `SGK_INCENTIVE_POINTS_IND5` | 5 | Doğrulandı, **kapsamı daraltıldı** | 5510 geç.108 + md.81/1-ı; SGK teşvik sayfası: 5 puan yalnız **imalat sektörü** için ve **31.12.2026'ya kadar**: https://sgk.gov.tr/Content/Post/c52f99f0-da6c-4029-9b9a-a0d6f96a6a42/Guncel-Sigorta-Primi-Tesvik-Destek-ve-Indirimleri-2026-08-04-10-29-55 |
| `SGK_INCENTIVE_POINTS_IND2` | 2 | Yeni satır, doğrulandı | md.81/1-ı (7566 s. K. ile 4→2, 01.01.2026): imalat dışı işyerleri için 2 puan |

## Bulgular (davranış değişikliği)

1. **Varsayılan teşvik kodu IND5'ten IND2'ye çevrildi.** 5 puan yalnız imalat işyerlerine; önceki varsayılan imalat dışı firmalarda işveren maliyetini eksik gösteriyordu. Boş kod = IND2; imalat personeli için `IND5` açıkça seçilmeli, teşviksiz için `YOK`. (`hesapService.js`, `tazminatDb.js`, `routes/hr_payroll.js`, personel kartı etiketi.) Mevcut kayıtlarda açıkça `IND5` yazılı personel etkilenmez.
2. **İcra 1/4 üst sınır değildir.** İİK md.83: haczolunacak miktar, takdir edilen geçim payı düşüldükten sonra "dörtte birinden az olamaz" (alt sınır). Motor `ICRA_MAX_RATIO` ile net ücretin 1/4'ünü tavan olarak uyguluyor; bu yasal üst sınır olarak doğrulanamadı. Satır `Dogrulanmadi` bırakıldı. İcra dairesinin yazıyla bildirdiği tutar/oran esas alınmalıdır.
3. Hazine desteğinin 2027 için (5 puan) uzatılması Cumhurbaşkanı kararına bağlıdır; karar doğrulanmadığı için 2027 değeri girilmedi.

## Doğrulanamayanlar / sistemin denetlemedikleri

- `ICRA_MAX_RATIO` = 0,25: yukarıdaki nedenle **doğrulanmadı**; doğrulama tarihi bilerek boş.
- 17.04.2026 öncesi SGK yemek istisnası ve TR-2025 parametre seti: kapsam dışı, hâlâ tanımsız (bkz. `03_MEVZUAT_PARAMETRELERI.md`).
- Teşvik şartlarını (imalat/NACE C olma, prim borcu yok, bildirgeyi süresinde verme, kayıt dışı/sahte sigortalı yok, kamu ihale işi hariç) işletme sağlar; sistem denetlemez.
- Hazine genelgelerinin PDF'leri görüntü tabanlıdır; metin OCR ile okundu ve iki genelgedeki rakamlar (64.948,77 ve 73.729,87) birebir eşleşti.
- Tüm okumalar 14.12.2026 tarihlidir; mevzuat değişirse yeni sürüm "Kopyala" ile açılır (kopyalanan satırlar `Dogrulanmadi` olarak başlar).
