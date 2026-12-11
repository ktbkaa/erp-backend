# KTB ERP Stok Modülü

Ekran sayısı: 14

Bakiye = önceki bakiye + (miktar × yön). Negatif kontrol: CHECK (quantity > 0) benzeri kurallar depo ayarına bağlıdır.

## 1. Stok Kartları

Ekran: `stok-karti`. İlişkili tablolar: items, item_company_params, item_warehouses, item_barcodes, item_languages, item_uom_conversions.

### İş kuralları

Stok kartı miktarı belge hareketlerinden değişir. Depo bağı item_warehouses üzerinden kurulur; sistem bağı kendiliğinden oluşturmaz.

### Düğmeler

| Düğme |
| --- |
| Kaydet |
| Kaydet kapat |
| Kaydet yeni |
| İncele |
| Düzenle |

### Alan sözlüğü

| Alan | Anahtar | Tablo.kolon | Tip | Zorunlu | DB NULL | Açıklama |
| --- | --- | --- | --- | --- | --- | --- |
| Firma | company_code | items.company_code | text | Hayır | — | Firma |
| İş yeri | plant_code | items.plant_code | text | Hayır | — | İş yeri |
| Stok kodu | item_code | items.item_code | character varying | Hayır | Hayır | Stok kodu |
| Stok adı | item_name | items.item_name | character varying | Hayır | Hayır | Stok adı |
| Firma | company_code | items.company_code | text | Hayır | — | Firma |
| İş yeri | plant_code | items.plant_code | text | Hayır | — | İş yeri |
| Stok kodu | item_code | items.item_code | character varying | Hayır | Hayır | Stok kodu |
| Stok adı | item_name | items.item_name | character varying | Hayır | Hayır | Stok adı |
| Tip | item_type | items.item_type | character varying | Hayır | Hayır | Tip |
| Tedarik | procurement_type | items.procurement_type | character varying | Hayır | Hayır | Tedarik |
| Birim | uom_code | items.uom_code | character varying | Evet | Evet (uygulama zorunlu) | Baz ölçü birimi kodu. Kart kaydında zorunludur; kolon boş değere izin verse de uygulama boş bırakmayı reddeder. |
| Fiyat | sales_price | items.sales_price | numeric | Hayır | Evet | Fiyat |
| Stok tipi | item_type | items.item_type | Hammadde, YariMamul, Mamul, Ticari, Hizmet, Sarf | Evet | Hayır | Stok tipi |
| Stok kodu | item_code | items.item_code | character varying | Evet | Hayır | Stok kodu |
| Stok adı | item_name | items.item_name | character varying | Evet | Hayır | Stok adı |
| Açıklama | description | items.description | text | Hayır | Evet | Açıklama |
| Birim | uom_code | items.uom_code | character varying | Evet | Evet (uygulama zorunlu) | Baz ölçü birimi kodu. Kart kaydında zorunludur; kolon boş değere izin verse de uygulama boş bırakmayı reddeder. |
| Stok tipi | item_type | items.item_type | Hammadde, YariMamul, Mamul, Ticari, Hizmet, Sarf | Evet | Hayır | Stok tipi |
| Stok kodu | item_code | items.item_code | character varying | Evet | Hayır | Stok kodu |
| Stok adı | item_name | items.item_name | character varying | Evet | Hayır | Stok adı |
| Stok adı 2 | item_name_2 | items.item_name_2 | character varying | Hayır | Evet | Stok adı 2 |
| Tedarik tipi | procurement_type | items.procurement_type | Satinalma, Uretim | Hayır | Hayır | Tedarik tipi |
| Baz birim | uom_code | items.uom_code | character varying | Evet | Evet (uygulama zorunlu) | Baz ölçü birimi kodu. Kart kaydında zorunludur; kolon boş değere izin verse de uygulama boş bırakmayı reddeder. |
| Aktif | is_active | items.is_active | Evet/Hayır | Hayır | Hayır | Aktif |
| Silindi | is_deleted | items.is_deleted | Evet/Hayır | Hayır | Hayır | Silindi |
| Ülke menşei | country_of_origin | items.country_of_origin | character varying | Hayır | Evet | Ülke menşei |
| GTİP / gümrük kodu | hs_code | items.hs_code | character varying | Hayır | Evet | GTİP / gümrük kodu |
| Açıklama | description | items.description | text | Hayır | Evet | Açıklama |
| Uzun stok kodu | long_item_code | items.long_item_code | character varying | Hayır | Evet | Uzun stok kodu |
| Üretici kodu | manufacturer_code | items.manufacturer_code | character varying | Hayır | Evet | Üreticinin kendi ürün kodu |
| Eski stok kodu | old_item_code | items.old_item_code | character varying | Hayır | Evet | Eski stok kodu |
| Orijinal kod | original_code | items.original_code | character varying | Hayır | Evet | Üretici veya tedarikçideki orijinal ürün kodu |
| Sınıf kodu | class_code | items.class_code | character varying | Hayır | Evet | Sınıf kodu |
| Net ağırlık | net_weight | items.net_weight | numeric | Hayır | Evet | Net ağırlık |
| Brüt ağırlık | gross_weight | items.gross_weight | numeric | Hayır | Evet | Brüt ağırlık |
| Ağırlık birimi | weight_uom | items.weight_uom | character varying | Hayır | Evet | Ağırlık birimi |
| Koli brüt ağırlık | carton_gross_weight | items.carton_gross_weight | numeric | Hayır | Evet | Koli brüt ağırlık |
| Hacim | volume | items.volume | numeric | Hayır | Evet | Hacim değeri |
| Hacim birimi | volume_uom | items.volume_uom | character varying | Hayır | Evet | Hacim birimi |
| Yoğunluk | density | items.density | numeric | Hayır | Evet | Yoğunluk |
| Yoğunluk birimi | density_uom | items.density_uom | character varying | Hayır | Evet | Yoğunluk birimi |
| Kutu brüt ağırlık | box_gross_weight | items.box_gross_weight | numeric | Hayır | Evet | Kutu brüt ağırlık |
| Kutu en (mm) | box_width_mm | items.box_width_mm | numeric | Hayır | Evet | Kutu en (mm) |
| Kutu boy (mm) | box_length_mm | items.box_length_mm | numeric | Hayır | Evet | Kutu boy (mm) |
| Kutu yükseklik (mm) | box_height_mm | items.box_height_mm | numeric | Hayır | Evet | Kutu yükseklik (mm) |
| Barkod | barcode | items.barcode | character varying | Hayır | Evet | Barkod |
| Raf ömrü (gün) | shelf_life_days | items.shelf_life_days | integer | Hayır | Evet | Raf ömrü (gün) |
| Miktar hassasiyeti | quantity_precision | items.quantity_precision | integer | Hayır | Evet | Miktar hassasiyeti |
| Kalite kontrol gerekli | quality_control_required | items.quality_control_required | Evet/Hayır | Hayır | Hayır | Kalite kontrol gerekli |
| Tedarik yöntemi | procurement_method | items.procurement_method | character varying | Hayır | Evet | Tedarik yöntemi |
| Maliyetleme yöntemi | costing_method | items.costing_method | character varying | Hayır | Evet | Maliyetleme yöntemi |
| Son maliyet | last_cost | items.last_cost | numeric | Hayır | Evet | Son hesaplanan birim maliyet (salt okunur) |
| Katsayı | source_factor | item_uom_conversions.source_factor | numeric | Hayır | Hayır | Katsayı |
| Birim | uom_code | items.uom_code | character varying | Evet | Evet (uygulama zorunlu) | Baz ölçü birimi kodu. Kart kaydında zorunludur; kolon boş değere izin verse de uygulama boş bırakmayı reddeder. |
| = | _esittir | items._esittir | static | Hayır | — | = |
| Katsayı | conversion_factor | item_uom_conversions.conversion_factor | numeric | Hayır | Hayır | İkame veya birim dönüşüm katsayısı |
| Birim | target_uom | item_uom_conversions.target_uom | character varying | Hayır | Evet | Birim |
| Barkod | barcode | items.barcode | character varying | Hayır | Evet | Barkod |
| Takip birimi | is_tracking_uom | item_uom_conversions.is_tracking_uom | Evet/Hayır | Hayır | Hayır | Takip birimi |
| ABC kodu | abc_code | items.abc_code | character varying | Hayır | Evet | ABC sınıflandırma kodu |
| Marka | brand_name | items.brand_name | character varying | Hayır | Evet | Marka |
| Barkod | barcode | items.barcode | character varying | Hayır | Evet | Barkod |
| Birim | uom_code | items.uom_code | character varying | Evet | Evet (uygulama zorunlu) | Baz ölçü birimi kodu. Kart kaydında zorunludur; kolon boş değere izin verse de uygulama boş bırakmayı reddeder. |
| Varsayılan | is_default | item_barcodes.is_default | Evet/Hayır | Hayır | Hayır | İlgili stok için varsayılan barkod |
| Dil kodu | language_code | item_languages.language_code | character varying | Hayır | Hayır | Stok adı çevirisinin dil kodu |
| Stok adı (dil) | item_name | items.item_name | character varying | Hayır | Hayır | Stok adı (dil) |
| Açıklama | description | items.description | text | Hayır | Evet | Açıklama |
| Varsayılan | is_default | item_barcodes.is_default | Evet/Hayır | Hayır | Hayır | Varsayılan dil tanımı |
| Satınalma para birimi | purchase_currency_code | items.purchase_currency_code | character varying | Hayır | Evet | Satınalma işlemlerinde kullanılan varsayılan para birimi kodu (TRY, USD, EUR vb.) |

