# Satış modülü alan sözlüğü

## Bulgular

- B1: İade faturası tipi SatisIade olarak yazılır ve listede SatisIade,Iade ile görünür.
- B2: İade faturası invoice_category alanını SATIS_IADE veya ALIS_IADE olarak doldurur.
- B3: İade irsaliyesi is_return, return_source_id ve delivery_note_type=IADE alanlarını doldurur.
- B4: Tahsilat onayı faturayı kapatır ve dengeli yevmiye fişi keser.

## Firma geneli

- category_01: Kategori 1
- category_02: Kategori 2
- category_03: Kategori 3
- category_04: Kategori 4
- category_05: Kategori 5
- category_06: Kategori 6
- category_07: Kategori 7
- category_08: Kategori 8
- category_09: Kategori 9
- category_10: Kategori 10
- category_11: Kategori 11
- category_12: Kategori 12
- category_13: Kategori 13
- category_14: Kategori 14
- category_15: Kategori 15
- category_16: Kategori 16
- category_17: Kategori 17
- category_18: Kategori 18
- category_19: Kategori 19
- category_20: Kategori 20
- category_21: Kategori 21
- category_22: Kategori 22
- category_23: Kategori 23
- category_24: Kategori 24
- category_25: Kategori 25
- category_26: Kategori 26
- category_27: Kategori 27
- category_28: Kategori 28
- category_29: Kategori 29
- category_30: Kategori 30
- ek_alan_01: Ek alan 1
- ek_alan_02: Ek alan 2
- ek_alan_03: Ek alan 3
- ek_alan_04: Ek alan 4
- ek_alan_05: Ek alan 5
- ek_alan_06: Ek alan 6
- ek_alan_07: Ek alan 7
- ek_alan_08: Ek alan 8
- ek_alan_09: Ek alan 9
- ek_alan_10: Ek alan 10
- ek_alan_11: Ek alan 11
- ek_alan_12: Ek alan 12
- ek_alan_13: Ek alan 13
- ek_alan_14: Ek alan 14
- ek_alan_15: Ek alan 15
- ek_alan_16: Ek alan 16
- ek_alan_17: Ek alan 17
- ek_alan_18: Ek alan 18
- ek_alan_19: Ek alan 19
- ek_alan_20: Ek alan 20
- ek_alan_21: Ek alan 21
- ek_alan_22: Ek alan 22
- ek_alan_23: Ek alan 23
- ek_alan_24: Ek alan 24
- ek_alan_25: Ek alan 25
- ek_alan_26: Ek alan 26
- ek_alan_27: Ek alan 27
- ek_alan_28: Ek alan 28
- ek_alan_29: Ek alan 29
- ek_alan_30: Ek alan 30
- gl_account_code: Muhasebe hesap
- currency_code: Para birimi
- risk_group_code: Risk grubu
- payment_due_days: Vade (gün)
- credit_limit: Kredi limiti
- include_in_cash_flow: Nakit akışa dahil
- include_in_revaluation: Kur değerleme
- line_no: Sıra
- sample_no: Örnek No
- criterion_code: Kontrol Noktası Kodu
- criterion_name: Kontrol Noktası Adı
- min_value: Min. Değer
- max_value: Max. Değer
- target_value: Nominal Değer
- tol_minus: - Tolerans
- tol_plus: + Tolerans
- uom_code: Birim
- measured_value: Nicel Ölçüm Değer
- qual_target: Nitel Ölçülecek Değer
- qual_value: Nitel Ölçüm Değer
- accepted: Uygun
- description: Açıklama
- order_no: Emir no
- item_code: Stok
- status: Durum
- order_no: Emir
- item_code: Stok
- item_name: Ad
- lot_no: Parti
- quantity: Miktar
- accepted_quantity: Uygun
- rejected_quantity: Uygunsuz
- status: Durum
- warehouse_code: Depo
- plan_code: Plan
- order_no: Emir no
- company_id: Firma
- item_id: Stok
- plan_id: Kontrol planı
- lot_id: Parti
- quantity: Belge miktarı
- sample_quantity: Numune / kontrol miktarı
- accepted_quantity: Kabul miktarı
- rejected_quantity: Red miktarı
- project_code: Proje
- description: Hata / açıklama
- created_at: Emir tarihi

## Ödeme Koşulları

