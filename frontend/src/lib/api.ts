import i18n from './i18n';

export class ApiError extends Error {
  status: number;
  code: string;
  details?: unknown;

  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}


const ERROR_KEYS: Record<string, string> = {
  unauthorized: 'You are not signed in.',
  invalid_credentials: 'Email or password is incorrect.',
  forbidden: 'You do not have permission for this action.',
  not_found: 'Not found.',
  conflict: 'A file or folder with this name already exists.',
  validation_error: 'Please check your input.',
  invalid_name: 'The name is invalid.',
  invalid_path: 'The path is invalid.',
  too_large: 'The file is too large.',
  quota_exceeded: 'The storage quota is exhausted.',
  rate_limited: 'Too many requests. Please try again later.',
  internal_error: 'Internal server error. Please check the logs.',
  network: 'Network error during upload.',
  aborted: 'Upload cancelled.',
  upload_failed: 'Upload failed.',
  disk_full: 'The server does not have enough free storage.',
  inactive: 'This account is disabled.',
  last_admin: 'The last active administrator cannot be deleted or demoted.',
  self_delete: 'You cannot delete your own account.',
  self_deactivate: 'You cannot deactivate your own account.',
  empty_update: 'No changes were provided.',
  invalid_scopes: 'These scopes are not allowed for your role.',
  invalid_password: 'The current password is incorrect.',
  missing_file: 'The file is missing from storage.',
  update_failed: 'The update failed.',
  insert_failed: 'The file could not be saved.',
  invalid_settings: 'The settings are invalid.',
  invalid_response: 'Invalid server response.',
  request_failed: 'The request failed. Please try again.',
};

function localizedError(code: string, _serverMessage: string): string {
  const key = ERROR_KEYS[code];
  if (!key) return i18n.t('The request failed. Please try again.');
  return i18n.t(key);
}

function csrfToken(): string | null {
  const match = document.cookie.match(/(?:^|;\s*)cdn_csrf=([^;]+)/);
  return match ? decodeURIComponent(match[1] ?? '') : null;
}

interface RequestOptions {
  method?: string;
  body?: unknown;
  headers?: Record<string, string>;
  signal?: AbortSignal;
  raw?: boolean;
}

async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const headers: Record<string, string> = { Accept: 'application/json', ...(options.headers ?? {}) };
  const method = (options.method ?? 'GET').toUpperCase();
  let body: BodyInit | undefined;
  if (options.body instanceof FormData) {
    body = options.body;
  } else if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(options.body);
  }
  if (!['GET', 'HEAD', 'OPTIONS'].includes(method)) {
    const token = csrfToken();
    if (token) headers['X-CSRF-Token'] = token;
  }

  const response = await fetch(`/api/v1${path}`, {
    method,
    headers,
    body,
    credentials: 'include',
    signal: options.signal,
  });

  if (response.status === 401 && !path.startsWith('/auth/login')) {
    window.dispatchEvent(new Event('vaultline:unauthorized'));
  }

  if (response.status === 204) return undefined as T;

  const contentType = response.headers.get('content-type') ?? '';
  if (options.raw) {
    if (!response.ok) throw await toApiError(response, contentType);
    return (await response.text()) as T;
  }
  if (!contentType.includes('application/json')) {
    if (!response.ok) {
      throw new ApiError(response.status, 'http_error', `HTTP ${response.status} ${response.statusText}`);
    }
    return (await response.text()) as T;
  }

  const data = (await response.json()) as unknown;
  if (!response.ok) {
    const error = (data as { error?: { code?: string; message?: string; details?: unknown } }).error;
    const code = error?.code ?? 'request_failed';
    throw new ApiError(response.status, code, localizedError(code, error?.message ?? 'The request failed.'), error?.details);
  }
  return data as T;
}

async function toApiError(response: Response, contentType: string): Promise<ApiError> {
  try {
    if (contentType.includes('application/json')) {
      const data = (await response.json()) as { error?: { code?: string; message?: string; details?: unknown } };
      const code = data.error?.code ?? 'request_failed';
      return new ApiError(response.status, code, localizedError(code, data.error?.message ?? 'The request failed.'), data.error?.details);
    }
  } catch {
    /* ignore */
  }
  return new ApiError(response.status, 'http_error', `HTTP ${response.status} ${response.statusText}`);
}

