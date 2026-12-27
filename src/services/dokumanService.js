'use strict';

const crypto = require('crypto');
const bcrypt = require('bcrypt');
const zlib = require('zlib');
const pool = require('../../db');
const storage = require('./storageService');
const { extractText } = require('./ocrExtractorService');
const { applyWatermark } = require('./watermarkService');
const approval = require('./approvalService');
const { isAdminUser } = require('../utils/yetki');

const MAX_BYTES = 10 * 1024 * 1024;
const DANGEROUS_EXT = new Set(['exe', 'js', 'sh', 'bat', 'cmd', 'com', 'msi', 'dll', 'html', 'htm', 'svg']);
const REF_TABLES = {
  partners: { table: 'partners', code: 'partner_code' },
  items: { table: 'items', code: 'item_code' },
  hr_employees: { table: 'hr_employees', code: 'employee_no' },
  companies: { table: 'companies', code: 'company_code' },
  plants: { table: 'plants', code: 'plant_code' },
};

const SOURCES = {
  CARI: { table: 'partners', code: 'partner_code', company: true },
  STOK: { table: 'items', code: 'item_code', company: true },
  FATURA: { table: 'invoices', code: 'invoice_no', company: true },
  SIPARIS: { table: 'sales_orders', code: 'order_no', company: true },
  SATINALMA: { table: 'purchase_orders', code: 'order_no', company: true },
  URETIM_EMRI: { table: 'production_orders', code: 'order_no', company: true },
  BAKIM_EMRI: { table: 'maintenance_orders', code: 'order_no', company: true },
  PERSONEL: { table: 'hr_employees', code: 'employee_no', company: true },
  KALITE: { table: 'qc_orders', code: 'order_no', company: true },
  IS_YERI: { table: 'plants', code: 'plant_code', company: true },
  FIRMA: { table: 'companies', code: 'company_code', company: false },
  EKIPMAN: { table: 'mnt_equipment', code: 'equipment_code', company: true },
  LOKASYON: { table: 'mnt_locations', code: 'location_code', company: true },
};

function fail(message, status = 400, kod = 'DOKUMAN_HATA', extra = {}) {
  const err = new Error(message);
  err.status = status;
  err.kod = kod;
  Object.assign(err, extra);
  return err;
}

function userCode(req) {
  return req?.user?.user_code || req?.get?.('x-kullanici-kodu') || 'sistem';
}

function publicDoc(row) {
  if (!row) return row;
  const copy = { ...row };
  delete copy.dosya_yolu;
  delete copy.sifre_hash;
  delete copy.arama_vektoru;
  return copy;
}

async function companyOf(client, req, body = {}) {
  const headerId = Number(req?.headers?.['x-firma-id'] || req?.query?.company_id || body.company_id) || null;
  if (headerId) {
    const r = await client.query('SELECT id, company_code FROM companies WHERE id=$1', [headerId]);
    if (!r.rows[0]) throw fail('Firma bulunamadı.');
    return r.rows[0];
  }
  if (body.firma_kodu) {
    const r = await client.query('SELECT id, company_code FROM companies WHERE company_code=$1', [body.firma_kodu]);
    if (!r.rows[0]) throw fail('Firma bulunamadı.');
    return r.rows[0];
  }
  throw fail('Firma zorunlu.');
}

async function history(client, docId, tip, detay, userId) {
  await client.query(
    `INSERT INTO dokuman_tarihce (dokuman_id, islem_tipi, detay, kullanici_id) VALUES ($1,$2,$3,$4)`,
    [docId, tip, detay || null, userId || null],
  );
}

async function assertTypePermission(client, req, typeId, action) {
  const rows = await client.query('SELECT * FROM dokuman_tipi_yetkileri WHERE dokuman_tipi_id=$1', [typeId]);
  if (!rows.rows.length) {
    if (action === 'kalici_silebilir' && req?.user && !isAdminUser(req.user) && req.user.group_code !== 'ADMIN') {
      throw fail('Kalıcı silme yetkisi yok.', 403, 'YETKI_YOK');
    }
    return true;
  }
  if (!req?.user) throw fail('Kimlik gerekli.', 401, 'KIMLIK');
  if (isAdminUser(req.user)) return true;
  const userRow = rows.rows.find((r) => Number(r.kullanici_id) === Number(req.user.id));
  const roleRow = rows.rows.find((r) => !r.kullanici_id && (r.rol_kodu === req.user.role || r.rol_kodu === req.user.group_code));
  const chosen = userRow || roleRow;
  if (!chosen || chosen[action] !== true) throw fail('Doküman tipi yetkisi yok.', 403, 'YETKI_YOK');
  return true;
}

