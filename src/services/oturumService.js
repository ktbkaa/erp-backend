const crypto = require('crypto');
const pool = require('../../db');
const { hashToken } = require('../utils/jwt');
const { isAdminUser } = require('../utils/yetki');
const { auditYaz } = require('./auditService');

const DISCONNECT_MS = 60 * 1000;
const IDLE_KICK_MS = 5 * 60 * 1000;

function parseUa(ua) {
  const text = String(ua || '');
  const os = /Windows/i.test(text) ? 'Windows'
    : /Mac OS|Macintosh/i.test(text) ? 'macOS'
      : /Android/i.test(text) ? 'Android'
        : /iPhone|iPad/i.test(text) ? 'iOS'
          : /Linux/i.test(text) ? 'Linux' : 'Bilinmiyor';
  const browser = /Edg\//i.test(text) ? 'Edge'
    : /Chrome\//i.test(text) ? 'Chrome'
      : /Firefox\//i.test(text) ? 'Firefox'
        : /Safari\//i.test(text) ? 'Safari' : 'Bilinmiyor';
  const device = /Mobile|Android|iPhone/i.test(text) ? 'Mobil' : 'Masaustu';
  return { os, browser, device };
}

function clientIp(req) {
  const fwd = req.get?.('x-forwarded-for');
  if (fwd) return String(fwd).split(',')[0].trim();
  return req.ip || req.socket?.remoteAddress || null;
}

async function eventYaz(client, sessionId, type, detail, actor) {
  await client.query(
    `INSERT INTO user_session_events (session_id, event_type, detail, actor_user_code)
     VALUES ($1,$2,$3,$4)`,
    [sessionId, type, detail || null, actor || null],
  );
}

async function licenseCapacity(client) {
  const r = await client.query(
    `SELECT COALESCE(MAX(max_concurrent_users), 150) AS kapasite
     FROM system_licenses
     WHERE is_active IS DISTINCT FROM FALSE`,
  );
  const n = Number(r.rows[0]?.kapasite);
  return Number.isFinite(n) && n > 0 ? n : 150;
}

async function activeLicenseCount(client) {
  const r = await client.query(
    `SELECT COUNT(*)::int AS n FROM user_sessions
     WHERE license_held = TRUE AND status IN ('Aktif', 'Pasif', 'Askida', 'Koptu')`,
  );
  return r.rows[0].n;
}

async function openSession(user, req, tokens = {}) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(872314)');
    const ua = parseUa(req.get?.('user-agent'));
    const previous = await client.query(
      `SELECT * FROM user_sessions
       WHERE user_id=$1 AND license_held=TRUE AND status IN ('Aktif','Pasif','Askida','Koptu')
         AND COALESCE(device_info,'') = $2 AND COALESCE(browser_name,'') = $3
       FOR UPDATE`,
      [user.id, ua.device, ua.browser],
    );
    for (const old of previous.rows) {
      await releaseLicense(client, old, 'Aynı cihazdan yeniden giriş');
      await client.query(
        `UPDATE user_sessions
         SET status='Kapali', logout_at=now(), close_reason=$2, token_hash=NULL, refresh_token_hash=NULL, updated_at=now()
         WHERE id=$1`,
        [old.id, 'Aynı cihazdan yeniden giriş'],
      );
      await eventYaz(client, old.id, 'CIKIS', 'Aynı cihazdan yeniden giriş önceki oturumu kapattı', user.user_code);
    }
    const kapasite = await licenseCapacity(client);
    const kullanilan = await activeLicenseCount(client);
    if (kullanilan >= kapasite) {
      const err = new Error(`Lisans kapasitesi dolu (${kullanilan} / ${kapasite}). Yeni giriş yapılamaz.`);
      err.status = 409;
      err.code = 'LISANS_DOLU';
      throw err;
    }
    const uid = crypto.randomUUID();
    const companyId = Number(req.get?.('x-firma-id') || req.body?.company_id) || null;
    const ins = await client.query(
      `INSERT INTO user_sessions
        (session_uid, user_id, user_code, company_id, ip_address, device_info, os_name, browser_name,
         user_agent, status, token_hash, refresh_token_hash, license_held)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'Aktif',$10,$11,TRUE)
       RETURNING *`,
      [
        uid, user.id, user.user_code, companyId, clientIp(req), ua.device, ua.os, ua.browser,
        req.get?.('user-agent') || null,
        tokens.access_token ? hashToken(tokens.access_token) : null,
        tokens.refresh_token ? hashToken(tokens.refresh_token) : null,
      ],
    );
    const session = ins.rows[0];
    await eventYaz(client, session.id, 'GIRIS', 'Oturum açıldı', user.user_code);
    await eventYaz(client, session.id, 'LISANS_TAHSIS', `Kapasite ${kapasite}`, user.user_code);
    await client.query(
      `INSERT INTO license_usage_records (session_id, user_id, action, license_capacity, active_count)
       VALUES ($1,$2,'TAHSIS',$3,$4)`,
      [session.id, user.id, kapasite, kullanilan + 1],
    );
    await client.query('COMMIT');
    return session;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

