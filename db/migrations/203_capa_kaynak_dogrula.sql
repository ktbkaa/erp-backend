-- 201'de NOT VALID eklenen CAPA kaynak kısıtını, mevcut kayıtlar uygunsa doğrulanmış hale getirir.
-- Uygun olmayan eski kayıt varsa kısıt yalnız yeni kayıtlar için zorlanmaya devam eder.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM qc_capa
     WHERE nonconformance_id IS NULL
       AND (source_type IS NULL OR source_type NOT IN ('MusteriSikayeti', 'IcDenetim', 'TedarikciUygunsuzlugu', 'SurekliIyilestirme'))
  ) THEN
    ALTER TABLE qc_capa VALIDATE CONSTRAINT qc_capa_kaynak_check;
  END IF;
END $$;
