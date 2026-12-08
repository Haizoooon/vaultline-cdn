import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { join } from 'node:path';
import { one, pool, query } from '../db/pool.js';
import { env } from '../env.js';
import { createLogger } from '../lib/logger.js';
import { paths } from './storage.js';

const log = createLogger('stats-ingest');
const LOG_FILE = join(paths.logs, 'access.log');

interface AccessLine {
  time?: string;
  method?: string;
  uri?: string;
  status?: number;
  bytes?: number;
}

interface HourBucket {
  requests: number;
  bytes: number;
  s2xx: number;
  s3xx: number;
  s4xx: number;
  s5xx: number;
}

interface FileBucket {
  path: string;
  day: string;
  requests: number;
  bytes: number;
}

let running = false;
let timer: NodeJS.Timeout | null = null;
const pathCache = new Map<string, { id: string | null; at: number }>();
let cachedIdentity: string | null = null;

function hourKey(date: Date): string {
  const copy = new Date(date);
  copy.setUTCMinutes(0, 0, 0);
  return copy.toISOString();
}

function dayKey(date: Date): string {
  return date.toISOString().slice(0, 10);
}

async function resolveFileIds(pathsToResolve: string[]): Promise<Map<string, string>> {
  const now = Date.now();
  const missing = pathsToResolve.filter((path) => {
    const hit = pathCache.get(path);
    return !hit || now - hit.at > 60_000;
  });
  if (missing.length > 0) {
    const rows = await query<{ id: string; path: string }>(
      'SELECT id, path FROM files WHERE path = ANY($1::text[])',
      [missing],
    );
    const found = new Map(rows.rows.map((row) => [row.path, row.id]));
    for (const path of missing) pathCache.set(path, { id: found.get(path) ?? null, at: now });
  }
  const result = new Map<string, string>();
  for (const path of pathsToResolve) {
    const id = pathCache.get(path)?.id;
    if (id) result.set(path, id);
  }
  return result;
}

