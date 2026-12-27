const express = require('express');
const router = express.Router();
const pool = require('../db');
const { isAdminUser } = require('../src/utils/yetki');
const { isFirmaAdmin, allowedCompanyIdsForReq } = require('../src/utils/firmaYetki');
const oturum = require('../src/services/oturumService');

function deny(res, err) {
  const status = err.status || 500;
  res.status(status).json({ hata: err.message, kod: err.code || null });
}

function requireTrackerAdmin(req, res, next) {
  if (!isAdminUser(req.user)) return res.status(403).json({ hata: 'Kullanıcı takip ekranı yönetici yetkisi ister.', kod: 'YETKI_YOK' });
  next();
}

async function companyScope(req) {
  if (!req.user || isFirmaAdmin(req.user) || isAdminUser(req.user)) return null;
  const ids = await allowedCompanyIdsForReq(req);
  return Array.isArray(ids) ? ids : null;
}

async function loadSession(id) {
  const r = await pool.query(`SELECT * FROM user_sessions WHERE id=$1`, [id]);
  return r.rows[0] || null;
}

router.get('/', requireTrackerAdmin, async (req, res) => {
  try {
    const ids = await companyScope(req);
    res.json(await oturum.listSessions({ companyIds: ids }));
  } catch (err) {
    deny(res, err);
  }
});

router.get('/ozet', requireTrackerAdmin, async (req, res) => {
  try {
    res.json(await oturum.summary());
  } catch (err) {
    deny(res, err);
  }
});

router.post('/heartbeat', async (req, res) => {
  try {
    const session = await oturum.sessionForRequest(req);
    if (!session) return res.json({ ok: true, session: null });
    if (session.status === 'Atildi') {
      return res.status(401).json({ hata: session.close_reason || 'Oturumunuz sonlandırıldı.', kod: 'OTURUM_SONLANDI' });
    }
    await oturum.touchSession(session);
    const notice = session.operations_blocked
      ? 'İşlemleriniz yönetici tarafından durduruldu.'
      : null;
    const share = await pool.query(
      `SELECT id, status, requester_user_code FROM screen_share_requests
       WHERE session_id=$1 AND status IN ('Bekliyor', 'Kabul')
       ORDER BY id DESC LIMIT 1`,
      [session.id],
    );
    res.json({ ok: true, status: session.status, notice, share: share.rows[0] || null });
  } catch (err) {
    deny(res, err);
  }
});

router.post('/sweep', requireTrackerAdmin, async (req, res) => {
  try {
    const now = req.body?.now ? new Date(req.body.now) : new Date();
    res.json({ sonuc: await oturum.sweepSessions(now) });
  } catch (err) {
    deny(res, err);
  }
});

router.get('/:id', requireTrackerAdmin, async (req, res) => {
  try {
    const session = await loadSession(req.params.id);
    if (!session) return res.status(404).json({ hata: 'Oturum bulunamadı.' });
    res.json(session);
  } catch (err) {
    deny(res, err);
  }
});

router.get('/:id/gecmis', requireTrackerAdmin, async (req, res) => {
  try {
    const r = await pool.query(
      `SELECT * FROM user_session_events WHERE session_id=$1 ORDER BY id DESC LIMIT 1500`,
      [req.params.id],
    );
    res.json(r.rows);
  } catch (err) {
    deny(res, err);
  }
});

router.get('/:id/islem-gecmisi', requireTrackerAdmin, async (req, res) => {
  try {
    const r = await pool.query(
      `SELECT * FROM user_active_operations WHERE session_id=$1 ORDER BY id DESC LIMIT 1500`,
      [req.params.id],
    );
    res.json(r.rows);
  } catch (err) {
    deny(res, err);
  }
});

router.post('/:id/at', requireTrackerAdmin, async (req, res) => {
  try {
    const session = await loadSession(req.params.id);
    if (!session) return res.status(404).json({ hata: 'Oturum bulunamadı.' });
    await oturum.assertCanManage(req.user, session, req.sessionRecord?.id);
    if (session.company_id && !isFirmaAdmin(req.user)) {
      const ids = await allowedCompanyIdsForReq(req);
      if (Array.isArray(ids) && ids.length && !ids.map(Number).includes(Number(session.company_id))) {
        return res.status(403).json({ hata: 'Bu firmadaki oturumu yönetme yetkiniz yok.', kod: 'FIRMA_YETKI_YOK' });
      }
    }
    const report = await oturum.stopOperations(session.id, { keepSession: false });
    await oturum.closeSession(session.id, {
      reason: req.body?.reason || 'Yönetici kullanıcıyı sistemden çıkardı',
      actor: req.user.user_code,
      status: 'Atildi',
    });
    await oturum.recordIntervention(session.id, 'SISTEMDEN_AT', req.user.user_code, req.body?.reason, report);
    res.json({ ok: true, rapor: report, mesaj: 'Kullanıcı sistemden çıkarıldı.' });
  } catch (err) {
    deny(res, err);
  }
});

