const express = require('express');
const router = express.Router();
const pool = require('../db');
const { isAdminUser } = require('../src/utils/yetki');
const { isFirmaAdmin, allowedCompanyIdsForReq } = require('../src/utils/firmaYetki');
const trace = require('../src/services/traceService');
const { classifyError } = require('../src/services/traceAnaliz');

function deny(res, err) {
  res.status(err.status || 500).json({ hata: err.message, kod: err.code || null });
}

async function scopeFor(req) {
  if (isAdminUser(req.user)) {
    if (isFirmaAdmin(req.user)) return {};
    const ids = await allowedCompanyIdsForReq(req);
    return Array.isArray(ids) ? { companyIds: ids } : {};
  }
  return { ownUserId: req.user.id };
}

async function assertCanRead(req, row) {
  if (!row) {
    const err = new Error('Trace bulunamadı.');
    err.status = 404;
    throw err;
  }
  if (isAdminUser(req.user)) {
    if (!isFirmaAdmin(req.user) && row.company_id) {
      const ids = await allowedCompanyIdsForReq(req);
      if (Array.isArray(ids) && ids.length && !ids.map(Number).includes(Number(row.company_id))) {
        const err = new Error('Bu firmanın trace kaydını görme yetkiniz yok.');
        err.status = 403;
        err.code = 'FIRMA_YETKI_YOK';
        throw err;
      }
    }
    return;
  }
  if (Number(row.user_id) !== Number(req.user.id)) {
    const err = new Error('Bu trace kaydını görme yetkiniz yok.');
    err.status = 403;
    err.code = 'YETKI_YOK';
    throw err;
  }
}

router.get('/aktif', async (req, res) => {
  try {
    if (!req.user) return res.status(401).json({ hata: 'Kimlik gerekli.' });
    const row = await trace.activeTrace(req.user.id);
    res.json(row || null);
  } catch (err) {
    deny(res, err);
  }
});

router.post('/baslat', async (req, res) => {
  try {
    if (!req.user) return res.status(401).json({ hata: 'Kimlik gerekli.' });
    const targetUserId = req.body?.user_id ? Number(req.body.user_id) : req.user.id;
    if (targetUserId !== Number(req.user.id) && !isAdminUser(req.user)) {
      return res.status(403).json({ hata: 'Başka kullanıcı için trace başlatma yetkiniz yok.', kod: 'YETKI_YOK' });
    }
    const row = await trace.startTrace({
      user: req.user,
      targetUserId,
      sessionId: req.sessionRecord?.id || null,
      companyId: Number(req.get('x-firma-id') || req.body?.company_id) || null,
      plantId: Number(req.body?.plant_id || req.get('x-plant-id')) || null,
      actor: req.user.user_code,
    });
    res.status(201).json(row);
  } catch (err) {
    deny(res, err);
  }
});

router.post('/durdur', async (req, res) => {
  try {
    if (!req.user) return res.status(401).json({ hata: 'Kimlik gerekli.' });
    const targetId = req.body?.user_id ? Number(req.body.user_id) : req.user.id;
    if (targetId !== Number(req.user.id) && !isAdminUser(req.user)) {
      return res.status(403).json({ hata: 'Başka kullanıcının trace kaydını durdurma yetkiniz yok.', kod: 'YETKI_YOK' });
    }
    const active = await trace.rawQuery(
      `SELECT * FROM trace_sessions WHERE user_id=$1 AND status='AKTIF' ORDER BY id DESC LIMIT 1`,
      [targetId],
    );
    if (!active.rows[0]) return res.status(404).json({ hata: 'Aktif trace bulunamadı.' });
    const row = await trace.stopTrace(active.rows[0], req.user.user_code);
    res.json(row);
  } catch (err) {
    deny(res, err);
  }
});

router.post('/olay', async (req, res) => {
  try {
    if (!req.user) return res.status(401).json({ hata: 'Kimlik gerekli.' });
    const active = await trace.activeTrace(req.user.id);
    if (!active) return res.json({ ok: true, kaydedildi: false });
    await trace.recordForCurrent({
      event_type: req.body?.event_type || 'UI',
      user_action: String(req.body?.user_action || 'Arayüz işlemi').slice(0, 120),
      module_name: req.body?.module_name || null,
      screen_id: req.body?.screen_id || null,
      severity: req.body?.severity || 'bilgi',
      error_code: req.body?.error_code || null,
      error_message: req.body?.error_message || null,
      detail_json: {
        ...(req.body?.detail || {}),
        olay_sinifi: req.body?.olay_sinifi || req.body?.detail?.olay_sinifi || 'islem',
      },
    });
    res.json({ ok: true, kaydedildi: true, trace_no: active.trace_no });
  } catch (err) {
    deny(res, err);
  }
});

