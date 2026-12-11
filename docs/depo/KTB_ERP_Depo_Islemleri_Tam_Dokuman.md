# KTB ERP Depo İşlemleri

Bakiye = önceki bakiye + (miktar × yön). Toplam Σ satır miktarıdır. Akış: Mal kabul → GKK → Hammadde.

## 6. Depo işlemleri ekranları

### Depolar

Ekran kimliği: `warehouses`. Tablo: `warehouses`.


| Alan | Açıklama | Zorunlu |
| --- | --- | --- |
| Firma | Firma | Hayır |
| İş yeri | İş yeri | Hayır |
| Depo kodu | Depo kodu | Hayır |
| Depo adı | Depo adı | Hayır |
| Varsayılan | Varsayılan | Hayır |
| İş yeri | İş yeri | Evet |
| Depo rolü | Depo rolü | Hayır |
| Fasoncu cari | Fasoncu cari | Hayır |
| Raf kodu | Raf kodu | Hayır |
| Konum kodu | Konum kodu | Hayır |
| Aktif | Aktif | Hayır |

| Kolon | Tip | NULL |
| --- | --- | --- |
| id | integer | NO |
| plant_id | integer | NO |
| warehouse_code | character varying | NO |
| warehouse_name | character varying | NO |
| is_active | boolean | NO |
| created_at | timestamp with time zone | NO |
| is_default | boolean | NO |
| bin_code | character varying | YES |
| location_code | character varying | YES |
| warehouse_role | character varying | NO |
| partner_id | integer | YES |
| allow_negative_stock | boolean | NO |
| company_id | integer | NO |

| Kısıt | Tanım |
| --- | --- |
| warehouses_company_id_fkey | FOREIGN KEY (company_id) REFERENCES companies(id) |
| warehouses_partner_id_fkey | FOREIGN KEY (partner_id) REFERENCES partners(id) |
| warehouses_pkey | PRIMARY KEY (id) |
| warehouses_plant_id_fkey | FOREIGN KEY (plant_id) REFERENCES plants(id) |
| warehouses_plant_id_warehouse_code_key | UNIQUE (plant_id, warehouse_code) |
| warehouses_warehouse_role_check | CHECK (((warehouse_role)::text = ANY (ARRAY['Normal'::text, 'Giris'::text, 'GKK'::text, 'CKK'::text, 'Hammadde'::text, 'Mamul'::text, 'YariMamul'::text, 'Bloke'::text, 'FasonEmanet'::text]))) |

### Transfer Emirleri

Ekran kimliği: `transfer-emirleri`. Tablo: `transfer_orders`.


| Alan | Açıklama | Zorunlu |
| --- | --- | --- |
| Emir no | Belge numarası; numaratör serisinden üretilir | Hayır |
| Durum | Durum | Hayır |
| Kaynak | Kaynak | Hayır |
| Hedef | Hedef | Hayır |
| Talep | Talep | Hayır |
| Kaynak depo | Kaynak depo | Evet |
| Hedef depo | Hedef depo | Evet |
| İş yeri | İş yeri | Hayır |
| Planlanan | Planlanan | Hayır |
| Stok | Stok | Evet |
| Miktar | Miktar | Evet |
| Birim | Birim | Hayır |
| Parti (Lot) | Parti (Lot) | Hayır |
| Kaynak raf/göz | Kaynak raf/göz | Hayır |
| Hedef raf/göz | Hedef raf/göz | Hayır |
| Açıklama | Açıklama | Hayır |

| Kolon | Tip | NULL |
| --- | --- | --- |
| id | integer | NO |
| order_no | character varying | NO |
| company_id | integer | NO |
| plant_id | integer | YES |
| source_warehouse_id | integer | NO |
| target_warehouse_id | integer | NO |
| status | character varying | NO |
| requisition_date | date | NO |
| planned_date | date | YES |
| approved_at | timestamp without time zone | YES |
| approved_by | character varying | YES |
| source_movement_id | integer | YES |
| target_movement_id | integer | YES |
| description | text | YES |
| created_by | character varying | YES |
| created_at | timestamp with time zone | NO |

| Kısıt | Tanım |
| --- | --- |
| transfer_orders_company_id_fkey | FOREIGN KEY (company_id) REFERENCES companies(id) |
| transfer_orders_order_no_key | UNIQUE (order_no) |
| transfer_orders_pkey | PRIMARY KEY (id) |
| transfer_orders_plant_id_fkey | FOREIGN KEY (plant_id) REFERENCES plants(id) |
| transfer_orders_source_warehouse_id_fkey | FOREIGN KEY (source_warehouse_id) REFERENCES warehouses(id) |
| transfer_orders_source_warehouse_id_target_warehouse_id_check | CHECK ((source_warehouse_id <> target_warehouse_id)) |
| transfer_orders_status_check | CHECK (((status)::text = ANY (ARRAY['Taslak'::text, 'OnayBekliyor'::text, 'Onayli'::text, 'Tamamlandi'::text, 'Iptal'::text]))) |
| transfer_orders_target_warehouse_id_fkey | FOREIGN KEY (target_warehouse_id) REFERENCES warehouses(id) |

