import { z } from 'zod';
import { env } from '../env.js';
import { many, query } from '../db/pool.js';
import { AppError } from './errors.js';

const EXTENSION_RE = /^[a-z0-9]{1,12}$/;

export const DEFAULT_EXTENSIONS = [
  // images
  'jpg', 'jpeg', 'png', 'gif', 'webp', 'avif', 'svg', 'ico', 'bmp', 'tif', 'tiff', 'heic', 'heif',
  // video
  'mp4', 'webm', 'mov', 'm4v', 'mkv', 'avi', 'ogv', 'ts',
  // audio
  'mp3', 'wav', 'ogg', 'oga', 'flac', 'aac', 'm4a', 'opus',
  // documents
  'pdf', 'txt', 'md', 'csv', 'json', 'xml', 'yaml', 'yml', 'rtf', 'html', 'htm', 'css',
  'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'odt', 'ods', 'odp', 'epub',
  // fonts
  'woff', 'woff2', 'ttf', 'otf', 'eot',
  // 3d / design
  'glb', 'gltf', 'obj', 'stl', 'fbx', 'psd', 'ai', 'fig', 'sketch',
  // archives & data
  'zip', 'gz', 'tar', '7z', 'rar', 'bz2', 'xz', 'wasm', 'bin', 'map', 'ics', 'vcf',
];

const generalSchema = z.object({
  siteName: z.string().trim().min(1).max(60).default('Vaultline CDN'),
  cdnDomain: z
    .string()
    .trim()
    .min(1)
    .max(253)
    .regex(/^[a-zA-Z0-9](?:[a-zA-Z0-9.-]*[a-zA-Z0-9])?(?::\d{2,5})?$/, 'Invalid CDN domain.')
    .default('localhost'),
  publicBaseUrl: z
    .string()
    .trim()
    .max(255)
    .refine((value) => value === '' || /^https?:\/\/[^\s]+$/.test(value), 'URL must start with http(s)://.')
    .default(''),
  setupCompleted: z.boolean().default(false),
});

const storageSchema = z.object({
  maxUploadBytes: z.number().int().min(1024).max(10 * 1024 ** 3).default(512 * 1024 * 1024),
  maxFilesPerRequest: z.number().int().min(1).max(50).default(20),
  globalQuotaBytes: z.number().int().min(0).max(10 ** 15).nullable().default(null),
  allowedExtensions: z
    .array(z.string().trim().toLowerCase().regex(EXTENSION_RE, 'Invalid file extension.'))
    .min(1)
    .max(200)
    .default(DEFAULT_EXTENSIONS),
  imageOptimization: z.boolean().default(true),
  generateThumbnails: z.boolean().default(true),
  defaultPrivate: z.boolean().default(false),
});

const cdnSchema = z.object({
  cacheTtl: z.number().int().min(0).max(31536000).default(3600),
  cacheMode: z.enum(['public', 'no-store']).default('public'),
  signedUrlTtl: z.number().int().min(60).max(30 * 24 * 3600).default(3600),
  corsMode: z.enum(['off', 'any', 'list']).default('off'),
  corsOrigins: z
    .array(z.string().trim().url().max(255))
    .max(50)
    .default([]),
  hotlinkProtection: z.boolean().default(false),
  hotlinkAllowEmptyReferer: z.boolean().default(true),
  hotlinkAllowlist: z
    .array(
      z
        .string()
        .trim()
        .toLowerCase()
        .regex(/^[a-z0-9.-]+(?::\d{2,5})?$/, 'Expected hostnames without a scheme, e.g. example.com.'),
    )
    .max(100)
    .default([]),
});

const apiSchema = z.object({
  enabled: z.boolean().default(true),
  defaultRateLimit: z.number().int().min(10).max(100000).default(600),
  uploadRateLimit: z.number().int().min(1).max(10000).default(60),
});

const securitySchema = z.object({
  sessionHours: z.number().int().min(1).max(24 * 90).default(24 * 7),
  loginRateLimit: z.number().int().min(3).max(100).default(10),
  publicFilesRequireAuth: z.boolean().default(false),
});

export const settingsSchema = z.object({
  general: generalSchema,
  storage: storageSchema,
  cdn: cdnSchema,
  api: apiSchema,
  security: securitySchema,
});

export type Settings = z.infer<typeof settingsSchema>;
export type SettingsGroup = keyof Settings;

export const SETTINGS_GROUPS = ['general', 'storage', 'cdn', 'api', 'security'] as const;

const defaults: Settings = settingsSchema.parse({
  general: {},
  storage: {},
  cdn: {},
  api: {},
  security: {},
});

let cache: { value: Settings; at: number } | null = null;
const CACHE_MS = 1500;

export function invalidateSettings(): void {
  cache = null;
}

export async function getSettings(): Promise<Settings> {
  if (cache && Date.now() - cache.at < CACHE_MS) return cache.value;
  const rows = await many<{ key: SettingsGroup; value: unknown }>('SELECT key, value FROM settings');
  const merged: Record<string, unknown> = structuredClone(defaults);
  for (const row of rows) {
    if ((SETTINGS_GROUPS as readonly string[]).includes(row.key)) {
      merged[row.key] = { ...(merged[row.key] as object), ...(row.value as object) };
    }
  }
  const parsed = settingsSchema.safeParse(merged);
  const value = parsed.success ? parsed.data : defaults;
  cache = { value, at: Date.now() };
  return value;
}

export async function saveSettings(input: unknown): Promise<Settings> {
  const current = await getSettings();
  const merged: Record<string, unknown> = structuredClone(current);
  if (typeof input === 'object' && input !== null) {
    for (const group of SETTINGS_GROUPS) {
      const value = (input as Record<string, unknown>)[group];
      if (value !== undefined) {
        merged[group] = { ...(merged[group] as object), ...(value as object) };
      }
    }
  }
  const parsed = settingsSchema.safeParse(merged);
  if (!parsed.success) {
    throw new AppError(400, 'invalid_settings', 'Settings are invalid.', parsed.error.flatten());
  }
  for (const group of SETTINGS_GROUPS) {
    await query(
      `INSERT INTO settings (key, value, updated_at) VALUES ($1, $2::jsonb, now())
       ON CONFLICT (key) DO UPDATE SET value = $2::jsonb, updated_at = now()`,
      [group, JSON.stringify(parsed.data[group])],
    );
  }
  invalidateSettings();
  return parsed.data;
}

export function publicBaseUrl(settings: Settings): string {
  if (settings.general.publicBaseUrl) return settings.general.publicBaseUrl.replace(/\/+$/, '');
  if (env.publicBaseUrl) return env.publicBaseUrl.replace(/\/+$/, '');
  return `https://${settings.general.cdnDomain}`;
}
