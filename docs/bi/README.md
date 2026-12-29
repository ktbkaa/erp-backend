# KTB ERP — BI / raporlama altyapısı

Bu klasör, ileride yazılacak rapor tasarım aracının bağlanacağı altyapıyı anlatır. Amaç tam bir tasarımcı değil; katalog, salt okunur sorgu, kayıtlı rapor/pano, çıktı ve kuyruk sözleşmesidir.

## Mimari

```text
Tasarımcı / SPA BI Pano
        │  JSON (veri kümesi, boyut, ölçü, filtre)
        ▼
   /bi/*  yetki + firma bağlamı
        │
        ├─ katalog (src/services/bi/katalog.js)
        ├─ sorgu üretici (parametreli SQL, ham SQL yok)
        ├─ okuma havuzu (READ ONLY, süre sınırı)
        ├─ önbellek (firma + kullanıcı + yetki + istek)
        ├─ kayıtlı rapor/pano (PostgreSQL, sürümlü)
        ├─ pg-boss kuyruk (büyük çıktı, MV yenileme)
        └─ çıktı: CSV / XLSX (SheetJS) · PDF/PNG (Playwright)
                │
                ▼
        bi.v_* görünümleri + bi.mv_satis_aylik
```

İstemci ham SQL göndermez. SQL konsolu bu iş için açılmaz.

Kütüphaneler (bu teslim):

| Parça | Sürüm | Nerede |
|--------|--------|--------|
| Apache ECharts | 6.1.0 | `public/vendor/echarts.min.js` |
| GridStack | 14.1.2 | `public/vendor/gridstack-all.js` + css |
| Tabulator | 6.7.1 | `public/vendor/tabulator.min.js` + css |
| SheetJS | 0.20.3 | `public/vendor/xlsx.full.min.js` |
| pg-boss | 12.43.0 | npm; ESM, Node ≥ 22.12 (`require` ile yüklenir) |
| Playwright | mevcut `@playwright/test` | PDF/PNG; Chromium yoksa özellik kapanır |

CSP gevşetilmez; dosyalar kendi sunucudan gelir.

## Firma, yetki, hassas alan

- Her BI isteği seçili firma ister (`X-Firma-Id`). Firma yoksa `FIRMA_SECILMEDI`.
- Veri kümesi, kaynak modül/ekran yetkisine bağlıdır. BI pano ekranı `bi-pano` finans modülündedir.
- Paylaşılan rapor, **çalıştıran** kullanıcının yetkileriyle çalışır.
- Maliyet alanları (`birim_maliyet`, `ortalama_maliyet`, `toplam_maliyet`) maliyet ekranı yetkisi yoksa katalogdan düşer ve sorguda `BI_HASSAS_ALAN` olur.
- IBAN / maaş bu katalogda yoktur.
- Mevcut `/raporlar/:kod` uçları da firma seçilmeden tüm firmaları döndürmez (`FIRMA_SECILMEDI`).

## API uçları

Kimlik: mevcut JWT / yerel soft kurallar. Firma: `X-Firma-Id`.

| Metot | Yol | Açıklama |
|--------|-----|----------|
| GET | `/bi/katalog` | Veri kümeleri ve alanlar |
| GET | `/bi/durum` | Chromium ve kuyruk durumu |
| POST | `/bi/sorgu` | Katalog sorgusu |
| POST | `/bi/disa-aktar` | csv / xlsx / pdf / png |
| GET/POST | `/bi/raporlar` | Liste / kayıt |
| GET/PUT | `/bi/raporlar/:id` | Oku / yeni sürüm |
| POST | `/bi/raporlar/:id/calistir` | Kayıtlı sorguyu çalıştır |
| POST | `/bi/raporlar/:id/paylas` | Paylaşım |
| GET/POST | `/bi/panolar` | Pano liste / kayıt |
| PUT | `/bi/panolar/:id` | Pano yeni sürüm |
| POST | `/bi/ozet/yenile` | Materialized view yenile (yönetici) |
| POST | `/bi/isler` | Arka plan çıktı işi |
| GET | `/bi/isler/:id` | İş durumu |

### Sorgu isteği

```json
{
  "veri_kumesi": "satis_siparis",
  "boyutlar": ["ay", "cari_adi"],
  "olculer": [{ "alan": "net_tutar", "islem": "sum" }],
  "filtreler": [{ "alan": "siparis_tarihi", "op": "gte", "deger": "2026-01-01" }],
  "siralama": [{ "alan": "sum_net_tutar", "yon": "desc" }],
  "limit": 200,
  "pivot": { "satirlar": ["cari_adi"], "sutun": "ay", "deger": "sum_net_tutar" }
}
```