router.get('/', async (req, res) => {
  try {
    if (!req.user) return res.status(401).json({ hata: 'Kimlik gerekli.' });
    const scope = await scopeFor(req);
    res.json(await trace.listTraces(req.query || {}, scope));
  } catch (err) {
    deny(res, err);
  }
});

router.get('/tanimlar', async (_req, res) => {
  try {
    const r = await pool.query(`SELECT * FROM trace_error_definitions ORDER BY error_code`);
    res.json(r.rows);
  } catch (err) {
    deny(res, err);
  }
});

router.post('/siniflandir', async (req, res) => {
  res.json(classifyError(req.body || {}));
});

router.get('/:id', async (req, res) => {
  try {
    const row = await trace.loadTrace(req.params.id);
    await assertCanRead(req, row);
    await trace.reviewLog(row.id, req.user.user_code, 'INCELE');
    const analysis = await pool.query(
      `SELECT * FROM trace_analyses WHERE trace_id=$1 ORDER BY id DESC LIMIT 1`,
      [row.id],
    );
    const errors = await pool.query(
      `SELECT * FROM trace_errors WHERE trace_id=$1 ORDER BY id`,
      [row.id],
    );
    res.json({
      ...row,
      analiz: analysis.rows[0] || null,
      hatalar: errors.rows,
      teknik_izin: trace.canSeeTechnical(req.user, row),
    });
  } catch (err) {
    deny(res, err);
  }
});

router.get('/:id/senaryo', async (req, res) => {
  try {
    const row = await trace.loadTrace(req.params.id);
    await assertCanRead(req, row);
    await trace.reviewLog(row.id, req.user.user_code, 'SENARYO');
    const senaryo = await trace.buildSenaryo(row.id, trace.canSeeTechnical(req.user, row));
    res.json({ trace: row, ...senaryo });
  } catch (err) {
    deny(res, err);
  }
});

router.get('/:id/olaylar', async (req, res) => {
  try {
    const row = await trace.loadTrace(req.params.id);
    await assertCanRead(req, row);
    res.json(await trace.listEvents(row.id, req.query || {}, trace.canSeeTechnical(req.user, row)));
  } catch (err) {
    deny(res, err);
  }
});

router.get('/:id/olaylar/:eventId/cevre', async (req, res) => {
  try {
    const row = await trace.loadTrace(req.params.id);
    await assertCanRead(req, row);
    await trace.flushQueue();
    const cur = await pool.query(`SELECT seq_no FROM trace_events WHERE id=$1 AND trace_id=$2`, [req.params.eventId, row.id]);
    if (!cur.rows[0]) return res.status(404).json({ hata: 'Olay bulunamadı.' });
    const seq = cur.rows[0].seq_no;
    const around = await pool.query(
      `SELECT * FROM trace_events WHERE trace_id=$1 AND seq_no BETWEEN $2 AND $3 ORDER BY seq_no`,
      [row.id, Math.max(1, seq - 8), seq + 8],
    );
    res.json(around.rows);
  } catch (err) {
    deny(res, err);
  }
});

router.get('/:id/disa-aktar', async (req, res) => {
  try {
    const row = await trace.loadTrace(req.params.id);
    await assertCanRead(req, row);
    await trace.reviewLog(row.id, req.user.user_code, 'DISA_AKTAR');
    const senaryo = await trace.buildSenaryo(row.id, trace.canSeeTechnical(req.user, row));
    res.json({ trace: row, olaylar: senaryo.adimlar, script: senaryo.script });
  } catch (err) {
    deny(res, err);
  }
});

router.delete('/:id', async (_req, res) => {
  res.status(405).json({ hata: 'Trace kayıtları silinemez.', kod: 'TRACE_SILINEMEZ' });
});

router.post('/:id/durdur', async (req, res) => {
  try {
    const row = await trace.loadTrace(req.params.id);
    await assertCanRead(req, row);
    if (Number(row.user_id) !== Number(req.user.id) && !isAdminUser(req.user)) {
      return res.status(403).json({ hata: 'Bu trace kaydını durdurma yetkiniz yok.' });
    }
    res.json(await trace.stopTrace(row, req.user.user_code));
  } catch (err) {
    deny(res, err);
  }
});

module.exports = router;
