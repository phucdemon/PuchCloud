import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import {
  CryptoEngine,
  decryptSecretString,
  decryptServerBytes,
  decryptDirectChunk,
  encryptSecretString,
  encryptServerBytes,
} from './crypto.ts';
import { parseDiscordCdnUrl } from './legacy.ts';
import { streamChunkCache, type ChunkRecord, type StorageHealth } from './storage.ts';

const DISCORD_WEBHOOK_REGEX =
  /^https:\/\/(?:(?:canary|ptb)\.)?(?:discord\.com|discordapp\.com)\/api\/(?:v\d+\/)?webhooks\/(\d{15,22})\/([A-Za-z0-9._-]{20,120})\/?$/;

const ALLOWED_DISCORD_CDN_HOSTS = new Set([
  'cdn.discordapp.com',
  'media.discordapp.net',
]);

export interface StoredDiscordWebhook {
  id: string;
  label: string;
  webhook_id: string;
  url_encrypted: string;
  channel_id: string | null;
  enabled: boolean;
  status: 'configured' | 'healthy' | 'rate_limited' | 'error';
  last_error: string | null;
  last_latency_ms: number | null;
  upload_count: number;
  created_at: string;
  updated_at: string;
}

export interface MaskedDiscordWebhook {
  id: string;
  label: string;
  webhook_id: string;
  masked_url: string;
  channel_id: string | null;
  enabled: boolean;
  status: string;
  last_error: string | null;
  last_latency_ms: number | null;
  upload_count: number;
  created_at: string;
  updated_at: string;
}

export interface ParsedWebhookInput {
  url: string;
  webhookId: string;
  label?: string;
  channelId?: string;
}

export interface DiscordUploadedChunkResult {
  attachmentUrl: string;
  attachmentId: string;
  messageId: string;
  channelId: string;
  webhookDbId: string;
  urlExpiresAt: string | null;
  originalSize: number;
  encryptedSize: number;
  checksum: string;
  encryptionMode: string;
  saltB64?: string;
  kdfIterations?: number;
}

export interface UploadChunkTiming {
  encryptMs: number;
  queueMs: number;
  discordMs: number;
  upstreamStatus: number;
  attempts: number;
}

export class DiscordUploadError extends Error {
  readonly status: number;
  readonly retryAfterSeconds: number;
  constructor(message: string,status: number,retryAfterSeconds=0) {super(message);this.status=status;this.retryAfterSeconds=retryAfterSeconds;}
}

const uploadTimeoutMs = Math.min(180_000, Math.max(30_000, Number(process.env.DISCORD_UPLOAD_TIMEOUT_MS) || 180_000));

interface WebhookRateLimitWindow {
  remaining: number;
  resetAtMs: number;
}

const webhookRateLimits = new Map<string, WebhookRateLimitWindow>();
let webhookCursor = 0;

/**
 * Strictly validates that a URL is an official Discord Webhook URL.
 * Blocks non-HTTPS, non-Discord hosts, and malformed paths (SSRF defense).
 */
export function validateDiscordWebhookUrl(rawUrl: string): { url: string; webhookId: string; token: string } {
  const trimmed = rawUrl.trim();
  const match = DISCORD_WEBHOOK_REGEX.exec(trimmed);
  if (!match) {
    throw new Error('URL không phải định dạng Discord Webhook hợp lệ (https://discord.com/api/webhooks/{id}/{token}).');
  }
  const webhookId = match[1];
  const token = match[2];
  return {
    url: `https://discord.com/api/webhooks/${webhookId}/${token}`,
    webhookId,
    token,
  };
}

export function maskDiscordWebhookUrl(rawUrl: string): string {
  const match = DISCORD_WEBHOOK_REGEX.exec(rawUrl.trim());
  if (!match) return 'https://discord.com/api/webhooks/••••••••/••••••••';
  const webhookId = match[1];
  const token = match[2];
  const tail = token.slice(-4);
  return `https://discord.com/api/webhooks/${webhookId}/••••••••••••${tail}`;
}

export function maskSecretToken(raw: string): string {
  const s = raw.trim();
  if (!s) return '';
  if (s.length <= 6) return '••••••';
  return `${s.slice(0, 4)}••••••••••••${s.slice(-4)}`;
}

/**
 * Validates that a Discord attachment URL belongs strictly to official Discord CDN hosts.
 */
export function assertOfficialDiscordCdnUrl(rawUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error('Attachment URL không hợp lệ.');
  }
  if (parsed.protocol !== 'https:' || !ALLOWED_DISCORD_CDN_HOSTS.has(parsed.hostname.toLowerCase())) {
    throw new Error(`Host attachment không thuộc Discord CDN chính thức: ${parsed.hostname}`);
  }
  return parsed;
}

/**
 * Parses webhook inputs from:
 * - Comma or newline separated Discord webhook URLs
 * - JSON formats:
 *   - Array of URL strings or webhook objects [{ url, name/label, channel_id }]
 *   - { webhooks: [...] } / { urls: [...] } / { nodes: [...] }
 *   - Nested multi-channel infrastructure JSON:
 *     { guild_id, category_id, channels: [{ id, name, webhooks: [{ id, name, token, url, channel_id }] }] }
 */
export function parseDiscordWebhooksInput(raw: string): ParsedWebhookInput[] {
  const trimmed = raw.trim();
  if (!trimmed) return [];

  const candidates: Array<{ url: string; label?: string; channelId?: string }> = [];

  if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      throw new Error('Nội dung JSON danh sách webhook không hợp lệ.');
    }

    const resolveUrlFromObj = (obj: Record<string, unknown>): string | null => {
      const direct = obj.url || obj.webhook_url || obj.webhook;
      if (typeof direct === 'string' && direct.trim()) {
        return direct.trim();
      }
      // Fallback: synthesize official Discord webhook URL if id + token are provided
      const id = obj.id ?? obj.webhook_id;
      const token = obj.token ?? obj.webhook_token;
      if (
        (typeof id === 'string' || typeof id === 'number') &&
        typeof token === 'string' &&
        String(id).trim() &&
        token.trim()
      ) {
        return `https://discord.com/api/webhooks/${String(id).trim()}/${token.trim()}`;
      }
      return null;
    };

    const formatLabel = (channelName?: string, itemLabel?: string): string | undefined => {
      const ch = channelName?.trim();
      const nm = itemLabel?.trim();
      if (ch && nm) return `#${ch} · ${nm}`;
      if (nm) return nm;
      if (ch) return `#${ch}`;
      return undefined;
    };

    const extractFromArray = (
      arr: unknown[],
      parentChannel?: { id?: string; name?: string }
    ) => {
      for (const item of arr) {
        if (typeof item === 'string' && item.trim()) {
          candidates.push({
            url: item.trim(),
            label: formatLabel(parentChannel?.name),
            channelId: parentChannel?.id,
          });
        } else if (item && typeof item === 'object') {
          const obj = item as Record<string, unknown>;

          // Nested channel object containing a `webhooks` array (e.g. discord_multi_infra_*.json)
          if (Array.isArray(obj.webhooks)) {
            const chId =
              typeof obj.id === 'string' || typeof obj.id === 'number'
                ? String(obj.id).trim()
                : typeof obj.channel_id === 'string' || typeof obj.channel_id === 'number'
                ? String(obj.channel_id).trim()
                : parentChannel?.id;
            const chName =
              typeof obj.name === 'string'
                ? obj.name.trim()
                : typeof obj.channel === 'string'
                ? obj.channel.trim()
                : parentChannel?.name;
            extractFromArray(obj.webhooks, { id: chId, name: chName });
            continue;
          }

          const resolvedUrl = resolveUrlFromObj(obj);
          if (resolvedUrl) {
            const rawLabel =
              typeof obj.label === 'string'
                ? obj.label
                : typeof obj.name === 'string'
                ? obj.name
                : typeof obj.channel === 'string'
                ? obj.channel
                : undefined;
            const itemChannelId =
              typeof obj.channel_id === 'string' || typeof obj.channel_id === 'number'
                ? String(obj.channel_id).trim()
                : parentChannel?.id;
            candidates.push({
              url: resolvedUrl,
              label: formatLabel(parentChannel?.name, rawLabel),
              channelId: itemChannelId || undefined,
            });
          }
        }
      }
    };

    if (Array.isArray(parsed)) {
      extractFromArray(parsed);
    } else if (parsed && typeof parsed === 'object') {
      const obj = parsed as Record<string, unknown>;
      let matchedKnownContainer = false;

      if (Array.isArray(obj.servers)) {
        for (const srv of obj.servers) {
          if (srv && typeof srv === 'object' && Array.isArray((srv as Record<string, unknown>).channels)) {
            extractFromArray((srv as Record<string, unknown>).channels as unknown[]);
          }
        }
        matchedKnownContainer = true;
      }
      if (Array.isArray(obj.channels)) {
        extractFromArray(obj.channels);
        matchedKnownContainer = true;
      }
      if (Array.isArray(obj.webhooks)) {
        extractFromArray(obj.webhooks);
        matchedKnownContainer = true;
      }
      if (Array.isArray(obj.urls)) {
        extractFromArray(obj.urls);
        matchedKnownContainer = true;
      }
      if (Array.isArray(obj.nodes)) {
        extractFromArray(obj.nodes);
        matchedKnownContainer = true;
      }

      if (!matchedKnownContainer) {
        const directUrl = resolveUrlFromObj(obj);
        if (directUrl) {
          const rawLabel =
            typeof obj.label === 'string'
              ? obj.label
              : typeof obj.name === 'string'
              ? obj.name
              : undefined;
          const chId =
            typeof obj.channel_id === 'string' || typeof obj.channel_id === 'number'
              ? String(obj.channel_id).trim()
              : undefined;
          candidates.push({ url: directUrl, label: rawLabel, channelId: chId });
        } else {
          // Fallback: scan string values or nested arrays
          for (const [k, v] of Object.entries(obj)) {
            if (typeof v === 'string' && v.includes('/api/') && v.includes('/webhooks/')) {
              candidates.push({ url: v.trim(), label: k });
            } else if (Array.isArray(v)) {
              extractFromArray(v);
            }
          }
        }
      }
    }
  } else {
    const tokens = trimmed
      .split(/[\r\n,]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    for (const tok of tokens) {
      candidates.push({ url: tok });
    }
  }

  const seen = new Set<string>();
  const results: ParsedWebhookInput[] = [];
  for (const c of candidates) {
    const validated = validateDiscordWebhookUrl(c.url);
    if (seen.has(validated.webhookId)) continue;
    seen.add(validated.webhookId);
    results.push({
      url: validated.url,
      webhookId: validated.webhookId,
      label: c.label?.trim().slice(0, 60),
      channelId: c.channelId?.trim().slice(0, 32) || undefined,
    });
  }
  return results;
}

