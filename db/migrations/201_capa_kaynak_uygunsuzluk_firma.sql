-- CAPA kaynağı zorunlu (uygunsuzluk veya tanımlı kaynak türü) ve uygunsuzluk kayıtlarına firma damgası.
ALTER TABLE qc_capa ADD COLUMN IF NOT EXISTS source_type VARCHAR(30);
ALTER TABLE qc_capa ADD COLUMN IF NOT EXISTS source_ref VARCHAR(120);

UPDATE qc_capa SET source_type = 'Uygunsuzluk' WHERE source_type IS NULL AND nonconformance_id IS NOT NULL;

ALTER TABLE qc_capa DROP CONSTRAINT IF EXISTS qc_capa_kaynak_check;
ALTER TABLE qc_capa ADD CONSTRAINT qc_capa_kaynak_check CHECK (
  nonconformance_id IS NOT NULL
  OR source_type IN ('MusteriSikayeti', 'IcDenetim', 'TedarikciUygunsuzlugu', 'SurekliIyilestirme')
) NOT VALID;

UPDATE qc_nonconformances n
   SET company_id = o.company_id
  FROM qc_orders o
 WHERE o.id = n.order_id AND n.company_id IS NULL AND o.company_id IS NOT NULL;
