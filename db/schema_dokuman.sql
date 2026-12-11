-- 196 Doküman yönetimi (DOC). Türkçe snake_case tablo ve kolonlar.

CREATE TABLE IF NOT EXISTS dokuman_tipleri (
  id serial PRIMARY KEY,
  company_id integer NOT NULL REFERENCES companies(id),
  firma_kodu varchar(40) NOT NULL,
  tip_kodu varchar(40) NOT NULL,
  aciklama varchar(200),
  numara_oneki varchar(20) NOT NULL,
  son_numara integer NOT NULL DEFAULT 0,
  revizyon_aktif_mi boolean NOT NULL DEFAULT true,
  revizyon_hane_sayisi integer NOT NULL DEFAULT 2 CHECK (revizyon_hane_sayisi BETWEEN 1 AND 6),
  varsayilan_onay_tipi varchar(30) NOT NULL DEFAULT 'ONAYSIZ'
    CHECK (varsayilan_onay_tipi IN ('ONAYSIZ', 'HERHANGI_BIRI', 'YARIDAN_FAZLASI', 'HEPSI')),
  varsayilan_onay_grubu_kodu varchar(40),
  sifreleme_modu varchar(20) NOT NULL DEFAULT 'TERCIHE_GORE'
    CHECK (sifreleme_modu IN ('SIFRELENEMEZ', 'SIFRELENMELI', 'TERCIHE_GORE')),
  sifre_goster boolean NOT NULL DEFAULT false,
  sifre_indir boolean NOT NULL DEFAULT false,
  sifre_paylas boolean NOT NULL DEFAULT false,
  sifre_degistir boolean NOT NULL DEFAULT false,
  sifre_sil boolean NOT NULL DEFAULT false,
  filigran_aktif_mi boolean NOT NULL DEFAULT false,
  filigran_sablonu varchar(200) DEFAULT '{{firma}} {{dokuman_no}} {{kullanici}} {{tarih}}',
  arsiv_suresi_gun integer NOT NULL DEFAULT 365,
  varsayilan_saklama_gun integer NOT NULL DEFAULT 365,
  olusturan varchar(80),
  olusturma_tarihi timestamptz NOT NULL DEFAULT now(),
  degistiren varchar(80),
  degistirme_tarihi timestamptz,
  UNIQUE (company_id, tip_kodu)
);

CREATE TABLE IF NOT EXISTS dokuman_tipi_yetkileri (
  id serial PRIMARY KEY,
  dokuman_tipi_id integer NOT NULL REFERENCES dokuman_tipleri(id) ON DELETE CASCADE,
  kullanici_id integer REFERENCES users(id),
  rol_kodu varchar(40),
  gorebilir boolean NOT NULL DEFAULT true,
  olusturabilir boolean NOT NULL DEFAULT false,
  degistirebilir boolean NOT NULL DEFAULT false,
  silebilir boolean NOT NULL DEFAULT false,
  kalici_silebilir boolean NOT NULL DEFAULT false,
  indirebilir boolean NOT NULL DEFAULT false,
  yayinlayabilir boolean NOT NULL DEFAULT false,
  dis_paylasabilir boolean NOT NULL DEFAULT false,
  CHECK (kullanici_id IS NOT NULL OR rol_kodu IS NOT NULL)
);

CREATE TABLE IF NOT EXISTS dokuman_etiket_tanimlari (
  id serial PRIMARY KEY,
  company_id integer NOT NULL REFERENCES companies(id),
  firma_kodu varchar(40) NOT NULL,
  etiket_kodu varchar(40) NOT NULL,
  etiket_adi varchar(120) NOT NULL,
  veri_tipi varchar(20) NOT NULL CHECK (veri_tipi IN ('YAZI', 'SAYI', 'TARIH', 'REFERANS')),
  referans_tablo varchar(60),
  referans_alan varchar(60),
  UNIQUE (company_id, etiket_kodu)
);

CREATE TABLE IF NOT EXISTS dokuman_tipi_etiketleri (
  id serial PRIMARY KEY,
  dokuman_tipi_id integer NOT NULL REFERENCES dokuman_tipleri(id) ON DELETE CASCADE,
  etiket_id integer NOT NULL REFERENCES dokuman_etiket_tanimlari(id),
  sira_no integer NOT NULL DEFAULT 1,
  zorunlu_mu boolean NOT NULL DEFAULT false,
  UNIQUE (dokuman_tipi_id, etiket_id)
);