async function persist(hours: Map<string, HourBucket>, files: Map<string, FileBucket>, nextOffset: number, identity: string) {
  const hourRows = [...hours.entries()].map(([bucket, value]) => ({ bucket, ...value }));
  const fileRows = [...files.values()].map((value) => ({
    path: value.path,
    day: value.day,
    requests: value.requests,
    bytes: value.bytes,
  }));

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    if (hourRows.length > 0) {
      await client.query(
        `INSERT INTO traffic_hourly (bucket, requests, bytes, s2xx, s3xx, s4xx, s5xx)
         SELECT bucket::timestamptz, requests, bytes, s2xx, s3xx, s4xx, s5xx
         FROM jsonb_to_recordset($1::jsonb) AS x(
           bucket text, requests bigint, bytes bigint, s2xx bigint, s3xx bigint, s4xx bigint, s5xx bigint
         )
         ON CONFLICT (bucket) DO UPDATE SET
           requests = traffic_hourly.requests + EXCLUDED.requests,
           bytes = traffic_hourly.bytes + EXCLUDED.bytes,
           s2xx = traffic_hourly.s2xx + EXCLUDED.s2xx,
           s3xx = traffic_hourly.s3xx + EXCLUDED.s3xx,
           s4xx = traffic_hourly.s4xx + EXCLUDED.s4xx,
           s5xx = traffic_hourly.s5xx + EXCLUDED.s5xx`,
        [JSON.stringify(hourRows)],
      );
    }
    if (fileRows.length > 0) {
      const resolved = await resolveFileIds(fileRows.map((row) => row.path));
      const named = fileRows
        .map((row) => ({ ...row, fileId: resolved.get(row.path) }))
        .filter((row): row is FileBucket & { fileId: string } => Boolean(row.fileId));
      if (named.length > 0) {
        await client.query(
          `INSERT INTO file_daily (file_id, path, day, requests, bytes)
           SELECT file_id::uuid, path, day::date, requests, bytes
           FROM jsonb_to_recordset($1::jsonb) AS x(
             file_id text, path text, day text, requests bigint, bytes bigint
           )
           ON CONFLICT (file_id, day) DO UPDATE SET
             path = EXCLUDED.path,
             requests = file_daily.requests + EXCLUDED.requests,
             bytes = file_daily.bytes + EXCLUDED.bytes`,
          [
            JSON.stringify(
              named.map(({ fileId, path, day, requests, bytes }) => ({
                file_id: fileId,
                path,
                day,
                requests,
                bytes,
              })),
            ),
          ],
        );
      }
    }
    await client.query(
      `INSERT INTO ingest_state (id, byte_offset, file_identity, updated_at)
       VALUES (true, $1, $2, now())
       ON CONFLICT (id) DO UPDATE SET byte_offset = $1, file_identity = $2, updated_at = now()`,
      [nextOffset, identity],
    );
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

async function ingestOnce(): Promise<void> {
  let info;
  try {
    info = await stat(LOG_FILE);
  } catch {
    return;
  }
  if (!info.isFile()) return;
  const identity = `${info.dev}:${info.ino}`;
  const state = await one<{ byte_offset: number; file_identity: string | null }>(
    'SELECT byte_offset, file_identity FROM ingest_state WHERE id = true',
  );
  let offset = state?.byte_offset ?? 0;
  if (!state || state.file_identity !== identity || info.size < offset) {
    offset = 0;
  }
  if (info.size <= offset) return;

  const hours = new Map<string, HourBucket>();
  const fileBuckets = new Map<string, FileBucket>();
  let buffer = '';
  let consumed = offset;
  let processed = 0;

  const stream = createReadStream(LOG_FILE, { start: offset, end: info.size - 1, encoding: 'utf8' });
  for await (const chunk of stream) {
    buffer += chunk;
    while (true) {
      const index = buffer.indexOf('\n');
      if (index === -1) break;
      const line = buffer.slice(0, index);
      buffer = buffer.slice(index + 1);
      consumed += Buffer.byteLength(line, 'utf8') + 1;
      if (!line.trim()) continue;
      let entry: AccessLine;
      try {
        entry = JSON.parse(line) as AccessLine;
      } catch {
        continue;
      }
      const method = entry.method ?? 'GET';
      if (method !== 'GET' && method !== 'HEAD') continue;
      const time = entry.time ? new Date(entry.time) : new Date();
      if (Number.isNaN(time.getTime())) continue;
      const status = Number(entry.status ?? 0);
      const bytes = Number(entry.bytes ?? 0) || 0;
      processed += 1;

      const hk = hourKey(time);
      const hour = hours.get(hk) ?? { requests: 0, bytes: 0, s2xx: 0, s3xx: 0, s4xx: 0, s5xx: 0 };
      hour.requests += 1;
      hour.bytes += bytes;
      if (status >= 200 && status < 300) hour.s2xx += 1;
      else if (status >= 300 && status < 400) hour.s3xx += 1;
      else if (status >= 400 && status < 500) hour.s4xx += 1;
      else if (status >= 500) hour.s5xx += 1;
      hours.set(hk, hour);

      const uri = entry.uri ?? '/';
      if (uri.startsWith('/_') || uri === '/healthz') continue;
      const path = decodeURIComponentSafe(uri.replace(/^\/+/, ''));
      if (!path) continue;
      const day = dayKey(time);
      const key = `${path}|${day}`;
      const bucket = fileBuckets.get(key) ?? { path, day, requests: 0, bytes: 0 };
      bucket.requests += 1;
      bucket.bytes += bytes;
      fileBuckets.set(key, bucket);
    }
  }

  // Only ingest complete lines; a trailing partial line is retried next tick.
  consumed -= Buffer.byteLength(buffer, 'utf8');
  if (processed === 0 && consumed === offset) {
    await persist(new Map(), new Map(), offset, identity);
    return;
  }
  await persist(hours, fileBuckets, consumed, identity);
  log.info('ingested access log', { lines: processed, offset: consumed });
}

function decodeURIComponentSafe(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

export function startStatsIngest(): void {
  if (running) return;
  running = true;
  const tick = async () => {
    try {
      await ingestOnce();
    } catch (error) {
      log.error('ingest failed', (error as Error).message);
    }
  };
  timer = setInterval(tick, env.ingestIntervalMs);
  timer.unref();
  void tick();
}

export async function stopStatsIngest(): Promise<void> {
  if (timer) clearInterval(timer);
  timer = null;
  running = false;
}

export function invalidatePathCache(path?: string): void {
  if (path) pathCache.delete(path);
  else pathCache.clear();
}
