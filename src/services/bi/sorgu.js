'use strict';

const { veriKumesi, alanHaritasi } = require('./katalog');
const { biHata } = require('./hata');

const KIMLIK = /^[a-z][a-z0-9_]*$/;
const OP = new Set(['eq', 'ne', 'gt', 'gte', 'lt', 'lte', 'like', 'in', 'between', 'is_null']);
const AGG = new Set(['sum', 'avg', 'min', 'max', 'count', 'count_distinct']);
const YON = new Set(['asc', 'desc']);
const MAX_LIMIT = 5000;
const DEF_LIMIT = 500;

function assertKimlik(v, etiket) {
  const s = String(v || '');
  if (!KIMLIK.test(s)) throw biHata(400, 'BI_GECERSIZ_ALAN', `Geçersiz ${etiket}: yalnız katalog kimlikleri kabul edilir.`);
  return s;
}

function quoteIdent(id) {
  return `"${String(id).replace(/"/g, '""')}"`;
}

function kaynakSql(kaynak) {
  const parts = String(kaynak).split('.');
  if (parts.length !== 2 || !KIMLIK.test(parts[0]) || !KIMLIK.test(parts[1])) {
    throw biHata(500, 'BI_KATALOG', 'Katalog kaynağı geçersiz.');
  }
  return `${quoteIdent(parts[0])}.${quoteIdent(parts[1])}`;
}

function alanVeyaHata(map, id, maliyetGorebilir) {
  const a = map.get(id);
  if (!a) throw biHata(400, 'BI_GECERSIZ_ALAN', `Katalogda olmayan alan: ${id}`);
  if (a.hassas === 'maliyet' && !maliyetGorebilir) {
    throw biHata(403, 'BI_HASSAS_ALAN', `Hassas alan yetkisi yok: ${a.ad}`);
  }
  return a;
}

/**
 * JSON sorgu tanımından parametreli SQL üretir. Ham SQL kabul edilmez.
 */
