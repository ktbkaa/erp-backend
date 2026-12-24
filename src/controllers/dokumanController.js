'use strict';

const svc = require('../services/dokumanService');
const storage = require('../services/storageService');
const lifecycle = require('../services/lifecycleService');
const pool = require('../../db');
const { isAdminUser } = require('../utils/yetki');

function moduleList(user) {
  const v = user?.module_permissions;
  if (Array.isArray(v)) return v;
  if (typeof v === 'string') {
    try { return JSON.parse(v); } catch (_) { return ['*']; }
  }
  return ['*'];
}

function denyIfUnauthorized(req, res) {
  if (!req.user || isAdminUser(req.user)) return false;
  const mods = moduleList(req.user);
  if (mods.includes('*') || mods.includes('dokuman')) return false;
  res.status(403).json({ hata: 'Doküman işlemi için yetki yok.', kod: 'YETKI_YOK' });
  return true;
}

function sendErr(res, err) {
  const status = err.status || 400;
  const body = { hata: err.message, kod: err.kod || 'DOKUMAN_HATA' };
  if (err.dokuman_no) body.dokuman_no = err.dokuman_no;
  if (err.dosya_adi) body.dosya_adi = err.dosya_adi;
  res.status(status).json(body);
}

async function withTx(fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

function filesFrom(body) {
  if (Array.isArray(body.dosyalar) && body.dosyalar.length) return body.dosyalar;
  if (typeof body.icerik_base64 === 'string' && body.icerik_base64.trim().startsWith('[')) {
    try { return JSON.parse(body.icerik_base64); } catch (_) { /* tek dosya */ }
  }
  return [body];
}

async function create(req, res) {
  try {
    const created = [];
    for (const file of filesFrom(req.body || {})) {
      created.push(await withTx((client) => svc.createDocument(client, req, { ...(req.body || {}), ...file }, file)));
    }
    res.status(201).json(created.length === 1 ? created[0] : { kayitlar: created });
  } catch (err) { sendErr(res, err); }
}

async function list(req, res) {
  try {
    res.json(await svc.listDocuments(pool, req));
  } catch (err) { sendErr(res, err); }
}

async function getOne(req, res) {
  try { res.json(await svc.detail(pool, req, req.params.id)); }
  catch (err) { sendErr(res, err); }
}

async function patch(req, res) {
  try {
    const row = await withTx(async (client) => {
      const doc = await svc.getDocument(client, req, req.params.id, Number(req.headers['x-firma-id']) || null);
      await svc.assertTypePermission(client, req, doc.dokuman_tipi_id, 'degistirebilir');
      const b = req.body || {};
      if (b.revizyon_aktif_mi != null || b.sifreleme_modu != null) {
        throw svc.fail('Revizyon ve şifreleme politikası doküman oluştuktan sonra değiştirilemez.');
      }
      const r = await client.query(
        `UPDATE dokumanlar SET aciklama=COALESCE($2, aciklama), fiziksel_yer=COALESCE($3, fiziksel_yer),
           gecerlilik_bitis_tarihi=COALESCE($4, gecerlilik_bitis_tarihi),
           saklama_bitis_tarihi=COALESCE($5, saklama_bitis_tarihi),
           hukuki_bekletme=COALESCE($6, hukuki_bekletme),
           arsivlendi_mi=COALESCE($7, arsivlendi_mi),
           arsiv_bitis_tarihi=COALESCE($8, arsiv_bitis_tarihi),
           arsivleyen=CASE WHEN $7=true THEN $9 ELSE arsivleyen END,
           arsivleme_tarihi=CASE WHEN $7=true THEN now() ELSE arsivleme_tarihi END,
           etiket_degerleri=COALESCE($10::jsonb, etiket_degerleri),
           degistiren=$9, degistirme_tarihi=now()
         WHERE id=$1 RETURNING *`,
        [req.params.id, b.aciklama, b.fiziksel_yer, b.gecerlilik_bitis_tarihi, b.saklama_bitis_tarihi,
          b.hukuki_bekletme, b.arsivlendi_mi, b.arsiv_bitis_tarihi, req.user?.user_code || null,
          b.etiket_degerleri ? JSON.stringify(b.etiket_degerleri) : null],
      );
      if (b.not_metni) {
        await client.query(
          'INSERT INTO dokuman_notlari (dokuman_id, not_metni, olusturan) VALUES ($1,$2,$3)',
          [req.params.id, b.not_metni, req.user?.user_code || null],
        );
      }
      await svc.history(client, req.params.id, 'GUNCELLE', null, req.user?.id || null);
      return svc.publicDoc(r.rows[0]);
    });
    res.json(row);
  } catch (err) { sendErr(res, err); }
}

async function download(req, res) {
  if (denyIfUnauthorized(req, res)) return;
  try {
    const preview = req.query.onizleme === '1' || req.query.onizleme === 'true';
    const out = await withTx((client) => svc.downloadDocument(client, req, req.params.id, { preview }));
    res.setHeader('Content-Type', out.doc.mime_tipi || 'application/octet-stream');
    res.setHeader('Content-Disposition', `${preview ? 'inline' : 'attachment'}; filename="${encodeURIComponent(out.doc.orijinal_dosya_adi)}"`);
    res.setHeader('X-Dosya-Yolu', 'gizli');
    res.send(out.buf);
  } catch (err) { sendErr(res, err); }
}

async function signed(req, res) {
  try {
    await svc.getDocument(pool, req, req.params.id, Number(req.headers['x-firma-id']) || null);
    res.json(storage.signedUrl(req.params.id, Number(req.query.sure) || 120));
  } catch (err) { sendErr(res, err); }
}

async function lock(req, res) {
  try {
    res.json(await withTx((client) => svc.checkout(client, req, req.params.id, req.body?.islem || 'al')));
  } catch (err) { sendErr(res, err); }
}

async function favorite(req, res) {
  try {
    const row = await withTx(async (client) => {
      const doc = await svc.getDocument(client, req, req.params.id, Number(req.headers['x-firma-id']) || null);
      let folderId = req.body?.klasor_id;
      if (!folderId) {
        const existing = await client.query('SELECT klasor_id FROM dokuman_klasor_iliskileri WHERE dokuman_id=$1 LIMIT 1', [doc.id]);
        folderId = existing.rows[0]?.klasor_id;
      }
      if (!folderId) {
        const created = await client.query(
          `INSERT INTO dokuman_klasorleri (company_id, firma_kodu, klasor_adi, klasor_tipi, sahip_kullanici_id)
           VALUES ($1,$2,'Favoriler','OZEL_KULLANICI',$3) RETURNING id`,
          [doc.company_id, doc.firma_kodu, req.user?.id || null],
        );
        folderId = created.rows[0].id;
      }
      const found = await client.query(
        'SELECT * FROM dokuman_klasor_iliskileri WHERE dokuman_id=$1 AND klasor_id=$2 AND kullanici_id IS NOT DISTINCT FROM $3',
        [doc.id, folderId, req.user?.id || null],
      );
      if (found.rows[0]) {
        const upd = await client.query(
          'UPDATE dokuman_klasor_iliskileri SET favori_mi = NOT favori_mi WHERE id=$1 RETURNING *',
          [found.rows[0].id],
        );
        return upd.rows[0];
      }
      const ins = await client.query(
        `INSERT INTO dokuman_klasor_iliskileri (dokuman_id, klasor_id, favori_mi, kullanici_id) VALUES ($1,$2,true,$3) RETURNING *`,
        [doc.id, folderId, req.user?.id || null],
      );
      return ins.rows[0];
    });
    res.json(row);
  } catch (err) { sendErr(res, err); }
}

async function remove(req, res) {
  if (denyIfUnauthorized(req, res)) return;
  try { res.json(await withTx((client) => svc.softDelete(client, req, req.params.id))); }
  catch (err) { sendErr(res, err); }
}

async function restore(req, res) {
  try { res.json(await withTx((client) => svc.restore(client, req, req.params.id))); }
  catch (err) { sendErr(res, err); }
}

async function purge(req, res) {
  try { res.json(await withTx((client) => svc.permanentDelete(client, req, req.params.id))); }
  catch (err) { sendErr(res, err); }
}

async function detachFolder(req, res) {
  try {
    await pool.query('DELETE FROM dokuman_klasor_iliskileri WHERE dokuman_id=$1 AND klasor_id=$2', [req.params.id, req.params.klasorId]);
    const still = await pool.query('SELECT id, silindi_mi FROM dokumanlar WHERE id=$1', [req.params.id]);
    res.json({ ok: true, dokuman_duruyor: Boolean(still.rows[0]), silindi_mi: still.rows[0]?.silindi_mi || false });
  } catch (err) { sendErr(res, err); }
}

async function addRevision(req, res) {
  if (denyIfUnauthorized(req, res)) return;
  try { res.status(201).json(await withTx((client) => svc.addRevision(client, req, req.params.id, req.body || {}))); }
  catch (err) { sendErr(res, err); }
}

async function decide(req, res) {
  try { res.json(await withTx((client) => svc.decideRevision(client, req, req.params.id, req.params.revId, req.body || {}))); }
  catch (err) { sendErr(res, err); }
}

async function makeCurrent(req, res) {
  try {
    await withTx((client) => svc.publishRevision(client, req, req.params.id, req.params.revId));
    res.json({ ok: true });
  } catch (err) { sendErr(res, err); }
}

async function share(req, res) {
  if (denyIfUnauthorized(req, res)) return;
  try { res.status(201).json(await withTx((client) => svc.createShare(client, req, req.params.id, req.body || {}))); }
  catch (err) { sendErr(res, err); }
}

async function revokeShare(req, res) {
  try {
    await pool.query('UPDATE dokuman_paylasim_linkleri SET aktif_mi=false WHERE id=$1', [req.params.linkId]);
    res.json({ ok: true });
  } catch (err) { sendErr(res, err); }
}

async function addTask(req, res) {
  try {
    const row = await withTx(async (client) => {
      const doc = await svc.getDocument(client, req, req.params.id, Number(req.headers['x-firma-id']) || null);
      const no = `GRV-${Date.now()}`;
      const ins = await client.query(
        `INSERT INTO dokuman_gorevleri (dokuman_id, gorev_no, gorev_adi, gorev_aciklamasi, gorev_turu, son_tarih, olusturan)
         VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
        [doc.id, no, req.body.gorev_adi || 'Görev', req.body.gorev_aciklamasi || null, req.body.gorev_turu || 'OKUMA',
          req.body.son_tarih || null, req.user?.user_code || null],
      );
      const users = Array.isArray(req.body.kullanici_idler) ? req.body.kullanici_idler : [req.body.kullanici_id || req.user?.id].filter(Boolean);
      for (const uid of users) {
        await client.query('INSERT INTO dokuman_gorev_atananlar (gorev_id, kullanici_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [ins.rows[0].id, uid]);
      }
      return ins.rows[0];
    });
    res.status(201).json(row);
  } catch (err) { sendErr(res, err); }
}

async function completeTask(req, res) {
  try {
    const uid = req.user?.id || req.body?.kullanici_id;
    const r = await pool.query(
      `UPDATE dokuman_gorev_atananlar SET tamamlandi_mi=true, tamamlanma_tarihi=now()
       WHERE gorev_id=$1 AND ($2::int IS NULL OR kullanici_id=$2) RETURNING *`,
      [req.params.gorevId, uid || null],
    );
    res.json(r.rows);
  } catch (err) { sendErr(res, err); }
}

async function notifications(req, res) {
  try {
    await lifecycle.runLifecycle(Number(req.headers['x-firma-id']) || null);
    const uid = req.user?.id || null;
    const tasks = await pool.query(
      `SELECT g.*, a.tamamlandi_mi, d.dokuman_no
       FROM dokuman_gorev_atananlar a
       JOIN dokuman_gorevleri g ON g.id=a.gorev_id
       JOIN dokumanlar d ON d.id=g.dokuman_id
       WHERE a.tamamlandi_mi=false AND ($1::int IS NULL OR a.kullanici_id=$1)`,
      [uid],
    );
    const approvals = await pool.query(
      `SELECT o.*, r.dokuman_id, r.revizyon_no, d.dokuman_no
       FROM dokuman_revizyon_onaylari o
       JOIN dokuman_revizyonlari r ON r.id=o.revizyon_id
       JOIN dokumanlar d ON d.id=r.dokuman_id
       WHERE o.durum='BEKLIYOR' AND ($1::int IS NULL OR o.kullanici_id=$1)`,
      [uid],
    );
    const notes = await pool.query(
      `SELECT b.*, d.dokuman_no, d.gecerlilik_bitis_tarihi AS son_tarih
       FROM dokuman_bildirimleri b JOIN dokumanlar d ON d.id = b.dokuman_id
       WHERE ($1::int IS NULL OR b.company_id=$1) ORDER BY b.id DESC ${require('../utils/listeSiniri').listeKuyruk(req, 'LIMIT 200')}`,
      [Number(req.headers['x-firma-id']) || null],
    );
    if (req.query.duz === '1' || req.query.duz === 'true') {
      const etiket = { OKUMA: 'Okuma görevi', KONTROL: 'Kontrol görevi', GUNCELLEME: 'Güncelleme görevi' };
      const satirlar = [
        ...tasks.rows.map((t) => ({
          id: `g${t.id}`, dokuman_no: t.dokuman_no, revizyon_no: null, tur: etiket[t.gorev_turu] || 'Görev', durum: 'Bekliyor', son_tarih: t.son_tarih, aciklama: t.gorev_adi,
        })),
        ...approvals.rows.map((a) => ({
          id: `o${a.id}`, dokuman_no: a.dokuman_no, revizyon_no: a.revizyon_no, tur: 'Revizyon onayı', durum: 'Onay bekliyor', son_tarih: null, aciklama: 'Revizyon onayınızı bekliyor',
        })),
        ...notes.rows.map((n) => ({
          id: `b${n.id}`, dokuman_no: n.dokuman_no || n.dokuman_id, revizyon_no: n.revizyon_no || null,
          tur: n.bildirim_turu === 'SURESI_DOLDU' ? 'Geçerlilik doldu' : (n.bildirim_turu === 'SURESI_YAKLASAN' ? 'Geçerlilik yaklaşıyor' : n.bildirim_turu),
          durum: n.okundu_mu ? 'Okundu' : 'Yeni', son_tarih: n.son_tarih || null, aciklama: n.mesaj || null,
        })),
      ];
      return res.json(satirlar);
    }
    res.json({
      okuma: tasks.rows.filter((t) => t.gorev_turu === 'OKUMA'),
      kontrol: tasks.rows.filter((t) => t.gorev_turu === 'KONTROL'),
      guncelleme: tasks.rows.filter((t) => t.gorev_turu === 'GUNCELLEME'),
      onaylar: approvals.rows,
      yaklasan: notes.rows.filter((n) => n.bildirim_turu === 'SURESI_YAKLASAN'),
      dolan: notes.rows.filter((n) => n.bildirim_turu === 'SURESI_DOLDU'),
    });
  } catch (err) { sendErr(res, err); }
}

async function links(req, res) {
  try {
    res.json(await svc.listBySource(pool, req, req.params.modul, req.params.kaynakKodu, req.query.ust_baglilari_getir === 'true'));
  } catch (err) { sendErr(res, err); }
}

async function addRelation(req, res) {
  try {
    const r = await pool.query(
      `INSERT INTO iliskili_dokumanlar (ana_dokuman_id, iliskili_dokuman_id, olusturan) VALUES ($1,$2,$3) RETURNING *`,
      [req.params.id, req.body.iliskili_dokuman_id, req.user?.user_code || null],
    );
    res.status(201).json(r.rows[0]);
  } catch (err) { sendErr(res, err); }
}

async function removeRelation(req, res) {
  try {
    await pool.query('DELETE FROM iliskili_dokumanlar WHERE ana_dokuman_id=$1 AND iliskili_dokuman_id=$2', [req.params.id, req.params.iliskiliId]);
    const still = await pool.query('SELECT id FROM dokumanlar WHERE id=$1', [req.params.iliskiliId]);
    res.json({ ok: true, dokuman_duruyor: Boolean(still.rows[0]) });
  } catch (err) { sendErr(res, err); }
}

async function addLink(req, res) {
  try {
    const row = await withTx(async (client) => {
      const doc = await svc.getDocument(client, req, req.params.id, Number(req.headers['x-firma-id']) || null);
      await svc.linkDocument(client, req, doc, req.body || {});
      return { ok: true };
    });
    res.status(201).json(row);
  } catch (err) { sendErr(res, err); }
}

async function removeLink(req, res) {
  try {
    await pool.query('DELETE FROM dokuman_baglantilari WHERE id=$1 AND dokuman_id=$2', [req.params.baglantiId, req.params.id]);
    const still = await pool.query('SELECT id FROM dokumanlar WHERE id=$1', [req.params.id]);
    res.json({ ok: true, dokuman_duruyor: Boolean(still.rows[0]) });
  } catch (err) { sendErr(res, err); }
}

async function publicOpen(req, res) {
  try {
    const download = req.method === 'POST' ? req.body?.indir === true : req.query.indir === '1';
    const out = await withTx((client) => svc.openShare(client, req.params.token, {
      password: req.body?.sifre || req.query.sifre,
      ip: req.ip,
      ua: req.get('user-agent'),
      download,
    }));
    res.setHeader('Content-Type', out.doc.mime_tipi || 'application/octet-stream');
    res.setHeader('Content-Disposition', `${download ? 'attachment' : 'inline'}; filename="${encodeURIComponent(out.doc.orijinal_dosya_adi)}"`);
    res.send(out.buf);
  } catch (err) { sendErr(res, err); }
}

module.exports = {
  sendErr,
  create, list, getOne, patch, download, signed, lock, favorite, remove, restore, purge, detachFolder,
  addRevision, decide, makeCurrent, share, revokeShare, addTask, completeTask, notifications,
  links, addRelation, removeRelation, addLink, removeLink, publicOpen,
};
