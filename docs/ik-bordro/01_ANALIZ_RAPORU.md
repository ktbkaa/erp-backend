# KTB ERP — İK / Maaş / Bordro / Personel Maliyeti: Mevcut Durum Analiz Raporu

Tarih: 14.12.2026 · Dal: `cursor/ik-bordro-4f63` · Kapsam: kod + veritabanı + API + ekran denetimi (uygulamaya geçmeden önceki durum).

> Sınıflandırma: **MEVCUT VE DOĞRU** · **MEVCUT AMA EKSİK** · **MEVCUT AMA HATALI** · **MEVCUT AMA BAĞLANTISIZ** · **MEVCUT DEĞİL** · **TEST EDİLMEDİ**

## 1. Envanter

### 1.1 Tablolar (28 adet, `hr_*`)

Personel: `hr_employees` (570 kayıt), `hr_employment_history`, `hr_employee_documents`, `hr_departments`, `hr_positions`.
Zaman: `hr_work_calendars`, `hr_shifts`, `hr_shift_assignments`, `hr_public_holidays`, `hr_attendance_raw` (PDKS ham, 34), `hr_attendance_days` (günlük puantaj, 17).
İzin: `hr_leave_types`, `hr_leave_requests`, `hr_leave_balances`, `hr_leave_balance_movements`.
Ücret/bordro: `hr_employee_salaries` (64), `hr_advances`, `hr_payroll_param_sets/values/tax_brackets`, `hr_payroll_periods`, `hr_payroll_runs`, `hr_payroll_lines` (32).
İşe alım/çıkış: `hr_job_requisitions`, `hr_candidates`, `hr_onboarding_tasks`, `hr_asset_assignments`, `hr_terminations`, `hr_termination_reasons`.

Şema adlandırması: mevcut şema İngilizce `snake_case` (migration 042 "ingilizce-isimlendirme" ile standartlaştırılmış), API yolları Türkçe. Bu çalışma mevcut standardı korur.

### 1.2 API uçları

`/hr-personel` (CRUD + `izin-hakedis`), `/hr-org`, `/hr-izin` (tür, talep + onay/red, bakiye + `accrue`), `/hr-takvim` (takvim, vardiya, atama, tatil), `/hr-puantaj` (`ham`, `gunluk`, `isle`, `gunluk/:id/duzelt`), `/hr-bordro` (`parametreler`, `hesapla-sim`, `ucretler`, `avanslar` + onayla/öde, `donemler`, `calismalar` + hesapla/onayla/kesinleştir), `/hr-ise-alim` (ilan, aday, işe alım, onboarding, zimmet, `cikislar` + onayla, çıkış nedenleri).

### 1.3 Ekranlar (SPA, 21 ekran)

hr-personel, departman, pozisyon, çalışma takvimi, vardiya, vardiya ataması, puantaj, resmî tatil, izin türü/talep/bakiye, ücretler, avanslar, bordro parametreleri, dönemler, çalışmalar, ilanlar, adaylar, onboarding, zimmet, işten çıkış, çıkış nedenleri.

### 1.4 Hesaplama fonksiyonları

`src/services/hrPayrollService.js`: `getParamSet`, `loadParams`, `calculateEmployeePayroll`, `incomeTaxFromCumulative`, `annualLeaveEntitlementDays`, `round2`. Çıkış tazminatı hesabı `routes/hr_recruitment.js` içinde satır içi (`POST /cikislar`).

## 2. İşlev sınıflandırması

