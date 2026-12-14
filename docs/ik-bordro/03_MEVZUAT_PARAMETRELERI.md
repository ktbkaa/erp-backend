# Mevzuat Parametreleri (Türkiye 2026) ve Resmî Kaynaklar

Sistemde bordro parametreleri koda gömülü değildir: `hr_payroll_param_sets` (set, geçerlilik aralığı, durum), `hr_payroll_param_values` (anahtar/değer, **tarih aralıklı**, kaynak, doğrulama tarihi) ve `hr_payroll_tax_brackets` (gelir vergisi tarifesi) tablolarından okunur. Eksik parametre sessizce varsayılana düşmez; hesap `PARAM_YOK` hatasıyla durur.

Kurallar:

- Yalnızca **Onaylı** ve **dolu** setler seçilir; boş/taslak set bordro hesabına girmez (eski motordaki boş set hatası kapatıldı).
- Onay, zorunlu anahtar listesi + tarife iç tutarlılığı + geçerlilik çakışması denetiminden geçer (`POST /hr-bordro/parametreler/{id}/onayla`).
- Kesinleşmiş bordroda kullanılan set değiştirilemez (`PARAM_KULLANIMDA`); yeni mevzuat için "Kopyala" ile yeni sürüm açılır. Her bordro çalışması hesap anında kullandığı tüm değerlerin **anlık görüntüsünü** (`param_snapshot`) saklar; sonraki mevzuat değişikliği geçmiş bordroları değiştirmez.
- Kaynak etiketleri: `[RESMI]` resmî metinden doğrulandı · `[IKINCIL]` birden çok ikincil yayınla çapraz doğrulandı, resmî metin ayrıca teyit edilmeli · `[KANUN]` / `[IÇTIHAT]` kanun maddesi veya yerleşik içtihat; bu sistemde resmî metinden okunup doğrulanmadı (doğrulama tarihi boş bırakıldı).

## TR-2026 seti (01.01.2026 – 31.12.2026) — sistemdeki değerler

