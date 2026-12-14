# KTB ERP — Ajan / geliştirici kılavuzu

`main` tek doğru kaynaktır. Yeni işe `main`’den dal açın. Bu dosya Cursor Cloud Agent / Project ajanlarının sıfırdan devam edebilmesi içindir.

## Mimari

- **Modular monolith**: tek Express süreci (`index.js`), PostgreSQL, REST API, gömülü SPA (`public/`).
- Çok firma: isteklerde `X-Firma-Id` (ve oturum JWT). Veri firma kapsamında süzülür.
- Stok motoru merkezi: miktar değişimi yalnızca belge/hareket servislerinden; UI veya serbest SQL ile bakiye artırılmaz.
- İş kuralları kaynağı: `ERP_RULES.md` (çelişkide kullanıcı onayı > bu dosya).

## Klasör yapısı

```text
index.js          # Express giriş, route mount
db.js             # pg Pool (.env / DATABASE_URL)
db/migrations/    # Sıralı SQL (001…099+); schema_migrations ile izlenir
db/migrate.js     # npm run migrate
routes/           # HTTP uçları (çoğu CRUD / belge)
src/services/     # İş kuralları (stok, parti, fason, rezervasyon, …)
public/           # SPA: index.html, app.js, styles*.css
scripts/          # demo:*, qa:*, simülasyon, yardımcılar
tests/            # node:test birim/entegrasyon
tools/            # yerel panel vb.
docs/             # kılavuz, QA, sektör sim, PDF
```

## Kurulum

```bash
npm install
cp .env.example .env   # DB_PASSWORD ve gerekirse JWT_SECRET doldurun — gerçek şifre/token commit etmeyin
npm run migrate        # eksik migration’ları uygular; tabloları silmez
npm start              # varsayılan http://localhost:3000/
```

Sağlık: `GET /health` (liveness, DB'siz) · `GET /ready` (DB + bekleyen migration). Konsol: `/`.

### Canlı / operasyon

Deploy, yedek ve geri dönüş runbook'ları: `docs/go-live/DEPLOY_RUNBOOK.md`, `docs/go-live/YEDEKLEME_GERI_DONUS_RUNBOOK.md`, `docs/go-live/ORTAMLAR_VE_IZLEME.md`. Migration uygulama açılışında çalışmaz; deploy ön adımı `npm run predeploy` (bekleyen migration varsa önce yedek). Docker: `docker compose up -d --build`. CI: `.github/workflows/ci.yml`.

### Cloud Agent / yerel ortamı tek komutla hazırlama

```bash
bash scripts/cloud/bootstrap.sh install   # paketler, PostgreSQL, DB, .env (rastgele parola), migrate, demo veri
bash scripts/cloud/bootstrap.sh start     # PostgreSQL + sunucu (tmux: erp-server); demo veri yoksa arka planda yükler
```

Idempotent; veri silmez. `DATABASE_URL` tanımlıysa (Cursor Secrets) yerel PostgreSQL kurulmaz. Üretilen `.env` yerelde kalır, git'e girmez.

**Yerel giriş:** Üretim dışında (`NODE_ENV` ≠ `production`) aynı makineden gelen (loopback, proxy başlığı yok) istekler kimlik istemez; `.env` ayarı gerekmez (kapatmak: `ERP_AUTH_LOCAL_BYPASS=0`). Docker/Render `NODE_ENV=production` ile çalıştığı için orada her zaman giriş zorunludur. Ek olarak `.env` içinde `ERP_AUTH_SOFT=1` + `ERP_LOCAL_DEFAULT_USER=owner` iken kimliksiz / bilinmeyen kullanıcı kodlu istekler `owner` olarak işlenir; kullanıcı seçmek gerekmez. Yalnız yerel içindir — `NODE_ENV=production` iken soft mod hiçbir zaman açılmaz. Paylaşılan sunucuda açmayın.

### Windows'ta güncelle + yeniden başlat (tek tık)

`tools/ERP-GUNCELLE-BASLAT.bat`: ERP klasörünü bulur, `main`'e geçip çeker (yerel değişiklikler stash'e alınır, eski dal silinmez), `npm install` + `migrate` çalıştırır, 3000 portundaki eski sunucuyu kapatıp yenisini açar. Kod güncellense de çalışan Node süreci yeniden başlatılmadıkça eski kod çalışmaya devam eder; yerel panel (`tools/erp-local-panel`) senkronu sunucuyu yeniden başlatmaz.