## 2. Stok Hareketleri

Ekran: `stok-hareketleri`. İlişkili tablolar: stock_movements, stock_movement_lines, stock_balances, warehouse_bins.

### İş kuralları

Hareket onayı stock_balances satırını kilitler. Kullanılabilir bakiye quantity - reserved_quantity değeridir. Çıkış yetersizse YETERSIZ_BAKIYE veya REZERVE_STOK_ENGELI döner.

### Düğmeler

| Düğme |
| --- |
| Kaydet |
| Kaydet kapat |
| Kaydet yeni |
| İncele |
| Düzenle |

### Alan sözlüğü

| Alan | Anahtar | Tablo.kolon | Tip | Zorunlu | DB NULL | Açıklama |
| --- | --- | --- | --- | --- | --- | --- |
| Hareket no | movement_no | stock_movements.movement_no | character varying | Hayır | Hayır | Hareket no |
| Tip | movement_type | stock_movements.movement_type | character varying | Hayır | Hayır | Tip |
| Depo | warehouse_code | stock_movements.warehouse_code | text | Hayır | — | Depo |
| Hareket kodu | movement_code | stock_movements.movement_code | text | Hayır | — | Hareket kodu |
| Hareket | movement_no | stock_movements.movement_no | character varying | Hayır | Hayır | Hareket |
| Kod | movement_code | stock_movements.movement_code | text | Hayır | — | Kod |
| Tip | movement_type | stock_movements.movement_type | character varying | Hayır | Hayır | Tip |
| Depo | warehouse_code | stock_movements.warehouse_code | text | Hayır | — | Depo |
| Toplam hareket | quantity_signed | stock_movements.quantity_signed | text | Hayır | — | Toplam hareket |
| Referans | ref_no | stock_movements.ref_no | character varying | Hayır | Evet | Referans |
| Fiziksel | physical_date | stock_movements.physical_date | date | Hayır | Evet | Fiziksel |
| Mali | fiscal_date | stock_movements.fiscal_date | date | Hayır | Evet | Mali |
| Mal tutarı | goods_amount | stock_movements.goods_amount | numeric | Hayır | Evet | Mal tutarı |
| KDV | tax_amount | stock_movements.tax_amount | numeric | Hayır | Evet | KDV |
| Maliyet | cost_total | stock_movements.cost_total | numeric | Hayır | Evet | Maliyet |
| Genel toplam | grand_total | stock_movements.grand_total | numeric | Hayır | Evet | Genel toplam |
| Kullanıcı | user_code | stock_movements.user_code | character varying | Hayır | Evet | Kullanıcı |
| Onay | approval_status | stock_movements.approval_status | character varying | Hayır | Evet | Onay |
| Hareket no | movement_no | stock_movements.movement_no | character varying | Hayır | Hayır | Hareket no |
| Hareket kodu | movement_code_id | stock_movements.movement_code_id | integer | Evet | Evet | Hareket kodu |
| Depo (kaynak) | warehouse_id | stock_movements.warehouse_id | integer | Evet | Evet | Depo (kaynak) |
| Hedef depo (transfer) | target_warehouse_id | stock_movements.target_warehouse_id | integer | Hayır | Evet | Hedef depo (transfer) |
| Tarih | movement_date | stock_movements.movement_date | date | Hayır | Hayır | Tarih |
| Açıklama | description | stock_movements.description | text | Hayır | Evet | Açıklama |
| Barkod | barcode | stock_movements.barcode | text | Hayır | — | Barkod |
| Stok | item_id | stock_movement_lines.item_id | integer | Evet | Hayır | Stok |
| Miktar | quantity | stock_movement_lines.quantity | numeric | Evet | Hayır | Miktar |
| Birim | uom_code | stock_movement_lines.uom_code | character varying | Hayır | Evet | Baz ölçü birimi kodu |
| Yön | direction | stock_movement_lines.direction | 1, -1 | Hayır | Hayır | Yön |
| Stok statüsü | stock_status | stock_movement_lines.stock_status | Kullanilabilir, Kalitede, Bloke | Hayır | Hayır | Stok statüsü: Kullanilabilir, Kalitede, Bloke |
| Raf/Göz | bin_id | stock_movement_lines.bin_id | integer | Hayır | Evet | Depo raf / göz kaydı (warehouse_bins) |
| Birim fiyat | unit_price | stock_movement_lines.unit_price | numeric | Hayır | Evet | Birim fiyat |
| Para birimi | currency_code | stock_movements.currency_code | character varying | Hayır | Evet | Para birimi |
| Kur tipi | rate_type | stock_movement_lines.rate_type | TCMB-ALIS, TCMB-SATIS, EFKT-ALIS, EFKT-SATIS, Serbest | Hayır | Evet | Kur tipi |
| Parti | lot_no | stock_movement_lines.lot_no | character varying | Hayır | Evet | Parti |
| KDV % | tax_code_id | stock_movement_lines.tax_code_id | integer | Hayır | Evet | KDV % |
| Oran % | vat_rate | stock_movement_lines.vat_rate | numeric | Hayır | Evet | Oran % |
| Mal tutarı | amount_cost | stock_movement_lines.amount_cost | numeric | Hayır | Evet | Mal tutarı |
| Seriler | serial_numbers | stock_movements.serial_numbers | text | Hayır | — | Seriler |
| Raf kodu | bin_code | stock_movement_lines.bin_code | character varying | Hayır | Evet | Raf kodu |
| Konum | location_code | stock_movement_lines.location_code | character varying | Hayır | Evet | Konum |