| # | İşlev | Sınıf | Bulgu |
|---|-------|-------|-------|
| 1 | Merkezî personel kimliği (`id`, `employee_no` firma içinde tekil) | MEVCUT VE DOĞRU | Sicil numaratörden, `UNIQUE(company_id, employee_no)`. |
| 2 | Kimlik, iletişim, giriş/çıkış, departman, pozisyon, yönetici, banka/IBAN, takvim/vardiya | MEVCUT VE DOĞRU | Alanlar var; hassas alanlara (IBAN, T.C.) API düzeyinde maskeleme yok (bkz. 13). |
| 3 | SGK iş yeri, sigortalılık türü (normal / emekli SGDP), teşvik kodu, çalışma şekli | MEVCUT DEĞİL | Yalnızca `social_security_no` var. |
| 4 | Ücret tipi aylık/günlük/saatlik; parça başı; brüt/net esası | MEVCUT AMA EKSİK | `wage_type` var, ama bordro yalnızca aylık brüt'ü kullanıyor; günlük/saatlik/parça/net hesaba girmiyor; net ücret desteği yok. |
| 5 | Ücret tarihçesi (`effective_from/to`) | MEVCUT AMA EKSİK | Tarihçe tutuluyor; ancak aynı personelde çakışan kayıt engeli, gerekçe ve onaylayan alanı yok. Geçmiş bordro satırı kendi tutarını sakladığı için etkilenmiyor (doğru). |
| 6 | Kazanç / kesinti tanım tabloları (SGK, GV, DV matrah bayrakları, limit, geçerlilik) | MEVCUT DEĞİL | Tek kalem: maaş. Prim, fazla mesai, yemek, yol vb. kalemi yok. |
| 7 | PDKS ham kayıt → günlük puantaj (`/isle`) | MEVCUT AMA EKSİK | Planlanan/fiili/fazla mesai dakikası hesaplanıyor. `late_minutes` ve `early_leave_minutes` her zaman 0; hafta tatili/bayram çalışması ayrılmıyor; gece çalışması yok; ham kayıt doğrudan "Hesaplandi" oluyor. |
| 8 | Puantaj düzeltme (ham kayıt silinmez) | MEVCUT VE DOĞRU | `gunluk/:id/duzelt`. |
| 9 | Aylık puantaj özeti, kontrol, yetkili onayı, bordroya esas süre | MEVCUT DEĞİL | Bordro puantajı hiç okumuyor (bordro ↔ puantaj **bağlantısız**). |
| 10 | Eksik gün / ücretsiz izin / rapor / devamsızlık kesintisi | MEVCUT DEĞİL | Maaş her zaman 30 gün tam. |
| 11 | Fazla mesai (%50), hafta tatili (md.46), UBGT (md.47) ücretleri | MEVCUT DEĞİL | Puantajda fazla dakika var, ödemeye dönüşmüyor. |
| 12 | Yıllık izin hak ediş tablosu (md.53) | MEVCUT VE DOĞRU | `annualLeaveEntitlementDays` birim testli. Yaş (≤18/≥50) ve yeraltı kuralları dahil. |
| 13 | İzin talebi → onay → bakiye | MEVCUT AMA EKSİK | Akış var; izin bordroya (ücretli/ücretsiz/rapor ayrımı) taşınmıyor; `bakiyeler/accrue` elle tutar giriyor (hak ediş otomatik değil). |
| 14 | SGK işçi (%14) / işsizlik işçi (%1) | MEVCUT AMA HATALI | Prime esas kazanç **taban/tavan** uygulanmıyor: 85.000 TL brüt için SGK 11.900 TL (tavan 297.270 TL ile aynı sonuç, ancak tavanı aşan brütte fazla kesinti ve işveren primi). Emekli (SGDP) ayrımı yok. |
| 15 | Gelir vergisi (kümülatif, dilimli) | MEVCUT AMA EKSİK | Dilim yürüyüşü doğru; ancak **2026 tarifesi yüklü değil** (TR-2025 seti 2026 sonuna uzatılmış → 190.000 TL yerine 158.000 TL ilk dilim). Önceki ay kümülatifi yalnız "Kesin" bordrolardan okunuyor; kayıt yoksa 0 varsayıyor (yıl ortası girişte devreden matrah yok). |
| 16 | Asgari ücret GV / damga istisnası | MEVCUT AMA HATALI | Aylık sabit parametre (3.315,70 / 197,38 — 2025 değerleri) tüm yıl uygulanıyor. Gerçek istisna kümülatif matrahla her ay değişir (2026: 4.211,33 → 4.537,75 → 5.615,10). Tutarlar tüm 2026 için yanlış. |
| 17 | Damga vergisi (binde 7,59) | MEVCUT AMA EKSİK | Oran doğru; istisna ve matrah (muaf kazançlar) mantığı yok. |
| 18 | İşveren SGK/işsizlik, teşvik | MEVCUT AMA HATALI | 5 puanlık indirim her personele sabit uygulanıyor (`employerDiscount: true`); oranlar 2025 (%20,75 / %15,75). 2026 gerçeği %21,75 / %16,75 (5 puan) / %19,75 (2 puan). Teşvik türü personele bağlı değil. |
| 19 | Net → brüt hesabı | MEVCUT DEĞİL | |
| 20 | Hesap sırası, kuruş yuvarlama | MEVCUT AMA EKSİK | `round2` var; sırası ve yuvarlama kuralı belgeli/kayıtlı değil. |
| 21 | Parametre setleri (tarih aralıklı, kaynak alanları) | MEVCUT AMA HATALI | Set seçimi `effective_from DESC` ile **boş** set bile seçebiliyor: veritabanında 45 adet testten kalan boş set (`P947646` …) var; 29.11.2026'dan sonra biten dönemlerde boş set seçilir ve motor sabit koda (`0.14`…) düşer. Ayrıca tek değerli (tarihsiz) parametre: yıl ortası değişen değerler (kıdem tavanı, asgari ücret) tek sette tutulamıyor. Kaynak URL/not alanı var, doğrulama tarihi yok. |
| 22 | Parametre sürümleme ve geçmiş bordro koruması | MEVCUT AMA EKSİK | Run `param_set_id` saklıyor (iyi); ancak set değerleri yerinde düzenlenebiliyor, anlık görüntü yok → geçmiş bordro yeniden üretilemez. |
| 23 | Avans akışı (talep → onay → ödeme → mahsup) | MEVCUT AMA HATALI | Her `hesapla` çağrısı avans mahsubunu **yeniden** düşürüyor: aynı dönemde iki kez hesaplatınca avans iki kez mahsup edilir (mükerrer kesinti). Taksit, borç/alacak, icra, kesinti sınırı yok (sabit "brütün %50'si"). |
| 24 | Dönem/çalışma durumları | MEVCUT AMA EKSİK | Durumlar: Taslak/Hesaplandi/Onaylandi/Kesin/Iptal. İstenen "Puantaj bekliyor / Kontrol bekliyor / Ödemeye aktarıldı / Muhasebeleştirildi" yok; adım olay günlüğü yok; kullanıcı/zaman kaydı yok; kesinleşen bordro için iptal/fark/düzeltme akışı yok. |
| 25 | Yeniden hesaplama (idempotans) | MEVCUT AMA HATALI | Satırlar silinip yeniden yazılıyor (iyi) ama avans mahsubu çifte işleniyor (bkz. 23). Aynı dönemde birden fazla "normal" çalışma açılabiliyor. |
| 26 | Bordro pusulası | MEVCUT DEĞİL | |
| 27 | Banka ödeme listesi | MEVCUT DEĞİL | Net ödeme, IBAN, toplu liste yok. |
| 28 | Muhasebe fişi | MEVCUT AMA BAĞLANTISIZ | `hr_payroll_runs.journal_entry_id` kolonu var; hiçbir kod fiş üretmiyor. |
| 29 | İşveren maliyet / SGK / vergi raporları, aylık-yıllık karşılaştırma | MEVCUT DEĞİL | |
| 30 | Kıdem/ihbar/kullanılmamış izin tazminatı | MEVCUT AMA HATALI | `POST /cikislar` içinde: kıdem = `yıl × aylık brüt` (tavan yok, damga vergisi yok, çıkış nedeni sınırlı), ihbar istifada işverenden ödeniyor gibi hesaplanıyor (istifada işçi ihbar tazminatı alamaz), ihbar süreleri md.17 ile uyumlu ama GV/damga kesintisi yok, giydirilmiş ücret yok. |
| 31 | Yetki ayrımı: İK / bordro / finans / yönetici | MEVCUT AMA EKSİK | `permissionMap` ekran bazlı korur; "onay" ve "kesinleştirme" ayrı ekran izni değil (aynı `hr-bordro-calismalari` yazma yetkisi). Firma kapsamı var; iş yeri/personel kapsamı yok. |
| 32 | Hassas alan koruması (maaş, IBAN) API düzeyinde | MEVCUT DEĞİL | `/hr-personel` IBAN/T.C. kimlik no döner; `audit` günlüğü IBAN/brüt alanlarını maskelemez. |
| 33 | Denetim günlüğü (kim/ne zaman) | MEVCUT AMA EKSİK | Genel `audit_log` her yazma isteğini kaydediyor; bordroya özel olay izi (durum geçişi, önce/sonra) yok. |
| 34 | Matematiksel testler | MEVCUT AMA EKSİK | `tests/hr-payroll.test.js` (5 test): determinizm ve dilim yürüyüşü; bağımsız hesapla karşılaştırma, SGK tavan/taban, kümülatif yıl senaryosu, net→brüt, tazminat, mutabakat testi yok. Testler 2025 sayılarını kullanıyor. |
| 35 | Demo bordro verisi (Marvel, 4 çalışma) | TEST EDİLMEDİ | 2026-11 çalışması 32 personel, 2.114.166,56 TL net; 2025 parametreleriyle hesaplı (yanlış istisna/oran). Mevcut veri korunur, yeni çalışmalar yeni motorla. |
| 36 | Çok firma / çok iş yeri | MEVCUT AMA EKSİK | Firma izolasyonu var; SGK iş yeri bazlı bordro dökümü yok. |
| 37 | Ülke bazlı mevzuat mimarisi | MEVCUT VE DOĞRU | `country_code` + param set. Genişletilecek. |