/**
 * Reads the stored encrypted Discord webhook list from system_settings.
 */
export function loadStoredDiscordWebhooks(db: DatabaseSync): StoredDiscordWebhook[] {
  const row = db
    .prepare("SELECT value FROM system_settings WHERE key = 'discord_webhooks_json'")
    .get() as { value: string } | undefined;
  if (!row?.value) return [];
  try {
    const parsed = JSON.parse(row.value);
    return Array.isArray(parsed) ? (parsed as StoredDiscordWebhook[]) : [];
  } catch {
    return [];
  }
}

export function saveStoredDiscordWebhooks(db: DatabaseSync, list: StoredDiscordWebhook[]): void {
  const now = new Date().toISOString();
  db.prepare(
    'INSERT INTO system_settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at'
  ).run('discord_webhooks_json', JSON.stringify(list), now);
}

export function toMaskedWebhooks(list: StoredDiscordWebhook[]): MaskedDiscordWebhook[] {
  return list.map((w) => {
    let masked = `https://discord.com/api/webhooks/${w.webhook_id}/••••••••••••`;
    let status = w.status;
    let lastError = w.last_error;
    try {
      masked = maskDiscordWebhookUrl(decryptSecretString(w.url_encrypted));
    } catch {
      status = 'error';
      lastError = 'Khóa máy chủ đã thay đổi trước đó — vui lòng xóa và nạp lại Webhook này';
    }
    return {
      id: w.id,
      label: w.label,
      webhook_id: w.webhook_id,
      masked_url: masked,
      channel_id: w.channel_id,
      enabled: w.enabled,
      status,
      last_error: lastError,
      last_latency_ms: w.last_latency_ms,
      upload_count: w.upload_count,
      created_at: w.created_at,
      updated_at: w.updated_at,
    };
  });
}

/**
 * Verifies BEFORE starting an upload that at least one enabled Discord webhook
 * exists and can be decrypted with the current server master key.
 */
export function validateDiscordPoolReadyForUpload(db: DatabaseSync): void {
  const enabled = loadStoredDiscordWebhooks(db).filter((w) => w.enabled);
  if (enabled.length === 0) {
    throw new Error('Chưa có Discord Webhook nào đang bật trong Cài đặt hệ thống.');
  }
  let validCount = 0;
  for (const w of enabled) {
    try {
      const plainUrl = decryptSecretString(w.url_encrypted);
      validateDiscordWebhookUrl(plainUrl);
      validCount += 1;
      break;
    } catch {
      // Try next webhook in pool
    }
  }
  if (validCount === 0) {
    throw new Error(
      'Không thể giải mã danh sách Discord Webhook (do khóa máy chủ đã thay đổi sau khi khởi động lại trước đó). Vui lòng vào Cài đặt hệ thống -> Xóa tất cả rồi nạp lại file JSON Webhook.'
    );
  }
}

export function getConfiguredDiscordBotToken(db: DatabaseSync): string {
  const row = db
    .prepare("SELECT value FROM system_settings WHERE key = 'discord_bot_token_encrypted'")
    .get() as { value: string } | undefined;
  if (row?.value) {
    try {
      const decrypted = decryptSecretString(row.value).trim();
      if (decrypted) return decrypted;
    } catch {
      // Fall through to env
    }
  }
  return (process.env.DISCORD_BOT_TOKEN || '').trim();
}

export function getConfiguredDefaultEncryptionPassword(db: DatabaseSync): string {
  const row = db
    .prepare("SELECT value FROM system_settings WHERE key = 'default_encryption_password_encrypted'")
    .get() as { value: string } | undefined;
  if (row?.value) {
    try {
      const decrypted = decryptSecretString(row.value).trim();
      if (decrypted) return decrypted;
    } catch {
      // Fall through
    }
  }
  return (process.env.DISCLOUD_PASSWORD || '').trim();
}

