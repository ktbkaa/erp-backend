# Satış modülü alan sözlüğü

## Bulgular

- B1: İade faturası tipi SatisIade olarak yazılır ve listede SatisIade,Iade ile görünür.
- B2: İade faturası invoice_category alanını SATIS_IADE veya ALIS_IADE olarak doldurur.
- B3: İade irsaliyesi is_return, return_source_id ve delivery_note_type=IADE alanlarını doldurur.
- B4: Tahsilat onayı faturayı kapatır ve dengeli yevmiye fişi keser.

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
- term_code: Kod
- term_name: Ad
- term_code: Kod
- term_name: Ad
- is_active: Aktif
- term_code: Koşul kodu
- term_name: Koşul adı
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
- document_type_code: Kod
- module: Modül
- document_type_code: Kod
- document_type_name: Ad
- module: Modül
- affects_stock: Stok etkisi
- is_active: Aktif
- document_type_code: Belge tipi kodu
- document_type_name: Belge tipi adı
- module: Modül
- affects_stock: Stok etkisi
- is_active: Aktif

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
- partner_id: Cari
- only_diff: Sadece farklar (true)
- partner_code: Cari
- partner_name: Ad
- open_invoice_balance: Açık fatura
- ledger_balance: Cari bakiye
- difference: Fark
- unposted_invoice_count: Muhasebesiz fatura
- posted_invoice_count: Muhasebeli
- match_status: Durum

## Teklif ve Anlaşmalar

- requisition_no: Talep no
- status: Durum
- requisition_no: Talep
- status: Durum
- description: Açıklama
- requisition_date: Talep Tarihi
- supplier_name: Tedarikçi
- target_delivery_date: Hedef Teslim
- source_mrp_no: Kaynak MRP No
- requisition_no: Talep no
- requisition_date: Talep tarihi
- company_id: Firma
- plant_id: İş yeri
- supplier_partner_id: Tedarikçi
- target_delivery_date: Hedef teslim

## Siparişler

- requisition_no: Talep no
- status: Durum
- requisition_no: Talep
- status: Durum
- description: Açıklama
- requisition_date: Talep Tarihi
- supplier_name: Tedarikçi
- target_delivery_date: Hedef Teslim
- source_mrp_no: Kaynak MRP No
- requisition_no: Talep no
- requisition_date: Talep tarihi
- company_id: Firma
- plant_id: İş yeri
- supplier_partner_id: Tedarikçi
- target_delivery_date: Hedef teslim
- project_code: Proje
- region: Bölge

## Alış Faturaları

- requisition_no: Talep no
- status: Durum
- requisition_no: Talep
- status: Durum
- description: Açıklama
- requisition_date: Talep Tarihi
- supplier_name: Tedarikçi
- target_delivery_date: Hedef Teslim
- source_mrp_no: Kaynak MRP No
- requisition_no: Talep no
- requisition_date: Talep tarihi
- company_id: Firma
- plant_id: İş yeri
- supplier_partner_id: Tedarikçi
- target_delivery_date: Hedef teslim
- project_code: Proje
- region: Bölge
- currency_code: Para birimi

## Satınalma Teklifleri

- quotation_no: Teklif no
- partner_name: Cari
- status: Durum
- quotation_no: Teklif
- partner_name: Cari
- requisition_no: Talep
- currency_code: PB
- valid_date: Geçerlilik
- status: Durum
- project_code: Proje
- quotation_no: Teklif no
- company_id: Firma
- plant_id: İş yeri
- requisition_id: Satınalma talebi
- rfq_id: Eski teklif isteği
- partner_id: Tedarikçi
- currency_code: Para birimi
- exchange_rate: Kur

## Satınalma Siparişleri

- order_no: Sipariş no
- partner_name: Cari
- status: Durum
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
- status: Durum
- project_code: Proje
- partner_id: Tedarikçi
- order_no: Sipariş no
- order_date: Sipariş tarihi
- delivery_date: Teslim tarihi
- requisition_id: Satınalma talebi
- quotation_id: Satınalma teklifi
- supplier_order_no: Tedarikçi sipariş no
- ship_date: Sevk tarihi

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
- invoice_no: Fatura no
- partner_name: Cari
- status: Durum
- invoice_no: Fatura
- invoice_type: Tür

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

- quotation_no: Teklif no
- partner_name: Cari
- status: Durum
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
- status: Durum
- opportunity_code: Fırsat
- project_code: Proje

## Teklifler

- quotation_no: Teklif no
- partner_name: Cari
- status: Durum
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
- status: Durum
- opportunity_code: Fırsat
- project_code: Proje
- quotation_no: Teklif no

## Siparişler

- quotation_no: Teklif no
- partner_name: Cari
- status: Durum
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
- status: Durum
- opportunity_code: Fırsat
- project_code: Proje
- quotation_no: Teklif no
- customer_quotation_no: Müşteri teklif ref

## Sevkiyat

- quotation_no: Teklif no
- partner_name: Cari
- status: Durum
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
- status: Durum
- opportunity_code: Fırsat
- project_code: Proje
- quotation_no: Teklif no
- customer_quotation_no: Müşteri teklif ref

## Satış İrsaliyeleri

- quotation_no: Teklif no
- partner_name: Cari
- status: Durum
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
- status: Durum
- opportunity_code: Fırsat
- project_code: Proje
- quotation_no: Teklif no
- customer_quotation_no: Müşteri teklif ref
- partner_id: Müşteri

## Satış Faturaları

- quotation_no: Teklif no
- partner_name: Cari
- status: Durum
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
- status: Durum
- opportunity_code: Fırsat
- project_code: Proje
- quotation_no: Teklif no
- customer_quotation_no: Müşteri teklif ref
- partner_id: Müşteri
- opportunity_id: Fırsat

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
- subtotal: Mal
- grand_total: Genel
- invoice_status: Fatura
- status: İrsaliye durumu. Onaylı belgede stok hareketi oluşur.
- delivery_note_no: İrsaliye no
- plant_id: İş yeri
- movement_code_id: Hareket kodu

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
- consumption_no: Belge no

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
- document_no: Belge no
- status: Durum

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
- account_code: Kod
- account_name: Ad
- account_code: Kod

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
- type_code: Kod
- type_name: Ad
- type_code: Kod
- type_name: Ad
- is_active: Aktif
- type_code: Tip kodu
- type_name: Tip adı
- is_active: Aktif

## Satış Faturaları


## Alış Faturaları

