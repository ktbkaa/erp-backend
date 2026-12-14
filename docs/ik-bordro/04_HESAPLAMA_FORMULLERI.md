# Bordro Hesaplama Formülleri ve Sırası

Motor: `src/services/bordro/motor.js` (saf fonksiyon; veritabanı/HTTP bilmez). Veri toplama ve kayıt: `hesapService.js`. Tüm tutarlar **kuruşa** (2 hane, yarım yukarı) yuvarlanır; her bileşen hesaplandığı anda yuvarlanır ve toplamlar yuvarlanmış bileşenlerin toplamıdır.

## 1. Hesap sırası (her personel, her dönem)

1. **Ücret ve kalemler.** Normal ücret (ücret tipine göre) + atanmış sürekli kalemler + onaylı ek kalemler + puantajdan üretilen fazla mesai / hafta tatili / bayram kalemleri.
2. **İstisna ayrıştırma (kalem bazında).** Her kalem için SGK, gelir vergisi (GV) ve damga vergisi (DV) matrahına giren kısım ayrı hesaplanır. Yemek: `istisna = min(tutar, günlük_limit × fiili çalışılan gün)`; GV/DV ve SGK limitleri ayrı parametredir. Sabit limitli ve tam istisnalı kalem tipleri de desteklenir.
3. **SGK matrahı** = SGK'ya tabi kısımların toplamı; günlük taban/tavan arasına çekilir:
   `taban = SGK_FLOOR/30 × SGK günü`, `tavan = SGK_CEILING/30 × SGK günü`. Taban uygulanırsa `SGK_TABAN_UYGULANDI` uyarısı üretilir.
4. **İşçi primleri.** `SGK işçi = matrah × %14`, `işsizlik işçi = matrah × %1` (emekli çalışanda SGDP: `matrah × %7,5`, işsizlik yok).
5. **Aylık GV matrahı** = GV'ye tabi kısımların toplamı − SGK işçi − işsizlik işçi (negatifse 0).
6. **Kümülatif gelir vergisi.** `GV = vergi(önceki_kümülatif + aylık_matrah) − vergi(önceki_kümülatif)`; `vergi(x)` artan oranlı tarifeyi dilimlerin oranlarıyla yürür. Önceki kümülatif matrah: aynı yıl, aynı firma, önceki aylardaki (hesaplanmış/kesinleşmiş) çalışma satırları + personel için tanımlı **devreden matrah**.
7. **Asgari ücret GV istisnası** (hesaplanan vergiyi aşamaz): her ay için asgari ücretin SGK + işsizlik işçi payı düşülmüş matrahı yıl başından kümülatif olarak tarifeye vurulur; ayın istisnası bu serinin o ay ürettiği vergi farkıdır. (2026: Oca–Haz 4.211,33; Tem 4.537,75; Ağu–Ara 5.615,10 — resmî tabloyla testle karşılaştırılır.) `GV ödenecek = hesaplanan − min(hesaplanan, istisna)`.
8. **Damga vergisi** = `DV matrahı × 0,00759 − min(hesaplanan, asgari ücret × 0,00759)` (aylık istisna 250,70).
9. **Yasal net** = brüt toplam − SGK işçi − işsizlik işçi − GV − DV. (İstisnalı kalemler brüte dahil, matrahlara dahil değildir.)
10. **Kişisel kesintiler** (öncelik: icra → avans → borç → diğer): her kesinti `min(talep, kalan net)`; icra ayrıca net ücretin %25'i ile sınırlı. Karşılanamayan kısım `ertelenen` olarak satırda ve kalem kaydında görünür (taksit bir sonraki dönemde yeniden talep edilir).
11. **Net ödenecek** = yasal net − kişisel kesintiler.
12. **İşveren.** SGK işveren = `matrah × (%21,75 − teşvik puanı)` (SGDP: %24,75, teşvik yok); işsizlik işveren = `matrah × %2`. **İşveren toplam maliyet = brüt toplam + SGK işveren + işsizlik işveren.**

### Sayısal örnek — 60.000 TL brüt, Ocak 2026, 5 puan teşvikli, ilk ay

| Adım | Hesap | Tutar (TL) |
|---|---|---|
| SGK matrahı | 60.000 (taban 33.030, tavan 297.270 arasında) | 60.000,00 |
| SGK işçi / işsizlik işçi | 60.000 × %14 / × %1 | 8.400,00 / 600,00 |
| Aylık GV matrahı | 60.000 − 8.400 − 600 | 51.000,00 |
| Hesaplanan GV | 51.000 × %15 | 7.650,00 |
| Asgari ücret GV istisnası | ocak serisi | 4.211,33 |
| Ödenecek GV | 7.650,00 − 4.211,33 | 3.438,67 |
| Damga vergisi | 60.000 × 0,00759 = 455,40 − 250,70 | 204,70 |
| **Net ücret** | 60.000 − 9.000 − 3.438,67 − 204,70 | **47.356,63** |
| SGK işveren (%16,75) + işsizlik işveren (%2) | 10.050 + 1.200 | 11.250,00 |
| **İşveren toplam maliyeti** | 60.000 + 11.250 | **71.250,00** |

