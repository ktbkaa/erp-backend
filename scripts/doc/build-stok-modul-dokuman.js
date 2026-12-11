#!/usr/bin/env node
/**
 * Stok Modülü dokümanı: information_schema + UI metadata → Markdown / HTML / PDF.
 */
const fs = require('fs');
const path = require('path');
const pool = require('../../db');

const ROOT = path.join(__dirname, '../..');
const OUT_DIR = path.join(ROOT, 'docs/stok');

const SCREEN_IDS = [
  'stok-karti',
  'stok-hareketleri',
  'stok-hareket-raporu',
  'depo-bakiye',
  'transfer-emirleri',
  'sayim-belgeleri',
  'stok-depo',
  'stok-partileri',
  'stok-serileri',
  'stok-rezervasyonlari',
  'stok-ikame',
  'hareket-kodlari',
  'warehouses',
  'olcu-birimleri',
];

const TABLE_BY_SCREEN = {
  'stok-karti': 'items',
  'stok-hareketleri': 'stock_movements',
  'stok-hareket-raporu': 'stock_movement_lines',
  'depo-bakiye': 'stock_balances',
  'transfer-emirleri': 'transfer_orders',
  'sayim-belgeleri': 'inventory_counts',
  'stok-depo': 'item_warehouses',
  'stok-partileri': 'item_lots',
  'stok-serileri': 'item_serials',
  'stok-rezervasyonlari': 'item_reservations',
  'stok-ikame': 'item_substitutes',
  'hareket-kodlari': 'movement_codes',
  warehouses: 'warehouses',
  'olcu-birimleri': 'units_of_measure',
};

const RELATED = {
  'stok-karti': ['items', 'item_company_params', 'item_warehouses', 'item_barcodes', 'item_languages', 'item_uom_conversions'],
  'stok-hareketleri': ['stock_movements', 'stock_movement_lines', 'stock_balances', 'warehouse_bins'],
  'stok-hareket-raporu': ['stock_movement_lines', 'stock_movements'],
  'depo-bakiye': ['stock_balances', 'warehouse_bins', 'items', 'warehouses'],
  'transfer-emirleri': ['transfer_orders', 'transfer_order_lines', 'stock_movements'],
  'sayim-belgeleri': ['inventory_counts', 'inventory_count_lines'],
  'stok-depo': ['item_warehouses'],
  'stok-partileri': ['item_lots'],
  'stok-serileri': ['item_serials'],
  'stok-rezervasyonlari': ['item_reservations', 'stock_balances'],
  'stok-ikame': ['item_substitutes'],
  'hareket-kodlari': ['movement_codes'],
  warehouses: ['warehouses', 'warehouse_bins'],
  'olcu-birimleri': ['units_of_measure'],
};

