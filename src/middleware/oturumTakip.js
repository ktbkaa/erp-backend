const { runWithRequest } = require('../infra/istekBaglami');
const oturum = require('../services/oturumService');

const SKIP = /^\/(auth\/login|auth\/refresh|health|ready)/;
const MUTATING = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

function oturumTakip(req, res, next) {
  if (SKIP.test(req.path || '')) return next();
  if (!req.user) return next();

  oturum.sessionForRequest(req).then(async (session) => {
    if (session && ['Atildi', 'Kapali'].includes(session.status) && session.close_reason) {
      const kicked = session.status === 'Atildi';
      if (kicked || session.closed_by) {
        return res.status(401).json({
          hata: session.close_reason || 'Oturumunuz sonlandırıldı.',
          kod: 'OTURUM_SONLANDI',
        });
      }
    }
    if (session && session.operations_blocked && MUTATING.has(req.method)
      && !String(req.originalUrl || '').includes('/kullanici-takip/')) {
      return res.status(423).json({
        hata: 'İşlemleriniz yönetici tarafından durduruldu. Yeni işlem başlatılamaz.',
        kod: 'ISLEM_DURDURULDU',
      });
    }
    if (session) await oturum.touchSession(session);
    const operationId = session ? await oturum.startOperation(session, req) : null;
    req.sessionRecord = session;
    req.operationId = operationId;
    res.on('finish', () => {
      const iptal = res.statusCode >= 400;
      oturum.finishOperation(operationId, iptal ? 'Hata' : 'Tamamlandi', String(res.statusCode)).catch(() => {});
    });
    runWithRequest({ operationId, sessionId: session?.id || null, userId: req.user.id }, () => next());
  }).catch(next);
}

module.exports = { oturumTakip };