export function getSettingNumber(db: DatabaseSync, key: string, fallback: number): number {
  const row = db.prepare('SELECT value FROM system_settings WHERE key = ?').get(key) as { value: string } | undefined;
  const n = Number(row?.value);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

export function getSettingBoolean(db: DatabaseSync, key: string, fallback: boolean): boolean {
  const row = db.prepare('SELECT value FROM system_settings WHERE key = ?').get(key) as { value: string } | undefined;
  if (!row) return fallback;
  return row.value === 'true' || row.value === '1';
}

export function ensureDiscordStorageProviderRow(db: DatabaseSync): string {
  const existing = db
    .prepare("SELECT id FROM storage_providers WHERE provider_type = 'discord_webhook' LIMIT 1")
    .get() as { id: string } | undefined;
  if (existing) return existing.id;

  const id = 'discord-webhook-pool';
  const now = new Date().toISOString();
  const maxChunkMb = getSettingNumber(db, 'discord_max_chunk_mb', 8);
  db.prepare(
    `INSERT INTO storage_providers (
      id, name, provider_type, config_encrypted, is_default, accept_uploads,
      quota_bytes, chunk_size_bytes, status, last_latency_ms, created_at, updated_at
    ) VALUES (?, ?, 'discord_webhook', '{}', 0, 1, NULL, ?, 'configured', NULL, ?, ?)`
  ).run(id, 'Discord Multi-Webhook Storage', maxChunkMb * 1024 * 1024, now, now);
  return id;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// Per-upload cached CryptoEngine so PBKDF2-SHA256 (120k iters) runs ONCE per file instead of per chunk
const uploadCryptoCache = new Map<
  string,
  { engine: CryptoEngine; saltB64: string; kdfIterations: number; passwordHash: string }
>();

function getOrCreateUploadCryptoEngine(
  objectKey: string,
  password: string
): { engine: CryptoEngine; saltB64: string; kdfIterations: number } {
  const passwordHash = crypto.createHash('sha256').update(password).digest('hex');
  const existing = uploadCryptoCache.get(objectKey);
  if (existing && existing.passwordHash === passwordHash) {
    return existing;
  }
  if (uploadCryptoCache.size >= 200) {
    const oldestKey = uploadCryptoCache.keys().next().value;
    if (oldestKey) uploadCryptoCache.delete(oldestKey);
  }
  const salt = crypto.randomBytes(16);
  const kdfIterations = 120_000;
  const engine = new CryptoEngine(password, salt, kdfIterations);
  const entry = { engine, saltB64: salt.toString('base64'), kdfIterations, passwordHash };
  uploadCryptoCache.set(objectKey, entry);
  return entry;
}

/**
 * Selects an active enabled webhook in O(1) without decrypting the entire pool.
 * Prioritizes the user's personal webhooks when active, otherwise uses the shared system pool.
 * Optimistically reserves rate-limit tokens so concurrent parallel uploads spread cleanly across distinct webhooks.
 */
async function acquireWebhookSlot(
  db: DatabaseSync,
  ownerUserId?: string
): Promise<{
  record: { id: string; channel_id: string | null };
  url: string;
  scope: 'personal' | 'shared';
  poolSize: number;
}> {
  const tryDecryptCandidate = (urlEncrypted: string): string | null => {
    try {
      return validateDiscordWebhookUrl(decryptSecretString(urlEncrypted)).url;
    } catch {
      return null;
    }
  };

  if (ownerUserId) {
    const personal = loadUserWebhooks(db, ownerUserId).filter((w) => w.enabled);
    if (personal.length > 0) {
      const now = Date.now();
      let chosen: { item: UserDiscordWebhook; url: string } | null = null;
      let soonestWaitMs = Infinity;
      let soonestCandidate: { item: UserDiscordWebhook; url: string } | null = null;
      const startCursor = webhookCursor;

      for (let i = 0; i < personal.length; i += 1) {
        const idx = (startCursor + i) % personal.length;
        const candidate = personal[idx];
        const rl = webhookRateLimits.get(`u:${candidate.id}`);
        if (!rl || rl.remaining > 0 || rl.resetAtMs <= now) {
          const url = tryDecryptCandidate(candidate.url_encrypted);
          if (!url) continue;
          chosen = { item: candidate, url };
          webhookCursor = (idx + 1) % personal.length;
          if (rl && rl.remaining > 0) {
            rl.remaining = Math.max(0, rl.remaining - 1);
          }
          break;
        }
        const wait = rl.resetAtMs - now;
        if (wait < soonestWaitMs) {
          const url = tryDecryptCandidate(candidate.url_encrypted);
          if (url) {
            soonestWaitMs = wait;
            soonestCandidate = { item: candidate, url };
          }
        }
      }

      if (!chosen && soonestCandidate) {
        const waitMs = Math.max(150, soonestWaitMs);
        if (waitMs > 10_000) throw new DiscordUploadError('Discord đang giới hạn tốc độ. Vui lòng đợi.', 429, Math.ceil(waitMs / 1000));
        await sleep(waitMs);
        chosen = soonestCandidate;
      }

      if (chosen) {
        return {
          record: { id: chosen.item.id, channel_id: chosen.item.channel_id },
          url: chosen.url,
          scope: 'personal',
          poolSize: personal.length,
        };
      }
    }

    if (!getUserUseSharedPool(db, ownerUserId)) {
      throw new Error(
        'Bạn đã tắt Hạ tầng lưu trữ chung và chưa có Kênh lưu trữ cá nhân (Webhook) nào hoạt động. Vui lòng thêm Webhook cá nhân hoặc bật lại Pool chung trong mục Cài đặt.'
      );
    }
  }

  const all = loadStoredDiscordWebhooks(db).filter((w) => w.enabled);
  if (all.length === 0) {
    throw new Error('Chưa có Discord Webhook nào đang bật trong Cài đặt hệ thống.');
  }

  const now = Date.now();
  let chosen: { item: StoredDiscordWebhook; url: string } | null = null;
  let soonestWaitMs = Infinity;
  let soonestCandidate: { item: StoredDiscordWebhook; url: string } | null = null;
  const startCursor = webhookCursor;

  for (let i = 0; i < all.length; i += 1) {
    const idx = (startCursor + i) % all.length;
    const candidate = all[idx];
    const rl = webhookRateLimits.get(candidate.id);
    if (!rl || rl.remaining > 0 || rl.resetAtMs <= now) {
      const url = tryDecryptCandidate(candidate.url_encrypted);
      if (!url) continue;
      chosen = { item: candidate, url };
      webhookCursor = (idx + 1) % all.length;
      if (rl && rl.remaining > 0) {
        rl.remaining = Math.max(0, rl.remaining - 1);
      }
      break;
    }
    const wait = rl.resetAtMs - now;
    if (wait < soonestWaitMs) {
      const url = tryDecryptCandidate(candidate.url_encrypted);
      if (url) {
        soonestWaitMs = wait;
        soonestCandidate = { item: candidate, url };
      }
    }
  }

  if (!chosen && soonestCandidate) {
    const waitMs = Math.max(150, soonestWaitMs);
    if (waitMs > 10_000) throw new DiscordUploadError('Discord đang giới hạn tốc độ. Vui lòng đợi.', 429, Math.ceil(waitMs / 1000));
    await sleep(waitMs);
    chosen = soonestCandidate;
  }

  if (!chosen) {
    throw new Error(
      'Không thể giải mã URL Discord Webhook (do khóa máy chủ đã thay đổi trước đó). Vui lòng vào Cài đặt hệ thống -> Xóa tất cả và nạp lại danh sách Webhook.'
    );
  }

  return { record: chosen.item, url: chosen.url, scope: 'shared', poolSize: all.length };
}

function updateRateLimitFromHeaders(webhookDbId: string, headers: Headers): void {
  const remHeader = headers.get('x-ratelimit-remaining');
  const resetAfterHeader = headers.get('x-ratelimit-reset-after');
  const retryAfterHeader = headers.get('retry-after');

  const remaining = remHeader !== null ? Number(remHeader) : 1;
  const resetSec = retryAfterHeader
    ? Number(retryAfterHeader)
    : resetAfterHeader
    ? Number(resetAfterHeader)
    : 0;

  if (Number.isFinite(remaining) && Number.isFinite(resetSec)) {
    webhookRateLimits.set(webhookDbId, {
      remaining: Math.max(0, remaining),
      resetAtMs: Date.now() + Math.ceil(Math.max(0, resetSec) * 1000) + 150,
    });
  }
}

/**
 * Uploads one encrypted chunk to an authorized Discord Webhook using standard
 * multipart/form-data and honest application/octet-stream `.dchunk` attachment.
 * Strictly obeys Discord HTTP 429 Retry-After headers without TLS spoofing or disguising.
 */
export async function uploadEncryptedChunkToDiscord(
  db: DatabaseSync,
  objectKey: string,
  chunkIndex: number,
  plainData: Buffer,
  opts?: { ownerUserId?: string; checksum?: string; timing?: UploadChunkTiming }
): Promise<DiscordUploadedChunkResult> {
  const encStart = performance.now();
  const timing = opts?.timing;
  const checksum = opts?.checksum ?? crypto.createHash('sha256').update(plainData).digest('hex');
  const defaultPassword = getConfiguredDefaultEncryptionPassword(db);

  let encryptedPayload: Buffer;
  let encryptionMode: string;
  let saltB64: string | undefined;
  let kdfIterations: number | undefined;

  if (defaultPassword) {
    const cached = getOrCreateUploadCryptoEngine(objectKey, defaultPassword);
    kdfIterations = cached.kdfIterations;
    const aadBuf = Buffer.from(`${objectKey}:${chunkIndex}`, 'utf8');
    encryptedPayload = cached.engine.encrypt(plainData, aadBuf);
    encryptionMode = 'discloud-aes-256-gcm';
    saltB64 = cached.saltB64;
  } else {
    encryptedPayload = encryptServerBytes(plainData, `${objectKey}:${chunkIndex}`);
    encryptionMode = 'aes-256-gcm';
  }

  const politenessDelayMs = Math.min(5000, Math.max(0, getSettingNumber(db, 'discord_rate_limit_delay_ms', 350)));
  if (timing) timing.encryptMs = performance.now() - encStart;
  // Do not automatically repeat ambiguous upstream timeouts or 5xx responses.
  // A resumed upload first checks the server's recorded part list.
  const maxAttempts = 1;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const waitStart = performance.now();
    // A global limit applies to the application, not just one webhook.
    const globalUntil = getSettingNumber(db, 'discord_upload_global_retry_at_ms', 0);
    if (globalUntil > Date.now()) throw new DiscordUploadError('Discord đang giới hạn tốc độ toàn hệ thống.', 429, Math.ceil((globalUntil-Date.now())/1000));
    const { record, url, scope, poolSize } = await acquireWebhookSlot(db, opts?.ownerUserId);
    if (timing) { timing.queueMs += performance.now() - waitStart; timing.attempts += 1; }
    const rateLimitKey = scope === 'personal' ? `u:${record.id}` : record.id;
    const t0 = performance.now();

    const form = new FormData();
    const attachmentName = `puchcloud_${crypto.randomBytes(6).toString('hex')}_c${chunkIndex}.dchunk`;
    const blob = new Blob([new Uint8Array(encryptedPayload.buffer, encryptedPayload.byteOffset, encryptedPayload.byteLength) as Uint8Array<ArrayBuffer>], { type: 'application/octet-stream' });
    form.append('files[0]', blob, attachmentName);
    form.append(
      'payload_json',
      JSON.stringify({
        content: `PuchCloud chunk #${chunkIndex} (${encryptedPayload.length} B)`,
      })
    );

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), uploadTimeoutMs);
    let resp: Response;
    try {
      resp = await fetch(`${url}?wait=true`, {
        method: 'POST',
        body: form,
        signal: controller.signal,
      });
    } catch {
      throw new DiscordUploadError(controller.signal.aborted
        ? `Discord chưa phản hồi trong ${uploadTimeoutMs / 1000} giây. Hãy tiếp tục phiên upload để kiểm tra phần đã lưu.`
        : 'Kết nối từ máy chủ tới Discord bị lỗi. Hãy tiếp tục phiên upload.', controller.signal.aborted ? 504 : 502);
    } finally {
      clearTimeout(timeout);
      if (timing) timing.discordMs += performance.now() - t0;
    }

    if (timing) timing.upstreamStatus = resp.status;
    const latencyMs = Number((performance.now() - t0).toFixed(2));
    updateRateLimitFromHeaders(rateLimitKey, resp.headers);

    if (resp.status === 429) {
      let retrySec = Number(resp.headers.get('retry-after') || 2);
      let global = false;
      try {
        const body = (await resp.json()) as { retry_after?: number; global?: boolean };
        if (Number.isFinite(body.retry_after)) retrySec = Math.max(retrySec, body.retry_after!);
        global = body.global === true;
      } catch { /* Use the HTTP header. */ }
      retrySec = Number.isFinite(retrySec) && retrySec >= 0 ? retrySec : 2;
      const resumeAt = Date.now() + Math.ceil(retrySec * 1000) + 250;
      webhookRateLimits.set(rateLimitKey, { remaining: 0, resetAtMs: resumeAt });
      if (global) db.prepare(`INSERT INTO system_settings (key,value,updated_at) VALUES ('discord_upload_global_retry_at_ms',?,?) ON CONFLICT(key) DO UPDATE SET value=CAST(MAX(CAST(value AS REAL),CAST(excluded.value AS REAL)) AS TEXT),updated_at=excluded.updated_at`).run(String(resumeAt), new Date().toISOString());
      throw new DiscordUploadError('Discord đang giới hạn tốc độ. Hệ thống sẽ chờ đúng Retry-After.', 429, Math.ceil(retrySec + 0.25));
    }

    if (!resp.ok) {
      await resp.body?.cancel().catch(() => {});
      if (scope === 'personal') {
        markUserWebhookStatus(db, record.id, 'error', `HTTP ${resp.status}`, latencyMs);
      } else {
        markWebhookStatus(db, record.id, 'error', `HTTP ${resp.status}`, latencyMs);
      }
      if (resp.status >= 500 && attempt < maxAttempts) {
        await sleep(500 * attempt);
        continue;
      }
      throw new DiscordUploadError(`Discord Webhook upload thất bại (HTTP ${resp.status}).`, 502);
    }

    const json = (await resp.json()) as {
      id?: string;
      channel_id?: string;
      attachments?: Array<{ id?: string; url?: string }>;
    };
    const attachment = json.attachments?.[0];
    if (!attachment?.url) {
      throw new Error('Discord Webhook không trả về URL attachment hợp lệ.');
    }

    assertOfficialDiscordCdnUrl(attachment.url);
    const expiryInfo = parseDiscordCdnUrl(attachment.url);
    if (scope === 'personal') {
      markUserWebhookStatus(
        db,
        record.id,
        'healthy',
        null,
        latencyMs,
        json.channel_id || record.channel_id,
        plainData.length
      );
    } else {
      markWebhookStatus(db, record.id, 'healthy', null, latencyMs, json.channel_id || record.channel_id, true);
      incrementSharedPoolDailyUsage(db, 1);
    }

    // Only throttle inline when the pool has a single webhook; multi-webhook pools spread across distinct endpoints naturally
    if (politenessDelayMs > 0 && poolSize <= 1) {
      const rl = webhookRateLimits.get(rateLimitKey);
      if (!rl || rl.remaining <= 1) {
        await sleep(Math.min(politenessDelayMs, 250));
      }
    }

    return {
      attachmentUrl: attachment.url,
      attachmentId: String(attachment.id || ''),
      messageId: String(json.id || ''),
      channelId: String(json.channel_id || record.channel_id || ''),
      webhookDbId: record.id,
      urlExpiresAt: expiryInfo.expires_at,
      originalSize: plainData.length,
      encryptedSize: encryptedPayload.length,
      checksum,
      encryptionMode,
      saltB64,
      kdfIterations,
    };
  }

  throw new Error('Không thể upload chunk lên Discord Webhook sau nhiều lần thử.');
}