### `.env` özeti

Şablon: `.env.example` (şifre/token yok). Yerel için `DB_*`; PaaS için `DATABASE_URL`.

**HOST / IPv6:** `HOST=0.0.0.0` yalnızca IPv4 dinler. `localhost` → `::1` çözümleyen ortamlarda `ERR_CONNECTION_REFUSED` olur. Çözüm: `http://127.0.0.1:PORT` veya `HOST` satırını kaldırmak. PaaS’ta `HOST=0.0.0.0` normaldir.

### DB + migration + demo

```bash
# Temiz DB doğrulama (örnek): boş veritabanı oluştur → DB_NAME=... npm run migrate
npm run migrate
# Yerel demo DB: demo firmalar + GIDA örnek veri (canlıda kullanmayın)
SEED_DEMO_DATA=1 npm run migrate

# SEED_DEMO_DATA=1 iken sunucu açılışı (canlı dışı) 'owner' yönetici kullanıcısını yoksa oluşturur;
# parola DEMO_PASS ya da scripts/lib/demoCredentials.js yerel varsayılanı. Kullanıcı yoksa ne UI'ya
# ne demo script'lerine girilebilir (AUTH_ZORUNLU). Önce `npm start`, sonra demo script'leri.

# Metal Marvel orta-büyük simülasyon (çok firma / üretim / stok) — sunucu ayakta olmalı
npm run demo:marvel
# GIDA / DOKUM / ELEK / KILIF zengin örnek veri
npm run qa:ornek-all

# 3 aylık MARVEL süreci (13 hafta: CRM→satış→SA→mal kabul/GKK→üretim/CKK→sevk/e-İrsaliye→fatura/e-Fatura,
# İK, NCR/CAPA, kalibrasyon, MRP; ay sonu tahsilat/ödeme, sayım, fason, iade). Tüm API çağrıları
# docs/metal-marvel/evidence/marvel-sim-api-log.json'a yazılır; başarısızlar özetlenir.
node scripts/demo-metal-marvel-sim.js --hafta=13 --baslangic=2026-08-31

# Arayüz tam tarama (Playwright): tüm ekranlar + düğmeler (Uygula/Temizle, CSV/Excel/Word/PDF, İncele,
# Düzelt+Kaydet, Kopyala, Sil[iptal], Yeni+boş Kaydet, form sekmeleri). Rapor: docs/qa/ui-tarama/rapor.md
npx playwright install chromium   # ilk sefer
node scripts/qa/ui-tam-tarama.mjs [--ekran=id1,id2]

# Genel demo döngüsü
npm run demo:cycle
```

MARVEL stok bakiyesini toplu yükseltmek için (stok-depo bağını **önce** kontrol eder; yoksa `item_warehouses` ekler — bu script bilinçli seed yardımcısıdır, runtime API değildir):

```bash
node scripts/marvel-stok-10000.js
```

## Test komutları

