-- 172 geri alma. Veri geri doldurmaları eski NULL değerlerine dönmez;
-- şema kısıtları ve bu migration'ın eklediği kolonlar kaldırılır.
-- Elle çalıştırılır; migrate.js bunu otomatik uygulamaz.

DROP TRIGGER IF EXISTS trg_production_order_status_guard ON production_orders;
DROP TRIGGER IF EXISTS trg_production_order_status_sync ON production_orders;
DROP TRIGGER IF EXISTS trg_production_plan_status_sync ON production_plans;
DROP FUNCTION IF EXISTS erp_production_order_status_guard();
DROP FUNCTION IF EXISTS erp_production_order_status_sync();
DROP FUNCTION IF EXISTS erp_production_plan_status_sync();
DROP FUNCTION IF EXISTS erp_faz1_child_company_guard();

ALTER TABLE production_orders ALTER COLUMN product_bom_id DROP NOT NULL;
ALTER TABLE production_orders ALTER COLUMN route_id DROP NOT NULL;
ALTER TABLE production_orders ALTER COLUMN component_warehouse_id DROP NOT NULL;
ALTER TABLE production_orders ALTER COLUMN fg_warehouse_id DROP NOT NULL;

ALTER TABLE production_orders ALTER COLUMN company_id DROP NOT NULL;
ALTER TABLE production_receipts ALTER COLUMN company_id DROP NOT NULL;
ALTER TABLE production_plans ALTER COLUMN company_id DROP NOT NULL;
ALTER TABLE items ALTER COLUMN company_id DROP NOT NULL;
ALTER TABLE boms ALTER COLUMN company_id DROP NOT NULL;
ALTER TABLE routings ALTER COLUMN company_id DROP NOT NULL;
ALTER TABLE mrp_parameter_sets ALTER COLUMN company_id DROP NOT NULL;
ALTER TABLE mrp_runs ALTER COLUMN company_id DROP NOT NULL;
ALTER TABLE mrp_independent_requirements ALTER COLUMN company_id DROP NOT NULL;

ALTER TABLE production_receipts DROP CONSTRAINT IF EXISTS production_receipts_work_center_id_fkey;
ALTER TABLE production_receipts DROP CONSTRAINT IF EXISTS production_receipts_actual_work_center_id_fkey;

ALTER TABLE production_plans DROP CONSTRAINT IF EXISTS production_plans_plant_id_fkey;
ALTER TABLE mrp_results DROP CONSTRAINT IF EXISTS mrp_results_plant_id_fkey;
ALTER TABLE mrp_results DROP CONSTRAINT IF EXISTS mrp_results_warehouse_id_fkey;
ALTER TABLE production_plans DROP COLUMN IF EXISTS plant_id;
ALTER TABLE mrp_results DROP COLUMN IF EXISTS plant_id;
ALTER TABLE mrp_results DROP COLUMN IF EXISTS warehouse_id;

ALTER TABLE bom_lines DROP COLUMN IF EXISTS company_id;
ALTER TABLE bom_line_alternatives DROP COLUMN IF EXISTS company_id;
ALTER TABLE production_order_components DROP COLUMN IF EXISTS company_id;
ALTER TABLE production_order_operations DROP COLUMN IF EXISTS company_id;
ALTER TABLE production_order_operation_components DROP COLUMN IF EXISTS company_id;
ALTER TABLE production_receipt_materials DROP COLUMN IF EXISTS company_id;
ALTER TABLE production_byproducts DROP COLUMN IF EXISTS company_id;
ALTER TABLE routing_operations DROP COLUMN IF EXISTS company_id;
ALTER TABLE routing_operation_components DROP COLUMN IF EXISTS company_id;
ALTER TABLE routing_operation_equipment DROP COLUMN IF EXISTS company_id;
ALTER TABLE mrp_results DROP COLUMN IF EXISTS company_id;
ALTER TABLE mrp_run_messages DROP COLUMN IF EXISTS company_id;
ALTER TABLE work_centers DROP COLUMN IF EXISTS company_id;
ALTER TABLE work_stations DROP COLUMN IF EXISTS company_id;