### Sayım Belgeleri

Ekran kimliği: `sayim-belgeleri`. Tablo: `inventory_counts`.

![Sayım Belgeleri ekran görüntüsü](sayim-belgeleri.png)

| Alan | Açıklama | Zorunlu |
| --- | --- | --- |
| Belge no | Belge numarası; numaratör serisinden üretilir | Hayır |
| Durum | Durum | Hayır |
| Depo | Depo | Hayır |
| Tarih | Tarih | Hayır |
| Depo | Depo | Evet |
| İş yeri | İş yeri | Hayır |
| Açıklama | Açıklama | Hayır |
| Stok | Stok | Hayır |
| Sistem | Sistem | Hayır |
| Sayılan | Sayılan | Hayır |
| Fark | Fark | Hayır |
| Yön | Yön | Hayır |
| Parti (Lot) | Parti (Lot) | Hayır |
| Raf/Göz | Raf/Göz | Hayır |
| Birim | Birim | Hayır |
| Raf kodu | Raf kodu | Hayır |

| Kolon | Tip | NULL |
| --- | --- | --- |
| id | integer | NO |
| document_no | character varying | NO |
| company_id | integer | YES |
| plant_id | integer | YES |
| warehouse_id | integer | NO |
| status | character varying | NO |
| count_date | date | NO |
| approved_at | timestamp without time zone | YES |
| approved_by | character varying | YES |
| movement_id | integer | YES |
| description | text | YES |
| created_by | character varying | YES |
| created_at | timestamp with time zone | NO |

| Kısıt | Tanım |
| --- | --- |
| inventory_counts_company_id_fkey | FOREIGN KEY (company_id) REFERENCES companies(id) |
| inventory_counts_document_no_key | UNIQUE (document_no) |
| inventory_counts_movement_id_fkey | FOREIGN KEY (movement_id) REFERENCES stock_movements(id) |
| inventory_counts_pkey | PRIMARY KEY (id) |
| inventory_counts_plant_id_fkey | FOREIGN KEY (plant_id) REFERENCES plants(id) |
| inventory_counts_status_check | CHECK (((status)::text = ANY ((ARRAY['Taslak'::character varying, 'Onayli'::character varying, 'Iptal'::character varying])::text[]))) |
| inventory_counts_warehouse_id_fkey | FOREIGN KEY (warehouse_id) REFERENCES warehouses(id) |

### Depo Stok Bağları

Ekran kimliği: `stok-depo`. Tablo: `item_warehouses`.

![Depo Stok Bağları ekran görüntüsü](stok-depo.png)

| Alan | Açıklama | Zorunlu |
| --- | --- | --- |
| Stok | Stok kartı kodu | Hayır |
| Depo | Depo | Hayır |
| İş yeri | İş yeri | Hayır |
| Stok adı | Stok adı | Hayır |
| Depo adı | Depo adı | Hayır |
| Aktif | Aktif | Hayır |
| Stok | Stok | Evet |
| Depo | Depo | Evet |
| İş yeri | İş yeri | Hayır |
| Varsayılan giriş | Varsayılan giriş | Hayır |
| Varsayılan çıkış | Varsayılan çıkış | Hayır |

| Kolon | Tip | NULL |
| --- | --- | --- |
| id | integer | NO |
| item_id | integer | NO |
| warehouse_id | integer | NO |
| plant_id | integer | YES |
| is_active | boolean | NO |
| created_at | timestamp with time zone | NO |
| is_default_receipt | boolean | NO |
| is_default_issue | boolean | NO |

| Kısıt | Tanım |
| --- | --- |
| item_warehouses_item_id_fkey | FOREIGN KEY (item_id) REFERENCES items(id) ON DELETE CASCADE |
| item_warehouses_item_id_warehouse_id_key | UNIQUE (item_id, warehouse_id) |
| item_warehouses_pkey | PRIMARY KEY (id) |
| item_warehouses_plant_id_fkey | FOREIGN KEY (plant_id) REFERENCES plants(id) |
| item_warehouses_warehouse_id_fkey | FOREIGN KEY (warehouse_id) REFERENCES warehouses(id) |

### Mal Kabuller

Ekran kimliği: `mal-kabuller`. Tablo: `goods_receipts`.


