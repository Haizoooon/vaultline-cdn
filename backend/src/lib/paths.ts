import { AppError } from './errors.js';

const RESERVED_PREFIXES = ['.', '_'];
const FORBIDDEN = /[/\\:*?"<>|\u0000-\u001f\u007f]/;

export function normalizeName(input: unknown): string {
  if (typeof input !== 'string') throw new AppError(400, 'invalid_name', 'Name is missing.');
  const name = input.normalize('NFC').trim();
  if (name.length === 0) throw new AppError(400, 'invalid_name', 'Name must not be empty.');
  if (name.length > 180) throw new AppError(400, 'invalid_name', 'Name is too long (max. 180 characters).');
  if (name === '.' || name === '..') throw new AppError(400, 'invalid_name', 'Invalid name.');
  if (FORBIDDEN.test(name)) {
    throw new AppError(400, 'invalid_name', 'Name contains invalid characters (/ \\ : * ? " < > |).');
  }
  if (RESERVED_PREFIXES.some((prefix) => name.startsWith(prefix))) {
    throw new AppError(400, 'invalid_name', 'Names must not start with "." or "_".');
  }
  if (name.endsWith('.') || name.endsWith(' ')) {
    throw new AppError(400, 'invalid_name', 'Name must not end with a period or space.');
  }
  return name;
}

export function extensionOf(name: string): string {
  const index = name.lastIndexOf('.');
  if (index <= 0 || index === name.length - 1) return '';
  return name.slice(index + 1).toLowerCase();
}

export function joinPath(folderPath: string | null, name: string): string {
  return folderPath ? `${folderPath}/${name}` : name;
}

/** Encoded path for public URLs – every segment is URI encoded separately. */
export function encodePublicPath(path: string): string {
  return path.split('/').map(encodeURIComponent).join('/');
}

export function assertSafeRelativePath(path: string): string {
  const segments = path.split('/');
  if (segments.some((segment) => !segment || segment === '.' || segment === '..' || FORBIDDEN.test(segment))) {
    throw new AppError(400, 'invalid_path', 'Invalid path.');
  }
  return segments.join('/');
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const exponent = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const value = bytes / 1024 ** exponent;
  const digits = exponent === 0 || value >= 10 ? 0 : 1;
  const rounded = Number(value.toFixed(digits));
  return `${rounded.toLocaleString('de-DE')} ${units[exponent]}`;
}