| Komut | Anlam |
|-------|--------|
| `npm test` | Ekran sözleşmeleri + `tests/**/*.test.js` |
| `npm run test:isolated -- --docker --fresh` | `.env` DB'sine dokunmadan izole Postgres (docker-compose.test.yml) → migrate → seed → test |
| `npm run test:ci` | CI test kapısı: yalnız `scripts/ci/known-test-failures.json` dışındaki hatalar kırar |
| `npm run db:backup` / `db:restore` / `db:drill` | Yedek (+offsite) / geri yükleme / geri yükleme tatbikatı |
| `npm run qa:smoke` | API duman (sunucu ayakta olmalı) |
| `npm run test:firma-temizle` | Testlerin bıraktığı `TSTUE*/TSTSAT*/TSTONAY*/FXT*/EBT*` firmalarını siler (gerçek/demo firmalara dokunmaz) |
| `npm run qa:yuk` | Yük/yanıt boyutu duman testi (14 ana liste ucu; p95 ≤ 1,5 sn, hata 0, yanıt ≤ 5 MB) |
| `npm run qa:db` | DB bütünlük denetimi |
| `npm run qa:all` | QA paketi (seed + inventory + smoke + …) |
| `npm run test:ebelge` | e-Belge: UBL-TR XSD/kural doğrulama, adaptör sözleşmesi, PDF, DB akışı (`docs/go-live/GIB_STRATEGY.md`) |
| `node scripts/qa/firma-sizinti-denetimi.js` | Tüm liste uçlarını seçili firma ile çağırır; başka firmanın kaydı dönerse raporlar (sunucu ayakta) |
| `node scripts/qa/ui-tam-tarama.mjs` | Tüm ekran + düğme taraması; rapor `docs/qa/ui-tarama/rapor.md` |

Son sınama raporu: `docs/qa/marvel-3ay/SINAMA_RAPORU.md` (3 aylık MARVEL süreci, tarama sonuçları, canlıya geçiş kontrol listesi).

`npm test` şu an tamamı yeşil (523/523). Bilinen-hata listesi (`scripts/ci/known-test-failures.json`) boş; listeye yeni kayıt eklemek kullanıcı onayı gerektirir. Testler bir firmada cari+stok, lot'lu stok için de stok-depo bağı arar; yoksa ilgili test atlanır, bağı sistem kendiliğinden kurmaz.

## Alan kuralları (kritik)

1. **Stok ↔ depo:** Stok kartı bir depoya `item_warehouses` ile tanımlı değilse o depoda **hiçbir** giriş/çıkış/transfer/üretim tüketimi yapılamaz (`STOK_DEPO_YOK`).
2. **Sistem `item_warehouses` satırını asla otomatik oluşturmaz.** Bağı kullanıcı (stok kartı Depolar sekmesi), seed veya bilinçli demo script’i kurar.
3. Negatif stok varsayılan engelli; bakiye yalnız hareket belgelerinden değişir.
4. Belge numaraları numaratörden; firma kapsamı kayıtlarda `company_id` ile damgalanır.
5. Parti: çıkışta lot kaynağı (FIFO / manuel). Parti seçilmeyen transfer, statü değişimi, irsaliye sevki, sayım farkı ve fason sevkte lot takipli stok `allocateConsumptionLots` ile FIFO dağıtılır; lot'lu bakiye varken **lotsuz** hareket yazılmaz (BUG-008).
6. **Firma izolasyonu:** `companyContext` X-Firma-Id / `?company_id` / gövde `company_id` için `user_company_permissions` yetkisini zorunlu kılar (403 `FIRMA_YETKI_YOK`; yönetici hariç). `/:id` ve alt aksiyon uçları `src/middleware/firmaKayitKapsami.js` SPEC kaydıyla korunur (404 `FIRMA_KAPSAM`) — yeni firma kapsamlı router eklerken SPEC’e de ekleyin.
7. **Liste uçları da firma kapsamlıdır:** yeni liste ucu `companyIdFromReq(req)` ile süzülmeli; `firma-sizinti-denetimi.js` temiz kalmalı. SQL'de `A OR TRUE AND company_id=$1` gibi öncelik hatalarına dikkat.
8. **Hata yanıtı:** route `catch` bloklarında `sendRouteError(res, err)` (veri hatası → 400/409, stok iş kodları → 400, 500 loglanır); ham `res.status(500).json({hata: err.message})` yazmayın. Boş `""` tarih / `*_id` alanları ara katmanda `null` olur (`src/middleware/bosAlanNull.js`).
9. **e-Belge:** irsaliyeden fatura için e-İrsaliye gönderilmiş olmalı **veya** matbu seri+sıra girilmiş olmalı (mükellef olmayan alıcı). Firma gönderici ayarı: **e-Belge Ayarları** ekranı; alıcı etiketleri: **e-Belge Mükellefleri**. `GIB_CANLI=Hayir` iken gönderim sandbox.
10. **Demo seed:** Demo firmalar / örnek veri / demo yetkileri yalnız `SEED_DEMO_DATA=1` iken yazılır (açılış heal’i + 082/083 migration’ları). Canlıda bayrak tanımlanmaz.
11. **Tüketim deposu:** Üretim tüketiminde hammadde `component_warehouse_id` deposundan, yarı mamul bileşen `wip_warehouse_id` (yarı mamul) deposundan düşer (WIP tanımsızsa bileşen deposu). Satırda/başlıkta bileşen deposundan **farklı** bilinçli depo seçilmişse o korunur; bileşen deposu (otomatik damga / arayüz öntanımı) yarı mamulü hammadde deposuna yönlendirmez. Emir oluşturma doğrulaması da yarı mamul bileşenin stok-depo bağını WIP deposunda arar (bağ yine otomatik kurulmaz → `STOK_DEPO_YOK`). Test: `tests/uretim_yari_mamul_tuketim_deposu.test.js`.