- term_code: Kod
- term_name: Ad
- term_code: Kod
- term_name: Ad
- due_days: Vade (gün)
- is_active: Aktif
- term_code: Koşul kodu
- term_name: Koşul adı
- due_days: Vade gün
- description: Açıklama
- is_active: Aktif

## Teslimat Koşulları

- term_code: Kod
- term_name: Ad
- term_code: Kod
- term_name: Ad
- is_active: Aktif
- term_code: Koşul kodu
- term_name: Koşul adı
- description: Açıklama
- is_active: Aktif

## Tahsilat ve Ödemeler

- document_no: Belge no
- type: Tip
- partner_name: Cari
- document_no: Belge
- type: Tip
- partner_name: Cari
- amount: Tutar
- currency_code: PB
- exchange_rate: Kur
- payment_method: Ödeme
- cash_account_code: Kasa
- bank_account_code: Banka
- cheque_no: Çek no
- due_date: Vade
- document_date: Tarih
- status: Tahsilat veya ödeme belgesinin taslak, onaylı ya da iptal durumu.
- project_code: Proje
- document_no: Belge no
- partner_id: Cari
- amount: Tutar
- currency_code: PB
- invoice_id: Fatura
- cash_account_code: Kasa
- bank_account_code: Banka
- document_date: Tarih
- description: Açıklama

## Cari Ekstre

- baslangic: Başlangıç
- bitis: Bitiş
- partner_id: Cari
- partner_code: Cari kod
- direction: Cari hareket yönü: Borc veya Alacak.
- document_type: Hareketi oluşturan belge tipi: fatura, tahsilat, ödeme veya kur farkı.
- partner_code: Cari
- partner_name: Cari adı
- movement_no: No
- movement_date: Tarih
- direction: Cari hareket yönü: Borc veya Alacak.
- amount: Cari hareket tutarı.
- document_type: Hareketi oluşturan belge tipi: fatura, tahsilat, ödeme veya kur farkı.
- description: Açıklama

## Teklif ve Anlaşmalar


## Siparişler


## Alış Faturaları


## Satınalma Teklifleri

- quotation_no: Teklif no
- partner_name: Cari
- status: Satınalma teklifinin taslak, onaylı, red veya siparişe dönüşmüş durumu.
- quotation_no: Teklif
- partner_name: Cari
- requisition_no: Talep
- currency_code: PB
- valid_date: Geçerlilik
- status: Satınalma teklifinin taslak, onaylı, red veya siparişe dönüşmüş durumu.
- project_code: Proje
- quotation_no: Teklif no
- company_id: Firma
- plant_id: İş yeri
- requisition_id: Satınalma talebi
- rfq_id: Eski teklif isteği
- partner_id: Tedarikçi
- currency_code: Para birimi
- exchange_rate: Kur
- valid_date: Geçerlilik
- payment_term_code: Ödeme koşulu
- project_code: Proje
- region: Bölge
- description: Açıklama
- public_note: Tedarikçi notu
- internal_note: Dahili not
- item_id: Stok
- quantity: Miktar
- uom_code: Birim
- unit_price: Birim fiyat
- discount_rate: İsk1 %
- discount_rate_2: İsk2 %
- discount_rate_3: İsk3 %
- vat_rate: KDV %
- delivery_date: Teslim
- project_code: Proje
- region: Bölge
- line_description: Açıklama

## Satınalma Siparişleri