// Coalesce high-frequency webhook stats writes for large pools (>10 webhooks) to avoid rewriting 100KB JSON on every chunk
const pendingSharedWebhookUpdates = new Map<
  string,
  { status: StoredDiscordWebhook['status']; lastError: string | null; latencyMs: number; channelId?: string | null; inc: number }
>();
let sharedWebhookFlushTimer: ReturnType<typeof setTimeout> | null = null;

function flushPendingSharedWebhookUpdates(db: DatabaseSync): void {
  if (sharedWebhookFlushTimer) {
    clearTimeout(sharedWebhookFlushTimer);
    sharedWebhookFlushTimer = null;
  }
  if (pendingSharedWebhookUpdates.size === 0) return;
  const list = loadStoredDiscordWebhooks(db);
  const now = new Date().toISOString();
  let changed = false;
  for (let i = 0; i < list.length; i += 1) {
    const patch = pendingSharedWebhookUpdates.get(list[i].id);
    if (!patch) continue;
    list[i] = {
      ...list[i],
      status: patch.status,
      last_error: patch.lastError,
      last_latency_ms: patch.latencyMs,
      channel_id: patch.channelId !== undefined ? patch.channelId : list[i].channel_id,
      upload_count: list[i].upload_count + patch.inc,
      updated_at: now,
    };
    changed = true;
  }
  pendingSharedWebhookUpdates.clear();
  if (changed) {
    saveStoredDiscordWebhooks(db, list);
  }
}

function markWebhookStatus(
  db: DatabaseSync,
  webhookDbId: string,
  status: StoredDiscordWebhook['status'],
  lastError: string | null,
  latencyMs: number,
  channelId?: string | null,
  incrementUploads = false
): void {
  const prev = pendingSharedWebhookUpdates.get(webhookDbId);
  pendingSharedWebhookUpdates.set(webhookDbId, {
    status,
    lastError,
    latencyMs,
    channelId: channelId !== undefined ? channelId : prev?.channelId,
    inc: (prev?.inc || 0) + (incrementUploads ? 1 : 0),
  });

  if (status === 'error' || status === 'rate_limited') {
    flushPendingSharedWebhookUpdates(db);
    return;
  }

  if (!sharedWebhookFlushTimer) {
    sharedWebhookFlushTimer = setTimeout(() => {
      try {
        flushPendingSharedWebhookUpdates(db);
      } catch {
        // Ignore flush failure if DB was closed
      }
    }, 2000);
    sharedWebhookFlushTimer.unref?.();
  }
}

/**
 * Refreshes one or more Discord CDN attachment URLs using the official Discord
 * Bot REST endpoint POST /api/v10/attachments/refresh-urls.
 */