## Yetkilendirme (backend)

- Ekran ↔ modül ↔ route eşlemesinin tek kaynağı `src/auth/permissionMap.js`; global `authorizeRequest` (`src/middleware/authorize.js`) her API isteğini buna göre denetler. **Yeni route mount ederken haritaya ekleyin** — eklenmeyen prefix yalnız tam yetkili kullanıcıya açılır ve `tests/yetki_harita.test.js` kırılır. SPA’ya yeni ekran eklerken `MODULE_SCREENS` de güncellenmeli.
- Semantik SPA `screenPermission` ile aynıdır: ADMIN grubu / Yönetici rolü / modül `*` → tam yetki; `user_screen_permissions` satırı varsa yalnız bayraklar (POST kök=yeni, PUT=duzelt, DELETE=sil, POST alt yol=yeni|duzelt); satır yoksa grup `module_permissions`.
- Yönetici gerektiren işler (kullanıcı/grup/sistem parametresi yazma, numaratör yapısı, audit-log, sistem güncelleme, `force=1`) `requireAdmin` ile korunur; modül `*` yönetici sayılmaz. Route içi ek kontrol için `requireScreenPermission` / `requireModulePermission` kullanın.
- `ERP_RBAC_MODE=audit` ekran/modül reddini yalnız loglar (geçiş dönemi); yönetici kontrolleri her modda zorunlu. Yönetici kalmazsa: `YETKI_ADMIN_PAROLA=... npm run yetki:admin-ata -- <user_code>`.

## Liste uçları ve hacim

- Büyük liste uçları **güvenli üst sınırla** çalışır (`src/utils/listeSiniri.js`): varsayılan en yeni 1500 kayıt, `?limit=` (en çok 20000) ve `?offset=`; toplam kayıt `X-Total-Count` başlığında, arayüz kesilmeyi bildirir. Yeni liste ucunda kayıt başına sorgu atma (N+1); başlık/satırları `= ANY($1)` ile toplu yükle (örnek: `getOrders`, `getQcOrders`, `getStockMovements`).
- Tüm GET dizi yanıtlarında genel sayfalama: `?page_size=N&page=M` (`src/middleware/sayfalama.js`); yanıt dilimlenir, başlıklar eklenir.
- Hacim testi: `scripts/sql/olcek-veri.sql` ayrı bir veritabanında sentetik hacim üretir; `npm run qa:yuk -- --taban=... --cikti=...` eşikleri doğrular (p95 ≤ 1,5 sn, hata 0, yanıt ≤ 5 MB).

## Hesap güvenliği ve kimlik

