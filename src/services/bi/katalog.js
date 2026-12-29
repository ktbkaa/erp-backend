'use strict';

/**
 * BI semantik katalog — veri kümeleri, Türkçe alanlar, ölçü/boyut, hassas işaretler.
 * Yeni küme: 1) bi.v_* görünümü migration ile  2) bu dosyaya kayıt  3) isteğe bağlı registry senkronu.
 * İstemci ham SQL gönderemez; yalnız buradaki kimlikler kullanılır.
 */

const ALAN = (id, ad, tip, rol, extra = {}) => ({
  id, ad, tip, rol, hassas: extra.hassas || null, gizle: extra.gizle === true,
});

const KATALOG = {
  satis_fatura_satir: {
    id: 'satis_fatura_satir',
    ad: 'Satış fatura satırları',
    modul: 'satis',
    ekran: 'fatura-yonetimi',
    kaynak: 'bi.v_satis_fatura_satir',
    kaynak_tur: 'view',
    firma_kolon: 'company_id',
    birlesimler: [
      { veri_kumesi: 'cari_kart', sol: 'cari_id', sag: 'cari_id' },
      { veri_kumesi: 'stok_bakiye', sol: 'stok_id', sag: 'stok_id' },
    ],
    alanlar: [
      ALAN('fatura_no', 'Fatura no', 'metin', 'boyut'),
      ALAN('fatura_tarihi', 'Fatura tarihi', 'tarih', 'boyut'),
      ALAN('ay', 'Ay', 'metin', 'boyut'),
      ALAN('fatura_tipi', 'Fatura tipi', 'metin', 'boyut'),
      ALAN('durum', 'Durum', 'metin', 'boyut'),
      ALAN('cari_id', 'Cari no', 'sayi', 'boyut', { gizle: true }),
      ALAN('cari_kodu', 'Cari kodu', 'metin', 'boyut'),
      ALAN('cari_adi', 'Cari adı', 'metin', 'boyut'),
      ALAN('stok_id', 'Stok no', 'sayi', 'boyut', { gizle: true }),
      ALAN('stok_kodu', 'Stok kodu', 'metin', 'boyut'),
      ALAN('stok_adi', 'Stok adı', 'metin', 'boyut'),
      ALAN('miktar', 'Miktar', 'sayi', 'olcu'),
      ALAN('birim_fiyat', 'Birim fiyat', 'sayi', 'olcu'),
      ALAN('net_tutar', 'Net tutar', 'sayi', 'olcu'),
      ALAN('kdv_tutar', 'KDV tutarı', 'sayi', 'olcu'),
      ALAN('birim_maliyet', 'Birim maliyet', 'sayi', 'olcu', { hassas: 'maliyet' }),
      ALAN('para_birimi', 'Para birimi', 'metin', 'boyut'),
    ],
  },
  satis_siparis: {
    id: 'satis_siparis',
    ad: 'Satış sipariş satırları',
    modul: 'satis',
    ekran: 'satis-siparisleri',
    kaynak: 'bi.v_satis_siparis',
    kaynak_tur: 'view',
    firma_kolon: 'company_id',
    birlesimler: [{ veri_kumesi: 'cari_kart', sol: 'cari_id', sag: 'cari_id' }],
    alanlar: [
      ALAN('siparis_no', 'Sipariş no', 'metin', 'boyut'),
      ALAN('siparis_tarihi', 'Sipariş tarihi', 'tarih', 'boyut'),
      ALAN('ay', 'Ay', 'metin', 'boyut'),
      ALAN('durum', 'Durum', 'metin', 'boyut'),
      ALAN('cari_kodu', 'Cari kodu', 'metin', 'boyut'),
      ALAN('cari_adi', 'Cari adı', 'metin', 'boyut'),
      ALAN('stok_kodu', 'Stok kodu', 'metin', 'boyut'),
      ALAN('stok_adi', 'Stok adı', 'metin', 'boyut'),
      ALAN('miktar', 'Miktar', 'sayi', 'olcu'),
      ALAN('sevk_miktar', 'Sevk miktarı', 'sayi', 'olcu'),
      ALAN('birim_fiyat', 'Birim fiyat', 'sayi', 'olcu'),
      ALAN('net_tutar', 'Net tutar', 'sayi', 'olcu'),
      ALAN('birim_maliyet', 'Birim maliyet', 'sayi', 'olcu', { hassas: 'maliyet' }),
      ALAN('para_birimi', 'Para birimi', 'metin', 'boyut'),
      ALAN('termin', 'Termin', 'tarih', 'boyut'),
    ],
  },
  stok_bakiye: {
    id: 'stok_bakiye',
    ad: 'Stok bakiyeleri',
    modul: 'stok',
    ekran: 'depo-bakiye',
    kaynak: 'bi.v_stok_bakiye',
    kaynak_tur: 'view',
    firma_kolon: 'company_id',
    birlesimler: [],
    alanlar: [
      ALAN('depo_kodu', 'Depo kodu', 'metin', 'boyut'),
      ALAN('depo_adi', 'Depo adı', 'metin', 'boyut'),
      ALAN('stok_kodu', 'Stok kodu', 'metin', 'boyut'),
      ALAN('stok_adi', 'Stok adı', 'metin', 'boyut'),
      ALAN('stok_tipi', 'Stok tipi', 'metin', 'boyut'),
      ALAN('stok_durumu', 'Stok durumu', 'metin', 'boyut'),
      ALAN('miktar', 'Miktar', 'sayi', 'olcu'),
      ALAN('rezerve_miktar', 'Rezerve miktar', 'sayi', 'olcu'),
      ALAN('ortalama_maliyet', 'Ortalama maliyet', 'sayi', 'olcu', { hassas: 'maliyet' }),
      ALAN('toplam_maliyet', 'Toplam maliyet', 'sayi', 'olcu', { hassas: 'maliyet' }),
    ],
  },
  cari_kart: {
    id: 'cari_kart',
    ad: 'Cari kartlar',
    modul: 'cari',
    ekran: 'cari-kartlari',
    kaynak: 'bi.v_cari_kart',
    kaynak_tur: 'view',
    firma_kolon: 'company_id',
    birlesimler: [],
    alanlar: [
      ALAN('cari_id', 'Cari no', 'sayi', 'boyut', { gizle: true }),
      ALAN('cari_kodu', 'Cari kodu', 'metin', 'boyut'),
      ALAN('cari_adi', 'Cari adı', 'metin', 'boyut'),
      ALAN('cari_tipi', 'Cari tipi', 'metin', 'boyut'),
      ALAN('il', 'İl', 'metin', 'boyut'),
      ALAN('ilce', 'İlçe', 'metin', 'boyut'),
      ALAN('ulke', 'Ülke', 'metin', 'boyut'),
      ALAN('para_birimi', 'Para birimi', 'metin', 'boyut'),
      ALAN('aktif', 'Aktif', 'mantik', 'boyut'),
      ALAN('vade_gun', 'Vade (gün)', 'sayi', 'olcu'),
    ],
  },
  satinalma_siparis: {
    id: 'satinalma_siparis',
    ad: 'Satınalma sipariş satırları',
    modul: 'satinalma',
    ekran: 'satin-alma-siparisleri',
    kaynak: 'bi.v_satinalma_siparis',
    kaynak_tur: 'view',
    firma_kolon: 'company_id',
    birlesimler: [{ veri_kumesi: 'cari_kart', sol: 'cari_id', sag: 'cari_id' }],
    alanlar: [
      ALAN('siparis_no', 'Sipariş no', 'metin', 'boyut'),
      ALAN('siparis_tarihi', 'Sipariş tarihi', 'tarih', 'boyut'),
      ALAN('ay', 'Ay', 'metin', 'boyut'),
      ALAN('durum', 'Durum', 'metin', 'boyut'),
      ALAN('cari_kodu', 'Tedarikçi kodu', 'metin', 'boyut'),
      ALAN('cari_adi', 'Tedarikçi adı', 'metin', 'boyut'),
      ALAN('stok_kodu', 'Stok kodu', 'metin', 'boyut'),
      ALAN('stok_adi', 'Stok adı', 'metin', 'boyut'),
      ALAN('miktar', 'Miktar', 'sayi', 'olcu'),
      ALAN('teslim_miktar', 'Teslim miktarı', 'sayi', 'olcu'),
      ALAN('birim_fiyat', 'Birim fiyat', 'sayi', 'olcu'),
      ALAN('net_tutar', 'Net tutar', 'sayi', 'olcu'),
      ALAN('para_birimi', 'Para birimi', 'metin', 'boyut'),
      ALAN('termin', 'Termin', 'tarih', 'boyut'),
    ],
  },
  uretim_emri: {
    id: 'uretim_emri',
    ad: 'Üretim emirleri',
    modul: 'uretim',
    ekran: 'uretim-emirleri',
    kaynak: 'bi.v_uretim_emri',
    kaynak_tur: 'view',
    firma_kolon: 'company_id',
    birlesimler: [],
    alanlar: [
      ALAN('emir_no', 'Emir no', 'metin', 'boyut'),
      ALAN('emir_tarihi', 'Emir tarihi', 'tarih', 'boyut'),
      ALAN('ay', 'Ay', 'metin', 'boyut'),
      ALAN('durum', 'Durum', 'metin', 'boyut'),
      ALAN('stok_kodu', 'Mamul kodu', 'metin', 'boyut'),
      ALAN('stok_adi', 'Mamul adı', 'metin', 'boyut'),
      ALAN('plan_miktar', 'Plan miktar', 'sayi', 'olcu'),
      ALAN('uretilen_miktar', 'Üretilen miktar', 'sayi', 'olcu'),
      ALAN('kalan_miktar', 'Kalan miktar', 'sayi', 'olcu'),
      ALAN('baslangic', 'Başlangıç', 'tarih', 'boyut'),
    ],
  },
  finans_yevmiye_satir: {
    id: 'finans_yevmiye_satir',
    ad: 'Yevmiye satırları',
    modul: 'finans',
    ekran: 'finans-yevmiye',
    kaynak: 'bi.v_finans_yevmiye_satir',
    kaynak_tur: 'view',
    firma_kolon: 'company_id',
    birlesimler: [],
    alanlar: [
      ALAN('fis_no', 'Fiş no', 'metin', 'boyut'),
      ALAN('fis_tarihi', 'Fiş tarihi', 'tarih', 'boyut'),
      ALAN('ay', 'Ay', 'metin', 'boyut'),
      ALAN('durum', 'Durum', 'metin', 'boyut'),
      ALAN('fis_tipi', 'Fiş tipi', 'metin', 'boyut'),
      ALAN('hesap_kodu', 'Hesap kodu', 'metin', 'boyut'),
      ALAN('hesap_adi', 'Hesap adı', 'metin', 'boyut'),
      ALAN('borc', 'Borç', 'sayi', 'olcu'),
      ALAN('alacak', 'Alacak', 'sayi', 'olcu'),
      ALAN('net', 'Net', 'sayi', 'olcu'),
      ALAN('maliyet_merkezi', 'Maliyet merkezi', 'metin', 'boyut'),
      ALAN('proje_kodu', 'Proje kodu', 'metin', 'boyut'),
    ],
  },
  satis_aylik_ozet: {
    id: 'satis_aylik_ozet',
    ad: 'Satış aylık özet (materialized)',
    modul: 'satis',
    ekran: 'rapor-satis-analiz',
    kaynak: 'bi.v_satis_aylik_ozet',
    kaynak_tur: 'materialized',
    mv: 'bi.mv_satis_aylik',
    firma_kolon: 'company_id',
    birlesimler: [],
    alanlar: [
      ALAN('ay', 'Ay', 'metin', 'boyut'),
      ALAN('fatura_adet', 'Fatura adedi', 'sayi', 'olcu'),
      ALAN('miktar', 'Miktar', 'sayi', 'olcu'),
      ALAN('net_tutar', 'Net tutar', 'sayi', 'olcu'),
      ALAN('kdv_tutar', 'KDV tutarı', 'sayi', 'olcu'),
    ],
  },
};

