# HANDOFF — KTB ERP (14.12.2026)

Kurulum/test/mimari/alan kuralları için **AGENTS.md**'ye bakın; burada tekrarlanmaz.

## 1. Durum
- `main` tek doğru kaynak. Son birleşenler: #194 Marvel 4 aylık veri · #195 denetim bulguları · #196 kalan eksikler/sayfalama · #197 arayüz yerleşim düzeltmeleri.
- Tamamlanan: stok/cari/satış/satınalma/üretim (BOM, MRP, fason)/kalite/finans-muhasebe/CRM/proje/bakım/doküman/e-belge/onay; çok firma + yetki haritası; hesap güvenliği (MFA, kilit, parola politikası); yedek/geri dönüş runbook'ları; QA scriptleri (`qa:*`).
- **İK/Bordro**: [PR #198](https://github.com/ktbkaa/erp-backend/pull/198) hazır (CI yeşil, çakışma yok) ama **henüz birleşmedi** — `main`'de eski bordro motoru var (2025 parametreleri, hatalı). Detay: `docs/ik-bordro/06_TESLIM_RAPORU.md` (#198 dalında).

## 2. Açık işler / bilinen hatalar (öncelik sırasıyla)
1. #198'i birleştir (kullanıcı onayıyla); sonra `npm run migrate` (204–210).
2. Bordro parametre teyidi: `[IKINCIL]/[KANUN]` etiketli değerler (SGDP payları, kıdem tavanı, 225 bölen, çarpanlar, icra 1/4) resmî metinden doğrulanıp doğrulama tarihi girilmeli; 5 puan teşvik şartları işletme bazında teyit.
3. Bordro eksikleri: gece çalışması otomatik değil; fark bordrosunun sonraki ay kümülatif etkisi manuel; SGK/GİB bildirim dosyası yok; engelli indirimi/BES/nafaka kapsam dışı; TR-2025 için doğrulanmış set yok; 17.04.2026 öncesi SGK yemek istisnası tanımsız; kıdem/ihbar için ödeme/fiş yok; onay/doküman modülü ve banka dosya formatı entegrasyonu yok.
4. Bordro gerçek ortam doğrulaması: 1–2 ay paralel çalıştırma, gerçek hesap planı eşlemesi, gerçek PDKS verisi.
5. Yarı mamullerin WIP deposundan düşmesi (AGENTS.md "Açık bilinen konular").
6. Test kirliliği riski: testler kendi verisini silmeli (yeni testlerde `session_replication_role=replica` ile temizlik kullanıldı).

## 3. Sıradaki önerilen iş
#198'i birleştir → bordro parametre teyidi ve paralel çalıştırma planı → gece çalışması + fark bordrosu kümülatif etkisi → SGK/GİB bildirim dosyaları.

## 4. Kurallar ve kararlar
- Kullanıcı (Kağan, yazılım mühendisi, Türkçe) tam yetki verdi: "ne lazımsa yap"; yine de birleştirme/silme gibi geri dönüşsüz adımları yalnız açık isteğiyle yap.
- Dal: `cursor/<konu>-4f63`, küçük harf; iş `main`'den; commit + push + PR (`ManagePullRequest`). `gh` yalnız okuma.
- Mevcut veriyi koru/silme; gerçek maaş/hassas veriyle deneme yok, testler sentetik veriyle.
- Mevzuatı tahmin etme: resmî kaynakla doğrulanamayan oran/değer eklenmez, "doğrulanmadı" diye işaretlenir. Test edilmemiş özelliği tamam diye raporlama.
- Bordro: şema İngilizce snake_case, API yolu Türkçe; şema değişikliği yalnız migration; kodda sabit oran yok; maaş/IBAN API'de maskeli, günlüğe yazılmaz.
- `known-test-failures.json` listesine kayıt eklemek kullanıcı onayı ister. Repo kökündeki `fason-sevk.yml`, `fason-teslim.yml`, `transfer-form.yml` izlenmeyen çöp dosyalar — commit'leme.
- Yerel DB'de sentetik "BORDRO-DEMO" firması olabilir (`node scripts/demo-bordro-2026.js --temizle`).

## 5. Kurulum / test / güncelleme
Tümü AGENTS.md'de (`bootstrap.sh`, `npm run migrate`, `npm test`, `qa:*`, Windows güncelle). Ek: arayüz taraması `npm run qa:yerlesim`; son durum `npm test` 523/523 (#198 dalında).

## 6. Açık PR / dallar
- Açık PR: #198 `cursor/ik-bordro-4f63` → main (bu dosyanın PR'ı birleşince tek açık PR bu).
- Birleşmemiş başka dal yok (uzakta yalnız `main` ve `cursor/ik-bordro-4f63`).