CREATE TABLE IF NOT EXISTS dokuman_klasorleri (
  id serial PRIMARY KEY,
  company_id integer NOT NULL REFERENCES companies(id),
  firma_kodu varchar(40) NOT NULL,
  ust_klasor_id integer REFERENCES dokuman_klasorleri(id),
  klasor_adi varchar(160) NOT NULL,
  klasor_tipi varchar(30) NOT NULL DEFAULT 'GENEL' CHECK (klasor_tipi IN ('GENEL', 'OZEL_KULLANICI')),
  sahip_kullanici_id integer REFERENCES users(id),
  olusturma_tarihi timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS dokumanlar (
  id serial PRIMARY KEY,
  company_id integer NOT NULL REFERENCES companies(id),
  firma_kodu varchar(40) NOT NULL,
  dokuman_tipi varchar(40) NOT NULL,
  dokuman_tipi_id integer NOT NULL REFERENCES dokuman_tipleri(id),
  dokuman_no varchar(40) NOT NULL,
  dil varchar(10) NOT NULL DEFAULT 'tr',
  aktif_revizyon_no varchar(12) NOT NULL DEFAULT '00',
  dosya_adi varchar(240) NOT NULL,
  orijinal_dosya_adi varchar(240) NOT NULL,
  uzanti varchar(20),
  mime_tipi varchar(120),
  storage_tipi varchar(20) NOT NULL DEFAULT 'YEREL',
  dosya_yolu text NOT NULL,
  boyut_byte bigint NOT NULL DEFAULT 0,
  sikistirildi_mi boolean NOT NULL DEFAULT false,
  hashcode varchar(64) NOT NULL,
  sifreli_mi boolean NOT NULL DEFAULT false,
  sifre_hash varchar(120),
  etiket_degerleri jsonb NOT NULL DEFAULT '{}'::jsonb,
  hashtags text[] NOT NULL DEFAULT '{}',
  aciklama text,
  fiziksel_yer varchar(160),
  cikarilan_metin text,
  arama_vektoru tsvector,
  gecerlilik_bitis_tarihi date,
  uyari_gun_sayisi integer NOT NULL DEFAULT 15,
  saklama_bitis_tarihi date,
  hatirlatma_tarihi date,
  arsivlendi_mi boolean NOT NULL DEFAULT false,
  arsiv_bitis_tarihi date,
  arsivleyen varchar(80),
  arsivleme_tarihi timestamptz,
  uzerine_alan_kullanici_id integer REFERENCES users(id),
  uzerine_alma_tarihi timestamptz,
  silindi_mi boolean NOT NULL DEFAULT false,
  silinme_tarihi timestamptz,
  silen_kullanici_id integer REFERENCES users(id),
  hukuki_bekletme boolean NOT NULL DEFAULT false,
  silme_isaretli boolean NOT NULL DEFAULT false,
  ocr_durumu varchar(20) NOT NULL DEFAULT 'BEKLIYOR',
  revizyon_politikasi boolean NOT NULL DEFAULT true,
  sifreleme_politikasi varchar(20) NOT NULL DEFAULT 'TERCIHE_GORE',
  olusturan varchar(80),
  olusturma_tarihi timestamptz NOT NULL DEFAULT now(),
  degistiren varchar(80),
  degistirme_tarihi timestamptz,
  UNIQUE (firma_kodu, dokuman_no)
);

CREATE TABLE IF NOT EXISTS dokuman_klasor_iliskileri (
  id serial PRIMARY KEY,
  dokuman_id integer NOT NULL REFERENCES dokumanlar(id) ON DELETE CASCADE,
  klasor_id integer NOT NULL REFERENCES dokuman_klasorleri(id),
  favori_mi boolean NOT NULL DEFAULT false,
  kullanici_id integer REFERENCES users(id),
  UNIQUE (dokuman_id, klasor_id, kullanici_id)
);

CREATE TABLE IF NOT EXISTS dokuman_revizyonlari (
  id serial PRIMARY KEY,
  dokuman_id integer NOT NULL REFERENCES dokumanlar(id) ON DELETE CASCADE,
  revizyon_no varchar(12) NOT NULL,
  dosya_adi varchar(240) NOT NULL,
  orijinal_dosya_adi varchar(240) NOT NULL,
  uzanti varchar(20),
  dosya_yolu text NOT NULL,
  boyut_byte bigint NOT NULL DEFAULT 0,
  hashcode varchar(64) NOT NULL,
  cikarilan_metin text,
  revizyon_aciklamasi text,
  gecerli_mi boolean NOT NULL DEFAULT false,
  onay_tipi varchar(30) NOT NULL DEFAULT 'ONAYSIZ',
  onay_durumu varchar(20) NOT NULL DEFAULT 'BEKLIYOR',
  olusturan varchar(80),
  olusturma_tarihi timestamptz NOT NULL DEFAULT now(),
  UNIQUE (dokuman_id, revizyon_no)
);

CREATE TABLE IF NOT EXISTS dokuman_revizyon_onaylari (
  id serial PRIMARY KEY,
  revizyon_id integer NOT NULL REFERENCES dokuman_revizyonlari(id) ON DELETE CASCADE,
  kullanici_id integer NOT NULL REFERENCES users(id),
  onay_grubu_kodu varchar(40),
  durum varchar(20) NOT NULL DEFAULT 'BEKLIYOR' CHECK (durum IN ('BEKLIYOR', 'ONAYLANDI', 'REDDEDILDI')),
  yorum text,
  islem_tarihi timestamptz,
  UNIQUE (revizyon_id, kullanici_id)
);

CREATE TABLE IF NOT EXISTS dokuman_gorevleri (
  id serial PRIMARY KEY,
  dokuman_id integer NOT NULL REFERENCES dokumanlar(id) ON DELETE CASCADE,
  gorev_no varchar(40) NOT NULL,
  gorev_adi varchar(160) NOT NULL,
  gorev_aciklamasi text,
  gorev_turu varchar(20) NOT NULL DEFAULT 'OKUMA' CHECK (gorev_turu IN ('OKUMA', 'KONTROL', 'GUNCELLEME')),
  son_tarih date,
  olusturan varchar(80),
  olusturma_tarihi timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS dokuman_gorev_atananlar (
  id serial PRIMARY KEY,
  gorev_id integer NOT NULL REFERENCES dokuman_gorevleri(id) ON DELETE CASCADE,
  kullanici_id integer NOT NULL REFERENCES users(id),
  tamamlandi_mi boolean NOT NULL DEFAULT false,
  tamamlanma_tarihi timestamptz,
  UNIQUE (gorev_id, kullanici_id)
);

CREATE TABLE IF NOT EXISTS dokuman_paylasim_linkleri (
  id serial PRIMARY KEY,
  dokuman_id integer NOT NULL REFERENCES dokumanlar(id) ON DELETE CASCADE,
  token varchar(128) NOT NULL UNIQUE,
  olusturan_kullanici_id integer REFERENCES users(id),
  son_gecerlilik_tarihi timestamptz,
  sifre_hash varchar(120),
  sadece_goruntule boolean NOT NULL DEFAULT true,
  maksimum_erisim_sayisi integer,
  mevcut_erisim_sayisi integer NOT NULL DEFAULT 0,
  aktif_mi boolean NOT NULL DEFAULT true,
  olusturma_tarihi timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS dokuman_paylasim_loglari (
  id serial PRIMARY KEY,
  paylasim_link_id integer NOT NULL REFERENCES dokuman_paylasim_linkleri(id) ON DELETE CASCADE,
  ip_adresi varchar(80),
  user_agent text,
  islem_tipi varchar(30) NOT NULL,
  erisim_tarihi timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS uygulama_dokuman_kurallari (
  id serial PRIMARY KEY,
  company_id integer NOT NULL REFERENCES companies(id),
  firma_kodu varchar(40) NOT NULL,
  modul_kodu varchar(40) NOT NULL,
  izinli_dokuman_tipleri text[] NOT NULL DEFAULT '{}',
  ust_modul_kodu varchar(40),
  ust_baglanti_alani varchar(60),
  UNIQUE (company_id, modul_kodu)
);

CREATE TABLE IF NOT EXISTS dokuman_baglantilari (
  id serial PRIMARY KEY,
  company_id integer NOT NULL REFERENCES companies(id),
  dokuman_id integer NOT NULL REFERENCES dokumanlar(id) ON DELETE CASCADE,
  kaynak_modul varchar(40) NOT NULL,
  kaynak_tablo varchar(60) NOT NULL,
  kaynak_id integer NOT NULL,
  kaynak_kodu varchar(80),
  aciklama text,
  UNIQUE (dokuman_id, kaynak_modul, kaynak_id)
);

CREATE TABLE IF NOT EXISTS iliskili_dokumanlar (
  id serial PRIMARY KEY,
  ana_dokuman_id integer NOT NULL REFERENCES dokumanlar(id) ON DELETE CASCADE,
  iliskili_dokuman_id integer NOT NULL REFERENCES dokumanlar(id) ON DELETE CASCADE,
  olusturan varchar(80),
  olusturma_tarihi timestamptz NOT NULL DEFAULT now(),
  UNIQUE (ana_dokuman_id, iliskili_dokuman_id),
  CHECK (ana_dokuman_id <> iliskili_dokuman_id)
);

CREATE TABLE IF NOT EXISTS dokuman_notlari (
  id serial PRIMARY KEY,
  dokuman_id integer NOT NULL REFERENCES dokumanlar(id) ON DELETE CASCADE,
  not_metni text NOT NULL,
  olusturan varchar(80),
  olusturma_tarihi timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS dokuman_tarihce (
  id serial PRIMARY KEY,
  dokuman_id integer REFERENCES dokumanlar(id) ON DELETE SET NULL,
  islem_tipi varchar(40) NOT NULL,
  detay text,
  kullanici_id integer REFERENCES users(id),
  islem_tarihi timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS dokuman_bildirimleri (
  id serial PRIMARY KEY,
  company_id integer NOT NULL REFERENCES companies(id),
  dokuman_id integer NOT NULL REFERENCES dokumanlar(id) ON DELETE CASCADE,
  kullanici_id integer REFERENCES users(id),
  bildirim_turu varchar(40) NOT NULL,
  bildirim_anahtari varchar(120) NOT NULL,
  mesaj text NOT NULL,
  okundu_mu boolean NOT NULL DEFAULT false,
  olusturma_tarihi timestamptz NOT NULL DEFAULT now(),
  UNIQUE (bildirim_anahtari)
);

CREATE INDEX IF NOT EXISTS idx_dokuman_hash ON dokumanlar (company_id, hashcode);
CREATE INDEX IF NOT EXISTS idx_dokuman_tip ON dokumanlar (company_id, dokuman_tipi, silindi_mi);
CREATE INDEX IF NOT EXISTS idx_dokuman_tarih ON dokumanlar (company_id, olusturma_tarihi);
CREATE INDEX IF NOT EXISTS idx_dokuman_gecerlilik ON dokumanlar (gecerlilik_bitis_tarihi);
CREATE INDEX IF NOT EXISTS idx_dokuman_etiket_gin ON dokumanlar USING gin (etiket_degerleri);
CREATE INDEX IF NOT EXISTS idx_dokuman_arama_gin ON dokumanlar USING gin (arama_vektoru);
CREATE INDEX IF NOT EXISTS idx_dokuman_baglanti ON dokuman_baglantilari (kaynak_modul, kaynak_kodu);
CREATE INDEX IF NOT EXISTS idx_dokuman_klasor_ust ON dokuman_klasorleri (company_id, ust_klasor_id);

INSERT INTO dokuman_tipleri (company_id, firma_kodu, tip_kodu, aciklama, numara_oneki, olusturan)
SELECT c.id, c.company_code, t.tip, t.ad, t.tip, 'sistem'
FROM companies c
CROSS JOIN (VALUES
  ('GEN', 'Genel'), ('FIN', 'Finans'), ('SAL', 'Satış'), ('PUR', 'Satınalma'),
  ('INV', 'Stok'), ('MNT', 'Bakım'), ('PRD', 'Üretim'), ('KALITE', 'Kalite'),
  ('IK', 'İnsan kaynakları'), ('SOZLESME', 'Sözleşme')
) AS t(tip, ad)
WHERE NOT EXISTS (
  SELECT 1 FROM dokuman_tipleri d WHERE d.company_id = c.id AND d.tip_kodu = t.tip
);

INSERT INTO uygulama_dokuman_kurallari (company_id, firma_kodu, modul_kodu, izinli_dokuman_tipleri, ust_modul_kodu, ust_baglanti_alani)
SELECT c.id, c.company_code, m.modul, m.tipler, m.ust, m.alan
FROM companies c
CROSS JOIN (VALUES
  ('CARI', ARRAY['GEN','FIN','SAL','SOZLESME']::text[], NULL, NULL),
  ('STOK', ARRAY['GEN','INV','PRD']::text[], NULL, NULL),
  ('FATURA', ARRAY['GEN','FIN','SAL','PUR']::text[], 'CARI', 'partner_id'),
  ('SIPARIS', ARRAY['GEN','SAL','SOZLESME']::text[], 'CARI', 'partner_id'),
  ('SATINALMA', ARRAY['GEN','PUR']::text[], 'CARI', 'partner_id'),
  ('URETIM_EMRI', ARRAY['GEN','PRD']::text[], 'STOK', 'item_id'),
  ('BAKIM_EMRI', ARRAY['GEN','MNT']::text[], 'EKIPMAN', 'equipment_id'),
  ('PERSONEL', ARRAY['GEN','IK']::text[], NULL, NULL),
  ('KALITE', ARRAY['GEN','KALITE']::text[], NULL, NULL),
  ('IS_YERI', ARRAY['GEN']::text[], 'FIRMA', 'company_id'),
  ('FIRMA', ARRAY['GEN','SOZLESME']::text[], NULL, NULL),
  ('EKIPMAN', ARRAY['GEN','MNT']::text[], 'LOKASYON', NULL),
  ('LOKASYON', ARRAY['GEN','MNT']::text[], NULL, NULL)
) AS m(modul, tipler, ust, alan)
WHERE NOT EXISTS (
  SELECT 1 FROM uygulama_dokuman_kurallari k WHERE k.company_id = c.id AND k.modul_kodu = m.modul
);
