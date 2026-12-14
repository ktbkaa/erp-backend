const express = require('express');
const router = express.Router();
const pool = require('../db');
const { hashParola } = require('../src/utils/parola');
const { requireAdmin, canScreen } = require('../src/middleware/authorize');
const { sendRouteError } = require('../src/middleware/errorHandler');

const ADMIN_ROLE_SQL = `lower(COALESCE(role,'')) IN ('yonetici','admin','administrator')`;

/** Kalan aktif yönetici sayısı (excludeId hariç). */
async function otherActiveAdminCount(client, excludeId) {
  const r = await client.query(
    `SELECT COUNT(*)::int AS n FROM users
     WHERE id <> $1 AND is_active IS DISTINCT FROM FALSE
       AND (group_code = 'ADMIN' OR ${ADMIN_ROLE_SQL})`,
    [excludeId]
  );
  return r.rows[0].n;
}

function isAdminRow(u) {
  if (!u || u.is_active === false) return false;
  return u.group_code === 'ADMIN'
    || ['yonetici', 'admin', 'administrator'].includes(String(u.role || '').trim().toLowerCase());
}

function sonYoneticiHatasi() {
  const err = new Error('Son aktif yönetici pasifleştirilemez, silinemez veya ADMIN grubundan çıkarılamaz.');
  err.status = 409;
  err.kod = 'SON_YONETICI';
  return err;
}

const PUBLIC_COLS = `
  id, first_name, last_name, email_address, phone, role, title, created_at,
  user_code, username, is_active, group_code, last_login_at,
  profile_image,
  (password_hash IS NOT NULL) AS parola_var
`;

const YETKI_ACTIONS = ['yeni', 'incele', 'duzelt', 'kopyala', 'sil'];

function cleanLoginName(v) {
  if (v == null) return null;
  const s = String(v).trim();
  return s || null;
}

function sanitizeRow(row) {
  if (!row) return row;
  const out = { ...row };
  delete out.password_hash;
  delete out.refresh_token_hash;
  delete out.mfa_secret;
  delete out.mfa_pending_secret;
  if (out.parola_var === undefined && row.password_hash !== undefined) {
    out.parola_var = Boolean(row.password_hash);
  }
  return out;
}

function normalizePermissionRow(y) {
  if (!y || !y.screen_id) return null;
  const actions = {};
  YETKI_ACTIONS.forEach((a) => { actions[a] = Boolean(y[a]); });
  if (y.hepsi) YETKI_ACTIONS.forEach((a) => { actions[a] = true; });
  const erisim = y.erisim === false ? false : true;
  if (!erisim) return null;
  return {
    screen_id: String(y.screen_id),
    erisim: true,
    ...actions,
    hepsi: YETKI_ACTIONS.every((a) => actions[a]),
  };
}

async function loadYetkiler(client, kisiId) {
  const r = await client.query(
    `SELECT screen_id, erisim, can_create AS yeni, incele, duzelt, kopyala, sil
     FROM user_screen_permissions
     WHERE user_id=$1
     ORDER BY screen_id`,
    [kisiId]
  );
  return r.rows.map((row) => ({
    ...row,
    hepsi: YETKI_ACTIONS.every((a) => row[a]),
  }));
}

async function loadCompanyPermissions(client, kisiId) {
  const r = await client.query(
    `SELECT f.id AS company_id, f.company_code, f.company_name
     FROM user_company_permissions k
     JOIN companies f ON f.id = k.company_id
     WHERE k.user_id=$1
     ORDER BY f.company_code`,
    [kisiId]
  );
  return r.rows;
}

async function saveYetkiler(client, kisiId, yetkiler) {
  await client.query(`DELETE FROM user_screen_permissions WHERE user_id=$1`, [kisiId]);
  if (!Array.isArray(yetkiler)) return;
  for (const raw of yetkiler) {
    const y = normalizePermissionRow(raw);
    if (!y) continue;
    await client.query(
      `INSERT INTO user_screen_permissions
        (user_id, screen_id, erisim, can_create, incele, duzelt, kopyala, sil)
       VALUES ($1,$2,TRUE,$3,$4,$5,$6,$7)
       ON CONFLICT (user_id, screen_id) DO UPDATE SET
         erisim=EXCLUDED.erisim,
         can_create=EXCLUDED.can_create, incele=EXCLUDED.incele,
         duzelt=EXCLUDED.duzelt, kopyala=EXCLUDED.kopyala, sil=EXCLUDED.sil`,
      [kisiId, y.screen_id, y.yeni, y.incele, y.duzelt, y.kopyala, y.sil]
    );
  }
}

