import crypto from 'node:crypto';
import { CryptoEngine, PBKDF2_ITERATIONS } from './crypto.ts';
import { sanitizeDisplayName, validateExternalUrl } from './range.ts';

export interface LegacyChunkMeta {
  index: number;
  original_size: number;
  encrypted_size: number;
  attachment_url: string;
  attachment_id?: string;
  message_id?: string;
  channel_id?: string;
  url_expires_at?: string | null;
  url_is_expired?: boolean | null;
}

export interface ParsedLegacyMetadata {
  version: string;
  file_id: string;
  original_filename: string;
  original_size: number;
  original_hash_sha256: string;
  chunk_size: number;
  total_chunks: number;
  encryption: {
    algorithm: string;
    use_aad: boolean;
    kdf: string;
    iterations: number;
    salt: string;
    key_verifier?: string;
  };
  chunks: LegacyChunkMeta[];
}

export const DISCORD_ALLOWED_CDN_HOSTS = [
  'cdn.discordapp.com',
  'media.discordapp.net',
  'attachments.discordapp.net',
];

/**
 * Port of parse_discord_cdn_url() from discloud.py v4.2.
 */
export function parseDiscordCdnUrl(rawUrl: string): {
  has_signature: boolean;
  expires_at: string | null;
  is_expired: boolean | null;
} {
  try {
    const parsed = new URL(rawUrl);
    const exParam = parsed.searchParams.get('ex');
    if (!exParam) {
      return { has_signature: false, expires_at: null, is_expired: null };
    }
    const exTs = Number.parseInt(exParam, 16);
    if (!Number.isFinite(exTs)) {
      return { has_signature: true, expires_at: null, is_expired: null };
    }
    return {
      has_signature: true,
      expires_at: new Date(exTs * 1000).toISOString(),
      is_expired: Date.now() / 1000 > exTs,
    };
  } catch {
    return { has_signature: false, expires_at: null, is_expired: null };
  }
}

/**
 * Parses and validates DisCloud legacy metadata JSON (v2, v3, v4.2).
 * Rejects malformed schemas and enforces SSRF host validation on chunk URLs.
 */
export function parseDisCloudLegacyMetadata(raw: unknown): ParsedLegacyMetadata {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('Metadata phải là một JSON object hợp lệ.');
  }
  const obj = raw as Record<string, unknown>;

  const version = typeof obj.version === 'string' ? obj.version : 'discloud-v2';
  const originalFilenameRaw = obj.original_filename;
  if (typeof originalFilenameRaw !== 'string' || !originalFilenameRaw.trim()) {
    throw new Error('Thiếu trường original_filename trong metadata DisCloud.');
  }
  const originalSize = Number(obj.original_size);
  const chunkSize = Number(obj.chunk_size);
  const totalChunks = Number(obj.total_chunks);
  if (!Number.isFinite(originalSize) || originalSize < 0) {
    throw new Error('Trường original_size không hợp lệ.');
  }
  if (!Number.isFinite(chunkSize) || chunkSize <= 0) {
    throw new Error('Trường chunk_size không hợp lệ.');
  }
  if (!Number.isFinite(totalChunks) || totalChunks <= 0) {
    throw new Error('Trường total_chunks không hợp lệ.');
  }

  const encObj = obj.encryption as Record<string, unknown> | undefined;
  if (!encObj || typeof encObj !== 'object' || typeof encObj.salt !== 'string') {
    throw new Error('Thiếu cấu hình mã hóa (encryption.salt) trong metadata.');
  }
  const saltBytes = Buffer.from(encObj.salt, 'base64');
  if (saltBytes.length < 8) {
    throw new Error('Salt mã hóa không hợp lệ.');
  }

  const iterations = Number(encObj.iterations ?? PBKDF2_ITERATIONS);
  if (!Number.isFinite(iterations) || iterations < 10_000 || iterations > 2_000_000) {
    throw new Error('Số vòng lặp PBKDF2 không nằm trong giới hạn an toàn.');
  }

  if (!Array.isArray(obj.chunks) || obj.chunks.length === 0) {
    throw new Error('Danh sách chunks trống hoặc không hợp lệ.');
  }
  if (obj.chunks.length !== totalChunks) {
    throw new Error(`Số lượng chunks (${obj.chunks.length}) không khớp total_chunks (${totalChunks}).`);
  }

  const chunks: LegacyChunkMeta[] = obj.chunks.map((c, i) => {
    if (!c || typeof c !== 'object') {
      throw new Error(`Chunk tại vị trí ${i} không hợp lệ.`);
    }
    const item = c as Record<string, unknown>;
    const idx = Number(item.index ?? i);
    const url = typeof item.attachment_url === 'string' ? item.attachment_url.trim() : '';
    if (!url) {
      throw new Error(`Chunk ${idx} thiếu attachment_url.`);
    }
    // SSRF guard: validate scheme and block private/loopback targets
    validateExternalUrl(url, DISCORD_ALLOWED_CDN_HOSTS);
    const cdnInfo = parseDiscordCdnUrl(url);

    return {
      index: idx,
      original_size: Number(item.original_size ?? 0),
      encrypted_size: Number(item.encrypted_size ?? 0),
      attachment_url: url,
      attachment_id: typeof item.attachment_id === 'string' ? item.attachment_id : undefined,
      message_id: typeof item.message_id === 'string' ? item.message_id : undefined,
      channel_id: typeof item.channel_id === 'string' ? item.channel_id : undefined,
      url_expires_at: cdnInfo.expires_at,
      url_is_expired: cdnInfo.is_expired,
    };
  });

  chunks.sort((a, b) => a.index - b.index);

  return {
    version,
    file_id: typeof obj.file_id === 'string' && obj.file_id ? obj.file_id : crypto.randomBytes(6).toString('hex'),
    original_filename: sanitizeDisplayName(originalFilenameRaw),
    original_size: originalSize,
    original_hash_sha256: typeof obj.original_hash_sha256 === 'string' ? obj.original_hash_sha256 : '',
    chunk_size: chunkSize,
    total_chunks: totalChunks,
    encryption: {
      algorithm: typeof encObj.algorithm === 'string' ? encObj.algorithm : 'AES-256-GCM',
      use_aad: Boolean(encObj.use_aad ?? (version.includes('3') || version.includes('4'))),
      kdf: typeof encObj.kdf === 'string' ? encObj.kdf : 'PBKDF2-SHA256',
      iterations,
      salt: encObj.salt,
      key_verifier: typeof encObj.key_verifier === 'string' ? encObj.key_verifier : undefined,
    },
    chunks,
  };
}

export function verifyLegacyMetadataPassword(meta: ParsedLegacyMetadata, password: string): boolean {
  const salt = Buffer.from(meta.encryption.salt, 'base64');
  const engine = new CryptoEngine(password, salt, meta.encryption.iterations);
  if (!meta.encryption.key_verifier) {
    // v2 metadata had no key_verifier; verification happens when decrypting chunk 0
    return true;
  }
  const actual = Buffer.from(engine.keyVerifier(), 'utf8');
  const expected = Buffer.from(meta.encryption.key_verifier, 'utf8');
  if (actual.length !== expected.length) return false;
  return crypto.timingSafeEqual(actual, expected);
}