| Parametre | Değer | Geçerlilik | Açıklama | Kaynak / dayanak | Doğrulama tarihi |
|---|---|---|---|---|---|
| `HOLIDAY_EXTRA_DAYS` | 1 | 2026 tümü | Ulusal bayram/genel tatil çalışmasında ilave yevmiye | [KANUN] 4857 md.47 ve md.49 son fıkra | **doğrulanmadı** |
| `ICRA_MAX_RATIO` | 0.25 | 2026 tümü | İcra kesintisi üst sınırı (net ücretin oranı) | [KANUN] 2004 s. İİK md.83 (resmî metinden bu sistemde doğrulanmadı) | **doğrulanmadı** |
| `MEAL_EXEMPT_DAILY_IT` | 300 | 2026 tümü | Yemek istisnası günlük tutar (GV/DV) | [RESMI] 193 s. GVK md.23/8 ve 2026 tebliğ güncellemesi | 2026-12-14 |
| `MEAL_EXEMPT_DAILY_SGK` | 300 | 2026-04-17 → — | Yemek istisnası günlük tutar (SGK) — 17.04.2026 ve sonrası | [RESMI] SGK Genelgesi 2026/12 (07.05.2026). 17.04.2026 öncesi için değer tanımlanmadı (doğrulanamadı) | 2026-12-14 |
| `MIN_WAGE_GROSS` | 33030 | 2026 tümü | Brüt asgari ücret (aylık) | [RESMI] ÇSGB asgari ücret sayfası; RG 26.12.2025-33119 | 2026-12-14 |
| `MONTHLY_HOURS_DIVISOR` | 225 | 2026 tümü | Aylık ücretten saat ücretine bölen | [IÇTIHAT] haftalık 45 saat × 7,5 hafta | **doğrulanmadı** |
| `MONTH_DAYS` | 30 | 2026 tümü | Aylık ücret / SGK gün esası | [KANUN] 5510 SSK ay 30 gün esası; 4857 md.49 aylık ücret 30 gün | **doğrulanmadı** |
| `OVERTIME_MULTIPLIER` | 1.5 | 2026 tümü | Fazla çalışma saat ücreti çarpanı | [KANUN] 4857 md.41 | **doğrulanmadı** |
| `OVERTIME_SHORT_MULTIPLIER` | 1.25 | 2026 tümü | Fazla sürelerle çalışma çarpanı | [KANUN] 4857 md.41/3 | **doğrulanmadı** |
| `SEVERANCE_CEILING` | 64948.77 | 2026-01-01 → 2026-06-30 | Kıdem tazminatı tavanı (01.01.2026–30.06.2026) | [IKINCIL] Hazine ve Maliye Bakanlığı duyurusu; bordro/denetim yayınlarıyla çapraz doğrulandı | 2026-12-14 |
| `SEVERANCE_CEILING` | 73729.87 | 2026-07-01 → 2026-12-31 | Kıdem tazminatı tavanı (01.07.2026–31.12.2026) | [IKINCIL] Hazine ve Maliye Bakanlığı duyurusu; bordro/denetim yayınlarıyla çapraz doğrulandı | 2026-12-14 |
| `SEVERANCE_DAYS_PER_YEAR` | 30 | 2026 tümü | Kıdem tazminatı: hizmet yılı başına gün | [KANUN] 1475 md.14 | **doğrulanmadı** |
| `SGDP_EMPLOYEE_RATE` | 0.075 | 2026 tümü | Emekli çalışan (SGDP) işçi payı | [IKINCIL] 5510 geç.14 + SGK 2026 prim tablosu; birden çok yayın çapraz doğrulandı | 2026-12-14 |
| `SGDP_EMPLOYER_RATE` | 0.2475 | 2026 tümü | Emekli çalışan (SGDP) işveren payı (%22,5 + KV %2,25; indirim yok) | [IKINCIL] 5510 geç.14, md.81/1-c, md.81/1-ı; birden çok yayın çapraz doğrulandı | 2026-12-14 |
| `SGK_CEILING_MONTHLY` | 297270 | 2026 tümü | SGK prime esas kazanç üst sınırı (aylık) | [RESMI] 5510 md.82 (asgari ücretin 9 katı); SGK Genelgesi 2026/2 | 2026-12-14 |
| `SGK_EMPLOYEE_RATE` | 0.14 | 2026 tümü | SGK işçi payı (MYÖ %9 + GSS %5) | [RESMI] 5510 md.81 | 2026-12-14 |
| `SGK_EMPLOYER_RATE_FULL` | 0.2175 | 2026 tümü | SGK işveren payı (MYÖ %12 + GSS %7,5 + KV %2,25; indirimsiz) | [RESMI] 5510 md.81 + SGK 2026 prim tablosu | 2026-12-14 |
| `SGK_FLOOR_MONTHLY` | 33030 | 2026 tümü | SGK prime esas kazanç alt sınırı (aylık) | [RESMI] 5510 md.82 (brüt asgari ücret) | 2026-12-14 |
| `SGK_INCENTIVE_POINTS_IND5` | 5 | 2026 tümü | Hazine desteği — 5 puanlık SGK işveren indirimi (personel teşvik kodu IND5) | [RESMI] 5510 md.81/1-ı (şartlar işyeri bazında teyit edilmelidir) | 2026-12-14 |
| `STAMP_TAX_RATE` | 0.00759 | 2026 tümü | Damga vergisi oranı (ücret/ihbar/kıdem) | [RESMI] 488 s. DVK (1) sayılı tablo IV-1-b | 2026-12-14 |
| `UNEMP_EMPLOYEE_RATE` | 0.01 | 2026 tümü | İşsizlik sigortası işçi payı | [RESMI] 4447 md.49 | 2026-12-14 |
| `UNEMP_EMPLOYER_RATE` | 0.02 | 2026 tümü | İşsizlik sigortası işveren payı | [RESMI] 4447 md.49 | 2026-12-14 |
| `WEEKLY_REST_EXTRA_DAYS` | 1.5 | 2026 tümü | Hafta tatili çalışmasında maaş üstüne ilave yevmiye | [IÇTIHAT] 4857 md.46 + Yargıtay 9. HD yerleşik içtihadı (2,5 yevmiye toplam) | **doğrulanmadı** |

### Gelir vergisi ücret tarifesi (2026)

| Dilim | Üst sınır (TL) | Oran | Önceki dilimlerin vergisi (TL) |
|---|---|---|---|
| 1 | 190.000 | %15 | 0 |
| 2 | 400.000 | %20 | 28.500 |
| 3 | 1.500.000 | %27 | 70.500 |
| 4 | 5.300.000 | %35 | 367.500 |
| 5 | üzeri | %40 | 1.697.500 |



## Resmî kaynak listesi (araştırma tarihi 14.12.2026)