router.post('/:id/islemleri-durdur', requireTrackerAdmin, async (req, res) => {
  try {
    const session = await loadSession(req.params.id);
    if (!session) return res.status(404).json({ hata: 'Oturum bulunamadı.' });
    await oturum.assertCanManage(req.user, session, req.sessionRecord?.id);
    const report = await oturum.stopOperations(session.id, { keepSession: true });
    await oturum.recordIntervention(session.id, 'ISLEM_DURDUR', req.user.user_code, req.body?.reason, report);
    res.json({ ok: true, rapor: report, mesaj: 'Aktif işlemler durduruldu. Oturum açık kaldı.' });
  } catch (err) {
    deny(res, err);
  }
});

router.post('/:id/izin-ver', requireTrackerAdmin, async (req, res) => {
  try {
    const session = await loadSession(req.params.id);
    if (!session) return res.status(404).json({ hata: 'Oturum bulunamadı.' });
    await oturum.assertCanManage(req.user, session, req.sessionRecord?.id);
    await pool.query(
      `UPDATE user_sessions SET operations_blocked=FALSE, status='Aktif', updated_at=now() WHERE id=$1`,
      [session.id],
    );
    await oturum.eventYaz(pool, session.id, 'ISLEM_IZIN', 'İşlem izni yeniden verildi', req.user.user_code);
    await oturum.recordIntervention(session.id, 'IZIN_VER', req.user.user_code, req.body?.reason, {});
    res.json({ ok: true });
  } catch (err) {
    deny(res, err);
  }
});

router.post('/:id/yenile', requireTrackerAdmin, async (req, res) => {
  try {
    const session = await loadSession(req.params.id);
    if (!session) return res.status(404).json({ hata: 'Oturum bulunamadı.' });
    await oturum.assertCanManage(req.user, session, req.sessionRecord?.id);
    await pool.query(
      `UPDATE user_sessions SET last_activity_at=now(), status='Aktif', updated_at=now() WHERE id=$1`,
      [session.id],
    );
    await oturum.eventYaz(pool, session.id, 'OTURUM_YENILE', null, req.user.user_code);
    await oturum.recordIntervention(session.id, 'YENILE', req.user.user_code, null, {});
    res.json({ ok: true });
  } catch (err) {
    deny(res, err);
  }
});

router.post('/:id/ekran-paylasim', requireTrackerAdmin, async (req, res) => {
  try {
    const session = await loadSession(req.params.id);
    if (!session) return res.status(404).json({ hata: 'Oturum bulunamadı.' });
    await oturum.assertCanManage(req.user, session, req.sessionRecord?.id);
    const ins = await pool.query(
      `INSERT INTO screen_share_requests (session_id, requester_user_code, status)
       VALUES ($1,$2,'Bekliyor') RETURNING *`,
      [session.id, req.user.user_code],
    );
    await oturum.eventYaz(pool, session.id, 'EKRAN_ISTEK', 'Ekran paylaşım isteği', req.user.user_code);
    await oturum.recordIntervention(session.id, 'EKRAN_ISTEK', req.user.user_code, null, { request_id: ins.rows[0].id });
    res.status(201).json(ins.rows[0]);
  } catch (err) {
    deny(res, err);
  }
});

router.get('/paylasim/bekleyen', async (req, res) => {
  try {
    if (!req.user) return res.status(401).json({ hata: 'Kimlik gerekli.' });
    const session = await oturum.sessionForRequest(req);
    if (!session) return res.json([]);
    const r = await pool.query(
      `SELECT * FROM screen_share_requests WHERE session_id=$1 AND status='Bekliyor' ORDER BY id DESC`,
      [session.id],
    );
    res.json(r.rows);
  } catch (err) {
    deny(res, err);
  }
});

