-- DRAFT iş kaydı Başlat ile OPEN olur. Pano ve form aynı geçişi kullanır.
INSERT INTO prj_workflow_transitions (workflow_id, from_status_id, to_status_id, transition_code, transition_name, block_if_open_children, line_no)
SELECT w.id, fs.id, ts.id, 'START_FROM_DRAFT', 'Başlat (Taslak)', FALSE, 5
FROM prj_workflows w
JOIN prj_work_item_statuses fs ON fs.status_code = 'DRAFT'
JOIN prj_work_item_statuses ts ON ts.status_code = 'OPEN'
WHERE w.workflow_code = 'WI_DEFAULT'
  AND NOT EXISTS (
    SELECT 1 FROM prj_workflow_transitions t
    WHERE t.workflow_id = w.id AND t.transition_code = 'START_FROM_DRAFT'
  );
