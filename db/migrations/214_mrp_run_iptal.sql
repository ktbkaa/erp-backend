-- MRP çalışması iş akışı: Tamamlandi / Hata / Taslak kayıt POST iptal ile Iptal olur.
ALTER TABLE mrp_runs DROP CONSTRAINT IF EXISTS mrp_runs_status_check;
ALTER TABLE mrp_runs
  ADD CONSTRAINT mrp_runs_status_check
  CHECK (status IN ('Taslak', 'Calisiyor', 'Tamamlandi', 'Hata', 'Iptal'));