(Asgari ücretli: brüt 33.030 → net 28.075,50; ek vergi yok. Testlerde S01/S03.)

## 2. Ücret tipleri ve net ücret

| Tip | Normal ücret |
|---|---|
| Aylık | `tutar × ödenen gün / 30` |
| Günlük | `tutar × ödenen gün` |
| Saatlik | `tutar × saat` (saat = ödenen gün × 7,5; md.49/3) |
| Parça başı | `birim fiyat × dönem adedi` (adet, `PARCA_ADET` ek kalemiyle girilir) |

**Net esaslı ücret** (`wage_basis = Net`): normal ücretin yasal kesintilerden sonraki net katkısı hedeftir:
`net(tüm kalemler) − net(ücret hariç kalemler) = hedef net`. Fonksiyon brüt arttıkça monoton arttığından ikili aramayla çözülür, sonuç kuruş hassasiyetiyle doğrulanır ve kümülatif vergi durumuna göre ay ay yeniden çözülür (aynı net, yıl içinde artan brüt gerektirebilir). Eksik günde hedef net `ödenen gün/30` ile orantılanır.

## 3. Puantaj → bordroya esas gün ve kalemler

- Ay boyu çalışan 30 gün sayılır (şubat dahil); ay içi girişte/çıkışta takvim günü sayısı kullanılır.
- `bordro günü = 30 − ücretsiz izin − rapor − devamsızlık − hafta tatili kaybı` (SGK günü aynıdır). Ücretli izin ücreti düşürmez. Devamsızlık olan her hafta için 1 gün hafta tatili ücreti düşülür (md.46).
- **Fazla mesai** = `onaylı saat × (aylık brüt / 225) × 1,5`. **Hafta tatili çalışması** = `gün × (aylık brüt / 30) × 1,5` (maaş içindeki 1 yevmiye dışında ilave). **Ulusal bayram / genel tatil çalışması** = `gün × (aylık brüt / 30) × 1`. Onaysız fazla mesai/tatil çalışması ödenmez; uyarı olarak görünür.
- Yemek: `fiili çalışılan gün × günlük tutar` (istisna limitiyle).
- Planlanan / fiili / bordroya esas süreler `hr_timesheets` içinde ayrı kolonlardır; ham PDKS kayıtları bordroya girmez.

## 4. İşten çıkış (kıdem, ihbar, izin ücreti)

- **Giydirilmiş ücret** = çıplak brüt + sürekli yan haklar (aylık).
- **Kıdem tazminatı** = `(yıl + ay/12 + gün/365) × min(giydirilmiş brüt, dönem tavanı)`; yalnızca **damga vergisi** (binde 7,59) kesilir. Hak: ≥ 1 yıl hizmet ve çıkış nedenine göre (işveren feshi, işçinin haklı feshi, emeklilik, askerlik, evlilik, ölüm, anlaşmalı). Tavan, çıkış tarihindeki dönem tavanıdır.
- **İhbar tazminatı** (işveren feshinde ve ihbar süresi kullandırılmadıysa) = `hafta × 7 × giydirilmiş brüt / 30`; hafta: <6 ay 2, 6–18 ay 4, 18–36 ay 6, ≥36 ay 8. **GV (kümülatif) + damga** kesilir, SGK yoktur. İstifada işveren ihbar tazminatı ödemez; işçi ihbar süresine uymadıysa tutar "işçiden alacak" olarak görünür (otomatik kesilmez).
- **Kullanılmamış yıllık izin ücreti** = `gün × çıplak brüt / 30`; SGK + GV + damga'ya tabidir, son bordroya `IZIN_UCRETI` kalemiyle eklenir. Gün sayısı verilmezse çıkış yılı izin bakiyesinden gelir.
- Yıllık izin hak edişi md.53: 1–5 yıl 14, 5–15 yıl 20, ≥15 yıl 26 gün; 18 yaş altı / 50 yaş üstü en az 20 gün. `POST /hr-izin/bakiyeler/hakedis-hesapla` yıl sonu hizmetine göre hak edişi idempotent yazar, kalan bakiyeyi devreder.

## 5. Avans, borç ve mahsup

Avans ödemesi tek/çok taksitli **borç** kaydı ve taksit planı üretir. Bordro hesabı bekleyen taksitleri (vadesi gelen veya geçmiş) önerir; **mahsup yalnızca kesinleştirmede** taksite işlenir. Kesinleştirme anında kalan bakiye yeniden doğrulanır; aynı taksit iki çalışmada hesaplanmışsa ikincisi `MUKERRER_MAHSUP` ile durur ve yeniden hesaplanması istenir. İptal edilen kesin bordronun mahsupları geri alınır.

## 6. Fark bordrosu

Kesinleşmiş çalışmaya bağlı `Fark` çalışması aynı parametre setiyle, aynı önceki kümülatif matrahla yeniden hesaplanır; satırlar **yeni − eski farkı** olarak saklanır (kalem düzeyinde de), değişmeyen personel satırı atılır. Sonraki aylara kümülatif vergi etkisi otomatik yeniden hesaplanmaz (çözülmemiş konular).