- order_no: Sipariş no
- partner_name: Cari
- status: Satınalma siparişinin taslak, onaylı, kısmi teslim, kapalı veya iptal durumu.
- order_no: Sipariş
- supplier_order_no: Ted. sip. no
- partner_name: Cari
- order_date: Tarih
- delivery_date: Teslim
- currency_code: PB
- subtotal: Ara top.
- tax_amount: KDV
- grand_total: Genel
- payment_term_code: Ödeme koş.
- status: Satınalma siparişinin taslak, onaylı, kısmi teslim, kapalı veya iptal durumu.
- project_code: Proje
- partner_id: Tedarikçi
- order_no: Sipariş no
- order_date: Sipariş tarihi
- delivery_date: Teslim tarihi
- requisition_id: Satınalma talebi
- quotation_id: Satınalma teklifi
- supplier_order_no: Tedarikçi sipariş no
- ship_date: Sevk tarihi
- currency_code: Para birimi
- exchange_rate: Kur
- payment_term_code: Ödeme koşulu
- delivery_term_code: Teslimat koşulu
- company_id: Firma
- plant_id: İş yeri
- warehouse_id: Depo
- project_code: Proje
- region: Bölge
- description: Açıklama
- public_note: Tedarikçi notu
- internal_note: Dahili not
- item_id: Stok
- quantity: Miktar
- uom_code: Birim
- unit_price: Birim fiyat
- vat_rate: KDV %
- discount_rate: İsk1 %
- discount_rate_2: İsk2 %
- discount_rate_3: İsk3 %
- withholding_code: Tevkifat kodu
- withholding_rate: Tevkifat %
- excise_rate: ÖTV %
- delivery_date: Teslim
- ship_date: Sevk
- project_code: Proje
- region: Bölge
- supplier_item_code: Ted. stok kodu
- supplier_item_name: Ted. stok adı
- line_description: Açıklama
- reservation_type: Rezervasyon bağlantısı
- reservation_link_no: Rezervasyon bağlantısı
- received_quantity: Giren
- remaining_quantity: Bekleyen
- amount_ex_tax: Tutar HT
- amount_ttc: Tutar TTC

## Alış İrsaliyeleri

- delivery_note_no: İrsaliye no
- partner_name: Tedarikçi
- status: Durum
- delivery_note_no: İrsaliye
- partner_name: Tedarikçi
- order_no: Sipariş
- delivery_date: Tarih
- status: Durum
- delivery_note_no: İrsaliye no
- partner_id: Tedarikçi
- purchase_order_id: Satınalma siparişi
- delivery_date: İrsaliye tarihi
- description: Açıklama
- item_id: Stok
- quantity: Miktar
- accepted_quantity: Kabul edilen
- uom_code: Birim
- unit_price: Birim fiyat
- vat_rate: KDV %
- discount_rate: İskonto %
- vat_amount: KDV tutarı
- line_description: Açıklama

## Satınalma Teklif İstekleri

- rfq_no: İstek no
- status: Durum
- rfq_no: İstek
- status: Durum
- description: Açıklama
- rfq_no: İstek no
- description: Açıklama
- plant_id: İş yeri
- item_id: Stok
- quantity: Miktar
- uom_code: Birim

## Alış İade Faturaları

- invoice_no: Fatura no
- partner_name: Cari
- status: Durum
- invoice_no: Fatura
- invoice_type: Tür
- partner_name: Cari
- invoice_date: Tarih
- payable_amount: Tutar
- status: Durum
- invoice_no: Fatura no
- partner_id: Tedarikçi
- invoice_date: Tarih
- goods_receipt_id: Kaynak mal kabul
- description: Açıklama
- item_id: Stok
- quantity: Miktar
- unit_price: Birim fiyat

## Satış


## Teklifler


## Siparişler


## Sevkiyat


## Satış İrsaliyeleri


## Satış Faturaları


## Satış Teklifleri

- quotation_no: Teklif no
- partner_name: Cari
- status: Teklif durumu. Onay, red veya siparişe dönüşüm bu alandan izlenir.
- quotation_no: Teklif
- customer_quotation_no: Müş. ref
- partner_name: Cari
- quotation_date: Tarih
- valid_date: Geçerlilik
- delivery_date: Teslim
- currency_code: PB
- subtotal: Ara
- tax_amount: KDV
- grand_total: Genel
- status: Teklif durumu. Onay, red veya siparişe dönüşüm bu alandan izlenir.
- opportunity_code: Fırsat
- project_code: Proje
- quotation_no: Teklif no
- customer_quotation_no: Müşteri teklif ref
- partner_id: Müşteri
- opportunity_id: Fırsat
- lead_id: Aday
- quotation_date: Teklif tarihi
- valid_date: Geçerlilik
- delivery_date: Teslim tarihi
- currency_code: Para birimi
- exchange_rate: Kur
- discount_rate: İskonto %
- payment_term_code: Ödeme koşulu
- delivery_term_code: Teslimat koşulu
- company_id: Firma
- plant_id: İş yeri
- warehouse_id: Depo
- price_list_id: Fiyat listesi
- project_code: Proje
- region: Bölge
- movement_code_id: Hareket kodu
- description: Açıklama
- public_note: Müşteri notu
- internal_note: Dahili not
- item_id: Stok
- line_description: Açıklama
- quantity: Miktar
- uom_code: Birim
- unit_price: Birim fiyat
- discount_rate: İsk1 %
- discount_rate_2: İsk2 %
- discount_rate_3: İsk3 %
- vat_rate: KDV %
- delivery_date: Teslim
- warehouse_id: Depo
- project_code: Proje
- region: Bölge

