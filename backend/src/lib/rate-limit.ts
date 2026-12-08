import { Redis } from 'ioredis';
import { env } from '../env.js';
import { createLogger } from './logger.js';

const log = createLogger('rate-limit');

interface Bucket {
  count: number;
  resetAt: number;
}

const memory = new Map<string, Bucket>();
let redis: Redis | null = null;
let redisBroken = false;

if (env.redisUrl) {
  redis = new Redis(env.redisUrl, {
    lazyConnect: true,
    maxRetriesPerRequest: 1,
    enableOfflineQueue: false,
    connectTimeout: 1500,
  });
  redis.on('error', (error) => {
    if (!redisBroken) log.warn('redis unavailable, falling back to in-memory rate limiting', error.message);
    redisBroken = true;
  });
  redis.on('ready', () => {
    redisBroken = false;
    log.info('redis connected');
  });
  redis.connect().catch(() => {
    redisBroken = true;
  });
}

setInterval(() => {
  const now = Date.now();
  for (const [key, bucket] of memory) {
    if (bucket.resetAt <= now) memory.delete(key);
  }
}, 60_000).unref();

export interface RateResult {
  allowed: boolean;
  limit: number;
  remaining: number;
  resetSeconds: number;
}

function consumeMemory(key: string, limit: number, windowSeconds: number): RateResult {
  const now = Date.now();
  const existing = memory.get(key);
  if (!existing || existing.resetAt <= now) {
    memory.set(key, { count: 1, resetAt: now + windowSeconds * 1000 });
    return { allowed: true, limit, remaining: limit - 1, resetSeconds: windowSeconds };
  }
  existing.count += 1;
  return {
    allowed: existing.count <= limit,
    limit,
    remaining: Math.max(0, limit - existing.count),
    resetSeconds: Math.max(1, Math.ceil((existing.resetAt - now) / 1000)),
  };
}

export async function consumeRateLimit(
  key: string,
  limit: number,
  windowSeconds: number,
): Promise<RateResult> {
  if (!redis || redisBroken || redis.status !== 'ready') {
    return consumeMemory(key, limit, windowSeconds);
  }
  try {
    const bucketKey = `rl:${key}`;
    const results = await redis.multi().incr(bucketKey).ttl(bucketKey).exec();
    const count = Number(results?.[0]?.[1] ?? 1);
    let ttl = Number(results?.[1]?.[1] ?? -1);
    if (ttl < 0) {
      await redis.expire(bucketKey, windowSeconds);
      ttl = windowSeconds;
    }
    return {
      allowed: count <= limit,
      limit,
      remaining: Math.max(0, limit - count),
      resetSeconds: Math.max(1, ttl),
    };
  } catch (error) {
    redisBroken = true;
    log.warn('redis rate limit failed, using memory', (error as Error).message);
    return consumeMemory(key, limit, windowSeconds);
  }
}

export async function closeRateLimiter(): Promise<void> {
  if (redis) {
    redis.disconnect();
    redis = null;
  }
}
