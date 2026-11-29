/**
 * Demo yönetici kullanıcısı (owner) yoksa oluşturur — yalnız SEED_DEMO_DATA=1 ve canlı dışı.
 * Temiz kurulumda hiç kullanıcı olmadığında AUTH_ZORUNLU yüzünden ne arayüze ne de
 * demo script'lerine (owner ile giriş yapar) erişilebilir. Mevcut kullanıcı ve parolası
 * değiştirilmez.
 */
const { isDemoSeedEnabled } = require('./demoSeedPolicy');
const { isProduction } = require('../utils/securityConfig');
const { hashParola } = require('../utils/parola');

const DEMO_OWNER = Object.freeze({ code: 'owner', first: 'Demo', last: 'Owner', role: 'Yonetici', group: 'ADMIN' });
const LOCAL_DEMO_PASS = 'Demo123!';

async function ensureDemoUsers(pool, { force = false, env = process.env } = {}) {
  if (isProduction(env)) return { skipped: true, reason: 'production' };
  if (!force && !isDemoSeedEnabled(env)) return { skipped: true, reason: 'SEED_DEMO_DATA!=1' };

  const found = await pool.query(
    'SELECT id FROM users WHERE user_code = $1 OR username = $1 LIMIT 1',
    [DEMO_OWNER.code]
  );
  if (found.rows[0]) return { skipped: true, reason: 'exists' };

  const parola = env.DEMO_PASS || LOCAL_DEMO_PASS;
  await pool.query(
    `INSERT INTO users (user_code, username, first_name, last_name, role, group_code, is_active, password_hash)
     VALUES ($1, $1, $2, $3, $4, $5, TRUE, $6)`,
    [DEMO_OWNER.code, DEMO_OWNER.first, DEMO_OWNER.last, DEMO_OWNER.role, DEMO_OWNER.group, hashParola(parola)]
  );
  return { created: [DEMO_OWNER.code] };
}

module.exports = { ensureDemoUsers, DEMO_OWNER };