| Alan | Açıklama | Zorunlu |
| --- | --- | --- |
| Kabul no | Belge numarası; numaratör serisinden üretilir | Hayır |
| Sipariş no | Belge numarası; numaratör serisinden üretilir | Hayır |
| Depo | Depo | Hayır |
| Ted. irsaliye | Ted. irsaliye | Hayır |
| Tarih | Tarih | Hayır |
| Durum | Durum | Hayır |
| Kabul eden | Kabul eden | Hayır |
| GKK | GKK | Hayır |
| Satınalma siparişi | Satınalma siparişi | Evet |
| Tedarikçi irsaliyesi | Tedarikçi irsaliyesi | Hayır |
| Giriş depo | Giriş depo | Evet |
| İrsaliye tarihi | İrsaliye tarihi | Hayır |
| Tedarikçi fatura no (opsiyonel) | Tedarikçi fatura no (opsiyonel) | Hayır |
| Açıklama | Açıklama | Hayır |
| Dahili not | Dahili not | Hayır |
| Stok | Stok | Evet |
| Miktar | Miktar | Evet |
| Kabul edilen | Kabul edilen | Hayır |
| Reddedilen | Reddedilen | Hayır |
| Birim | Birim | Hayır |
| Birim fiyat | Birim fiyat | Hayır |
| Parti no | Parti no | Hayır |
| Seri no | Seri no | Hayır |
| Statü | Statü | Hayır |
| Raf | Raf | Hayır |
| SKT | SKT | Hayır |
| Açıklama | Açıklama | Hayır |

| Kolon | Tip | NULL |
| --- | --- | --- |
| id | integer | NO |
| receipt_no | character varying | NO |
| purchase_order_id | integer | NO |
| warehouse_id | integer | NO |
| receipt_date | date | NO |
| item_movement_id | integer | YES |
| created_at | timestamp with time zone | NO |
| status | character varying | NO |
| vendor_delivery_note_no | character varying | YES |
| delivery_date | date | YES |
| vendor_invoice_no | character varying | YES |
| company_id | integer | NO |
| plant_id | integer | YES |
| movement_code_id | integer | YES |
| received_by | character varying | YES |
| description | text | YES |
| internal_note | text | YES |
| incoming_qc_required | boolean | NO |
| updated_at | timestamp with time zone | YES |
| source_document_type | character varying | YES |
| source_document_id | integer | YES |
| vendor_delivery_note_id | integer | YES |

| Kısıt | Tanım |
| --- | --- |
| goods_receipts_company_id_fkey | FOREIGN KEY (company_id) REFERENCES companies(id) |
| goods_receipts_item_movement_id_fkey | FOREIGN KEY (item_movement_id) REFERENCES stock_movements(id) |
| goods_receipts_movement_code_id_fkey | FOREIGN KEY (movement_code_id) REFERENCES movement_codes(id) |
| goods_receipts_pkey | PRIMARY KEY (id) |
| goods_receipts_plant_id_fkey | FOREIGN KEY (plant_id) REFERENCES plants(id) |
| goods_receipts_purchase_order_id_fkey | FOREIGN KEY (purchase_order_id) REFERENCES purchase_orders(id) |
| goods_receipts_receipt_no_key | UNIQUE (receipt_no) |
| goods_receipts_status_check | CHECK (((status)::text = ANY ((ARRAY['Taslak'::character varying, 'Onayli'::character varying, 'Kismi'::character varying, 'Iptal'::character varying, 'Kapali'::character varying])::text[]))) |
| goods_receipts_vendor_delivery_note_id_fkey | FOREIGN KEY (vendor_delivery_note_id) REFERENCES vendor_delivery_notes(id) |
| goods_receipts_warehouse_id_fkey | FOREIGN KEY (warehouse_id) REFERENCES warehouses(id) |

### GKK Emirleri

Ekran kimliği: `kk-emirleri-gkk`. Tablo: `qc_orders`.


| Alan | Açıklama | Zorunlu |
| --- | --- | --- |

| Kolon | Tip | NULL |
| --- | --- | --- |
| id | integer | NO |
| order_no | character varying | NO |
| direction | character varying | NO |
| item_id | integer | NO |
| lot_id | integer | YES |
| warehouse_id | integer | NO |
| target_warehouse_id | integer | YES |
| plan_id | integer | YES |
| quantity | numeric | NO |
| accepted_quantity | numeric | NO |
| rejected_quantity | numeric | NO |
| sample_quantity | numeric | YES |
| status | character varying | NO |
| source_type | character varying | YES |
| source_id | integer | YES |
| item_movement_id | integer | YES |
| transfer_movement_id | integer | YES |
| approved_by_user_id | integer | YES |
| approved_at | timestamp without time zone | YES |
| description | text | YES |
| created_at | timestamp with time zone | NO |
| company_id | integer | NO |
| project_code | character varying | YES |
| plant_id | integer | YES |