const RULES = {
  'stok-karti': 'Stok kartı miktarı belge hareketlerinden değişir. Depo bağı item_warehouses üzerinden kurulur; sistem bağı kendiliğinden oluşturmaz.',
  'stok-hareketleri': 'Hareket onayı stock_balances satırını kilitler. Kullanılabilir bakiye quantity - reserved_quantity değeridir. Çıkış yetersizse YETERSIZ_BAKIYE veya REZERVE_STOK_ENGELI döner.',
  'stok-hareket-raporu': 'Rapor salt okunurdur. Bakiye = önceki bakiye + (miktar × yön).',
  'depo-bakiye': 'Liste stock_balances üzerinden firma, depo, raf, parti ve statü kırılımını gösterir. Kullanılabilir net = fiziksel miktar - rezerve miktar.',
  'transfer-emirleri': 'Durum akışı Taslak → Onayli → Tamamlandi / Iptal. Onay, TRANSFER_EMRI koduyla kaynak çıkış ve hedef giriş hareketi üretir.',
  'sayim-belgeleri': 'Fark pozitifse satır yönü giriş (+1), negatifse çıkış (-1) olur. SAY-01 çift yönlüdür.',
  'stok-depo': 'Stok bir depoya bağlı değilse o depoda giriş, çıkış, transfer ve üretim tüketimi yapılamaz (STOK_DEPO_YOK).',
  'stok-partileri': 'Parti çıkışında lot kaynağı FIFO veya manuel seçimdir.',
  'stok-serileri': 'Seri statüleri Depoda, SevkEdildi, Hurda ve Serviste değerleridir.',
  'stok-rezervasyonlari': 'Açık rezervasyonun expiry_date değeri geçince durum SuresiDoldu olur ve rezerve miktar serbest kalır.',
  'stok-ikame': 'conversion_factor ikame miktarını kaynak birime çevirir. is_bidirectional iki yönlü kullanımı açar.',
  'hareket-kodlari': 'DUZ-01 ve SAY-01 çift yönlüdür. company_id boşsa kod tüm firmalar için geçerlidir.',
  warehouses: 'allow_negative_stock kapalı depolarda negatif bakiye reddedilir.',
  'olcu-birimleri': 'Miktar kolonlarındaki uom_code değeri units_of_measure kaydına bağlıdır.',
};

function escapeMd(value) {
  return String(value ?? '').replace(/\|/g, '\\|');
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/×/g, '&times;')
    .replace(/\$/g, '&#36;');
}

function extractBlock(source, id) {
  const start = source.indexOf(`id: '${id}'`);
  if (start < 0) return '';
  const next = source.indexOf("\n        id: '", start + 8);
  const nextAlt = source.indexOf("\n      {\n        id: '", start + 8);
  let end = source.length;
  if (next > 0) end = Math.min(end, next);
  if (nextAlt > 0) end = Math.min(end, nextAlt);
  return source.slice(start, Math.min(end, start + 12000));
}

function extractFields(block) {
  const fields = [];
  const re = /\{\s*key:\s*'([^']+)'\s*,\s*label:\s*'([^']+)'([^}]*)\}/g;
  let m;
  while ((m = re.exec(block))) {
    const rest = m[3] || '';
    const before = block.slice(Math.max(0, m.index - 280), m.index);
    const options = /options:\s*\[([^\]]+)\]/.exec(rest);
    fields.push({
      key: m[1],
      label: m[2],
      required: /required:\s*true/.test(rest),
      readOnly: /readOnly:\s*true/.test(rest),
      type: (/type:\s*'([^']+)'/.exec(rest) || [])[1] || 'text',
      options: options ? options[1].replace(/'/g, '').trim() : '',
      context: /Dil Tanımları|dil_tanimlari|language_code/.test(before) ? 'dil'
        : (/Barkod|barkodlar/.test(before) ? 'barkod' : ''),
    });
  }
  return fields;
}

