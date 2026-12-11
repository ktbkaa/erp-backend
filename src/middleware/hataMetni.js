/**
 * "partner_id zorunlu." / "company_id, year_no, month_no zorunlu." gibi teknik doğrulama
 * mesajlarını kullanıcı diline çevirir; teknik alan adları yanıtta `alanlar` olarak kalır.
 */
const ALAN_ETIKETI = {
  satirlar: 'en az bir satır',
  kalemler: 'en az bir kalem',
  lines: 'en az bir satır',
  partner_id: 'Cari',
  item_id: 'Stok',
  warehouse_id: 'Depo',
  company_id: 'Firma',
  plant_id: 'İş yeri',
  purchase_order_id: 'Satınalma siparişi',
  sales_order_id: 'Satış siparişi',
  shipment_order_id: 'Sevk emri',
  production_order_id: 'Üretim emri',
  order_id: 'Sipariş',
  employee_id: 'Personel',
  leave_type_id: 'İzin türü',
  department_id: 'Departman',
  project_id: 'Proje',
  quantity: 'Miktar',
  amount: 'Tutar',
  title: 'Başlık',
  baslik: 'Başlık',
  year_no: 'Yıl',
  month_no: 'Ay',
  period_id: 'Dönem',
  document_type: 'Belge türü',
  document_id: 'Belge',
  user_code: 'Kullanıcı kodu',
  list_name: 'Liste adı',
  screen_id: 'Ekran',
  tax_id: 'VKN / TCKN',
  start_date: 'Başlangıç tarihi',
  end_date: 'Bitiş tarihi',
};

const ZORUNLU_RE = /^([a-z_]+(?:\s*(?:,|ve|veya)\s*[a-z_]+)*)\s+zorunlu\.?$/;

function cevir(hata) {
  const m = ZORUNLU_RE.exec(String(hata || '').trim());
  if (!m) return null;
  const alanlar = m[1].split(/\s*(?:,|ve|veya)\s*/).filter(Boolean);
  if (!alanlar.some((a) => ALAN_ETIKETI[a])) return null;
  if (alanlar.every((a) => ['satirlar', 'kalemler', 'lines'].includes(a))) {
    return { hata: 'En az bir satır girin.', alanlar };
  }
  const etiketler = alanlar.map((a) => ALAN_ETIKETI[a] || a);
  const metin = etiketler.join(', ');
  return { hata: `${metin.charAt(0).toLocaleUpperCase('tr-TR')}${metin.slice(1)} zorunlu.`, alanlar };
}

function hataMetni(req, res, next) {
  const json = res.json.bind(res);
  res.json = (body) => {
    if (res.statusCode >= 400 && body && typeof body.hata === 'string' && !body.alanlar) {
      const c = cevir(body.hata);
      if (c) return json({ ...body, hata: c.hata, alanlar: c.alanlar });
    }
    return json(body);
  };
  next();
}

module.exports = { hataMetni, cevir };
