/**
 * Tanım kartı: kod PUT ile değişmez; kullanımda silme 409.
 */

const KOD_KULLANIM = {
  languages: [
    ['item_languages', 'language_code'],
    ['partner_languages', 'language_code'],
  ],
  payment_terms: [
    ['invoices', 'payment_term_code'],
    ['purchase_orders', 'payment_term_code'],
    ['purchase_quotations', 'payment_term_code'],
    ['sales_orders', 'payment_term_code'],
    ['sales_quotations', 'payment_term_code'],
    ['partners', 'payment_term_code'],
  ],
  delivery_terms: [
    ['delivery_notes', 'delivery_term_code'],
    ['invoices', 'delivery_term_code'],
    ['purchase_orders', 'delivery_term_code'],
    ['purchase_quotations', 'delivery_term_code'],
    ['sales_orders', 'delivery_term_code'],
    ['sales_quotations', 'delivery_term_code'],
  ],
  categories: [
    ['boms', 'category'],
    ['container_types', 'category'],
  ],
  districts: [
    ['partners', 'district_code'],
    ['hr_employees', 'district_code'],
    ['companies', 'district_code'],
  ],
  document_types: [
    ['number_series', 'document_type_code'],
  ],
};

function tanimHata(mesaj, kod) {
  const err = new Error(mesaj);
  err.status = 409;
  err.code = kod;
  err.kod = kod;
  return err;
}

function quoteIdent(name) {
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(String(name || ''))) {
    throw new Error(`Geçersiz tanımlayıcı: ${name}`);
  }
  return `"${name}"`;
}

function assertTanimKodSabit(mevcutKod, gelenKod, ad = 'Tanım kodu') {
  if (gelenKod == null || String(gelenKod).trim() === '') return;
  if (String(gelenKod).trim() !== String(mevcutKod == null ? '' : mevcutKod)) {
    throw tanimHata(`${ad} değiştirilemez.`, 'TANIM_KOD_SABIT');
  }
}

async function assertTanimKullanilmiyor(db, sql, params, mesaj) {
  const r = await db.query(sql, params);
  if (r.rows[0]) throw tanimHata(mesaj, 'TANIM_KULLANIMDA');
}

async function kolonVar(db, table, column) {
  const r = await db.query(
    `SELECT 1 FROM information_schema.columns
     WHERE table_schema='public' AND table_name=$1 AND column_name=$2`,
    [table, column],
  );
  return Boolean(r.rows[0]);
}

async function assertTanimKayitKullanilmiyor(db, { table, id, codeCol, code, mesaj }) {
  const msg = mesaj || 'Tanım kullanımda; silinemez. Pasife alın.';
  const fks = await db.query(
    `
    SELECT kcu.table_name, kcu.column_name
    FROM information_schema.table_constraints tc
    JOIN information_schema.key_column_usage kcu
      ON tc.constraint_name = kcu.constraint_name AND tc.table_schema = kcu.table_schema
    JOIN information_schema.constraint_column_usage ccu
      ON ccu.constraint_name = tc.constraint_name AND ccu.table_schema = tc.table_schema
    WHERE tc.constraint_type = 'FOREIGN KEY'
      AND tc.table_schema = 'public'
      AND ccu.table_name = $1
    `,
    [table],
  );
  for (const fk of fks.rows) {
    if (fk.table_name === table) continue;
    const sql = `SELECT 1 FROM ${quoteIdent(fk.table_name)} WHERE ${quoteIdent(fk.column_name)}=$1 LIMIT 1`;
    const hit = await db.query(sql, [id]);
    if (hit.rows[0]) throw tanimHata(msg, 'TANIM_KULLANIMDA');
  }
  const kod = code != null ? code : null;
  if (kod != null && String(kod).trim() !== '') {
    for (const [refTable, refCol] of KOD_KULLANIM[table] || []) {
      if (!(await kolonVar(db, refTable, refCol))) continue;
      const hit = await db.query(
        `SELECT 1 FROM ${quoteIdent(refTable)} WHERE ${quoteIdent(refCol)}=$1 LIMIT 1`,
        [kod],
      );
      if (hit.rows[0]) throw tanimHata(msg, 'TANIM_KULLANIMDA');
    }
    if (table === 'categories') {
      const jsonCols = [];
      if (await kolonVar(db, 'partners', 'category_slots')) jsonCols.push('category_slots');
      if (await kolonVar(db, 'partners', 'extra_fields')) jsonCols.push('extra_fields');
      for (const col of jsonCols) {
        const jsonHit = await db.query(
          `SELECT 1 FROM partners
           WHERE EXISTS (
             SELECT 1 FROM jsonb_each_text(COALESCE(${col}, '{}'::jsonb)) kv
             WHERE kv.value = $1
           )
           LIMIT 1`,
          [kod],
        );
        if (jsonHit.rows[0]) throw tanimHata(msg, 'TANIM_KULLANIMDA');
      }
    }
  }
}

module.exports = {
  assertTanimKodSabit,
  assertTanimKullanilmiyor,
  assertTanimKayitKullanilmiyor,
  tanimHata,
};