| Kısıt | Tanım |
| --- | --- |
| qc_orders_approved_by_user_id_fkey | FOREIGN KEY (approved_by_user_id) REFERENCES users(id) |
| qc_orders_company_id_fkey | FOREIGN KEY (company_id) REFERENCES companies(id) |
| qc_orders_direction_check | CHECK (((direction)::text = ANY ((ARRAY['GKK'::character varying, 'CKK'::character varying])::text[]))) |
| qc_orders_item_id_fkey | FOREIGN KEY (item_id) REFERENCES items(id) |
| qc_orders_item_movement_id_fkey | FOREIGN KEY (item_movement_id) REFERENCES stock_movements(id) |
| qc_orders_lot_id_fkey | FOREIGN KEY (lot_id) REFERENCES item_lots(id) |
| qc_orders_order_no_key | UNIQUE (order_no) |
| qc_orders_pkey | PRIMARY KEY (id) |
| qc_orders_plan_id_fkey | FOREIGN KEY (plan_id) REFERENCES qc_control_plans(id) |
| qc_orders_plant_id_fkey | FOREIGN KEY (plant_id) REFERENCES plants(id) |
| qc_orders_status_check | CHECK (((status)::text = ANY ((ARRAY['Acik'::character varying, 'Kaydedildi'::character varying, 'Onayli'::character varying, 'Red'::character varying, 'Kismi'::character varying, 'Iptal'::character varying])::text[]))) |
| qc_orders_target_warehouse_id_fkey | FOREIGN KEY (target_warehouse_id) REFERENCES warehouses(id) |
| qc_orders_transfer_movement_id_fkey | FOREIGN KEY (transfer_movement_id) REFERENCES stock_movements(id) |
| qc_orders_warehouse_id_fkey | FOREIGN KEY (warehouse_id) REFERENCES warehouses(id) |

### Sevk Emirleri

Ekran kimliği: `sevk-emirleri`. Tablo: `shipment_orders`.


| Alan | Açıklama | Zorunlu |
| --- | --- | --- |
| Sevk no | Belge numarası; numaratör serisinden üretilir | Hayır |
| Sipariş | Belge numarası; numaratör serisinden üretilir | Hayır |
| Durum | Durum | Hayır |
| Cari | Cari | Hayır |
| Depo | Depo | Hayır |
| Sevk tar. | Sevk tar. | Hayır |
| Plan | Plan | Hayır |
| Öncelik | Öncelik | Hayır |
| Taşıyıcı | Taşıyıcı | Hayır |
| Plaka | Plaka | Hayır |
| Satış siparişi | Satış siparişi | Evet |
| Depo | Depo | Evet |
| Firma | Firma | Hayır |
| İş yeri | İş yeri | Hayır |
| Proje | Proje | Hayır |
| Bölge | Bölge | Hayır |
| Sevk adresi | Sevk adresi | Hayır |
| İl | İl | Hayır |
| İlçe | İlçe | Hayır |
| Ülke | Ülke | Hayır |
| Posta kodu | Sevk adresinin posta kodu | Hayır |
| Taşıyıcı VKN | Taşıyıcı VKN | Hayır |
| Şoför | Şoför | Hayır |
| Şoför tel | Şoför tel | Hayır |
| Paket adet | Paket adet | Hayır |
| Brüt kg | Brüt kg | Hayır |
| Net kg | Net kg | Hayır |
| Hacim | Hacim | Hayır |
| Müşteri notu | Müşteri notu | Hayır |
| Dahili not | Dahili not | Hayır |
| Hareket kodu | Hareket kodu | Hayır |
| Stok | Stok | Evet |
| Açıklama | Açıklama | Hayır |
| Miktar | Miktar | Evet |
| Birim | Birim | Hayır |
| Parti | Parti | Hayır |
| Seri no | Seri no | Hayır |
| Raf | Raf | Hayır |
| Sevk edilen | Sevk edilen | Hayır |
| Bekleyen | Bekleyen | Hayır |

| Kolon | Tip | NULL |
| --- | --- | --- |
| id | integer | NO |
| shipment_no | character varying | NO |
| sales_order_id | integer | NO |
| partner_id | integer | NO |
| warehouse_id | integer | NO |
| ship_date | date | NO |
| ship_to_address | text | YES |
| ship_city | character varying | YES |
| ship_district | character varying | YES |
| ship_country | character varying | YES |
| ship_postal_code | character varying | YES |
| status | character varying | NO |
| movement_code_id | integer | YES |
| description | text | YES |
| created_at | timestamp with time zone | NO |
| source_document_type | character varying | YES |
| source_document_id | integer | YES |
| planned_ship_date | date | YES |
| priority | character varying | YES |
| carrier_title | character varying | YES |
| carrier_tax_id | character varying | YES |
| vehicle_plate | character varying | YES |
| driver_name | character varying | YES |
| driver_phone | character varying | YES |
| package_count | integer | YES |
| gross_weight | numeric | YES |
| net_weight | numeric | YES |
| volume | numeric | YES |
| created_by | character varying | YES |
| approved_by | character varying | YES |
| approved_at | timestamp without time zone | YES |
| internal_note | text | YES |
| updated_at | timestamp with time zone | YES |
| company_id | integer | NO |
| plant_id | integer | YES |

