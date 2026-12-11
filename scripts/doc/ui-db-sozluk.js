#!/usr/bin/env node
/**
 * UI–DB sözlük çıkarıcı.
 * Detay alanları üst kaydın birincil anahtarına bağlanmaz; kendi satır kimliği kullanılır.
 * Radyo seçenekleri kolon sayılmaz.
 * Türkçe ekran adları slug olurken harfler korunur.
 * Gizli / işlevsiz düğmeler dokümana yazılmaz.
 * Formül metinlerindeki çıkarma işareti korunur.
 */
const fs = require('fs');
const path = require('path');

const TR_MAP = {
  ç: 'c', Ç: 'c', ğ: 'g', Ğ: 'g', ı: 'i', I: 'i', İ: 'i', ö: 'o', Ö: 'o', ş: 's', Ş: 's', ü: 'u', Ü: 'u',
};

const FIELD_NOTES = {
  reservation_type: 'Rezervasyon bağlantısı',
  reservation_link_no: 'Rezervasyon bağlantısı',
};

const SCREEN_FIELD_NOTES = {
  'fiyat-listeleri': {
    start_date: 'Fiyat listesi geçerlilik başlangıç tarihi',
    end_date: 'Fiyat listesi geçerlilik bitiş tarihi',
  },
  'crm-firsatlar': { status: 'Fırsatın satış sürecindeki durumu' },
  'satis-teklifleri': { status: 'Teklif durumu. Onay, red veya siparişe dönüşüm bu alandan izlenir.' },
  'satis-siparisleri': { status: 'Sipariş durumu. Onay, kısmi sevk, kapanış ve iptal bu alandan izlenir.' },
  'satis-iade-faturalari': { status: 'İade faturası durumu. Stok hareketi irsaliye onayında oluşur.' },
  'tahsilat-odemeler': { status: 'Tahsilat veya ödeme belgesinin taslak, onaylı ya da iptal durumu.' },
  'irsaliye-yonetimi': {
    status: 'İrsaliye durumu. Onaylı belgede stok hareketi oluşur.',
    delivery_note_type: 'e-İrsaliye tipi: SEVK, MATBU veya IADE.',
    scenario: 'e-İrsaliye senaryosu: TEMELIRSALIYE.',
    subtotal: 'Mal tutarı. Kaynak kolon delivery_notes.subtotal.',
  },
  'belge-tipleri': {
    affects_stock: 'Belge tipinin stok hareketi üretip üretmediği.',
    module: 'Belge tipinin ait olduğu modül.',
  },
  'muhasebe-belgeleri': {
    status: 'Muhasebe fişinin taslak, onaylı veya iptal yaşam döngüsü.',
  },
  'tahsilat-odemeler': {
    status: 'Tahsilat veya ödeme belgesinin taslak, onaylı ya da iptal durumu.',
  },
  'e-belge-kuyruk': {
    status: 'e-Belge gönderim yaşam döngüsü: hazır, kuyrukta, gönderildi veya hata.',
    document_type: 'e-Belge kuyruğundaki belge tipi: Fatura veya Irsaliye.',
  },
  'cari-ekstre': {
    direction: 'Borc cariyi borçlandırır, Alacak cariyi alacaklandırır.',
    document_type: 'Hareketi oluşturan belge tipi: fatura, tahsilat, ödeme veya kur farkı.',
  },
  'hesap-belirleme-kurallari': {
    document_type: 'Kuralın uygulandığı belge tipi: Satis, Alis veya STOK_HAREKET.',
  },
  'hareket-kodlari': {
    affects_stock: 'Hareket kodunun stok bakiyesini değiştirip değiştirmediği.',
  },
  'cari-kartlari': {
    status: 'Cari kartın aktiflik durumu.',
    is_inactive: 'Sevk adresi veya dil kaydının pasif olup olmadığı.',
    is_default: 'Sevk adresi veya dil kaydının varsayılan olup olmadığı.',
  },
  'satin-alma-talepleri': { status: 'Talebin açık, onaylı, siparişe dönüşmüş veya kapalı durumu.' },
  'satin-alma-teklifleri': { status: 'Satınalma teklifinin taslak, onaylı, red veya siparişe dönüşmüş durumu.' },
  'satin-alma-anlasmalari': { status: 'Çerçeve anlaşmanın taslak, onaylı, kapalı veya iptal durumu.' },
  'satin-alma-siparisleri': { status: 'Satınalma siparişinin taslak, onaylı, kısmi teslim, kapalı veya iptal durumu.' },
  'alis-faturalari': { status: 'Alış faturasının taslak, onaylı veya iptal durumu.' },
  'tahsilat-odemeler': { status: 'Tahsilat veya ödeme belgesinin taslak, onaylı ya da iptal durumu.' },
  'cari-ekstre': {
    direction: 'Borc cariyi borçlandırır, Alacak cariyi alacaklandırır.',
    document_type: 'Hareketi oluşturan belge tipi: fatura, tahsilat, ödeme veya kur farkı.',
    amount: 'Cari hareket tutarı.',
  },
  'odeme-kosulu-tanimi': {
    company_id: 'Ödeme koşulları global tanımdır; firma kolonu yoktur.',
    plant_id: 'Ödeme koşulları global tanımdır; iş yeri kolonu yoktur.',
  },
  'teslimat-kosulu-tanimi': {
    company_id: 'Teslimat koşulları global tanımdır; firma kolonu yoktur.',
    plant_id: 'Teslimat koşulları global tanımdır; iş yeri kolonu yoktur.',
  },
};