function fieldPurpose(screenId, field, tabHint) {
  const key = field.key;
  if (key === 'is_default' && screenId === 'stok-karti' && (field.context === 'dil' || tabHint === 'dil')) {
    return 'Varsayılan dil tanımı';
  }
  if (key === 'is_default' && screenId === 'stok-karti') {
    return 'İlgili stok için varsayılan barkod';
  }
  if (key === 'is_default' && screenId === 'warehouses') return 'İş yerinin varsayılan deposu';
  if (key === 'is_default') return field.label;
  if (key === 'status' && screenId === 'stok-serileri') return 'Seri statüsü: Depoda, SevkEdildi, Hurda, Serviste';
  if (key === 'manufacturer_code') return 'Üreticinin kendi ürün kodu';
  if (key === 'original_code') return 'Üretici veya tedarikçideki orijinal ürün kodu';
  if (key === 'abc_code') return 'ABC sınıflandırma kodu';
  if (key === 'language_code') return 'Stok adı çevirisinin dil kodu';
  if (key === 'purchase_currency' || field.label === 'Satınalma para birimi' || key === 'purchase_currency_code') {
    return 'Satınalma işlemlerinde kullanılan varsayılan para birimi kodu (TRY, USD, EUR vb.)';
  }
  if (key === 'description' && screenId === 'stok-rezervasyonlari') return 'Rezervasyon açıklaması (item_reservations.description)';
  if (key === 'create_incoming_qc_order') return 'Bu hareket koduyla yapılan işlemlerde giriş kalite emri oluşturur';
  if (key === 'create_outgoing_qc_order') return 'Bu hareket koduyla yapılan işlemlerde çıkış kalite emri oluşturur';
  if (key === 'uom_code' && screenId === 'stok-karti') {
    return 'Baz ölçü birimi kodu. Kart kaydında zorunludur; kolon boş değere izin verse de uygulama boş bırakmayı reddeder.';
  }
  if (key === 'uom_code') return 'Baz ölçü birimi kodu';
  if (key === 'lot_policy') return 'Parti politikası: Takipsiz / IstegeBagli / Zorunlu';
  if (key === 'serial_policy') return 'Seri politikası: Takipsiz / IstegeBagli / Zorunlu';
  if (key === 'stock_status') return 'Stok statüsü: Kullanilabilir, Kalitede, Bloke';
  if (key === 'bin_id') return 'Depo raf / göz kaydı (warehouse_bins)';
  if (key === 'expiry_date') return 'Rezervasyonun son geçerlilik zamanı';
  if (key === 'conversion_factor') return 'İkame veya birim dönüşüm katsayısı';
  if (key === 'is_bidirectional') return 'İkamenin iki yönde kullanılıp kullanılmayacağı';
  if (key === 'procurement_method') return 'Tedarik yöntemi';
  if (key === 'costing_method') return 'Maliyetleme yöntemi';
  if (key === 'last_cost') return 'Son hesaplanan birim maliyet (salt okunur)';
  if (key === 'volume') return 'Hacim değeri';
  return field.label;
}

function fieldType(field, column) {
  if (field.key === 'lot_policy' || field.key === 'serial_policy') return 'Takipsiz / IstegeBagli / Zorunlu';
  if (field.options) return field.options;
  if (field.type === 'checkbox') return 'Evet/Hayır';
  if (column?.data_type) return column.data_type;
  if (field.type === 'number') return 'numeric';
  if (field.type === 'date') return 'date';
  return field.type || 'text';
}

function columnFor(columns, table, key, related) {
  const tables = [table, ...(related || [])];
  for (const name of tables) {
    const hit = columns.find((c) => c.table_name === name && c.column_name === key);
    if (hit) return hit;
  }
  return null;
}

function buttonsFor(screenId, block) {
  const readonly = screenId === 'stok-hareket-raporu' || screenId === 'depo-bakiye';
  if (readonly) return ['Sorgula / Filtrele', 'Excel İndir', 'PDF İndir', 'Yazdır'];
  const buttons = ['Kaydet', 'Kaydet kapat', 'Kaydet yeni', 'İncele', 'Düzenle'];
  const approve = /approveAction:\s*\{[^}]*label:\s*'([^']+)'/.exec(block);
  if (approve) buttons.push(approve[1]);
  return buttons;
}

function dbColumnName(screenId, key) {
  if (screenId === 'stok-rezervasyonlari' && key === 'description') return 'description';
  if (key === 'fiziksel_miktar') return 'quantity';
  if (key === 'rezerve') return 'reserved_quantity';
  return key;
}

async function loadColumns() {
  const r = await pool.query(
    `SELECT table_name, column_name, data_type, is_nullable, numeric_precision, numeric_scale
     FROM information_schema.columns
     WHERE table_schema = 'public'
     ORDER BY table_name, ordinal_position`,
  );
  return r.rows;
}