## 3. Kök neden özeti (uygulama önceliği)

1. Mevzuat verisi: 2026 seti yok → tüm bordrolar yanlış sayılarla.
2. Motor: SGK tavan/taban, istisna, kalemler, puantaj, teşvik, SGDP, net→brüt eksik.
3. Süreç: durum makinesi, olay günlüğü, düzeltme akışı, ödeme, muhasebe bağı yok.
4. Mükerrer avans mahsubu ve boş parametre seti hataları (veri bütünlüğü).
5. Yetki/gizlilik: maaş/IBAN alanları ve onay ayrımı.
6. Test: bağımsız doğrulama ve mutabakat testleri.

## 4. Korunacak (dokunulmayacak) yapılar

Personel/organizasyon/takvim/vardiya/izin CRUD ekranları, PDKS ham kayıt akışı, numaratör, firma izolasyonu, mevcut bordro satır verileri (geçmiş hesaplar değiştirilmez; yeni motor yeni çalışmalarda kullanılır).

## 5. Doğrulanması gereken kaynak başlıkları (uygulama aşamasında resmî kaynakla işlenecek)

Resmî kaynaklarla doğrulananlar ve ikincil kaynakla çapraz doğrulananlar `docs/ik-bordro/03_MEVZUAT_PARAMETRELERI.md` içinde ayrı işaretlenir; doğrulanamayan hiçbir değer "kesin" kabul edilmez.