## Satış Siparişleri

- order_no: Sipariş no
- partner_name: Cari
- status: Sipariş durumu. Onay, kısmi sevk, kapanış ve iptal bu alandan izlenir.
- order_no: Sipariş
- customer_order_no: Müş. sip. no
- partner_name: Cari
- order_type: Tür
- order_date: Tarih
- delivery_date: Teslim
- currency_code: PB
- subtotal: Ara top.
- tax_amount: KDV
- grand_total: Genel top.
- payment_term_code: Ödeme koş.
- payment_method: Ödeme şekli
- status: Sipariş durumu. Onay, kısmi sevk, kapanış ve iptal bu alandan izlenir.
- is_invoiced: Faturalandı
- project_code: Proje
- order_no: Sipariş no
- partner_id: Müşteri
- order_date: Tarih
- delivery_date: Teslim
- company_id: Firma
- plant_id: İş yeri
- warehouse_id: Depo
- quotation_id: Teklif
- customer_order_no: Müş. sip. no
- movement_code_id: Hareket kodu
- payment_term_code: Ödeme koşulu
- delivery_term_code: Teslimat koşulu
- currency_code: Para birimi
- exchange_rate: Kur
- public_note: Müşteri notu
- internal_note: Dahili not
- item_id: Stok
- uom_code: Birim
- quantity: Miktar
- line_description: Açıklama
- unit_price: Birim fiyat
- discount_rate: İsk1 %
- discount_rate_2: İsk2 %
- discount_rate_3: İsk3 %
- vat_rate: KDV %
- price_list_id: Fiyat listesi
- valid_date: Geçerlilik
- delivery_date: Teslim
- project_code: Proje
- region: Bölge
- shipped_quantity: Sevk edilen
- invoiced_quantity: Fatura edilen
- reserved_quantity: Rezerve
- pending_quantity: Bekleyen
- kalan_sevk_miktar: Kalan sevk
- ship_to_address: Sevk adresi
- ship_city: İl
- ship_district: İlçe
- ship_country: Ülke
- ship_postal_code: Posta kodu

## Sevk Emirleri

- shipment_no: Sevk no
- order_no: Sipariş
- status: Durum
- shipment_no: Sevk
- order_no: Sipariş
- partner_name: Cari
- warehouse_code: Depo
- ship_date: Sevk tar.
- planned_ship_date: Plan
- priority: Öncelik
- carrier_title: Taşıyıcı
- vehicle_plate: Plaka
- status: Durum
- shipment_no: Sevk no
- sales_order_id: Satış siparişi
- warehouse_id: Depo
- ship_date: Sevk tarihi
- planned_ship_date: Planlanan sevk
- company_id: Firma
- plant_id: İş yeri
- project_code: Proje
- region: Bölge
- ship_to_address: Sevk adresi
- ship_city: İl
- ship_district: İlçe
- ship_country: Ülke
- ship_postal_code: Posta kodu
- carrier_title: Taşıyıcı unvan
- carrier_tax_id: Taşıyıcı VKN
- vehicle_plate: Araç plaka
- driver_name: Şoför
- driver_last_name: Şoför soyadı
- driver_national_id: Şoför TCKN
- driver_mobile: Şoför cep
- driver_phone: Şoför tel
- package_count: Paket adet
- gross_weight: Brüt kg
- net_weight: Net kg
- volume: Hacim
- public_note: Müşteri notu
- internal_note: Dahili not
- movement_code_id: Hareket kodu
- item_id: Stok
- line_description: Açıklama
- quantity: Miktar
- uom_code: Birim

## Satış İrsaliyeleri