export async function refreshDiscordAttachmentUrls(
  db: DatabaseSync,
  expiredUrls: string[]
): Promise<Map<string, string>> {
  const botToken = getConfiguredDiscordBotToken(db);
  if (!botToken) {
    throw new Error('Chưa cấu hình DISCORD_BOT_TOKEN để làm mới URL attachment hết hạn.');
  }

  const validUrls = expiredUrls.map((u) => assertOfficialDiscordCdnUrl(u).toString());
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15_000);
  let resp: Response;
  try {
    resp = await fetch('https://discord.com/api/v10/attachments/refresh-urls', {
      method: 'POST',
      headers: {
        Authorization: `Bot ${botToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ attachment_urls: validUrls }),
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timeout);
  }

  if (!resp.ok) {
    throw new Error(`Discord refresh-urls thất bại (HTTP ${resp.status}).`);
  }

  const data = (await resp.json()) as {
    refreshed_urls?: Array<{ original: string; refreshed: string }>;
  };
  const map = new Map<string, string>();
  for (const item of data.refreshed_urls || []) {
    if (item.original && item.refreshed) {
      assertOfficialDiscordCdnUrl(item.refreshed);
      map.set(item.original, item.refreshed);
    }
  }
  return map;
}

// Bounded cache of PBKDF2-derived CryptoEngine instances for fast streaming decryption
const readCryptoEngineCache = new Map<string, CryptoEngine>();

function getOrCreateReadCryptoEngine(password: string, saltB64: string, iterations: number): CryptoEngine {
  const pwDigest = crypto.createHash('sha256').update(password).digest('hex').slice(0, 16);
  const key = `${pwDigest}:${saltB64}:${iterations}`;
  const existing = readCryptoEngineCache.get(key);
  if (existing) return existing;
  if (readCryptoEngineCache.size >= 32) {
    const oldest = readCryptoEngineCache.keys().next().value;
    if (oldest) readCryptoEngineCache.delete(oldest);
  }
  const engine = new CryptoEngine(password, Buffer.from(saltB64, 'base64'), iterations);
  readCryptoEngineCache.set(key, engine);
  return engine;
}

/**
 * Streams and decrypts a byte range from Discord-stored encrypted chunks one chunk at a time
 * using bounded LRU cache, single-flight deduplication, prefetch, AbortSignal cancellation,
 * and optional official Bot Token URL auto-refresh when URLs expire.
 * Keeps RAM bounded to ~1-2 chunks even for multi-GB videos and downloads.
 */
export async function streamDiscordChunkedRange(
  db: DatabaseSync,
  storageObjectId: string,
  objectKey: string,
  start: number,
  end: number,
  chunkSize: number,
  encryptionMode: string,
  onChunk: (slice: Buffer) => Promise<void> | void,
  signal?: AbortSignal
): Promise<number> {
  const rows = db
    .prepare('SELECT * FROM file_chunks WHERE storage_object_id = ? ORDER BY chunk_index ASC')
    .all(storageObjectId) as unknown as Array<ChunkRecord & { id: string; metadata_json: string }>;

  if (rows.length === 0) {
    throw new Error('Không tìm thấy metadata phân mảnh Discord của tệp này.');
  }

  const chunkMap = new Map(rows.map((r) => [r.chunk_index, r]));
  const firstChunk = Math.floor(start / chunkSize);
  const lastChunk = Math.floor(end / chunkSize);
  const autoRefresh = getSettingBoolean(db, 'discord_auto_refresh_enabled', true);

  const fetchAndDecryptChunk = async (idx: number, fetchSignal?: AbortSignal): Promise<Buffer> => {
    const chunk = chunkMap.get(idx);
    if (!chunk || !chunk.external_url) {
      throw new Error(`Thiếu URL phân mảnh #${idx} trên Discord.`);
    }

    const cacheKey = `discord:${storageObjectId}:c${idx}`;
    return streamChunkCache.getOrLoad(cacheKey, async () => {
      let currentUrl = chunk.external_url!;
      const exp = parseDiscordCdnUrl(currentUrl);
      const botToken = getConfiguredDiscordBotToken(db);
      const isDirect=encryptionMode==='puchcloud-direct-aes-256-gcm';
      const refreshDirect=async()=>{
        const meta=JSON.parse(chunk.metadata_json||'{}') as {webhook_db_id?:string;message_id?:string;attachment_id?:string};
        const owner=meta.webhook_db_id && db.prepare('SELECT user_id FROM user_webhooks WHERE id=?').get(meta.webhook_db_id) as {user_id:string}|undefined;
        if(!owner||!meta.message_id||!meta.webhook_db_id)throw new Error('Webhook cá nhân cần được giữ hoạt động để làm mới URL.');
        const confirmed=await confirmDirectDiscordPart(db,owner.user_id,meta.webhook_db_id,objectKey.slice(4),idx,chunk.original_size,chunk.checksum,meta.message_id);
        if(confirmed.attachmentId!==meta.attachment_id)throw new Error('Attachment ID đã thay đổi.');
        db.prepare('UPDATE file_chunks SET external_url=? WHERE id=?').run(confirmed.attachmentUrl,chunk.id);
        return confirmed.attachmentUrl;
      };
      // Refreshing via the official Bot Token endpoint works for ANY still-existing
      // Discord CDN attachment URL — Direct-mode included — as long as the configured
      // bot can still see the channel the attachment was posted to. It does NOT depend
      // on the personal webhook that originally posted it still being connected in
      // PuchCloud, unlike refreshDirect() above. So it's the right fallback for a
      // Direct-mode chunk whose owning webhook was since disconnected/deleted by the
      // user (refreshDirect() then fails with "Webhook cá nhân cần được giữ hoạt động
      // để làm mới URL." even though the file itself is still perfectly recoverable).
      const refreshViaBotToken = async (url: string): Promise<string | null> => {
        if (!autoRefresh || !botToken) return null;
        try {
          const refreshedMap = await refreshDiscordAttachmentUrls(db, [url]);
          const fresh = refreshedMap.get(url);
          if (fresh) db.prepare('UPDATE file_chunks SET external_url = ? WHERE id = ?').run(fresh, chunk.id);
          return fresh || null;
        } catch {
          return null;
        }
      };
      const refreshUrl = async (url: string): Promise<string> => {
        if (isDirect) {
          try {
            return await refreshDirect();
          } catch (directErr) {
            const viaBotToken = await refreshViaBotToken(url);
            if (viaBotToken) return viaBotToken;
            throw directErr;
          }
        }
        const viaBotToken = await refreshViaBotToken(url);
        if (viaBotToken) return viaBotToken;
        // POST /attachments/refresh-urls needs only a valid bot token — Discord re-signs
        // from the snowflake IDs already in the URL itself and does not check that the
        // bot shares a guild/channel with the attachment. So a failure here means either
        // autoRefresh is off / no token is configured, the token is invalid/revoked, the
        // Discord API call itself errored (network/rate-limit), or the attachment/message
        // was genuinely deleted on Discord — never a "bot not in that server" situation.
        throw new Error(
          'Liên kết đã hết hạn và không thể tự động làm mới (kiểm tra Discord Bot Token trong Cài đặt hệ thống còn hợp lệ và tùy chọn auto-refresh đang bật, hoặc tệp/tin nhắn gốc đã bị xoá trên Discord).'
        );
      };

      if (exp.is_expired) currentUrl = await refreshUrl(currentUrl);

      assertOfficialDiscordCdnUrl(currentUrl);
      let resp = await fetch(currentUrl, { signal: fetchSignal, ...(isDirect?{redirect:"error" as const}:{}) });
      if (resp.status === 403 || resp.status === 404) {
        await resp.body?.cancel().catch(()=>{});
        currentUrl = await refreshUrl(currentUrl);
        resp = await fetch(currentUrl, { signal: fetchSignal, ...(isDirect?{redirect:"error" as const}:{}) });
      }
      if (!resp.ok) {
        if (resp.status === 404 || resp.status === 403) {
          throw new Error(
            `Liên kết phân mảnh #${idx} trên Discord CDN đã hết hạn (HTTP ${resp.status}). Hãy cấu hình Discord Bot Token trong Cài đặt hệ thống để tự động làm mới URL.`
          );
        }
        throw new Error(`Không thể tải phân mảnh #${idx} từ Discord CDN (HTTP ${resp.status}).`);
      }

      const encryptedBytes = Buffer.from(await resp.arrayBuffer());
      if(isDirect && encryptedBytes.length!==chunk.encrypted_size)throw new Error("Direct ciphertext size mismatch.");
      const meta = JSON.parse(chunk.metadata_json || '{}') as {
        salt_b64?: string;
        kdf_iterations?: number;
      };

      if (encryptionMode === 'discloud-aes-256-gcm' && meta.salt_b64) {
        const pw = getConfiguredDefaultEncryptionPassword(db);
        if (!pw) {
          throw new Error('Thiếu mật khẩu giải mã DisCloud mặc định trong Cài đặt hệ thống.');
        }
        const engine = getOrCreateReadCryptoEngine(pw, meta.salt_b64, meta.kdf_iterations || 120_000);
        const aadBuf = Buffer.from(`${objectKey}:${idx}`, 'utf8');
        return engine.decrypt(encryptedBytes, aadBuf);
      }

      if (encryptionMode === 'puchcloud-direct-aes-256-gcm') {
        const plain = decryptDirectChunk(encryptedBytes, objectKey, idx);
        if (plain.length !== chunk.original_size || crypto.createHash('sha256').update(plain).digest('hex') !== chunk.checksum) {
          throw new Error('Direct chunk integrity verification failed.');
        }
        return plain;
      }

      if (encryptionMode === 'aes-256-gcm') {
        return decryptServerBytes(encryptedBytes, `${objectKey}:${idx}`);
      }

      return encryptedBytes;
    });
  };

  let totalSent = 0;
  for (let idx = firstChunk; idx <= lastChunk; idx += 1) {
    if (signal?.aborted) break;
    const plainChunk = await fetchAndDecryptChunk(idx, signal);
    if (signal?.aborted) break;

    // Bounded background prefetch for next chunk while client plays/reads current chunk
    if (!signal?.aborted && chunkMap.has(idx + 1)) {
      void fetchAndDecryptChunk(idx + 1).catch(() => {});
    }

    const sliceStart = idx === firstChunk ? start - idx * chunkSize : 0;
    const sliceEnd = idx === lastChunk ? Math.min(plainChunk.length, end - idx * chunkSize + 1) : plainChunk.length;
    if (sliceEnd > sliceStart) {
      const slice = plainChunk.subarray(sliceStart, sliceEnd);
      await onChunk(slice);
      totalSent += slice.length;
    }
  }

  return totalSent;
}

/**
 * Convenience buffered reader for small ranges / ZIP exports.
 */
export async function readDiscordChunkedRange(
  db: DatabaseSync,
  storageObjectId: string,
  objectKey: string,
  start: number,
  end: number,
  chunkSize: number,
  encryptionMode: string
): Promise<Buffer> {
  const slices: Buffer[] = [];
  await streamDiscordChunkedRange(
    db,
    storageObjectId,
    objectKey,
    start,
    end,
    chunkSize,
    encryptionMode,
    (slice) => {
      slices.push(Buffer.from(slice));
    }
  );
  return Buffer.concat(slices);
}

/**
 * Tests enabled Discord Webhooks (via official GET webhook metadata) and optional Bot Token.
 * Checks every enabled webhook in the pool (not just a sample) with bounded concurrency.
 *
 * Each Discord webhook URL (GET /webhooks/{id}/{token}) is its own independent rate-limit
 * bucket, so checking many *different* webhooks in parallel does not stack up against any
 * single bucket's limit the way repeated calls to one endpoint would. Discord's only
 * relevant shared ceiling here is a global ~50 requests/second per source IP, so
 * `concurrency` below is kept comfortably under that even for very large pools.
 */
export async function testDiscordPoolHealth(db: DatabaseSync): Promise<{
  health: StorageHealth;
  webhooks: MaskedDiscordWebhook[];
  botStatus: { configured: boolean; healthy: boolean; botTag: string | null; message: string };
}> {
  const list = loadStoredDiscordWebhooks(db);
  const enabledList = list.filter((w) => w.enabled);
  const targets = enabledList;

  let healthyCount = 0;
  let totalLatency = 0;
  let checkedCount = 0;

  const checkOne = async (item: StoredDiscordWebhook) => {
    checkedCount += 1;
    const t0 = performance.now();
    try {
      const url = decryptSecretString(item.url_encrypted);
      const validated = validateDiscordWebhookUrl(url);
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 4500);
      try {
        const resp = await fetch(validated.url, { method: 'GET', signal: controller.signal });
        const latencyMs = Number((performance.now() - t0).toFixed(2));
        totalLatency += latencyMs;
        if (resp.ok) {
          const meta = (await resp.json()) as { name?: string; channel_id?: string };
          healthyCount += 1;
          item.status = 'healthy';
          item.last_error = null;
          item.last_latency_ms = latencyMs;
          if (meta.channel_id) item.channel_id = String(meta.channel_id);
          if (!item.label && meta.name) item.label = String(meta.name).slice(0, 60);
        } else {
          item.status = resp.status === 429 ? 'rate_limited' : 'error';
          item.last_error = `HTTP ${resp.status}`;
          item.last_latency_ms = latencyMs;
        }
      } finally {
        clearTimeout(timer);
      }
    } catch (err) {
      item.status = 'error';
      item.last_error = err instanceof Error ? err.message : 'Connection failed';
      item.last_latency_ms = Number((performance.now() - t0).toFixed(2));
    }
    item.updated_at = new Date().toISOString();
  };

  // Checking every enabled webhook (not a sample), so raise concurrency enough that a
  // large pool (e.g. 300+) still finishes in a few seconds rather than tens of seconds —
  // this request is held open synchronously until it's done, and the hosting provider's
  // reverse proxy may cut a request that stays open too long.
  const concurrency = 15;
  for (let i = 0; i < targets.length; i += concurrency) {
    await Promise.all(targets.slice(i, i + concurrency).map((item) => checkOne(item)));
  }

  saveStoredDiscordWebhooks(db, list);

  // Check optional Bot Token via official GET /api/v10/users/@me
  const botToken = getConfiguredDiscordBotToken(db);
  let botStatus = {
    configured: Boolean(botToken),
    healthy: false,
    botTag: null as string | null,
    message: botToken ? 'Not checked' : 'Chưa cấu hình Bot Token',
  };

  if (botToken) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5000);
      try {
        const resp = await fetch('https://discord.com/api/v10/users/@me', {
          headers: { Authorization: `Bot ${botToken}` },
          signal: controller.signal,
        });
        if (resp.ok) {
          const u = (await resp.json()) as { username?: string; discriminator?: string };
          botStatus = {
            configured: true,
            healthy: true,
            botTag: u.username
              ? `${u.username}${u.discriminator && u.discriminator !== '0' ? `#${u.discriminator}` : ''}`
              : 'Discord Bot',
            message: 'Bot Token hợp lệ (sẵn sàng auto-refresh URL)',
          };
        } else {
          botStatus = {
            configured: true,
            healthy: false,
            botTag: null,
            message: `Bot Token không hợp lệ (HTTP ${resp.status})`,
          };
        }
      } finally {
        clearTimeout(timer);
      }
    } catch (err) {
      botStatus = {
        configured: true,
        healthy: false,
        botTag: null,
        message: err instanceof Error ? err.message : 'Không kết nối được Discord API',
      };
    }
  }

  const avgLatency = checkedCount > 0 ? Number((totalLatency / checkedCount).toFixed(2)) : 0;
  const health: StorageHealth = {
    healthy: checkedCount > 0 && healthyCount > 0,
    latencyMs: avgLatency,
    message:
      checkedCount === 0
        ? 'Chưa có Discord Webhook nào đang bật.'
        : `${healthyCount}/${checkedCount} Discord Webhook hoạt động bình thường`,
    providerType: 'discord_webhook',
  };

  return { health, webhooks: toMaskedWebhooks(list), botStatus };
}