export interface UploadProgress {
  loaded: number;
  total: number;
  percent: number;
}

export function uploadFiles(
  files: File[],
  meta: { folderId?: string | null; isPublic?: boolean; overwrite?: boolean; cacheTtl?: number | null },
  onProgress: (progress: UploadProgress) => void,
  signal?: AbortSignal,
): Promise<{ files: unknown[]; errors: Array<{ name: string; code: string; message: string }>; uploaded: number }> {
  return new Promise((resolve, reject) => {
    const form = new FormData();
    files.forEach((file) => form.append('file', file, file.name));
    if (meta.folderId) form.append('folderId', meta.folderId);
    if (meta.isPublic !== undefined) form.append('isPublic', String(meta.isPublic));
    if (meta.overwrite) form.append('overwrite', 'true');
    if (meta.cacheTtl !== undefined && meta.cacheTtl !== null) form.append('cacheTtl', String(meta.cacheTtl));

    const xhr = new XMLHttpRequest();
    xhr.open('POST', '/api/v1/files');
    xhr.withCredentials = true;
    const csrf = csrfToken();
    if (csrf) xhr.setRequestHeader('X-CSRF-Token', csrf);
    xhr.setRequestHeader('Accept', 'application/json');

    xhr.upload.onprogress = (event) => {
      if (!event.lengthComputable) return;
      onProgress({
        loaded: event.loaded,
        total: event.total,
        percent: event.total ? (event.loaded / event.total) * 100 : 0,
      });
    };
    xhr.onerror = () => reject(new ApiError(0, 'network', localizedError('network', 'Network error during upload.')));
    xhr.onabort = () => reject(new ApiError(0, 'aborted', localizedError('aborted', 'Upload cancelled.')));
    xhr.onload = () => {
      let data: unknown;
      try {
        data = JSON.parse(xhr.responseText);
      } catch {
        reject(new ApiError(xhr.status, 'invalid_response', i18n.t('Invalid server response.')));
        return;
      }
      if (xhr.status >= 200 && xhr.status < 300) {
        resolve(data as { files: unknown[]; errors: Array<{ name: string; code: string; message: string }>; uploaded: number });
      } else {
        const payload = data as {
          error?: { code?: string; message?: string; details?: unknown };
          errors?: Array<{ name: string; code: string; message: string }>;
        };
        const first = payload.errors?.[0];
        if (first) {
          reject(new ApiError(xhr.status, first.code, localizedError(first.code, first.message), payload));
        } else {
          const code = payload.error?.code ?? 'upload_failed';
          reject(new ApiError(xhr.status, code, localizedError(code, payload.error?.message ?? 'Upload failed.'), payload.error?.details));
        }
      }
    };
    if (signal) {
      signal.addEventListener('abort', () => xhr.abort(), { once: true });
    }
    xhr.send(form);
  });
}