async function saveCompanyPermissions(client, kisiId, companies) {
  const ids = [];
  if (Array.isArray(companies)) {
    for (const raw of companies) {
      const id = Number(raw?.company_id ?? raw?.id ?? raw);
      if (id) ids.push(id);
    }
  }
  await require('../src/services/licenseService').assertSeatLimit(client, kisiId, ids);
  await client.query(`DELETE FROM user_company_permissions WHERE user_id=$1`, [kisiId]);
  if (!Array.isArray(companies)) return;
  const seen = new Set();
  for (const raw of companies) {
    const id = Number(raw?.company_id ?? raw?.id ?? raw);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    await client.query(
      `INSERT INTO user_company_permissions (user_id, company_id)
       VALUES ($1,$2) ON CONFLICT DO NOTHING`,
      [kisiId, id]
    );
  }
}

async function loadSqlPermissions(client, kisiId) {
  const r = await client.query(
    `SELECT can_select, can_insert, can_update, can_delete
     FROM user_sql_permissions WHERE user_id=$1`,
    [kisiId]
  ).catch(() => ({ rows: [] }));
  if (r.rows[0]) {
    return {
      can_select: Boolean(r.rows[0].can_select),
      can_insert: Boolean(r.rows[0].can_insert),
      can_update: Boolean(r.rows[0].can_update),
      can_delete: Boolean(r.rows[0].can_delete),
    };
  }
  return { can_select: true, can_insert: false, can_update: false, can_delete: false };
}

async function saveSqlPermissions(client, kisiId, sqlPerms) {
  if (!sqlPerms || typeof sqlPerms !== 'object') return;
  await client.query(
    `INSERT INTO user_sql_permissions (user_id, can_select, can_insert, can_update, can_delete)
     VALUES ($1,$2,$3,$4,$5)
     ON CONFLICT (user_id) DO UPDATE SET
       can_select=EXCLUDED.can_select,
       can_insert=EXCLUDED.can_insert,
       can_update=EXCLUDED.can_update,
       can_delete=EXCLUDED.can_delete`,
    [
      kisiId,
      sqlPerms.can_select !== false,
      Boolean(sqlPerms.can_insert),
      Boolean(sqlPerms.can_update),
      Boolean(sqlPerms.can_delete),
    ]
  );
}

async function hydrateUser(row) {
  if (!row) return null;
  const out = sanitizeRow(row);
  out.yetkiler = await loadYetkiler(pool, row.id);
  out.firma_yetkileri = await loadCompanyPermissions(pool, row.id);
  out.sql_permissions = await loadSqlPermissions(pool, row.id);
  return out;
}

function clipProfilResmi(v) {
  if (v == null || v === '') return null;
  const s = String(v);
  // ~350KB base64 üstü reddet
  if (s.length > 500000) {
    const err = new Error('Profil resmi çok büyük (max ~350KB).');
    err.status = 400;
    throw err;
  }
  if (!s.startsWith('data:image/')) {
    const err = new Error('Profil resmi data:image/... formatında olmalı.');
    err.status = 400;
    throw err;
  }
  return s;
}

router.get('/', async (req, res) => {
  try {
    // Liste: profile_image gönderme (ağır); yetki sayısı yeterli
    const result = await pool.query(
      `SELECT id, first_name, last_name, email_address, phone, role, title, created_at,
              user_code, username, is_active, group_code, last_login_at,
              (password_hash IS NOT NULL) AS parola_var,
              (profile_image IS NOT NULL AND profile_image <> '') AS profil_var
       FROM users ORDER BY id DESC`
    );
    res.json(result.rows.map(sanitizeRow));
  } catch (err) {
    console.error('Kişi listeleme hatası:', err);
    res.status(500).json({ hata: 'Kişiler çekilirken bir pürüz çıktı.' });
  }
});

