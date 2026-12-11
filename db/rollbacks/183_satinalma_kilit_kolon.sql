-- Kilit fonksiyonları 182 tanımına dönülmez; geri alma tetikleyicileri kaldırır.
DROP TRIGGER IF EXISTS trg_purchase_order_lines_belge_kilit ON purchase_order_lines;
DROP TRIGGER IF EXISTS trg_goods_receipt_lines_belge_kilit ON goods_receipt_lines;
