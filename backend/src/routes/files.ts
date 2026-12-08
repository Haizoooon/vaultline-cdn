import { createReadStream } from 'node:fs';
import { mkdir, open, stat, statfs, utimes } from 'node:fs/promises';
import { dirname } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { fileTypeFromFile } from 'file-type';
import { many, one, query } from '../db/pool.js';
import { guard } from '../lib/auth.js';
import { getSettings, type Settings } from '../lib/settings.js';
import {
  AppError,
  badRequest,
  conflict,
  notFound,
  quotaExceeded,
  tooLarge,
} from '../lib/errors.js';
import { extensionOf, joinPath, normalizeName } from '../lib/paths.js';
import { mimeForExtension } from '../lib/mime.js';
import {
  serializeFile,
  serializeFolder,
  type FileRow,
  type FolderRow,
} from '../lib/serialize.js';
import { audit } from '../lib/audit.js';
import { consumeRateLimit } from '../lib/rate-limit.js';
import { parseBody } from '../lib/validate.js';
import {
  deleteDerivedAssets,
  diskPath,
  fileExists,
  moveDerivedAssets,
  moveDirectoryTree,
  moveIntoPlace,
  moveStored,
  folderTrees,
  paths,
  removeDirectoryTree,
  removeFileQuiet,
  removeStored,
  statStored,
  tempFile,
  thumbDiskPath,
} from '../services/storage.js';
import { processImageIfEnabled } from '../services/images.js';
import { syncNginxConfig } from '../services/nginx.js';
import { invalidatePathCache } from '../services/stats-ingest.js';

const uuid = z.string().uuid();

function idParam(value: string, label = 'ID'): string {
  const parsed = uuid.safeParse(value);
  if (!parsed.success) throw badRequest(`${label} is invalid.`);
  return parsed.data;
}

const FILE_SELECT = `
  SELECT f.*, u.name AS owner_name
  FROM files f LEFT JOIN users u ON u.id = f.owner_id
`;

async function loadFile(id: string): Promise<FileRow | null> {
  return one<FileRow>(`${FILE_SELECT} WHERE f.id = $1`, [id]);
}

async function loadFolder(id: string | null): Promise<FolderRow | null> {
  if (!id) return null;
  return one<FolderRow>('SELECT * FROM folders WHERE id = $1', [id]);
}

async function resolveFolder(folderId: unknown, folderPath?: unknown): Promise<FolderRow | null> {
  if (typeof folderPath === 'string' && folderPath.trim() !== '') {
    const clean = folderPath.trim().replace(/^\/+|\/+$/g, '');
    const row = await one<FolderRow>('SELECT * FROM folders WHERE path = $1', [clean]);
    if (!row) throw notFound('Target folder not found.');
    return row;
  }
  if (typeof folderId === 'string' && folderId !== '' && folderId !== 'root') {
    const row = await loadFolder(idParam(folderId, 'Folder ID'));
    if (!row) throw notFound('Target folder not found.');
    return row;
  }
  return null;
}

async function assertPathFree(
  path: string,
  options: { ignoreFileId?: string | null; ignoreFolderId?: string | null } = {},
): Promise<void> {
  const file = await one<{ id: string; name: string }>(
    `SELECT id, name FROM files WHERE path = $1 AND ($2::uuid IS NULL OR id <> $2)`,
    [path, options.ignoreFileId ?? null],
  );
  if (file) throw conflict(`"${file.name}" already exists at this path.`, { path });
  const folder = await one<{ id: string; name: string }>(
    `SELECT id, name FROM folders WHERE path = $1 AND ($2::uuid IS NULL OR id <> $2)`,
    [path, options.ignoreFolderId ?? null],
  );
  if (folder) throw conflict(`The folder "${folder.name}" already exists at this path.`, { path });
  if ((await fileExists(diskPath(true, path))) || (await fileExists(diskPath(false, path)))) {
    throw conflict('Files already exist in storage at this path.', { path });
  }
}

async function storageUsage(ownerId: string): Promise<{ total: number; own: number; quota: number | null }> {
  const totals = await one<{ total: number; own: number; quota: number | null }>(
    `SELECT
       (SELECT coalesce(sum(size),0)::bigint FROM files) AS total,
       (SELECT coalesce(sum(size),0)::bigint FROM files WHERE owner_id = $1) AS own,
       (SELECT storage_quota_bytes FROM users WHERE id = $1) AS quota`,
    [ownerId],
  );
  return { total: totals?.total ?? 0, own: totals?.own ?? 0, quota: totals?.quota ?? null };
}