export function addWebhooksToPool(
  db: DatabaseSync,
  parsedList: ParsedWebhookInput[]
): { added: number; total: number; webhooks: MaskedDiscordWebhook[] } {
  const existing = loadStoredDiscordWebhooks(db);
  const byWebhookId = new Map(existing.map((w) => [w.webhook_id, w]));
  const now = new Date().toISOString();
  let added = 0;

  for (const item of parsedList) {
    const current = byWebhookId.get(item.webhookId);
    if (current) {
      current.url_encrypted = encryptSecretString(item.url);
      if (item.label) current.label = item.label;
      if (item.channelId) current.channel_id = item.channelId;
      current.enabled = true;
      current.updated_at = now;
    } else {
      const nextIndex = existing.length + 1;
      const entry: StoredDiscordWebhook = {
        id: crypto.randomUUID(),
        label: item.label || `Webhook #${nextIndex}`,
        webhook_id: item.webhookId,
        url_encrypted: encryptSecretString(item.url),
        channel_id: item.channelId || null,
        enabled: true,
        status: 'configured',
        last_error: null,
        last_latency_ms: null,
        upload_count: 0,
        created_at: now,
        updated_at: now,
      };
      existing.push(entry);
      byWebhookId.set(item.webhookId, entry);
      added += 1;
    }
  }

  saveStoredDiscordWebhooks(db, existing);
  if (existing.length > 0) {
    ensureDiscordStorageProviderRow(db);
  }
  return { added, total: existing.length, webhooks: toMaskedWebhooks(existing) };
}

/* ─── Per-User Personal Storage Infrastructure (BYO Discord Webhooks) ─── */

export interface UserDiscordWebhook {
  id: string;
  user_id: string;
  label: string;
  webhook_id: string;
  url_encrypted: string;
  channel_id: string | null;
  enabled: boolean;
  status: string;
  last_error: string | null;
  last_latency_ms: number | null;
  bytes_stored: number;
  upload_count: number;
  created_at: string;
  updated_at: string;
}

export interface MaskedUserWebhook {
  id: string;
  label: string;
  webhook_id: string;
  masked_url: string;
  channel_id: string | null;
  enabled: boolean;
  status: string;
  last_error: string | null;
  last_latency_ms: number | null;
  bytes_stored: number;
  upload_count: number;
  created_at: string;
  updated_at: string;
}

export interface SharedPoolDailyStats {
  daily_limit: number;
  used_today: number;
  remaining_today: number;
  pct_used: number;
  reset_utc: string;
}

function getTodayUtcKey(): string {
  return new Date().toISOString().slice(0, 10);
}

export function getSharedPoolDailyStats(db: DatabaseSync): SharedPoolDailyStats {
  const dailyLimit = getSettingNumber(db, 'shared_pool_daily_limit', 100_000);
  const key = `shared_pool_usage_${getTodayUtcKey()}`;
  const row = db.prepare('SELECT value FROM system_settings WHERE key = ?').get(key) as
    | { value: string }
    | undefined;
  const used = Math.max(0, Number(row?.value || 0));
  const remaining = Math.max(0, dailyLimit - used);
  const pct = dailyLimit > 0 ? Math.min(100, Math.round((used / dailyLimit) * 100)) : 0;
  return {
    daily_limit: dailyLimit,
    used_today: used,
    remaining_today: remaining,
    pct_used: pct,
    reset_utc: '00:00 UTC',
  };
}

export function incrementSharedPoolDailyUsage(db: DatabaseSync, delta = 1): void {
  const key = `shared_pool_usage_${getTodayUtcKey()}`;
  const now = new Date().toISOString();
  const row = db.prepare('SELECT value FROM system_settings WHERE key = ?').get(key) as
    | { value: string }
    | undefined;
  const next = Math.max(0, Number(row?.value || 0)) + Math.max(1, delta);
  db.prepare(
    'INSERT INTO system_settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at'
  ).run(key, String(next), now);
}

export function getUserUseSharedPool(db: DatabaseSync, userId: string): boolean {
  const row = db
    .prepare('SELECT use_shared_pool FROM user_storage_prefs WHERE user_id = ?')
    .get(userId) as { use_shared_pool: number } | undefined;
  if (!row) return true;
  return Boolean(row.use_shared_pool);
}

