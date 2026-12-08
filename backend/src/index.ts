import Fastify from 'fastify';
import cookie from '@fastify/cookie';
import multipart from '@fastify/multipart';
import { env } from './env.js';
import { pool, waitForDatabase } from './db/pool.js';
import { migrate } from './db/migrate.js';
import { initStorage } from './services/storage.js';
import { bootstrapAdmin, startSessionCleanup } from './lib/auth.js';
import { authRoutes } from './routes/auth.js';
import { userRoutes } from './routes/users.js';
import { apiKeyRoutes } from './routes/api-keys.js';
import { fileRoutes } from './routes/files.js';
import { statsRoutes } from './routes/stats.js';
import { settingsRoutes } from './routes/settings.js';
import { auditRoutes } from './routes/audit.js';
import { internalRoutes } from './routes/internal.js';
import { siteRoutes } from './routes/site.js';
import { startStatsIngest, stopStatsIngest } from './services/stats-ingest.js';
import { syncNginxConfig } from './services/nginx.js';
import { AppError } from './lib/errors.js';
import { createLogger } from './lib/logger.js';
import { closeRateLimiter } from './lib/rate-limit.js';

const log = createLogger('server');

const app = Fastify({
  logger: {
    level: env.logLevel,
    transport: undefined,
    serializers: {
      req: (request) => ({ method: request.method, url: request.url, ip: request.ip }),
      res: (reply) => ({ statusCode: reply.statusCode }),
    },
  },
  trustProxy: env.trustProxy,
  bodyLimit: 1024 * 1024,
  requestTimeout: 0,
});

await app.register(cookie);
await app.register(multipart, {
  limits: {
    fieldNameSize: 200,
    fieldSize: 1024 * 1024,
    fields: 30,
    fileSize: 10 * 1024 ** 3,
    files: 100,
    parts: 200,
    headerPairs: 2000,
  },
  throwFileSizeLimit: false,
});

app.addHook('onSend', async (request, reply) => {
  reply.header('X-Content-Type-Options', 'nosniff');
  reply.header('X-Frame-Options', 'SAMEORIGIN');
  reply.header('Referrer-Policy', 'no-referrer');
  reply.header('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  reply.header('Cross-Origin-Resource-Policy', 'same-origin');
  if (request.url.startsWith('/api/')) {
    reply.header('Cache-Control', 'no-store');
  }
});

app.setErrorHandler((error, request, reply) => {
  if (error instanceof AppError) {
    return reply.code(error.statusCode).send({
      error: { code: error.code, message: error.message, details: error.details ?? undefined },
    });
  }
  const anyError = error as { statusCode?: number; code?: string; message?: string };
  if (anyError.code === 'FST_REQ_FILE_TOO_LARGE' || anyError.code === 'FST_PARTS_LIMIT') {
    return reply.code(413).send({
      error: { code: 'too_large', message: 'The upload request is too large.' },
    });
  }
  if (anyError.code === '23505') {
    return reply.code(409).send({
      error: { code: 'conflict', message: 'This name or path is already in use.' },
    });
  }
  if (anyError.statusCode && anyError.statusCode < 500) {
    return reply.code(anyError.statusCode).send({
      error: { code: anyError.code ?? 'bad_request', message: anyError.message ?? 'Invalid request.' },
    });
  }
  request.log.error({ err: error }, 'unhandled error');
  return reply.code(500).send({
    error: { code: 'internal_error', message: 'Internal server error. Please check the logs.' },
  });
});

app.setNotFoundHandler((request, reply) => {
  return reply.code(404).send({
    error: { code: 'not_found', message: `Route ${request.method} ${request.url} does not exist.` },
  });
});

app.get('/api/health', async (_request, reply) => {
  try {
    await pool.query('SELECT 1');
  } catch {
    return reply.code(503).send({ status: 'unhealthy', database: 'down' });
  }
  return reply.send({
    status: 'ok',
    version: env.version,
    uptimeSeconds: Math.round(process.uptime()),
    database: 'up',
    timestamp: new Date().toISOString(),
  });
});

await app.register(
  async (api) => {
    await api.register(authRoutes);
    await api.register(userRoutes);
    await api.register(apiKeyRoutes);
    await api.register(fileRoutes);
    await api.register(statsRoutes);
    await api.register(settingsRoutes);
    await api.register(auditRoutes);
    await api.register(siteRoutes);
  },
  { prefix: '/api/v1' },
);

await app.register(internalRoutes);

async function start(): Promise<void> {
  await waitForDatabase();
  await migrate();
  await initStorage();
  await bootstrapAdmin();
  await syncNginxConfig(true);
  startStatsIngest();
  startSessionCleanup();
  await app.listen({ port: env.port, host: env.host });
  log.info('backend listening', { port: env.port });
}

let shuttingDown = false;
async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  log.info('shutting down', { signal });
  try {
    await stopStatsIngest();
    await app.close();
    await closeRateLimiter();
    await pool.end();
  } catch (error) {
    log.error('shutdown error', (error as Error).message);
  } finally {
    process.exit(0);
  }
}

process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));

start().catch((error) => {
  log.error('failed to start', (error as Error).stack ?? String(error));
  process.exit(1);
});