- delivery_note_no: İrsaliye no
- partner_name: Cari
- status: İrsaliye durumu. Onaylı belgede stok hareketi oluşur.
- e_document_status: e-Belge
- delivery_note_no: İrsaliye
- partner_name: Cari
- warehouse_code: Depo
- delivery_date: İrs. tar.
- actual_ship_date: Fiili sevk
- vehicle_plate: Plaka
- e_document_status: e-Belge
- subtotal: Mal tutarı. Kaynak kolon delivery_notes.subtotal. (delivery_notes.subtotal)
- grand_total: Genel
- invoice_status: Fatura
- status: İrsaliye durumu. Onaylı belgede stok hareketi oluşur.
- delivery_note_no: İrsaliye no
- plant_id: İş yeri
- movement_code_id: Hareket kodu
- delivery_date: Belge tarihi
- delivery_time: Belge saati
- document_series: Seri
- document_sequence: Sıra
- gib_number: GİB no
- partner_id: Cari
- warehouse_id: Depo
- sales_order_id: Sipariş
- shipment_order_id: Sevk emri
- currency_code: Para birimi
- exchange_rate: Kur
- actual_ship_date: Fiili sevk tarihi
- actual_ship_time: Fiili sevk saati
- due_date: Vade tarihi
- due_days: Vade gün
- payment_plan: Ödeme planı
- payment_method: Ödeme şekli
- delivery_term_code: Teslim şekli
- sales_rep: Satış temsilcisi
- project_code: Proje
- region: Bölge
- is_printed: Yazdırıldı
- print_local_currency: Çıktı yerel PB
- description: Açıklama 1
- description_2: Açıklama 2
- description_3: Açıklama 3
- delivery_footer_discount: İrs. altı iskonto
- public_note: Müşteri notu
- internal_note: Dahili not
- item_id: Stok
- uom_code: Birim
- quantity: Miktar
- warehouse_id: Depo
- line_description: Açıklama
- line_description_2: Açıklama 2
- line_description_3: Açıklama 3
- price_list_id: Fiyat listesi
- unit_price: Birim fiyat
- local_unit_price: Yerel br.fiyat
- discount_rate: İsk1 %
- discount_rate_2: İsk2 %
- discount_rate_3: İsk3 %
- vat_code: KDV kodu
- vat_rate: KDV %
- withholding_code: Tevkifat kodu
- withholding_rate: Tevkifat %
- excise_code: ÖTV kodu
- excise_rate: ÖTV %
- stamp_tax_rate: Bandrol %
- tax_schema: Vergi şeması
- due_date: Vade
- due_days: Vade gün
- customer_ref_code: Müş. ref
- lot_no: Parti (lot_no)
- serial_no: Seri (serial_no)
- bin_code: Raf (bin_code)
- sales_order_line_id: Sip. satır id
- order_no: Sipariş no
- invoiced_quantity: Fatura edilen
- amount_ex_tax: Tutar
- ship_to_partner_id: Sevk cari
- ship_address_type: Sevk adres tipi
- ship_name: Sevk ad
- ship_last_name: Sevk soyad
- ship_address_1: Sevk adres 1
- ship_address_2: Sevk adres 2
- ship_address_3: Sevk adres 3
- ship_country: Sevk ülke
- ship_city: Sevk il
- ship_district: Sevk ilçe
- ship_postal_code: Sevk posta kodu
- ship_phone_1: Sevk tel 1
- ship_phone_2: Sevk tel 2
- customs: Gümrük
- ship_to_address: Sevk adresi (özet)
- withholding_code: Tevkifat kodu
- withholding_rate: Tevkifat oranı
- withholding_amount: Tevkifat tutarı
- tax_schema: Vergi şeması
- special_movement_type: Özel hareket tipi
- fin_due_date: Fin. vade tarih
- fin_due_days: Fin. vade gün
- stock_date: Stok tarihi
- bill_address_1: Fatura adres 1
- bill_address_2: Fatura adres 2
- bill_address_3: Fatura adres 3
- bill_postal_code: Fatura posta kodu
- bill_country: Fatura ülke
- bill_city: Fatura il
- bill_district: Fatura ilçe
- contract_code: Sözleşme kodu
- partner_title: Cari unvan
- partner_title_2: Cari unvan 2
- tax_office: Vergi dairesi
- tax_id: Vergi no
- uuid_ettn: ETTN
- mailbox_alias: Posta kutusu (alias)
- paper_series: Matbu seri
- paper_sequence: Matbu sıra
- paper_document_date: Matbu belge tarih
- portal_sent_date: Portala iletilen tarih
- ecommerce_web: e-Ticaret web adresi
- ecommerce_name: e-Ticaret ad
- ecommerce_last_name: e-Ticaret soyad
- ecommerce_email: e-Ticaret email
- delivered_by: Teslim eden
- vehicle_code: Araç kodu
- vehicle_plate: Araç plaka
- driver_national_id: TCKN
- driver_name: Şoför adı
- driver_last_name: Şoför soyadı
- driver_mobile: Cep no
- vehicle_description: Açıklama
- trailer_plate: Dorse plaka no
- cargo_no: Kargo numarası
- carrier_title: Taşıyıcı ünvan
- carrier_tax_id: Taşıyıcı VKN