function renderMarkdown(screens) {
  const lines = [];
  lines.push('# KTB ERP Stok Modülü');
  lines.push('');
  lines.push(`Ekran sayısı: ${screens.length}`);
  lines.push('');
  lines.push('Bakiye = önceki bakiye + (miktar × yön). Negatif kontrol: CHECK (quantity > 0) benzeri kurallar depo ayarına bağlıdır.');
  lines.push('');
  screens.forEach((s, i) => {
    lines.push(`## ${i + 1}. ${s.title}`);
    lines.push('');
    lines.push(`Ekran: \`${s.id}\`. İlişkili tablolar: ${s.tables.join(', ')}.`);
    lines.push('');
    lines.push('### İş kuralları');
    lines.push('');
    lines.push(s.rules);
    lines.push('');
    lines.push('### Düğmeler');
    lines.push('');
    lines.push('| Düğme |');
    lines.push('| --- |');
    s.buttons.forEach((b) => lines.push(`| ${b} |`));
    lines.push('');
    lines.push('### Alan sözlüğü');
    lines.push('');
    lines.push('| Alan | Anahtar | Tablo.kolon | Tip | Zorunlu | DB NULL | Açıklama |');
    lines.push('| --- | --- | --- | --- | --- | --- | --- |');
    s.fields.forEach((f) => {
      lines.push(`| ${escapeMd(f.label)} | ${escapeMd(f.key)} | ${escapeMd(`${f.table}.${f.column}`)} | ${escapeMd(f.type)} | ${escapeMd(f.required)} | ${escapeMd(f.nullable)} | ${escapeMd(f.purpose)} |`);
    });
    lines.push('');
  });
  return `${lines.join('\n')}\n`;
}

function renderHtml(screens) {
  const parts = [];
  parts.push('<!DOCTYPE html><html lang="tr"><head><meta charset="utf-8"><title>KTB ERP Stok Modülü</title>');
  parts.push('<style>body{font-family:"DejaVu Sans",Inter,sans-serif;margin:24px;color:#1f2933}table{border-collapse:collapse;width:100%;margin:8px 0 20px}th,td{border:1px solid #d0d7de;padding:4px 6px;font-size:12px;text-align:left}h1,h2,h3{color:#102a43}</style>');
  parts.push('</head><body>');
  parts.push('<h1>KTB ERP Stok Modülü</h1>');
  parts.push(`<p>Ekran sayısı: ${screens.length}</p>`);
  parts.push(`<p>${escapeHtml('Bakiye = önceki bakiye + (miktar × yön). CHECK (quantity > 0)')}</p>`);
  screens.forEach((s, i) => {
    parts.push(`<h2>${i + 1}. ${escapeHtml(s.title)}</h2>`);
    parts.push(`<p>Ekran: ${escapeHtml(s.id)}. İlişkili tablolar: ${escapeHtml(s.tables.join(', '))}.</p>`);
    parts.push('<h3>İş kuralları</h3>');
    parts.push(`<p>${escapeHtml(s.rules)}</p>`);
    parts.push('<h3>Düğmeler</h3><table><thead><tr><th>Düğme</th></tr></thead><tbody>');
    s.buttons.forEach((b) => parts.push(`<tr><td>${escapeHtml(b)}</td></tr>`));
    parts.push('</tbody></table>');
    parts.push('<h3>Alan sözlüğü</h3><table><thead><tr><th>Alan</th><th>Anahtar</th><th>Tablo.kolon</th><th>Tip</th><th>Zorunlu</th><th>DB NULL</th><th>Açıklama</th></tr></thead><tbody>');
    s.fields.forEach((f) => {
      parts.push(`<tr><td>${escapeHtml(f.label)}</td><td>${escapeHtml(f.key)}</td><td>${escapeHtml(`${f.table}.${f.column}`)}</td><td>${escapeHtml(f.type)}</td><td>${escapeHtml(f.required)}</td><td>${escapeHtml(f.nullable)}</td><td>${escapeHtml(f.purpose)}</td></tr>`);
    });
    parts.push('</tbody></table>');
  });
  parts.push('</body></html>');
  return parts.join('\n');
}

