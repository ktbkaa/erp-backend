-- Sipariş satırından irsaliyeye kopyalanacak tevkifat ve para birimi.
ALTER TABLE sales_order_lines ADD COLUMN IF NOT EXISTS withholding_code varchar(20);
ALTER TABLE sales_order_lines ADD COLUMN IF NOT EXISTS currency_code varchar(10);