function uretSql(istek, { firmaId, maliyetGorebilir = false } = {}) {
  if (!istek || typeof istek !== 'object' || Array.isArray(istek)) {
    throw biHata(400, 'BI_ISTEK', 'Sorgu gövdesi JSON nesnesi olmalıdır.');
  }
  if (istek.sql != null || istek.query != null || istek.raw != null) {
    throw biHata(400, 'BI_HAM_SQL', 'Ham SQL kabul edilmez. Veri kümesi, ölçü ve boyut gönderin.');
  }
  if (!firmaId) throw biHata(400, 'FIRMA_SECILMEDI', 'Rapor sorgusu için firma seçilmelidir.');

  const dsId = assertKimlik(istek.veri_kumesi, 'veri kümesi');
  const ds = veriKumesi(dsId);
  if (!ds) throw biHata(400, 'BI_VERI_KUMESI_YOK', `Veri kümesi bulunamadı: ${dsId}`);
  const map = alanHaritasi(ds);

  const boyutlar = Array.isArray(istek.boyutlar) ? istek.boyutlar.map((x) => assertKimlik(x, 'boyut')) : [];
  const olculerHam = Array.isArray(istek.olculer) ? istek.olculer : [];
  const filtreler = Array.isArray(istek.filtreler) ? istek.filtreler : [];
  const siralama = Array.isArray(istek.siralama) ? istek.siralama : [];

  if (!boyutlar.length && !olculerHam.length) {
    throw biHata(400, 'BI_ISTEK', 'En az bir boyut veya ölçü seçilmelidir.');
  }

  const olculer = olculerHam.map((o) => {
    if (!o || typeof o !== 'object') throw biHata(400, 'BI_ISTEK', 'Ölçü nesne olmalıdır.');
    const alan = assertKimlik(o.alan, 'ölçü');
    const islem = String(o.islem || 'sum').toLowerCase();
    if (!AGG.has(islem)) throw biHata(400, 'BI_OLCU', `Desteklenmeyen ölçü işlemi: ${islem}`);
    const meta = alanVeyaHata(map, alan, maliyetGorebilir);
    if (islem !== 'count' && islem !== 'count_distinct' && meta.rol !== 'olcu' && meta.tip !== 'sayi') {
      throw biHata(400, 'BI_OLCU', `${meta.ad} ölçü olarak toplanamaz.`);
    }
    const takma = o.takma ? assertKimlik(o.takma, 'takma ad') : `${islem}_${alan}`;
    return { alan, islem, takma, meta };
  });

  for (const b of boyutlar) alanVeyaHata(map, b, maliyetGorebilir);

  const params = [];
  const add = (v) => { params.push(v); return `$${params.length}`; };

  const select = [];
  for (const b of boyutlar) select.push(`${quoteIdent(b)} AS ${quoteIdent(b)}`);
  for (const o of olculer) {
    const col = quoteIdent(o.alan);
    let expr;
    if (o.islem === 'count') expr = `COUNT(${col})`;
    else if (o.islem === 'count_distinct') expr = `COUNT(DISTINCT ${col})`;
    else expr = `${o.islem.toUpperCase()}(${col})`;
    select.push(`${expr} AS ${quoteIdent(o.takma)}`);
  }
  if (!select.length) {
    for (const a of ds.alanlar.filter((x) => !x.gizle && (maliyetGorebilir || x.hassas !== 'maliyet'))) {
      select.push(`${quoteIdent(a.id)} AS ${quoteIdent(a.id)}`);
    }
  }

  let sql = `SELECT ${select.join(', ')} FROM ${kaynakSql(ds.kaynak)} WHERE ${quoteIdent(ds.firma_kolon)} = ${add(firmaId)}`;

  for (const f of filtreler) {
    if (!f || typeof f !== 'object') throw biHata(400, 'BI_FILTRE', 'Filtre nesne olmalıdır.');
    const alan = assertKimlik(f.alan, 'filtre alanı');
    alanVeyaHata(map, alan, maliyetGorebilir);
    const op = String(f.op || 'eq').toLowerCase();
    if (!OP.has(op)) throw biHata(400, 'BI_FILTRE', `Desteklenmeyen filtre: ${op}`);
    const col = quoteIdent(alan);
    if (op === 'is_null') {
      sql += f.deger === false ? ` AND ${col} IS NOT NULL` : ` AND ${col} IS NULL`;
      continue;
    }
    if (op === 'in') {
      const arr = Array.isArray(f.deger) ? f.deger : null;
      if (!arr || !arr.length) throw biHata(400, 'BI_FILTRE', 'in filtresi dizi ister.');
      if (arr.length > 200) throw biHata(400, 'BI_FILTRE', 'in filtresi en fazla 200 değer alır.');
      sql += ` AND ${col} = ANY(${add(arr)})`;
      continue;
    }
    if (op === 'between') {
      const arr = Array.isArray(f.deger) ? f.deger : null;
      if (!arr || arr.length !== 2) throw biHata(400, 'BI_FILTRE', 'between iki değer ister.');
      sql += ` AND ${col} BETWEEN ${add(arr[0])} AND ${add(arr[1])}`;
      continue;
    }
    if (op === 'like') {
      sql += ` AND ${col}::text ILIKE ${add(`%${String(f.deger ?? '')}%`)}`;
      continue;
    }
    const sqlOp = { eq: '=', ne: '<>', gt: '>', gte: '>=', lt: '<', lte: '<=' }[op];
    sql += ` AND ${col} ${sqlOp} ${add(f.deger)}`;
  }

  if (boyutlar.length && olculer.length) {
    sql += ` GROUP BY ${boyutlar.map(quoteIdent).join(', ')}`;
  }

  if (siralama.length) {
    const bits = siralama.map((s) => {
      const alan = assertKimlik(s.alan, 'sıralama');
      const takmaOlcu = olculer.find((o) => o.takma === alan || o.alan === alan);
      if (!boyutlar.includes(alan) && !takmaOlcu && !map.has(alan)) {
        throw biHata(400, 'BI_GECERSIZ_ALAN', `Sıralama alanı yok: ${alan}`);
      }
      const yon = String(s.yon || 'asc').toLowerCase();
      if (!YON.has(yon)) throw biHata(400, 'BI_SIRALAMA', 'Sıralama yönü asc veya desc olmalıdır.');
      const hedef = takmaOlcu ? takmaOlcu.takma : alan;
      return `${quoteIdent(hedef)} ${yon.toUpperCase()}`;
    });
    sql += ` ORDER BY ${bits.join(', ')}`;
  }

  let limit = Number(istek.limit);
  if (!Number.isFinite(limit) || limit <= 0) limit = DEF_LIMIT;
  limit = Math.min(Math.floor(limit), MAX_LIMIT);
  sql += ` LIMIT ${add(limit)}`;

  let pivot = null;
  if (istek.pivot && typeof istek.pivot === 'object') {
    const satir = Array.isArray(istek.pivot.satirlar) ? istek.pivot.satirlar.map((x) => assertKimlik(x, 'pivot satır')) : [];
    const sutun = istek.pivot.sutun ? assertKimlik(istek.pivot.sutun, 'pivot sütun') : null;
    const deger = istek.pivot.deger ? assertKimlik(istek.pivot.deger, 'pivot değer') : (olculer[0] && olculer[0].takma);
    for (const s of satir) {
      if (!boyutlar.includes(s) && !map.has(s)) throw biHata(400, 'BI_PIVOT', `Pivot satır alanı yok: ${s}`);
    }
    if (sutun && !boyutlar.includes(sutun) && !map.has(sutun)) {
      throw biHata(400, 'BI_PIVOT', `Pivot sütun alanı yok: ${sutun}`);
    }
    pivot = { satirlar: satir, sutun, deger };
  }

  return {
    sql,
    params,
    veri_kumesi: ds,
    boyutlar,
    olculer,
    limit,
    pivot,
    kolonlar: [
      ...boyutlar.map((b) => ({ id: b, ad: map.get(b).ad, rol: 'boyut' })),
      ...olculer.map((o) => ({ id: o.takma, ad: `${o.meta.ad} (${o.islem})`, rol: 'olcu' })),
    ],
  };
}

function pivotUygula(satirlar, pivot) {
  if (!pivot || !pivot.sutun || !pivot.deger) return { satirlar, kolonlar: null };
  const satirAlan = pivot.satirlar.length ? pivot.satirlar : [];
  const sutunDegerleri = [...new Set(satirlar.map((r) => String(r[pivot.sutun] ?? '')))].slice(0, 50);
  const grup = new Map();
  for (const r of satirlar) {
    const key = satirAlan.map((a) => String(r[a] ?? '')).join('\u0001');
    if (!grup.has(key)) {
      const base = {};
      for (const a of satirAlan) base[a] = r[a];
      grup.set(key, base);
    }
    const hedef = grup.get(key);
    const sk = String(r[pivot.sutun] ?? '');
    hedef[sk] = (Number(hedef[sk]) || 0) + (Number(r[pivot.deger]) || 0);
  }
  return {
    satirlar: [...grup.values()],
    kolonlar: [
      ...satirAlan.map((a) => ({ id: a, ad: a, rol: 'boyut' })),
      ...sutunDegerleri.map((s) => ({ id: s, ad: s, rol: 'olcu' })),
    ],
  };
}

module.exports = { uretSql, pivotUygula, MAX_LIMIT, DEF_LIMIT, KIMLIK };