## Satış Faturaları

- invoice_no: Fatura no
- partner_name: Cari
- e_document_status: e-Belge
- status: Durum
- invoice_no: Fatura
- invoice_type: Tür
- customer_invoice_ref: Müş./Ted. ref
- partner_name: Cari
- invoice_date: Tarih
- due_date: Vade
- scenario: Senaryo
- e_document_status: e-Belge
- net_amount: Ara top.
- tax_amount: KDV
- payable_amount: Ödenecek
- payment_status: Ödeme
- payment_method: Şekli
- currency_code: PB
- status: Durum
- project_code: Proje
- invoice_no: Fatura no
- plant_id: İş yeri
- movement_code_id: Hareket kodu
- invoice_date: Belge tarihi
- document_series: Seri
- document_sequence: Sıra
- gib_number: GİB no
- customer_invoice_ref: Müşteri / tedarikçi fatura ref
- partner_id: Cari
- warehouse_id: Depo
- delivery_note_id: İrsaliye
- goods_receipt_id: Mal kabul (alış)
- sales_order_id: Sipariş
- currency_code: Para birimi
- exchange_rate: Kur
- due_date: Vade tarihi
- due_days: Vade gün
- payment_due_days: Vade (gün)
- payment_plan: Ödeme planı
- payment_term_code: Ödeme koşulu
- delivery_term_code: Teslim şekli
- sales_rep: Satış temsilcisi
- project_code: Proje
- region: Bölge
- company_id: Firma
- price_list_id: Fiyat listesi
- is_printed: Yazdırıldı
- print_local_currency: Çıktı yerel PB
- description: Açıklama 1
- description_2: Açıklama 2
- description_3: Açıklama 3
- invoice_footer_discount: Fatura altı iskonto
- public_note: Müşteri notu
- internal_note: Dahili not
- is_posted: Muhasebeleşti
- warehouse_id: Depo
- item_id: Ürün
- line_description: Açıklama
- line_description_2: Açıklama 2
- line_description_3: Açıklama 3
- uom_code: Birim
- quantity: Miktar
- price_list_id: Fiyat listesi
- unit_price: Birim fiyat
- local_unit_price: Yerel br.fiyat
- discount_rate: İsk1 %
- discount_rate_2: İsk2 %
- discount_rate_3: İsk3 %
- vat_code: KDV kodu
- vat_rate: KDV %
- withholding_code: Tevkifat kodu
- withholding_rate: Tevkifat %
- excise_code: ÖTV kodu
- excise_rate: ÖTV %
- stamp_tax_rate: Bandrol %
- tax_schema: Vergi şeması
- due_date: Vade
- due_days: Vade gün
- customer_ref_code: Müş. ref
- unit_cost: Maliyet
- project_code: Proje
- serial_no: Seri no
- order_no: Sipariş no
- amount_ex_tax: Tutar
- ship_to_partner_id: Sevk cari
- ship_address_type: Sevk adres tipi
- ship_name: Sevk ad
- ship_last_name: Sevk soyad
- ship_address_1: Sevk adres 1
- ship_address_2: Sevk adres 2
- ship_address_3: Sevk adres 3
- ship_country: Sevk ülke
- ship_city: Sevk il
- ship_district: Sevk ilçe
- ship_postal_code: Sevk posta kodu
- ship_phone_1: Sevk tel 1
- ship_phone_2: Sevk tel 2
- customs: Gümrük
- ship_to_address: Sevk adresi (özet)
- withholding_code: Tevkifat kodu
- withholding_rate: Tevkifat oranı
- withholding_amount: Tevkifat tutarı
- tax_schema: Vergi şeması
- special_movement_type: Özel hareket tipi
- fin_due_date: Fin. vade tarih
- fin_due_days: Fin. vade gün
- stock_date: Stok tarihi
- bill_address_1: Fatura adres 1
- bill_address_2: Fatura adres 2
- bill_address_3: Fatura adres 3
- bill_postal_code: Fatura posta kodu
- bill_country: Fatura ülke
- bill_city: Fatura il
- bill_district: Fatura ilçe
- contract_code: Sözleşme kodu
- partner_title: Cari unvan
- partner_title_2: Cari unvan 2
- tax_office: Vergi dairesi
- tax_id: Vergi no
- uuid_ettn: ETTN
- mailbox_alias: Posta kutusu (alias)
- portal_sent_date: Portala iletilen tarih
- ecommerce_web: e-Ticaret web adresi
- ecommerce_name: e-Ticaret ad
- ecommerce_last_name: e-Ticaret soyad
- ecommerce_email: e-Ticaret email

