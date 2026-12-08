export type Role = 'admin' | 'editor' | 'viewer';
export type Scope =
  | 'files:read'
  | 'files:write'
  | 'files:delete'
  | 'folders:write'
  | 'stats:read'
  | 'admin';

export interface User {
  id: string;
  email: string;
  name: string;
  role: Role;
  isActive: boolean;
  storageQuotaBytes?: number | null;
  usedBytes?: number;
  fileCount?: number;
  createdAt?: string;
  lastLoginAt?: string | null;
  scopes?: Scope[];
}

export interface Me {
  user: User;
  via: 'session' | 'api';
  scopes: Scope[];
  csrfToken: string | null;
  sessionExpiresAt: string | null;
  apiKeyName: string | null;
}

export interface FileItem {
  id: string;
  name: string;
  path: string;
  folderId: string | null;
  mimeType: string;
  category: 'image' | 'video' | 'audio' | 'document' | 'archive' | 'font' | 'other';
  extension: string;
  size: number;
  checksum: string;
  isPublic: boolean;
  cacheTtl: number | null;
  width: number | null;
  height: number | null;
  hasThumbnail: boolean;
  thumbnailUrl: string | null;
  url: string;
  downloadUrl: string;
  ownerId: string | null;
  ownerName: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface Folder {
  id: string;
  parentId: string | null;
  name: string;
  path: string;
  fileCount: number;
  totalSize: number;
  createdAt: string;
  updatedAt: string;
}

export interface Breadcrumb {
  id: string | null;
  name: string;
  path: string;
}

export interface BrowseResponse {
  folder: Folder | null;
  breadcrumbs: Breadcrumb[];
  folders: Folder[];
  files: FileItem[];
  total: number;
  limit: number;
  offset: number;
  search: string;
}

export interface UploadResponse {
  files: FileItem[];
  errors: Array<{ name: string; code: string; message: string }>;
  uploaded: number;
}

export interface StatsOverview {
  storage: { usedBytes: number; fileCount: number; quotaBytes: number | null; percent: number | null };
  traffic: {
    totalRequests: number;
    totalBytes: number;
    requests24h: number;
    bytes24h: number;
    errors24h: number;
    avgMbps: number;
    peakMbps: number;
  };
  series: Array<{ bucket: string; requests: number; bytes: number; errors: number }>;
  topFiles: Array<{
    id: string;
    name: string;
    path: string;
    mimeType: string;
    size: number;
    requests: number;
    bytes: number;
  }>;
  recentUploads: Array<{
    id: string;
    name: string;
    path: string;
    mimeType: string;
    size: number;
    isPublic: boolean;
    ownerName: string | null;
    createdAt: string;
    hasThumbnail: boolean;
    thumbnailUrl: string | null;
  }>;
  storageByCategory: Array<{ category: string; bytes: number; files: number }>;
  cdn: {
    domain: string;
    cacheTtl: number;
    hotlinkProtection: boolean;
    apiEnabled: boolean;
    quotaPercent: number | null;
  };
  generatedAt: string;
}

export interface ApiKey {
  id: string;
  name: string;
  prefix: string;
  maskedKey: string;
  scopes: Scope[];
  rateLimitPerMin: number | null;
  createdAt: string;
  lastUsedAt: string | null;
  expiresAt: string | null;
  revokedAt: string | null;
  userId: string;
  userName: string;
  userEmail: string;
}

export interface Settings {
  general: {
    siteName: string;
    cdnDomain: string;
    publicBaseUrl: string;
  };
  storage: {
    maxUploadBytes: number;
    maxFilesPerRequest: number;
    globalQuotaBytes: number | null;
    allowedExtensions: string[];
    imageOptimization: boolean;
    generateThumbnails: boolean;
    defaultPrivate: boolean;
  };
  cdn: {
    cacheTtl: number;
    cacheMode: 'public' | 'no-store';
    signedUrlTtl: number;
    corsMode: 'off' | 'any' | 'list';
    corsOrigins: string[];
    hotlinkProtection: boolean;
    hotlinkAllowEmptyReferer: boolean;
    hotlinkAllowlist: string[];
  };
  api: {
    enabled: boolean;
    defaultRateLimit: number;
    uploadRateLimit: number;
  };
  security: {
    sessionHours: number;
    loginRateLimit: number;
    publicFilesRequireAuth: boolean;
  };
}

export interface SettingsMeta {
  version: string;
  nodeVersion: string;
  uptimeSeconds: number;
  storageRoot: string;
  cookieSecure: boolean;
  cdnDomainEnv: string;
  tls: { mode: string; certificatePath: string; keyPath: string };
  features: Record<string, boolean>;
}

export interface AuditEntry {
  id: number;
  actor: string;
  action: string;
  targetType: string | null;
  targetId: string | null;
  meta: Record<string, unknown>;
  ip: string | null;
  createdAt: string;
}

export interface TrafficSeries {
  range: string;
  series: Array<{ bucket: string; requests: number; bytes: number; errors: number }>;
}
