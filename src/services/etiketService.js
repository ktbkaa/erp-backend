/**
 * Etiket önizleme: PDF (metin tabanlı) ve ZPL çıktısı.
 */
function escapeZpl(s) {
  return String(s ?? '').replace(/[\^~]/g, ' ');
}

function buildZpl({ title, lines = [], barcode = null, widthMm = 70, heightMm = 40 }) {
  const dpmm = 8; // 203 dpi
  const w = Math.round(widthMm * dpmm);
  const h = Math.round(heightMm * dpmm);
  const body = [];
  body.push('^XA');
  body.push(`^PW${w}`);
  body.push(`^LL${h}`);
  body.push(`^FO20,20^A0N,28,28^FD${escapeZpl(title)}^FS`);
  let y = 55;
  for (const line of lines) {
    body.push(`^FO20,${y}^A0N,22,22^FD${escapeZpl(line)}^FS`);
    y += 28;
  }
  if (barcode) {
    body.push(`^FO20,${y + 10}^BY2^BCN,60,Y,N,N^FD${escapeZpl(barcode)}^FS`);
  }
  body.push('^XZ');
  return body.join('\n');
}

function buildLabelPdfHtml({ title, lines = [], barcode = null }) {
  const rows = lines.map((l) => `<div class="line">${escapeHtml(l)}</div>`).join('');
  const bc = barcode
    ? `<div class="barcode">${escapeHtml(barcode)}</div>`
    : '';
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
    body{font-family:DejaVu Sans,Arial,sans-serif;padding:16px}
    h1{font-size:18px;margin:0 0 8px}
    .line{font-size:12px;margin:2px 0}
    .barcode{margin-top:12px;font-family:monospace;font-size:14px;letter-spacing:1px}
  </style></head><body>
  <h1>${escapeHtml(title)}</h1>${rows}${bc}</body></html>`;
}

function escapeHtml(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

async function resolveLabelPayload(pool, { companyId, kind, id }) {
  const k = String(kind || '').toLowerCase();
  if (k === 'container' || k === 'konteyner' || k === 'palet') {
    const r = await pool.query(
      `SELECT c.*, t.type_name, t.category
       FROM containers c JOIN container_types t ON t.id=c.container_type_id
       WHERE c.id=$1 AND c.company_id=$2`,
      [id, companyId],
    );
    if (!r.rows[0]) return null;
    const c = r.rows[0];
    return {
      title: `SSCC ${c.barcode}`,
      lines: [
        `Kod: ${c.container_code}`,
        `Tip: ${c.type_name} (${c.category})`,
        `Durum: ${c.status}`,
      ],
      barcode: c.barcode,
    };
  }
  if (k === 'bin' || k === 'raf') {
    const r = await pool.query(
      `SELECT b.*, w.warehouse_code FROM warehouse_bins b
       JOIN warehouses w ON w.id=b.warehouse_id
       WHERE b.id=$1 AND b.company_id=$2`,
      [id, companyId],
    );
    if (!r.rows[0]) return null;
    const b = r.rows[0];
    return {
      title: `Raf ${b.bin_code}`,
      lines: [
        `Depo: ${b.warehouse_code}`,
        `Rol: ${b.bin_role || b.zone_type || ''}`,
        `Zone: ${b.zone_code || ''}`,
      ],
      barcode: b.bin_code,
    };
  }
  if (k === 'item' || k === 'stok' || k === 'urun') {
    const r = await pool.query(
      `SELECT * FROM items WHERE id=$1 AND company_id=$2`,
      [id, companyId],
    );
    if (!r.rows[0]) return null;
    const i = r.rows[0];
    return {
      title: i.item_name,
      lines: [`Kod: ${i.item_code}`, `Birim: ${i.uom_code || ''}`],
      barcode: i.barcode || i.item_code,
    };
  }
  if (k === 'shipment' || k === 'sevk') {
    const r = await pool.query(
      `SELECT * FROM shipment_orders WHERE id=$1 AND company_id=$2`,
      [id, companyId],
    ).catch(() => ({ rows: [] }));
    if (!r.rows[0]) return null;
    const s = r.rows[0];
    return {
      title: `Sevk ${s.order_no || s.id}`,
      lines: [`Durum: ${s.status || ''}`],
      barcode: s.order_no || String(s.id),
    };
  }
  return null;
}

module.exports = {
  buildZpl,
  buildLabelPdfHtml,
  resolveLabelPayload,
};