| Kısıt | Tanım |
| --- | --- |
| shipment_orders_company_id_fkey | FOREIGN KEY (company_id) REFERENCES companies(id) |
| shipment_orders_movement_code_id_fkey | FOREIGN KEY (movement_code_id) REFERENCES movement_codes(id) |
| shipment_orders_partner_id_fkey | FOREIGN KEY (partner_id) REFERENCES partners(id) |
| shipment_orders_pkey | PRIMARY KEY (id) |
| shipment_orders_plant_id_fkey | FOREIGN KEY (plant_id) REFERENCES plants(id) |
| shipment_orders_sales_order_id_fkey | FOREIGN KEY (sales_order_id) REFERENCES sales_orders(id) |
| shipment_orders_shipment_no_key | UNIQUE (shipment_no) |
| shipment_orders_status_check | CHECK (((status)::text = ANY ((ARRAY['Taslak'::character varying, 'Onayli'::character varying, 'IrsaliyeDonustu'::character varying, 'Iptal'::character varying, 'Kapali'::character varying])::text[]))) |
| shipment_orders_warehouse_id_fkey | FOREIGN KEY (warehouse_id) REFERENCES warehouses(id) |

### Satış İrsaliyeleri

Ekran kimliği: `irsaliye-yonetimi`. Tablo: `delivery_notes`.


| Alan | Açıklama | Zorunlu |
| --- | --- | --- |
| İrsaliye no | Belge numarası; numaratör serisinden üretilir | Hayır |
| Cari | Cari | Hayır |
| Durum | Durum | Hayır |
| e-Belge | e-Belge | Hayır |
| Depo | Depo | Hayır |
| İrs. tar. | İrs. tar. | Hayır |
| Fiili sevk | Fiili sevk | Hayır |
| Plaka | Plaka | Hayır |
| Mal | Mal | Hayır |
| Genel | Genel | Hayır |
| Fatura | Fatura | Hayır |
| İş yeri | İş yeri | Hayır |
| Hareket kodu | Hareket kodu | Hayır |
| Belge saati | Belge saati | Hayır |
| Seri | Seri | Hayır |
| Sıra | Sıra | Hayır |
| GİB no | GİB no | Hayır |
| Cari | Cari | Evet |
| Depo | Depo | Evet |
| Sipariş | Sipariş | Hayır |
| Sevk emri | Sevk emri | Hayır |
| Para birimi | Para birimi | Hayır |
| Kur | Kur | Hayır |
| Kur tipi | Kur tipi | Hayır |
| Kur seçeneği | Kur seçeneği | Hayır |
| Fiili sevk saati | Fiili sevk saati | Hayır |
| Vade tarihi | Vade tarihi | Hayır |
| Vade gün | Vade gün | Hayır |
| Ödeme planı | Ödeme planı | Hayır |
| Ödeme şekli | Ödeme şekli | Hayır |
| Teslim şekli | Teslim şekli kodu | Hayır |
| Nakliye şirketi | Nakliye şirketi | Hayır |
| Nakliyeci | Nakliyeci | Hayır |
| Satış temsilcisi | Satış temsilcisi | Hayır |
| Proje | Proje | Hayır |
| Bölge | Bölge | Hayır |
| Yazdırıldı | Yazdırıldı | Hayır |
| Çıktı yerel PB | Çıktı yerel PB | Hayır |
| Açıklama 1 | Açıklama 1 | Hayır |
| Açıklama 2 | Açıklama 2 | Hayır |
| Açıklama 3 | Açıklama 3 | Hayır |
| İrs. altı iskonto | İrs. altı iskonto | Hayır |
| Müşteri notu | Müşteri notu | Hayır |
| Dahili not | Dahili not | Hayır |
| Tip | Tip | Hayır |
| Stok | Stok | Evet |
| Birim | Birim | Hayır |
| Miktar | Miktar | Evet |
| Açıklama | Açıklama | Hayır |
| Açıklama 2 | Açıklama 2 | Hayır |
| Açıklama 3 | Açıklama 3 | Hayır |
| Fiyat listesi | Fiyat listesi | Hayır |
| Birim fiyat | Birim fiyat | Hayır |
| Yerel br.fiyat | Yerel br.fiyat | Hayır |
| İsk1 % | İsk1 % | Hayır |
| İsk2 % | İsk2 % | Hayır |
| İsk3 % | İsk3 % | Hayır |
| KDV durumu | KDV hesaplama biçimi: Haric veya Dahil | Hayır |
| KDV kodu | KDV kodu | Hayır |
| KDV % | KDV % | Hayır |
| Tevkifat kodu | Tevkifat kodu | Hayır |
| Tevkifat % | Tevkifat % | Hayır |
| ÖTV kodu | ÖTV kodu | Hayır |
| ÖTV % | ÖTV % | Hayır |
| Bandrol % | Bandrol % | Hayır |
| Vergi şeması | Vergi şeması | Hayır |
| Müş. ref | Müş. ref | Hayır |
| Parti (lot_no) | Parti (lot_no) | Hayır |
| Seri (serial_no) | Seri (serial_no) | Hayır |
| Raf (bin_code) | Raf (bin_code) | Hayır |
| Sip. satır id | Sip. satır id | Hayır |
| Sipariş no | Belge numarası; numaratör serisinden üretilir | Hayır |
| Fatura edilen | Fatura edilen | Hayır |
| Tutar | Tutar | Hayır |
| Statü | Statü | Hayır |
| Sevk cari | Sevk cari | Hayır |
| Sevk adres tipi | Sevk adres tipi | Hayır |
| Sevk ad | Sevk ad | Hayır |
| Sevk soyad | Sevk soyad | Hayır |
| Sevk adres 1 | Sevk adres 1 | Hayır |
| Sevk adres 2 | Sevk adres 2 | Hayır |
| Sevk adres 3 | Sevk adres 3 | Hayır |
| Sevk ülke | Sevk ülke | Hayır |
| Sevk il | Sevk il | Hayır |
| Sevk ilçe | Sevk ilçe | Hayır |
| Sevk posta kodu | Sevk adresinin posta kodu | Hayır |
| Sevk tel 1 | Sevk tel 1 | Hayır |
| Sevk tel 2 | Sevk tel 2 | Hayır |
| Gümrük | Gümrük | Hayır |
| Sevk adresi (özet) | Sevk adresi (özet) | Hayır |
| Tevkifat tutarı | Tevkifat tutarı | Hayır |
| Özel hareket tipi | Özel hareket tipi | Hayır |
| Fin. vade tarih | Fin. vade tarih | Hayır |
| Fin. vade gün | Fin. vade gün | Hayır |
| Stok tarihi | Stok tarihi | Hayır |
| Fatura adres 1 | Fatura adres 1 | Hayır |
| Fatura adres 2 | Fatura adres 2 | Hayır |
| Fatura adres 3 | Fatura adres 3 | Hayır |
| Fatura posta kodu | Fatura posta kodu | Hayır |
| Fatura ülke | Fatura ülke | Hayır |
| Fatura il | Fatura il | Hayır |
| Fatura ilçe | Fatura ilçe | Hayır |
| Sözleşme kodu | Sözleşme kodu | Hayır |
| Cari unvan | Cari unvan | Hayır |
| Cari unvan 2 | Cari unvan 2 | Hayır |
| Vergi dairesi | Vergi dairesi | Hayır |
| Vergi no | Vergi no | Hayır |
| e-İrsaliye tipi | e-İrsaliye tipi | Hayır |
| İrsaliye senaryosu | e-İrsaliye senaryosu: TEMELIRSALIYE veya TICARIIRSALIYE | Hayır |
| ETTN | ETTN | Hayır |
| Posta kutusu (alias) | Posta kutusu (alias) | Hayır |
| Matbu seri | Matbu seri | Hayır |
| Matbu sıra | Matbu sıra | Hayır |
| Matbu belge tarih | Matbu belge tarih | Hayır |
| Portala iletilen tarih | Portala iletilen tarih | Hayır |
| e-Ticaret web adresi | e-Ticaret web adresi | Hayır |
| e-Ticaret ad | e-Ticaret ad | Hayır |
| e-Ticaret soyad | e-Ticaret soyad | Hayır |
| e-Ticaret email | e-Ticaret email | Hayır |
| Teslim eden | Teslim eden | Hayır |
| Araç kodu | Araç kodu | Hayır |
| TCKN | TCKN | Hayır |
| Şoför adı | Şoför adı | Hayır |
| Şoför soyadı | Şoför soyadı | Hayır |
| Cep no | Cep no | Hayır |
| Açıklama | Açıklama | Hayır |
| Dorse plaka no | Dorse plaka no | Hayır |
| Kargo numarası | Kargo numarası | Hayır |
| Taşıyıcı ünvan | Taşıyıcı ünvan | Hayır |
| Taşıyıcı VKN | Taşıyıcı VKN | Hayır |