| Konu | Kaynak |
|---|---|
| Brüt/net asgari ücret 2026 (33.030,00 / 28.075,50) | T.C. Çalışma ve Sosyal Güvenlik Bakanlığı — Asgari Ücret sayfası; Asgari Ücret Tespit Komisyonu Kararı (RG 26.12.2025 – 33119) |
| Prime esas kazanç alt/üst sınırı (33.030 / 297.270) | 5510 s. K. md.82; SGK Genelgesi 2026/2; 7566 s. K. md.24 (RG 19.12.2025 – 33112) |
| Gelir vergisi ücret tarifesi 2026 | Gelir İdaresi Başkanlığı "Gelir Vergisi Tarifesi 2026"; 332 Seri No.lu GVK Genel Tebliği (RG 31.12.2025 – 33124, 5. mük.) |
| Asgari ücret GV istisnası (aylık 4.211,33 → 4.537,75 → 5.615,10) ve damga istisnası (250,70) | 193 s. GVK md.23 (7349 s. K. ile eklenen asgari ücret istisnası) ve 488 s. DVK istisnası; GİB tebliğleri ve bordro parametre kitapçıkları (madde numaraları resmî metinden ayrıca teyit edilmelidir); **sistem bu tutarları sabit almaz, kümülatif tarife ile yeniden üretir ve resmî tabloyla testte karşılaştırır** |
| SGK işçi/işveren prim oranları, işsizlik | 5510 s. K. md.81; 4447 s. K. md.49; SGK 2026 prim oranları tablosu |
| Emekli çalışan (SGDP) payları | 5510 s. K. geç.14 ve md.30; SGK 2026 prim oranları tablosu (ikincil yayınlarla çapraz doğrulandı) |
| Yemek yardımı istisnası (300 TL/gün) | SGK Genelgesi 2026/12 (07.05.2026) — 17.04.2026 itibarıyla |
| Kıdem tazminatı tavanı | Hazine ve Maliye Bakanlığı duyurusu: 01.01–30.06.2026 → 64.948,77 TL; 01.07–31.12.2026 → 73.729,87 TL (ikincil yayınlarla çapraz doğrulandı) |
| Fazla çalışma, hafta tatili, UBGT, ihbar süreleri, yıllık izin | 4857 s. İş Kanunu md.17, 41, 46, 47, 49, 53, 59, 63; Yargıtay 9. HD içtihadı (hafta tatili 2,5 yevmiye) |
| İcra kesinti sınırı | 2004 s. İİK md.83 (net ücretin dörtte biri) |

## Bilinçli olarak eklenmeyen / doğrulanamayan değerler

- **17.04.2026 öncesi SGK yemek istisnası**: eski uygulama tutarı resmî metinden doğrulanamadığı için parametre tanımlanmadı. Bu tarihten önceki dönemlerde yemek kalemi hesabı `PARAM_YOK` ile durur; gerekiyorsa yönetici doğrulanmış değeri tarih aralıklı olarak ekler.
- **TR-2025 seti** motorun yeni parametre sözlüğünü içermez (eski motorun 9 değeri). 2025 dönemi bordrosu için doğrulanmış 2025 değerleriyle ayrı bir set girilmelidir; mevcut 2025 kayıtları (eski hesap) olduğu gibi korunur.
- **Teşvik türleri**: yalnızca 5 puanlık Hazine desteği (`IND5`, 5510 md.81/1-ı) tanımlıdır. Diğer teşvikler (ör. araştırma-geliştirme, genç/kadın istihdamı vb.) için yönetici `SGK_INCENTIVE_POINTS_<KOD>` parametresini kaynağıyla ekleyip personel kartındaki "SGK teşvik kodu" alanına yazar. Varsayılan (boş) kod `IND5` kabul edilir; şartları sağlamayan işletmeler personelde `YOK` seçmelidir. **İşletmenin 5 puan şartlarını (prim borcu yok vb.) sağlayıp sağlamadığı sistem tarafından denetlenmez.**
- **Yol yardımı**: nakdi yol yardımı vergi ve SGK'ya tabi tanımlıdır; işyeri servisi gibi ayni sağlanan yol yardımı istisnası için tanımda `Tam` istisna ile ayrı kalem açılmalıdır.
- **Engelli indirimi, BES/özel sağlık sigortası %30 PEK istisnası, kısa çalışma ödeneği**: kapsam dışıdır (aşağıda "çözülmemiş konular").
- **Asgari geçim indirimi (AGİ)**: 2022'den itibaren uygulanmadığı için modellenmemiştir; yerini asgari ücret istisnası almıştır.
