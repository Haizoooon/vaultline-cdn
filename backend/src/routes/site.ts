import type { FastifyInstance } from 'fastify';
import { getSettings, publicBaseUrl } from '../lib/settings.js';
import { fileExists } from '../services/storage.js';
import { env } from '../env.js';

export async function siteRoutes(app: FastifyInstance): Promise<void> {
  app.get('/site', async () => {
    const settings = await getSettings();
    const hasCustomCert =
      (await fileExists(env.storageRoot + '/certs/fullchain.pem')) &&
      (await fileExists(env.storageRoot + '/certs/privkey.pem')) &&
      !(await fileExists(env.storageRoot + '/certs/.self-signed'));
    return {
      siteName: settings.general.siteName,
      cdnDomain: settings.general.cdnDomain,
      publicBaseUrl: publicBaseUrl(settings),
      apiEnabled: settings.api.enabled,
      tlsMode: hasCustomCert ? 'custom' : 'self-signed',
      setupCompleted: settings.general.setupCompleted,
      sourceUrl: env.sourceUrl,
      version: env.version,
    };
  });

  app.get('/health', async (request, reply) => {
    void request;
    return reply.send({ status: 'ok', timestamp: new Date().toISOString() });
  });

  app.get('/status', async (_request, reply) => {
    const settings = await getSettings();
    const hasCustomCert =
      (await fileExists(env.storageRoot + '/certs/fullchain.pem')) &&
      (await fileExists(env.storageRoot + '/certs/privkey.pem')) &&
      !(await fileExists(env.storageRoot + '/certs/.self-signed'));
    reply.header('Cache-Control', 'no-store');
    return reply.send({
      status: 'operational',
      version: env.version,
      uptimeSeconds: Math.round(process.uptime()),
      startedAt: new Date(Date.now() - process.uptime() * 1000).toISOString(),
      timestamp: new Date().toISOString(),
      cdnDomain: settings.general.cdnDomain,
      publicBaseUrl: publicBaseUrl(settings),
      apiEnabled: settings.api.enabled,
      tlsMode: hasCustomCert ? 'custom' : 'self-signed',
      sourceUrl: env.sourceUrl,
      setupCompleted: settings.general.setupCompleted,
    });
  });
}