router.post('/paylasim/:id/yanit', async (req, res) => {
  try {
    const kabul = Boolean(req.body?.kabul);
    const cur = await pool.query(`SELECT * FROM screen_share_requests WHERE id=$1`, [req.params.id]);
    if (!cur.rows[0]) return res.status(404).json({ hata: 'İstek bulunamadı.' });
    const session = await loadSession(cur.rows[0].session_id);
    if (!session || session.user_id !== req.user?.id) {
      return res.status(403).json({ hata: 'Bu paylaşım isteği size ait değil.' });
    }
    const status = kabul ? 'Kabul' : 'Red';
    const r = await pool.query(
      `UPDATE screen_share_requests SET status=$2, responded_at=now() WHERE id=$1 RETURNING *`,
      [req.params.id, status],
    );
    await oturum.eventYaz(pool, session.id, kabul ? 'EKRAN_KABUL' : 'EKRAN_RED', null, req.user.user_code);
    res.json(r.rows[0]);
  } catch (err) {
    deny(res, err);
  }
});

async function canUseShare(req, share) {
  const session = await loadSession(share.session_id);
  if (!session) return false;
  if (session.user_id === req.user?.id) return true;
  return isAdminUser(req.user);
}

router.post('/paylasim/:id/sinyal', async (req, res) => {
  try {
    const cur = await pool.query(`SELECT * FROM screen_share_requests WHERE id=$1`, [req.params.id]);
    if (!cur.rows[0] || cur.rows[0].status !== 'Kabul') {
      return res.status(409).json({ hata: 'Paylaşım kabul edilmeden sinyal gönderilemez.' });
    }
    if (!(await canUseShare(req, cur.rows[0]))) {
      return res.status(403).json({ hata: 'Bu paylaşım sinyaline erişim yetkiniz yok.' });
    }
    await pool.query(
      `INSERT INTO screen_share_signals (request_id, sender, payload) VALUES ($1,$2,$3)`,
      [req.params.id, req.body?.sender || 'kullanici', JSON.stringify(req.body?.payload || {})],
    );
    if (req.body?.offer_sdp) {
      await pool.query(`UPDATE screen_share_requests SET offer_sdp=$2 WHERE id=$1`, [req.params.id, req.body.offer_sdp]);
    }
    if (req.body?.answer_sdp) {
      await pool.query(`UPDATE screen_share_requests SET answer_sdp=$2 WHERE id=$1`, [req.params.id, req.body.answer_sdp]);
    }
    res.json({ ok: true });
  } catch (err) {
    deny(res, err);
  }
});

router.get('/paylasim/:id/oturum/:sessionId', requireTrackerAdmin, async (req, res) => {
  try {
    const r = await pool.query(
      `SELECT id, status, offer_sdp, answer_sdp FROM screen_share_requests
       WHERE session_id=$1 ORDER BY id DESC LIMIT 1`,
      [req.params.sessionId],
    );
    res.json(r.rows[0] || null);
  } catch (err) {
    deny(res, err);
  }
});

router.get('/paylasim/:id', async (req, res) => {
  try {
    const cur = await pool.query(`SELECT * FROM screen_share_requests WHERE id=$1`, [req.params.id]);
    if (!cur.rows[0]) return res.status(404).json({ hata: 'İstek bulunamadı.' });
    if (!(await canUseShare(req, cur.rows[0]))) {
      return res.status(403).json({ hata: 'Bu paylaşımı görüntüleme yetkiniz yok.' });
    }
    const signals = await pool.query(
      `SELECT * FROM screen_share_signals WHERE request_id=$1 ORDER BY id`,
      [req.params.id],
    );
    res.json({ ...cur.rows[0], signals: signals.rows });
  } catch (err) {
    deny(res, err);
  }
});

router.post('/paylasim/:id/sonlandir', async (req, res) => {
  try {
    const cur = await pool.query(`SELECT * FROM screen_share_requests WHERE id=$1`, [req.params.id]);
    if (!cur.rows[0]) return res.status(404).json({ hata: 'İstek bulunamadı.' });
    const session = await loadSession(cur.rows[0].session_id);
    const owner = session && session.user_id === req.user?.id;
    if (!owner && !isAdminUser(req.user)) return res.status(403).json({ hata: 'Paylaşımı sonlandırma yetkiniz yok.' });
    const r = await pool.query(
      `UPDATE screen_share_requests SET status='Bitti', ended_at=now() WHERE id=$1 RETURNING *`,
      [req.params.id],
    );
    await oturum.eventYaz(pool, session.id, 'EKRAN_BITTI', null, req.user?.user_code);
    res.json(r.rows[0]);
  } catch (err) {
    deny(res, err);
  }
});

router.get('/uzak-kontrol/durum', requireTrackerAdmin, async (_req, res) => {
  res.json({
    destekleniyor: false,
    aciklama: 'Uzaktan klavye ve fare kontrolü tarayıcı güvenlik modeli nedeniyle sunulmaz. Ekran paylaşımı yalnızca kullanıcının onayıyla görüntüleme sağlar.',
  });
});

module.exports = router;