async function releaseLicense(client, session, reason) {
  if (!session.license_held) return;
  await client.query(
    `UPDATE user_sessions SET license_held = FALSE, updated_at = now() WHERE id = $1`,
    [session.id],
  );
  await eventYaz(client, session.id, 'LISANS_SERBEST', reason || null, null);
  const kapasite = await licenseCapacity(client);
  const aktif = await activeLicenseCount(client);
  await client.query(
    `INSERT INTO license_usage_records (session_id, user_id, action, license_capacity, active_count)
     VALUES ($1,$2,'SERBEST',$3,$4)`,
    [session.id, session.user_id, kapasite, aktif],
  );
}

async function closeSession(sessionId, { reason, actor, status = 'Kapali' } = {}) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const cur = await client.query(`SELECT * FROM user_sessions WHERE id=$1 FOR UPDATE`, [sessionId]);
    const session = cur.rows[0];
    if (!session) {
      await client.query('ROLLBACK');
      return null;
    }
    await releaseLicense(client, session, reason);
    await client.query(
      `UPDATE user_sessions
       SET status=$2, logout_at=now(), close_reason=$3, closed_by=$4, operations_blocked=TRUE,
           token_hash=NULL, refresh_token_hash=NULL, updated_at=now()
       WHERE id=$1`,
      [sessionId, status, reason || null, actor || null],
    );
    await eventYaz(client, sessionId, status === 'Atildi' ? 'YONETICI_SONLANDIRMA' : 'CIKIS', reason || null, actor || null);
    await client.query('COMMIT');
    return session;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

async function closeByToken(token, refresh) {
  if (!token && !refresh) return;
  const hashes = [];
  if (token) hashes.push(hashToken(token));
  if (refresh) hashes.push(hashToken(refresh));
  const r = await pool.query(
    `SELECT id FROM user_sessions
     WHERE status <> 'Kapali' AND status <> 'Atildi'
       AND (token_hash = ANY($1::text[]) OR refresh_token_hash = ANY($1::text[]))`,
    [hashes],
  );
  for (const row of r.rows) await closeSession(row.id, { reason: 'Kullanıcı çıkışı', status: 'Kapali' });
}

async function sessionForRequest(req) {
  const sid = req.get?.('x-session-id');
  if (sid) {
    const r = await pool.query(`SELECT * FROM user_sessions WHERE session_uid=$1`, [sid]);
    if (r.rows[0]) return r.rows[0];
  }
  const hdr = req.get?.('authorization') || '';
  const bearer = hdr.startsWith('Bearer ') ? hdr.slice(7).trim() : null;
  if (bearer) {
    const r = await pool.query(
      `SELECT * FROM user_sessions WHERE token_hash=$1 ORDER BY id DESC LIMIT 1`,
      [hashToken(bearer)],
    );
    if (r.rows[0]) return r.rows[0];
  }
  if (req.user?.id) {
    const r = await pool.query(
      // Oturum kimliği/jetonu taşımayan istek (yerel/soft kimlik, betik): yalnız hâlâ açık oturuma bağlanır.
      // Kapanmış/atılmış eski oturum, kimliği açık olan yeni istekleri engellememeli.
      `SELECT * FROM user_sessions WHERE user_id=$1 AND status NOT IN ('Kapali','Atildi') ORDER BY id DESC LIMIT 1`,
      [req.user.id],
    );
    return r.rows[0] || null;
  }
  return null;
}

async function touchSession(session) {
  if (!session || ['Kapali', 'Atildi'].includes(session.status)) return session;
  const next = session.status === 'Koptu' ? 'Aktif' : session.status;
  await pool.query(
    `UPDATE user_sessions SET last_activity_at=now(), status=$2, updated_at=now() WHERE id=$1`,
    [session.id, session.operations_blocked ? 'Askida' : next],
  );
  if (session.status === 'Koptu') await eventYaz(pool, session.id, 'YENIDEN_BAGLANTI', null, session.user_code);
  return session;
}

