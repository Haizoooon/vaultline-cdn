import { constants } from 'node:fs';
import { access, mkdir, rename, rm, stat, unlink } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';
import { env } from '../env.js';
import { assertSafeRelativePath } from '../lib/paths.js';

export const paths = {
  root: env.storageRoot,
  files: join(env.storageRoot, 'files'),
  private: join(env.storageRoot, 'private'),
  thumbs: join(env.storageRoot, 'thumbs'),
  temp: join(env.storageRoot, 'tmp'),
  logs: join(env.storageRoot, 'logs'),
  config: join(env.storageRoot, 'config'),
  certs: join(env.storageRoot, 'certs'),
} as const;

export async function initStorage(): Promise<void> {
  for (const dir of Object.values(paths)) {
    await mkdir(dir, { recursive: true, mode: 0o755 });
  }
}

function safeJoin(base: string, relPath: string): string {
  const safe = assertSafeRelativePath(relPath);
  const target = resolve(base, safe);
  if (target !== base && !target.startsWith(`${base}${sep}`)) {
    throw new Error('Path traversal detected');
  }
  return target;
}

export function diskPath(isPublic: boolean, relPath: string): string {
  return safeJoin(isPublic ? paths.files : paths.private, relPath);
}

export function variantDiskPath(relPath: string, extension: 'webp' | 'avif', isPublic: boolean): string {
  return diskPath(isPublic, `_variants/${relPath}.${extension}`);
}

export function thumbDiskPath(relPath: string): string {
  return safeJoin(paths.thumbs, `${relPath}.webp`);
}

export async function ensureParent(filePath: string): Promise<void> {
  await mkdir(dirname(filePath), { recursive: true, mode: 0o755 });
}

export async function fileExists(filePath: string): Promise<boolean> {
  try {
    await access(filePath, constants.F_OK);
    return true;
  } catch {
    return false;
  }
}

export async function moveIntoPlace(tempFile: string, isPublic: boolean, relPath: string): Promise<void> {
  const target = diskPath(isPublic, relPath);
  await ensureParent(target);
  await rename(tempFile, target);
}

export async function removeStored(isPublic: boolean, relPath: string): Promise<void> {
  await rm(diskPath(isPublic, relPath), { force: true });
}

export async function removeFileQuiet(filePath: string): Promise<void> {
  await unlink(filePath).catch(() => undefined);
}

export async function statStored(isPublic: boolean, relPath: string): Promise<{ size: number; mtime: Date } | null> {
  try {
    const info = await stat(diskPath(isPublic, relPath));
    if (!info.isFile()) return null;
    return { size: info.size, mtime: info.mtime };
  } catch {
    return null;
  }
}

export async function moveStored(fromPublic: boolean, fromPath: string, toPublic: boolean, toPath: string): Promise<void> {
  const source = diskPath(fromPublic, fromPath);
  const target = diskPath(toPublic, toPath);
  await ensureParent(target);
  await rename(source, target);
}

/** Directory helper for folder moves. Returns true if the directory existed. */
export async function moveStoredDirectory(fromPublic: boolean, fromRel: string, toRel: string): Promise<boolean> {
  const base = fromPublic ? paths.files : paths.private;
  const source = safeJoin(base, fromRel);
  const target = safeJoin(base, toRel);
  if (!(await fileExists(source))) return false;
  await mkdir(dirname(target), { recursive: true, mode: 0o755 });
  await rename(source, target);
  return true;
}

export async function removeStoredDirectory(isPublic: boolean, relPath: string): Promise<void> {
  await rm(safeJoin(isPublic ? paths.files : paths.private, relPath), { recursive: true, force: true });
}

/** Moves a directory inside any of the storage trees (files, variants, thumbs). */
export async function moveDirectoryTree(baseDir: string, fromRel: string, toRel: string): Promise<boolean> {
  const source = safeJoin(baseDir, fromRel);
  const target = safeJoin(baseDir, toRel);
  if (!(await fileExists(source))) return false;
  await mkdir(dirname(target), { recursive: true, mode: 0o755 });
  await rename(source, target);
  return true;
}

export async function removeDirectoryTree(baseDir: string, relPath: string): Promise<void> {
  await rm(safeJoin(baseDir, relPath), { recursive: true, force: true });
}

export async function deleteDerivedAssets(relPath: string, isPublic: boolean): Promise<void> {
  await Promise.all([
    removeFileQuiet(variantDiskPath(relPath, 'webp', isPublic)),
    removeFileQuiet(variantDiskPath(relPath, 'avif', isPublic)),
    removeFileQuiet(thumbDiskPath(relPath)),
  ]);
}

export async function moveDerivedAssets(fromPath: string, toPath: string, fromPublic: boolean, toPublic: boolean): Promise<void> {
  for (const extension of ['webp', 'avif'] as const) {
    const source = variantDiskPath(fromPath, extension, fromPublic);
    if (await fileExists(source)) {
      const target = variantDiskPath(toPath, extension, toPublic);
      await ensureParent(target);
      await rename(source, target).catch(() => undefined);
    }
  }
  const thumbSource = thumbDiskPath(fromPath);
  if (await fileExists(thumbSource)) {
    const thumbTarget = thumbDiskPath(toPath);
    await ensureParent(thumbTarget);
    await rename(thumbSource, thumbTarget).catch(() => undefined);
  }
}

export const folderTrees = [paths.files, paths.private, paths.thumbs] as const;

export function tempFile(name: string): string {
  return join(paths.temp, name);
}
