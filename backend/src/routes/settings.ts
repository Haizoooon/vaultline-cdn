import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { guard } from '../lib/auth.js';
import { getSettings, saveSettings } from '../lib/settings.js';
import { parseBody } from '../lib/validate.js';
import { audit } from '../lib/audit.js';
import { syncNginxConfig } from '../services/nginx.js';
import { fileExists } from '../services/storage.js';
import { env } from '../env.js';

const updateSchema = z.object({
  general: z.record(z.unknown()).optional(),
  storage: z.record(z.unknown()).optional(),
  cdn: z.record(z.unknown()).optional(),
  api: z.record(z.unknown()).optional(),
  security: z.record(z.unknown()).optional(),
});

export async function settingsRoutes(app: FastifyInstance): Promise<void> {
  app.get('/settings', { preHandler: guard({ roles: ['admin'], scope: 'admin' }) }, async () => {
    const settings = await getSettings();
    const hasCustomCert =
      (await fileExists(env.storageRoot + '/certs/fullchain.pem')) &&
      (await fileExists(env.storageRoot + '/certs/privkey.pem')) &&
      !(await fileExists(env.storageRoot + '/certs/.self-signed'));
    return {
      settings,
      meta: {
        version: env.version,
        nodeVersion: process.version,
        uptimeSeconds: Math.round(process.uptime()),
        storageRoot: env.storageRoot,
        cookieSecure: env.cookieSecure,
        cdnDomainEnv: env.cdnDomain,
        tls: {
          mode: hasCustomCert ? 'custom' : 'self-signed',
          certificatePath: env.storageRoot + '/certs/fullchain.pem',
          keyPath: env.storageRoot + '/certs/privkey.pem',
        },
        features: {
          http2: true,
          http3: true,
          brotli: true,
          rangeRequests: true,
          avif: true,
          webp: true,
        },
      },
    };
  });

  app.patch('/settings', { preHandler: guard({ roles: ['admin'], scope: 'admin' }) }, async (request, reply) => {
    const body = parseBody(updateSchema, request.body);
    const before = await getSettings();
    const after = await saveSettings(body);
    await syncNginxConfig(true);
    await audit(
      { id: request.auth!.user.id, label: request.auth!.user.email },
      'settings.update',
      {
        targetType: 'settings',
        ip: request.ip,
        meta: { groups: Object.keys(body), domainChanged: before.general.cdnDomain !== after.general.cdnDomain },
      },
    );
    return reply.send({ settings: after });
  });
}