router.get('/:id', async (req, res) => {
  try {
    const kendisi = req.user && String(req.user.id) === String(req.params.id);
    if (req.user && !kendisi && !(await canScreen(req, ['kullanicilar']))) {
      return res.status(403).json({ hata: 'Kullanıcı kartı için ekran yetkisi yok (kullanicilar).', kod: 'YETKI_YOK' });
    }
    const result = await pool.query(
      `SELECT ${PUBLIC_COLS} FROM users WHERE id=$1`,
      [req.params.id]
    );
    if (!result.rows[0]) return res.status(404).json({ hata: 'Kullanıcı bulunamadı.' });
    res.json(await hydrateUser(result.rows[0]));
  } catch (err) {
    if (err.code === '23503') {
                return res.status(409).json({
                    hata: 'Kayıt bağlı veriler nedeniyle silinemedi veya güncellenemedi. Önce ilişkili kayıtları kaldırın.',
                    kod: 'ERR-FK-23503',
                });
            }
    sendRouteError(res, err);
  }
});

router.post('/', requireAdmin, async (req, res) => {
  const client = await pool.connect();
  try {
    const {
      first_name, last_name, email_address: eposta, phone: telefon, role, title,
      user_code, username, is_active, group_code,
      sifre, parola, password, profile_image, yetkiler, firma_yetkileri, companies,
      sql_permissions,
    } = req.body;
    if (!first_name || !last_name) {
      return res.status(400).json({ hata: 'ad ve soyad zorunludur.' });
    }

    const loginAdi = cleanLoginName(username) || cleanLoginName(user_code);
    const kod = cleanLoginName(user_code) || loginAdi;
    if (!kod) {
      return res.status(400).json({ hata: 'username (veya user_code) zorunludur.' });
    }

    const plain = sifre || parola || password || null;
    const hash = plain ? hashParola(plain) : null;
    const avatar = profile_image === undefined ? null : clipProfilResmi(profile_image);
    const firmaList = firma_yetkileri !== undefined ? firma_yetkileri : companies;

    await client.query('BEGIN');
    const result = await client.query(
      `
      INSERT INTO users (
        first_name, last_name, email_address, phone, role, title,
        user_code, username, is_active, group_code, password_hash, profile_image
      )
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,COALESCE($9,TRUE),$10,$11,$12)
      RETURNING ${PUBLIC_COLS}
      `,
      [
        first_name, last_name, eposta || null, telefon || null,
        role || 'Personel', title || null,
        kod, loginAdi || kod, is_active, group_code || null, hash, avatar,
      ]
    );
    const row = result.rows[0];
    await saveYetkiler(client, row.id, yetkiler);
    await saveCompanyPermissions(client, row.id, firmaList);
    if (sql_permissions !== undefined) {
      await saveSqlPermissions(client, row.id, sql_permissions);
    }
    await client.query('COMMIT');
    res.status(201).json(await hydrateUser(row));
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    if (err.status) return res.status(err.status).json({ hata: err.message, kod: err.kod || err.code || null });
    console.error('Kişi kayıt hatası:', err);
    if (err.status) return res.status(err.status).json({ hata: err.message });
    if (err.code === '23505') {
      return res.status(409).json({ hata: 'Bu kullanıcı adı / kod zaten kayıtlı.', detay: err.detail });
    }
    res.status(500).json({ hata: 'Kişi eklenirken bir pürüz çıktı.', detay: err.message });
  } finally {
    client.release();
  }
});