## Satış İade Faturaları

- invoice_no: Fatura no
- partner_name: Cari
- status: İade faturası durumu. Stok hareketi irsaliye onayında oluşur.
- invoice_no: Fatura
- invoice_type: Tür
- partner_name: Cari
- invoice_date: Tarih
- payable_amount: Tutar
- status: İade faturası durumu. Stok hareketi irsaliye onayında oluşur.
- invoice_no: Fatura no
- partner_id: Müşteri
- invoice_date: Tarih
- delivery_note_id: Kaynak irsaliye
- description: Açıklama
- item_id: Stok
- quantity: Miktar
- unit_price: Birim fiyat

## Siparişten İş Emri

- wo_order_no: İş emri no
- order_no: Sipariş
- item_code: Stok
- partner_name: Cari
- wo_order_no: İş emri no
- order_no: Sipariş
- partner_name: Cari
- item_code: Stok
- item_name: Ad
- siparis_miktar: Sip. miktar
- remaining_quantity: Kalan
- onerilen_agac_kodu: Ağaç
- onerilen_rota_kodu: Rota
- plant_id: İş yeri
- order_type_id: Emir tipi
- order_no: İş emri no
- sales_order_id: Sipariş
- item_id: Stok
- product_bom_id: Ürün ağacı
- route_id: Rota
- uom_code: Birim
- planned_quantity: Planlanan miktar
- plan_start: Plan başlangıç
- plan_end: Plan bitiş
- component_warehouse_id: Hammadde depo
- fg_warehouse_id: Mamul depo
- wip_warehouse_id: Yarı mamul depo

## Fason Fiyat Tarifeleri

- partner_id: Fasoncu
- partner_code: Fasoncu
- operation_code: Operasyon
- item_code: Stok
- unit_price: Fiyat
- currency_code: PB
- valid_from: Başlangıç
- valid_to: Bitiş
- partner_id: Fasoncu
- operation_def_id: Operasyon
- item_id: Stok
- unit_price: Birim fiyat
- currency_code: Para birimi
- valid_from: Geçerlilik başı
- valid_to: Geçerlilik sonu
- min_qty: Min miktar
- notes: Not
- is_active: Aktif

## Fason Siparişleri

- order_no: Sipariş no
- partner_id: Fasoncu
- status: Durum
- order_no: Sipariş
- order_date: Tarih
- partner_code: Fasoncu
- production_order_no: İş emri
- order_mode: Mod
- status: Durum
- estimated_amount: Tahmini
- actual_amount: Gerçekleşen
- invoiced_amount: Faturalanan
- order_no: Sipariş no
- order_date: Tarih
- partner_id: Fasoncu
- production_order_id: İş emri
- planned_delivery_date: Planlanan teslim
- currency_code: Para birimi
- exchange_rate: Kur
- estimated_amount: Tahmini tutar
- actual_amount: Gerçekleşen tutar
- invoiced_amount: Faturalanan
- description: Açıklama
- operation_code: Op. kod
- operation_name: Op. adı
- item_id: Ürün
- ordered_qty: Sipariş miktar
- sent_qty: Gönderilen
- consumed_qty: Tüketilen
- scrap_qty: Fire
- received_qty: Teslim alınan
- accepted_qty: Kabul
- rejected_qty: Ret
- remaining_qty: Kalan
- emanet_qty: Emanette
- unit_price: Birim fiyat
- line_amount: Tutar
- due_date: Termin
- notes: Not