export const api = {
  site: () =>
    request<{
      siteName: string;
      cdnDomain: string;
      publicBaseUrl: string;
      apiEnabled: boolean;
      tlsMode: string;
      setupCompleted: boolean;
      sourceUrl: string;
      version: string;
    }>('/site'),
  status: () =>
    request<{
      status: string;
      version: string;
      uptimeSeconds: number;
      startedAt: string;
      timestamp: string;
      cdnDomain: string;
      publicBaseUrl: string;
      apiEnabled: boolean;
      tlsMode: string;
      sourceUrl: string;
      setupCompleted: boolean;
    }>('/status'),
  login: (email: string, password: string) =>
    request<{ user: unknown; csrfToken: string; scopes: string[] }>('/auth/login', {
      method: 'POST',
      body: { email, password },
    }),
  logout: () => request<{ ok: true }>('/auth/logout', { method: 'POST' }),
  me: () => request<import('./types').Me>('/auth/me'),
  changePassword: (currentPassword: string, newPassword: string) =>
    request<{ ok: true }>('/auth/password', { method: 'POST', body: { currentPassword, newPassword } }),

  stats: () => request<import('./types').StatsOverview>('/stats/overview'),
  traffic: (range: string) =>
    request<import('./types').TrafficSeries>(`/stats/traffic?range=${encodeURIComponent(range)}`),

  browse: (params: {
    folderId?: string | null;
    q?: string;
    type?: string;
    sort?: string;
    order?: string;
    limit?: number;
    offset?: number;
  }) => {
    const search = new URLSearchParams();
    if (params.folderId) search.set('folderId', params.folderId);
    if (params.q) search.set('q', params.q);
    if (params.type) search.set('type', params.type);
    if (params.sort) search.set('sort', params.sort);
    if (params.order) search.set('order', params.order);
    if (params.limit) search.set('limit', String(params.limit));
    if (params.offset) search.set('offset', String(params.offset));
    return request<import('./types').BrowseResponse>(`/files?${search.toString()}`);
  },
  file: (id: string) => request<{ file: import('./types').FileItem }>(`/files/${id}`),
  updateFile: (id: string, body: Record<string, unknown>) =>
    request<{ file: import('./types').FileItem }>(`/files/${id}`, { method: 'PATCH', body }),
  deleteFile: (id: string) => request<{ ok: true }>(`/files/${id}`, { method: 'DELETE' }),
  purgeFile: (id: string) =>
    request<{ ok: true; purgedAt: string; file: import('./types').FileItem }>(`/files/${id}/purge`, {
      method: 'POST',
    }),
  createFolder: (name: string, parentId: string | null) =>
    request<{ folder: import('./types').Folder }>('/folders', { method: 'POST', body: { name, parentId } }),
  updateFolder: (id: string, body: { name?: string; parentId?: string | null }) =>
    request<{ folder: import('./types').Folder }>(`/folders/${id}`, { method: 'PATCH', body }),
  deleteFolder: (id: string, recursive: boolean) =>
    request<{ ok: true; deletedFiles: number }>(`/folders/${id}?recursive=${recursive}`, { method: 'DELETE' }),
  folders: () => request<{ folders: import('./types').Folder[] }>('/folders'),

  users: () => request<{ users: import('./types').User[] }>('/users'),
  createUser: (body: Record<string, unknown>) =>
    request<{ user: import('./types').User }>('/users', { method: 'POST', body }),
  updateUser: (id: string, body: Record<string, unknown>) =>
    request<{ user: import('./types').User }>(`/users/${id}`, { method: 'PATCH', body }),
  deleteUser: (id: string) => request<{ ok: true }>(`/users/${id}`, { method: 'DELETE' }),

  apiKeys: (all = false) => request<{ keys: import('./types').ApiKey[] }>(`/api-keys?all=${all}`),
  createApiKey: (body: Record<string, unknown>) =>
    request<{ key: string; apiKey: import('./types').ApiKey }>('/api-keys', { method: 'POST', body }),
  updateApiKey: (id: string, body: Record<string, unknown>) =>
    request<{ ok: true }>(`/api-keys/${id}`, { method: 'PATCH', body }),
  revokeApiKey: (id: string) => request<{ ok: true }>(`/api-keys/${id}`, { method: 'DELETE' }),

  settings: () =>
    request<{ settings: import('./types').Settings; meta: import('./types').SettingsMeta }>('/settings'),
  saveSettings: (body: Record<string, unknown>) =>
    request<{ settings: import('./types').Settings }>('/settings', { method: 'PATCH', body }),

  audit: (params: { limit?: number; offset?: number; action?: string } = {}) => {
    const search = new URLSearchParams();
    if (params.limit) search.set('limit', String(params.limit));
    if (params.offset) search.set('offset', String(params.offset));
    if (params.action) search.set('action', params.action);
    return request<{ entries: import('./types').AuditEntry[]; total: number; limit: number; offset: number }>(
      `/audit?${search.toString()}`,
    );
  },
};
