import type { FastifyInstance } from 'fastify';
import { one } from '../db/pool.js';
import { authenticate } from '../lib/auth.js';
import { getSettings } from '../lib/settings.js';
import { verifySignedPath } from '../lib/tokens.js';
import { roleCan } from '../lib/scopes.js';

interface FileLookup {
  id: string;
  path: string;
  is_public: boolean;
  mime_type: string;
}

/**
 * auth_request endpoint used by the CDN webserver for private objects.
 * 204 = allow, 403 = deny. Nginx is configured to forward the original URI,
 * cookies and Authorization headers.
 */
export async function internalRoutes(app: FastifyInstance): Promise<void> {
  app.get('/internal/authorize', async (request, reply) => {
    reply.header('Cache-Control', 'no-store');
    const original = String(request.headers['x-original-uri'] ?? request.url);
    let path: string;
    let query: URLSearchParams;
    try {
      const url = new URL(original, 'http://internal');
      path = decodeURIComponent(url.pathname).replace(/^\/+/, '');
      query = url.searchParams;
    } catch {
      return reply.code(403).send();
    }
    if (!path || path.startsWith('_') || path.includes('\0') || path.split('/').some((part) => part === '..')) {
      return reply.code(403).send();
    }
    const file = await one<FileLookup>('SELECT id, path, is_public, mime_type FROM files WHERE path = $1', [path]);
    // Allow nginx to continue and return its own 404 page; a 4xx other
    // than 401/403 would make auth_request fail with 500.
    if (!file) return reply.code(204).send();
    const settings = await getSettings();

    if (settings.security.publicFilesRequireAuth && file.is_public) {
      // continue with checks below
    } else if (file.is_public) {
      return reply.code(204).send();
    }

    if (verifySignedPath(file.path, query.get('exp') ?? undefined, query.get('sig') ?? undefined)) {
      return reply.code(204).send();
    }

    try {
      const auth = await authenticate(request);
      if (auth) {
        if (auth.via === 'api') {
          if (auth.scopes.includes('files:read') || auth.scopes.includes('admin')) return reply.code(204).send();
        } else if (roleCan(auth.user.role, 'files:read')) {
          return reply.code(204).send();
        }
      }
    } catch {
      // fall through to deny
    }
    return reply.code(403).send();
  });
}