## 3. Stok Hareket Raporu

Ekran: `stok-hareket-raporu`. İlişkili tablolar: stock_movement_lines, stock_movements.

### İş kuralları

Rapor salt okunurdur. Bakiye = önceki bakiye + (miktar × yön).

### Düğmeler

| Düğme |
| --- |
| Sorgula / Filtrele |
| Excel İndir |
| PDF İndir |
| Yazdır |

### Alan sözlüğü

| Alan | Anahtar | Tablo.kolon | Tip | Zorunlu | DB NULL | Açıklama |
| --- | --- | --- | --- | --- | --- | --- |
| Stok | item_id | stock_movement_lines.item_id | integer | Evet | Hayır | Stok |
| Depo | warehouse_id | stock_movements.warehouse_id | integer | Hayır | Evet | Depo |
| Firma | company_id | stock_movements.company_id | integer | Hayır | Evet | Firma |
| Başlangıç | baslangic | stock_movement_lines.baslangic | date | Hayır | — | Başlangıç |
| Bitiş | bitis | stock_movement_lines.bitis | date | Hayır | — | Bitiş |
| # | sira | stock_movement_lines.sira | text | Hayır | — | # |
| Tarih | movement_date | stock_movements.movement_date | date | Hayır | Hayır | Tarih |
| Hareket | movement_no | stock_movements.movement_no | character varying | Hayır | Hayır | Hareket |
| Kod | movement_code | stock_movement_lines.movement_code | text | Hayır | — | Kod |
| Tip | movement_type | stock_movements.movement_type | character varying | Hayır | Hayır | Tip |
| Depo | warehouse_code | stock_movement_lines.warehouse_code | text | Hayır | — | Depo |
| Firma | company_code | stock_movement_lines.company_code | text | Hayır | — | Firma |
| Giriş | quantity_in | stock_movement_lines.quantity_in | text | Hayır | — | Giriş |
| Çıkış | quantity_out | stock_movement_lines.quantity_out | text | Hayır | — | Çıkış |
| Net | quantity_signed | stock_movement_lines.quantity_signed | text | Hayır | — | Net |
| Bakiye | bakiye | stock_movement_lines.bakiye | text | Hayır | — | Bakiye |
| Parti | lot_no | stock_movement_lines.lot_no | character varying | Hayır | Evet | Parti |
| Statü | stock_status | stock_movement_lines.stock_status | character varying | Hayır | Hayır | Stok statüsü: Kullanilabilir, Kalitede, Bloke |
| Kaynak | kaynak_etiket | stock_movement_lines.kaynak_etiket | text | Hayır | — | Kaynak |
| Belge tipi | document_type | stock_movements.document_type | character varying | Hayır | Evet | Belge tipi |
| Referans | ref_no | stock_movements.ref_no | character varying | Hayır | Evet | Referans |
| Kullanıcı | user_code | stock_movements.user_code | character varying | Hayır | Evet | Kullanıcı |