export function setUserUseSharedPool(db: DatabaseSync, userId: string, enabled: boolean): void {
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO user_storage_prefs (user_id, use_shared_pool, updated_at)
     VALUES (?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET use_shared_pool = excluded.use_shared_pool, updated_at = excluded.updated_at`
  ).run(userId, enabled ? 1 : 0, now);
}

export function loadUserWebhooks(db: DatabaseSync, userId: string): UserDiscordWebhook[] {
  const rows = db
    .prepare('SELECT * FROM user_webhooks WHERE user_id = ? ORDER BY created_at DESC')
    .all(userId) as Array<Record<string, unknown>>;
  return rows.map((r) => ({
    id: String(r.id),
    user_id: String(r.user_id),
    label: String(r.label),
    webhook_id: String(r.webhook_id),
    url_encrypted: String(r.url_encrypted),
    channel_id: r.channel_id ? String(r.channel_id) : null,
    enabled: Boolean(r.enabled),
    status: String(r.status || 'configured'),
    last_error: r.last_error ? String(r.last_error) : null,
    last_latency_ms: r.last_latency_ms !== null && r.last_latency_ms !== undefined ? Number(r.last_latency_ms) : null,
    bytes_stored: Number(r.bytes_stored || 0),
    upload_count: Number(r.upload_count || 0),
    created_at: String(r.created_at),
    updated_at: String(r.updated_at),
  }));
}

export function hasActiveUserWebhooks(db: DatabaseSync, userId: string): boolean {
  const list = loadUserWebhooks(db, userId).filter((w) => w.enabled);
  for (const w of list) {
    try {
      validateDiscordWebhookUrl(decryptSecretString(w.url_encrypted));
      return true;
    } catch {
      // Ignore undecryptable row
    }
  }
  return false;
}

export function toMaskedUserWebhooks(list: UserDiscordWebhook[]): MaskedUserWebhook[] {
  return list.map((w) => {
    let masked = `https://discord.com/api/webhooks/${w.webhook_id}/••••••••••••`;
    let status = w.status;
    let lastError = w.last_error;
    try {
      masked = maskDiscordWebhookUrl(decryptSecretString(w.url_encrypted));
    } catch {
      status = 'error';
      lastError = 'Cần xóa và thêm lại Webhook này';
    }
    return {
      id: w.id,
      label: w.label,
      webhook_id: w.webhook_id,
      masked_url: masked,
      channel_id: w.channel_id,
      enabled: w.enabled,
      status,
      last_error: lastError,
      last_latency_ms: w.last_latency_ms,
      bytes_stored: w.bytes_stored,
      upload_count: w.upload_count,
      created_at: w.created_at,
      updated_at: w.updated_at,
    };
  });
}

function markUserWebhookStatus(
  db: DatabaseSync,
  id: string,
  status: string,
  lastError: string | null,
  latencyMs: number,
  channelId?: string | null,
  addBytes = 0
): void {
  const now = new Date().toISOString();
  db.prepare(
    `UPDATE user_webhooks
     SET status = ?, last_error = ?, last_latency_ms = ?,
         channel_id = COALESCE(?, channel_id),
         bytes_stored = bytes_stored + ?,
         upload_count = upload_count + ?,
         updated_at = ?
     WHERE id = ?`
  ).run(status, lastError, latencyMs, channelId ?? null, addBytes, addBytes > 0 ? 1 : 0, now, id);
}

export function addUserWebhook(
  db: DatabaseSync,
  userId: string,
  rawUrl: string,
  optionalLabel?: string
): MaskedUserWebhook {
  const validated = validateDiscordWebhookUrl(rawUrl);
  const existing = db
    .prepare('SELECT id, label FROM user_webhooks WHERE user_id = ? AND webhook_id = ?')
    .get(userId, validated.webhookId) as { id: string; label: string } | undefined;

  const now = new Date().toISOString();
  const cleanLabel = optionalLabel?.trim().slice(0, 60) || '';
  const encrypted = encryptSecretString(validated.url);

  let targetId: string;
  if (existing) {
    targetId = existing.id;
    db.prepare(
      `UPDATE user_webhooks SET url_encrypted = ?, label = ?, enabled = 1, status = 'configured', last_error = NULL, updated_at = ? WHERE id = ? AND user_id = ?`
    ).run(encrypted, cleanLabel || existing.label, now, existing.id, userId);
  } else {
    const countRow = db
      .prepare('SELECT COUNT(*) as c FROM user_webhooks WHERE user_id = ?')
      .get(userId) as { c: number };
    targetId = crypto.randomUUID();
    const label = cleanLabel || `Kênh lưu trữ ${(countRow?.c || 0) + 1}`;
    db.prepare(
      `INSERT INTO user_webhooks (
        id, user_id, label, webhook_id, url_encrypted, channel_id, enabled, status,
        last_error, last_latency_ms, bytes_stored, upload_count, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, NULL, 1, 'healthy', NULL, NULL, 0, 0, ?, ?)`
    ).run(targetId, userId, label, validated.webhookId, encrypted, now, now);
  }

  ensureDiscordStorageProviderRow(db);
  const loaded = loadUserWebhooks(db, userId).find((w) => w.id === targetId)!;
  return toMaskedUserWebhooks([loaded])[0];
}

export function deleteUserWebhook(db: DatabaseSync, userId: string, id: string): boolean {
  const res = db.prepare('DELETE FROM user_webhooks WHERE id = ? AND user_id = ?').run(id, userId);
  return Number(res.changes || 0) > 0;
}

export async function testUserWebhook(
  db: DatabaseSync,
  userId: string,
  id: string
): Promise<{ healthy: boolean; latencyMs: number; message: string; webhook: MaskedUserWebhook }> {
  const list = loadUserWebhooks(db, userId);
  const item = list.find((w) => w.id === id);
  if (!item) {
    throw new Error('Không tìm thấy kênh lưu trữ cá nhân.');
  }

  const t0 = performance.now();
  let healthy = false;
  let message = '';
  try {
    const plainUrl = decryptSecretString(item.url_encrypted);
    const validated = validateDiscordWebhookUrl(plainUrl);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    try {
      const resp = await fetch(validated.url, { method: 'GET', signal: controller.signal });
      const latencyMs = Number((performance.now() - t0).toFixed(2));
      if (resp.ok) {
        const meta = (await resp.json()) as { name?: string; channel_id?: string };
        healthy = true;
        message = `Kết nối thành công (${latencyMs} ms)`;
        const updatedLabel =
          meta.name && /^Kênh lưu trữ \d+$/.test(item.label) ? String(meta.name).slice(0, 60) : item.label;
        db.prepare(
          `UPDATE user_webhooks
           SET status = 'healthy', last_error = NULL, last_latency_ms = ?, channel_id = COALESCE(?, channel_id), label = ?, updated_at = ?
           WHERE id = ? AND user_id = ?`
        ).run(latencyMs, meta.channel_id ? String(meta.channel_id) : null, updatedLabel, new Date().toISOString(), id, userId);
      } else {
        message = `Webhook phản hồi lỗi HTTP ${resp.status}`;
        markUserWebhookStatus(db, id, resp.status === 429 ? 'rate_limited' : 'error', message, latencyMs);
      }
    } finally {
      clearTimeout(timer);
    }
  } catch (err) {
    const latencyMs = Number((performance.now() - t0).toFixed(2));
    message = err instanceof Error ? err.message : 'Không thể kết nối đến Discord Webhook';
    markUserWebhookStatus(db, id, 'error', message, latencyMs);
  }

  const updated = loadUserWebhooks(db, userId).find((w) => w.id === id)!;
  return {
    healthy,
    latencyMs: updated.last_latency_ms ?? 0,
    message,
    webhook: toMaskedUserWebhooks([updated])[0],
  };
}


/** Return personal webhook only for verification server-side. Never disclose a stored credential to client. */
export function directPersonalWebhook(db: DatabaseSync, ownerId: string, webhookDbId: string) {
  const item = loadUserWebhooks(db, ownerId).find(w => w.id === webhookDbId && w.enabled);
  if (!item || loadStoredDiscordWebhooks(db).some(w => w.webhook_id === item.webhook_id) ||
      db.prepare('SELECT 1 FROM user_webhooks WHERE webhook_id=? AND user_id<>? LIMIT 1').get(item.webhook_id,ownerId)) return null;
  try { return { item, url: validateDiscordWebhookUrl(decryptSecretString(item.url_encrypted)).url }; }
  catch { return null; }
}

/** Return all enabled personal webhooks for parallel direct browser-to-Discord upload. */
export function getDirectPersonalWebhooks(db: DatabaseSync, ownerId: string): Array<{ id: string; webhook_id: string; url: string }> {
  const list = loadUserWebhooks(db, ownerId).filter(w => w.enabled);
  const out: Array<{ id: string; webhook_id: string; url: string }> = [];
  for (const item of list) {
    try {
      const validated = validateDiscordWebhookUrl(decryptSecretString(item.url_encrypted));
      out.push({ id: item.id, webhook_id: item.webhook_id, url: validated.url });
    } catch {
      // skip invalid encrypted URL
    }
  }
  return out;
}

