const required = (name: string): string => {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`Missing required environment variable ${name}`);
  return value;
};

const int = (name: string, fallback: number): number => {
  const raw = process.env[name];
  if (!raw) return fallback;
  const value = Number.parseInt(raw, 10);
  if (!Number.isFinite(value)) throw new Error(`Environment variable ${name} must be an integer`);
  return value;
};

export const env = {
  nodeEnv: process.env.NODE_ENV ?? 'production',
  port: int('PORT', 3000),
  host: process.env.HOST ?? '0.0.0.0',
  logLevel: process.env.LOG_LEVEL ?? 'info',
  databaseUrl:
    process.env.DATABASE_URL ??
    `postgres://${process.env.POSTGRES_USER ?? 'cdn'}:${process.env.POSTGRES_PASSWORD ?? ''}@postgres:5432/${process.env.POSTGRES_DB ?? 'cdn'}`,
  redisUrl: process.env.REDIS_URL?.trim() || undefined,
  storageRoot: process.env.STORAGE_ROOT ?? '/data',
  appSecret: required('APP_SECRET'),
  adminEmail: (process.env.ADMIN_EMAIL ?? 'admin@example.com').trim().toLowerCase(),
  adminPassword: process.env.ADMIN_PASSWORD ?? '',
  adminName: process.env.ADMIN_NAME ?? 'Administrator',
  cookieSecure: (process.env.COOKIE_SECURE ?? 'false').toLowerCase() === 'true',
  cdnDomain: (process.env.CDN_DOMAIN ?? 'localhost').trim(),
  sourceUrl: process.env.SOURCE_URL?.trim() || '',
  version: process.env.APP_VERSION?.trim() || '1.1.0',
  publicBaseUrl: process.env.PUBLIC_BASE_URL?.trim() || undefined,
  trustProxy: (process.env.TRUST_PROXY ?? 'true').toLowerCase() === 'true',
  sessionHours: int('SESSION_HOURS', 24 * 7),
  ingestIntervalMs: int('STATS_INGEST_INTERVAL_MS', 2000),
} as const;

if (env.appSecret.length < 32) {
  throw new Error('APP_SECRET must be at least 32 characters long');
}
if (!process.env.DATABASE_URL && !process.env.POSTGRES_PASSWORD) {
  throw new Error('Either DATABASE_URL or POSTGRES_PASSWORD must be provided');
}