- **Kimlik tek kaynaktan:** İş kuralı yetki kontrolleri (`assertPermission`, `reqUserCode`) doğrulanmış `req.user` kimliğini kullanır; `X-Kullanici-Kodu` başlığı veya gövdedeki `user_code` yalnız oturumsuz (soft) modda kimlik olabilir. Yeni route'larda kullanıcıyı `req.user?.user_code` ile al.
- **Kilitleme:** `GIRIS_MAKS_HATA` (vars. 5) hatalı parola sonrası hesap `GIRIS_KILIT_DK` (vars. 15) dakika kilitlenir (423 `HESAP_KILITLI`); yönetici `POST /auth/hesap-kilidi-ac`.
- **MFA (TOTP, isteğe bağlı):** `/auth/mfa/kur` → `/auth/mfa/etkinlestir` → girişte `totp` alanı. Cihaz kaybında yönetici `POST /auth/mfa/sifirla`. `mfa_secret` hiçbir yanıtta dönmez.
- **Parola politikası:** `PAROLA_MIN_UZUNLUK` (vars. 8) + en az bir harf ve rakam (`PAROLA_KARMASIK=0` ile kapanır).
- **Fatura okuma:** `/invoices` ve `/belge-yonetimi` okuması artık modül yetkisi ister (yalnız oturum yetmez).

## İK / Bordro (kritik kurallar)

- **Merkezî motor:** `src/services/bordro/motor.js` saf fonksiyondur (DB/HTTP bilmez); veri toplama `hesapService.js`, iş akışı `calismaService.js`, puantaj özeti `puantajService.js`, borç/avans `borcService.js`, tazminat `tazminat.js` + `tazminatDb.js`. Eski `hrPayrollService.js` yalnız izin hak ediş tablosu için kalmıştır; bordro hesabı için **kullanmayın**.
- **Mevzuat kodda değildir:** `hr_payroll_param_sets/values/tax_brackets` (tarih aralıklı, kaynak etiketli, onaylı). Yeni yıl = "Kopyala" ile yeni sürüm → doğrula → `onayla`. Eksik parametre hata verir (`PARAM_YOK`), sessiz varsayılan yoktur. Kesinleşmiş bordroda kullanılan set değiştirilemez; çalışma `param_snapshot` saklar. Değerler/kaynaklar: `docs/ik-bordro/03_MEVZUAT_PARAMETRELERI.md`; **doğrulanamayan değer eklemeyin**.
- **Akış:** Dönem (`Hazirlaniyor`) → puantaj özeti üret/onayla (`hr_timesheets`; ham PDKS doğrudan bordroya girmez) → çalışma → hesapla → kontrol → onay → kesinleştir (avans/borç mahsubu yalnız burada işlenir, satırlar kilitlenir) → ödeme listesi → muhasebe fişi (hesap eşlemesi şart). İptal / fark bordrosu ile düzeltilir. Her geçiş `hr_payroll_run_events`'e yazılır.
- **Gizlilik:** maaş/IBAN/T.C. alanları API'de maskelenir (`hr-hassas-veri` ekran yetkisi veya tam yetki ile açılır); bordro uçları okumada da **ekran** yetkisi ister; onay / kesinleştirme / ödeme / muhasebe ayrı ekran yetkileridir (`permissionMap.js` rules); `hr_user_scopes` iş yeri/departman kapsamı; audit günlüğü HR yollarında tutar/IBAN değerini yazmaz. Yeni HR ucu eklerken bunları unutmayın.
- **Testler:** `tests/bordro_motor.test.js` (bağımsız referans + resmî asgari ücret tablosu), `bordro_entegrasyon.test.js` (sentetik firma, uçtan uca), `bordro_guvenlik.test.js`, `bordro_puantaj_parametre.test.js`. Gerçek personel verisiyle deneme yapılmaz; sentetik demo: `node scripts/demo-bordro-2026.js [--temizle]`.

## Arayüz kuralları

