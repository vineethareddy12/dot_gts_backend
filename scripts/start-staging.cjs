// Render staging only. Refuse to boot with a production or local database.
const need = ['DATABASE_URL', 'JWT_SECRET', 'DEFAULT_ADMIN_EMAIL', 'DEFAULT_ADMIN_PASSWORD', 'FRONTEND_URL'];
for (const key of need) {
  if (!process.env[key]) throw new Error('Missing required staging setting: ' + key);
}
const db = new URL(process.env.DATABASE_URL);
if (!db.hostname.endsWith('.neon.tech') || db.pathname !== '/dotgtsinfo_staging' ||
    !['require', 'verify-ca', 'verify-full'].includes(db.searchParams.get('sslmode'))) {
  throw new Error('Use the TLS-protected DotGTSInfo staging database in Neon.');
}
if (process.env.JWT_SECRET.length < 32 || process.env.DEFAULT_ADMIN_PASSWORD.length < 14) {
  throw new Error('Configure a fresh staging signing secret and strong admin password.');
}
const origin = new URL(process.env.FRONTEND_URL);
if (origin.protocol !== 'https:' || origin.origin !== process.env.FRONTEND_URL) {
  throw new Error('FRONTEND_URL must be the exact Vercel HTTPS origin with no trailing slash.');
}
process.env.GTS_MANAGED_STAGING = 'true';
require('../dist/server.js');