function fieldNote(screenId, key) {
  return SCREEN_FIELD_NOTES[screenId]?.[key] || FIELD_NOTES[key] || null;
}

const FIELD_COLUMNS = {
  'irsaliye-yonetimi': {
    subtotal: 'delivery_notes.subtotal',
  },
};

const SHIPMENT_COLUMNS = new Set([
  'shipment_no', 'sales_order_id', 'partner_id', 'warehouse_id', 'ship_date', 'planned_ship_date',
  'priority', 'status', 'company_id', 'plant_id', 'project_code', 'region', 'ship_to_address',
  'ship_city', 'ship_district', 'ship_country', 'ship_postal_code', 'carrier_title', 'carrier_tax_id',
  'vehicle_plate', 'driver_name', 'driver_last_name', 'driver_national_id', 'driver_mobile', 'driver_phone',
  'package_count', 'gross_weight', 'net_weight', 'volume', 'public_note', 'internal_note', 'movement_code_id',
  'item_id', 'line_description', 'quantity', 'uom_code', 'line_no', 'sales_order_line_id', 'order_no',
  'partner_name', 'warehouse_code',
]);

function fieldColumn(screenId, key) {
  if (FIELD_COLUMNS[screenId]?.[key]) return FIELD_COLUMNS[screenId][key];
  if (screenId === 'irsaliye-yonetimi' && key === 'subtotal') return 'delivery_notes.subtotal';
  return null;
}

function normalizeNumericDefault(value) {
  const text = String(value ?? '');
  if (text.includes('θ') || text.includes('\u03b8') || text.includes('Î¸')) return '0';
  return value;
}

function shipmentDictionaryFields(fields) {
  return (fields || []).filter((f) => SHIPMENT_COLUMNS.has(f.key));
}

const CALCULATED_FIELDS = {
  net_requirement: {
    formula: 'brüt + emniyet - eldeki - açık SA - açık UE',
    source: 'mrp_results',
  },
  planned_start: {
    formula: 'ihtiyaç tarihi - temin süresi (iş günü)',
    source: 'mrp_results',
  },
  suggested_quantity: {
    formula: 'net ihtiyaç, ardından MOQ / FOQ / EOQ',
    source: 'mrp_results',
  },
  lot_rounding_qty: {
    formula: 'önerilen miktar - net ihtiyaç',
    source: 'mrp_results',
  },
  converted_quantity: {
    formula: 'belgeye dönüştürülen miktar toplamı',
    source: 'mrp_results',
  },
  gross_requirement: {
    formula: 'bağımsız ihtiyaç + bağımlı ihtiyaç',
    source: 'mrp_results',
  },
  dependent_demand: {
    formula: 'ebeveyn ihtiyacı * (bileşen miktarı / baz miktar) * (1 + fire / 100)',
    source: 'bom_lines',
  },
  available_stock: {
    formula: 'kullanılabilir depo bakiyesi',
    source: 'stock_movement_lines',
  },
  open_purchase_qty: {
    formula: 'açık satınalma siparişi - teslim alınan',
    source: 'purchase_order_lines',
  },
  planned_production: {
    formula: 'açık iş emri planlanan - üretilen',
    source: 'production_orders',
  },
  safety_stock: {
    formula: 'stok kartı emniyet miktarı',
    source: 'items',
  },
  remaining_qty: {
    formula: 'planlanan miktar - üretilen miktar',
    source: 'production_order_operations',
  },
  available_hours: {
    formula: 'günlük kapasite * ufuk günü * verim',
    source: 'work_centers',
  },
  rough_load_hours: {
    formula: 'kalan miktar * operasyon süresi',
    source: 'production_order_operations',
  },
  load_pct: {
    formula: 'yük saati / uygun saat * 100',
    source: 'work_centers',
  },
  target_average: {
    formula: '(min stok + max stok) / 2',
    source: 'items',
  },
  receipt_total: {
    formula: 'ufuk içi giriş toplamı',
    source: 'stock_movement_lines',
  },
  issue_total: {
    formula: 'ufuk içi çıkış toplamı',
    source: 'stock_movement_lines',
  },
  quantity_in: {
    formula: 'giriş yönlü miktar',
    source: 'stock_movement_lines',
  },
  quantity_out: {
    formula: 'çıkış yönlü miktar',
    source: 'stock_movement_lines',
  },
  min_stock: { formula: 'stok kartı minimum stok', source: 'items' },
  max_stock: { formula: 'stok kartı maksimum stok', source: 'items' },
};

