DROP INDEX IF EXISTS number_series_company_prefix_key;
DROP INDEX IF EXISTS number_series_company_series_key;
ALTER TABLE number_series DROP COLUMN IF EXISTS company_id;
ALTER TABLE document_types DROP COLUMN IF EXISTS company_id;
ALTER TABLE shipment_orders DROP COLUMN IF EXISTS driver_last_name;
ALTER TABLE shipment_orders DROP COLUMN IF EXISTS driver_national_id;
ALTER TABLE shipment_orders DROP COLUMN IF EXISTS driver_mobile;