| Kolon | Tip | NULL |
| --- | --- | --- |
| id | integer | NO |
| delivery_note_no | character varying | NO |
| uuid_ettn | uuid | NO |
| customization_no | character varying | NO |
| scenario | character varying | NO |
| delivery_note_type | character varying | NO |
| delivery_date | date | NO |
| delivery_time | time without time zone | NO |
| ship_date | date | NO |
| ship_time | time without time zone | NO |
| partner_id | integer | NO |
| sales_order_id | integer | YES |
| shipment_order_id | integer | YES |
| warehouse_id | integer | NO |
| movement_code_id | integer | YES |
| ship_to_address | text | YES |
| ship_city | character varying | YES |
| ship_district | character varying | YES |
| ship_country | character varying | YES |
| ship_postal_code | character varying | YES |
| vehicle_plate | character varying | YES |
| trailer_plate | character varying | YES |
| driver_name | character varying | YES |
| driver_last_name | character varying | YES |
| driver_national_id | character varying | YES |
| carrier_title | character varying | YES |
| carrier_tax_id | character varying | YES |
| description | text | YES |
| status | character varying | NO |
| item_movement_id | integer | YES |
| created_at | timestamp with time zone | NO |
| source_document_type | character varying | YES |
| source_document_id | integer | YES |
| project_code | character varying | YES |
| company_id | integer | NO |
| plant_id | integer | YES |
| currency_code | character varying | YES |
| exchange_rate | numeric | YES |
| subtotal | numeric | YES |
| tax_amount | numeric | YES |
| grand_total | numeric | YES |
| created_by | character varying | YES |
| approved_by | character varying | YES |
| approved_at | timestamp without time zone | YES |
| is_return | boolean | NO |
| return_source_id | integer | YES |
| public_note | text | YES |
| updated_at | timestamp with time zone | YES |
| delivery_term_code | character varying | YES |
| is_deleted | boolean | NO |
| region | character varying | YES |
| rate_type | character varying | YES |
| rate_option | character varying | YES |
| e_document_status | character varying | YES |
| actual_ship_date | date | YES |
| actual_ship_time | time without time zone | YES |
| due_date | date | YES |
| due_days | integer | YES |
| payment_plan | character varying | YES |
| payment_method | character varying | YES |
| carrier_company | character varying | YES |
| carrier | character varying | YES |
| sales_rep | character varying | YES |
| invoice_status | character varying | YES |
| is_printed | boolean | NO |
| print_local_currency | boolean | NO |
| document_series | character varying | YES |
| document_sequence | character varying | YES |
| gib_number | character varying | YES |
| mailbox_alias | character varying | YES |
| purchase_pre_delivery | character varying | YES |
| paper_series | character varying | YES |
| paper_sequence | character varying | YES |
| paper_document_date | date | YES |
| portal_sent_date | timestamp without time zone | YES |
| ecommerce_web | character varying | YES |
| ecommerce_name | character varying | YES |
| ecommerce_last_name | character varying | YES |
| ecommerce_email | character varying | YES |
| ship_to_partner_id | integer | YES |
| ship_address_type | character varying | YES |
| ship_name | character varying | YES |
| ship_last_name | character varying | YES |
| ship_address_1 | character varying | YES |
| ship_address_2 | character varying | YES |
| ship_address_3 | character varying | YES |
| ship_phone_1 | character varying | YES |
| ship_phone_2 | character varying | YES |
| customs | character varying | YES |
| bill_address_1 | character varying | YES |
| bill_address_2 | character varying | YES |
| bill_address_3 | character varying | YES |
| bill_postal_code | character varying | YES |
| bill_country | character varying | YES |
| bill_city | character varying | YES |
| bill_district | character varying | YES |
| contract_code | character varying | YES |
| partner_title | character varying | YES |
| partner_title_2 | character varying | YES |
| tax_office | character varying | YES |
| tax_id | character varying | YES |
| withholding_code | character varying | YES |
| withholding_rate | numeric | YES |
| withholding_amount | numeric | YES |
| tax_schema | character varying | YES |
| special_movement_type | character varying | YES |
| fin_due_date | date | YES |
| fin_due_days | integer | YES |
| stock_date | date | YES |
| vehicle_code | character varying | YES |
| delivered_by | character varying | YES |
| driver_mobile | character varying | YES |
| cargo_no | character varying | YES |
| vehicle_description | text | YES |
| description_2 | text | YES |
| description_3 | text | YES |
| delivery_footer_discount | numeric | YES |
| total_discount | numeric | YES |
| total_excise | numeric | YES |
| total_withholding | numeric | YES |
| total_stamp_tax | numeric | YES |
| internal_note | text | YES |

