-- 170 İrsaliye künyesi: alıcı VKN / vergi dairesi belgeye yazılır, boş sevk ülkesi TR.
-- Okuma ucu bu alanları cariden COALESCE ile döndürüyordu; tabloda boş kaldığı için onaylı/gönderilmiş
-- belgede değişiklik yapılmadan Kaydet "tax_id, tax_office değişmek istendi" kilit hatası veriyordu.

CREATE OR REPLACE FUNCTION fn_delivery_note_kunye() RETURNS trigger AS $$
BEGIN
  IF NEW.partner_id IS NOT NULL AND (NEW.tax_id IS NULL OR NEW.tax_office IS NULL) THEN
    SELECT COALESCE(NEW.tax_id, p.tax_id), COALESCE(NEW.tax_office, p.tax_office)
      INTO NEW.tax_id, NEW.tax_office
      FROM partners p WHERE p.id = NEW.partner_id;
  END IF;
  IF NEW.ship_country IS NULL OR btrim(NEW.ship_country) = '' THEN
    NEW.ship_country := 'TR';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_delivery_note_kunye ON delivery_notes;
CREATE TRIGGER trg_delivery_note_kunye
  BEFORE INSERT ON delivery_notes
  FOR EACH ROW EXECUTE FUNCTION fn_delivery_note_kunye();

CREATE OR REPLACE FUNCTION fn_sales_order_ship_country() RETURNS trigger AS $$
BEGIN
  IF NEW.ship_country IS NULL OR btrim(NEW.ship_country) = '' THEN
    NEW.ship_country := 'TR';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_sales_order_ship_country ON sales_orders;
CREATE TRIGGER trg_sales_order_ship_country
  BEFORE INSERT ON sales_orders
  FOR EACH ROW EXECUTE FUNCTION fn_sales_order_ship_country();

-- Mevcut kayıtlar: belge kilidi tetikleyicisini (150) yalnız bu işlem için aş
SELECT set_config('erp.belge_kilit_bypass', 'on', true);

UPDATE delivery_notes d
   SET tax_id = COALESCE(d.tax_id, p.tax_id),
       tax_office = COALESCE(d.tax_office, p.tax_office)
  FROM partners p
 WHERE p.id = d.partner_id
   AND ((d.tax_id IS NULL AND p.tax_id IS NOT NULL) OR (d.tax_office IS NULL AND p.tax_office IS NOT NULL));

UPDATE delivery_notes SET ship_country = 'TR' WHERE ship_country IS NULL OR btrim(ship_country) = '';
UPDATE sales_orders SET ship_country = 'TR' WHERE ship_country IS NULL OR btrim(ship_country) = '';