function normalizeName(name) {
  const base = String(name || 'dosya').replace(/[/\\?%*:|"<>]/g, '_').replace(/\s+/g, ' ').trim();
  return base.slice(0, 180) || 'dosya';
}

function detectKind(buffer, name, mime) {
  const ext = String(name).split('.').pop().toLowerCase();
  if (DANGEROUS_EXT.has(ext)) throw fail('Bu dosya türüne izin verilmiyor.', 400, 'DOSYA_TURU');
  if (buffer.length > MAX_BYTES) throw fail('Dosya boyutu sınırı aşıldı.', 413, 'DOSYA_BOYUT');
  const head = buffer.subarray(0, 8);
  const isPdf = head.subarray(0, 4).toString() === '%PDF';
  const isPng = head[0] === 0x89 && head[1] === 0x50;
  const isJpg = head[0] === 0xff && head[1] === 0xd8;
  const isZip = head[0] === 0x50 && head[1] === 0x4b;
  if (ext === 'pdf' && !isPdf) throw fail('PDF içeriği doğrulanamadı.', 400, 'MIME');
  if (ext === 'png' && !isPng) throw fail('PNG içeriği doğrulanamadı.', 400, 'MIME');
  if ((ext === 'jpg' || ext === 'jpeg') && !isJpg) throw fail('JPEG içeriği doğrulanamadı.', 400, 'MIME');
  if (ext === 'docx' && !isZip) throw fail('DOCX içeriği doğrulanamadı.', 400, 'MIME');
  if (buffer.subarray(0, 2).toString() === 'MZ') throw fail('Çalıştırılabilir içerik reddedildi.', 400, 'DOSYA_TURU');
  let detected = mime || 'application/octet-stream';
  if (isPdf) detected = 'application/pdf';
  else if (isPng) detected = 'image/png';
  else if (isJpg) detected = 'image/jpeg';
  else if (ext === 'docx') detected = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  else if (ext === 'txt') detected = 'text/plain';
  return { ext, mime: detected };
}

async function validateTags(client, typeId, companyId, values) {
  const defs = await client.query(
    `SELECT e.*, t.etiket_kodu, t.veri_tipi, t.referans_tablo, t.referans_alan
     FROM dokuman_tipi_etiketleri e
     JOIN dokuman_etiket_tanimlari t ON t.id = e.etiket_id
     WHERE e.dokuman_tipi_id=$1`,
    [typeId],
  );
  const out = { ...(values || {}) };
  for (const def of defs.rows) {
    const val = out[def.etiket_kodu];
    if (def.zorunlu_mu && (val == null || String(val).trim() === '')) throw fail(`${def.etiket_kodu} zorunlu.`);
    if (val == null || val === '') continue;
    if (def.veri_tipi === 'SAYI' && !Number.isFinite(Number(val))) throw fail(`${def.etiket_kodu} sayı olmalı.`);
    if (def.veri_tipi === 'TARIH' && Number.isNaN(Date.parse(val))) throw fail(`${def.etiket_kodu} geçerli tarih olmalı.`);
    if (def.veri_tipi === 'REFERANS') {
      const ref = REF_TABLES[def.referans_tablo];
      if (!ref) throw fail('Referans tablosu desteklenmiyor.');
      const field = def.referans_alan === 'id' ? 'id' : ref.code;
      const sql = ref.table === 'companies'
        ? `SELECT id, company_id FROM (SELECT id, id AS company_id FROM companies) x WHERE ${field}=$1`
        : `SELECT id, company_id FROM ${ref.table} WHERE ${field}=$1`;
      const found = await client.query(sql, [field === 'id' ? Number(val) : val]);
      if (!found.rows[0]) throw fail(`${def.etiket_kodu} referansı bulunamadı.`);
      if (ref.table !== 'companies' && !require('../utils/firmaScope').kayitFirmaEslesir(companyId, found.rows[0].company_id)) {
        throw fail('Firma dışındaki kayıt referans gösterilemez.', 403, 'FIRMA_KAPSAM');
      }
    }
  }
  return out;
}

async function refreshSearch(client, id) {
  await client.query(
    `UPDATE dokumanlar SET arama_vektoru = to_tsvector('turkish',
        coalesce(dokuman_no,'') || ' ' || coalesce(dosya_adi,'') || ' ' || coalesce(aciklama,'') || ' ' ||
        coalesce(array_to_string(hashtags, ' '),'') || ' ' || coalesce(etiket_degerleri::text,'') || ' ' || coalesce(cikarilan_metin,''))
     WHERE id=$1`,
    [id],
  );
}

async function nextNumber(client, type) {
  const locked = await client.query('SELECT * FROM dokuman_tipleri WHERE id=$1 FOR UPDATE', [type.id]);
  const next = Number(locked.rows[0].son_numara) + 1;
  await client.query('UPDATE dokuman_tipleri SET son_numara=$2 WHERE id=$1', [type.id, next]);
  return `${locked.rows[0].numara_oneki}-${String(next).padStart(8, '0')}`;
}

async function loadType(client, companyId, tip) {
  const r = await client.query(
    'SELECT * FROM dokuman_tipleri WHERE company_id=$1 AND (tip_kodu=$2 OR id::text=$2)',
    [companyId, String(tip || 'GEN')],
  );
  if (!r.rows[0]) throw fail('Doküman tipi bulunamadı.');
  return r.rows[0];
}

async function ensureTypeSeed(client, company) {
  await client.query(
    `INSERT INTO dokuman_tipleri (company_id, firma_kodu, tip_kodu, aciklama, numara_oneki, olusturan)
     SELECT $1, $2, t.tip, t.ad, t.tip, 'sistem'
     FROM (VALUES ('GEN','Genel'),('FIN','Finans'),('SAL','Satış'),('PUR','Satınalma'),('INV','Stok'),
                  ('MNT','Bakım'),('PRD','Üretim'),('KALITE','Kalite'),('IK','İnsan kaynakları'),('SOZLESME','Sözleşme')) AS t(tip, ad)
     WHERE NOT EXISTS (SELECT 1 FROM dokuman_tipleri d WHERE d.company_id=$1 AND d.tip_kodu=t.tip)`,
    [company.id, company.company_code],
  );
  await client.query(
    `INSERT INTO uygulama_dokuman_kurallari (company_id, firma_kodu, modul_kodu, izinli_dokuman_tipleri, ust_modul_kodu, ust_baglanti_alani)
     SELECT $1, $2, m.modul, m.tipler, m.ust, m.alan
     FROM (VALUES
       ('CARI', ARRAY['GEN','FIN','SAL','SOZLESME']::text[], NULL, NULL),
       ('STOK', ARRAY['GEN','INV','PRD']::text[], NULL, NULL),
       ('FATURA', ARRAY['GEN','FIN','SAL','PUR']::text[], 'CARI', 'partner_id'),
       ('SIPARIS', ARRAY['GEN','SAL','SOZLESME']::text[], 'CARI', 'partner_id'),
       ('SATINALMA', ARRAY['GEN','PUR']::text[], 'CARI', 'partner_id'),
       ('URETIM_EMRI', ARRAY['GEN','PRD']::text[], 'STOK', 'item_id'),
       ('BAKIM_EMRI', ARRAY['GEN','MNT']::text[], 'EKIPMAN', 'equipment_id'),
       ('PERSONEL', ARRAY['GEN','IK']::text[], NULL, NULL),
       ('KALITE', ARRAY['GEN','KALITE']::text[], NULL, NULL),
       ('IS_YERI', ARRAY['GEN']::text[], 'FIRMA', 'company_id'),
       ('FIRMA', ARRAY['GEN','SOZLESME']::text[], NULL, NULL),
       ('EKIPMAN', ARRAY['GEN','MNT']::text[], 'LOKASYON', NULL),
       ('LOKASYON', ARRAY['GEN','MNT']::text[], NULL, NULL)
     ) AS m(modul, tipler, ust, alan)
     WHERE NOT EXISTS (SELECT 1 FROM uygulama_dokuman_kurallari k WHERE k.company_id=$1 AND k.modul_kodu=m.modul)`,
    [company.id, company.company_code],
  );
}

function decodeFile(item) {
  if (item.icerik_base64) return Buffer.from(String(item.icerik_base64), 'base64');
  if (item.icerik) return Buffer.from(String(item.icerik), 'utf8');
  throw fail('Dosya içeriği zorunlu.');
}

async function createDocument(client, req, body, fileItem) {
  const company = await companyOf(client, req, body);
  await ensureTypeSeed(client, company);
  const type = await loadType(client, company.id, body.dokuman_tipi || body.tip_kodu || 'GEN');
  await assertTypePermission(client, req, type.id, 'olusturabilir');
  const original = normalizeName(fileItem.dosya_adi || fileItem.orijinal_dosya_adi || body.dosya_adi || 'belge.txt');
  let buffer = decodeFile(fileItem);
  const kind = detectKind(buffer, original, fileItem.mime_tipi || body.mime_tipi);
  const hash = crypto.createHash('sha256').update(buffer).digest('hex');
  await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`${company.id}:${hash}`]);
  const dup = await client.query(
    `SELECT dokuman_no, dosya_adi FROM dokumanlar WHERE company_id=$1 AND hashcode=$2 AND silindi_mi=false LIMIT 1`,
    [company.id, hash],
  );
  const force = body.zorla_yukle === true || body.zorla_yukle === 'true';
  if (dup.rows[0] && !force) {
    throw fail('Aynı dosya bu firmada zaten var.', 409, 'MUKERRER', {
      dokuman_no: dup.rows[0].dokuman_no,
      dosya_adi: dup.rows[0].dosya_adi,
    });
  }
  const wantEncrypt = body.sifreli_mi === true || body.sifrele === true || Boolean(body.sifre);
  if (type.sifreleme_modu === 'SIFRELENEMEZ' && wantEncrypt) throw fail('Bu tip şifrelenemez.');
  if (type.sifreleme_modu === 'SIFRELENMELI' && !body.sifre) throw fail('Bu tip için şifre zorunlu.');
  if (wantEncrypt && !body.sifre) throw fail('Şifreleme için şifre gerekli.');
  let tagInput = body.etiket_degerleri || {};
  if (typeof tagInput === 'string') tagInput = JSON.parse(tagInput || '{}');
  if (body.etiket_json) tagInput = typeof body.etiket_json === 'string' ? JSON.parse(body.etiket_json || '{}') : body.etiket_json;
  const tags = await validateTags(client, type.id, company.id, tagInput);
  const ocr = await extractText(buffer, kind.mime, kind.ext);
  let stored = buffer;
  let compressed = false;
  if (body.sikistir === true) {
    stored = zlib.gzipSync(buffer);
    compressed = true;
  }
  if (wantEncrypt) stored = storage.encryptBuffer(stored, company.company_code, type.tip_kodu);
  const key = storage.buildKey(company.company_code, type.tip_kodu, original);
  await storage.put(key, stored);
  try {
    const no = await nextNumber(client, type);
    const tagsArr = Array.isArray(body.hashtags)
      ? body.hashtags
      : String(body.hashtags || '').split(/[,\s]+/).map((s) => s.replace(/^#/, '')).filter(Boolean);
    const retention = body.saklama_bitis_tarihi || null;
    const ins = await client.query(
      `INSERT INTO dokumanlar (
        company_id, firma_kodu, dokuman_tipi, dokuman_tipi_id, dokuman_no, dil, dosya_adi, orijinal_dosya_adi,
        uzanti, mime_tipi, storage_tipi, dosya_yolu, boyut_byte, sikistirildi_mi, hashcode, sifreli_mi, sifre_hash,
        etiket_degerleri, hashtags, aciklama, fiziksel_yer, cikarilan_metin, gecerlilik_bitis_tarihi, uyari_gun_sayisi,
        saklama_bitis_tarihi, ocr_durumu, revizyon_politikasi, sifreleme_politikasi, olusturan, aktif_revizyon_no
      ) VALUES (
        $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18::jsonb,$19,$20,$21,$22,$23,$24,
        COALESCE($25::date, CURRENT_DATE + ($26 || ' days')::interval), $27, $28, $29, $30, $31
      ) RETURNING *`,
      [
        company.id, company.company_code, type.tip_kodu, type.id, no, body.dil || 'tr', original, original,
        kind.ext, kind.mime, storage.useS3() ? 'S3' : 'YEREL', key, buffer.length, compressed, hash, Boolean(wantEncrypt),
        wantEncrypt ? await bcrypt.hash(String(body.sifre), 10) : null,
        JSON.stringify(tags), tagsArr, body.aciklama || null, body.fiziksel_yer || null, ocr.text || null,
        body.gecerlilik_bitis_tarihi || null, body.uyari_gun_sayisi || 15, retention, String(type.varsayilan_saklama_gun || 365),
        ocr.durum, type.revizyon_aktif_mi, type.sifreleme_modu, userCode(req),
        String(1).padStart(type.revizyon_hane_sayisi || 2, '0'),
      ],
    );
    const doc = ins.rows[0];
    await client.query(
      `INSERT INTO dokuman_revizyonlari
        (dokuman_id, revizyon_no, dosya_adi, orijinal_dosya_adi, uzanti, dosya_yolu, boyut_byte, hashcode, cikarilan_metin, revizyon_aciklamasi, gecerli_mi, onay_tipi, onay_durumu, olusturan)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,true,$11,$12,$13)`,
      [doc.id, doc.aktif_revizyon_no, original, original, kind.ext, key, buffer.length, hash, ocr.text || null, 'İlk kayıt',
        type.varsayilan_onay_tipi, type.varsayilan_onay_tipi === 'ONAYSIZ' ? 'ONAYLANDI' : 'BEKLIYOR', userCode(req)],
    );
    if (body.klasor_id) {
      await client.query(
        `INSERT INTO dokuman_klasor_iliskileri (dokuman_id, klasor_id, kullanici_id) VALUES ($1,$2,$3)`,
        [doc.id, body.klasor_id, req.user?.id || null],
      );
    }
    if (body.kaynak_modul && body.kaynak_id) {
      await linkDocument(client, req, doc, body);
    }
    await refreshSearch(client, doc.id);
    await history(client, doc.id, 'OLUSTUR', no, req.user?.id || null);
    return publicDoc(doc);
  } catch (err) {
    await storage.remove(key);
    throw err;
  }
}

async function getDocument(client, req, id, companyId) {
  const r = await client.query('SELECT * FROM dokumanlar WHERE id=$1', [id]);
  if (!r.rows[0]) throw fail('Doküman bulunamadı.', 404);
  if (companyId && Number(r.rows[0].company_id) !== Number(companyId)) throw fail('Doküman bulunamadı.', 404, 'FIRMA_KAPSAM');
  await assertTypePermission(client, req, r.rows[0].dokuman_tipi_id, 'gorebilir');
  return r.rows[0];
}

async function assertPassword(doc, type, action, password) {
  const flag = {
    goster: type.sifre_goster,
    indir: type.sifre_indir,
    paylas: type.sifre_paylas,
    degistir: type.sifre_degistir,
    sil: type.sifre_sil,
  }[action];
  if (!doc.sifreli_mi || !flag) return;
  if (!password) throw fail('Bu işlem için doküman şifresi gerekli.', 401, 'SIFRE');
  const ok = await bcrypt.compare(String(password), doc.sifre_hash || '');
  if (!ok) throw fail('Doküman şifresi hatalı.', 403, 'SIFRE');
}

async function readPlain(doc) {
  let buf = await storage.get(doc.dosya_yolu);
  if (doc.sifreli_mi) buf = storage.decryptBuffer(buf, doc.firma_kodu, doc.dokuman_tipi);
  if (doc.sikistirildi_mi) buf = zlib.gunzipSync(buf);
  return buf;
}

async function downloadDocument(client, req, id, { preview = false } = {}) {
  const companyId = Number(req.headers?.['x-firma-id'] || req.query?.company_id) || null;
  const signed = storage.verifySigned(id, req.query?.son, req.query?.imza);
  const doc = await getDocument(client, signed ? { ...req, user: req.user } : req, id, companyId);
  if (!signed) await assertTypePermission(client, req, doc.dokuman_tipi_id, preview ? 'gorebilir' : 'indirebilir');
  const type = (await client.query('SELECT * FROM dokuman_tipleri WHERE id=$1', [doc.dokuman_tipi_id])).rows[0];
  await assertPassword(doc, type, preview ? 'goster' : 'indir', req.query?.sifre || req.body?.sifre || req.get?.('x-dokuman-sifre'));
  let buf = await readPlain(doc);
  if (type.filigran_aktif_mi && doc.mime_tipi === 'application/pdf') {
    buf = await applyWatermark(buf, type.filigran_sablonu, {
      kullanici: userCode(req),
      tarih: new Date().toISOString().slice(0, 10),
      dokuman_no: doc.dokuman_no,
      firma: doc.firma_kodu,
    });
  }
  await history(client, doc.id, preview ? 'ONIZLE' : 'INDIR', doc.dokuman_no, req.user?.id || null);
  return { doc, buf, watermarked: Boolean(type.filigran_aktif_mi && doc.mime_tipi === 'application/pdf') };
}

async function listDocuments(client, req) {
  const company = await companyOf(client, req, req.query || {});
  const q = req.query || {};
  const params = [company.id];
  let sql = `SELECT d.*, b.kaynak_modul, b.kaynak_kodu
             FROM dokumanlar d
             LEFT JOIN LATERAL (
               SELECT kaynak_modul, kaynak_kodu FROM dokuman_baglantilari x WHERE x.dokuman_id=d.id ORDER BY x.id LIMIT 1
             ) b ON true
             WHERE d.company_id=$1`;
  const durum = String(q.durum || 'AKTIF').toUpperCase();
  if (durum === 'COP_KUTUSU') sql += ' AND d.silindi_mi=true';
  else sql += ' AND d.silindi_mi=false';
  if (durum === 'ARSIV') sql += ' AND d.arsivlendi_mi=true';
  if (durum === 'AKTIF') sql += ' AND d.arsivlendi_mi=false';
  if (durum === 'SURESI_YAKLASAN') sql += ` AND d.gecerlilik_bitis_tarihi IS NOT NULL AND d.gecerlilik_bitis_tarihi <= CURRENT_DATE + (d.uyari_gun_sayisi || ' days')::interval`;
  if (q.dokuman_tipi) { params.push(q.dokuman_tipi); sql += ` AND d.dokuman_tipi=$${params.length}`; }
  if (q.dokuman_no) { params.push(`%${q.dokuman_no}%`); sql += ` AND d.dokuman_no ILIKE $${params.length}`; }
  if (q.dosya_adi) { params.push(`%${q.dosya_adi}%`); sql += ` AND d.dosya_adi ILIKE $${params.length}`; }
  if (q.olusturan) { params.push(q.olusturan); sql += ` AND d.olusturan=$${params.length}`; }
  if (q.baslangic) { params.push(q.baslangic); sql += ` AND d.olusturma_tarihi >= $${params.length}`; }
  if (q.bitis) { params.push(q.bitis); sql += ` AND d.olusturma_tarihi <= $${params.length}`; }
  if (q.modul) { params.push(q.modul); sql += ` AND EXISTS (SELECT 1 FROM dokuman_baglantilari x WHERE x.dokuman_id=d.id AND x.kaynak_modul=$${params.length})`; }
  if (q.etiket) { params.push(q.etiket); sql += ` AND (d.etiket_degerleri::text ILIKE '%' || $${params.length} || '%' OR $${params.length} = ANY(d.hashtags))`; }
  if (q.q) {
    params.push(q.q);
    sql += ` AND (d.arama_vektoru @@ plainto_tsquery('turkish', $${params.length}) OR d.dokuman_no ILIKE '%' || $${params.length} || '%' OR d.dosya_adi ILIKE '%' || $${params.length} || '%' OR d.cikarilan_metin ILIKE '%' || $${params.length} || '%')`;
  }
  if (q.favori === '1' || q.favori === 'true') sql += ' AND EXISTS (SELECT 1 FROM dokuman_klasor_iliskileri f WHERE f.dokuman_id=d.id AND f.favori_mi=true)';
  if (q.klasor_id) { params.push(q.klasor_id); sql += ` AND EXISTS (SELECT 1 FROM dokuman_klasor_iliskileri f WHERE f.dokuman_id=d.id AND f.klasor_id=$${params.length})`; }
  const sortMap = { dokuman_no: 'd.dokuman_no', dosya_adi: 'd.dosya_adi', olusturma_tarihi: 'd.olusturma_tarihi', id: 'd.id' };
  const sort = sortMap[q.sort] || 'd.id';
  const dir = String(q.dir || 'desc').toLowerCase() === 'asc' ? 'ASC' : 'DESC';
  const limit = Math.min(Number(q.limit) || 200, 500);
  const offset = Math.max(Number(q.offset) || ((Number(q.sayfa) || 1) - 1) * limit, 0);
  params.push(limit, offset);
  sql += ` ORDER BY ${sort} ${dir} LIMIT $${params.length - 1} OFFSET $${params.length}`;
  const rows = await client.query(sql, params);
  return rows.rows.map(publicDoc);
}

async function detail(client, req, id) {
  const companyId = Number(req.headers?.['x-firma-id'] || req.query?.company_id) || null;
  const doc = await getDocument(client, req, id, companyId);
  const [revs, tasks, rels, links, notes, hist, folders] = await Promise.all([
    client.query('SELECT id, dokuman_id, revizyon_no, dosya_adi, revizyon_aciklamasi, gecerli_mi, onay_tipi, onay_durumu, olusturan, olusturma_tarihi FROM dokuman_revizyonlari WHERE dokuman_id=$1 ORDER BY id', [id]),
    client.query('SELECT * FROM dokuman_gorevleri WHERE dokuman_id=$1 ORDER BY id', [id]),
    client.query(`SELECT i.*, d.dokuman_no, d.dosya_adi FROM iliskili_dokumanlar i JOIN dokumanlar d ON d.id=i.iliskili_dokuman_id WHERE i.ana_dokuman_id=$1`, [id]),
    client.query('SELECT * FROM dokuman_baglantilari WHERE dokuman_id=$1 ORDER BY id', [id]),
    client.query('SELECT * FROM dokuman_notlari WHERE dokuman_id=$1 ORDER BY id', [id]),
    client.query('SELECT * FROM dokuman_tarihce WHERE dokuman_id=$1 ORDER BY id', [id]),
    client.query('SELECT * FROM dokuman_klasor_iliskileri WHERE dokuman_id=$1', [id]),
  ]);
  const approvals = revs.rows.length
    ? await client.query('SELECT * FROM dokuman_revizyon_onaylari WHERE revizyon_id = ANY($1::int[]) ORDER BY id', [revs.rows.map((r) => r.id)])
    : { rows: [] };
  return {
    ...publicDoc(doc),
    revizyonlar: revs.rows,
    onaylar: approvals.rows,
    gorevler: tasks.rows,
    iliskili: rels.rows,
    baglantilar: links.rows,
    notlar: notes.rows,
    tarihce: hist.rows,
    klasorler: folders.rows,
  };
}

function lockExpired(doc) {
  if (!doc.uzerine_alan_kullanici_id || !doc.uzerine_alma_tarihi) return true;
  return Date.now() - new Date(doc.uzerine_alma_tarihi).getTime() > 8 * 60 * 60 * 1000;
}

async function checkout(client, req, id, action) {
  const doc = await getDocument(client, req, id, Number(req.headers?.['x-firma-id']) || null);
  await assertTypePermission(client, req, doc.dokuman_tipi_id, 'degistirebilir');
  const uid = req.user?.id || null;
  if (action === 'birak') {
    if (doc.uzerine_alan_kullanici_id && uid && Number(doc.uzerine_alan_kullanici_id) !== Number(uid) && !isAdminUser(req.user || {})) {
      throw fail('Kilit başka kullanıcıda.', 409, 'KILIT');
    }
    const r = await client.query(
      `UPDATE dokumanlar SET uzerine_alan_kullanici_id=NULL, uzerine_alma_tarihi=NULL WHERE id=$1 RETURNING *`,
      [id],
    );
    await history(client, id, 'KILIT_BIRAK', null, uid);
    return publicDoc(r.rows[0]);
  }
  if (!lockExpired(doc) && doc.uzerine_alan_kullanici_id && uid && Number(doc.uzerine_alan_kullanici_id) !== Number(uid)) {
    throw fail('Doküman başka kullanıcı tarafından kilitli.', 409, 'KILIT');
  }
  const r = await client.query(
    `UPDATE dokumanlar SET uzerine_alan_kullanici_id=$2, uzerine_alma_tarihi=now() WHERE id=$1 RETURNING *`,
    [id, uid],
  );
  await history(client, id, 'KILIT', null, uid);
  return publicDoc(r.rows[0]);
}

async function addRevision(client, req, id, body) {
  const doc = await getDocument(client, req, id, Number(req.headers?.['x-firma-id']) || body.company_id || null);
  await assertTypePermission(client, req, doc.dokuman_tipi_id, 'degistirebilir');
  const typeCheck = await client.query('SELECT * FROM dokuman_tipleri WHERE id=$1', [doc.dokuman_tipi_id]);
  await assertPassword(doc, typeCheck.rows[0], 'degistir', body.sifre);
  await client.query('SELECT id FROM dokumanlar WHERE id=$1 FOR UPDATE', [id]);
  const locked = await client.query('SELECT * FROM dokumanlar WHERE id=$1', [id]);
  const current = locked.rows[0];
  if (!lockExpired(current) && current.uzerine_alan_kullanici_id && req.user?.id && Number(current.uzerine_alan_kullanici_id) !== Number(req.user.id)) {
    throw fail('Kilidi alan kullanıcı dışında revizyon eklenemez.', 409, 'KILIT');
  }
  if (!current.revizyon_politikasi) throw fail('Bu dokümanda revizyon kapalı.');
  const type = typeCheck.rows[0];
  const original = normalizeName(body.dosya_adi || 'revizyon.txt');
  const buffer = decodeFile(body);
  const kind = detectKind(buffer, original, body.mime_tipi);
  const hash = crypto.createHash('sha256').update(buffer).digest('hex');
  const count = await client.query('SELECT COUNT(*)::int AS n FROM dokuman_revizyonlari WHERE dokuman_id=$1', [id]);
  const revNo = String(count.rows[0].n + 1).padStart(type.revizyon_hane_sayisi || 2, '0');
  const ocr = await extractText(buffer, kind.mime, kind.ext);
  let stored = buffer;
  if (current.sifreli_mi) stored = storage.encryptBuffer(buffer, current.firma_kodu, current.dokuman_tipi);
  const key = storage.buildKey(current.firma_kodu, current.dokuman_tipi, original);
  await storage.put(key, stored);
  try {
    const onayTipi = body.onay_tipi || type.varsayilan_onay_tipi;
    const ins = await client.query(
      `INSERT INTO dokuman_revizyonlari
        (dokuman_id, revizyon_no, dosya_adi, orijinal_dosya_adi, uzanti, dosya_yolu, boyut_byte, hashcode, cikarilan_metin, revizyon_aciklamasi, gecerli_mi, onay_tipi, onay_durumu, olusturan)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,false,$11,$12,$13) RETURNING id, revizyon_no, onay_durumu, onay_tipi`,
      [id, revNo, original, original, kind.ext, key, buffer.length, hash, ocr.text || null, body.revizyon_aciklamasi || null,
        onayTipi, onayTipi === 'ONAYSIZ' ? 'ONAYLANDI' : 'BEKLIYOR', userCode(req)],
    );
    let approvers = Array.isArray(body.onayci_idler) ? body.onayci_idler : [];
    if (!approvers.length && onayTipi !== 'ONAYSIZ' && type.varsayilan_onay_grubu_kodu) {
      const grup = await client.query(
        `SELECT id FROM users WHERE group_code=$1 AND COALESCE(is_active, TRUE)=TRUE`,
        [type.varsayilan_onay_grubu_kodu],
      );
      approvers = grup.rows.map((x) => x.id);
    }
    if (approvers.length) await approval.assignApprovers(client, ins.rows[0].id, approvers, type.varsayilan_onay_grubu_kodu);
    if (onayTipi === 'ONAYSIZ') await publishRevision(client, req, id, ins.rows[0].id);
    await history(client, id, 'REVIZYON', revNo, req.user?.id || null);
    return ins.rows[0];
  } catch (err) {
    await storage.remove(key);
    throw err;
  }
}

async function publishRevision(client, req, docId, revId) {
  const rev = await client.query('SELECT * FROM dokuman_revizyonlari WHERE id=$1 AND dokuman_id=$2', [revId, docId]);
  if (!rev.rows[0]) throw fail('Revizyon bulunamadı.', 404);
  await client.query('UPDATE dokuman_revizyonlari SET gecerli_mi=false WHERE dokuman_id=$1', [docId]);
  await client.query(`UPDATE dokuman_revizyonlari SET gecerli_mi=true, onay_durumu='ONAYLANDI' WHERE id=$1`, [revId]);
  await client.query(
    `UPDATE dokumanlar SET aktif_revizyon_no=$2, dosya_adi=$3, orijinal_dosya_adi=$4, uzanti=$5, dosya_yolu=$6,
       boyut_byte=$7, hashcode=$8, cikarilan_metin=$9, uzerine_alan_kullanici_id=NULL, uzerine_alma_tarihi=NULL,
       degistiren=$10, degistirme_tarihi=now()
     WHERE id=$1`,
    [docId, rev.rows[0].revizyon_no, rev.rows[0].dosya_adi, rev.rows[0].orijinal_dosya_adi, rev.rows[0].uzanti,
      rev.rows[0].dosya_yolu, rev.rows[0].boyut_byte, rev.rows[0].hashcode, rev.rows[0].cikarilan_metin, userCode(req)],
  );
  await refreshSearch(client, docId);
  await history(client, docId, 'YAYINLA', rev.rows[0].revizyon_no, req.user?.id || null);
}

async function decideRevision(client, req, docId, revId, body) {
  const doc = await getDocument(client, req, docId, Number(req.headers?.['x-firma-id']) || null);
  await assertTypePermission(client, req, doc.dokuman_tipi_id, 'yayinlayabilir');
  const userId = req.user?.id || body.kullanici_id;
  if (!userId) throw fail('Onay için kullanıcı gerekli.');
  const result = await approval.decide(client, revId, userId, body.karar, body.yorum);
  if (result.sonuc === 'ONAYLANDI') await publishRevision(client, req, docId, revId);
  if (result.sonuc === 'REDDEDILDI') {
    await client.query(`UPDATE dokumanlar SET uzerine_alan_kullanici_id=NULL, uzerine_alma_tarihi=NULL WHERE id=$1`, [docId]);
  }
  await history(client, docId, body.karar === 'REDDET' ? 'REDDET' : 'ONAYLA', String(revId), userId);
  return result;
}

async function softDelete(client, req, id) {
  const doc = await getDocument(client, req, id, Number(req.headers?.['x-firma-id']) || null);
  await assertTypePermission(client, req, doc.dokuman_tipi_id, 'silebilir');
  const type = (await client.query('SELECT * FROM dokuman_tipleri WHERE id=$1', [doc.dokuman_tipi_id])).rows[0];
  await assertPassword(doc, type, 'sil', req.body?.sifre || req.query?.sifre);
  await client.query(
    `UPDATE dokumanlar SET silindi_mi=true, silinme_tarihi=now(), silen_kullanici_id=$2 WHERE id=$1`,
    [id, req.user?.id || null],
  );
  await history(client, id, 'COP', doc.dokuman_no, req.user?.id || null);
  return { ok: true };
}

async function restore(client, req, id) {
  const r = await client.query('SELECT * FROM dokumanlar WHERE id=$1', [id]);
  if (!r.rows[0]) throw fail('Doküman bulunamadı.', 404);
  await assertTypePermission(client, req, r.rows[0].dokuman_tipi_id, 'silebilir');
  await client.query(`UPDATE dokumanlar SET silindi_mi=false, silinme_tarihi=NULL, silen_kullanici_id=NULL WHERE id=$1`, [id]);
  await history(client, id, 'GERI_AL', null, req.user?.id || null);
  return { ok: true };
}

async function permanentDelete(client, req, id) {
  const r = await client.query('SELECT * FROM dokumanlar WHERE id=$1', [id]);
  if (!r.rows[0]) throw fail('Doküman bulunamadı.', 404);
  const doc = r.rows[0];
  await assertTypePermission(client, req, doc.dokuman_tipi_id, 'kalici_silebilir');
  if (doc.hukuki_bekletme) throw fail('Hukuki bekletme nedeniyle silinemez.', 409, 'HUKUKI_BEKLETME');
  if (doc.saklama_bitis_tarihi && String(doc.saklama_bitis_tarihi).slice(0, 10) > new Date().toISOString().slice(0, 10)) {
    throw fail('Saklama süresi dolmadan kalıcı silinemez.', 409, 'SAKLAMA');
  }
  const revs = await client.query('SELECT dosya_yolu FROM dokuman_revizyonlari WHERE dokuman_id=$1', [id]);
  await history(client, id, 'KALICI_SIL', doc.dokuman_no, req.user?.id || null);
  await client.query('DELETE FROM dokumanlar WHERE id=$1', [id]);
  const paths = new Set([doc.dosya_yolu, ...revs.rows.map((x) => x.dosya_yolu)]);
  for (const p of paths) await storage.remove(p);
  return { ok: true };
}

async function resolveSource(client, companyId, modul, kaynakId, kaynakKodu) {
  const spec = SOURCES[modul];
  if (!spec) throw fail('Kaynak modül desteklenmiyor.');
  let row;
  if (kaynakId) {
    const r = await client.query(`SELECT * FROM ${spec.table} WHERE id=$1`, [kaynakId]);
    row = r.rows[0];
  } else if (kaynakKodu) {
    const r = await client.query(`SELECT * FROM ${spec.table} WHERE ${spec.code}=$1 LIMIT 1`, [kaynakKodu]);
    row = r.rows[0];
  }
  if (!row) throw fail('Kaynak kayıt bulunamadı.', 404);
  if (spec.company && !require('../utils/firmaScope').kayitFirmaEslesir(companyId, row.company_id)) {
    throw fail('Kaynak kayıt başka firmaya ait.', 403, 'FIRMA_KAPSAM');
  }
  if (modul === 'FIRMA' && Number(row.id) !== Number(companyId)) throw fail('Kaynak kayıt başka firmaya ait.', 403, 'FIRMA_KAPSAM');
  return { spec, row, kod: row[spec.code] || String(row.id) };
}

async function linkDocument(client, req, doc, body) {
  const resolved = await resolveSource(client, doc.company_id, body.kaynak_modul, body.kaynak_id, body.kaynak_kodu);
  const rule = await client.query(
    'SELECT * FROM uygulama_dokuman_kurallari WHERE company_id=$1 AND modul_kodu=$2',
    [doc.company_id, body.kaynak_modul],
  );
  if (rule.rows[0]?.izinli_dokuman_tipleri?.length && !rule.rows[0].izinli_dokuman_tipleri.includes(doc.dokuman_tipi)) {
    throw fail('Bu modül için doküman tipi izinli değil.');
  }
  await client.query(
    `INSERT INTO dokuman_baglantilari (company_id, dokuman_id, kaynak_modul, kaynak_tablo, kaynak_id, kaynak_kodu, aciklama)
     VALUES ($1,$2,$3,$4,$5,$6,$7)
     ON CONFLICT (dokuman_id, kaynak_modul, kaynak_id) DO NOTHING`,
    [doc.company_id, doc.id, body.kaynak_modul, resolved.spec.table, resolved.row.id, resolved.kod, body.aciklama || null],
  );
  await history(client, doc.id, 'BAGLA', `${body.kaynak_modul}:${resolved.kod}`, req.user?.id || null);
  return resolved;
}

async function listBySource(client, req, modul, kaynakKodu, withParents) {
  const company = await companyOf(client, req, req.query || {});
  const resolved = await resolveSource(client, company.id, modul, null, kaynakKodu);
  const rows = await client.query(
    `SELECT d.*, b.kaynak_modul, b.kaynak_kodu, b.id AS baglanti_id
     FROM dokuman_baglantilari b
     JOIN dokumanlar d ON d.id = b.dokuman_id
     WHERE b.company_id=$1 AND b.kaynak_modul=$2 AND (b.kaynak_kodu=$3 OR b.kaynak_id=$4) AND d.silindi_mi=false`,
    [company.id, modul, kaynakKodu, resolved.row.id],
  );
  const out = rows.rows.map(publicDoc);
  if (withParents) {
    const rule = await client.query(
      'SELECT * FROM uygulama_dokuman_kurallari WHERE company_id=$1 AND modul_kodu=$2',
      [company.id, modul],
    );
    const parentModule = rule.rows[0]?.ust_modul_kodu;
    const field = rule.rows[0]?.ust_baglanti_alani;
    if (parentModule && field && resolved.row[field]) {
      const parentId = resolved.row[field];
      let parentCode = String(parentId);
      if (parentModule === 'EKIPMAN') {
        const eq = await client.query('SELECT equipment_code FROM mnt_equipment WHERE id=$1 AND company_id=$2', [parentId, company.id]);
        parentCode = eq.rows[0]?.equipment_code || parentCode;
        const parentDocs = await client.query(
          `SELECT d.*, b.kaynak_modul, b.kaynak_kodu FROM dokuman_baglantilari b
           JOIN dokumanlar d ON d.id=b.dokuman_id
           WHERE b.company_id=$1 AND b.kaynak_modul='EKIPMAN' AND b.kaynak_id=$2 AND d.silindi_mi=false`,
          [company.id, parentId],
        );
        out.push(...parentDocs.rows.map((r) => ({ ...publicDoc(r), ust_kayit: true })));
        const loc = await client.query(
          `SELECT l.id, l.location_code FROM mnt_location_equipment le
           JOIN mnt_locations l ON l.id=le.location_id WHERE le.equipment_id=$1 LIMIT 1`,
          [parentId],
        );
        if (loc.rows[0]) {
          const locDocs = await client.query(
            `SELECT d.*, b.kaynak_modul, b.kaynak_kodu FROM dokuman_baglantilari b
             JOIN dokumanlar d ON d.id=b.dokuman_id
             WHERE b.company_id=$1 AND b.kaynak_modul='LOKASYON' AND b.kaynak_id=$2 AND d.silindi_mi=false`,
            [company.id, loc.rows[0].id],
          );
          out.push(...locDocs.rows.map((r) => ({ ...publicDoc(r), ust_kayit: true })));
        }
      } else {
        const parentDocs = await client.query(
          `SELECT d.*, b.kaynak_modul, b.kaynak_kodu FROM dokuman_baglantilari b
           JOIN dokumanlar d ON d.id=b.dokuman_id
           WHERE b.company_id=$1 AND b.kaynak_modul=$2 AND b.kaynak_id=$3 AND d.silindi_mi=false`,
          [company.id, parentModule, parentId],
        );
        out.push(...parentDocs.rows.map((r) => ({ ...publicDoc(r), ust_kayit: true, parentCode })));
      }
    }
  }
  return out;
}

async function createShare(client, req, id, body) {
  const doc = await getDocument(client, req, id, Number(req.headers?.['x-firma-id']) || null);
  await assertTypePermission(client, req, doc.dokuman_tipi_id, 'dis_paylasabilir');
  const type = (await client.query('SELECT * FROM dokuman_tipleri WHERE id=$1', [doc.dokuman_tipi_id])).rows[0];
  await assertPassword(doc, type, 'paylas', body.dokuman_sifre);
  const raw = crypto.randomBytes(32).toString('hex');
  const hash = crypto.createHash('sha256').update(raw).digest('hex');
  const ins = await client.query(
    `INSERT INTO dokuman_paylasim_linkleri
      (dokuman_id, token, olusturan_kullanici_id, son_gecerlilik_tarihi, sifre_hash, sadece_goruntule, maksimum_erisim_sayisi)
     VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id, son_gecerlilik_tarihi, sadece_goruntule, maksimum_erisim_sayisi, aktif_mi`,
    [id, hash, req.user?.id || null, body.son_gecerlilik_tarihi || null,
      body.sifre ? await bcrypt.hash(String(body.sifre), 10) : null,
      body.sadece_goruntule !== false, body.maksimum_erisim_sayisi || null],
  );
  await history(client, id, 'PAYLAS', String(ins.rows[0].id), req.user?.id || null);
  return { ...ins.rows[0], token: raw, url: `/api/public/dokuman/${raw}` };
}

async function openShare(client, token, { password, ip, ua, download = false } = {}) {
  const hash = crypto.createHash('sha256').update(String(token)).digest('hex');
  const link = await client.query('SELECT * FROM dokuman_paylasim_linkleri WHERE token=$1 FOR UPDATE', [hash]);
  const row = link.rows[0];
  if (!row || !row.aktif_mi) throw fail('Paylaşım bağlantısı geçersiz.', 404, 'PAYLASIM');
  if (row.son_gecerlilik_tarihi && new Date(row.son_gecerlilik_tarihi).getTime() < Date.now()) {
    throw fail('Paylaşım bağlantısının süresi dolmuş.', 410, 'PAYLASIM');
  }
  if (row.maksimum_erisim_sayisi != null && row.mevcut_erisim_sayisi >= row.maksimum_erisim_sayisi) {
    throw fail('Paylaşım erişim limiti dolmuş.', 429, 'PAYLASIM');
  }
  if (row.sifre_hash) {
    const ok = password && await bcrypt.compare(String(password), row.sifre_hash);
    if (!ok) throw fail('Paylaşım şifresi gerekli veya hatalı.', 401, 'PAYLASIM');
  }
  if (download && row.sadece_goruntule) throw fail('Bu bağlantı yalnızca görüntülemeye izin verir.', 403, 'PAYLASIM');
  await client.query('UPDATE dokuman_paylasim_linkleri SET mevcut_erisim_sayisi=mevcut_erisim_sayisi+1 WHERE id=$1', [row.id]);
  await client.query(
    `INSERT INTO dokuman_paylasim_loglari (paylasim_link_id, ip_adresi, user_agent, islem_tipi) VALUES ($1,$2,$3,$4)`,
    [row.id, ip || null, ua || null, download ? 'INDIR' : 'GORUNTULE'],
  );
  const doc = (await client.query('SELECT * FROM dokumanlar WHERE id=$1', [row.dokuman_id])).rows[0];
  const type = (await client.query('SELECT * FROM dokuman_tipleri WHERE id=$1', [doc.dokuman_tipi_id])).rows[0];
  let buf = await readPlain(doc);
  if (type.filigran_aktif_mi && doc.mime_tipi === 'application/pdf') {
    buf = await applyWatermark(buf, type.filigran_sablonu, {
      kullanici: 'paylasim',
      tarih: new Date().toISOString().slice(0, 10),
      dokuman_no: doc.dokuman_no,
      firma: doc.firma_kodu,
    });
  }
  return { doc: publicDoc(doc), buf, link: row };
}

module.exports = {
  fail,
  publicDoc,
  companyOf,
  createDocument,
  ensureTypeSeed,
  listDocuments,
  detail,
  downloadDocument,
  checkout,
  addRevision,
  decideRevision,
  publishRevision,
  softDelete,
  restore,
  permanentDelete,
  linkDocument,
  listBySource,
  createShare,
  openShare,
  history,
  assertTypePermission,
  getDocument,
  pool,
  SOURCES,
};
