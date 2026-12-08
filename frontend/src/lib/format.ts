import i18n, { currentLanguage } from './i18n';

const LOCALES: Record<string, string> = {
  en: 'en-US',
  de: 'de-DE',
  fr: 'fr-FR',
  es: 'es-ES',
  ja: 'ja-JP',
};

function locale(): string {
  return LOCALES[currentLanguage()] ?? 'en-US';
}

export function formatNumber(value: number): string {
  return new Intl.NumberFormat(locale()).format(Math.round(value));
}

export function formatCompact(value: number): string {
  return new Intl.NumberFormat(locale(), { notation: 'compact', maximumFractionDigits: 1 }).format(value);
}

export function formatBytes(bytes: number, precision?: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return `0 ${i18n.t('B')}`;
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const exponent = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const value = bytes / 1024 ** exponent;
  const digits = precision ?? (value >= 100 || exponent === 0 ? 0 : value >= 10 ? 1 : 2);
  const rounded = Number(value.toFixed(digits));
  return `${new Intl.NumberFormat(locale(), { maximumFractionDigits: digits }).format(rounded)} ${units[exponent]}`;
}

export function formatBytesSplit(bytes: number): { value: string; unit: string } {
  const formatted = formatBytes(bytes, 1);
  const [value, unit] = formatted.split(' ');
  return { value: value ?? '0', unit: unit ?? 'B' };
}

export function formatMbps(mbps: number): string {
  if (!Number.isFinite(mbps) || mbps <= 0) return `0 ${i18n.t('Mbit/s')}`;
  if (mbps < 1) {
    return `${new Intl.NumberFormat(locale(), { maximumFractionDigits: 0 }).format(mbps * 1000)} ${i18n.t('kbit/s')}`;
  }
  const digits = mbps >= 100 ? 0 : 1;
  return `${new Intl.NumberFormat(locale(), { maximumFractionDigits: digits }).format(mbps)} ${i18n.t('Mbit/s')}`;
}

export function formatPercent(value: number, digits = 0): string {
  const formatted = new Intl.NumberFormat(locale(), { maximumFractionDigits: digits }).format(value);
  return `${formatted} ${i18n.t('%')}`;
}

export function formatDate(value: string | Date): string {
  const date = typeof value === 'string' ? new Date(value) : value;
  return new Intl.DateTimeFormat(locale(), { day: '2-digit', month: 'short', year: 'numeric' }).format(date);
}

export function formatDateTime(value: string | Date): string {
  const date = typeof value === 'string' ? new Date(value) : value;
  return new Intl.DateTimeFormat(locale(), {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

export function formatTime(value: string | Date): string {
  const date = typeof value === 'string' ? new Date(value) : value;
  return new Intl.DateTimeFormat(locale(), { hour: '2-digit', minute: '2-digit' }).format(date);
}

export function relativeTime(value: string | Date | null | undefined): string {
  if (!value) return '—';
  const date = typeof value === 'string' ? new Date(value) : value;
  const diff = date.getTime() - Date.now();
  const abs = Math.abs(diff);
  if (abs < 45_000) return i18n.t('just now');
  const formatter = new Intl.RelativeTimeFormat(locale(), { numeric: 'auto' });
  if (abs < 3_600_000) return formatter.format(Math.round(diff / 60_000), 'minute');
  if (abs < 86_400_000) return formatter.format(Math.round(diff / 3_600_000), 'hour');
  if (abs < 30 * 86_400_000) return formatter.format(Math.round(diff / 86_400_000), 'day');
  return formatDate(date);
}

export function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '—';
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor((seconds % 86400) / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  if (days > 0) return i18n.t('{{days}} d {{hours}} h', { days, hours });
  if (hours > 0) return i18n.t('{{hours}} h {{minutes}} min', { hours, minutes });
  return i18n.t('{{minutes}} min', { minutes });
}

export function formatTtl(seconds: number): string {
  if (seconds === 0) return i18n.t('No caching');
  if (seconds < 60) return i18n.t('{{count}} sec', { count: seconds });
  if (seconds < 3600) return i18n.t('{{count}} min', { count: Math.round(seconds / 60) });
  if (seconds < 86400) return i18n.t('{{count}} h', { count: Math.round(seconds / 3600) });
  return i18n.t('{{count}} days', { count: Math.round(seconds / 86400) });
}

export function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('');
}

export function fileTypeLabel(mimeType: string, extension: string): string {
  if (mimeType === 'application/pdf') return 'PDF';
  if (mimeType.startsWith('image/')) return extension.toUpperCase() || i18n.t('Image');
  if (mimeType.startsWith('video/')) return extension.toUpperCase() || i18n.t('Video');
  if (mimeType.startsWith('audio/')) return extension.toUpperCase() || i18n.t('Audio');
  if (mimeType.includes('word')) return i18n.t('Word');
  if (mimeType.includes('excel') || mimeType.includes('spreadsheet')) return i18n.t('Excel');
  if (mimeType.includes('presentation') || mimeType.includes('powerpoint')) return i18n.t('Presentation');
  if (mimeType.includes('zip') || mimeType.includes('compressed')) return i18n.t('Archive');
  return extension.toUpperCase() || i18n.t('File');
}

export function shortPath(path: string, max = 42): string {
  if (path.length <= max) return path;
  const segments = path.split('/');
  if (segments.length <= 2) return `…${path.slice(-max)}`;
  return `${segments[0]}/…/${segments[segments.length - 1]}`;
}

export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* fall through */
  }
  try {
    const area = document.createElement('textarea');
    area.value = text;
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(area);
    return ok;
  } catch {
    return false;
  }
}

export function downloadJson(filename: string, data: unknown): void {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}