| Kısıt | Tanım |
| --- | --- |
| delivery_notes_company_id_fkey | FOREIGN KEY (company_id) REFERENCES companies(id) |
| delivery_notes_delivery_note_no_key | UNIQUE (delivery_note_no) |
| delivery_notes_item_movement_id_fkey | FOREIGN KEY (item_movement_id) REFERENCES stock_movements(id) |
| delivery_notes_movement_code_id_fkey | FOREIGN KEY (movement_code_id) REFERENCES movement_codes(id) |
| delivery_notes_partner_id_fkey | FOREIGN KEY (partner_id) REFERENCES partners(id) |
| delivery_notes_pkey | PRIMARY KEY (id) |
| delivery_notes_plant_id_fkey | FOREIGN KEY (plant_id) REFERENCES plants(id) |
| delivery_notes_sales_order_id_fkey | FOREIGN KEY (sales_order_id) REFERENCES sales_orders(id) |
| delivery_notes_ship_to_partner_id_fkey | FOREIGN KEY (ship_to_partner_id) REFERENCES partners(id) |
| delivery_notes_shipment_order_id_fkey | FOREIGN KEY (shipment_order_id) REFERENCES shipment_orders(id) |
| delivery_notes_status_check | CHECK (((status)::text = ANY ((ARRAY['Taslak'::character varying, 'Onayli'::character varying, 'FaturayaDonustu'::character varying, 'Iptal'::character varying, 'Kapali'::character varying])::text[]))) |
| delivery_notes_warehouse_id_fkey | FOREIGN KEY (warehouse_id) REFERENCES warehouses(id) |

### Fasona Malzeme Sevki

Ekran kimliği: `fason-sevkiyatlar`. Tablo: `subcontract_shipments`.