async function writePdf(htmlPath, pdfPath) {
  const puppeteer = require('puppeteer-core');
  const candidates = [
    process.env.CHROME_PATH,
    '/usr/local/bin/google-chrome',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ].filter(Boolean);
  const executablePath = candidates.find((p) => fs.existsSync(p));
  if (!executablePath) {
    console.warn('Chrome bulunamadı; PDF atlandı.');
    return false;
  }
  const browser = await puppeteer.launch({ executablePath, args: ['--no-sandbox'] });
  try {
    const page = await browser.newPage();
    await page.goto(`file://${htmlPath}`, { waitUntil: 'networkidle0' });
    await page.pdf({ path: pdfPath, format: 'A4', printBackground: true, margin: { top: '14mm', bottom: '14mm', left: '10mm', right: '10mm' } });
  } finally {
    await browser.close();
  }
  return true;
}

async function main() {
  const source = fs.readFileSync(path.join(ROOT, 'public/app.js'), 'utf8');
  const columns = await loadColumns();
  const screens = SCREEN_IDS.map((id) => {
    const block = extractBlock(source, id);
    const title = (/title:\s*'([^']+)'/.exec(block) || [])[1] || id;
    const table = TABLE_BY_SCREEN[id];
    const extracted = extractFields(block);
    if (id === 'stok-karti' && !extracted.some((f) => f.key === 'purchase_currency_code')) {
      extracted.push({
        key: 'purchase_currency_code',
        label: 'Satınalma para birimi',
        required: false,
        type: 'lookup',
        options: '',
        context: '',
      });
    }
    if (id === 'stok-karti') {
      const defaults = extracted.filter((f) => f.key === 'is_default');
      if (defaults.length === 1) {
        extracted.push({ ...defaults[0], context: 'dil' });
        defaults[0].context = 'barkod';
      }
    }
    const fields = extracted.map((f) => {
      const column = dbColumnName(id, f.key);
      const meta = columnFor(columns, table, column, RELATED[id]);
      const requiredUi = f.required || (f.key === 'uom_code' && id === 'stok-karti');
      let nullable = meta ? (meta.is_nullable === 'YES' ? 'Evet' : 'Hayır') : '—';
      if (requiredUi && f.key === 'uom_code' && id === 'stok-karti' && nullable === 'Evet') {
        nullable = 'Evet (uygulama zorunlu)';
      }
      return {
        label: f.label,
        key: f.key,
        table: meta?.table_name || table,
        column: meta?.column_name || column,
        type: fieldType(f, meta),
        required: requiredUi ? 'Evet' : 'Hayır',
        nullable,
        purpose: fieldPurpose(id, f, f.context),
      };
    });
    return {
      id,
      title,
      tables: RELATED[id] || [table],
      rules: RULES[id] || '',
      buttons: buttonsFor(id, block),
      fields,
    };
  });

  fs.mkdirSync(OUT_DIR, { recursive: true });
  const md = renderMarkdown(screens);
  const html = renderHtml(screens);
  const mdPath = path.join(OUT_DIR, 'KTB_ERP_Stok_Modulu.md');
  const htmlPath = path.join(OUT_DIR, 'KTB_ERP_Stok_Modulu.html');
  const pdfPath = path.join(OUT_DIR, 'KTB_ERP_Stok_Modulu.pdf');
  fs.writeFileSync(mdPath, md);
  fs.writeFileSync(htmlPath, html);
  await writePdf(htmlPath, pdfPath);
  console.log(`Stok dokümanı yazıldı: ${screens.length} ekran`);
  await pool.end();
}

main().catch(async (err) => {
  console.error(err);
  try { await pool.end(); } catch (_) { /* kapanış */ }
  process.exit(1);
});
