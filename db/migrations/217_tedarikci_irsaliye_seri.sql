-- Alış irsaliyesi numaratörü yoksa ekran kayıt açamaz.
INSERT INTO number_series (series_code, prefix, description, last_number, screen_code, screen_name, is_active)
SELECT 'TEDARIKCI_IRSALIYE', 'TI', 'Tedarikçi irsaliyesi', 0, 'tedarikci-irsaliyeleri', 'Alış İrsaliyeleri', TRUE
WHERE NOT EXISTS (
  SELECT 1 FROM number_series WHERE series_code = 'TEDARIKCI_IRSALIYE'
);