## 4. Depo Bakiyeleri

Ekran: `depo-bakiye`. İlişkili tablolar: stock_balances, warehouse_bins, items, warehouses.

### İş kuralları

Liste stock_balances üzerinden firma, depo, raf, parti ve statü kırılımını gösterir. Kullanılabilir net = fiziksel miktar - rezerve miktar.

### Düğmeler

| Düğme |
| --- |
| Sorgula / Filtrele |
| Excel İndir |
| PDF İndir |
| Yazdır |

### Alan sözlüğü

| Alan | Anahtar | Tablo.kolon | Tip | Zorunlu | DB NULL | Açıklama |
| --- | --- | --- | --- | --- | --- | --- |
| Depo kodu | warehouse_code | warehouses.warehouse_code | character varying | Hayır | Hayır | Depo kodu |
| Stok kodu | item_code | items.item_code | character varying | Hayır | Hayır | Stok kodu |
| Stok adı | item_name | items.item_name | character varying | Hayır | Hayır | Stok adı |
| Stok tipi | item_type | items.item_type | character varying | Hayır | Hayır | Stok tipi |
| Stok statü | stock_status | stock_balances.stock_status | character varying | Hayır | Hayır | Stok statüsü: Kullanilabilir, Kalitede, Bloke |
| Parti no | lot_no | stock_balances.lot_no | text | Hayır | — | Parti no |
| Yalnızca stokta olanları göster | yalnizca_stokta | stock_balances.yalnizca_stokta | Evet/Hayır | Hayır | — | Yalnızca stokta olanları göster |
| Firma | company_code | stock_balances.company_code | text | Hayır | — | Firma |
| Depo | warehouse_code | warehouses.warehouse_code | character varying | Hayır | Hayır | Depo |
| Raf/Göz | bin_code | warehouse_bins.bin_code | character varying | Hayır | Hayır | Raf/Göz |
| Stok | item_code | items.item_code | character varying | Hayır | Hayır | Stok |
| Ad | item_name | items.item_name | character varying | Hayır | Hayır | Ad |
| Parti | lot_no | stock_balances.lot_no | text | Hayır | — | Parti |
| Statü | stock_status | stock_balances.stock_status | character varying | Hayır | Hayır | Stok statüsü: Kullanilabilir, Kalitede, Bloke |
| Fiziksel miktar | fiziksel_miktar | stock_balances.quantity | numeric | Hayır | Hayır | Fiziksel miktar |
| Rezerve miktar | rezerve | stock_balances.reserved_quantity | numeric | Hayır | Hayır | Rezerve miktar |
| Kullanılabilir net | kullanilabilir | stock_balances.kullanilabilir | text | Hayır | — | Kullanılabilir net |

## 5. Transfer Emirleri

Ekran: `transfer-emirleri`. İlişkili tablolar: transfer_orders, transfer_order_lines, stock_movements.

### İş kuralları

Durum akışı Taslak → Onayli → Tamamlandi / Iptal. Onay, TRANSFER_EMRI koduyla kaynak çıkış ve hedef giriş hareketi üretir.

### Düğmeler

| Düğme |
| --- |
| Kaydet |
| Kaydet kapat |
| Kaydet yeni |
| İncele |
| Düzenle |
| Onayla (Transfer) |

### Alan sözlüğü

| Alan | Anahtar | Tablo.kolon | Tip | Zorunlu | DB NULL | Açıklama |
| --- | --- | --- | --- | --- | --- | --- |
| Emir no | order_no | transfer_orders.order_no | character varying | Hayır | Hayır | Emir no |
| Durum | status | transfer_orders.status | character varying | Hayır | Hayır | Durum |
| Emir | order_no | transfer_orders.order_no | character varying | Hayır | Hayır | Emir |
| Kaynak | kaynak_depo_kodu | transfer_orders.kaynak_depo_kodu | text | Hayır | — | Kaynak |
| Hedef | hedef_depo_kodu | transfer_orders.hedef_depo_kodu | text | Hayır | — | Hedef |
| Talep | requisition_date | transfer_orders.requisition_date | date | Hayır | Hayır | Talep |
| Durum | status | transfer_orders.status | character varying | Hayır | Hayır | Durum |
| Emir no | order_no | transfer_orders.order_no | character varying | Hayır | Hayır | Emir no |
| Durum | status | transfer_orders.status | Taslak, OnayBekliyor, Onayli, Tamamlandi, Iptal | Hayır | Hayır | Durum |
| Kaynak depo | source_warehouse_id | transfer_orders.source_warehouse_id | integer | Evet | Hayır | Kaynak depo |
| Hedef depo | target_warehouse_id | transfer_orders.target_warehouse_id | integer | Evet | Hayır | Hedef depo |
| İş yeri | plant_id | transfer_orders.plant_id | integer | Hayır | Evet | İş yeri |
| Talep tarihi | requisition_date | transfer_orders.requisition_date | date | Hayır | Hayır | Talep tarihi |
| Planlanan | planned_date | transfer_orders.planned_date | date | Hayır | Evet | Planlanan |
| Stok | item_id | transfer_order_lines.item_id | integer | Hayır | Hayır | Stok |
| Miktar | quantity | transfer_order_lines.quantity | numeric | Hayır | Hayır | Miktar |
| Birim | uom_code | transfer_order_lines.uom_code | character varying | Hayır | Evet | Baz ölçü birimi kodu |
| Kaynak raf/göz | bin_id | transfer_order_lines.bin_id | integer | Hayır | Evet | Depo raf / göz kaydı (warehouse_bins) |
| Hedef raf/göz | target_bin_id | transfer_order_lines.target_bin_id | integer | Hayır | Evet | Hedef raf/göz |
| Açıklama | description | transfer_orders.description | text | Hayır | Evet | Açıklama |

