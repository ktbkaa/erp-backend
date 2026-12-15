# SGK / GİB bildirim dosyaları

Tarih: 2026-12-14 · Kapsam: bordro çalışmasından SGK aylık prim ve hizmet bildirimi için dosya üretimi.

## Ne üretiliyor, ne üretilmiyor

| Çıktı | Durum | Not |
|---|---|---|
| SGK **e-Bildirge V2** `AYLIKBILDIRGELER` XML | Üretilir, **resmî XSD ile doğrulanır** | Şema `schemas/sgk/AYLIKBILDIRGELER.xsd` (v2.1, değiştirilmemiş kopya). Geçersiz XML asla verilmez (422 `SGK_XSD_HATASI`). |
| **MPHB** "SGK Bildirimleri / Sigortalı Çalışan Bilgileri" CSV | Üretilir, **resmî bir içe aktarma biçimi değildir** | Kılavuzdaki alanlara göre sıralanmış bir giriş tablosudur (elle/kopyala-yapıştır giriş için). MPHB'nin dosya yüklemeyi bu sütun düzeniyle kabul ettiği **doğrulanmadı**. |
| Önizleme (JSON) | Üretilir | TCKN maskeli; tutarlar yalnız hassas veri yetkisiyle. Hatalar/uyarılar listelenir. |
| **MUHSGK2 / 1003B** (MPHB) tam XML'i | **Üretilmez** | Mükellef verisi (vergi dairesi kodu, telefon/alan kodu, `türKodu` anlamları vb.) sistemde yok ve doğrulanamadı. |
| **MUHSGK 1003A** (muhtasar) XML'i | **Üretilmez** | Aynı nedenle; ayrıca vergi türü/ödeme kırılımı eşlemesi doğrulanamadı. |
| Prim ve hizmet belgesinin SGK'ya gönderilmesi | Yok | Sistem yalnız dosyayı üretir; imzalama/yükleme kullanıcı tarafındadır. |

> **Önemli:** 2020/Mart döneminden beri özel sektörde aylık prim ve hizmet belgesi **MPHB** ile verilir (hizmet dönemi ≥ 2020/01); e-Bildirge V2 XML'i bugün esas olarak kamu idareleri ile ≤ 2019/12 dönemleri içindir. Bu yüzden özel sektör firması için asıl yararlı çıktı MPHB giriş tablosu ve ön kontrol raporudur; e-Bildirge XML'i resmî XSD'ye uygunluğu kanıtlanmış olarak sağlanır ama kullanılabileceği dönem/mükellef türü kullanıcı tarafından teyit edilmelidir.

## Uç

`GET /hr-bordro/rapor/sgk-vergi/bildirge/:runId` (ekran `hr-rapor-sgk-vergi`; yeni permissionMap girdisi gerekmedi, önek zaten kayıtlı).

Parametreler:

- `bicim=onizleme` (varsayılan) | `xml` | `mphb-csv`
- `is_yeri` — 26 haneli SGK işyeri sicili. Birden fazla işyeri varsa zorunlu (409 `ISYERI_SECIMI_GEREKLI`; sicil yanıtta maskeli listelenir). Bir dosya bir işyeri içindir.
- `kanun=IND2:05510,IND5:25510` — teşvik kodu → SGK kanun numarası eşlemesi (aşağıya bakın).
- `cikis=<personel_id>:<SGK işten ayrılış kodu>` — otomatik eşlenemeyen çıkış nedenleri için elle kod.

Kurallar:

