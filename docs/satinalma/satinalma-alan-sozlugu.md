# Satınalma modülü alan sözlüğü

Satınalma belgeleri, teklif karşılaştırması ve mal kabul akışı

## Cari Kartları

- plant_code: İş yeri
- partner_code: Cari kodu
- partner_name: Cari adı
- partner_type: Tür
- partner_code: Kod
- partner_name: Ad
- partner_type: Tür
- plant_code: İş yeri
- phone: Telefon
- province: İl
- partner_code: Cari kodu
- partner_name: Cari adı
- tax_id: VKN / TCKN
- is_active: Aktif
- address: Adres
- billing_address: Fatura adresi
- authorized_person: Yetkili
- authorized_phone: Yetkili tel
- company_id: Firma

## Mal Kabul

- requisition_no: Talep no
- status: Durum
- requisition_no: Talep
- status: Durum
- description: Açıklama
- requisition_date: Talep Tarihi
- requested_by: Talep Eden
- supplier_name: Tedarikçi
- target_delivery_date: Hedef Teslim
- estimated_amount: Tahmini Tutar
- source_mrp_no: Kaynak MRP No
- requisition_no: Talep no
- requisition_date: Talep tarihi
- company_id: Firma
- plant_id: İş yeri
- supplier_partner_id: Tedarikçi
- target_delivery_date: Hedef teslim
- project_code: Proje
- region: Bölge

## Satınalma Talepleri

- requisition_no: Talep no
- status: Talebin açık, onaylı, siparişe dönüşmüş veya kapalı durumu.
- requisition_no: Talep
- status: Talebin açık, onaylı, siparişe dönüşmüş veya kapalı durumu.
- description: Açıklama
- requisition_date: Talep Tarihi
- requested_by: Talep Eden
- supplier_name: Tedarikçi
- target_delivery_date: Hedef Teslim
- estimated_amount: Tahmini Tutar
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

## Satınalma Anlaşmaları

- agreement_no: Anlaşma no
- partner_name: Cari
- status: Çerçeve anlaşmanın taslak, onaylı, kapalı veya iptal durumu.
- agreement_no: Anlaşma
- partner_name: Cari
- start_date: Başlangıç
- end_date: Bitiş
- currency_code: Para Birimi
- total_amount: Toplam Tutar
- status: Çerçeve anlaşmanın taslak, onaylı, kapalı veya iptal durumu.
- agreement_no: Anlaşma no
- company_id: Firma
- partner_id: Tedarikçi
- quotation_id: Teklif
- start_date: Başlangıç
- end_date: Bitiş
- currency_code: Para birimi
- exchange_rate: Kur
- description: Açıklama
- item_id: Stok
- quantity: Miktar
- uom_code: Birim
- unit_price: Birim fiyat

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

## Mal Kabuller

- receipt_no: Kabul no
- order_no: Sipariş no
- warehouse_code: Depo
- receipt_no: Kabul
- order_no: Sipariş
- vendor_delivery_note_no: Ted. irsaliye
- warehouse_code: Depo
- receipt_date: Tarih
- status: Durum
- received_by: Kabul eden
- incoming_qc_required: GKK
- receipt_no: Kabul no
- purchase_order_id: Satınalma siparişi
- vendor_delivery_note_id: Tedarikçi irsaliyesi
- warehouse_id: Giriş depo
- receipt_date: Kabul tarihi
- vendor_delivery_note_no: Tedarikçi irsaliye no
- delivery_date: İrsaliye tarihi
- vendor_invoice_no: Tedarikçi fatura no (opsiyonel)
- incoming_qc_required: GKK gerekli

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

## Giriş Kontrolleri

- inspection_no: Kontrol no
- order_no: Sipariş
- status: Durum
- inspection_no: Kontrol
- order_no: Sipariş
- receipt_no: Mal kabul
- kaynak_depo_kodu: Giriş depo
- hedef_depo_kodu: Kalite depo
- inspection_date: Tarih
- status: Durum
- inspection_no: Kontrol no
- order_no: Sipariş no
- receipt_no: Mal kabul no
- kaynak_depo_kodu: Giriş depo
- hedef_depo_kodu: Giriş kalite depo
- status: Durum
- inspected_by: Kontrol eden
- description: Açıklama
- item_code: Stok kodu
- item_name: Stok adı
- ordered_quantity: Sipariş miktarı
- received_quantity: Gelen miktar
- accepted_quantity: Kabul miktarı
- rejected_quantity: Red miktarı
- uom_code: Birim
- match_ok: Tutarlı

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
- partner_name: Cari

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

## Alış Faturaları

- purchase_order_id: Sipariş

## Satınalma Teklifleri kolonları

- purchase_quotation_lines.id: integer
- purchase_quotation_lines.quotation_id: integer
- purchase_quotation_lines.item_id: integer
- purchase_quotation_lines.quantity: numeric
- purchase_quotation_lines.unit_price: numeric
- purchase_quotation_lines.uom_code: character varying
- purchase_quotation_lines.created_at: timestamp with time zone
- purchase_quotation_lines.currency_code: character varying
- purchase_quotation_lines.exchange_rate: numeric
- purchase_quotation_lines.line_no: integer
- purchase_quotation_lines.line_type: character varying
- purchase_quotation_lines.discount_rate: numeric
- purchase_quotation_lines.discount_rate_2: numeric
- purchase_quotation_lines.discount_rate_3: numeric
- purchase_quotation_lines.vat_rate: numeric
- purchase_quotation_lines.vat_mode: character varying
- purchase_quotation_lines.delivery_date: date
- purchase_quotation_lines.project_code: character varying
- purchase_quotation_lines.region: character varying
- purchase_quotation_lines.line_description: text
- purchase_quotations.id: integer
- purchase_quotations.quotation_no: character varying
- purchase_quotations.partner_id: integer
- purchase_quotations.rfq_id: integer
- purchase_quotations.description: text
- purchase_quotations.status: character varying
- purchase_quotations.valid_date: date
- purchase_quotations.created_at: timestamp with time zone
- purchase_quotations.plant_id: integer
- purchase_quotations.company_id: integer
- purchase_quotations.requisition_id: integer
- purchase_quotations.currency_code: character varying
- purchase_quotations.exchange_rate: numeric
- purchase_quotations.payment_term_code: character varying
- purchase_quotations.delivery_term_code: character varying
- purchase_quotations.rate_type: character varying
- purchase_quotations.public_note: text
- purchase_quotations.internal_note: text
- purchase_quotations.subtotal: numeric
- purchase_quotations.tax_amount: numeric
- purchase_quotations.grand_total: numeric
