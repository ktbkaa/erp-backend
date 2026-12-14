-- Üretim maliyet sapması kaydına güvenilirlik göstergeleri: tüketilmeden kapanan planlı bileşen ve
-- sıfır maliyetli malzeme sayısı. Sapma tutarının yorumlanabilmesi için kapanışta birlikte saklanır.
ALTER TABLE production_cost_variances ADD COLUMN IF NOT EXISTS unconsumed_component_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE production_cost_variances ADD COLUMN IF NOT EXISTS zero_cost_item_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE production_cost_variances ADD COLUMN IF NOT EXISTS warnings TEXT;
