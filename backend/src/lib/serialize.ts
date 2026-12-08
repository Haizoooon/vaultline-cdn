import { publicBaseUrl, type Settings } from '../lib/settings.js';
import { encodePublicPath, extensionOf } from '../lib/paths.js';
import { categoryForMime } from '../lib/mime.js';
import { signPath } from '../lib/tokens.js';

export interface FileRow {
  id: string;
  folder_id: string | null;
  name: string;
  path: string;
  mime_type: string;
  size: number;
  checksum_sha256: string;
  owner_id: string | null;
  owner_name?: string | null;
  is_public: boolean;
  cache_ttl: number | null;
  width: number | null;
  height: number | null;
  thumbnail_key: string | null;
  created_at: Date;
  updated_at: Date;
}

export interface FolderRow {
  id: string;
  parent_id: string | null;
  name: string;
  path: string;
  owner_id: string | null;
  created_at: Date;
  updated_at: Date;
  file_count?: number;
  total_size?: number;
}

export function publicUrlFor(file: Pick<FileRow, 'path' | 'is_public'>, settings: Settings): string {
  const base = `${publicBaseUrl(settings)}/${encodePublicPath(file.path)}`;
  if (file.is_public) return base;
  const signed = signPath(file.path, settings.cdn.signedUrlTtl);
  return `${base}?exp=${signed.exp}&sig=${signed.sig}`;
}

export function serializeFile(file: FileRow, settings: Settings) {
  return {
    id: file.id,
    name: file.name,
    path: file.path,
    folderId: file.folder_id,
    mimeType: file.mime_type,
    category: categoryForMime(file.mime_type),
    extension: extensionOf(file.name),
    size: file.size,
    checksum: file.checksum_sha256,
    isPublic: file.is_public,
    cacheTtl: file.cache_ttl,
    width: file.width,
    height: file.height,
    hasThumbnail: Boolean(file.thumbnail_key),
    thumbnailUrl: file.thumbnail_key ? `/api/v1/files/${file.id}/thumbnail?v=${file.updated_at.getTime()}` : null,
    url: publicUrlFor(file, settings),
    downloadUrl: `/api/v1/files/${file.id}/download`,
    ownerId: file.owner_id,
    ownerName: file.owner_name ?? null,
    createdAt: file.created_at.toISOString(),
    updatedAt: file.updated_at.toISOString(),
  };
}

export function serializeFolder(folder: FolderRow) {
  return {
    id: folder.id,
    parentId: folder.parent_id,
    name: folder.name,
    path: folder.path,
    fileCount: folder.file_count ?? 0,
    totalSize: folder.total_size ?? 0,
    createdAt: folder.created_at.toISOString(),
    updatedAt: folder.updated_at.toISOString(),
  };
}

export function breadcrumbsFor(path: string | null): Array<{ name: string; path: string | null }> {
  if (!path) return [];
  const segments = path.split('/');
  return segments.map((name, index) => ({
    name,
    path: segments.slice(0, index + 1).join('/'),
  }));
}
