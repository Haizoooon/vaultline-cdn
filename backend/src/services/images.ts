import { rename, stat, unlink } from 'node:fs/promises';
import { dirname } from 'node:path';
import sharp from 'sharp';
import { createLogger } from '../lib/logger.js';
import type { Settings } from '../lib/settings.js';
import {
  diskPath,
  ensureParent,
  fileExists,
  tempFile,
  thumbDiskPath,
  variantDiskPath,
} from './storage.js';

const log = createLogger('images');

sharp.cache(false);
sharp.concurrency(2);

const OPTIMIZABLE = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/avif', 'image/tiff']);
const MAX_OPTIMIZE_BYTES = 40 * 1024 * 1024;

export interface ImageResult {
  width: number | null;
  height: number | null;
  thumbnailKey: string | null;
}

async function atomicWrite(target: string, work: (tmp: string) => Promise<unknown>): Promise<void> {
  await ensureParent(target);
  const tmp = tempFile(`img-${Date.now()}-${Math.random().toString(36).slice(2)}`);
  try {
    await work(tmp);
    await rename(tmp, target);
  } catch (error) {
    await unlink(tmp).catch(() => undefined);
    throw error;
  }
}

export async function processImage(
  relPath: string,
  isPublic: boolean,
  options: { thumbnails: boolean; optimize: boolean },
): Promise<ImageResult> {
  const source = diskPath(isPublic, relPath);
  const result: ImageResult = { width: null, height: null, thumbnailKey: null };
  try {
    const info = await stat(source);
    const metadata = await sharp(source).metadata();
    result.width = metadata.width ?? null;
    result.height = metadata.height ?? null;
    if (!metadata.format || metadata.format === 'svg' || (metadata.pages ?? 1) > 1) return result;
    if (info.size > MAX_OPTIMIZE_BYTES) return result;
    if (!OPTIMIZABLE.has(`image/${metadata.format}`) && metadata.format !== 'heif') return result;

    if (options.thumbnails && (metadata.width ?? 0) > 0) {
      await atomicWrite(thumbDiskPath(relPath), async (tmp) => {
        await sharp(source)
          .rotate()
          .resize({ width: 480, height: 480, fit: 'inside', withoutEnlargement: true })
          .webp({ quality: 78 })
          .toFile(tmp);
      });
      result.thumbnailKey = `${relPath}.webp`;
    }

    if (options.optimize) {
      const original = info.size;
      const candidates: Array<{ ext: 'webp' | 'avif'; quality: number }> = [
        { ext: 'webp', quality: 82 },
        { ext: 'avif', quality: 55 },
      ];
      for (const candidate of candidates) {
        const target = variantDiskPath(relPath, candidate.ext, isPublic);
        if (await fileExists(target)) continue;
        try {
          await atomicWrite(target, async (tmp) => {
            await sharp(source)
              .rotate()
              .resize({ width: 3840, withoutEnlargement: true })
              .toFormat(candidate.ext === 'webp' ? 'webp' : 'avif', { quality: candidate.quality, effort: 4 })
              .toFile(tmp);
          });
          const variantInfo = await stat(target);
          if (variantInfo.size >= original) {
            await unlink(target).catch(() => undefined);
          }
        } catch (error) {
          log.warn('variant generation failed', { path: relPath, format: candidate.ext, error: (error as Error).message });
        }
      }
    }
  } catch (error) {
    log.warn('image processing failed', { path: relPath, error: (error as Error).message });
  }
  return result;
}

export async function processImageIfEnabled(
  relPath: string,
  isPublic: boolean,
  settings: Settings,
): Promise<ImageResult> {
  if (!settings.storage.generateThumbnails && !settings.storage.imageOptimization) {
    return { width: null, height: null, thumbnailKey: null };
  }
  return processImage(relPath, isPublic, {
    thumbnails: settings.storage.generateThumbnails,
    optimize: settings.storage.imageOptimization,
  });
}