function veriKumesi(id) {
  return KATALOG[id] || null;
}

function alanHaritasi(ds) {
  const m = new Map();
  for (const a of ds.alanlar) m.set(a.id, a);
  return m;
}

function katalogOzet({ maliyetGorebilir = false } = {}) {
  return Object.values(KATALOG).map((ds) => ({
    id: ds.id,
    ad: ds.ad,
    modul: ds.modul,
    ekran: ds.ekran,
    kaynak_tur: ds.kaynak_tur,
    birlesimler: ds.birlesimler,
    alanlar: ds.alanlar
      .filter((a) => !a.gizle)
      .filter((a) => maliyetGorebilir || a.hassas !== 'maliyet')
      .map((a) => ({
        id: a.id, ad: a.ad, tip: a.tip, rol: a.rol, hassas: a.hassas,
      })),
  }));
}

async function registrySenkron(pool) {
  for (const ds of Object.values(KATALOG)) {
    await pool.query(
      `INSERT INTO bi_dataset_registry (dataset_id, title_tr, module_code, source_name, source_kind, catalog_json, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6::jsonb, NOW())
       ON CONFLICT (dataset_id) DO UPDATE SET
         title_tr = EXCLUDED.title_tr,
         module_code = EXCLUDED.module_code,
         source_name = EXCLUDED.source_name,
         source_kind = EXCLUDED.source_kind,
         catalog_json = EXCLUDED.catalog_json,
         updated_at = NOW()`,
      [ds.id, ds.ad, ds.modul, ds.kaynak, ds.kaynak_tur, JSON.stringify(ds)],
    );
  }
}

module.exports = { KATALOG, veriKumesi, alanHaritasi, katalogOzet, registrySenkron };