router.put('/:id', requireAdmin, async (req, res) => {
  const client = await pool.connect();
  try {
    const {
      first_name, last_name, email_address: eposta, phone: telefon, role, title,
      user_code, username, is_active, group_code,
      sifre, parola, password, profile_image, yetkiler, firma_yetkileri, companies,
      sql_permissions,
    } = req.body;

    const loginAdi = username !== undefined ? cleanLoginName(username) : undefined;
    const kod = user_code !== undefined ? cleanLoginName(user_code) : undefined;
    const plain = sifre || parola || password;
    const hash = plain ? hashParola(plain) : null;
    const touchAvatar = profile_image !== undefined;
    const avatarVal = !touchAvatar
      ? null
      : (profile_image === null || profile_image === '' ? null : clipProfilResmi(profile_image));
    const firmaList = firma_yetkileri !== undefined ? firma_yetkileri : companies;

    await client.query('BEGIN');
    const onceki = await client.query(`SELECT * FROM users WHERE id=$1 FOR UPDATE`, [req.params.id]);
    if (isAdminRow(onceki.rows[0])) {
      const sonra = {
        ...onceki.rows[0],
        ...(group_code !== undefined && group_code !== null ? { group_code } : {}),
        ...(role !== undefined && role !== null ? { role } : {}),
        ...(is_active !== undefined && is_active !== null ? { is_active } : {}),
      };
      if (!isAdminRow(sonra) && (await otherActiveAdminCount(client, onceki.rows[0].id)) === 0) {
        throw sonYoneticiHatasi();
      }
    }
    const result = await client.query(
      `
      UPDATE users SET
        first_name = COALESCE($2, first_name),
        last_name = COALESCE($3, last_name),
        email_address = COALESCE($4, email_address),
        phone = COALESCE($5, phone),
        role = COALESCE($6, role),
        title = COALESCE($7, title),
        user_code = COALESCE($8, user_code),
        username = COALESCE($9, username),
        is_active = COALESCE($10, is_active),
        group_code = COALESCE($11, group_code),
        password_hash = CASE WHEN $12::text IS NOT NULL THEN $12 ELSE password_hash END,
        profile_image = CASE WHEN $13::boolean THEN $14 ELSE profile_image END
      WHERE id=$1
      RETURNING ${PUBLIC_COLS}
      `,
      [
        req.params.id, first_name, last_name, eposta, telefon, role, title,
        kod, loginAdi, is_active, group_code,
        hash, touchAvatar, avatarVal,
      ]
    );
    if (!result.rows[0]) {
      await client.query('ROLLBACK');
      return res.status(404).json({ hata: 'Kullanıcı bulunamadı.' });
    }
    if (yetkiler !== undefined) {
      await saveYetkiler(client, Number(req.params.id), yetkiler);
    }
    if (firmaList !== undefined) {
      await saveCompanyPermissions(client, Number(req.params.id), firmaList);
    }
    if (sql_permissions !== undefined) {
      await saveSqlPermissions(client, Number(req.params.id), sql_permissions);
    }
    await client.query('COMMIT');
    res.json(await hydrateUser(result.rows[0]));
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    if (err.status) return res.status(err.status).json({ hata: err.message, kod: err.kod || err.code || null });
    if (err.code === '23505') {
      return res.status(409).json({ hata: 'Bu kullanıcı adı / kod zaten kayıtlı.', detay: err.detail });
    }
    sendRouteError(res, err);
  } finally {
    client.release();
  }
});

router.delete('/:id', requireAdmin, async (req, res) => {
  try {
    const hedef = await pool.query('SELECT * FROM users WHERE id=$1', [req.params.id]);
    if (isAdminRow(hedef.rows[0]) && (await otherActiveAdminCount(pool, hedef.rows[0].id)) === 0) {
      const e = sonYoneticiHatasi();
      return res.status(e.status).json({ hata: e.message, kod: e.kod });
    }
    const result = await pool.query('DELETE FROM users WHERE id=$1 RETURNING id', [req.params.id]);
    if (!result.rows[0]) return res.status(404).json({ hata: 'Kullanıcı bulunamadı.' });
    res.json({ is_deleted: true, id: Number(req.params.id) });
  } catch (err) {
    if (err.code === '23503') {
                return res.status(409).json({
                    hata: 'Kayıt bağlı veriler nedeniyle silinemedi veya güncellenemedi. Önce ilişkili kayıtları kaldırın.',
                    kod: 'ERR-FK-23503',
                });
            }
    sendRouteError(res, err);
  }
});

module.exports = router;