## Fasona Malzeme Sevki

- shipment_no: Sevk no
- shipment_no: Sevk
- shipment_date: Tarih
- partner_code: Fasoncu
- order_no: Sipariş
- status: Durum
- shipment_no: Sevk no
- shipment_date: Tarih
- partner_id: Fasoncu
- order_id: Fason sipariş
- description: Açıklama
- item_id: Stok
- quantity: Miktar
- accepted_qty: Kabul miktarı
- rejected_qty: Red miktarı
- uom_code: Birim
- lot_id: Parti

## Fiyat Listeleri

- list_code: Liste kodu
- list_name: Liste adı
- list_code: Kod
- list_name: Ad
- currency_code: PB
- is_active: Aktif
- list_code: Liste kodu
- list_name: Liste adı
- currency_code: Para birimi
- start_date: Fiyat listesi geçerlilik başlangıç tarihi
- end_date: Fiyat listesi geçerlilik bitiş tarihi
- is_active: Aktif
- item_id: Stok
- partner_id: Cari
- min_quantity: Min miktar
- unit_price: Birim fiyat
- discount_rate: İskonto %

## Fatura Kontrolleri

- invoice_no: Fatura
- result: Sonuç
- invoice_no: Fatura
- partner_name: Cari
- receipt_no: Mal kabul
- order_no: SA sipariş
- price_variance: Fiyat fark
- quantity_variance: Miktar fark
- result: Sonuç
- description: Açıklama
- invoice_id: Alış faturası
- goods_receipt_id: Mal kabul
- purchase_order_id: Satınalma siparişi
- invoice_no: Fatura no
- receipt_no: Mal kabul no
- order_no: Sipariş no
- partner_name: Cari
- price_variance: Fiyat farkı
- quantity_variance: Miktar farkı
- description: Açıklama

## Fırsatlar

- opportunity_code: Kod
- opportunity_name: Ad
- stage_name: Aşama
- opportunity_code: Kod
- opportunity_name: Ad
- lead_name: Müşteri adayı
- partner_name: Cari
- stage_name: Aşama
- expected_revenue: Beklenen
- status: Fırsatın satış sürecindeki durumu
- company_id: Firma
- plant_id: İş yeri
- opportunity_code: Fırsat kodu
- opportunity_name: Fırsat adı
- subject: Konu
- lead_id: Müşteri adayı
- stage_id: Aşama
- followed_by_id: Takip eden
- expected_revenue: Beklenen gelir
- currency_code: PB
- rating: Olasılık %
- target_close_date: Hedef kapanış
- country: Ülke
- description: Açıklama
- item_id: Stok
- quantity: Miktar
- uom_code: Birim
- unit_price: Birim fiyat

## Fırsat Aşamaları

- stage_code: Kod
- stage_name: Ad
- stage_code: Kod
- stage_name: Ad
- line_no: Sıra
- is_won: Kazanan
- is_lost: Kaybeden
- is_active: Aktif
- stage_code: Aşama kodu
- stage_name: Aşama adı
- line_no: Sıra
- is_won: Kazanan aşama
- is_lost: Kaybeden aşama
- is_active: Aktif

## Satış Faturaları

- purchase_order_id: Sipariş
- component_item_id: Bileşen stok ID
- quantity: Miktar
- uom_code: Birim
- operation_code: Operasyon kodu
- operation_name: Operasyon adı
- duration_minutes: Süre (dk)
- operation_code: Operasyon kodu
- operation_name: Operasyon adı
- status: Durum
- item_id: Stok ID
- quantity: Miktar
- uom_code: Birim

## Alış Faturaları

- purchase_order_id: Sipariş
- component_item_id: Bileşen stok ID
- quantity: Miktar
- uom_code: Birim
- operation_code: Operasyon kodu
- operation_name: Operasyon adı
- duration_minutes: Süre (dk)
- operation_code: Operasyon kodu
- operation_name: Operasyon adı
- status: Alış faturasının taslak, onaylı veya iptal durumu.
- item_id: Stok ID
- quantity: Miktar
- uom_code: Birim
