import path from 'node:path';
import net from 'node:net';

const RANGE_RE = /^bytes=(\d*)-(\d*)$/;

export interface ByteRange {
  start: number;
  end: number;
}

/**
 * Port of parse_range_header() from discloud.py v4.2.
 * Supports bytes=start-end, bytes=start-, bytes=-suffix.
 * Returns null if invalid or unsatisfiable (HTTP 416).
 */
export function parseRangeHeader(rangeHeader: string, totalSize: number): ByteRange | null {
  if (!rangeHeader || totalSize <= 0) return null;
  const match = RANGE_RE.exec(rangeHeader.trim());
  if (!match) return null;

  const startStr = match[1];
  const endStr = match[2];
  if (startStr === '' && endStr === '') return null;

  let start: number;
  let end: number;

  if (startStr === '') {
    const suffixLen = Number.parseInt(endStr, 10);
    if (!Number.isFinite(suffixLen) || suffixLen <= 0) return null;
    start = Math.max(0, totalSize - suffixLen);
    end = totalSize - 1;
  } else {
    start = Number.parseInt(startStr, 10);
    end = endStr ? Number.parseInt(endStr, 10) : totalSize - 1;
  }

  if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start >= totalSize || start > end) {
    return null;
  }

  return {
    start,
    end: Math.min(end, totalSize - 1),
  };
}

export interface ResolvedStreamingRange {
  start: number;
  end: number;
  statusCode: 200 | 206;
  isPartial: boolean;
}

/**
 * Resolves HTTP Range requests for multi-GB video/audio streaming and downloads.
 * For inline streaming (`isDownload === false`), open-ended ranges like `bytes=0-`
 * are capped to a chunk-aligned streaming window (default 8 MiB) so browsers receive
 * the first chunk in milliseconds instead of buffering multi-GB files in RAM.
 */
export function resolveStreamingRange(
  rangeHeader: string | undefined,
  totalSize: number,
  opts: { isDownload?: boolean; chunkSize?: number; maxOpenEndedWindowBytes?: number } = {}
): ResolvedStreamingRange | null {
  if (totalSize <= 0) {
    return { start: 0, end: 0, statusCode: 200, isPartial: false };
  }

  if (!rangeHeader) {
    return {
      start: 0,
      end: totalSize - 1,
      statusCode: 200,
      isPartial: false,
    };
  }

  const parsed = parseRangeHeader(rangeHeader, totalSize);
  if (!parsed) return null;

  const match = RANGE_RE.exec(rangeHeader.trim());
  const isOpenEnded = Boolean(match && match[1] !== '' && match[2] === '');

  let end = parsed.end;
  if (!opts.isDownload && isOpenEnded) {
    const chunkSize = Math.max(256 * 1024, opts.chunkSize || 8 * 1024 * 1024);
    const maxWindow = Math.max(chunkSize, opts.maxOpenEndedWindowBytes || chunkSize);
    // Align open-ended streaming window to the end of the chunk covering `start` (or maxWindow),
    // ensuring each 206 response fetches at most 1 chunk when chunkSize == maxWindow.
    const currentChunkEnd = (Math.floor(parsed.start / chunkSize) + 1) * chunkSize - 1;
    const minSliceBytes = Math.min(2 * 1024 * 1024, chunkSize);
    const targetEnd =
      currentChunkEnd - parsed.start + 1 >= minSliceBytes
        ? currentChunkEnd
        : parsed.start + maxWindow - 1;
    end = Math.min(parsed.end, targetEnd);
  }

  return {
    start: parsed.start,
    end,
    statusCode: 206,
    isPartial: true,
  };
}


/**
 * Bounded-RAM LRU Chunk Cache + Single-Flight request deduplication.
 * Prevents loading multi-GB files into RAM and deduplicates concurrent chunk fetches.
 */
export class LruChunkCache {
  private maxBytes: number;
  private currentBytes = 0;
  private readonly cache = new Map<string, Buffer>();
  private readonly inFlight = new Map<string, Promise<Buffer>>();
  public hits = 0;
  public misses = 0;

  constructor(maxBytes: number = 64 * 1024 * 1024) {
    this.maxBytes = Math.max(1024 * 1024, maxBytes);
  }

  public setMaxBytes(newMaxBytes: number): void {
    this.maxBytes = Math.max(1024 * 1024, newMaxBytes);
    while (this.currentBytes > this.maxBytes && this.cache.size > 0) {
      const oldestKey = this.cache.keys().next().value;
      if (oldestKey === undefined) break;
      const oldest = this.cache.get(oldestKey);
      this.cache.delete(oldestKey);
      if (oldest) {
        this.currentBytes -= oldest.length;
      }
    }
  }

  public get(key: string): Buffer | undefined {
    const val = this.cache.get(key);
    if (!val) return undefined;
    this.cache.delete(key);
    this.cache.set(key, val);
    this.hits += 1;
    return val;
  }