## 6. Sayım Belgeleri

Ekran: `sayim-belgeleri`. İlişkili tablolar: inventory_counts, inventory_count_lines.

### İş kuralları

Fark pozitifse satır yönü giriş (+1), negatifse çıkış (-1) olur. SAY-01 çift yönlüdür.

### Düğmeler

| Düğme |
| --- |
| Kaydet |
| Kaydet kapat |
| Kaydet yeni |
| İncele |
| Düzenle |
| Onayla (Düzelt) |

### Alan sözlüğü

| Alan | Anahtar | Tablo.kolon | Tip | Zorunlu | DB NULL | Açıklama |
| --- | --- | --- | --- | --- | --- | --- |
| Belge no | document_no | inventory_counts.document_no | character varying | Hayır | Hayır | Belge no |
| Durum | status | inventory_counts.status | character varying | Hayır | Hayır | Durum |
| Belge | document_no | inventory_counts.document_no | character varying | Hayır | Hayır | Belge |
| Depo | warehouse_code | inventory_counts.warehouse_code | text | Hayır | — | Depo |
| Tarih | count_date | inventory_counts.count_date | date | Hayır | Hayır | Tarih |
| Durum | status | inventory_counts.status | character varying | Hayır | Hayır | Durum |
| Belge no | document_no | inventory_counts.document_no | character varying | Hayır | Hayır | Belge no |
| Depo | warehouse_id | inventory_counts.warehouse_id | integer | Evet | Hayır | Depo |
| İş yeri | plant_id | inventory_counts.plant_id | integer | Hayır | Evet | İş yeri |
| Sayım tarihi | count_date | inventory_counts.count_date | date | Hayır | Hayır | Sayım tarihi |
| Açıklama | description | inventory_counts.description | text | Hayır | Evet | Açıklama |
| Stok | item_id | inventory_count_lines.item_id | integer | Hayır | Hayır | Stok |
| Sistem | system_quantity | inventory_count_lines.system_quantity | numeric | Hayır | Hayır | Sistem |
| Sayılan | counted_quantity | inventory_count_lines.counted_quantity | numeric | Hayır | Hayır | Sayılan |
| Fark | variance_quantity | inventory_count_lines.variance_quantity | numeric | Hayır | Evet | Fark |
| Yön | direction_label | inventory_counts.direction_label | text | Hayır | — | Yön |
| Parti (Lot) | lot_id | inventory_count_lines.lot_id | integer | Hayır | Evet | Parti (Lot) |
| Raf/Göz | bin_id | inventory_count_lines.bin_id | integer | Hayır | Evet | Depo raf / göz kaydı (warehouse_bins) |
| Birim | uom_code | inventory_count_lines.uom_code | character varying | Hayır | Evet | Baz ölçü birimi kodu |
| Raf kodu | bin_code | inventory_count_lines.bin_code | character varying | Hayır | Evet | Raf kodu |

## 7. Depo Stok Bağları

Ekran: `stok-depo`. İlişkili tablolar: item_warehouses.

### İş kuralları

Stok bir depoya bağlı değilse o depoda giriş, çıkış, transfer ve üretim tüketimi yapılamaz (STOK_DEPO_YOK).

### Düğmeler

| Düğme |
| --- |
| Kaydet |
| Kaydet kapat |
| Kaydet yeni |
| İncele |
| Düzenle |

### Alan sözlüğü

| Alan | Anahtar | Tablo.kolon | Tip | Zorunlu | DB NULL | Açıklama |
| --- | --- | --- | --- | --- | --- | --- |
| Stok | item_code | item_warehouses.item_code | text | Hayır | — | Stok |
| Depo | warehouse_code | item_warehouses.warehouse_code | text | Hayır | — | Depo |
| İş yeri | plant_code | item_warehouses.plant_code | text | Hayır | — | İş yeri |
| Stok | item_code | item_warehouses.item_code | text | Hayır | — | Stok |
| Stok adı | item_name | item_warehouses.item_name | text | Hayır | — | Stok adı |
| Depo | warehouse_code | item_warehouses.warehouse_code | text | Hayır | — | Depo |
| Depo adı | warehouse_name | item_warehouses.warehouse_name | text | Hayır | — | Depo adı |
| İş yeri | plant_code | item_warehouses.plant_code | text | Hayır | — | İş yeri |
| Aktif | is_active | item_warehouses.is_active | boolean | Hayır | Hayır | Aktif |
| Stok | item_id | item_warehouses.item_id | integer | Evet | Hayır | Stok |
| Depo | warehouse_id | item_warehouses.warehouse_id | integer | Evet | Hayır | Depo |
| İş yeri | plant_id | item_warehouses.plant_id | integer | Hayır | Evet | İş yeri |
| Varsayılan giriş | is_default_receipt | item_warehouses.is_default_receipt | Evet/Hayır | Hayır | Hayır | Varsayılan giriş |
| Varsayılan çıkış | is_default_issue | item_warehouses.is_default_issue | Evet/Hayır | Hayır | Hayır | Varsayılan çıkış |
| Aktif | is_active | item_warehouses.is_active | Evet/Hayır | Hayır | Hayır | Aktif |

## 8. Stok Partileri

Ekran: `stok-partileri`. İlişkili tablolar: item_lots.

### İş kuralları

Parti çıkışında lot kaynağı FIFO veya manuel seçimdir.

### Düğmeler

| Düğme |
| --- |
| Kaydet |
| Kaydet kapat |
| Kaydet yeni |
| İncele |
| Düzenle |

### Alan sözlüğü