async function startOperation(session, req) {
  const r = await pool.query(
    `INSERT INTO user_active_operations (session_id, user_id, request_path, method, status)
     VALUES ($1,$2,$3,$4,'Calisiyor') RETURNING id`,
    [session?.id || null, req.user?.id || null, String(req.originalUrl || req.path || '').slice(0, 200), req.method],
  );
  return r.rows[0].id;
}

async function finishOperation(id, status, note) {
  if (!id) return;
  await pool.query(
    `UPDATE user_active_operations SET status=$2, finished_at=now(), result_note=$3 WHERE id=$1 AND finished_at IS NULL`,
    [id, status || 'Tamamlandi', note || null],
  );
}

async function baglaIslemPid(operationId, pid) {
  if (!operationId || !pid) return;
  await pool.query(`UPDATE user_active_operations SET backend_pid=$2 WHERE id=$1`, [operationId, pid]);
}

async function stopOperations(sessionId, { keepSession = true } = {}) {
  const ops = await pool.query(
    `SELECT * FROM user_active_operations WHERE session_id=$1 AND finished_at IS NULL`,
    [sessionId],
  );
  const report = [];
  for (const op of ops.rows) {
    await pool.query(`UPDATE user_active_operations SET cancel_requested=TRUE WHERE id=$1`, [op.id]);
    if (!op.backend_pid) {
      report.push({ id: op.id, path: op.request_path, durum: 'pid yok, işlem kaydı iptal istendi' });
      continue;
    }
    const act = await pool.query(
      `SELECT state, query FROM pg_stat_activity WHERE pid=$1`,
      [op.backend_pid],
    );
    const state = act.rows[0]?.state || '';
    try {
      if (state === 'idle in transaction' || state === 'idle in transaction (aborted)') {
        await pool.query(`SELECT pg_terminate_backend($1)`, [op.backend_pid]);
        report.push({ id: op.id, path: op.request_path, durum: 'açık transaction rollback için bağlantı sonlandırıldı' });
      } else {
        await pool.query(`SELECT pg_cancel_backend($1)`, [op.backend_pid]);
        report.push({ id: op.id, path: op.request_path, durum: 'çalışan sorgu iptal edildi, tamamlanmamış transaction rollback olur' });
      }
      await pool.query(
        `UPDATE user_active_operations SET status='Iptal', finished_at=now(), result_note=$2 WHERE id=$1`,
        [op.id, 'Yönetici durdurdu'],
      );
    } catch (err) {
      report.push({ id: op.id, path: op.request_path, durum: `durdurulamadı: ${err.message}` });
    }
  }
  if (keepSession) {
    await pool.query(
      `UPDATE user_sessions SET operations_blocked=TRUE, status='Askida', updated_at=now() WHERE id=$1`,
      [sessionId],
    );
    await eventYaz(pool, sessionId, 'ISLEM_DURDUR', 'Aktif işlemler durduruldu', null);
  }
  return report;
}

async function sweepSessions(now = new Date()) {
  const rows = await pool.query(
    `SELECT s.*,
            EXISTS (
              SELECT 1 FROM user_active_operations o
              WHERE o.session_id = s.id AND o.finished_at IS NULL
            ) AS aktif_islem
     FROM user_sessions s
     WHERE s.status IN ('Aktif', 'Pasif', 'Askida', 'Koptu')`,
  );
  const sonuc = [];
  for (const s of rows.rows) {
    const idle = now.getTime() - new Date(s.last_activity_at).getTime();
    if (idle >= DISCONNECT_MS && s.status === 'Aktif') {
      await pool.query(`UPDATE user_sessions SET status='Koptu', updated_at=now() WHERE id=$1`, [s.id]);
      await eventYaz(pool, s.id, 'BAGLANTI_KOPTU', 'Aktivite zaman aşımı', null);
      s.status = 'Koptu';
    }
    if (idle >= IDLE_KICK_MS && !s.aktif_islem && ['Koptu', 'Pasif', 'Aktif'].includes(s.status)) {
      await closeSession(s.id, { reason: 'Bağlantı koptu ve aktif işlem yok', status: 'Atildi', actor: 'sistem' });
      sonuc.push({ id: s.id, action: 'atildi' });
    }
  }
  return sonuc;
}