- Dosya (`xml`, `mphb-csv`) yalnız **kesinleşmiş** çalışmadan (Kesin / OdemeAktarildi / Muhasebelesti) ve **hassas veri yetkisiyle** üretilir (409 `TASLAK_BORDRO`, 403). Önizleme taslaktan da alınır.
- Bildirim verisinde hata varsa (TCKN geçersiz, işyeri sicili geçersiz/eksik, belge türü eşlenemedi vb.) dosya üretilmez (422 `SGK_VERI_HATALI`, hata listesi personel id'si ile). Sessizce personel atlanmaz.
- Fark (`run_type='Fark'`) bordrosu için bildirim desteklenmez (409 `SGK_FARK_DESTEKLENMIYOR`): ek/iptal belge mahiyeti (E/I) doğrulanmadı.
- TCKN, maaş, IBAN ve işyeri sicili günlüğe yazılmaz; IBAN dosyalarda hiç yer almaz.

## Kaynaklar (erişim: 2026-12-14)

| Konu | Kaynak |
|---|---|
| e-Bildirge V2 XSD (v2.1) | https://ebildirge.sgk.gov.tr/WPEB/jsp/duyuru/meslekkod_files/AYLIKBILDIRGELER.xsd |
| GİB Uygulama Hazırlama Kılavuzu (MUHSGK_22.xsd = 1003A, MUHSGK2_13.xsd = 1003B, EBYN.xsd; V134.0, 01.11.2026) | https://ebeyanname.gib.gov.tr/UygulamaHazirlamaKilavuzu.zip |
| MPHB 1003B kılavuzu (19.01.2020) | https://ebeyanname.gib.gov.tr/muphb2.pdf |
| SGK işten ayrılış nedenleri | https://uyg.sgk.gov.tr/SigortaliTescil/jsp/nedenleryeni.html |
| Belge türleri / kanun listesi (Last-Modified 2022-11-23) | https://ebildirge.sgk.gov.tr/WPEB/jsp/duyuru/belgeturleri.pdf |
| Eksik gün nedenleri (SGK il müdürlüğü yayını) | https://aksaray.sgk.gov.tr/download/downloadfile?d=bf4d0eca-fbdd-428e-bb2f-448fa58eb4ff&f=3fbf6c0e-782a-4be8-8bf0-f314bef6f43b.pdf |

## Doğrulanan alanlar (kaynağı olan)

- **XML yapısı ve tüm alan uzunlukları/aralıkları**: XSD'den (ISYERISICIL 21 hane, KONTROLNO 01–97, ISYERIARACINO 0–999, ISYERIUNVAN/ISYERIADRES ≤ 50, AD/SOYAD ≤ 18, GUN 0–90, BELGETURU 01–92, KANUN 5 karakter, EKSIKGUNNEDENI 0–26, ISTENCIKISNEDENI 0–60). Üretilen her dosya XSD'ye karşı doğrulanır; testler bunu kanıtlar.
- 26 haneli işyeri numarası konumları (kılavuz): yeni ünite 6–7, eski ünite 8–9, sıra no 10–16, il 17–19, alt işveren 24–26; XML'de 21 + 2 + 3 olarak bölünür.
- Belge türü: `01` tüm sigorta kolları (normal çalışan), `02` SGDP (emekli çalışan) — SGDP için kanun seçilemez (`00000`).
- Prim ödeme günü tam ayda 30; kısmi ayda fiili gün (puantaj ile aynı hesap).
- İşten ayrılış nedeni eşlemesi yalnız birebir olanlar için: Istifa → 03, IsverenFeshi → 04, Askerlik → 12, Olum → 10, Evlilik → 13.
- Eksik gün nedeni kodları: 01 İstirahat, 06 Kısmi istihdam, 12 Birden fazla, 13 Diğer, 15 Devamsızlık, 21 Diğer ücretsiz izin vb.
- Belge 1 için SGK'nın yayımladığı kanun listesi (2022-11-23 tarihli); listede olmayan kanun için uyarı verilir (`KANUN_LISTEDE_YOK`).
- Hizmet dönemi ≥ 2020/01 için MPHB; tahakkuk nedeni A = yasal süresinde, B = süresi dışında.

## Doğrulanamayan / varsayım içeren alanlar

Bunlar kodda işaretlidir ve uyarı/hata ile kullanıcıya gösterilir; tahmin edilen değer sessizce yazılmaz.

| Alan | Durum |
|---|---|
| `GIRISGUN` / `CIKISGUN` biçimi | XSD yalnız aralığı (0–3112) verir; **GGAA** (gün×100+ay) olduğu kılavuzdaki "gün/ay" ifadesinden çıkarıldı, örnek dosya bulunamadı. **Doğrulanmadı.** |
| `KANUN` sıfır dolgusu (`00000`, `05510`) | XSD yalnız 5 karakter uzunluğu der; sıfır dolgusu **çıkarım**. Doğrulanmadı. |
| Teşvik kodu (IND2/IND5/YOK) → kanun numarası | **Eşleme yapılmaz**; kullanıcı `kanun=` ile verir. Teşvikli personelde eşleme yoksa `00000` gider ve `TESVIK_KANUN_ESLENMEDI` uyarısı çıkar. |
| `KONTROLNO` | İşyeri numarasının 22–23. hanesi alınır; sağlama algoritması doğrulanmadı (yalnız 01–97 aralığı XSD'den). |
| `ISYERIVERGINO` | Firma kartındaki vergi numarası olduğu gibi; boşsa yazılmaz. |
| `MESLEKKOD`, `RAPCALISTI`, `UCRETLIIZINGUN`, `UIPEK` | Üretilmez (isteğe bağlı alanlar; sistemde karşılığı yok / anlamı doğrulanamadı). |
| İşten ayrılış nedeni: Anlasmali, Emeklilik, DenemeSuresi, IsverenHakliFesih, IsciHakliFesih, Diger | Birebir eşleşen SGK kodu **doğrulanamadı**; `cikis=` ile elle verilmezse hata (`ISTEN_CIKIS_NEDENI_ESLENEMEDI`) ve dosya üretilmez. |
| Eksik gün nedeni 19 (ücretsiz doğum izni) / 20 (ücretsiz yol izni) | Puantajda ücretsiz izin türü ayrımı yok; hepsi 21 olarak gider. Nedeni belirlenemeyen eksik gün 13 + uyarı (`EKSIK_GUN_NEDENI_BELIRSIZ`). |
| Prim/ikramiye (`PRIM_IKRAMIYE`) | Bileşen kodu `PRIM`, `IKRAMIYE`, `URETIM_PRIMI` olanlar; sistemde ayrı sınıf alanı yok. Başka bileşen adlarıyla tanımlı primler bu alana girmez. |
| XML kodlaması | UTF-8 (SGK'nın kabul ettiği kodlama kaynaklarda doğrulanamadı). |
| MPHB CSV sütun düzeni | Kılavuz alanlarına göre bizim düzenimiz; resmî içe aktarma şablonu **değildir**. |
| Belge mahiyeti | Her zaman `A` (asıl). Ek/iptal (E/I) ve Fark bordrosu desteklenmez. |
| MUHSGK2 / 1003A | Üretilmez (yukarıya bakın). |

## Testler

`tests/bordro_sgk_bildirge.test.js` — saf yardımcılar (işyeri bölme, GGAA, taban gün, eksik gün nedeni, kanun), XSD'nin geçersiz XML'i reddetmesi ve sentetik firma ile uçtan uca: önizleme maskesi, taslakta dosya üretmeme, TCKN eksikken 422, geçerli XML'in XSD'den geçmesi, ay ortası giriş (`GIRISGUN`), çıkış + istifa (`CIKISGUN`, `ISTENCIKISNEDENI`), SGDP belge türü, kanun eşlemesi, geçersiz çıkış kodu, MPHB CSV, Fark bordrosunda 409.