| Alan | Anahtar | Tablo.kolon | Tip | Zorunlu | DB NULL | Açıklama |
| --- | --- | --- | --- | --- | --- | --- |
| Parti no | lot_no | item_lots.lot_no | character varying | Hayır | Hayır | Parti no |
| Stok kodu | item_code | item_lots.item_code | text | Hayır | — | Stok kodu |
| Parti | lot_no | item_lots.lot_no | character varying | Hayır | Hayır | Parti |
| Stok | item_code | item_lots.item_code | text | Hayır | — | Stok |
| Ad | item_name | item_lots.item_name | text | Hayır | — | Ad |
| Politika | lot_policy | item_lots.lot_policy | Takipsiz / IstegeBagli / Zorunlu | Hayır | — | Parti politikası: Takipsiz / IstegeBagli / Zorunlu |
| Aktif | is_active | item_lots.is_active | boolean | Hayır | Hayır | Aktif |
| Parti no | lot_no | item_lots.lot_no | character varying | Hayır | Hayır | Parti no |
| Stok | item_id | item_lots.item_id | integer | Evet | Hayır | Stok |
| Üretim tarihi | production_date | item_lots.production_date | date | Hayır | Evet | Üretim tarihi |
| SKT | expiry_date | item_lots.expiry_date | date | Hayır | Evet | Rezervasyonun son geçerlilik zamanı |
| Açıklama | description | item_lots.description | text | Hayır | Evet | Açıklama |
| Aktif | is_active | item_lots.is_active | Evet/Hayır | Hayır | Hayır | Aktif |

## 9. Stok Serileri

Ekran: `stok-serileri`. İlişkili tablolar: item_serials.

### İş kuralları

Seri statüleri Depoda, SevkEdildi, Hurda ve Serviste değerleridir.

### Düğmeler

| Düğme |
| --- |
| Kaydet |
| Kaydet kapat |
| Kaydet yeni |
| İncele |
| Düzenle |

### Alan sözlüğü

| Alan | Anahtar | Tablo.kolon | Tip | Zorunlu | DB NULL | Açıklama |
| --- | --- | --- | --- | --- | --- | --- |
| Seri no | serial_no | item_serials.serial_no | character varying | Hayır | Hayır | Seri no |
| Stok | item_code | item_serials.item_code | text | Hayır | — | Stok |
| Durum | status | item_serials.status | character varying | Hayır | Hayır | Seri statüsü: Depoda, SevkEdildi, Hurda, Serviste |
| Seri | serial_no | item_serials.serial_no | character varying | Hayır | Hayır | Seri |
| Stok | item_code | item_serials.item_code | text | Hayır | — | Stok |
| Ad | item_name | item_serials.item_name | text | Hayır | — | Ad |
| Depo | warehouse_code | item_serials.warehouse_code | text | Hayır | — | Depo |
| Parti | lot_no | item_serials.lot_no | text | Hayır | — | Parti |
| Durum | status | item_serials.status | character varying | Hayır | Hayır | Seri statüsü: Depoda, SevkEdildi, Hurda, Serviste |
| Seri no | serial_no | item_serials.serial_no | character varying | Hayır | Hayır | Seri no |
| Stok | item_id | item_serials.item_id | integer | Evet | Hayır | Stok |
| Depo | warehouse_id | item_serials.warehouse_id | integer | Hayır | Evet | Depo |
| Parti (Lot) | lot_id | item_serials.lot_id | integer | Hayır | Evet | Parti (Lot) |
| Durum | status | item_serials.status | Depoda, SevkEdildi, Hurda, Serviste | Hayır | Hayır | Seri statüsü: Depoda, SevkEdildi, Hurda, Serviste |

## 10. Stok Rezervasyonları

Ekran: `stok-rezervasyonlari`. İlişkili tablolar: item_reservations, stock_balances.

### İş kuralları

Açık rezervasyonun expiry_date değeri geçince durum SuresiDoldu olur ve rezerve miktar serbest kalır.

### Düğmeler

| Düğme |
| --- |
| Kaydet |
| Kaydet kapat |
| Kaydet yeni |
| İncele |
| Düzenle |
| İptal Et |

### Alan sözlüğü

| Alan | Anahtar | Tablo.kolon | Tip | Zorunlu | DB NULL | Açıklama |
| --- | --- | --- | --- | --- | --- | --- |
| Rezervasyon | reservation_no | item_reservations.reservation_no | character varying | Hayır | Hayır | Rezervasyon |
| Stok | item_code | item_reservations.item_code | text | Hayır | — | Stok |
| Sipariş | order_no | item_reservations.order_no | text | Hayır | — | Sipariş |
| Depo | warehouse_code | item_reservations.warehouse_code | text | Hayır | — | Depo |
| Durum | status | item_reservations.status | Aktif, Tuketildi, Iptal, SuresiDoldu | Hayır | Hayır | Durum |
| No | reservation_no | item_reservations.reservation_no | character varying | Hayır | Hayır | No |
| Sipariş | order_no | item_reservations.order_no | text | Hayır | — | Sipariş |
| Stok | item_code | item_reservations.item_code | text | Hayır | — | Stok |
| Ad | item_name | item_reservations.item_name | text | Hayır | — | Ad |
| Depo | warehouse_code | item_reservations.warehouse_code | text | Hayır | — | Depo |
| Miktar | quantity | item_reservations.quantity | numeric | Hayır | Hayır | Miktar |
| Kalan | remaining_quantity | item_reservations.remaining_quantity | numeric | Hayır | Hayır | Kalan |
| Durum | status | item_reservations.status | character varying | Hayır | Hayır | Durum |
| Kayıt | created_at | item_reservations.created_at | timestamp without time zone | Hayır | Hayır | Kayıt |
| Satış siparişi | sales_order_id | item_reservations.sales_order_id | integer | Evet | Evet | Satış siparişi |
| Varsayılan depo | warehouse_id | item_reservations.warehouse_id | integer | Evet | Evet | Varsayılan depo |
| Açıklama | description | item_reservations.description | text | Hayır | Evet | Rezervasyon açıklaması (item_reservations.description) |
| Stok | item_id | item_reservations.item_id | integer | Evet | Hayır | Stok |
| Sip. satır | sales_order_line_id | item_reservations.sales_order_line_id | integer | Hayır | Evet | Sip. satır |
| Sipariş miktar | siparis_miktar | item_reservations.siparis_miktar | numeric | Hayır | — | Sipariş miktar |
| Mevcut rezerve | mevcut_rezerve | item_reservations.mevcut_rezerve | numeric | Hayır | — | Mevcut rezerve |
| Kalan (max) | kalan_rezerve | item_reservations.kalan_rezerve | numeric | Hayır | — | Kalan (max) |
| Rezerve miktar | quantity | item_reservations.quantity | numeric | Evet | Hayır | Rezerve miktar |
| Parti (Lot) | lot_id | item_reservations.lot_id | integer | Hayır | Evet | Parti (Lot) |
| Son geçerlilik | expiry_date | item_reservations.expiry_date | timestamp with time zone | Hayır | Evet | Rezervasyonun son geçerlilik zamanı |
| Depo | warehouse_id | item_reservations.warehouse_id | integer | Evet | Evet | Depo |
| Birim | uom_code | item_reservations.uom_code | character varying | Hayır | Evet | Baz ölçü birimi kodu |