async function listSessions({ companyIds = null } = {}) {
  await sweepSessions();
  const params = [];
  let where = `s.status IN ('Aktif', 'Pasif', 'Askida', 'Koptu')`;
  if (Array.isArray(companyIds) && companyIds.length) {
    params.push(companyIds);
    where += ` AND (s.company_id IS NULL OR s.company_id = ANY($${params.length}::int[]))`;
  }
  const r = await pool.query(
    `SELECT s.id, s.session_uid, s.user_code AS username, u.username AS kullanici_adi,
            u.first_name, u.last_name, u.title,
            c.company_name AS firma, p.plant_name AS is_yeri,
            s.login_at, s.last_activity_at, s.ip_address, s.device_info, s.os_name, s.browser_name,
            s.status, s.operations_blocked, s.company_id,
            EXTRACT(EPOCH FROM (now() - s.login_at))::int AS oturum_suresi_sn,
            (SELECT COUNT(*)::int FROM user_active_operations o WHERE o.session_id=s.id AND o.finished_at IS NULL) AS aktif_islem
     FROM user_sessions s
     JOIN users u ON u.id = s.user_id
     LEFT JOIN companies c ON c.id = s.company_id
     LEFT JOIN plants p ON p.id = s.plant_id
     WHERE ${where}
     ORDER BY s.last_activity_at DESC`,
    params,
  );
  return r.rows.map((row) => ({
    ...row,
    username: row.kullanici_adi || row.username,
    ad_soyad: [row.first_name, row.last_name].filter(Boolean).join(' '),
    sicil: row.title || null,
    oturum_suresi: `${Math.floor((row.oturum_suresi_sn || 0) / 60)} dk`,
  }));
}

async function summary() {
  await sweepSessions();
  const kapasite = await licenseCapacity(pool);
  const kullanilan = await activeLicenseCount(pool);
  const counts = await pool.query(
    `SELECT status, COUNT(*)::int AS n FROM user_sessions
     WHERE status IN ('Aktif', 'Pasif', 'Askida', 'Koptu')
     GROUP BY status`,
  );
  const by = Object.fromEntries(counts.rows.map((r) => [r.status, r.n]));
  return {
    lisans_kapasite: kapasite,
    lisans_kullanilan: kullanilan,
    lisans_bos: Math.max(0, kapasite - kullanilan),
    lisans_oran: kapasite ? Math.round((kullanilan / kapasite) * 1000) / 10 : 0,
    lisans_gosterim: `${kullanilan} / ${kapasite} aktif kullanıcı`,
    aktif: by.Aktif || 0,
    pasif: by.Pasif || 0,
    askida: by.Askida || 0,
    koptu: by.Koptu || 0,
  };
}

async function assertCanManage(actor, session, actorSessionId) {
  if (!isAdminUser(actor)) {
    const err = new Error('Bu işlem için yönetici yetkisi gerekir.');
    err.status = 403;
    err.code = 'YETKI_YOK';
    throw err;
  }
  if (actorSessionId && Number(actorSessionId) === Number(session.id)) {
    const err = new Error('Kendi oturumunuzu yönetici işlemiyle sonlandıramazsınız.');
    err.status = 409;
    err.code = 'KENDI_OTURUM';
    throw err;
  }
  if (session.company_id && actor && !isAdminUser(actor)) {
    const err = new Error('Bu firmanın oturumunu yönetme yetkiniz yok.');
    err.status = 403;
    throw err;
  }
  const target = await pool.query(`SELECT role, group_code, is_active FROM users WHERE id=$1`, [session.user_id]);
  if (isAdminUser({ ...target.rows[0], is_active: true })) {
    const admins = await pool.query(
      `SELECT COUNT(*)::int AS n
       FROM user_sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.license_held = TRUE AND s.status IN ('Aktif','Pasif','Askida','Koptu')
         AND (u.group_code = 'ADMIN' OR lower(COALESCE(u.role,'')) IN ('yonetici','admin','administrator'))`,
    );
    if (admins.rows[0].n <= 1) {
      const err = new Error('Son yönetici oturumu sistemden atılamaz.');
      err.status = 409;
      err.code = 'SON_YONETICI';
      throw err;
    }
  }
}

async function recordIntervention(sessionId, action, actor, reason, report) {
  await pool.query(
    `INSERT INTO user_session_interventions (session_id, action, actor_user_code, reason, report_json)
     VALUES ($1,$2,$3,$4,$5::jsonb)`,
    [sessionId, action, actor || null, reason || null, JSON.stringify(report || {})],
  );
  await auditYaz(pool, {
    tablo: 'user_sessions',
    kayitId: sessionId,
    action,
    kullaniciKodu: actor || null,
    yeni: { reason, report },
  });
}

module.exports = {
  openSession,
  closeSession,
  closeByToken,
  sessionForRequest,
  touchSession,
  startOperation,
  finishOperation,
  baglaIslemPid,
  stopOperations,
  sweepSessions,
  listSessions,
  summary,
  assertCanManage,
  recordIntervention,
  eventYaz,
  parseUa,
  DISCONNECT_MS,
  IDLE_KICK_MS,
};
