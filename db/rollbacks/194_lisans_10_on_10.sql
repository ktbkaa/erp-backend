DROP TABLE IF EXISTS license_renewals;
DROP TABLE IF EXISTS license_modules;
ALTER TABLE user_sessions DROP COLUMN IF EXISTS token_jti;
ALTER TABLE user_sessions DROP COLUMN IF EXISTS expires_at;
ALTER TABLE user_sessions DROP COLUMN IF EXISTS revoked_at;
ALTER TABLE user_sessions DROP COLUMN IF EXISTS last_seen_at;
