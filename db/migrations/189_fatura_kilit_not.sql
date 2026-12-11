-- Onaylı faturada not ve muhasebe sonuç alanları güncellenebilir.
CREATE OR REPLACE FUNCTION trg_invoices_belge_kilit() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  v_izin text[] := ARRAY[
    'paid_amount', 'remaining_amount', 'payment_status', 'e_document_status',
    'gib_number', 'portal_sent_date', 'is_printed', 'updated_at',
    'internal_note', 'public_note', 'is_posted', 'gl_document_id',
    'exchange_rate', 'exchange_rate_date', 'net_amount_try', 'tax_amount_try', 'payable_amount_try',
    'due_days', 'payment_due_days', 'total_withholding', 'withholding_amount', 'total_amount', 'payable_amount'
  ];
  v_eski jsonb;
  v_yeni jsonb;
BEGIN
  IF erp_belge_kilit_bypass() THEN
    RETURN COALESCE(NEW, OLD);
  END IF;

  IF TG_OP = 'DELETE' THEN
    IF erp_fatura_finansal_kilitli(OLD) OR COALESCE(NULLIF(OLD.status, ''), 'Taslak') <> 'Taslak' THEN
      PERFORM erp_belge_kilit_hata(
        format('Fatura %s silinemez: belge %s.', OLD.invoice_no,
          CASE WHEN erp_fatura_finansal_kilitli(OLD) THEN 'muhasebeleşmiş veya e-belge olarak gönderilmiş'
               ELSE 'durumu ' || OLD.status END),
        format('invoices.id=%s', OLD.id),
        'Silme yerine iptal (ters kayıt) veya iade faturası kullanın.'
      );
    END IF;
    RETURN OLD;
  END IF;

  IF COALESCE(OLD.status, '') = 'Onayli' OR erp_fatura_finansal_kilitli(OLD) THEN
    v_eski := to_jsonb(OLD) - v_izin;
    v_yeni := to_jsonb(NEW) - v_izin;
    IF NEW.status IS DISTINCT FROM OLD.status THEN
      v_eski := v_eski - 'status' - 'payment_status' - 'remaining_amount';
      v_yeni := v_yeni - 'status' - 'payment_status' - 'remaining_amount';
    END IF;
    IF v_eski IS DISTINCT FROM v_yeni THEN
      PERFORM erp_belge_kilit_hata(
        format('Fatura %s onaylı; ticari ve mali alanlar değiştirilemez.', OLD.invoice_no),
        format('invoices.id=%s', OLD.id),
        'Yalnız ödeme ve e-belge durum alanları güncellenebilir.'
      );
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