ALTER TABLE bom_lines DROP CONSTRAINT IF EXISTS bom_lines_quantity_nonneg;
ALTER TABLE bom_lines DROP CONSTRAINT IF EXISTS bom_lines_net_quantity_nonneg;
ALTER TABLE bom_lines DROP CONSTRAINT IF EXISTS bom_lines_gross_quantity_nonneg;
ALTER TABLE bom_lines DROP CONSTRAINT IF EXISTS bom_lines_scrap_pct_nonneg;
ALTER TABLE boms DROP CONSTRAINT IF EXISTS boms_quantity_nonneg;
ALTER TABLE boms DROP CONSTRAINT IF EXISTS boms_min_quantity_nonneg;
ALTER TABLE boms DROP CONSTRAINT IF EXISTS boms_max_quantity_nonneg;
ALTER TABLE production_plans DROP CONSTRAINT IF EXISTS production_plans_quantity_nonneg;
ALTER TABLE production_orders DROP CONSTRAINT IF EXISTS production_orders_planned_quantity_nonneg;
ALTER TABLE production_orders DROP CONSTRAINT IF EXISTS production_orders_produced_quantity_nonneg;
ALTER TABLE production_order_components DROP CONSTRAINT IF EXISTS poc_planned_quantity_nonneg;
ALTER TABLE production_order_components DROP CONSTRAINT IF EXISTS poc_consumed_quantity_nonneg;
ALTER TABLE production_order_operations DROP CONSTRAINT IF EXISTS poo_planned_quantity_nonneg;
ALTER TABLE production_order_operations DROP CONSTRAINT IF EXISTS poo_produced_quantity_nonneg;
ALTER TABLE production_order_operations DROP CONSTRAINT IF EXISTS poo_qty_scrap_nonneg;
ALTER TABLE production_receipts DROP CONSTRAINT IF EXISTS production_receipts_quantity_nonneg;
ALTER TABLE production_receipts DROP CONSTRAINT IF EXISTS production_receipts_scrap_quantity_nonneg;
ALTER TABLE production_receipts DROP CONSTRAINT IF EXISTS production_receipts_rework_quantity_nonneg;
ALTER TABLE production_receipt_materials DROP CONSTRAINT IF EXISTS prm_quantity_nonneg;
ALTER TABLE production_receipt_materials DROP CONSTRAINT IF EXISTS prm_scrap_quantity_nonneg;
ALTER TABLE production_receipt_materials DROP CONSTRAINT IF EXISTS prm_rework_quantity_nonneg;
ALTER TABLE mrp_results DROP CONSTRAINT IF EXISTS mrp_results_suggested_quantity_nonneg;
ALTER TABLE mrp_results DROP CONSTRAINT IF EXISTS mrp_results_net_requirement_nonneg;
ALTER TABLE mrp_independent_requirements DROP CONSTRAINT IF EXISTS mrp_ind_req_quantity_nonneg;
ALTER TABLE routing_operations DROP CONSTRAINT IF EXISTS routing_operations_duration_nonneg;
ALTER TABLE routing_operations DROP CONSTRAINT IF EXISTS routing_operations_setup_nonneg;
ALTER TABLE routing_operations DROP CONSTRAINT IF EXISTS routing_operations_op_time_nonneg;
ALTER TABLE routing_operations DROP CONSTRAINT IF EXISTS routing_operations_wait_nonneg;
ALTER TABLE routing_operations DROP CONSTRAINT IF EXISTS routing_operations_unload_nonneg;
ALTER TABLE work_centers DROP CONSTRAINT IF EXISTS work_centers_capacity_nonneg;
ALTER TABLE routing_operation_components DROP CONSTRAINT IF EXISTS roc_quantity_nonneg;
ALTER TABLE production_byproducts DROP CONSTRAINT IF EXISTS production_byproducts_quantity_nonneg;