function enforceQuota(usage: { total: number; own: number; quota: number | null }, settings: Settings, delta: number): void {
  if (usage.quota !== null && usage.own + delta > usage.quota) {
    throw quotaExceeded('This user has exhausted their storage quota.');
  }
  if (settings.storage.globalQuotaBytes !== null && usage.total + delta > settings.storage.globalQuotaBytes) {
    throw quotaExceeded('The global CDN storage limit has been reached.');
  }
}

function safeFilename(raw: string | undefined): string {
  if (!raw) return 'file';
  const base = raw.split(/[\\/]/).pop() ?? 'file';
  return normalizeName(base.replace(/[\u0000-\u001f\u007f]/g, '').trim() || 'file');
}

const IMAGE_ALIASES: Record<string, string> = {
  jpg: 'jpeg',
  jpeg: 'jpeg',
  tif: 'tiff',
  tiff: 'tiff',
  heic: 'heif',
  heif: 'heif',
  m4v: 'mp4',
  mp4: 'mp4',
  oga: 'ogg',
  ogv: 'ogg',
  ogg: 'ogg',
  opus: 'ogg',
};

const TEXT_EXTENSIONS = new Set([
  'txt', 'md', 'csv', 'json', 'xml', 'yaml', 'yml', 'css', 'js', 'mjs', 'html', 'htm', 'svg', 'rtf', 'ics', 'vcf', 'map',
  'obj', 'stl', 'gltf', 'fbx', 'bin',
]);

const BLOCKED_DETECTED = new Set(['exe', 'dll', 'elf', 'macho', 'msi', 'bat', 'cmd', 'ps1', 'sh', 'apk', 'deb', 'rpm', 'dylib', 'so']);

async function validateFileContent(
  temp: string,
  extension: string,
): Promise<{ mimeType: string; width: number | null; height: number | null }> {
  const detected = await fileTypeFromFile(temp).catch(() => undefined);
  if (detected && BLOCKED_DETECTED.has(detected.ext)) {
    throw badRequest('Executable files are not allowed.');
  }
  if (detected) {
    const expected = IMAGE_ALIASES[extension] ?? extension;
    const actual = IMAGE_ALIASES[detected.ext] ?? detected.ext;
    const containerAlias = detected.ext === 'zip' && ['fig', 'sketch', 'ai'].includes(extension);
    if (expected !== actual && !containerAlias && !(TEXT_EXTENSIONS.has(extension) && detected.mime.startsWith('text/'))) {
      throw badRequest(
        `The file content (${detected.mime}) does not match the .${extension} extension.`,
      );
    }
    return { mimeType: detected.mime, width: null, height: null };
  }
  if (!TEXT_EXTENSIONS.has(extension)) {
    throw badRequest(
      `The file content could not be verified as .${extension}. Please upload a valid file.`,
    );
  }
  return { mimeType: mimeForExtension(extension), width: null, height: null };
}

interface UploadPart {
  originalName: string;
  name: string;
  temp: string;
  size: number;
  checksum: string;
  tooLarge: boolean;
  error?: { code: string; message: string };
}

interface UploadError {
  name: string;
  code: string;
  message: string;
}