`sql`, `query` veya `raw` alanı `BI_HAM_SQL` ile reddedilir. Alan kimlikleri `^[a-z][a-z0-9_]*$` ve katalogda olmalıdır.

İşlemler: `sum`, `avg`, `min`, `max`, `count`, `count_distinct`.
Filtreler: `eq`, `ne`, `gt`, `gte`, `lt`, `lte`, `like`, `in`, `between`, `is_null`.

### Sorgu yanıtı

```json
{
  "veri_kumesi": "satis_siparis",
  "kolonlar": [{ "id": "ay", "ad": "Ay", "rol": "boyut" }, { "id": "sum_net_tutar", "ad": "Net tutar (sum)", "rol": "olcu" }],
  "satirlar": [{ "ay": "2026-08", "sum_net_tutar": 1200 }],
  "satir_sayisi": 1,
  "limit": 200,
  "sure_ms": 12,
  "onbellek": false
}
```

Varsayılan satır sınırı 500, üst sınır 5000. Süre `BI_STATEMENT_TIMEOUT_MS` (varsayılan 15 sn).

## Veri kümesi ekleme

1. `db/migrations/` altına eklemeli SQL yazın: `CREATE OR REPLACE VIEW bi.v_yeni AS SELECT company_id, ...`.
2. `src/services/bi/katalog.js` içine kayıt ekleyin: `id`, Türkçe `ad`, `modul`, `ekran`, `kaynak`, alanlar (`tip`, `rol`, `hassas`).
3. İzin verilen birleşimleri `birlesimler` dizisine yazın (tasarımcı keşfi; sorgu üretici şu an tek küme okur).
4. `npm run migrate` ve sunucuyu yenileyin. Açılış `bi_dataset_registry` tablosunu katalogla eşitler.

Ağır özet için `MATERIALIZED VIEW` + tekil indeks kullanın; yenileme `POST /bi/ozet/yenile` veya gece kuyruk işi (`15 2 * * *`).

Başlangıç kümeleri: satış fatura satırı, satış siparişi, stok bakiye, cari kart, satınalma siparişi, üretim emri, yevmiye satırı, satış aylık özet.

## Grafik ve pano tanımı

Kayıtlı rapor:

```json
{
  "baslik": "Aylık satış",
  "grafik_turu": "bar",
  "grafik": { "boyut": "ay", "olcu": "sum_net_tutar" },
  "sorgu": { "veri_kumesi": "satis_siparis", "boyutlar": ["ay"], "olculer": [{ "alan": "net_tutar", "islem": "sum" }] }
}
```

Pano yerleşimi GridStack uyumludur:

```json
{
  "baslik": "Yönetim",
  "yerlesim": {
    "portletler": [
      { "id": "p1", "x": 0, "y": 0, "w": 6, "h": 4, "rapor_id": 1, "tur": "bar" }
    ]
  }
}
```

SPA içindeki **BI Pano** ekranı bu API’yi ECharts, Tabulator ve GridStack ile örnekler. Mevcut rapor listeleri ve Kokpit değişmez.

## Dış aracın bağlanması

Tarayıcıdan farklı origin için mevcut `ALLOWED_ORIGINS` listesine tasarımcı origin’ini ekleyin. Kimlik başlıkları: `Authorization`, `X-Firma-Id`. İstekler aynı `/bi/*` sözleşmesini kullanır.

Salt okunur DB için `BI_DATABASE_URL` verilebilir; yoksa uygulama aynı PostgreSQL’e ayrı havuz açar ve oturumu `READ ONLY` yapar.

## Çıktı ve Chromium

PDF/PNG Playwright + Chromium ister. Kurulu değilse sunucu açılır, `/bi/durum` ve PDF uçları `BI_CHROMIUM_YOK` döner. Windows yerel kurulumda: `npx playwright install chromium`.

## Kuyruk

pg-boss 12 ESM’dir; Node 22.12+ gerekir (proje 22.24). `require('pg-boss')` bu Node’da çalışır. Başlatılamazsa kuyruk kapanır, etkileşimli sorgular çalışır. `BI_QUEUE=off` ile kapatılır.

## Denetim

`bi_query_audit` çalıştırma ve dışa aktarmayı kaydeder. İstek JSON’unda IBAN/maaş/token alanları yazılmaz.
