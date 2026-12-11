const pool = require('../../db');
const { verifyToken } = require('../utils/jwt');
const { parametreAl, getUser } = require('../utils/yetki');

/**
 * AUTH zorunluluğu:
 * - NODE_ENV=production → her zaman zorunlu (ERP_AUTH_SOFT yok sayılır)
 * - ERP_AUTH_SOFT=1 → soft (lokal/CI)
 * - ERP_AUTH_REQUIRED=true → zorunlu (parametreye bakmadan)
 * - Üretim dışında aynı makineden (loopback, proxy başlığı yok) gelen istek → soft
 *   (yalnız ERP_AUTH_LOCAL_BYPASS=1 ve NODE_ENV=development iken açık)
 * - Aksi halde system_parameters.AUTH_ZORUNLU (varsayılan Evet)
 */
const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

function isLocalMachineRequest(req) {
  if (!req) return false;
  if (String(process.env.ERP_AUTH_LOCAL_BYPASS || '').trim() !== '1') return false;
  if (String(process.env.NODE_ENV || '').toLowerCase() !== 'development') return false;
  if (req.get?.('x-forwarded-for') || req.get?.('forwarded') || req.get?.('x-real-ip')) return false;
  return LOOPBACK.has(String(req.socket?.remoteAddress || ''));
}

async function isAuthRequired(req) {
  if (String(process.env.NODE_ENV || '').toLowerCase() === 'production') return true;
  // Yerel çalışma ve Cursor önizlemesi: üretim dışında oturum açma zorunlu değildir.
  // Kapatmak için ERP_AUTH_LOCAL_BYPASS=0 ve ERP_AUTH_SOFT kapalı olmalıdır.
  if (String(process.env.ERP_AUTH_LOCAL_BYPASS || '').trim() !== '0'
    && String(process.env.ERP_AUTH_REQUIRED || '').toLowerCase() !== 'true') {
    return false;
  }
  if (String(process.env.ERP_AUTH_SOFT || '').trim() === '1') return false;
  if (String(process.env.ERP_AUTH_REQUIRED || '').toLowerCase() === 'true') return true;
  if (isLocalMachineRequest(req)) return false;
  const v = String(await parametreAl(pool, 'AUTH_ZORUNLU', 'Evet')).toLowerCase();
  return v === 'evet';
}

/**
 * Yalnız soft (yerel/test) modda: kimliği olmayan veya bilinmeyen kullanıcı kodu gelen
 * isteği ERP_LOCAL_DEFAULT_USER kullanıcısı olarak işler. Production'da soft mod kapalı
 * olduğundan bu yol hiç çalışmaz.
 */
function localDefaultUserCode() {
  const kod = String(process.env.ERP_LOCAL_DEFAULT_USER || '').trim();
  return kod || null;
}

/**
 * JWT veya (soft modda) X-Kullanici-Kodu ile kimlik.
 */
async function authOptional(req, res, next) {
  try {
    const hdr = req.get('authorization') || '';
    const bearer = hdr.startsWith('Bearer ') ? hdr.slice(7).trim() : null;
    if (bearer) {
      try {
        const payload = verifyToken(bearer);
        if (payload?.user_code && payload.typ !== 'refresh') {
          const u = await getUser(pool, payload.user_code);
          if (u && u.is_active !== false) {
            req.user = u;
            req.auth = { type: 'jwt', payload };
          }
        }
      } catch (_) {
        /* geçersiz token — zorunluluk aşağıda */
      }
    }
    const zorunlu = await isAuthRequired(req);
    // Soft modda yalnız X-Kullanici-Kodu başlığı kimliktir (gövde/sorgu user_code veri alanıdır)
    if (!req.user && !zorunlu) {
      const kod = req.get('x-kullanici-kodu') || null;
      const u = kod ? await getUser(pool, kod) : null;
      if (u && u.is_active !== false) {
        req.user = u;
        req.auth = { type: 'header', user_code: kod };
      } else {
        const varsayilan = localDefaultUserCode();
        if (varsayilan) {
          const vu = await getUser(pool, varsayilan);
          if (vu && vu.is_active !== false) {
            req.user = vu;
            req.auth = { type: 'local_default', user_code: varsayilan };
          }
        }
      }
    }
    next();
  } catch (err) {
    next(err);
  }
}

async function authRequired(req, res, next) {
  const p = req.path || '';
  if (p === '/health' || p.startsWith('/auth/')) return next();
  const zorunlu = await isAuthRequired(req);
  if (!req.user && zorunlu) {
    return res.status(401).json({ hata: 'Kimlik doğrulama gerekli (Bearer JWT).' });
  }
  if (zorunlu && req.auth?.type === 'header') {
    return res.status(403).json({
      hata: 'AUTH_ZORUNLU açıkken X-Kullanici-Kodu yeterli değil; JWT gerekli.',
    });
  }
  next();
}

function parseJsonArr(v, fallback = ['*']) {
  try {
    if (Array.isArray(v)) return v;
    if (typeof v === 'string') return JSON.parse(v);
  } catch (_) { /* ignore */ }
  return fallback;
}

async function assertWarehousePermission(req, depoId) {
  if (!req.user || !depoId) return true;
  const list = parseJsonArr(req.user.warehouse_permissions, ['*']);
  if (list.includes('*')) {
    const r = await pool.query(
      `SELECT 1 FROM user_warehouses WHERE user_id=$1 LIMIT 1`,
      [req.user.id]
    );
    if (!r.rows[0]) return true;
  }
  if (list.includes('*') === false) {
    const d = await pool.query(`SELECT id, warehouse_code FROM warehouses WHERE id=$1`, [depoId]);
    const kod = d.rows[0]?.warehouse_code;
    if (list.includes(String(depoId)) || (kod && list.includes(kod))) return true;
  }
  const row = await pool.query(
    `SELECT 1 FROM user_warehouses WHERE user_id=$1 AND warehouse_id=$2`,
    [req.user.id, depoId]
  );
  if (row.rows[0]) return true;
  if (list.includes('*')) return true;
  const err = new Error(`Depo yetkisi yok (warehouse_id=${depoId}).`);
  err.status = 403;
  throw err;
}

function assertModulePermission(req, modulId) {
  if (!req.user) return true;
  const list = parseJsonArr(req.user.module_permissions, ['*']);
  if (list.includes('*') || list.includes(modulId)) return true;
  const err = new Error(`Modül yetkisi yok: ${modulId}`);
  err.status = 403;
  throw err;
}

module.exports = {
  authOptional,
  authRequired,
  assertWarehousePermission,
  assertModulePermission,
  parseJsonArr,
  isAuthRequired,
  isLocalMachineRequest,
};