## 11. Stok İkame

Ekran: `stok-ikame`. İlişkili tablolar: item_substitutes.

### İş kuralları

conversion_factor ikame miktarını kaynak birime çevirir. is_bidirectional iki yönlü kullanımı açar.

### Düğmeler

| Düğme |
| --- |
| Kaydet |
| Kaydet kapat |
| Kaydet yeni |
| İncele |
| Düzenle |

### Alan sözlüğü

| Alan | Anahtar | Tablo.kolon | Tip | Zorunlu | DB NULL | Açıklama |
| --- | --- | --- | --- | --- | --- | --- |
| Stok | item_code | item_substitutes.item_code | text | Hayır | — | Stok |
| İkame | ikame_stok_kodu | item_substitutes.ikame_stok_kodu | text | Hayır | — | İkame |
| Stok | item_code | item_substitutes.item_code | text | Hayır | — | Stok |
| Ad | item_name | item_substitutes.item_name | text | Hayır | — | Ad |
| İkame | ikame_stok_kodu | item_substitutes.ikame_stok_kodu | text | Hayır | — | İkame |
| İkame ad | ikame_stok_adi | item_substitutes.ikame_stok_adi | text | Hayır | — | İkame ad |
| Öncelik | priority | item_substitutes.priority | integer | Hayır | Evet | Öncelik |
| Katsayı | conversion_factor | item_substitutes.conversion_factor | numeric | Hayır | Hayır | İkame veya birim dönüşüm katsayısı |
| Çift yönlü | is_bidirectional | item_substitutes.is_bidirectional | boolean | Hayır | Hayır | İkamenin iki yönde kullanılıp kullanılmayacağı |
| Stok | item_id | item_substitutes.item_id | integer | Evet | Hayır | Stok |
| İkame stok | substitute_item_id | item_substitutes.substitute_item_id | integer | Evet | Hayır | İkame stok |
| Öncelik | priority | item_substitutes.priority | integer | Hayır | Evet | Öncelik |
| Dönüşüm katsayısı | conversion_factor | item_substitutes.conversion_factor | numeric | Hayır | Hayır | İkame veya birim dönüşüm katsayısı |
| Çift yönlü ikame | is_bidirectional | item_substitutes.is_bidirectional | Evet/Hayır | Hayır | Hayır | İkamenin iki yönde kullanılıp kullanılmayacağı |
| Açıklama | description | item_substitutes.description | text | Hayır | Evet | Açıklama |

## 12. Hareket Kodları

Ekran: `hareket-kodlari`. İlişkili tablolar: movement_codes.

### İş kuralları

DUZ-01 ve SAY-01 çift yönlüdür. company_id boşsa kod tüm firmalar için geçerlidir.

### Düğmeler

| Düğme |
| --- |
| Kaydet |
| Kaydet kapat |
| Kaydet yeni |
| İncele |
| Düzenle |

### Alan sözlüğü

