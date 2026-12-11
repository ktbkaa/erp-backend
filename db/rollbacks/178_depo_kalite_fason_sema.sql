DROP TRIGGER IF EXISTS trg_transfer_orders_belge_kilit ON transfer_orders;
DROP TRIGGER IF EXISTS trg_incoming_inspections_belge_kilit ON incoming_inspections;
DROP TRIGGER IF EXISTS trg_qc_orders_belge_kilit ON qc_orders;
DROP TRIGGER IF EXISTS trg_shipment_orders_belge_kilit ON shipment_orders;
DROP TRIGGER IF EXISTS trg_subcontract_shipments_belge_kilit ON subcontract_shipments;
DROP TRIGGER IF EXISTS trg_subcontract_receipts_belge_kilit ON subcontract_receipts;
DROP FUNCTION IF EXISTS erp_belge_kilit_guard();
DROP TRIGGER IF EXISTS trg_delivery_note_alias_sync ON delivery_notes;
DROP FUNCTION IF EXISTS erp_delivery_note_alias_sync();
ALTER TABLE incoming_inspection_lines DROP COLUMN IF EXISTS lot_id;
ALTER TABLE qc_measurements DROP COLUMN IF EXISTS numeric_value;
ALTER TABLE goods_receipt_lines DROP COLUMN IF EXISTS accepted_flag;
ALTER TABLE vendor_delivery_note_lines DROP COLUMN IF EXISTS accepted_flag;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='goods_receipt_lines' AND column_name='accepted_quantity') THEN
    ALTER TABLE goods_receipt_lines RENAME COLUMN accepted_quantity TO accepted_flag;
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='vendor_delivery_note_lines' AND column_name='accepted_quantity') THEN
    ALTER TABLE vendor_delivery_note_lines RENAME COLUMN accepted_quantity TO accepted_flag;
  END IF;
END $$;
DROP INDEX IF EXISTS items_company_item_code_uidx;
ALTER TABLE items ADD CONSTRAINT items_item_code_key UNIQUE (item_code);
ALTER TABLE shipment_orders DROP COLUMN IF EXISTS plant_id;
ALTER TABLE qc_orders DROP COLUMN IF EXISTS plant_id;
ALTER TABLE warehouses DROP COLUMN IF EXISTS company_id;