  public set(key: string, data: Buffer): void {
    if (data.length > this.maxBytes) {
      return;
    }
    const existing = this.cache.get(key);
    if (existing) {
      this.currentBytes -= existing.length;
      this.cache.delete(key);
    }
    while (this.currentBytes + data.length > this.maxBytes && this.cache.size > 0) {
      const oldestKey = this.cache.keys().next().value;
      if (oldestKey === undefined) break;
      const oldest = this.cache.get(oldestKey);
      this.cache.delete(oldestKey);
      if (oldest) {
        this.currentBytes -= oldest.length;
      }
    }
    this.cache.set(key, data);
    this.currentBytes += data.length;
  }

  public async getOrLoad(key: string, loader: () => Promise<Buffer>): Promise<Buffer> {
    const cached = this.get(key);
    if (cached) {
      return cached;
    }
    const pending = this.inFlight.get(key);
    if (pending) {
      return pending;
    }
    this.misses += 1;
    const promise = loader()
      .then((buf) => {
        this.set(key, buf);
        return buf;
      })
      .finally(() => {
        this.inFlight.delete(key);
      });
    this.inFlight.set(key, promise);
    return promise;
  }

  public deletePrefix(prefix: string): void {
    for (const key of Array.from(this.cache.keys())) {
      if (key.startsWith(prefix)) {
        const val = this.cache.get(key);
        this.cache.delete(key);
        if (val) this.currentBytes -= val.length;
      }
    }
  }

  public stats(): { entries: number; bytes: number; maxBytes: number; hits: number; misses: number; hitRate: number } {
    const total = this.hits + this.misses;
    return {
      entries: this.cache.size,
      bytes: this.currentBytes,
      maxBytes: this.maxBytes,
      hits: this.hits,
      misses: this.misses,
      hitRate: total > 0 ? Number(((this.hits / total) * 100).toFixed(2)) : 0,
    };
  }
}

/**
 * Confinement helper that blocks path traversal attacks.
 */
export function safeResolvePath(baseDir: string, ...segments: string[]): string {
  const normalizedBase = path.resolve(baseDir);
  const resolved = path.resolve(normalizedBase, ...segments);
  if (resolved !== normalizedBase && !resolved.startsWith(normalizedBase + path.sep)) {
    throw new Error('Path traversal blocked');
  }
  return resolved;
}

export function sanitizeDisplayName(name: string): string {
  const cleaned = name
    .replace(/[\r\n\t\0]/g, '')
    .replace(/[\\/]+/g, '_')
    .trim();
  if (!cleaned || cleaned === '.' || cleaned === '..') {
    return 'untitled';
  }
  return cleaned.slice(0, 255);
}

/**
 * SSRF validation: restricts schemes to http/https and blocks loopback, private, and link-local hosts.
 */
export function validateExternalUrl(rawUrl: string, allowedHosts?: string[]): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error('Invalid URL format');
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('Only http and https URLs are permitted');
  }

  const host = parsed.hostname.toLowerCase();
  if (
    host === 'localhost' ||
    host === '::1' ||
    host === '[::1]' ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    throw new Error('Blocked private or loopback host');
  }

  const ipType = net.isIP(host.replace(/^\[|\]$/g, ''));
  if (ipType === 4) {
    const parts = host.split('.').map((p) => Number.parseInt(p, 10));
    if (
      parts[0] === 127 ||
      parts[0] === 10 ||
      parts[0] === 0 ||
      (parts[0] === 169 && parts[1] === 254) ||
      (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) ||
      (parts[0] === 192 && parts[1] === 168) ||
      (parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127)
    ) {
      throw new Error('Blocked private or link-local IPv4 address');
    }
  } else if (ipType === 6) {
    const cleanV6 = host.replace(/^\[|\]$/g, '');
    if (
      cleanV6 === '::1' ||
      cleanV6.startsWith('fc') ||
      cleanV6.startsWith('fd') ||
      cleanV6.startsWith('fe80')
    ) {
      throw new Error('Blocked private or link-local IPv6 address');
    }
  }

  if (allowedHosts && allowedHosts.length > 0) {
    const ok = allowedHosts.some((allowed) => host === allowed || host.endsWith(`.${allowed}`));
    if (!ok) {
      throw new Error(`Host "${host}" is not in the allowed host list`);
    }
  }

  return parsed;
}

const EXT_TO_MIME: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.avif': 'image/avif',
  '.svg': 'image/svg+xml',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
  '.mkv': 'video/x-matroska',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.flac': 'audio/flac',
  '.m4a': 'audio/mp4',
  '.pdf': 'application/pdf',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8',
  '.zip': 'application/zip',
  '.tar': 'application/x-tar',
  '.gz': 'application/gzip',
  '.7z': 'application/x-7z-compressed',
  '.rar': 'application/vnd.rar',
  '.doc': 'application/msword',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xls': 'application/vnd.ms-excel',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
};

/**
 * Detects MIME type using magic bytes first when possible, then falls back to file extension.
 */
