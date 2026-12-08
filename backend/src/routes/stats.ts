import type { FastifyInstance } from 'fastify';
import { many, one } from '../db/pool.js';
import { guard } from '../lib/auth.js';
import { categoryForMime } from '../lib/mime.js';
import { getSettings } from '../lib/settings.js';

interface SeriesRow {
  bucket: Date;
  requests: number;
  bytes: number;
  s4xx: number;
  s5xx: number;
}

export async function statsRoutes(app: FastifyInstance): Promise<void> {
  app.get('/stats/overview', { preHandler: guard({ scope: 'stats:read' }) }, async () => {
    const [settings, storage, totals, recent, top, categoryRows] = await Promise.all([
      getSettings(),
      one<{ bytes: number; files: number }>(
        'SELECT coalesce(sum(size),0)::bigint AS bytes, count(*)::int AS files FROM files',
      ),
      one<{ requests: number; bytes: number }>(
        'SELECT coalesce(sum(requests),0)::bigint AS requests, coalesce(sum(bytes),0)::bigint AS bytes FROM traffic_hourly',
      ),
      many<{
        id: string;
        name: string;
        path: string;
        mime_type: string;
        size: number;
        is_public: boolean;
        created_at: Date;
        updated_at: Date;
        width: number | null;
        height: number | null;
        thumbnail_key: string | null;
        folder_id: string | null;
        checksum_sha256: string;
        owner_id: string | null;
        owner_name: string | null;
        cache_ttl: number | null;
      }>(
        `SELECT f.*, u.name AS owner_name FROM files f LEFT JOIN users u ON u.id = f.owner_id
         ORDER BY f.created_at DESC LIMIT 6`,
      ),
      many<{
        file_id: string;
        name: string;
        path: string;
        mime_type: string;
        size: number;
        requests: number;
        bytes: number;
      }>(
        `SELECT f.id AS file_id, f.name, f.path, f.mime_type, f.size,
                sum(fd.requests)::bigint AS requests, sum(fd.bytes)::bigint AS bytes
         FROM file_daily fd JOIN files f ON f.id = fd.file_id
         WHERE fd.day >= current_date - 7
         GROUP BY f.id, f.name, f.path, f.mime_type, f.size
         ORDER BY requests DESC LIMIT 5`,
      ),
      many<{ mime_type: string; size: number }>('SELECT mime_type, size FROM files'),
    ]);

    const series = await many<SeriesRow>(
      `SELECT gs.bucket,
              coalesce(t.requests,0)::bigint AS requests,
              coalesce(t.bytes,0)::bigint AS bytes,
              coalesce(t.s4xx,0)::bigint AS s4xx,
              coalesce(t.s5xx,0)::bigint AS s5xx
       FROM generate_series(date_trunc('hour', now()) - interval '23 hours', date_trunc('hour', now()), interval '1 hour') AS gs(bucket)
       LEFT JOIN traffic_hourly t ON t.bucket = gs.bucket
       ORDER BY gs.bucket ASC`,
    );

    const win = await one<{ requests: number; bytes: number; errors: number }>(
      `SELECT coalesce(sum(requests),0)::bigint AS requests,
              coalesce(sum(bytes),0)::bigint AS bytes,
              coalesce(sum(s4xx + s5xx),0)::bigint AS errors
       FROM traffic_hourly WHERE bucket >= now() - interval '24 hours'`,
    );

    const categories = new Map<string, { bytes: number; files: number }>();
    for (const row of categoryRows) {
      const category = categoryForMime(row.mime_type);
      const entry = categories.get(category) ?? { bytes: 0, files: 0 };
      entry.bytes += row.size;
      entry.files += 1;
      categories.set(category, entry);
    }

    const peakHour = series.reduce((peak, row) => Math.max(peak, row.bytes), 0);
    const avgBytesPerHour = series.length ? series.reduce((sum, row) => sum + row.bytes, 0) / series.length : 0;
    const storageBytes = storage?.bytes ?? 0;
    const quota = settings.storage.globalQuotaBytes;

    return {
      storage: {
        usedBytes: storageBytes,
        fileCount: storage?.files ?? 0,
        quotaBytes: quota,
        percent: quota ? Math.min(100, (storageBytes / quota) * 100) : null,
      },
      traffic: {
        totalRequests: totals?.requests ?? 0,
        totalBytes: totals?.bytes ?? 0,
        requests24h: win?.requests ?? 0,
        bytes24h: win?.bytes ?? 0,
        errors24h: win?.errors ?? 0,
        avgMbps: (avgBytesPerHour * 8) / 3600 / 1e6,
        peakMbps: (peakHour * 8) / 3600 / 1e6,
      },
      series: series.map((row) => ({
        bucket: row.bucket.toISOString(),
        requests: row.requests,
        bytes: row.bytes,
        errors: row.s4xx + row.s5xx,
      })),
      topFiles: top.map((row) => ({
        id: row.file_id,
        name: row.name,
        path: row.path,
        mimeType: row.mime_type,
        size: row.size,
        requests: row.requests,
        bytes: row.bytes,
      })),
      recentUploads: recent.map((row) => ({
        id: row.id,
        name: row.name,
        path: row.path,
        mimeType: row.mime_type,
        size: row.size,
        isPublic: row.is_public,
        ownerName: row.owner_name,
        createdAt: row.created_at.toISOString(),
        hasThumbnail: Boolean(row.thumbnail_key),
        thumbnailUrl: row.thumbnail_key ? `/api/v1/files/${row.id}/thumbnail?v=${row.updated_at.getTime()}` : null,
      })),
      storageByCategory: [...categories.entries()].map(([category, value]) => ({ category, ...value })),
      cdn: {
        domain: settings.general.cdnDomain,
        cacheTtl: settings.cdn.cacheTtl,
        hotlinkProtection: settings.cdn.hotlinkProtection,
        apiEnabled: settings.api.enabled,
        quotaPercent: quota ? Math.min(100, (storageBytes / quota) * 100) : null,
      },
      generatedAt: new Date().toISOString(),
    };
  });

  app.get('/stats/traffic', { preHandler: guard({ scope: 'stats:read' }) }, async (request) => {
    const range = String((request.query as { range?: string }).range ?? '24h');
    let sql: string;
    if (range === '7d') {
      sql = `SELECT gs.bucket, coalesce(t.requests,0)::bigint AS requests, coalesce(t.bytes,0)::bigint AS bytes,
                    coalesce(t.s4xx,0)::bigint AS s4xx, coalesce(t.s5xx,0)::bigint AS s5xx
             FROM generate_series(date_trunc('hour', now()) - interval '167 hours', date_trunc('hour', now()), interval '1 hour') AS gs(bucket)
             LEFT JOIN traffic_hourly t ON t.bucket = gs.bucket ORDER BY gs.bucket`;
    } else if (range === '30d') {
      sql = `SELECT gs.bucket, coalesce(sum(t.requests),0)::bigint AS requests, coalesce(sum(t.bytes),0)::bigint AS bytes,
                    coalesce(sum(t.s4xx),0)::bigint AS s4xx, coalesce(sum(t.s5xx),0)::bigint AS s5xx
             FROM generate_series(date_trunc('day', now()) - interval '29 days', date_trunc('day', now()), interval '1 day') AS gs(bucket)
             LEFT JOIN traffic_hourly t ON t.bucket >= gs.bucket AND t.bucket < gs.bucket + interval '1 day'
             GROUP BY gs.bucket ORDER BY gs.bucket`;
    } else {
      sql = `SELECT gs.bucket, coalesce(t.requests,0)::bigint AS requests, coalesce(t.bytes,0)::bigint AS bytes,
                    coalesce(t.s4xx,0)::bigint AS s4xx, coalesce(t.s5xx,0)::bigint AS s5xx
             FROM generate_series(date_trunc('hour', now()) - interval '23 hours', date_trunc('hour', now()), interval '1 hour') AS gs(bucket)
             LEFT JOIN traffic_hourly t ON t.bucket = gs.bucket ORDER BY gs.bucket`;
    }
    const rows = await many<SeriesRow>(sql);
    return {
      range,
      series: rows.map((row) => ({
        bucket: row.bucket.toISOString(),
        requests: row.requests,
        bytes: row.bytes,
        errors: row.s4xx + row.s5xx,
      })),
    };
  });

  app.get('/stats/top', { preHandler: guard({ scope: 'stats:read' }) }, async (request) => {
    const params = request.query as { days?: string; limit?: string };
    const days = Math.min(90, Math.max(1, Number.parseInt(params.days ?? '7', 10) || 7));
    const limit = Math.min(50, Math.max(1, Number.parseInt(params.limit ?? '10', 10) || 10));
    const rows = await many<{
      file_id: string;
      name: string;
      path: string;
      mime_type: string;
      size: number;
      requests: number;
      bytes: number;
    }>(
      `SELECT f.id AS file_id, f.name, f.path, f.mime_type, f.size,
              sum(fd.requests)::bigint AS requests, sum(fd.bytes)::bigint AS bytes
       FROM file_daily fd JOIN files f ON f.id = fd.file_id
       WHERE fd.day >= current_date - $1
       GROUP BY f.id, f.name, f.path, f.mime_type, f.size
       ORDER BY requests DESC LIMIT $2`,
      [days, limit],
    );
    return {
      files: rows.map((row) => ({
        id: row.file_id,
        name: row.name,
        path: row.path,
        mimeType: row.mime_type,
        size: row.size,
        requests: row.requests,
        bytes: row.bytes,
      })),
    };
  });
}