- **Yerleşim denetimi:** `npm run qa:yerlesim` tüm menü ekranlarını (liste + ilk kaydın formu) 1440×900, 1024×700 ve 800×600 boyutlarında açar; üst üste binen alan, görünür kalan `[hidden]` öğe, taşan sayfa, çakışan üst bar, kırpılan etiket ve sekmesiz uzun sayfa bulursa çıkış kodu 1 verir (`tests/ekran_yerlesim.test.js` ana ekranları her koşuda sınar). Yeni ekran/bileşen eklerken bunu çalıştırın.
- **Genel `[hidden]` kuralı:** `public/styles.css` başında `[hidden]{display:none!important}` vardır; bir bileşene `display:flex/grid` verseniz bile `hidden` niteliği gizler (hayalet kutu önlemi). Gizleme için nitelik kullanın, `display` ezmeyin.
- **Süzgeçler:** değer kutuları her zaman görünür; operatör boşken değer girilirse operatör alan türüne göre otomatik dolar (açılır/tarih/sayı → Eşit, metin → İçerir). Kod alanları mümkünse `type:'lookup'` olmalı (kayıt tablosundan seçilebilsin); sunucuya giden süzgeçlere `queryParam:true` ekleyin.
- **Çok bölümlü sayfalar:** bir form sayfasında 4+ bölüm başlığı (`erp-section-title`) varsa bölümler otomatik sekme olur (`renderGroupedFieldCards`); zorunlu alan uyarısı gizli bölümü açar. MRP Konsol çalışma alanı Parametreler / Kapsam / Sonuçlar sekmelerine, parametre bölümleri alt sekmelere ayrılır.
- **Dar pencere:** ≤900 px'te form sekme şeridi yataydır; üst barda ekran başlığı önce, firma adı sonra kısaltılır; kısa yükseklikte (≤720 px) belge başlığı kaydırma kutusuna sıkışmaz.

- Tek SPA kabuğu: sol menü, sekmeler, filtre + liste, form toolbar (Kaydet / İncele / Düzenle).
- Tarih alanları **gg/aa/yyyy**; üretimde tarih+saat birlikte.
- Kaydet sonrası İncele modu; liste `BroadcastChannel` ile yenilenir.
- Lookup: kolon altı filtre, noktalı halka, popup tablo.
- Kısa ekranda aksiyon çubuğu içerik boyunda; filtre paneli kaydırılabilir, listeyi ezmez.
- Bilgi bandı: sağ üst bilgi simgesi + hover; sürekli banner tercih edilmez.
- Tema / dil: Ayarlar (dişli); görünüm modern/klasik stilleri `styles*.css`.

## Açık bilinen konular

- İrsaliyeden / mal kabulden fatura oluştururken fatura tarihi seçilemiyor (bugün).
- Test veri temizliği: veritabanına yazan test dosyaları en üstte `require('./helpers/testVeriTemizligi').kur();` çağırır; dosya bitince yalnız o dosyanın başlangıcından sonra eklenen satırlar (`id` > başlangıç filigranı) `session_replication_role = replica` ile silinir, mevcut üretim/demo verisine dokunulmaz. Kirleten dosyalar advisory kilit ile sırayla çalışır. **Veritabanına yazan yeni test eklerken bu satırı ekleyin.** Çalışan sunucuya aynı anda elle yazılan kayıtlar da filigranın üstünde kalacağından, paylaşılan DB'de koşarken `npm run test:isolated` tercih edilir. Süper kullanıcı olmayan DB rolünde temizlik uyarıyla atlanır.
- `HOST=0.0.0.0` + IPv6 `localhost` bağlantı reddi (yukarıda).
- Eski özellik dalları remote’ta duruyor; **silinmedi** (aşağıda liste). Yeni iş `main` üzerinden.

## Eski / ölü dallar

2026-12-13 itibarıyla remote’taki tüm `cursor/*` dallar silindi (içerikleri `main`’de). Açık PR yok. Yeni iş **`main`** üzerinden `cursor/<konu>-4f63` dalı açılarak başlar.

## Project’te yeni ajan — tek adım

Cursor Project’te yeni ajanı **`main`** branch’i ile başlatın (veya `main`’den `cursor/<konu>-4f63` dalı açın). `.env` ortamda yoksa `.env.example` → `.env` + `npm run migrate` yeterlidir.