| Alan | Anahtar | Tablo.kolon | Tip | Zorunlu | DB NULL | Açıklama |
| --- | --- | --- | --- | --- | --- | --- |
| Belge tipi | document_type | movement_codes.document_type | character varying | Hayır | Hayır | Belge tipi |
| Hareket kodu | movement_code | movement_codes.movement_code | character varying | Hayır | Hayır | Hareket kodu |
| Hareket adı | movement_name | movement_codes.movement_name | character varying | Hayır | Hayır | Hareket adı |
| Yön | direction | movement_codes.direction | Giris, Cikis, Transfer, Bilgi | Hayır | Hayır | Yön |
| Stok etkisi | affects_stock | movement_codes.affects_stock | boolean | Hayır | Hayır | Stok etkisi |
| Kod | movement_code | movement_codes.movement_code | character varying | Hayır | Hayır | Kod |
| Ad | movement_name | movement_codes.movement_name | character varying | Hayır | Hayır | Ad |
| Belge tipi | document_type | movement_codes.document_type | character varying | Hayır | Hayır | Belge tipi |
| Yön | direction | movement_codes.direction | character varying | Hayır | Hayır | Yön |
| Stok | affects_stock | movement_codes.affects_stock | boolean | Hayır | Hayır | Stok |
| GKK | create_incoming_qc_order | movement_codes.create_incoming_qc_order | boolean | Hayır | Hayır | Bu hareket koduyla yapılan işlemlerde giriş kalite emri oluşturur |
| CKK | create_outgoing_qc_order | movement_codes.create_outgoing_qc_order | boolean | Hayır | Hayır | Bu hareket koduyla yapılan işlemlerde çıkış kalite emri oluşturur |
| Aktif | is_active | movement_codes.is_active | boolean | Hayır | Hayır | Aktif |
| Hareket kodu | movement_code | movement_codes.movement_code | character varying | Evet | Hayır | Hareket kodu |
| Hareket adı | movement_name | movement_codes.movement_name | character varying | Evet | Hayır | Hareket adı |
| Belge tipi | document_type | movement_codes.document_type | character varying | Evet | Hayır | Belge tipi |
| Yön | direction | movement_codes.direction | Giris, Cikis, Transfer, Bilgi | Evet | Hayır | Yön |
| Stok etkisi | affects_stock | movement_codes.affects_stock | Evet/Hayır | Hayır | Hayır | Stok etkisi |
| Cari zorunlu | partner_required | movement_codes.partner_required | Evet/Hayır | Hayır | Hayır | Cari zorunlu |
| Depo zorunlu | warehouse_required | movement_codes.warehouse_required | Evet/Hayır | Hayır | Hayır | Depo zorunlu |
| Eksi bakiye izin | allow_negative_balance | movement_codes.allow_negative_balance | Evet/Hayır | Hayır | Hayır | Eksi bakiye izin |
| Muhasebe hesap kodu | gl_account_code | movement_codes.gl_account_code | character varying | Hayır | Evet | Muhasebe hesap kodu |
| Açıklama | description | movement_codes.description | text | Hayır | Evet | Açıklama |
| Giriş kalite emri oluşsun | create_incoming_qc_order | movement_codes.create_incoming_qc_order | Evet/Hayır | Hayır | Hayır | Bu hareket koduyla yapılan işlemlerde giriş kalite emri oluşturur |
| Çıkış kalite emri oluşsun | create_outgoing_qc_order | movement_codes.create_outgoing_qc_order | Evet/Hayır | Hayır | Hayır | Bu hareket koduyla yapılan işlemlerde çıkış kalite emri oluşturur |
| Aktif | is_active | movement_codes.is_active | Evet/Hayır | Hayır | Hayır | Aktif |

## 13. Depolar

Ekran: `warehouses`. İlişkili tablolar: warehouses, warehouse_bins.

### İş kuralları

allow_negative_stock kapalı depolarda negatif bakiye reddedilir.

### Düğmeler

| Düğme |
| --- |
| Kaydet |
| Kaydet kapat |
| Kaydet yeni |
| İncele |
| Düzenle |

### Alan sözlüğü

| Alan | Anahtar | Tablo.kolon | Tip | Zorunlu | DB NULL | Açıklama |
| --- | --- | --- | --- | --- | --- | --- |
| Firma | company_code | warehouses.company_code | text | Hayır | — | Firma |
| İş yeri | plant_code | warehouses.plant_code | text | Hayır | — | İş yeri |
| Depo kodu | warehouse_code | warehouses.warehouse_code | character varying | Hayır | Hayır | Depo kodu |
| Depo adı | warehouse_name | warehouses.warehouse_name | character varying | Hayır | Hayır | Depo adı |
| Firma | company_code | warehouses.company_code | text | Hayır | — | Firma |
| İş yeri | plant_code | warehouses.plant_code | text | Hayır | — | İş yeri |
| Kod | warehouse_code | warehouses.warehouse_code | character varying | Hayır | Hayır | Kod |
| Ad | warehouse_name | warehouses.warehouse_name | character varying | Hayır | Hayır | Ad |
| Varsayılan | is_default | warehouses.is_default | boolean | Hayır | Hayır | İş yerinin varsayılan deposu |
| Depo kodu | warehouse_code | warehouses.warehouse_code | character varying | Evet | Hayır | Depo kodu |
| Depo adı | warehouse_name | warehouses.warehouse_name | character varying | Evet | Hayır | Depo adı |
| İş yeri | plant_id | warehouses.plant_id | integer | Hayır | Hayır | İş yeri |
| Raf kodu | bin_code | warehouses.bin_code | character varying | Hayır | Evet | Raf kodu |
| Konum kodu | location_code | warehouses.location_code | character varying | Hayır | Evet | Konum kodu |
| Aktif | is_active | warehouses.is_active | Evet/Hayır | Hayır | Hayır | Aktif |
| Varsayılan | is_default | warehouses.is_default | Evet/Hayır | Hayır | Hayır | İş yerinin varsayılan deposu |

## 14. Ölçü Birimleri

Ekran: `olcu-birimleri`. İlişkili tablolar: units_of_measure.

### İş kuralları

Miktar kolonlarındaki uom_code değeri units_of_measure kaydına bağlıdır.

### Düğmeler

| Düğme |
| --- |
| Kaydet |
| Kaydet kapat |
| Kaydet yeni |
| İncele |
| Düzenle |

### Alan sözlüğü

| Alan | Anahtar | Tablo.kolon | Tip | Zorunlu | DB NULL | Açıklama |
| --- | --- | --- | --- | --- | --- | --- |
| Birim kodu | uom_code | units_of_measure.uom_code | character varying | Hayır | Hayır | Baz ölçü birimi kodu |
| Birim adı | uom_name | units_of_measure.uom_name | character varying | Hayır | Hayır | Birim adı |
| Kod | uom_code | units_of_measure.uom_code | character varying | Hayır | Hayır | Baz ölçü birimi kodu |
| Ad | uom_name | units_of_measure.uom_name | character varying | Hayır | Hayır | Ad |
| Birim kodu | uom_code | units_of_measure.uom_code | character varying | Evet | Hayır | Baz ölçü birimi kodu |
| Birim adı | uom_name | units_of_measure.uom_name | character varying | Evet | Hayır | Birim adı |
| Aktif | is_active | units_of_measure.is_active | Evet/Hayır | Hayır | Hayır | Aktif |