| Alan | Açıklama | Zorunlu |
| --- | --- | --- |
| Sevk no | Belge numarası; numaratör serisinden üretilir | Hayır |
| Tarih | Tarih | Hayır |
| Fasoncu | Fasoncu | Hayır |
| Sipariş | Belge numarası; numaratör serisinden üretilir | Hayır |
| Durum | Durum | Hayır |
| Fasoncu | Fasoncu | Evet |
| Fason sipariş | Fason sipariş | Evet |
| Açıklama | Açıklama | Hayır |
| Stok | Stok | Evet |
| Miktar | Miktar | Evet |
| Kabul miktarı | Kabul miktarı | Hayır |
| Red miktarı | Red miktarı | Hayır |
| Birim | Birim | Hayır |
| Parti | Parti | Hayır |

| Kolon | Tip | NULL |
| --- | --- | --- |
| id | integer | NO |
| company_id | integer | NO |
| shipment_no | character varying | NO |
| shipment_date | date | NO |
| partner_id | integer | NO |
| order_id | integer | NO |
| production_order_id | integer | YES |
| from_warehouse_id | integer | NO |
| to_warehouse_id | integer | NO |
| stock_movement_id | integer | YES |
| status | character varying | NO |
| description | text | YES |
| created_by | character varying | YES |
| created_at | timestamp with time zone | NO |

| Kısıt | Tanım |
| --- | --- |
| subcontract_shipments_company_id_fkey | FOREIGN KEY (company_id) REFERENCES companies(id) |
| subcontract_shipments_from_warehouse_id_fkey | FOREIGN KEY (from_warehouse_id) REFERENCES warehouses(id) |
| subcontract_shipments_order_id_fkey | FOREIGN KEY (order_id) REFERENCES subcontract_orders(id) |
| subcontract_shipments_partner_id_fkey | FOREIGN KEY (partner_id) REFERENCES partners(id) |
| subcontract_shipments_pkey | PRIMARY KEY (id) |
| subcontract_shipments_production_order_id_fkey | FOREIGN KEY (production_order_id) REFERENCES production_orders(id) |
| subcontract_shipments_shipment_no_key | UNIQUE (shipment_no) |
| subcontract_shipments_stock_movement_id_fkey | FOREIGN KEY (stock_movement_id) REFERENCES stock_movements(id) |
| subcontract_shipments_to_warehouse_id_fkey | FOREIGN KEY (to_warehouse_id) REFERENCES warehouses(id) |

### Fason Ürün Teslim Alma

Ekran kimliği: `fason-teslimatlar`. Tablo: `subcontract_receipts`.


| Alan | Açıklama | Zorunlu |
| --- | --- | --- |
| Teslim no | Belge numarası; numaratör serisinden üretilir | Hayır |
| Tarih | Tarih | Hayır |
| Fasoncu | Fasoncu | Hayır |
| Sipariş | Belge numarası; numaratör serisinden üretilir | Hayır |
| Durum | Durum | Hayır |
| GKK emri | GKK emri | Hayır |
| GKK durum | GKK durum | Hayır |
| Fason sipariş | Fason sipariş | Evet |
| Fasoncu | Fasoncu | Evet |
| Hedef depo | Hedef depo | Evet |
| Açıklama | Açıklama | Hayır |
| Stok | Stok | Evet |
| Miktar | Miktar | Evet |
| Kabul miktarı | Kabul miktarı | Hayır |
| Red miktarı | Red miktarı | Hayır |
| Birim | Birim | Hayır |
| Parti | Parti | Hayır |

| Kolon | Tip | NULL |
| --- | --- | --- |
| id | integer | NO |
| company_id | integer | NO |
| receipt_no | character varying | NO |
| receipt_date | date | NO |
| partner_id | integer | NO |
| order_id | integer | NO |
| production_order_id | integer | YES |
| to_warehouse_id | integer | NO |
| stock_movement_id | integer | YES |
| qc_order_id | integer | YES |
| status | character varying | NO |
| description | text | YES |
| created_by | character varying | YES |
| created_at | timestamp with time zone | NO |

| Kısıt | Tanım |
| --- | --- |
| subcontract_receipts_company_id_fkey | FOREIGN KEY (company_id) REFERENCES companies(id) |
| subcontract_receipts_order_id_fkey | FOREIGN KEY (order_id) REFERENCES subcontract_orders(id) |
| subcontract_receipts_partner_id_fkey | FOREIGN KEY (partner_id) REFERENCES partners(id) |
| subcontract_receipts_pkey | PRIMARY KEY (id) |
| subcontract_receipts_production_order_id_fkey | FOREIGN KEY (production_order_id) REFERENCES production_orders(id) |
| subcontract_receipts_qc_order_id_fkey | FOREIGN KEY (qc_order_id) REFERENCES qc_orders(id) |
| subcontract_receipts_receipt_no_key | UNIQUE (receipt_no) |
| subcontract_receipts_stock_movement_id_fkey | FOREIGN KEY (stock_movement_id) REFERENCES stock_movements(id) |
| subcontract_receipts_to_warehouse_id_fkey | FOREIGN KEY (to_warehouse_id) REFERENCES warehouses(id) |