export async function fileRoutes(app: FastifyInstance): Promise<void> {
  // ── Browse / search ────────────────────────────────────────────────────────
  app.get('/files', { preHandler: guard({ scope: 'files:read' }) }, async (request) => {
    const settings = await getSettings();
    const queryParams = request.query as Record<string, string | undefined>;
    const folderIdRaw = queryParams.folderId;
    const search = queryParams.q?.trim() ?? '';
    const category = queryParams.type?.trim() ?? '';
    const sortKey = ['name', 'size', 'created_at', 'updated_at'].includes(queryParams.sort ?? '')
      ? (queryParams.sort as string)
      : 'created_at';
    const order = queryParams.order === 'asc' ? 'ASC' : 'DESC';
    const limit = Math.min(200, Math.max(1, Number.parseInt(queryParams.limit ?? '100', 10) || 100));
    const offset = Math.max(0, Number.parseInt(queryParams.offset ?? '0', 10) || 0);

    let folder: FolderRow | null = null;
    if (folderIdRaw && folderIdRaw !== 'root') {
      folder = await loadFolder(idParam(folderIdRaw, 'Folder ID'));
      if (!folder) throw notFound('Folder not found.');
    }

    const conditions: string[] = [];
    const values: unknown[] = [];
    if (search) {
      values.push(`%${search}%`);
      conditions.push(`(f.name ILIKE $${values.length} OR f.path ILIKE $${values.length})`);
    } else {
      values.push(folder?.id ?? null);
      conditions.push(`f.folder_id IS NOT DISTINCT FROM $${values.length}::uuid`);
    }
    if (category) {
      const categorySql: Record<string, string> = {
        image: `f.mime_type LIKE 'image/%'`,
        video: `f.mime_type LIKE 'video/%'`,
        audio: `f.mime_type LIKE 'audio/%'`,
        font: `(f.mime_type LIKE 'font/%' OR f.name ~* '\\.(woff2?|ttf|otf|eot)$')`,
        archive: `(f.mime_type LIKE '%zip%' OR f.mime_type LIKE '%tar%' OR f.mime_type LIKE '%rar%' OR f.mime_type LIKE '%7z%' OR f.name ~* '\\.(zip|gz|tar|rar|7z|bz2|xz)$')`,
        document: `(f.mime_type LIKE '%pdf%' OR f.mime_type LIKE '%word%' OR f.mime_type LIKE '%excel%' OR f.mime_type LIKE '%powerpoint%' OR f.mime_type LIKE 'text/%' OR f.mime_type LIKE '%json%' OR f.mime_type LIKE '%xml%' OR f.mime_type LIKE '%opendocument%')`,
        other: `NOT (f.mime_type LIKE 'image/%' OR f.mime_type LIKE 'video/%' OR f.mime_type LIKE 'audio/%' OR f.mime_type LIKE 'text/%' OR f.mime_type LIKE '%pdf%' OR f.mime_type LIKE '%zip%' OR f.mime_type LIKE 'font/%')`,
      };
      const sql = categorySql[category];
      if (!sql) throw badRequest('Unknown file type filter.');
      conditions.push(sql);
    }
    const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    const orderColumn = sortKey === 'name' ? 'f.name' : sortKey === 'size' ? 'f.size' : `f.${sortKey}`;
    const items = await many<FileRow>(
      `${FILE_SELECT} ${where} ORDER BY ${orderColumn} ${order} LIMIT $${values.length + 1} OFFSET $${values.length + 2}`,
      [...values, limit, offset],
    );
    const countRow = await one<{ count: number }>(
      `SELECT count(*)::int AS count FROM files f ${where}`,
      values,
    );

    let folders: FolderRow[] = [];
    if (!search) {
      const folderRows = await many<FolderRow & { file_count: number; total_size: number }>(
        `SELECT fo.*, coalesce(c.file_count,0)::int AS file_count, coalesce(c.total_size,0)::bigint AS total_size
         FROM folders fo
         LEFT JOIN (
           SELECT folder_id, count(*) AS file_count, sum(size) AS total_size
           FROM files GROUP BY folder_id
         ) c ON c.folder_id = fo.id
         WHERE fo.parent_id IS NOT DISTINCT FROM $1::uuid
         ORDER BY fo.name ASC`,
        [folder?.id ?? null],
      );
      folders = folderRows;
    }

    let breadcrumbs: Array<{ id: string | null; name: string; path: string }> = [];
    if (folder) {
      const ancestors = await many<{ id: string; name: string; path: string }>(
        `SELECT id, name, path FROM folders
         WHERE path = $1 OR $1 LIKE path || '/%'
         ORDER BY length(path) ASC`,
        [folder.path],
      );
      breadcrumbs = [
        { id: null, name: 'All files', path: '' },
        ...ancestors.map((row) => ({ id: row.id, name: row.name, path: row.path })),
      ];
    } else {
      breadcrumbs = [{ id: null, name: 'All files', path: '' }];
    }

    return {
      folder: folder ? serializeFolder(folder) : null,
      breadcrumbs,
      folders: folders.map(serializeFolder),
      files: items.map((item) => serializeFile(item, settings)),
      total: search ? (countRow?.count ?? 0) : items.length,
      limit,
      offset,
      search,
    };
  });

  // ── Upload ────────────────────────────────────────────────────────────────
  app.post('/files', { preHandler: guard({ scope: 'files:write' }) }, async (request, reply) => {
    const settings = await getSettings();
    const auth = request.auth!;
    if (auth.via === 'api' && auth.apiKeyId) {
      const uploadLimit = await consumeRateLimit(`upload:${auth.apiKeyId}`, settings.api.uploadRateLimit, 60);
      if (!uploadLimit.allowed) {
        reply.header('Retry-After', String(uploadLimit.resetSeconds));
        throw new AppError(429, 'rate_limited', 'Upload rate limit reached.');
      }
    }

    try {
      const fsInfo = await statfs(paths.root);
      const freeBytes = Number(fsInfo.bavail) * Number(fsInfo.bsize);
      if (freeBytes > 0 && freeBytes < 512 * 1024 * 1024) {
        throw new AppError(507, 'disk_full', 'Not enough free disk space on the server.');
      }
    } catch (error) {
      if (error instanceof AppError) throw error;
    }

    const uploads: UploadPart[] = [];
    const fields: Record<string, string> = {};
    const errors: UploadError[] = [];
    let fileCount = 0;
    let totalBytes = 0;
    const maxFiles = settings.storage.maxFilesPerRequest;
    const maxBytes = settings.storage.maxUploadBytes;
    const aggregateCap = maxBytes * 2;

    try {
      for await (const part of request.parts()) {
        if (part.type === 'field') {
          fields[part.fieldname] = String(part.value);
          continue;
        }
        fileCount += 1;
        const originalName = part.filename ?? 'file';
        if (fileCount > maxFiles) {
          part.file.resume();
          errors.push({
            name: originalName,
            code: 'too_many_files',
            message: `Maximum ${maxFiles} files per upload.`,
          });
          continue;
        }

        const tmp = tempFile(`upload-${randomUUID()}.part`);
        const handle = await open(tmp, 'w');
        const hash = createHash('sha256');
        let size = 0;
        let tooLarge = false;
        let writeError: Error | null = null;
        try {
          for await (const chunk of part.file) {
            const buffer = chunk as Buffer;
            size += buffer.length;
            totalBytes += buffer.length;
            if (size > maxBytes || totalBytes > aggregateCap) {
              tooLarge = true;
              continue;
            }
            hash.update(buffer);
            try {
              await handle.write(buffer);
            } catch (error) {
              writeError = error as Error;
              break;
            }
          }
        } finally {
          await handle.close();
        }
        let name = originalName;
        try {
          name = safeFilename(originalName);
        } catch (error) {
          await removeFileQuiet(tmp);
          errors.push({ name: originalName, code: 'invalid_name', message: (error as Error).message });
          continue;
        }
        if (writeError) {
          await removeFileQuiet(tmp);
          errors.push({ name, code: 'write_failed', message: 'File could not be saved.' });
          continue;
        }
        if (tooLarge) {
          await removeFileQuiet(tmp);
          errors.push({
            name,
            code: 'too_large',
            message: `File is too large. Maximum ${Math.round(maxBytes / 1024 / 1024)} MB per file.`,
          });
          continue;
        }
        uploads.push({
          originalName,
          name,
          temp: tmp,
          size,
          checksum: hash.digest('hex'),
          tooLarge: false,
        });
      }

      const folder = await resolveFolder(fields.folderId, fields.folderPath);
      const overwrite = fields.overwrite === 'true' || fields.overwrite === '1';
      const defaultPrivate = settings.storage.defaultPrivate;
      const isPublic =
        fields.isPublic === undefined ? !defaultPrivate : fields.isPublic === 'true' || fields.isPublic === '1';
      let cacheTtl: number | null = null;
      if (fields.cacheTtl !== undefined && fields.cacheTtl !== '' && fields.cacheTtl !== 'null') {
        const parsed = Number.parseInt(fields.cacheTtl, 10);
        if (!Number.isFinite(parsed) || parsed < 0 || parsed > 31536000) {
          throw badRequest('Cache TTL must be between 0 and 31536000 seconds.');
        }
        cacheTtl = parsed;
      }

      const usage = await storageUsage(auth.user.id);
      const results: FileRow[] = [];
      let quotaDelta = 0;
      let configDirty = false;

      for (const upload of uploads) {
        try {
          const extension = extensionOf(upload.name);
          if (!extension || !settings.storage.allowedExtensions.includes(extension)) {
            throw badRequest(`File type .${extension || '?'} is not allowed.`);
          }
          const relPath = joinPath(folder?.path ?? null, upload.name);
          if (relPath.split('/').some((segment) => segment.startsWith('.') || segment.startsWith('_'))) {
            throw badRequest('File names starting with "." or "_" are reserved.');
          }
          const validation = await validateFileContent(upload.temp, extension);
          const sizeDelta = upload.size;
          enforceQuota(
            { ...usage, total: usage.total + quotaDelta, own: usage.own + quotaDelta },
            settings,
            sizeDelta,
          );

          const existing = await one<FileRow>('SELECT * FROM files WHERE path = $1', [relPath]);
          if (existing && !overwrite) {
            throw conflict(`"${upload.name}" already exists.`, { path: relPath, existingId: existing.id });
          }
          if (!existing) await assertPathFree(relPath);

          let fileRow: FileRow | null = null;
          if (existing) {
            let movedOld = false;
            try {
              await moveStored(
                existing.is_public,
                existing.path,
                existing.is_public,
                `${existing.path}.__vaultline_backup__`,
              );
              movedOld = true;
              await moveIntoPlace(upload.temp, isPublic, relPath);
              await deleteDerivedAssets(existing.path, existing.is_public);
              const updated = await one<FileRow>(
                `UPDATE files SET name = $1, path = $2, mime_type = $3, size = $4, checksum_sha256 = $5,
                   owner_id = $6, is_public = $7, cache_ttl = $8, width = NULL, height = NULL,
                   thumbnail_key = NULL, updated_at = now()
                 WHERE id = $9 RETURNING *`,
                [
                  upload.name,
                  relPath,
                  validation.mimeType,
                  upload.size,
                  upload.checksum,
                  auth.user.id,
                  isPublic,
                  cacheTtl,
                  existing.id,
                ],
              );
              if (!updated) throw new AppError(500, 'update_failed', 'File could not be updated.');
              await removeStored(existing.is_public, `${existing.path}.__vaultline_backup__`);
              quotaDelta += upload.size - existing.size;
              fileRow = updated;
            } catch (error) {
              if (existing.is_public !== isPublic) {
                await removeStored(isPublic, relPath).catch(() => undefined);
              }
              if (movedOld) {
                await moveStored(existing.is_public, `${existing.path}.__vaultline_backup__`, existing.is_public, existing.path).catch(() => undefined);
              }
              throw error;
            }
          } else {
            await moveIntoPlace(upload.temp, isPublic, relPath);
            try {
              fileRow = await one<FileRow>(
                `INSERT INTO files (folder_id, name, path, mime_type, size, checksum_sha256, owner_id, is_public, cache_ttl)
                 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING *`,
                [
                  folder?.id ?? null,
                  upload.name,
                  relPath,
                  validation.mimeType,
                  upload.size,
                  upload.checksum,
                  auth.user.id,
                  isPublic,
                  cacheTtl,
                ],
              );
            } catch (error) {
              await removeStored(isPublic, relPath);
              throw error;
            }
            quotaDelta += upload.size;
          }
          if (!fileRow) throw new AppError(500, 'insert_failed', 'File could not be saved.');

          if (validation.mimeType.startsWith('image/')) {
            const imageResult = await processImageIfEnabled(relPath, isPublic, settings);
            if (imageResult.thumbnailKey || imageResult.width) {
              const withImage = await one<FileRow>(
                `UPDATE files SET width = $1, height = $2, thumbnail_key = $3 WHERE id = $4 RETURNING *`,
                [imageResult.width, imageResult.height, imageResult.thumbnailKey, fileRow.id],
              );
              if (withImage) fileRow = withImage;
            }
          }
          invalidatePathCache(relPath);
          const full = await loadFile(fileRow.id);
          results.push(full ?? fileRow);
          configDirty = true;
        } catch (error) {
          if (error instanceof AppError) {
            errors.push({ name: upload.name, code: error.code, message: error.message });
          } else {
            const code = (error as { code?: string }).code;
            if (code === '23505') {
              errors.push({ name: upload.name, code: 'conflict', message: 'A file with this name already exists.' });
            } else {
              request.log.error({ err: error, file: upload.name }, 'upload failed');
              errors.push({ name: upload.name, code: 'upload_failed', message: 'Upload failed.' });
            }
          }
        } finally {
          await removeFileQuiet(upload.temp);
        }
      }

      if (configDirty) await syncNginxConfig(true);
      const settingsAfter = await getSettings();
      const response = {
        files: results.map((file) => serializeFile(file, settingsAfter)),
        errors,
        uploaded: results.length,
      };
      if (!results.length) {
        const code = errors.some((error) => error.code === 'conflict')
          ? 409
          : errors.some((error) => error.code === 'too_large')
            ? 413
            : errors.some((error) => error.code === 'quota_exceeded')
              ? 507
              : 400;
        return reply.code(code).send(response);
      }
      if (results.length > 0) {
        await audit(
          { id: auth.user.id, label: auth.via === 'api' ? `api:${auth.apiKeyName}` : auth.user.email },
          'file.upload',
          {
            targetType: 'file',
            targetId: results[0]!.id,
            ip: request.ip,
            meta: { count: results.length, names: results.map((file) => file.name), folderId: folder?.id ?? null },
          },
        );
      }
      return reply.code(201).send(response);
    } catch (error) {
      for (const upload of uploads) await removeFileQuiet(upload.temp);
      throw error;
    }
  });

  // ── Single file ───────────────────────────────────────────────────────────
  app.get('/files/:id', { preHandler: guard({ scope: 'files:read' }) }, async (request) => {
    const { id } = request.params as { id: string };
    const file = await loadFile(idParam(id, 'File ID'));
    if (!file) throw notFound('File not found.');
    const settings = await getSettings();
    return { file: serializeFile(file, settings) };
  });

  const updateFileSchema = z.object({
    name: z.string().min(1).max(180).optional(),
    folderId: z.string().nullable().optional(),
    isPublic: z.boolean().optional(),
    cacheTtl: z.number().int().min(0).max(31536000).nullable().optional(),
  });

  app.patch('/files/:id', { preHandler: guard({ scope: 'files:write' }) }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const file = await loadFile(idParam(id, 'File ID'));
    if (!file) throw notFound('File not found.');
    const body = parseBody(updateFileSchema, request.body);
    if (Object.keys(body).length === 0) throw badRequest('No changes submitted.');

    let targetFolder = file.folder_id ? await loadFolder(file.folder_id) : null;
    if (body.folderId !== undefined) {
      targetFolder = await resolveFolder(body.folderId);
    }
    const newName = body.name ? normalizeName(body.name) : file.name;
    const newPath = joinPath(targetFolder?.path ?? null, newName);
    const newPublic = body.isPublic ?? file.is_public;
    const pathChanged = newPath !== file.path;
    const visibilityChanged = newPublic !== file.is_public;

    if (pathChanged || visibilityChanged) {
      if (pathChanged) {
        await assertPathFree(newPath, { ignoreFileId: file.id });
      } else if (visibilityChanged) {
        const targetExists = await fileExists(diskPath(newPublic, newPath));
        if (targetExists) throw conflict('A file already exists at the target path.');
      }
      const sourceExists = await fileExists(diskPath(file.is_public, file.path));
      if (!sourceExists) throw new AppError(500, 'missing_file', 'The file is missing from storage and cannot be moved.');
      await moveStored(file.is_public, file.path, newPublic, newPath);
      try {
        await moveDerivedAssets(file.path, newPath, file.is_public, newPublic);
        const updated = await one<FileRow>(
          `UPDATE files SET folder_id = $1, name = $2, path = $3, is_public = $4,
             cache_ttl = $5, updated_at = now()
           WHERE id = $6 RETURNING *`,
          [
            targetFolder?.id ?? null,
            newName,
            newPath,
            newPublic,
            body.cacheTtl === undefined ? file.cache_ttl : body.cacheTtl,
            file.id,
          ],
        );
        if (!updated) throw new AppError(500, 'update_failed', 'Update failed.');
        invalidatePathCache(file.path);
        invalidatePathCache(newPath);
      } catch (error) {
        await moveStored(newPublic, newPath, file.is_public, file.path).catch(() => undefined);
        throw error;
      }
    } else {
      const updated = await one<FileRow>(
        `UPDATE files SET name = $1, folder_id = $2, cache_ttl = $3, updated_at = now()
         WHERE id = $4 RETURNING *`,
        [
          newName,
          targetFolder?.id ?? null,
          body.cacheTtl === undefined ? file.cache_ttl : body.cacheTtl,
          file.id,
        ],
      );
      if (!updated) throw new AppError(500, 'update_failed', 'Update failed.');
    }

    if (body.cacheTtl !== undefined || file.cache_ttl !== null) await syncNginxConfig(true);
    await audit(
      { id: request.auth!.user.id, label: request.auth!.user.email },
      'file.update',
      {
        targetType: 'file',
        targetId: file.id,
        ip: request.ip,
        meta: { oldPath: file.path, newPath, isPublic: newPublic },
      },
    );
    const updated = await loadFile(file.id);
    const settings = await getSettings();
    return reply.send({ file: updated ? serializeFile(updated, settings) : null });
  });

  app.delete('/files/:id', { preHandler: guard({ scope: 'files:delete' }) }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const file = await loadFile(idParam(id, 'File ID'));
    if (!file) throw notFound('File not found.');
    await removeStored(file.is_public, file.path).catch(() => undefined);
    await deleteDerivedAssets(file.path, file.is_public);
    await query('DELETE FROM files WHERE id = $1', [file.id]);
    invalidatePathCache(file.path);
    await syncNginxConfig(true);
    await audit(
      { id: request.auth!.user.id, label: request.auth!.user.email },
      'file.delete',
      { targetType: 'file', targetId: file.id, ip: request.ip, meta: { name: file.name, path: file.path, size: file.size } },
    );
    return reply.send({ ok: true });
  });

  app.post('/files/:id/purge', { preHandler: guard({ scope: 'files:write' }) }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const file = await loadFile(idParam(id, 'File ID'));
    if (!file) throw notFound('File not found.');
    const stored = await statStored(file.is_public, file.path);
    if (stored) {
      const now = new Date();
      await utimes(diskPath(file.is_public, file.path), now, now);
    }
    await deleteDerivedAssets(file.path, file.is_public);
    const settings = await getSettings();
    const image = await processImageIfEnabled(file.path, file.is_public, settings);
    const updated = await one<FileRow>(
      `UPDATE files SET updated_at = now(), width = COALESCE($1, width), height = COALESCE($2, height),
         thumbnail_key = $3 WHERE id = $4 RETURNING *`,
      [image.width, image.height, image.thumbnailKey, file.id],
    );
    await syncNginxConfig(true);
    await audit(
      { id: request.auth!.user.id, label: request.auth!.user.email },
      'file.purge',
      { targetType: 'file', targetId: file.id, ip: request.ip, meta: { path: file.path } },
    );
    const fresh = await loadFile(file.id);
    return reply.send({
      ok: true,
      purgedAt: new Date().toISOString(),
      file: fresh ? serializeFile(fresh, settings) : null,
    });
  });

  app.get('/files/:id/thumbnail', { preHandler: guard({ scope: 'files:read' }) }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const file = await loadFile(idParam(id, 'File ID'));
    if (!file) throw notFound('File not found.');
    if (!file.thumbnail_key) throw notFound('No preview available.');
    const thumbnailPath = thumbDiskPath(file.path);
    if (!(await fileExists(thumbnailPath))) throw notFound('No preview available.');
    reply.header('Cache-Control', 'private, max-age=300');
    reply.type('image/webp');
    return reply.send(createReadStream(thumbnailPath));
  });

  app.get('/files/:id/download', { preHandler: guard({ scope: 'files:read' }) }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const file = await loadFile(idParam(id, 'File ID'));
    if (!file) throw notFound('File not found.');
    const filePath = diskPath(file.is_public, file.path);
    if (!(await fileExists(filePath))) throw notFound('File is missing from storage.');
    reply.header('Content-Type', file.mime_type);
    reply.header('Content-Length', String(file.size));
    reply.header('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(file.name)}`);
    reply.header('Cache-Control', 'private, no-store');
    if (request.method === 'HEAD') return reply.send();
    return reply.send(createReadStream(filePath));
  });

  app.get('/files/:id/preview', { preHandler: guard({ scope: 'files:read' }) }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const file = await loadFile(idParam(id, 'File ID'));
    if (!file) throw notFound('File not found.');
    const filePath = diskPath(file.is_public, file.path);
    let info;
    try {
      info = await stat(filePath);
    } catch {
      throw notFound('File is missing from storage.');
    }
    if (!info.isFile()) throw notFound('File is missing from storage.');
    reply.header('Content-Type', file.mime_type);
    reply.header('Content-Disposition', `inline; filename*=UTF-8''${encodeURIComponent(file.name)}`);
    reply.header('Cache-Control', 'private, max-age=120');
    reply.header('Accept-Ranges', 'bytes');
    reply.header('ETag', `"${file.checksum_sha256.slice(0, 32)}"`);
    const range = request.headers.range;
    if (range) {
      const match = /^bytes=(\d*)-(\d*)$/.exec(range);
      if (match) {
        const start = match[1] ? Number.parseInt(match[1], 10) : 0;
        const end = match[2] ? Math.min(Number.parseInt(match[2], 10), info.size - 1) : info.size - 1;
        if (Number.isFinite(start) && start <= end && start < info.size) {
          reply.code(206);
          reply.header('Content-Range', `bytes ${start}-${end}/${info.size}`);
          reply.header('Content-Length', String(end - start + 1));
          if (request.method === 'HEAD') return reply.send();
          return reply.send(createReadStream(filePath, { start, end }));
        }
      }
    }
    reply.header('Content-Length', String(info.size));
    if (request.method === 'HEAD') return reply.send();
    return reply.send(createReadStream(filePath));
  });

  // ── Folders ───────────────────────────────────────────────────────────────
  app.get('/folders', { preHandler: guard({ scope: 'files:read' }) }, async () => {
    const rows = await many<FolderRow>('SELECT * FROM folders ORDER BY path ASC');
    return { folders: rows.map(serializeFolder) };
  });

  const createFolderSchema = z.object({
    name: z.string().min(1).max(180),
    parentId: z.string().nullable().optional(),
  });

  app.post('/folders', { preHandler: guard({ scope: 'folders:write' }) }, async (request, reply) => {
    const body = parseBody(createFolderSchema, request.body);
    const name = normalizeName(body.name);
    const parent = await resolveFolder(body.parentId ?? null);
    const path = joinPath(parent?.path ?? null, name);
    await assertPathFree(path);
    const created = await one<FolderRow>(
      `INSERT INTO folders (parent_id, name, path, owner_id) VALUES ($1, $2, $3, $4) RETURNING *`,
      [parent?.id ?? null, name, path, request.auth!.user.id],
    );
    await Promise.all([
      ensureDirFor(path),
      ensureDirFor(path, true),
    ]);
    await audit(
      { id: request.auth!.user.id, label: request.auth!.user.email },
      'folder.create',
      { targetType: 'folder', targetId: created?.id, ip: request.ip, meta: { path } },
    );
    return reply.code(201).send({ folder: created ? serializeFolder(created) : null });
  });

  const updateFolderSchema = z.object({
    name: z.string().min(1).max(180).optional(),
    parentId: z.string().nullable().optional(),
  });

  app.patch('/folders/:id', { preHandler: guard({ scope: 'folders:write' }) }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const folder = await loadFolder(idParam(id, 'Folder ID'));
    if (!folder) throw notFound('Folder not found.');
    const body = parseBody(updateFolderSchema, request.body);
    const newName = body.name ? normalizeName(body.name) : folder.name;
    let parent = folder.parent_id ? await loadFolder(folder.parent_id) : null;
    if (body.parentId !== undefined) {
      parent = await resolveFolder(body.parentId);
      if (parent && (parent.id === folder.id || parent.path === folder.path || parent.path.startsWith(`${folder.path}/`))) {
        throw badRequest('A folder cannot be moved into itself or one of its subfolders.');
      }
    }
    const newPath = joinPath(parent?.path ?? null, newName);
    if (newPath === folder.path) {
      const same = await loadFolder(folder.id);
      return reply.send({ folder: same ? serializeFolder(same) : null });
    }
    const folderConflict = await one('SELECT 1 FROM folders WHERE path = $1 AND id <> $2', [newPath, folder.id]);
    const fileConflict = await one('SELECT 1 FROM files WHERE path = $1 OR path LIKE $2', [newPath, `${newPath}/%`]);
    if (folderConflict || fileConflict) throw conflict('A folder or file already exists at the target path.');

    const trees = [...folderTrees];
    const moved: string[] = [];
    try {
      for (const tree of trees) {
        if (await moveDirectoryTree(tree, folder.path, newPath)) moved.push(tree);
      }
      await query('BEGIN');
      try {
        await query(
          `UPDATE folders SET path = $1, parent_id = $2, name = $3, updated_at = now() WHERE id = $4`,
          [newPath, parent?.id ?? null, newName, folder.id],
        );
        await query(
          `UPDATE folders SET path = $1 || substr(path, $2), updated_at = now()
           WHERE path LIKE $3`,
          [newPath, folder.path.length + 1, `${folder.path}/%`],
        );
        await query(
          `UPDATE files SET path = $1 || substr(path, $2), updated_at = now()
           WHERE path = $3 OR path LIKE $4`,
          [newPath, folder.path.length + 1, folder.path, `${folder.path}/%`],
        );
        await query('COMMIT');
      } catch (error) {
        await query('ROLLBACK');
        throw error;
      }
    } catch (error) {
      for (const tree of moved.reverse()) {
        await moveDirectoryTree(tree, newPath, folder.path).catch(() => undefined);
      }
      throw error;
    }
    invalidatePathCache();
    await syncNginxConfig(true);
    await audit(
      { id: request.auth!.user.id, label: request.auth!.user.email },
      'folder.update',
      { targetType: 'folder', targetId: folder.id, ip: request.ip, meta: { oldPath: folder.path, newPath } },
    );
    const updated = await loadFolder(folder.id);
    const settings = await getSettings();
    void settings;
    return reply.send({ folder: updated ? serializeFolder(updated) : null });
  });

  app.delete('/folders/:id', { preHandler: guard({ scope: 'folders:write' }) }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const recursive = (request.query as { recursive?: string }).recursive === 'true';
    const folder = await loadFolder(idParam(id, 'Folder ID'));
    if (!folder) throw notFound('Folder not found.');
    const wanted = await many<FileRow>('SELECT * FROM files WHERE path = $1 OR path LIKE $2', [
      folder.path,
      `${folder.path}/%`,
    ]);
    const children = await one<{ count: number }>('SELECT count(*)::int AS count FROM folders WHERE path LIKE $1', [
      `${folder.path}/%`,
    ]);
    const hasChildren = (children?.count ?? 0) > 0;
    if (!recursive && (wanted.length > 0 || hasChildren)) {
      throw conflict('The folder is not empty. Confirm deletion with "recursive=true".', {
        files: wanted.length,
        folders: children?.count ?? 0,
      });
    }
    for (const file of wanted) {
      await removeStored(file.is_public, file.path).catch(() => undefined);
      await deleteDerivedAssets(file.path, file.is_public);
      invalidatePathCache(file.path);
    }
    await query('DELETE FROM files WHERE path = $1 OR path LIKE $2', [folder.path, `${folder.path}/%`]);
    await query('DELETE FROM folders WHERE id = $1', [folder.id]);
    for (const tree of folderTrees) {
      await removeDirectoryTree(tree, folder.path).catch(() => undefined);
    }
    await syncNginxConfig(true);
    await audit(
      { id: request.auth!.user.id, label: request.auth!.user.email },
      'folder.delete',
      { targetType: 'folder', targetId: folder.id, ip: request.ip, meta: { path: folder.path, files: wanted.length } },
    );
    return reply.send({ ok: true, deletedFiles: wanted.length });
  });
}

async function ensureDirFor(relPath: string, isPublic = false): Promise<void> {
  await mkdir(dirname(diskPath(isPublic, `${relPath}/x`)), { recursive: true, mode: 0o755 });
}
