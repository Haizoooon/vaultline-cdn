import mime from 'mime-types';

export function mimeForExtension(extension: string): string {
  return mime.lookup(extension) || 'application/octet-stream';
}

export function extensionForMime(mimeType: string): string | false {
  return mime.extension(mimeType);
}

export type FileCategory = 'image' | 'video' | 'audio' | 'document' | 'archive' | 'font' | 'other';

export function categoryForMime(mimeType: string): FileCategory {
  if (mimeType.startsWith('image/')) return 'image';
  if (mimeType.startsWith('video/')) return 'video';
  if (mimeType.startsWith('audio/')) return 'audio';
  if (mimeType.startsWith('font/') || /font|woff|ttf|otf/.test(mimeType)) return 'font';
  if (/zip|tar|gzip|rar|7z|compress|archive/.test(mimeType)) return 'archive';
  if (
    /pdf|word|excel|powerpoint|opendocument|text\/|json|xml|rtf|epub|msword|officedocument/.test(mimeType)
  ) {
    return 'document';
  }
  return 'other';
}