function slugTr(value) {
  return String(value || '')
    .split('')
    .map((ch) => TR_MAP[ch] || ch)
    .join('')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/** PDF metninde çıkarma işaretinin yutulmaması için formülü olduğu gibi bırakır. */
function preserveFormula(text) {
  return String(text || '').replace(/\u2212/g, '-');
}

function extractScreens(source) {
  const screens = [];
  const re = /id:\s*'([^']+)'/g;
  let m;
  while ((m = re.exec(source))) {
    const rest = source.slice(m.index + m[0].length);
    const next = rest.search(/\n        id:\s*'/);
    const block = source.slice(m.index, next >= 0 ? m.index + m[0].length + next : m.index + 12000);
    const titleMatch = /title:\s*'([^']+)'/.exec(block);
    if (!titleMatch) continue;
    m[2] = titleMatch[1];
    const hide = /hideActions:\s*true/.test(block) || /readOnly:\s*true/.test(block) || /raporu/.test(m[1]);
    const detail = /detailKey:\s*'([^']+)'/.exec(block);
    const fields = [];
    const fieldRe = /\{\s*key:\s*'([^']+)'\s*,\s*label:\s*'([^']+)'([^}]*)\}/g;
    let f;
    while ((f = fieldRe.exec(block))) {
      const rest = f[3] || '';
      if (/type:\s*'radio'/.test(rest) || /options:/.test(rest)) continue;
      const calc = CALCULATED_FIELDS[f[1]];
      fields.push({
        key: f[1],
        label: f[2],
        tableHint: detail ? detail[1] : null,
        pk: 'id',
        parentPk: false,
        purpose: fieldNote(m[1], f[1]),
        formula: calc ? preserveFormula(calc.formula) : null,
        sourceTable: calc ? calc.source : null,
      });
    }
    const scopedFields = m[1] === 'sevk-emirleri' ? shipmentDictionaryFields(fields) : fields.slice();
    fields.length = 0;
    fields.push(...scopedFields);
    const buttons = [];
    if (!hide) {
      if (/crud:\s*false/.test(block) === false) buttons.push('Kaydet');
    }
    const approve = /approveAction:\s*\{[^}]*label:\s*'([^']+)'/.exec(block);
    if (approve && !hide) {
      buttons.push({
        label: approve[1],
        description: m[1] === 'satin-alma-talepleri'
          ? 'Talebi onaylar ve tedarikçiye e-posta kuyruğuna alır.'
          : approve[1],
      });
    }
    screens.push({
      id: m[1],
      title: m[2],
      slug: slugTr(m[2]),
      fields,
      buttons,
      formulas: [
        preserveFormula('ihtiyaç tarihi - temin süresi'),
        preserveFormula('brüt + emniyet - eldeki - açık SA - açık UE'),
      ],
    });
  }
  return screens;
}

function main() {
  const appPath = path.join(__dirname, '../../public/app.js');
  const source = fs.readFileSync(appPath, 'utf8');
  const screens = extractScreens(source);
  const out = process.argv[2] || path.join(__dirname, '../../docs/ui-db-sozluk.json');
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, JSON.stringify({ screens, calculatedFields: CALCULATED_FIELDS }, null, 2));
  process.stdout.write(`${screens.length} ekran yazıldı: ${out}\n`);
}

if (require.main === module) main();

module.exports = {
  slugTr, extractScreens, preserveFormula, fieldNote, SCREEN_FIELD_NOTES,
  fieldColumn, normalizeNumericDefault, shipmentDictionaryFields,
};