/** Return active shared-pool webhooks for direct browser-to-Discord upload (no Hostinger relay). */
export function getDirectPoolWebhooks(db: DatabaseSync, maxCount = 12): Array<{ id: string; webhook_id: string; url: string }> {
  const list = loadStoredDiscordWebhooks(db).filter(w => w.enabled && w.status !== 'error');
  const active = list.length > 0 ? list : loadStoredDiscordWebhooks(db).filter(w => w.enabled);
  if (active.length === 0) return [];
  // Rotate starting offset so sessions distribute load evenly across the pool
  const offset = Math.floor(Math.random() * active.length);
  const count = Math.min(active.length, Math.max(1, maxCount));
  const out: Array<{ id: string; webhook_id: string; url: string }> = [];
  for (let i = 0; i < count; i++) {
    const item = active[(offset + i) % active.length];
    try {
      const validated = validateDiscordWebhookUrl(decryptSecretString(item.url_encrypted));
      out.push({ id: item.id, webhook_id: item.webhook_id, url: validated.url });
    } catch {
      // skip invalid
    }
  }
  return out;
}

export interface SharedPoolMemberLimits {
  daily_requests_limit: number;
  member_daily_mb: number;
  member_daily_bytes: number;
  member_max_concurrency: number;
  member_pacing_ms: number;
  /** Admin's own concurrency ceiling for direct-pool uploads (admins skip the member
   * daily-quota/pacing limits above entirely — this is the only pool dial that still
   * applies to them). Configurable in Admin Settings; see admin_pool_max_concurrency. */
  admin_max_concurrency: number;
}

export function getSharedPoolMemberLimits(db: DatabaseSync): SharedPoolMemberLimits {
  const dailyRequests = Math.max(100, getSettingNumber(db, 'shared_pool_daily_limit', 100_000));
  const memberDailyMb = Math.max(0, getSettingNumber(db, 'shared_pool_member_daily_mb', 2048));
  const memberMaxConcurrency = Math.min(8, Math.max(1, getSettingNumber(db, 'shared_pool_member_max_concurrency', 1)));
  const memberPacingMs = Math.min(10000, Math.max(0, getSettingNumber(db, 'shared_pool_member_pacing_ms', 600)));
  const adminMaxConcurrency = Math.min(50, Math.max(1, getSettingNumber(db, 'admin_pool_max_concurrency', 10)));
  return {
    daily_requests_limit: dailyRequests,
    member_daily_mb: memberDailyMb,
    member_daily_bytes: memberDailyMb * 1024 * 1024,
    member_max_concurrency: memberMaxConcurrency,
    member_pacing_ms: memberPacingMs,
    admin_max_concurrency: adminMaxConcurrency,
  };
}

export function getMemberSharedPoolDailyBytes(db: DatabaseSync, userId: string): number {
  const key = `shared_pool_user_bytes_${getTodayUtcKey()}_${userId}`;
  const row = db.prepare('SELECT value FROM system_settings WHERE key = ?').get(key) as
    | { value: string }
    | undefined;
  return Math.max(0, Number(row?.value || 0));
}

export function incrementMemberSharedPoolDailyBytes(db: DatabaseSync, userId: string, bytes: number): number {
  if (!Number.isFinite(bytes) || bytes <= 0) return getMemberSharedPoolDailyBytes(db, userId);
  const key = `shared_pool_user_bytes_${getTodayUtcKey()}_${userId}`;
  const now = new Date().toISOString();
  const next = getMemberSharedPoolDailyBytes(db, userId) + Math.floor(bytes);
  db.prepare(
    'INSERT INTO system_settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at'
  ).run(key, String(next), now);
  return next;
}

/** Verify the Discord message, origin, attachment and declared size; supports both personal and shared-pool direct uploads. */
export async function confirmDirectDiscordPartAny(
  db: DatabaseSync,
  ownerId: string,
  isPool: boolean,
  webhookDbId: string,
  sessionId: string,
  partIndex: number,
  originalSize: number,
  sha256: string,
  messageId: string
): Promise<DiscordUploadedChunkResult> {
  let targetUrl = '';
  let targetWebhookId = '';
  if (isPool) {
    const poolList = loadStoredDiscordWebhooks(db);
    const poolItem = poolList.find(w => w.id === webhookDbId && w.enabled);
    if (!poolItem) throw new DiscordUploadError('Webhook Pool mặc định không còn khả dụng.', 403);
    try {
      targetUrl = validateDiscordWebhookUrl(decryptSecretString(poolItem.url_encrypted)).url;
      targetWebhookId = poolItem.webhook_id;
    } catch {
      throw new DiscordUploadError('URL Webhook Pool mặc định không hợp lệ.', 500);
    }
  } else {
    const userItem = loadUserWebhooks(db, ownerId).find(w => w.id === webhookDbId && w.enabled);
    if (!userItem) throw new DiscordUploadError('Webhook cá nhân không còn đủ điều kiện tải trực tiếp.', 403);
    try {
      targetUrl = validateDiscordWebhookUrl(decryptSecretString(userItem.url_encrypted)).url;
      targetWebhookId = userItem.webhook_id;
    } catch {
      throw new DiscordUploadError('URL Webhook cá nhân không hợp lệ.', 400);
    }
  }

  if (!/^\d{15,22}$/.test(messageId) || !/^[a-f0-9]{64}$/.test(sha256)) {
    throw new DiscordUploadError('Metadata phần không hợp lệ.', 400);
  }
  let resp: Response;
  try {
    resp = await fetch(`${targetUrl}/messages/${messageId}`, { signal: AbortSignal.timeout(20000), redirect: 'error' });
  } catch {
    throw new DiscordUploadError('Chưa xác nhận metadata Discord. Tiếp tục để xác nhận lại, không tải lại chunk.', 502);
  }
  if (resp.status === 429) {
    let retry = Number(resp.headers.get('retry-after') || 2);
    try {
      const b = (await resp.json()) as { retry_after?: number };
      if (typeof b.retry_after === 'number' && Number.isFinite(b.retry_after)) retry = Math.max(retry, b.retry_after);
    } catch {}
    throw new DiscordUploadError('Discord giới hạn request xác nhận.', 429, Math.max(1, Number.isFinite(retry) ? Math.ceil(retry) : 2));
  }
  if (!resp.ok) {
    await resp.body?.cancel().catch(() => {});
    throw new DiscordUploadError('Không thể xác nhận message Discord.', 502);
  }
  const msg = (await resp.json()) as {
    id?: string;
    channel_id?: string;
    webhook_id?: string;
    content?: string;
    attachments?: Array<{ id?: string; filename?: string; size?: number; url?: string }>;
  };
  const a = msg.attachments?.[0];
  const expectedName = `pc_${sessionId}_${partIndex}.dchunk`;
  if (
    msg.id !== messageId ||
    msg.webhook_id !== targetWebhookId ||
    !/^\d{15,22}$/.test(String(msg.channel_id)) ||
    msg.content !== `pc-direct-v1:${sessionId}:${partIndex}:${sha256}` ||
    msg.attachments?.length !== 1 ||
    !a?.url ||
    !/^\d{15,22}$/.test(String(a.id)) ||
    a.filename !== expectedName ||
    a.size !== originalSize + 28
  ) {
    throw new DiscordUploadError('Message hoặc kích thước attachment không đúng phiên upload.', 400);
  }
  assertOfficialDiscordCdnUrl(a.url);
  const cdn = new URL(a.url);
  if (cdn.username || cdn.password || cdn.port || !cdn.pathname.startsWith(`/attachments/${msg.channel_id}/${a.id}/`)) {
    throw new DiscordUploadError('Metadata CDN không hợp lệ.', 400);
  }

  if (isPool) {
    incrementSharedPoolDailyUsage(db, 1);
    const poolList = loadStoredDiscordWebhooks(db);
    const idx = poolList.findIndex(w => w.id === webhookDbId);
    if (idx !== -1) {
      poolList[idx].upload_count = (poolList[idx].upload_count || 0) + 1;
      poolList[idx].channel_id = String(msg.channel_id);
      poolList[idx].status = 'healthy';
      poolList[idx].updated_at = new Date().toISOString();
      saveStoredDiscordWebhooks(db, poolList);
    }
  }

  return {
    attachmentUrl: a.url,
    attachmentId: String(a.id),
    messageId,
    channelId: String(msg.channel_id),
    webhookDbId,
    originalSize,
    encryptedSize: originalSize + 28,
    checksum: sha256,
    encryptionMode: 'puchcloud-direct-aes-256-gcm',
    urlExpiresAt: parseDiscordCdnUrl(a.url).expires_at,
  };
}

/** Verify the Discord message, origin, attachment and declared size; trust no caller-supplied CDN URL. */
export async function confirmDirectDiscordPart(db: DatabaseSync, ownerId: string, webhookDbId: string, sessionId: string, partIndex: number, originalSize: number, sha256: string, messageId: string): Promise<DiscordUploadedChunkResult> {
  return confirmDirectDiscordPartAny(db, ownerId, false, webhookDbId, sessionId, partIndex, originalSize, sha256, messageId);
}