export function detectMimeType(sample: Buffer | null, filename: string, declaredMime?: string): string {
  if (sample && sample.length >= 12) {
    // PNG
    if (sample[0] === 0x89 && sample[1] === 0x50 && sample[2] === 0x4e && sample[3] === 0x47) {
      return 'image/png';
    }
    // JPEG
    if (sample[0] === 0xff && sample[1] === 0xd8 && sample[2] === 0xff) {
      return 'image/jpeg';
    }
    // GIF
    if (sample.subarray(0, 4).toString('ascii') === 'GIF8') {
      return 'image/gif';
    }
    // WebP
    if (
      sample.subarray(0, 4).toString('ascii') === 'RIFF' &&
      sample.subarray(8, 12).toString('ascii') === 'WEBP'
    ) {
      return 'image/webp';
    }
    // WAV
    if (
      sample.subarray(0, 4).toString('ascii') === 'RIFF' &&
      sample.subarray(8, 12).toString('ascii') === 'WAVE'
    ) {
      return 'audio/wav';
    }
    // PDF
    if (sample.subarray(0, 5).toString('ascii') === '%PDF-') {
      return 'application/pdf';
    }
    // ZIP
    if (sample[0] === 0x50 && sample[1] === 0x4b && (sample[2] === 0x03 || sample[2] === 0x05)) {
      const ext = path.extname(filename).toLowerCase();
      if (ext === '.docx' || ext === '.xlsx') {
        return EXT_TO_MIME[ext];
      }
      return 'application/zip';
    }
    // MP4 / ISO BMFF (ftyp)
    if (sample.subarray(4, 8).toString('ascii') === 'ftyp') {
      const brand = sample.subarray(8, 12).toString('ascii');
      if (brand === 'avif' || brand === 'avis') return 'image/avif';
      if (brand === 'M4A ') return 'audio/mp4';
      return 'video/mp4';
    }
    // WebM / EBML
    if (sample[0] === 0x1a && sample[1] === 0x45 && sample[2] === 0xdf && sample[3] === 0xa3) {
      return 'video/webm';
    }
    // MP3 (ID3 or frame sync)
    if (
      sample.subarray(0, 3).toString('ascii') === 'ID3' ||
      (sample[0] === 0xff && (sample[1] & 0xe0) === 0xe0)
    ) {
      return 'audio/mpeg';
    }
    // SVG check
    const headText = sample.subarray(0, 256).toString('utf8').trimStart();
    if (headText.startsWith('<svg') || (headText.startsWith('<?xml') && headText.includes('<svg'))) {
      return 'image/svg+xml';
    }
  }

  const ext = path.extname(filename).toLowerCase();
  if (EXT_TO_MIME[ext]) {
    return EXT_TO_MIME[ext];
  }
  if (declaredMime && declaredMime.includes('/') && !declaredMime.includes('\n')) {
    return declaredMime;
  }
  return 'application/octet-stream';
}

export function classifyFileCategory(mimeType: string, filename: string): 'image' | 'video' | 'audio' | 'document' | 'archive' | 'other' {
  const mime = (mimeType || '').toLowerCase();
  if (mime.startsWith('image/')) return 'image';
  if (mime.startsWith('video/')) return 'video';
  if (mime.startsWith('audio/')) return 'audio';
  if (
    mime.includes('zip') ||
    mime.includes('tar') ||
    mime.includes('gzip') ||
    mime.includes('7z') ||
    mime.includes('rar') ||
    /\.(zip|tar|gz|7z|rar|bz2|xz)$/i.test(filename)
  ) {
    return 'archive';
  }
  if (
    mime.startsWith('text/') ||
    mime.includes('pdf') ||
    mime.includes('json') ||
    mime.includes('xml') ||
    mime.includes('word') ||
    mime.includes('excel') ||
    mime.includes('spreadsheet') ||
    mime.includes('document') ||
    /\.(txt|md|json|csv|pdf|doc|docx|xls|xlsx|ppt|pptx)$/i.test(filename)
  ) {
    return 'document';
  }
  return 'other';
}

/**
 * Pure zero-dependency Store-mode ZIP builder for multi-file and folder downloads.
 */
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Buffer): number {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    crc = CRC_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

export interface ZipEntryInput {
  name: string;
  data: Buffer;
}

export function buildZipBuffer(entries: ZipEntryInput[]): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    const cleanName = entry.name.replace(/^\/+/, '').replace(/\.\.\//g, '');
    const nameBuf = Buffer.from(cleanName, 'utf8');
    const data = entry.data;
    const checksum = crc32(data);

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(0x0800, 6); // UTF-8
    localHeader.writeUInt16LE(0, 8); // Store
    localHeader.writeUInt16LE(0, 10);
    localHeader.writeUInt16LE(0, 12);
    localHeader.writeUInt32LE(checksum, 14);
    localHeader.writeUInt32LE(data.length, 18);
    localHeader.writeUInt32LE(data.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);

    localParts.push(localHeader, nameBuf, data);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(0x0800, 8);
    centralHeader.writeUInt16LE(0, 10);
    centralHeader.writeUInt16LE(0, 12);
    centralHeader.writeUInt16LE(0, 14);
    centralHeader.writeUInt32LE(checksum, 16);
    centralHeader.writeUInt32LE(data.length, 20);
    centralHeader.writeUInt32LE(data.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE(0, 38);
    centralHeader.writeUInt32LE(offset, 42);

    centralParts.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + data.length;
  }

  const centralDir = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralDir.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralDir, eocd]);
}
