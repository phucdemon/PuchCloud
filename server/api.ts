import { openPinned, transportCode, h2ResetCode, type SourceResponse } from './source-transport.ts';
type Download = { url: string; name: string; bytes: number };
import { pipeline } from 'node:stream/promises';
import { Transform } from 'node:stream';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import type { Request, Response, NextFunction } from 'express';
import type { DatabaseSync } from 'node:sqlite';
import {
  getDb,
  recordDailyUsage,
  UPLOADS_ROOT,
  writeAuditLog,
} from './db.ts';
import {
  encryptSecretString,
  encryptServerBytes,
  decryptServerBytes,
  directObjectKey,
  hashPassword,
  randomToken,
  sha256Hex,
  signFileAccessUrl,
  signSessionToken,
  verifyFileAccessSignature,
  verifyPassword,
  verifySessionToken,
} from './crypto.ts';
import {
  buildZipBuffer,
  classifyFileCategory,
  detectMimeType,
  parseRangeHeader,
  resolveStreamingRange,
  safeResolvePath,
  sanitizeDisplayName,
  validateExternalUrl,
} from './range.ts';
import {
  getStorageAdapterForProvider,
  streamChunkCache,
  testExternalEndpointHealth,
  type ChunkRecord,
} from './storage.ts';
import {
  parseDisCloudLegacyMetadata,
  verifyLegacyMetadataPassword,
} from './legacy.ts';
import {
  cancelInfraBuildJob,
  exportInfraBuildJobJson,
  getInfraBuildJob,
  listInfraBuildJobs,
  startInfraBuildJob,
  verifyDiscordInfraToken,
} from './discord_infra_builder.ts';
import {
  DiscordUploadError,
  directPersonalWebhook,
  confirmDirectDiscordPart,
  confirmDirectDiscordPartAny,
  getDirectPersonalWebhooks,
  getDirectPoolWebhooks,
  getMemberSharedPoolDailyBytes,
  getSharedPoolMemberLimits,
  incrementMemberSharedPoolDailyBytes,
  validateDiscordWebhookUrl,
  type UploadChunkTiming,
  addUserWebhook,
  addWebhooksToPool,
  deleteUserWebhook,
  ensureDiscordStorageProviderRow,
  getConfiguredDefaultEncryptionPassword,
  getConfiguredDiscordBotToken,
  getSettingBoolean,
  getSettingNumber,
  getSharedPoolDailyStats,
  getUserUseSharedPool,
  hasActiveUserWebhooks,
  loadStoredDiscordWebhooks,
  loadUserWebhooks,
  maskSecretToken,
  parseDiscordWebhooksInput,
  readDiscordChunkedRange,
  saveStoredDiscordWebhooks,
  setUserUseSharedPool,
  streamDiscordChunkedRange,
  testDiscordPoolHealth,
  testUserWebhook,
  toMaskedUserWebhooks,
  toMaskedWebhooks,
  uploadEncryptedChunkToDiscord,
  validateDiscordPoolReadyForUpload,
} from './discord_storage.ts';
import { buildOpenApiSpec } from './openapi.ts';
import { isThumbnailableImage, getOrGenerateImageThumbnail } from './thumbnails.ts';

export interface AuthUser {
  id: string;
  email: string;
  display_name: string;
  role: 'admin' | 'user';
  quota_bytes: number;
  bandwidth_quota_bytes: number;
  is_active: number;
  api_key_id?: string;
  api_key_scopes?: string[];
}

interface AuthedRequest extends Request {
  requestId?: string;
  authUser?: AuthUser;
  uploadStartedAt?: number;
}

// Sliding-window in-memory rate limiter (bounded Map)
const rateWindows = new Map<string, { count: number; resetAt: number }>();

function checkRateLimit(key: string, limitPerMin: number): { allowed: boolean; retryAfterSec: number } {
  const now = Date.now();
  const existing = rateWindows.get(key);
  if (!existing || now >= existing.resetAt) {
    if (rateWindows.size > 10_000) {
      rateWindows.clear();
    }
    rateWindows.set(key, { count: 1, resetAt: now + 60_000 });
    return { allowed: true, retryAfterSec: 0 };
  }
  if (existing.count >= limitPerMin) {
    return { allowed: false, retryAfterSec: Math.max(1, Math.ceil((existing.resetAt - now) / 1000)) };
  }
  existing.count += 1;
  return { allowed: true, retryAfterSec: 0 };
}

function getBaseUrl(req: Request): string {
  if (process.env.PUBLIC_BASE_URL) {
    return process.env.PUBLIC_BASE_URL.replace(/\/$/, '');
  }
  const proto = (req.headers['x-forwarded-proto'] as string) || req.protocol || 'http';
  const host = (req.headers['x-forwarded-host'] as string) || req.get('host') || 'localhost:3000';
  return `${proto}://${host}`;
}

function getCdnBaseUrl(req: Request): string {
  if (process.env.CDN_BASE_URL && process.env.CDN_BASE_URL.trim()) {
    return process.env.CDN_BASE_URL.trim().replace(/\/$/, '');
  }
  return getBaseUrl(req);
}

function formatFileUrls(
  req: Request,
  file: { id: string; current_version_id: string | null; display_name: string; visibility: string }
) {
  const baseUrl = getBaseUrl(req);
  const cdnBase = getCdnBaseUrl(req);
  const ver = file.current_version_id || 'v1';
  const encodedName = encodeURIComponent(file.display_name);
  const exp = Math.floor(Date.now() / 1000) + 3600;
  const sig = signFileAccessUrl(file.id, ver, exp);

  return {
    preview_url: `${baseUrl}/file/${file.id}`,
    direct_url:
      file.visibility === 'public'
        ? `${cdnBase}/files/${file.id}/${ver}/${encodedName}`
        : null,
    signed_url: `${cdnBase}/files/${file.id}/${ver}/${encodedName}?exp=${exp}&sig=${sig}`,
    stream_url: `${baseUrl}/api/v1/files/${file.id}/content?exp=${exp}&sig=${sig}`,
    download_url: `${baseUrl}/api/v1/files/${file.id}/download`,
    thumbnail_url: `${baseUrl}/api/v1/files/${file.id}/thumbnail?exp=${exp}&sig=${sig}`,
  };
}

function isDescendantFolder(db: DatabaseSync, folderId: string, candidateParentId: string): boolean {
  let cursor: string | null = candidateParentId;
  let guard = 0;
  while (cursor && guard < 100) {
    if (cursor === folderId) return true;
    const row = db
      .prepare('SELECT parent_folder_id FROM folders WHERE id = ?')
      .get(cursor) as { parent_folder_id: string | null } | undefined;
    cursor = row?.parent_folder_id ?? null;
    guard += 1;
  }
  return false;
}

function buildBreadcrumb(db: DatabaseSync, folderId: string | null, ownerId: string) {
  const trail: Array<{ id: string; name: string }> = [];
  let cursor = folderId;
  let guard = 0;
  while (cursor && guard < 50) {
    const row = db
      .prepare('SELECT id, name, parent_folder_id FROM folders WHERE id = ? AND owner_id = ? AND deleted_at IS NULL')
      .get(cursor, ownerId) as { id: string; name: string; parent_folder_id: string | null } | undefined;
    if (!row) break;
    trail.unshift({ id: row.id, name: row.name });
    cursor = row.parent_folder_id;
    guard += 1;
  }
  return trail;
}

function resolveUniqueFilename(
  db: DatabaseSync,
  ownerId: string,
  parentFolderId: string | null,
  desiredName: string
): string {
  const existing = db
    .prepare(
      `SELECT display_name FROM files
       WHERE owner_id = ? AND COALESCE(parent_folder_id, '') = COALESCE(?, '') AND deleted_at IS NULL`
    )
    .all(ownerId, parentFolderId) as Array<{ display_name: string }>;
  const existingSet = new Set(existing.map((r) => r.display_name.toLowerCase()));
  if (!existingSet.has(desiredName.toLowerCase())) {
    return desiredName;
  }
  const ext = path.extname(desiredName);
  const stem = ext ? desiredName.slice(0, -ext.length) : desiredName;
  for (let i = 1; i <= 999; i += 1) {
    const candidate = `${stem} (${i})${ext}`;
    if (!existingSet.has(candidate.toLowerCase())) {
      return candidate;
    }
  }
  return `${stem}_${Date.now()}${ext}`;
}

function getUserStorageUsedBytes(db: DatabaseSync, userId: string): number {
  const row = db
    .prepare('SELECT COALESCE(SUM(size_bytes), 0) as total FROM files WHERE owner_id = ? AND deleted_at IS NULL')
    .get(userId) as { total: number };
  return Number(row?.total || 0);
}

function getUserMonthlyMetrics(db: DatabaseSync, userId: string) {
  const monthPrefix = new Date().toISOString().slice(0, 7);
  const usage = db
    .prepare(
      `SELECT
        COALESCE(SUM(upload_bytes), 0) as upload_bytes,
        COALESCE(SUM(download_bytes), 0) as download_bytes,
        COALESCE(SUM(upload_count), 0) as upload_count,
        COALESCE(SUM(download_count), 0) as download_count,
        COALESCE(SUM(image_views), 0) as image_views
       FROM daily_usage WHERE user_id = ? AND date_key LIKE ?`
    )
    .get(userId, `${monthPrefix}%`) as Record<string, number>;

  const accessRow = db
    .prepare('SELECT COALESCE(SUM(access_count), 0) as total_access FROM files WHERE owner_id = ? AND deleted_at IS NULL')
    .get(userId) as { total_access: number };

  const provider = db
    .prepare('SELECT id, name, provider_type, status, quota_bytes FROM storage_providers WHERE is_default = 1 LIMIT 1')
    .get() as { id: string; name: string; provider_type: string; status: string; quota_bytes: number | null } | undefined;

  const personalWebhooksCount = loadUserWebhooks(db, userId).filter((w) => w.enabled).length;

  return {
    storage_used_bytes: getUserStorageUsedBytes(db, userId),
    monthly_upload_bytes: Number(usage?.upload_bytes || 0),
    monthly_download_bytes: Number(usage?.download_bytes || 0),
    monthly_bandwidth_bytes: Number(usage?.upload_bytes || 0) + Number(usage?.download_bytes || 0),
    total_file_accesses: Number(accessRow?.total_access || 0),
    active_provider: provider || null,
    shared_pool: getSharedPoolDailyStats(db),
    personal_webhooks_count: personalWebhooksCount,
  };
}

function canReadFile(
  db: DatabaseSync,
  file: { id: string; owner_id: string; visibility: string; current_version_id: string | null },
  user?: AuthUser,
  query?: Record<string, unknown>,
  req?: Request
): boolean {
  if (file.visibility === 'public') return true;
  if (user && (user.role === 'admin' || user.id === file.owner_id)) return true;

  if (user) {
    const perm = db
      .prepare('SELECT id FROM file_permissions WHERE file_id = ? AND user_id = ?')
      .get(file.id, user.id);
    if (perm) return true;
  }

  // A Private file grants no bearer-style access at all: a signature or a share token
  // alone can prove the URL is well-formed, but never that the holder is allowed to see
  // the file. The one exception is the owner's/admin's/permitted user's own browser
  // loading its own <img>/<video> thumbnail or preview, which cannot attach an
  // Authorization header — that case is recognized via the HttpOnly session cookie,
  // which the browser only ever attaches to same-site requests from a page already
  // signed in as that user (resolveCookieSessionUser never rotates/extends the
  // session, it only reads it).
  if (file.visibility === 'private') {
    if (!req) return false;
    const cookieUser = resolveCookieSessionUser(db, req);
    if (!cookieUser) return false;
    if (cookieUser.role === 'admin' || cookieUser.id === file.owner_id) return true;
    const perm = db
      .prepare('SELECT id FROM file_permissions WHERE file_id = ? AND user_id = ?')
      .get(file.id, cookieUser.id);
    return Boolean(perm);
  }

  // From here on, file.visibility === 'link_only': signed URLs and share-token links
  // are exactly what that mode is for.

  // Check signed URL query params
  const expRaw = query?.exp;
  const sigRaw = query?.sig;
  if (typeof expRaw === 'string' && typeof sigRaw === 'string') {
    const exp = Number.parseInt(expRaw, 10);
    if (Number.isFinite(exp) && verifyFileAccessSignature(file.id, file.current_version_id || 'v1', exp, sigRaw)) {
      return true;
    }
  }

  // Check share token
  const shareToken = query?.share_token;
  if (typeof shareToken === 'string' && shareToken.length >= 16) {
    const link = db
      .prepare('SELECT * FROM share_links WHERE token = ? AND file_id = ? AND is_active = 1')
      .get(shareToken, file.id) as { expires_at: string | null; max_downloads: number | null; download_count: number; password_hash: string | null; access_key_hash: string | null } | undefined;
    // A bare share_token in the query string carries no secret, so this path must stay
    // closed for any link protected by a password or an access key (both require an
    // explicit /verify call first, which issues its own short-lived signed URL instead).
    if (link && !link.password_hash && !link.access_key_hash) {
      if (link.expires_at && new Date(link.expires_at).getTime() < Date.now()) return false;
      return true;
    }
  }

  return false;
}

/** Owner/admin always; an invited user only if explicitly granted the 'edit' role
 * (via POST /api/v1/shares with permission: 'edit', or an Editor share link). */
function canEditFile(
  db: DatabaseSync,
  file: { id: string; owner_id: string },
  user?: AuthUser,
  shareToken?: string
): boolean {
  if (user) {
    if (user.role === 'admin' || user.id === file.owner_id) return true;
    const perm = db
      .prepare('SELECT permission FROM file_permissions WHERE file_id = ? AND user_id = ?')
      .get(file.id, user.id) as { permission: string } | undefined;
    if (perm?.permission === 'edit') return true;
  }
  if (shareToken && shareToken.length >= 16) {
    const link = db
      .prepare('SELECT allow_edit, is_active, expires_at FROM share_links WHERE token = ? AND file_id = ?')
      .get(shareToken, file.id) as { allow_edit: number; is_active: number; expires_at: string | null } | undefined;
    if (link && link.is_active && link.allow_edit) {
      if (!link.expires_at || new Date(link.expires_at).getTime() >= Date.now()) return true;
    }
  }
  return false;
}

/** Saves `content` as a brand-new immutable version of `file` (same pattern as the
 * in-app "edit text file" feature), without touching name/parent/visibility. Used
 * both by the authenticated editor and by the anonymous Editor-share-link flow. */
async function applyNewTextVersion(
  db: DatabaseSync,
  file: { id: string; storage_object_id: string; mime_type: string },
  content: string,
  updatedByUserId: string,
  note: string
): Promise<void> {
  const now = new Date().toISOString();
  const buf = Buffer.from(content, 'utf8');
  const curObj = db
    .prepare('SELECT provider_id, encryption_mode FROM storage_objects WHERE id = ?')
    .get(file.storage_object_id) as { provider_id: string; encryption_mode: string };
  const adapter = getStorageAdapterForProvider(db, curObj.provider_id);
  const newObjKey = `obj/${crypto.randomUUID()}`;
  const encrypted = curObj.encryption_mode === 'aes-256-gcm';
  const uploaded = await adapter.upload(newObjKey, buf, { encrypt: encrypted, aad: newObjKey });

  const newObjId = crypto.randomUUID();
  const newVerId = crypto.randomUUID();
  const maxV = db
    .prepare('SELECT COALESCE(MAX(version_number), 0) as m FROM file_versions WHERE file_id = ?')
    .get(file.id) as { m: number };

  db.prepare(
    `INSERT INTO storage_objects (id, provider_id, object_key, size_bytes, encryption_mode, checksum, status, metadata_json, ref_count, created_at)
     VALUES (?, ?, ?, ?, ?, ?, 'ready', '{}', 1, ?)`
  ).run(newObjId, curObj.provider_id, newObjKey, uploaded.sizeBytes, curObj.encryption_mode, uploaded.checksum, now);

  db.prepare(
    `INSERT INTO file_versions (id, file_id, version_number, storage_object_id, size_bytes, sha256, mime_type, updated_by, note, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(newVerId, file.id, maxV.m + 1, newObjId, uploaded.sizeBytes, uploaded.checksum, file.mime_type, updatedByUserId, note, now);

  db.prepare(
    `UPDATE files SET storage_object_id = ?, current_version_id = ?, size_bytes = ?, sha256 = ?, updated_at = ? WHERE id = ?`
  ).run(newObjId, newVerId, uploaded.sizeBytes, uploaded.checksum, now, file.id);
}

/** Keeps the top 10 referrers (by referral_count) topped up to at least ~1 year of
 * VIP from today, for as long as they stay in the top 10 — the referral program's
 * leaderboard reward. Meant to be called once at server startup and roughly daily
 * after that (see server.ts); safe to call more often since it only ever raises
 * vip_until, never lowers it. */
export function awardTopReferrersVip(db: DatabaseSync): void {
  const top = db
    .prepare('SELECT id, vip_until FROM users WHERE referral_count > 0 ORDER BY referral_count DESC, created_at ASC LIMIT 10')
    .all() as Array<{ id: string; vip_until: string | null }>;
  const target = new Date(Date.now() + 365 * 86_400_000).toISOString();
  const now = new Date().toISOString();
  for (const u of top) {
    if (!u.vip_until || new Date(u.vip_until).getTime() < new Date(target).getTime()) {
      db.prepare('UPDATE users SET vip_until = ?, updated_at = ? WHERE id = ?').run(target, now, u.id);
    }
  }
}

/**
 * "Upload from link" jobs run in-process (see processUrlImportJob above), with no durable
 * queue to resume them after a restart. A server restart — including an ordinary redeploy —
 * kills any job that was mid-flight; its row is otherwise only caught by the 10-minute
 * staleness check in the polling endpoint. Call this once at boot, before accepting traffic,
 * so an interrupted job is reported as failed immediately instead of appearing "stuck" for up
 * to 10 minutes, and so its abandoned temp download file is cleaned up right away.
 */
export function reconcileUrlImportJobsOnBoot(db: DatabaseSync): void {
  const stuck = db
    .prepare("SELECT id FROM url_import_jobs WHERE status IN ('pending','downloading','uploading')")
    .all() as Array<{ id: string }>;
  if (stuck.length === 0) return;
  const now = new Date().toISOString();
  const markFailed = db.prepare("UPDATE url_import_jobs SET status='failed', error_message=?, updated_at=? WHERE id=?");
  for (const { id } of stuck) {
    markFailed.run('Máy chủ đã khởi động lại (ví dụ do triển khai bản mới) trong khi đang xử lý. Vui lòng thử lại.', now, id);
  }
  // Best-effort cleanup of any temp download files those jobs left behind.
  try {
    const dir = safeResolvePath(UPLOADS_ROOT, 'url-import');
    if (fs.existsSync(dir)) {
      for (const name of fs.readdirSync(dir)) {
        fs.promises.unlink(path.join(dir, name)).catch(() => {});
      }
    }
  } catch { /* best-effort */ }
}

function decrementAndCleanupStorageObject(db: DatabaseSync, storageObjectId: string): void {
  const obj = db
    .prepare('SELECT * FROM storage_objects WHERE id = ?')
    .get(storageObjectId) as { id: string; provider_id: string; object_key: string; ref_count: number } | undefined;
  if (!obj) return;

  const newCount = Math.max(0, Number(obj.ref_count) - 1);
  if (newCount > 0) {
    db.prepare('UPDATE storage_objects SET ref_count = ? WHERE id = ?').run(newCount, obj.id);
    return;
  }

  // Also ensure no remaining file or file_version references it
  const fileRefs = db
    .prepare('SELECT COUNT(*) as c FROM files WHERE storage_object_id = ?')
    .get(obj.id) as { c: number };
  const verRefs = db
    .prepare('SELECT COUNT(*) as c FROM file_versions WHERE storage_object_id = ?')
    .get(obj.id) as { c: number };

  if (fileRefs.c > 0 || verRefs.c > 0) {
    db.prepare('UPDATE storage_objects SET ref_count = ? WHERE id = ?').run(fileRefs.c + verRefs.c, obj.id);
    return;
  }

  const chunks = db
    .prepare('SELECT object_key FROM file_chunks WHERE storage_object_id = ?')
    .all(obj.id) as Array<{ object_key: string }>;
  const adapter = getStorageAdapterForProvider(db, obj.provider_id);

  for (const ch of chunks) {
    if (ch.object_key && !ch.object_key.startsWith('legacy:')) {
      void adapter.delete(ch.object_key).catch(() => {});
    }
  }
  if (!obj.object_key.startsWith('legacy:')) {
    void adapter.delete(obj.object_key).catch(() => {});
  }
  db.prepare('DELETE FROM storage_objects WHERE id = ?').run(obj.id);
}

async function readFullFileBytes(db: DatabaseSync, storageObjectId: string): Promise<Buffer> {
  const obj = db
    .prepare('SELECT * FROM storage_objects WHERE id = ?')
    .get(storageObjectId) as {
      id: string;
      provider_id: string;
      object_key: string;
      size_bytes: number;
      encryption_mode: string;
      metadata_json: string;
    } | undefined;
  if (!obj) {
    throw new Error('Storage object not found');
  }
  const adapter = getStorageAdapterForProvider(db, obj.provider_id);
  const chunks = db
    .prepare('SELECT * FROM file_chunks WHERE storage_object_id = ? ORDER BY chunk_index ASC')
    .all(obj.id) as unknown as ChunkRecord[];
  const encrypted = obj.encryption_mode === 'aes-256-gcm';

  if (obj.size_bytes === 0) {
    return Buffer.alloc(0);
  }

  if (chunks.length > 0) {
    const meta = JSON.parse(obj.metadata_json || '{}') as { chunk_size?: number };
    if((db.prepare('SELECT provider_type FROM storage_providers WHERE id=?').get(obj.provider_id) as {provider_type:string}|undefined)?.provider_type==='discord_webhook'){
      return readDiscordChunkedRange(db,obj.id,obj.object_key,0,obj.size_bytes-1,meta.chunk_size||8*1024*1024,obj.encryption_mode);
    }
    return adapter.readRange(obj.object_key, 0, obj.size_bytes - 1, {
      encrypted,
      aad: obj.object_key,
      chunkMeta: chunks,
      chunkSize: meta.chunk_size || 8 * 1024 * 1024,
    });
  }
  return adapter.download(obj.object_key, { encrypted, aad: obj.object_key });
}

// ─── Persistent browser session (HttpOnly cookie) ───
// Used to re-issue the in-memory Bearer token (POST /api/v1/auth/refresh), AND as a
// same-origin identity signal for <img>/<video> tags loading a Private file's signed
// thumbnail/content URL: those tags cannot carry an Authorization header, but the
// browser attaches this HttpOnly cookie automatically on same-site requests, so it is
// the only way those routes can tell "the owner's own logged-in browser" apart from
// "anyone who obtained the URL" (see resolveCookieSessionUser).
//
// SameSite=Lax (not Strict): Strict cookies are withheld on a cross-site *top-level*
// navigation into the site (opening a bookmark, a link from another app/chat, or a
// mobile browser restoring/reloading a tab after the OS suspended it — all common on
// mobile) even though the cookie's own site never changed, which silently logged
// mobile users out on reload. Lax still blocks the cross-site case this cookie exists
// to prevent: a THIRD-PARTY page embedding <img>/<video src="...privateFileUrl">,
// because that's a cross-site *subresource* request, and Lax (same as Strict) never
// attaches cookies to those — only actual top-level navigation gets the Lax exception.
// So this change only fixes the mobile-logout bug; it does not reopen that protection.
const SESSION_COOKIE = 'pc_session';
const SESSION_COOKIE_PATH = '/';
const SESSION_IDLE_MS = 30 * 24 * 60 * 60 * 1000;
const SESSION_ABSOLUTE_MS = 90 * 24 * 60 * 60 * 1000;

function readCookie(req: Request, name: string): string | null {
  const header = req.headers.cookie;
  if (typeof header !== 'string') return null;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx < 0) continue;
    if (part.slice(0, idx).trim() === name) {
      try { return decodeURIComponent(part.slice(idx + 1).trim()); } catch { return null; }
    }
  }
  return null;
}

function sessionCookieAttrs(req: Request, maxAgeSec: number): string {
  const secure = req.secure || process.env.NODE_ENV === 'production';
  return `Path=${SESSION_COOKIE_PATH}; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSec}${secure ? '; Secure' : ''}`;
}

function issueBrowserSession(db: DatabaseSync, req: Request, res: Response, userId: string): void {
  const raw = crypto.randomBytes(32).toString('base64url');
  const now = Date.now();
  db.prepare(
    'INSERT INTO auth_sessions (id, user_id, token_hash, created_at, last_used_at, expires_at, absolute_expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
  ).run(
    crypto.randomUUID(), userId, sha256Hex(raw), new Date(now).toISOString(), new Date(now).toISOString(),
    new Date(now + SESSION_IDLE_MS).toISOString(), new Date(now + SESSION_ABSOLUTE_MS).toISOString()
  );
  res.append('Set-Cookie', `${SESSION_COOKIE}=${raw}; ${sessionCookieAttrs(req, Math.floor(SESSION_IDLE_MS / 1000))}`);
}

function clearBrowserSession(db: DatabaseSync, req: Request, res: Response): void {
  const raw = readCookie(req, SESSION_COOKIE);
  if (raw) {
    try { db.prepare('UPDATE auth_sessions SET revoked_at = ? WHERE token_hash = ? AND revoked_at IS NULL').run(new Date().toISOString(), sha256Hex(raw)); } catch { /* best effort */ }
  }
  res.append('Set-Cookie', `${SESSION_COOKIE}=; ${sessionCookieAttrs(req, 0)}`);
}

/**
 * Read-only counterpart to the refresh-token lookup: resolves the signed-in user from
 * the HttpOnly session cookie, if present and valid, without rotating its expiry or
 * touching the database otherwise. Used only to recognize "this request really comes
 * from the owner's own authenticated browser" for Private-file signed URLs — it is
 * never a substitute for the Bearer-token `requireAuth` flow used by the JSON API.
 */
function resolveCookieSessionUser(db: DatabaseSync, req: Request): AuthUser | null {
  const raw = readCookie(req, SESSION_COOKIE);
  if (!raw) return null;
  const row = db
    .prepare(
      `SELECT u.id, u.email, u.display_name, u.role, u.quota_bytes, u.bandwidth_quota_bytes, u.is_active
       FROM auth_sessions s JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ? AND s.revoked_at IS NULL AND u.is_active = 1
         AND s.expires_at > ? AND s.absolute_expires_at > ?`
    )
    .get(sha256Hex(raw), new Date().toISOString(), new Date().toISOString()) as AuthUser | undefined;
  return row || null;
}

/** Storage quota: 0 (or less) means unlimited, and administrators are never limited. */
export function hasUnlimitedQuota(user: { role?: string; quota_bytes: number }): boolean {
  return user.role === 'admin' || !(Number(user.quota_bytes) > 0);
}
export function exceedsQuota(user: { role?: string; quota_bytes: number }, usedBytes: number, addBytes: number): boolean {
  return !hasUnlimitedQuota(user) && usedBytes + addBytes > user.quota_bytes;
}

/**
 * Fetches a user-supplied URL for the "Upload from link" feature, with SSRF defenses
 * beyond the hostname-only check `validateExternalUrl` does:
 *  - DNS is resolved here, every returned address is re-validated, and the connection
 *    is pinned to the address we checked (via the `lookup` option) — so a DNS answer
 *    that changes between the check and the actual connection (DNS rebinding) can't
 *    be used to reach an internal host.
 *  - Redirects are never auto-followed by the HTTP client; each `Location` is parsed,
 *    SSRF-validated and DNS-pinned again from scratch, up to a small limit.
 * Returns the final (already-validated) response with its body stream un-consumed,
 * plus the effective URL, for the caller to read headers from and then stream.
 */
// Checked only by the test suite, never by any request input, to let one test exercise the
// real download+chunk+finalize path against a local mock HTTP server. Any other value
// (including unset, which is every real deployment) leaves the SSRF guard untouched.
// Read live (not cached at module load) so the test can flip it on only for its own run.
function testAllowsLoopbackImport(): boolean {
  return process.env.NODE_ENV !== 'production' && process.env.DISCLOUD_TEST_ALLOW_LOOPBACK_FETCH === '1';
}

function validateImportUrl(raw: string): URL {
  let u: URL;
  try { u = new URL(raw); } catch { throw new Error('Đường dẫn nguồn không hợp lệ.'); }
  if (u.username || u.password) throw new Error('Không chấp nhận thông tin đăng nhập trong URL.');
  const host = u.hostname.toLowerCase().replace(/\.$/, '');
  if (host === 'xem20.net' || host.endsWith('.xem20.net') ||
      host === 'downfshare.top' || host.endsWith('.downfshare.top')) {
    throw new Error('Nguồn video này chưa được hỗ trợ trong bản triển khai này.');
  }

  if (testAllowsLoopbackImport() && ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname)
      && ['http:', 'https:'].includes(u.protocol)) return u;
  if (/^\[(?:::|fe[89ab]|ff)/i.test(u.hostname)) throw new Error('Địa chỉ IPv6 bị chặn.');
  return validateExternalUrl(raw);
}

async function importAddress(current: URL): Promise<string> {
  const dns = (await import('node:dns/promises')).default;
  const host = current.hostname.replace(/^\[|\]$/g,'');
  if (testAllowsLoopbackImport() && ['localhost','127.0.0.1','::1'].includes(host)) {
    return host === 'localhost' ? '127.0.0.1' : host;
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  const addrs = await Promise.race([
    dns.lookup(host,{all:true,verbatim:true}),
    new Promise<never>((_,reject)=>{
      timer=setTimeout(()=>reject(Object.assign(new Error(),{code:'ETIMEDOUT'})),8000);
    }),
  ]).catch(e=>{throw new Error('Không phân giải được tên miền nguồn · DNS · '+transportCode(e));})
    .finally(()=>clearTimeout(timer));
  if (!addrs.length) throw new Error('DNS không trả về địa chỉ nguồn.');
  for (const a of addrs) {
    const literal = a.family === 6 ? '['+a.address+']' : a.address;
    validateImportUrl(current.protocol+'//'+literal+'/');
  }
  return addrs[0].address;
}

export async function fetchExternalUrlForImport(
  rawUrl: string,
  maxRedirects = 5
): Promise<{ response: SourceResponse; finalUrl: URL }> {
  let current = validateImportUrl(rawUrl);
  let isTicket = false;
  const budget = {remaining:1};
  for (let hop = 0; ; hop += 1) {
    isTicket ||= current.hostname === 'dl.downfshare.top';
    if (isTicket && current.protocol !== 'https:') throw new Error('DownFshare yêu cầu link HTTPS.');
    const ip = await importAddress(current);
    const source = (isTicket ? 'DownFshare' : 'Máy chủ nguồn') + ' · chặng ' + (hop+1);
    const response = await openPinned(current, ip, budget, source);
    if (response.statusCode && response.statusCode >= 300 && response.statusCode < 400 && response.headers.location) {
      response.destroy(); // redirects never need a body
      if (hop >= maxRedirects) throw new Error('URL chuyển hướng quá nhiều lần.');
      let target: URL;
      try { target = new URL(response.headers.location, current); }
      catch { throw new Error('Địa chỉ chuyển hướng không hợp lệ.'); }
      current = validateImportUrl(target.toString());
      if (isTicket && current.protocol !== 'https:') throw new Error('Từ chối chuyển hướng vé sang HTTP.');
      continue;
    }
    if (!response.statusCode || response.statusCode < 200 || response.statusCode >= 300) {
      const code = response.statusCode || 0;
      // Only recognize known errors. Never put a raw response or ticket in the log.
      let snippet = '';
      if (code === 403) {
        const timer = setTimeout(() => response.destroy(), 3000);
        try {
          for await (const part of response) {
            snippet += Buffer.from(part).subarray(0,16384).toString('utf8');
            if (snippet.length >= 16384) break;
          }
        } catch { /* fall back to status code */ }
        finally { clearTimeout(timer); }
      }
      response.destroy();
      const label = (isTicket ? 'DownFshare' : 'Máy chủ nguồn') +
        (response.fallbackFrom ? ' · HTTP/2 · '+response.fallbackFrom+' → HTTP/1.1 ·' : '');
      if (/download ticket is invalid or expired/i.test(snippet))
        throw new Error(label + ' HTTP 403 — vé tải không hợp lệ hoặc đã hết hạn. Hãy xin vé mới từ nguồn.');
      if (code === 429) throw new Error(label + ' HTTP 429 — nguồn giới hạn số yêu cầu. Vui lòng thử sau.');
      if (code === 403) throw new Error(label + ' HTTP 403 — nguồn từ chối tải. Chưa xác định được nguyên nhân.');
      throw new Error(label + ' trả về lỗi HTTP ' + code + '.');
    }
    const mime = String(response.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
    if (response.statusCode === 206 && !/^bytes 0-([0-9]+)\/([0-9]+)$/.test(response.headers['content-range'] || '')) {
      response.destroy();
      throw new Error('Nguồn trả một phần tệp không xác định.');
    }
    if (response.statusCode === 206) {
      const [end,total] = response.headers['content-range']!.slice(8).split('/').map(Number);
      if (end+1 !== total || Number(response.headers['content-length']) !== total) {
        response.destroy();
        throw new Error('Nguồn chỉ trả một phần tệp. Đã dừng để tránh lưu thiếu dữ liệu.');
      }
    }
    if (((mime === 'text/html' || mime === 'application/xhtml+xml') &&
        (isTicket || !/^attachment/i.test(response.headers['content-disposition'] || ''))) ||
        (isTicket && (mime.startsWith('text/') || mime.includes('json')))) {
      response.destroy();
      throw new Error('Nguồn trả trang web hoặc thông báo lỗi thay vì tệp tải xuống.');
    }
    return { response, finalUrl: current };
  }
}

export function createApiRouter(): express.Router {
  const router = express.Router();
  const db = getDb();
  const defaultUserQuota = (): number => {
    const row = db.prepare("SELECT value FROM system_settings WHERE key = 'default_user_quota_bytes'").get() as { value: string } | undefined;
    const v = row ? Number(row.value) : 50 * 1024 * 1024 * 1024;
    return Number.isFinite(v) && v >= 0 ? Math.round(v) : 50 * 1024 * 1024 * 1024;
  };
  const folderItemCount = db.prepare(
    `SELECT (SELECT COUNT(*) FROM files WHERE owner_id = ? AND parent_folder_id = ? AND deleted_at IS NULL)
          + (SELECT COUNT(*) FROM folders WHERE owner_id = ? AND parent_folder_id = ? AND deleted_at IS NULL) AS n`
  );

  // Referral / VIP program — rewards the REFERRER (the one who invited) each time
  // someone signs up through their referral_code: +10GB quota, +100 pool requests/day,
  // +10 share links, and +3 days of VIP (stacking on top of any VIP already held).
  const REFERRAL_REWARD = {
    quotaBytes: 10 * 1024 * 1024 * 1024,
    poolDailyRequests: 100,
    shareLinks: 10,
    vipDays: 3,
  } as const;
  const grantReferralReward = (dbRef: DatabaseSync, referrerId: string): void => {
    const now = new Date().toISOString();
    const referrer = dbRef
      .prepare('SELECT vip_until FROM users WHERE id = ?')
      .get(referrerId) as { vip_until: string | null } | undefined;
    const base = referrer?.vip_until && new Date(referrer.vip_until).getTime() > Date.now()
      ? new Date(referrer.vip_until).getTime()
      : Date.now();
    const newVipUntil = new Date(base + REFERRAL_REWARD.vipDays * 86_400_000).toISOString();
    dbRef
      .prepare(
        `UPDATE users SET
           bonus_quota_bytes = bonus_quota_bytes + ?,
           bonus_pool_daily_requests = bonus_pool_daily_requests + ?,
           bonus_share_links = bonus_share_links + ?,
           vip_until = ?,
           referral_count = referral_count + 1,
           quota_bytes = quota_bytes + ?,
           updated_at = ?
         WHERE id = ?`
      )
      .run(
        REFERRAL_REWARD.quotaBytes,
        REFERRAL_REWARD.poolDailyRequests,
        REFERRAL_REWARD.shareLinks,
        newVipUntil,
        REFERRAL_REWARD.quotaBytes,
        now,
        referrerId
      );
  };

  // Security & observability middleware (request ID + latency + sanitized access logs)
  router.use((req: AuthedRequest, res: Response, next: NextFunction) => {
    const requestId = crypto.randomUUID();
    req.requestId = requestId;
    res.setHeader('X-Request-Id', requestId);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');

    const startMs = performance.now();
    res.on('finish', () => {
      if (req.path === '/api/v1/health' || req.path === '/api/v1/ready' || !/^\/(api\/|files\/)/.test(req.path)) return;
      const latencyMs = Number((performance.now() - startMs).toFixed(2));
      const bytesSent = Number(res.getHeader('content-length') || 0);
      try {
        db.prepare(
          `INSERT INTO access_logs (id, file_id, user_id, api_key_id, method, path, status_code, latency_ms, bytes_sent, source, request_id, error_reason, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'origin', ?, ?, ?)`
        ).run(
          crypto.randomUUID(),
          (req.params as Record<string, string>)?.id || null,
          req.authUser?.id || null,
          req.authUser?.api_key_id || null,
          req.method,
          req.path.replace(/(\/public\/share\/)[^/]+/g, '$1[redacted]').slice(0, 200),
          res.statusCode,
          latencyMs,
          Number.isFinite(bytesSent) ? bytesSent : 0,
          requestId,
          res.statusCode >= 400 ? (`HTTP ${res.statusCode}`) : null,
          new Date().toISOString()
        );
      } catch {
        // Never break response flow on log write
      }
    });
    next();
  });

  // Optional authentication resolver (Bearer JWT or X-API-Key)
  router.use((req: AuthedRequest, res: Response, next: NextFunction) => {
    const ip = req.ip || req.socket.remoteAddress || 'unknown';

    // Check X-API-Key first
    const apiKeyHeader = req.headers['x-api-key'];
    if (typeof apiKeyHeader === 'string' && apiKeyHeader.trim()) {
      const keyHash = sha256Hex(apiKeyHeader.trim());
      const keyRow = db
        .prepare('SELECT * FROM api_keys WHERE key_hash = ? AND revoked_at IS NULL')
        .get(keyHash) as {
          id: string;
          owner_id: string;
          scopes: string;
          ip_allowlist: string;
          rate_limit_per_min: number;
          expires_at: string | null;
        } | undefined;
      if (!keyRow) {
        res.status(401).json({ error: 'API Key không hợp lệ hoặc đã bị thu hồi.' });
        return;
      }
      if (keyRow.expires_at && new Date(keyRow.expires_at).getTime() < Date.now()) {
        res.status(401).json({ error: 'API Key đã hết hạn.' });
        return;
      }
      if (keyRow.ip_allowlist.trim()) {
        const allowed = keyRow.ip_allowlist.split(',').map((s) => s.trim()).filter(Boolean);
        if (allowed.length > 0 && !allowed.includes(ip)) {
          res.status(403).json({ error: 'Địa chỉ IP không nằm trong danh sách cho phép của API Key.' });
          return;
        }
      }
      const rl = checkRateLimit(`apikey:${keyRow.id}`, keyRow.rate_limit_per_min || 120);
      if (!rl.allowed) {
        res.setHeader('Retry-After', String(rl.retryAfterSec));
        res.status(429).json({
          error: `Vượt quá giới hạn request của API Key. Vui lòng thử lại sau ${rl.retryAfterSec} giây.`,
          retry_after: rl.retryAfterSec,
        });
        return;
      }

      const userRow = db
        .prepare('SELECT id, email, display_name, role, quota_bytes, bandwidth_quota_bytes, is_active FROM users WHERE id = ? AND is_active = 1')
        .get(keyRow.owner_id) as AuthUser | undefined;
      if (!userRow) { res.status(401).json({error:'Tài khoản API Key không hoạt động.'}); return; }
      const scopes = keyRow.scopes.split(',').map((v) => v.trim());
      const isRead = req.method === 'GET' || req.method === 'HEAD' || req.path === '/api/v1/files/batch-download';
      const isFilePath = /^\/api\/v1\/(files|folders)(?:\/|$)/.test(req.path) || /^\/files\//.test(req.path);
      const isUploadPath = /^\/api\/v1\/uploads(?:\/|$)/.test(req.path);
      const allowedScope = isFilePath ? scopes.includes(isRead ? 'files:read' : 'files:write') : isUploadPath && (scopes.includes('uploads:write') || scopes.includes('files:write'));
      if (!allowedScope) { res.status(403).json({error:'API Key không có quyền phù hợp.'}); return; }
      if (userRow) {
        req.authUser = {
          ...userRow,
          api_key_id: keyRow.id,
          api_key_scopes: keyRow.scopes.split(',').map((s) => s.trim()).filter(Boolean),
        };
        db.prepare('UPDATE api_keys SET last_used_at = ?, request_count = request_count + 1 WHERE id = ?').run(
          new Date().toISOString(),
          keyRow.id
        );
      }
      next();
      return;
    }

    // Check Bearer token (or ?token= for media players when explicitly authorized)
    const authHeader = req.headers.authorization;
    let rawToken = '';
    if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
      rawToken = authHeader.slice(7).trim();
    }

    if (rawToken) {
      const payload = verifySessionToken(rawToken);
      if (payload) {
        const userRow = db
          .prepare('SELECT id, email, display_name, role, quota_bytes, bandwidth_quota_bytes, is_active FROM users WHERE id = ? AND is_active = 1')
          .get(payload.sub) as AuthUser | undefined;
        if (userRow) {
          req.authUser = userRow;
        }
      }
    }

    // General IP rate limit (generous for normal UI usage, protects abuse)
    const ipRl = checkRateLimit(`ip:${ip}`, 600);
    if (!ipRl.allowed) {
      res.setHeader('Retry-After', String(ipRl.retryAfterSec));
      res.status(429).json({
        error: `Quá nhiều yêu cầu từ địa chỉ IP của bạn. Thử lại sau ${ipRl.retryAfterSec} giây.`,
        retry_after: ipRl.retryAfterSec,
      });
      return;
    }

    next();
  });

  function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): void {
    if (!req.authUser) {
      res.status(401).json({ error: 'Yêu cầu đăng nhập hoặc API Key hợp lệ.' });
      return;
    }
    next();
  }

  function requireAdmin(req: AuthedRequest, res: Response, next: NextFunction): void {
    if (!req.authUser || req.authUser.api_key_id) {
      res.status(401).json({ error: 'Yêu cầu phiên đăng nhập quản trị.' });
      return;
    }
    if (req.authUser.role !== 'admin') {
      res.status(403).json({ error: 'Chỉ quản trị viên (Admin) mới có quyền truy cập.' });
      return;
    }
    next();
  }

  // ─── Health & OpenAPI ────────────────────────────────────────────

  router.get('/api/v1/health', (_req, res) => {
    res.json({ status: 'ok', service: 'discloud-api', timestamp: new Date().toISOString() });
  });

  router.get('/api/v1/ready', async (_req, res) => {
    try {
      db.prepare('SELECT 1 as ok').get();
      const adapter = getStorageAdapterForProvider(db, 'local-default');
      const health = await adapter.getHealth();
      res.status(health.healthy ? 200 : 503).json({
        ready: health.healthy,
        database: 'ok',
        storage: health,
      });
    } catch (err) {
      res.status(503).json({ ready: false, error: err instanceof Error ? err.message : 'Not ready' });
    }
  });

  router.get('/api/v1/openapi.json', (req, res) => {
    res.json(buildOpenApiSpec(getBaseUrl(req)));
  });

  // ─── Authentication & First-Run Admin Setup ──────────────────────

  router.get('/api/v1/auth/bootstrap-status', (_req, res) => {
    const adminCount = db.prepare("SELECT COUNT(*) as c FROM users WHERE role = 'admin'").get() as { c: number };
    const setting = db
      .prepare("SELECT value FROM system_settings WHERE key = 'allow_public_registration'")
      .get() as { value: string } | undefined;
    res.json({
      needs_admin_setup: adminCount.c === 0,
      allow_registration: (setting?.value ?? 'true') === 'true',
    });
  });

  router.post('/api/v1/auth/setup-admin', (req: AuthedRequest, res) => {
    if (process.env.NODE_ENV === 'production') { res.status(403).json({ error: 'Khởi tạo admin qua biến môi trường bảo mật.' }); return; }
    const adminCount = db.prepare("SELECT COUNT(*) as c FROM users WHERE role = 'admin'").get() as { c: number };
    if (adminCount.c > 0) {
      res.status(409).json({ error: 'Tài khoản quản trị ban đầu đã được thiết lập.' });
      return;
    }
    const { email, password, display_name } = req.body || {};
    const cleanEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';
    const cleanName = typeof display_name === 'string' && display_name.trim() ? display_name.trim().slice(0, 80) : 'Administrator';
    if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      res.status(400).json({ error: 'Email không hợp lệ.' });
      return;
    }
    if (typeof password !== 'string' || password.length < 8) {
      res.status(400).json({ error: 'Mật khẩu quản trị phải dài tối thiểu 8 ký tự.' });
      return;
    }

    const now = new Date().toISOString();
    const userId = crypto.randomUUID();
    db.prepare(
      `INSERT INTO users (id, email, display_name, password_hash, role, quota_bytes, bandwidth_quota_bytes, is_active, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'admin', ?, ?, 1, ?, ?)`
    ).run(userId, cleanEmail, cleanName, hashPassword(password), 0, 500 * 1024 * 1024 * 1024, now, now);

    writeAuditLog(db, {
      actorId: userId,
      actorEmail: cleanEmail,
      action: 'admin.bootstrap',
      resourceType: 'user',
      resourceId: userId,
      requestId: req.requestId,
      ipAddress: req.ip,
      statusCode: 201,
      detail: 'Initial administrator account claimed',
    });

    const token = signSessionToken({ sub: userId, email: cleanEmail, role: 'admin' });
    issueBrowserSession(db, req, res, userId);
    res.status(201).json({
      access_token: token,
      token_type: 'Bearer',
      user: {
        id: userId,
        email: cleanEmail,
        display_name: cleanName,
        role: 'admin',
        quota_bytes: 0,
        bandwidth_quota_bytes: 500 * 1024 * 1024 * 1024,
      },
    });
  });

  router.post('/api/v1/auth/register', (req: AuthedRequest, res) => {
    const setting = db
      .prepare("SELECT value FROM system_settings WHERE key = 'allow_public_registration'")
      .get() as { value: string } | undefined;
    if ((setting?.value ?? 'true') !== 'true') {
      res.status(403).json({ error: 'Đăng ký tài khoản mới đang tạm khóa bởi quản trị viên.' });
      return;
    }
    const { email, password, display_name, referral_code } = req.body || {};
    const cleanEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';
    const cleanName = typeof display_name === 'string' && display_name.trim() ? display_name.trim().slice(0, 80) : cleanEmail.split('@')[0];
    if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      res.status(400).json({ error: 'Email không hợp lệ.' });
      return;
    }
    if (typeof password !== 'string' || password.length < 8) {
      res.status(400).json({ error: 'Mật khẩu phải dài tối thiểu 8 ký tự.' });
      return;
    }
    const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(cleanEmail);
    if (existing) {
      res.status(409).json({ error: 'Email này đã được đăng ký.' });
      return;
    }

    let referrer: { id: string } | undefined;
    const cleanReferralCode = typeof referral_code === 'string' ? referral_code.trim().toUpperCase() : '';
    if (cleanReferralCode) {
      referrer = db.prepare('SELECT id FROM users WHERE referral_code = ?').get(cleanReferralCode) as
        | { id: string }
        | undefined;
    }

    const now = new Date().toISOString();
    const userId = crypto.randomUUID();
    const ownReferralCode = crypto.randomBytes(5).toString('hex').toUpperCase();
    db.prepare(
      `INSERT INTO users (id, email, display_name, password_hash, role, quota_bytes, bandwidth_quota_bytes, is_active, referral_code, referred_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'user', ?, ?, 1, ?, ?, ?, ?)`
    ).run(
      userId,
      cleanEmail,
      cleanName,
      hashPassword(password),
      defaultUserQuota(),
      100 * 1024 * 1024 * 1024,
      ownReferralCode,
      referrer?.id || null,
      now,
      now
    );

    if (referrer) {
      grantReferralReward(db, referrer.id);
      writeAuditLog(db, {
        actorId: userId,
        actorEmail: cleanEmail,
        action: 'referral.redeemed',
        resourceType: 'user',
        resourceId: referrer.id,
        requestId: req.requestId,
        ipAddress: req.ip,
        statusCode: 201,
        detail: `new_user=${userId}`,
      });
    }

    writeAuditLog(db, {
      actorId: userId,
      actorEmail: cleanEmail,
      action: 'auth.register',
      resourceType: 'user',
      resourceId: userId,
      requestId: req.requestId,
      ipAddress: req.ip,
      statusCode: 201,
    });

    const token = signSessionToken({ sub: userId, email: cleanEmail, role: 'user' });
    issueBrowserSession(db, req, res, userId);
    res.status(201).json({
      access_token: token,
      token_type: 'Bearer',
      user: {
        id: userId,
        email: cleanEmail,
        display_name: cleanName,
        role: 'user',
        quota_bytes: defaultUserQuota(),
        bandwidth_quota_bytes: 100 * 1024 * 1024 * 1024,
      },
    });
  });

  router.post('/api/v1/auth/login', (req: AuthedRequest, res) => {
    const { email, password } = req.body || {};
    const cleanEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';
    if (!cleanEmail || typeof password !== 'string' || !password) {
      res.status(400).json({ error: 'Vui lòng nhập đầy đủ email và mật khẩu.' });
      return;
    }

    const row = db
      .prepare('SELECT * FROM users WHERE email = ?')
      .get(cleanEmail) as (AuthUser & { password_hash: string }) | undefined;
    if (!row || !verifyPassword(password, row.password_hash)) {
      writeAuditLog(db, {
        actorEmail: cleanEmail,
        action: 'auth.login_failed',
        resourceType: 'session',
        requestId: req.requestId,
        ipAddress: req.ip,
        statusCode: 401,
        detail: 'Invalid credentials',
      });
      res.status(401).json({ error: 'Email hoặc mật khẩu không chính xác.' });
      return;
    }
    if (!row.is_active) {
      res.status(403).json({ error: 'Tài khoản đã bị vô hiệu hóa.' });
      return;
    }

    const token = signSessionToken({ sub: row.id, email: row.email, role: row.role });
    issueBrowserSession(db, req, res, row.id);
    writeAuditLog(db, {
      actorId: row.id,
      actorEmail: row.email,
      action: 'auth.login',
      resourceType: 'session',
      requestId: req.requestId,
      ipAddress: req.ip,
      statusCode: 200,
    });

    res.json({
      access_token: token,
      token_type: 'Bearer',
      user: {
        id: row.id,
        email: row.email,
        display_name: row.display_name,
        role: row.role,
        quota_bytes: row.quota_bytes,
        bandwidth_quota_bytes: row.bandwidth_quota_bytes,
      },
    });
  });

  router.post('/api/v1/auth/refresh', (req: AuthedRequest, res) => {
    res.setHeader('Cache-Control', 'no-store');
    // Custom header forces a CORS preflight for cross-origin callers; this is itself called by
    // same-origin JS (fetch), never a cross-site subresource/navigation, so SameSite=Lax is no
    // weaker a guard here than Strict was — see the cookie-attribute comment above.
    if (req.headers['x-puchcloud-session'] !== '1') { res.status(400).json({ error: 'Yêu cầu không hợp lệ.' }); return; }
    const raw = readCookie(req, SESSION_COOKIE);
    if (!raw) { res.status(401).json({ error: 'Chưa có phiên đăng nhập.' }); return; }
    const row = db.prepare(
      `SELECT s.id AS session_id, s.expires_at, s.absolute_expires_at, u.id, u.email, u.display_name, u.role, u.quota_bytes, u.bandwidth_quota_bytes
       FROM auth_sessions s JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ? AND s.revoked_at IS NULL AND u.is_active = 1`
    ).get(sha256Hex(raw)) as (AuthUser & { session_id: string; expires_at: string; absolute_expires_at: string }) | undefined;
    const now = Date.now();
    if (!row || new Date(row.expires_at).getTime() < now || new Date(row.absolute_expires_at).getTime() < now) {
      res.append('Set-Cookie', `${SESSION_COOKIE}=; ${sessionCookieAttrs(req, 0)}`);
      res.status(401).json({ error: 'Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.' });
      return;
    }
    const idleUntil = Math.min(now + SESSION_IDLE_MS, new Date(row.absolute_expires_at).getTime());
    db.prepare('UPDATE auth_sessions SET last_used_at = ?, expires_at = ? WHERE id = ?').run(new Date(now).toISOString(), new Date(idleUntil).toISOString(), row.session_id);
    res.append('Set-Cookie', `${SESSION_COOKIE}=${raw}; ${sessionCookieAttrs(req, Math.max(0, Math.floor((idleUntil - now) / 1000)))}`);
    res.json({
      access_token: signSessionToken({ sub: row.id, email: row.email, role: row.role }),
      token_type: 'Bearer',
      user: { id: row.id, email: row.email, display_name: row.display_name, role: row.role, quota_bytes: row.quota_bytes, bandwidth_quota_bytes: row.bandwidth_quota_bytes },
    });
  });

  router.post('/api/v1/auth/logout', (req: AuthedRequest, res) => {
    clearBrowserSession(db, req, res);
    if (req.authUser) {
      writeAuditLog(db, {
        actorId: req.authUser.id,
        actorEmail: req.authUser.email,
        action: 'auth.logout',
        resourceType: 'session',
        requestId: req.requestId,
        ipAddress: req.ip,
      });
    }
    res.json({ ok: true });
  });

  router.get('/api/v1/auth/me', requireAuth, (req: AuthedRequest, res) => {
    const metrics = getUserMonthlyMetrics(db, req.authUser!.id);
    const extra = db
      .prepare(
        'SELECT idle_logout_minutes, referral_code, referral_count, vip_until, bonus_quota_bytes, bonus_pool_daily_requests, bonus_share_links FROM users WHERE id = ?'
      )
      .get(req.authUser!.id) as
      | {
          idle_logout_minutes: number;
          referral_code: string | null;
          referral_count: number;
          vip_until: string | null;
          bonus_quota_bytes: number;
          bonus_pool_daily_requests: number;
          bonus_share_links: number;
        }
      | undefined;
    res.json({
      user: {
        id: req.authUser!.id,
        email: req.authUser!.email,
        display_name: req.authUser!.display_name,
        role: req.authUser!.role,
        quota_bytes: req.authUser!.quota_bytes,
        bandwidth_quota_bytes: req.authUser!.bandwidth_quota_bytes,
        idle_logout_minutes: extra?.idle_logout_minutes ?? 0,
        referral_code: extra?.referral_code ?? null,
        referral_count: extra?.referral_count ?? 0,
        vip_until: extra?.vip_until ?? null,
        is_vip: Boolean(extra?.vip_until && new Date(extra.vip_until).getTime() > Date.now()),
        bonus_quota_bytes: extra?.bonus_quota_bytes ?? 0,
        bonus_pool_daily_requests: extra?.bonus_pool_daily_requests ?? 0,
        bonus_share_links: extra?.bonus_share_links ?? 0,
      },
      metrics,
    });
  });

  router.patch('/api/v1/auth/me', requireAuth, (req: AuthedRequest, res) => {
    const { display_name, current_password, new_password, idle_logout_minutes } = req.body || {};
    const now = new Date().toISOString();

    if (typeof display_name === 'string' && display_name.trim()) {
      db.prepare('UPDATE users SET display_name = ?, updated_at = ? WHERE id = ?').run(
        display_name.trim().slice(0, 80),
        now,
        req.authUser!.id
      );
    }

    if (idle_logout_minutes !== undefined) {
      const allowed = [0, 5, 15, 30, 60];
      const v = Number(idle_logout_minutes);
      if (!allowed.includes(v)) {
        res.status(400).json({ error: 'Giá trị tự động đăng xuất không hợp lệ.' });
        return;
      }
      db.prepare('UPDATE users SET idle_logout_minutes = ?, updated_at = ? WHERE id = ?').run(v, now, req.authUser!.id);
    }

    if (new_password !== undefined) {
      if (typeof new_password !== 'string' || new_password.length < 8) {
        res.status(400).json({ error: 'Mật khẩu mới phải dài tối thiểu 8 ký tự.' });
        return;
      }
      const userRow = db
        .prepare('SELECT password_hash FROM users WHERE id = ?')
        .get(req.authUser!.id) as { password_hash: string };
      if (typeof current_password !== 'string' || !verifyPassword(current_password, userRow.password_hash)) {
        res.status(400).json({ error: 'Mật khẩu hiện tại không đúng.' });
        return;
      }
      db.prepare('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?').run(
        hashPassword(new_password),
        now,
        req.authUser!.id
      );      // Password change signs out every other browser; this browser gets a fresh session.
      db.prepare('UPDATE auth_sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL').run(now, req.authUser!.id);
      if (!req.authUser!.api_key_id) issueBrowserSession(db, req, res, req.authUser!.id);
    }

    const updated = db
      .prepare(
        'SELECT id, email, display_name, role, quota_bytes, bandwidth_quota_bytes, idle_logout_minutes FROM users WHERE id = ?'
      )
      .get(req.authUser!.id);
    res.json({ user: updated });
  });

  // Public-to-logged-in-users leaderboard for the referral program — only names and
  // counts, never emails, since any signed-in user can see this list.
  router.get('/api/v1/referrals/leaderboard', requireAuth, (req: AuthedRequest, res) => {
    const top = db
      .prepare(
        `SELECT display_name, referral_count FROM users
         WHERE referral_count > 0 ORDER BY referral_count DESC, created_at ASC LIMIT 10`
      )
      .all();
    res.json({ leaderboard: top, reward_vip_days: 365 });
  });

  // Per-user storage breakdown by file category, for the Settings page.
  router.get('/api/v1/storage/breakdown', requireAuth, (req: AuthedRequest, res) => {
    const rows = db
      .prepare('SELECT mime_type, display_name, size_bytes FROM files WHERE owner_id = ? AND deleted_at IS NULL')
      .all(req.authUser!.id) as Array<{ mime_type: string; display_name: string; size_bytes: number }>;
    const totals: Record<string, { bytes: number; count: number }> = {};
    for (const f of rows) {
      const cat = classifyFileCategory(f.mime_type || '', f.display_name || '');
      if (!totals[cat]) totals[cat] = { bytes: 0, count: 0 };
      totals[cat].bytes += Number(f.size_bytes) || 0;
      totals[cat].count += 1;
    }
    res.json({
      breakdown: Object.entries(totals)
        .map(([category, v]) => ({ category, bytes: v.bytes, count: v.count }))
        .sort((a, b) => b.bytes - a.bytes),
    });
  });

  // ─── Folders ─────────────────────────────────────────────────────

  router.post('/api/v1/folders', requireAuth, (req: AuthedRequest, res) => {
    const { name, parent_folder_id } = req.body || {};
    const cleanName = sanitizeDisplayName(typeof name === 'string' ? name : '');
    if (!cleanName || cleanName === 'untitled') {
      if (!name || !String(name).trim()) {
        res.status(400).json({ error: 'Tên thư mục không được để trống.' });
        return;
      }
    }

    const parentId = typeof parent_folder_id === 'string' && parent_folder_id ? parent_folder_id : null;
    if (parentId) {
      const parent = db
        .prepare('SELECT id FROM folders WHERE id = ? AND owner_id = ? AND deleted_at IS NULL')
        .get(parentId, req.authUser!.id);
      if (!parent) {
        res.status(404).json({ error: 'Thư mục cha không tồn tại.' });
        return;
      }
      // Enforce safe nesting depth limit (max 25 levels)
      const trail = buildBreadcrumb(db, parentId, req.authUser!.id);
      if (trail.length >= 25) {
        res.status(400).json({ error: 'Đạt giới hạn độ sâu thư mục cho phép (25 cấp).' });
        return;
      }
    }

    const existing = db
      .prepare(
        `SELECT id FROM folders
         WHERE owner_id = ? AND COALESCE(parent_folder_id, '') = COALESCE(?, '') AND lower(name) = lower(?) AND deleted_at IS NULL`
      )
      .get(req.authUser!.id, parentId, cleanName);
    if (existing) {
      res.status(409).json({ error: 'Đã tồn tại thư mục cùng tên trong vị trí này.' });
      return;
    }

    const now = new Date().toISOString();
    const id = crypto.randomUUID();
    db.prepare(
      `INSERT INTO folders (id, owner_id, parent_folder_id, name, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)`
    ).run(id, req.authUser!.id, parentId, cleanName, now, now);

    const folder = db.prepare('SELECT * FROM folders WHERE id = ?').get(id);
    res.status(201).json({ folder });
  });

  router.get('/api/v1/folders/tree', requireAuth, (req: AuthedRequest, res) => {
    const folders = db
      .prepare('SELECT id, parent_folder_id, name FROM folders WHERE owner_id = ? AND deleted_at IS NULL ORDER BY name ASC')
      .all(req.authUser!.id);
    res.json({ folders });
  });

  router.get('/api/v1/folders/:id', requireAuth, (req: AuthedRequest, res) => {
    const folder = db
      .prepare('SELECT * FROM folders WHERE id = ? AND owner_id = ?')
      .get(req.params.id, req.authUser!.id);
    if (!folder) {
      res.status(404).json({ error: 'Không tìm thấy thư mục.' });
      return;
    }
    res.json({
      folder,
      breadcrumbs: buildBreadcrumb(db, String(req.params.id), req.authUser!.id),
    });
  });

  router.patch('/api/v1/folders/:id', requireAuth, (req: AuthedRequest, res) => {
    const folderId = String(req.params.id);
    const folder = db
      .prepare('SELECT * FROM folders WHERE id = ? AND owner_id = ? AND deleted_at IS NULL')
      .get(folderId, req.authUser!.id) as { id: string; parent_folder_id: string | null; name: string } | undefined;
    if (!folder) {
      res.status(404).json({ error: 'Không tìm thấy thư mục.' });
      return;
    }

    const { name, parent_folder_id } = req.body || {};
    let nextName = folder.name;
    let nextParent = folder.parent_folder_id;

    if (typeof name === 'string' && name.trim()) {
      nextName = sanitizeDisplayName(name);
    }

    if (parent_folder_id !== undefined) {
      const targetParent = parent_folder_id ? String(parent_folder_id) : null;
      if (targetParent) {
        if (targetParent === folderId || isDescendantFolder(db, folderId, targetParent)) {
          res.status(400).json({ error: 'Không thể di chuyển thư mục vào chính nó hoặc thư mục con của nó.' });
          return;
        }
        const exists = db
          .prepare('SELECT id FROM folders WHERE id = ? AND owner_id = ? AND deleted_at IS NULL')
          .get(targetParent, req.authUser!.id);
        if (!exists) {
          res.status(404).json({ error: 'Thư mục đích không tồn tại.' });
          return;
        }
      }
      nextParent = targetParent;
    }

    db.prepare('UPDATE folders SET name = ?, parent_folder_id = ?, updated_at = ? WHERE id = ?').run(
      nextName,
      nextParent,
      new Date().toISOString(),
      folderId
    );
    const updated = db.prepare('SELECT * FROM folders WHERE id = ?').get(folderId);
    res.json({ folder: updated });
  });

  router.post('/api/v1/folders/:id/star', requireAuth, (req: AuthedRequest, res) => {
    const folderId = String(req.params.id);
    const existing = db
      .prepare("SELECT 1 FROM starred_items WHERE user_id = ? AND item_type = 'folder' AND item_id = ?")
      .get(req.authUser!.id, folderId);
    if (existing) {
      db.prepare("DELETE FROM starred_items WHERE user_id = ? AND item_type = 'folder' AND item_id = ?").run(
        req.authUser!.id,
        folderId
      );
      res.json({ starred: false });
    } else {
      db.prepare("INSERT OR IGNORE INTO starred_items (user_id, item_type, item_id, created_at) VALUES (?, 'folder', ?, ?)").run(
        req.authUser!.id,
        folderId,
        new Date().toISOString()
      );
      res.json({ starred: true });
    }
  });

  router.delete('/api/v1/folders/:id', requireAuth, (req: AuthedRequest, res) => {
    const folderId = String(req.params.id);
    const permanent = req.query.permanent === 'true';
    const folder = db
      .prepare('SELECT * FROM folders WHERE id = ? AND owner_id = ?')
      .get(folderId, req.authUser!.id) as { id: string; parent_folder_id: string | null } | undefined;
    if (!folder) {
      res.status(404).json({ error: 'Không tìm thấy thư mục.' });
      return;
    }

    if (permanent) {
      // Collect files inside folder to decrement ref counts cleanly
      const subFiles = db
        .prepare('SELECT id, storage_object_id FROM files WHERE parent_folder_id = ? AND owner_id = ?')
        .all(folderId, req.authUser!.id) as Array<{ id: string; storage_object_id: string }>;
      for (const f of subFiles) {
        db.prepare('DELETE FROM files WHERE id = ?').run(f.id);
        decrementAndCleanupStorageObject(db, f.storage_object_id);
      }
      db.prepare('DELETE FROM folders WHERE id = ?').run(folderId);
      res.json({ deleted: true, permanent: true });
      return;
    }

    const now = new Date().toISOString();
    db.prepare(
      'UPDATE folders SET deleted_at = ?, deleted_by = ?, original_parent_id = parent_folder_id, updated_at = ? WHERE id = ?'
    ).run(now, req.authUser!.id, now, folderId);
    res.json({ deleted: true, permanent: false });
  });

  router.post('/api/v1/folders/:id/restore', requireAuth, (req: AuthedRequest, res) => {
    const folderId = String(req.params.id);
    const folder = db
      .prepare('SELECT * FROM folders WHERE id = ? AND owner_id = ? AND deleted_at IS NOT NULL')
      .get(folderId, req.authUser!.id) as { id: string; original_parent_id: string | null } | undefined;
    if (!folder) {
      res.status(404).json({ error: 'Không tìm thấy thư mục trong thùng rác.' });
      return;
    }

    let restoreParent: string | null = null;
    if (folder.original_parent_id) {
      const exists = db
        .prepare('SELECT id FROM folders WHERE id = ? AND owner_id = ? AND deleted_at IS NULL')
        .get(folder.original_parent_id, req.authUser!.id);
      if (exists) restoreParent = folder.original_parent_id;
    }

    db.prepare(
      'UPDATE folders SET deleted_at = NULL, deleted_by = NULL, parent_folder_id = ?, updated_at = ? WHERE id = ?'
    ).run(restoreParent, new Date().toISOString(), folderId);
    res.json({ restored: true, parent_folder_id: restoreParent });
  });

  router.get('/api/v1/folders/:id/download', requireAuth, async (req: AuthedRequest, res) => {
    const folderId = String(req.params.id);
    const folder = db
      .prepare('SELECT id, name FROM folders WHERE id = ? AND owner_id = ? AND deleted_at IS NULL')
      .get(folderId, req.authUser!.id) as { id: string; name: string } | undefined;
    if (!folder) {
      res.status(404).json({ error: 'Không tìm thấy thư mục.' });
      return;
    }

    const entries: Array<{ name: string; data: Buffer }> = [];
    const walk = async (curFolderId: string, prefix: string) => {
      const files = db
        .prepare('SELECT id, display_name, storage_object_id FROM files WHERE parent_folder_id = ? AND owner_id = ? AND deleted_at IS NULL')
        .all(curFolderId, req.authUser!.id) as Array<{ id: string; display_name: string; storage_object_id: string }>;
      for (const f of files) {
        try {
          const data = await readFullFileBytes(db, f.storage_object_id);
          entries.push({ name: `${prefix}${f.display_name}`, data });
        } catch {
          // skip unreadable legacy references
        }
      }
      const subs = db
        .prepare('SELECT id, name FROM folders WHERE parent_folder_id = ? AND owner_id = ? AND deleted_at IS NULL')
        .all(curFolderId, req.authUser!.id) as Array<{ id: string; name: string }>;
      for (const s of subs) {
        await walk(s.id, `${prefix}${s.name}/`);
      }
    };

    await walk(folder.id, `${folder.name}/`);
    const zipBuf = buildZipBuffer(entries);
    recordDailyUsage(db, req.authUser!.id, { downloadBytes: zipBuf.length, downloadCount: 1 });
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(folder.name + '.zip')}`);
    res.setHeader('Content-Length', String(zipBuf.length));
    res.send(zipBuf);
  });

  // ─── Files Listing, Search & Filtering ───────────────────────────

  router.get('/api/v1/files', requireAuth, (req: AuthedRequest, res) => {
    const userId = req.authUser!.id;
    const view = String(req.query.view || 'my_drive');
    const folderId = req.query.folder_id ? String(req.query.folder_id) : null;
    const search = typeof req.query.search === 'string' ? req.query.search.trim().toLowerCase() : '';
    const category = String(req.query.category || 'all');
    const tagId = typeof req.query.tag_id === 'string' ? req.query.tag_id.trim() : '';
    const dateRange = String(req.query.date_range || 'all');
    const sortBy = String(req.query.sort_by || 'name');
    const sortDir = String(req.query.sort_dir || 'asc').toLowerCase() === 'desc' ? 'DESC' : 'ASC';
    const page = Math.max(1, Number.parseInt(String(req.query.page || '1'), 10) || 1);
    const limit = Math.min(200, Math.max(1, Number.parseInt(String(req.query.limit || '100'), 10) || 100));

    let folders: Array<Record<string, unknown>> = [];
    let rawFiles: Array<Record<string, unknown>> = [];

    if (view === 'trash') {
      folders = db
        .prepare(
          `SELECT f.*, u.display_name as owner_name,
            EXISTS(SELECT 1 FROM starred_items s WHERE s.user_id = ? AND s.item_type = 'folder' AND s.item_id = f.id) as is_starred
           FROM folders f JOIN users u ON u.id = f.owner_id
           WHERE f.owner_id = ? AND f.deleted_at IS NOT NULL ORDER BY f.deleted_at DESC`
        )
        .all(userId, userId) as Array<Record<string, unknown>>;
      rawFiles = db
        .prepare(
          `SELECT f.*, u.display_name as owner_name, so.encryption_mode, so.provider_id,
            EXISTS(SELECT 1 FROM starred_items s WHERE s.user_id = ? AND s.item_type = 'file' AND s.item_id = f.id) as is_starred,
            (SELECT COUNT(*) FROM share_links sl WHERE sl.file_id = f.id AND sl.is_active = 1) as active_share_count
           FROM files f JOIN users u ON u.id = f.owner_id JOIN storage_objects so ON so.id = f.storage_object_id
           WHERE f.owner_id = ? AND f.deleted_at IS NOT NULL ORDER BY f.deleted_at DESC`
        )
        .all(userId, userId) as Array<Record<string, unknown>>;
    } else if (view === 'shared_with_me') {
      rawFiles = db
        .prepare(
          `SELECT f.*, u.display_name as owner_name, fp.permission as shared_permission, so.encryption_mode, so.provider_id,
            EXISTS(SELECT 1 FROM starred_items s WHERE s.user_id = ? AND s.item_type = 'file' AND s.item_id = f.id) as is_starred,
            (SELECT COUNT(*) FROM share_links sl WHERE sl.file_id = f.id AND sl.is_active = 1) as active_share_count
           FROM file_permissions fp
           JOIN files f ON f.id = fp.file_id
           JOIN users u ON u.id = f.owner_id
           JOIN storage_objects so ON so.id = f.storage_object_id
           WHERE fp.user_id = ? AND f.deleted_at IS NULL ORDER BY f.updated_at DESC`
        )
        .all(userId, userId) as Array<Record<string, unknown>>;
    } else if (view === 'starred') {
      folders = db
        .prepare(
          `SELECT f.*, u.display_name as owner_name, 1 as is_starred
           FROM folders f JOIN users u ON u.id = f.owner_id
           JOIN starred_items s ON s.item_id = f.id AND s.item_type = 'folder' AND s.user_id = ?
           WHERE f.owner_id = ? AND f.deleted_at IS NULL`
        )
        .all(userId, userId) as Array<Record<string, unknown>>;
      rawFiles = db
        .prepare(
          `SELECT f.*, u.display_name as owner_name, so.encryption_mode, so.provider_id, 1 as is_starred,
            (SELECT COUNT(*) FROM share_links sl WHERE sl.file_id = f.id AND sl.is_active = 1) as active_share_count
           FROM files f JOIN users u ON u.id = f.owner_id JOIN storage_objects so ON so.id = f.storage_object_id
           JOIN starred_items s ON s.item_id = f.id AND s.item_type = 'file' AND s.user_id = ?
           WHERE f.deleted_at IS NULL`
        )
        .all(userId) as Array<Record<string, unknown>>;
    } else if (view === 'recent') {
      rawFiles = db
        .prepare(
          `SELECT f.*, u.display_name as owner_name, so.encryption_mode, so.provider_id,
            EXISTS(SELECT 1 FROM starred_items s WHERE s.user_id = ? AND s.item_type = 'file' AND s.item_id = f.id) as is_starred,
            (SELECT COUNT(*) FROM share_links sl WHERE sl.file_id = f.id AND sl.is_active = 1) as active_share_count
           FROM files f JOIN users u ON u.id = f.owner_id JOIN storage_objects so ON so.id = f.storage_object_id
           WHERE f.owner_id = ? AND f.deleted_at IS NULL ORDER BY f.updated_at DESC LIMIT 60`
        )
        .all(userId, userId) as Array<Record<string, unknown>>;
    } else {
      // my_drive (with global search when search query is provided)
      if (search) {
        folders = db
          .prepare(
            `SELECT f.*, u.display_name as owner_name,
              EXISTS(SELECT 1 FROM starred_items s WHERE s.user_id = ? AND s.item_type = 'folder' AND s.item_id = f.id) as is_starred
             FROM folders f JOIN users u ON u.id = f.owner_id
             WHERE f.owner_id = ? AND f.deleted_at IS NULL AND lower(f.name) LIKE ?`
          )
          .all(userId, userId, `%${search}%`) as Array<Record<string, unknown>>;
        rawFiles = db
          .prepare(
            `SELECT f.*, u.display_name as owner_name, so.encryption_mode, so.provider_id,
              EXISTS(SELECT 1 FROM starred_items s WHERE s.user_id = ? AND s.item_type = 'file' AND s.item_id = f.id) as is_starred,
              (SELECT COUNT(*) FROM share_links sl WHERE sl.file_id = f.id AND sl.is_active = 1) as active_share_count
             FROM files f JOIN users u ON u.id = f.owner_id JOIN storage_objects so ON so.id = f.storage_object_id
             WHERE f.owner_id = ? AND f.deleted_at IS NULL AND (lower(f.display_name) LIKE ? OR lower(f.mime_type) LIKE ?)`
          )
          .all(userId, userId, `%${search}%`, `%${search}%`) as Array<Record<string, unknown>>;
      } else {
        folders = db
          .prepare(
            `SELECT f.*, u.display_name as owner_name,
              EXISTS(SELECT 1 FROM starred_items s WHERE s.user_id = ? AND s.item_type = 'folder' AND s.item_id = f.id) as is_starred
             FROM folders f JOIN users u ON u.id = f.owner_id
             WHERE f.owner_id = ? AND COALESCE(f.parent_folder_id, '') = COALESCE(?, '') AND f.deleted_at IS NULL`
          )
          .all(userId, userId, folderId) as Array<Record<string, unknown>>;
        rawFiles = db
          .prepare(
            `SELECT f.*, u.display_name as owner_name, so.encryption_mode, so.provider_id,
              EXISTS(SELECT 1 FROM starred_items s WHERE s.user_id = ? AND s.item_type = 'file' AND s.item_id = f.id) as is_starred,
              (SELECT COUNT(*) FROM share_links sl WHERE sl.file_id = f.id AND sl.is_active = 1) as active_share_count
             FROM files f JOIN users u ON u.id = f.owner_id JOIN storage_objects so ON so.id = f.storage_object_id
             WHERE f.owner_id = ? AND COALESCE(f.parent_folder_id, '') = COALESCE(?, '') AND f.deleted_at IS NULL`
          )
          .all(userId, userId, folderId) as Array<Record<string, unknown>>;
      }
    }

    // Attach tags to files
    const tagLinks = db
      .prepare(
        `SELECT ft.file_id, t.id, t.name, t.color
         FROM file_tags ft JOIN tags t ON t.id = ft.tag_id WHERE t.owner_id = ?`
      )
      .all(userId) as Array<{ file_id: string; id: string; name: string; color: string }>;
    const tagsByFile = new Map<string, Array<{ id: string; name: string; color: string }>>();
    for (const tl of tagLinks) {
      const list = tagsByFile.get(tl.file_id) || [];
      list.push({ id: tl.id, name: tl.name, color: tl.color });
      tagsByFile.set(tl.file_id, list);
    }

    // Filter files by category, tag, date_range, search
    const nowMs = Date.now();
    let files: Array<Record<string, unknown> & {
      category: ReturnType<typeof classifyFileCategory>;
      is_starred: boolean;
      tags: Array<{ id: string; name: string; color: string }>;
    }> = rawFiles.map((f) => {
      const cat = classifyFileCategory(String(f.mime_type), String(f.display_name));
      const urls = formatFileUrls(req, {
        id: String(f.id),
        current_version_id: f.current_version_id ? String(f.current_version_id) : null,
        display_name: String(f.display_name),
        visibility: String(f.visibility),
      });
      return {
        ...f,
        category: cat,
        is_starred: Boolean(f.is_starred),
        tags: tagsByFile.get(String(f.id)) || [],
        ...urls,
      };
    });

    if (search && view !== 'my_drive') {
      files = files.filter((f) => String(f.display_name).toLowerCase().includes(search));
      folders = folders.filter((f) => String(f.name).toLowerCase().includes(search));
    }
    if (category && category !== 'all') {
      files = files.filter((f) => f.category === category);
      folders = [];
    }
    if (tagId) {
      files = files.filter((f) => f.tags.some((t) => t.id === tagId));
      folders = [];
    }
    if (dateRange !== 'all') {
      const days = dateRange === 'today' ? 1 : dateRange === '7d' ? 7 : dateRange === '30d' ? 30 : 365;
      const cutoff = nowMs - days * 86_400_000;
      files = files.filter((f) => new Date(String(f.updated_at)).getTime() >= cutoff);
    }

    // Sort
    const dirMul = sortDir === 'DESC' ? -1 : 1;
    folders.sort((a, b) => {
      if (sortBy === 'updated_at' || sortBy === 'created_at') {
        return dirMul * String(a[sortBy] || '').localeCompare(String(b[sortBy] || ''));
      }
      return dirMul * String(a.name).localeCompare(String(b.name));
    });
    files.sort((a, b) => {
      if (sortBy === 'size') return dirMul * (Number(a.size_bytes) - Number(b.size_bytes));
      if (sortBy === 'type') return dirMul * String(a.mime_type).localeCompare(String(b.mime_type));
      if (sortBy === 'created_at') return dirMul * String(a.created_at).localeCompare(String(b.created_at));
      if (sortBy === 'updated_at') return dirMul * String(a.updated_at).localeCompare(String(b.updated_at));
      return dirMul * String(a.display_name).localeCompare(String(b.display_name));
    });

    const totalFiles = files.length;
    const pagedFiles = files.slice((page - 1) * limit, page * limit);

    res.json({
      folders: folders.map((f) => {
        const counts = folderItemCount.get(String(f.owner_id), String(f.id), String(f.owner_id), String(f.id)) as { n: number } | undefined;
        return { ...f, is_starred: Boolean(f.is_starred), item_count: counts?.n ?? 0 };
      }),
      files: pagedFiles,
      breadcrumbs: view === 'my_drive' ? buildBreadcrumb(db, folderId, userId) : [],
      pagination: { page, limit, total: totalFiles },
    });
  });

  // ─── Direct Single-Request Upload & Quick File Creation ──────────

  router.post(
    '/api/v1/files',
    requireAuth,
    express.raw({ type: 'application/octet-stream', limit: '50mb' }),
    async (req: AuthedRequest, res) => {
      const userId = req.authUser!.id;
      let filename = '';
      let contentBuf: Buffer;
      let parentFolderId: string | null = null;
      let visibility = 'private';
      let encryptAtRest = false;
      let declaredMime = '';

      if (Buffer.isBuffer(req.body)) {
        filename = sanitizeDisplayName(String(req.headers['x-filename'] || 'upload.bin'));
        parentFolderId = req.headers['x-folder-id'] ? String(req.headers['x-folder-id']) : null;
        visibility = String(req.headers['x-visibility'] || 'private');
        encryptAtRest = String(req.headers['x-encrypt'] || 'false') === 'true';
        declaredMime = String(req.headers['x-mime-type'] || '');
        contentBuf = req.body;
      } else {
        const body = req.body || {};
        filename = sanitizeDisplayName(String(body.filename || body.name || ''));
        if (!filename || !String(body.filename || body.name || '').trim()) {
          res.status(400).json({ error: 'Thiếu tên file.' });
          return;
        }
        parentFolderId = body.parent_folder_id ? String(body.parent_folder_id) : null;
        visibility = ['private', 'public', 'link_only'].includes(body.visibility) ? body.visibility : 'private';
        encryptAtRest = Boolean(body.encrypt);
        declaredMime = typeof body.mime_type === 'string' ? body.mime_type : '';
        if (typeof body.content_base64 === 'string') {
          contentBuf = Buffer.from(body.content_base64, 'base64');
        } else {
          contentBuf = Buffer.from(typeof body.content === 'string' ? body.content : '', 'utf8');
        }
      }

      if (!['private', 'public', 'link_only'].includes(visibility)) {
        visibility = 'private';
      }

      const usedBytes = getUserStorageUsedBytes(db, userId);
      if (exceedsQuota(req.authUser!, usedBytes, contentBuf.length)) {
        res.status(413).json({ error: 'Vượt quá dung lượng lưu trữ (quota) được cấp.' });
        return;
      }

      const userHasPersonalWebhooks = hasActiveUserWebhooks(db, userId);
      const userUsesSharedPool = getUserUseSharedPool(db, userId);
      let provider: { id: string; provider_type: string; chunk_size_bytes: number } | undefined;

      if (userHasPersonalWebhooks) {
        const discordProvId = ensureDiscordStorageProviderRow(db);
        provider = db
          .prepare('SELECT id, provider_type, chunk_size_bytes FROM storage_providers WHERE id = ?')
          .get(discordProvId) as { id: string; provider_type: string; chunk_size_bytes: number } | undefined;
      } else if (!userUsesSharedPool) {
        res.status(400).json({
          error:
            'Bạn đã tắt Hạ tầng lưu trữ chung và chưa có Kênh lưu trữ cá nhân (Webhook) nào hoạt động. Vui lòng bật lại Pool chung hoặc thêm Discord Webhook trong mục Cài đặt.',
        });
        return;
      } else {
        provider = db
          .prepare('SELECT id, provider_type, chunk_size_bytes FROM storage_providers WHERE is_default = 1 AND accept_uploads = 1 LIMIT 1')
          .get() as { id: string; provider_type: string; chunk_size_bytes: number } | undefined;
      }

      if (!provider) {
        res.status(503).json({ error: 'Hiện không có storage provider nào đang nhận upload.' });
        return;
      }

      if (process.env.NODE_ENV === 'production' && provider.provider_type !== 'discord_webhook') { res.status(503).json({error:'Chỉ DisCloud Storage được phép nhận dữ liệu trong production.'}); return; }
      if (provider.provider_type === 'discord_webhook' && !userHasPersonalWebhooks) {
        try {
          validateDiscordPoolReadyForUpload(db);
        } catch (err) {
          res.status(400).json({
            error: err instanceof Error ? err.message : 'Discord Webhook pool chưa sẵn sàng nhận upload.',
          });
          return;
        }
      }

      if (!encryptAtRest && getSettingBoolean(db, 'encrypt_new_uploads_by_default', false)) {
        encryptAtRest = true;
      }

      const finalName = resolveUniqueFilename(db, userId, parentFolderId, filename);
      const mimeType = detectMimeType(contentBuf.subarray(0, 512), finalName, declaredMime);
      const objectKey = `obj/${crypto.randomUUID()}`;
      const now = new Date().toISOString();
      const storageObjectId = crypto.randomUUID();
      const fileId = crypto.randomUUID();
      const versionId = crypto.randomUUID();

      let uploadedSize = contentBuf.length;
      let uploadedChecksum = crypto.createHash('sha256').update(contentBuf).digest('hex');
      let storedEncMode = encryptAtRest ? 'aes-256-gcm' : 'none';
      let storageMetaJson = '{}';

      if (provider.provider_type === 'discord_webhook') {
        const maxChunkBytes = Math.min(24, Math.max(1, getSettingNumber(db, 'discord_max_chunk_mb', 8))) * 1024 * 1024;
        const totalChunks = contentBuf.length === 0 ? 1 : Math.ceil(contentBuf.length / maxChunkBytes);
        const discordChunks: Array<{
          index: number;
          res: Awaited<ReturnType<typeof uploadEncryptedChunkToDiscord>>;
        }> = [];
        try {
          for (let i = 0; i < totalChunks; i += 1) {
            const slice = contentBuf.subarray(i * maxChunkBytes, Math.min(contentBuf.length, (i + 1) * maxChunkBytes));
            const up = await uploadEncryptedChunkToDiscord(db, objectKey, i, slice, { ownerUserId: userId });
            discordChunks.push({ index: i, res: up });
            storedEncMode = up.encryptionMode;
          }
        } catch (err) {
          res.status(502).json({
            error: `Lỗi tải tệp lên Discord Webhook: ${err instanceof Error ? err.message : 'Upload failed'}`,
          });
          return;
        }
        storageMetaJson = JSON.stringify({ chunk_size: maxChunkBytes, total_chunks: discordChunks.length });

        db.prepare(
          `INSERT INTO storage_objects (id, provider_id, object_key, size_bytes, encryption_mode, checksum, status, metadata_json, ref_count, created_at)
           VALUES (?, ?, ?, ?, ?, ?, 'ready', ?, 1, ?)`
        ).run(
          storageObjectId,
          provider.id,
          objectKey,
          uploadedSize,
          storedEncMode,
          uploadedChecksum,
          storageMetaJson,
          now
        );

        for (const ch of discordChunks) {
          db.prepare(
            `INSERT INTO file_chunks (id, storage_object_id, chunk_index, object_key, original_size, encrypted_size, checksum, external_url, metadata_json)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
          ).run(
            crypto.randomUUID(),
            storageObjectId,
            ch.index,
            `${objectKey}/c${ch.index}`,
            ch.res.originalSize,
            ch.res.encryptedSize,
            ch.res.checksum,
            ch.res.attachmentUrl,
            JSON.stringify({
              attachment_id: ch.res.attachmentId,
              message_id: ch.res.messageId,
              channel_id: ch.res.channelId,
              webhook_db_id: ch.res.webhookDbId,
              url_expires_at: ch.res.urlExpiresAt,
              salt_b64: ch.res.saltB64,
              kdf_iterations: ch.res.kdfIterations,
            })
          );
        }
      } else {
        const adapter = getStorageAdapterForProvider(db, provider.id);
        const uploaded = await adapter.upload(objectKey, contentBuf, {
          encrypt: encryptAtRest,
          aad: objectKey,
        });
        uploadedSize = uploaded.sizeBytes;
        uploadedChecksum = uploaded.checksum;

        db.prepare(
          `INSERT INTO storage_objects (id, provider_id, object_key, size_bytes, encryption_mode, checksum, status, metadata_json, ref_count, created_at)
           VALUES (?, ?, ?, ?, ?, ?, 'ready', ?, 1, ?)`
        ).run(
          storageObjectId,
          provider.id,
          objectKey,
          uploadedSize,
          storedEncMode,
          uploadedChecksum,
          storageMetaJson,
          now
        );
      }

      db.prepare(
        `INSERT INTO files (id, owner_id, parent_folder_id, original_filename, display_name, mime_type, size_bytes, sha256, storage_object_id, current_version_id, visibility, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ready', ?, ?)`
      ).run(
        fileId,
        userId,
        parentFolderId,
        filename,
        finalName,
        mimeType,
        uploadedSize,
        uploadedChecksum,
        storageObjectId,
        versionId,
        visibility,
        now,
        now
      );

      db.prepare(
        `INSERT INTO file_versions (id, file_id, version_number, storage_object_id, size_bytes, sha256, mime_type, updated_by, note, created_at)
         VALUES (?, ?, 1, ?, ?, ?, ?, ?, 'Initial version', ?)`
      ).run(versionId, fileId, storageObjectId, uploadedSize, uploadedChecksum, mimeType, userId, now);

      const uploaded = { sizeBytes: uploadedSize, checksum: uploadedChecksum };

      recordDailyUsage(db, userId, { uploadBytes: uploaded.sizeBytes, uploadCount: 1 });
      writeAuditLog(db, {
        actorId: userId,
        actorEmail: req.authUser!.email,
        action: 'file.create',
        resourceType: 'file',
        resourceId: fileId,
        requestId: req.requestId,
        ipAddress: req.ip,
        statusCode: 201,
        detail: `${finalName} (${uploaded.sizeBytes} B)`,
      });

      const urls = formatFileUrls(req, {
        id: fileId,
        current_version_id: versionId,
        display_name: finalName,
        visibility,
      });

      res.status(201).json({
        file_id: fileId,
        filename: finalName,
        mime_type: mimeType,
        size: uploaded.sizeBytes,
        sha256: uploaded.checksum,
        status: 'ready',
        ...urls,
      });
    }
  );

  // ─── Resumable Chunked Upload Endpoints ──────────────────────────

  // The browser must supply a webhook it already knows. Never return a stored webhook URL.
  // Direct personal transport: the owner's own webhook URL is handed back only to the owner's signed-in
  // browser session (never to API keys, never for shared-pool webhooks) so it survives reloads.
  const directCredentialFor = (userId: string, webhookDbId: string) => {
    const verified = directPersonalWebhook(db, userId, webhookDbId);
    return verified ? { webhook_db_id: verified.item.id, url: verified.url } : null;
  };

  router.post('/api/v1/user/direct-upload/activate', requireAuth, (req: AuthedRequest, res) => {
    res.setHeader('Cache-Control','no-store');
    if (req.authUser!.api_key_id) {res.status(403).json({error:'Yêu cầu phiên đăng nhập.'});return;}
    try {
      let webhookDbId = '';
      if (typeof req.body?.webhook_db_id === 'string' && req.body.webhook_db_id) {
        webhookDbId = req.body.webhook_db_id;
      } else {
        const submitted=validateDiscordWebhookUrl(String(req.body?.url||''));
        const own=loadUserWebhooks(db,req.authUser!.id).find(w=>w.webhook_id===submitted.webhookId && w.enabled);
        const verified=own && directPersonalWebhook(db,req.authUser!.id,own.id);
        if (!verified || verified.url!==submitted.url) {res.status(400).json({error:'Webhook phải là kênh cá nhân riêng đã đăng ký, không thuộc Pool chung hoặc tài khoản khác.'});return;}
        webhookDbId = own!.id;
      }
      const credential = directCredentialFor(req.authUser!.id, webhookDbId);
      if (!credential) {res.status(400).json({error:'Webhook phải là kênh cá nhân riêng đã đăng ký, không thuộc Pool chung hoặc tài khoản khác.'});return;}
      db.prepare('INSERT INTO user_direct_upload (user_id, webhook_db_id, updated_at) VALUES (?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET webhook_db_id=excluded.webhook_db_id, updated_at=excluded.updated_at')
        .run(req.authUser!.id, credential.webhook_db_id, new Date().toISOString());
      res.json(credential);
    }catch{res.status(400).json({error:'Webhook cá nhân không hợp lệ.'});}
  });

  router.post('/api/v1/user/direct-upload/credential', requireAuth, (req: AuthedRequest, res) => {
    res.setHeader('Cache-Control','no-store');
    if (req.authUser!.api_key_id) {res.status(403).json({error:'Yêu cầu phiên đăng nhập.'});return;}
    const pref = db.prepare('SELECT webhook_db_id FROM user_direct_upload WHERE user_id = ?').get(req.authUser!.id) as { webhook_db_id: string } | undefined;
    const credential = pref ? directCredentialFor(req.authUser!.id, pref.webhook_db_id) : null;
    if (!credential) {
      if (pref) db.prepare('DELETE FROM user_direct_upload WHERE user_id = ?').run(req.authUser!.id);
      res.json({ enabled: false });
      return;
    }
    res.json({ enabled: true, ...credential });
  });

  router.post('/api/v1/user/direct-upload/deactivate', requireAuth, (req: AuthedRequest, res) => {
    res.setHeader('Cache-Control','no-store');
    db.prepare('DELETE FROM user_direct_upload WHERE user_id = ?').run(req.authUser!.id);
    res.json({ enabled: false });
  });

  router.post('/api/v1/uploads', requireAuth, (req: AuthedRequest, res) => {
    const userId = req.authUser!.id;
    const {
      filename,
      total_size,
      mime_type,
      parent_folder_id,
      chunk_size,
      visibility,
      encrypt,
      conflict_strategy,
      direct_webhook_id,
    } = req.body || {};

    const cleanName = sanitizeDisplayName(String(filename || ''));
    const totalSize = Number(total_size);
    if (!filename || !Number.isSafeInteger(totalSize) || totalSize < 0) {
      res.status(400).json({ error: 'Thông tin file upload không hợp lệ.' });
      return;
    }

    const isAdmin = req.authUser!.role === 'admin';
    const maxUploadSetting = db
      .prepare("SELECT value FROM system_settings WHERE key = 'max_upload_size_bytes'")
      .get() as { value: string } | undefined;
    const maxUpload = Number(maxUploadSetting?.value || 10 * 1024 * 1024 * 1024);
    if (!isAdmin && totalSize > maxUpload) {
      res.status(413).json({ error: 'File vượt quá kích thước tối đa cho phép.' });
      return;
    }

    const usedBytes = getUserStorageUsedBytes(db, userId);
    if (!isAdmin && exceedsQuota(req.authUser!, usedBytes, totalSize)) {
      res.status(413).json({ error: 'Không đủ dung lượng lưu trữ (quota) cho file này.' });
      return;
    }

    const requestedDirect = typeof direct_webhook_id === 'string' && direct_webhook_id.length>0;
    const explicitDirect = requestedDirect && !req.authUser!.api_key_id ? directPersonalWebhook(db,userId,direct_webhook_id) : null;
    if (requestedDirect && !explicitDirect) {res.status(403).json({error:'Webhook trực tiếp phải thuộc riêng tài khoản hiện tại; bật lại chế độ tải qua server nếu cần.'});return;}
    if (parent_folder_id && !db.prepare('SELECT id FROM folders WHERE id=? AND owner_id=? AND deleted_at IS NULL').get(parent_folder_id,userId)) {res.status(403).json({error:'Thư mục không hợp lệ.'});return;}

    const userHasPersonalWebhooks = hasActiveUserWebhooks(db, userId);
    const userUsesSharedPool = getUserUseSharedPool(db, userId);
    let provider: { id: string; provider_type: string; chunk_size_bytes: number } | undefined;

    if (userHasPersonalWebhooks) {
      const discordProvId = ensureDiscordStorageProviderRow(db);
      provider = db
        .prepare('SELECT id, provider_type, chunk_size_bytes FROM storage_providers WHERE id = ?')
        .get(discordProvId) as { id: string; provider_type: string; chunk_size_bytes: number } | undefined;
    } else if (!userUsesSharedPool) {
      res.status(400).json({
        error:
          'Bạn đã tắt Hạ tầng lưu trữ chung và chưa có Kênh lưu trữ cá nhân (Webhook) nào hoạt động. Vui lòng bật lại Pool chung hoặc thêm Discord Webhook trong mục Cài đặt.',
      });
      return;
    } else {
      provider = db
        .prepare('SELECT id, provider_type, chunk_size_bytes FROM storage_providers WHERE is_default = 1 AND accept_uploads = 1 LIMIT 1')
        .get() as { id: string; provider_type: string; chunk_size_bytes: number } | undefined;
    }

    if (!provider) {
      res.status(503).json({ error: 'Không có storage provider nào sẵn sàng nhận upload.' });
      return;
    }

    if (process.env.NODE_ENV === 'production' && provider.provider_type !== 'discord_webhook') { res.status(503).json({error:'Chỉ DisCloud Storage được phép nhận dữ liệu trong production.'}); return; }
    if (provider.provider_type === 'discord_webhook' && !userHasPersonalWebhooks) {
      try {
        validateDiscordPoolReadyForUpload(db);
      } catch (err) {
        res.status(400).json({
          error: err instanceof Error ? err.message : 'Discord Webhook pool chưa sẵn sàng nhận upload.',
        });
        return;
      }
    }

    // Resolve direct browser-to-Discord transport (bypass Hostinger for both Personal Webhooks & Default Shared Pool)
    const canUseDirect = !req.authUser!.api_key_id && provider.provider_type === 'discord_webhook' && req.body?.prefer_direct !== false;
    let directMode: 'direct-personal' | 'direct-pool' | null = null;
    let directTargets: Array<{ id: string; url: string }> = [];
    let maxConcurrency = 4;
    let pacingMs = 0;

    if (canUseDirect) {
      if (explicitDirect) {
        const allPersonal = getDirectPersonalWebhooks(db, userId);
        directTargets = allPersonal.length > 0
          ? allPersonal.map((w) => ({ id: w.id, url: w.url }))
          : [{ id: explicitDirect.item.id, url: explicitDirect.url }];
        directMode = 'direct-personal';
        maxConcurrency = Math.min(8, Math.max(2, directTargets.length * 2));
        pacingMs = 0;
      } else if (userHasPersonalWebhooks) {
        const allPersonal = getDirectPersonalWebhooks(db, userId);
        if (allPersonal.length > 0) {
          directTargets = allPersonal.map((w) => ({ id: w.id, url: w.url }));
          directMode = 'direct-personal';
          maxConcurrency = Math.min(8, Math.max(2, directTargets.length * 2));
          pacingMs = 0;
        }
      } else {
        // Default Shared Pool direct upload (no Hostinger relay!)
        const poolLimits = getSharedPoolMemberLimits(db);
        const poolStats = getSharedPoolDailyStats(db);
        if (!isAdmin) {
          if (poolStats.remaining_today <= 0) {
            res.status(429).json({
              error:
                'Pool chung đã đạt hạn mức request hôm nay. Hãy kết nối một hoặc nhiều Discord Webhook riêng trong Cài đặt để tiếp tục tải lên không giới hạn.',
            });
            return;
          }
          if (poolLimits.member_daily_bytes > 0) {
            const memberUsedToday = getMemberSharedPoolDailyBytes(db, userId);
            if (memberUsedToday + totalSize > poolLimits.member_daily_bytes) {
              const limitGb = (poolLimits.member_daily_bytes / (1024 * 1024 * 1024)).toFixed(2);
              const usedMb = (memberUsedToday / (1024 * 1024)).toFixed(1);
              res.status(429).json({
                error: `Bạn đã chạm hạn mức upload Pool chung hôm nay (${usedMb} MB / ${limitGb} GB). Kết nối thêm Discord Webhook riêng trong mục Cài đặt để chủ động không gian lưu trữ và cộng dồn băng thông tải lên!`,
              });
              return;
            }
          }
        }
        const poolWebhooks = getDirectPoolWebhooks(
          db,
          isAdmin ? Math.max(32, poolLimits.admin_max_concurrency) : Math.max(2, poolLimits.member_max_concurrency * 2)
        );
        if (poolWebhooks.length > 0) {
          directTargets = poolWebhooks.map((w) => ({ id: w.id, url: w.url }));
          directMode = 'direct-pool';
          maxConcurrency = isAdmin
            ? Math.min(poolLimits.admin_max_concurrency, Math.max(6, directTargets.length))
            : poolLimits.member_max_concurrency;
          pacingMs = isAdmin ? 0 : poolLimits.member_pacing_ms;
        }
      }
    }

    const globalDefaultChunk = getSettingNumber(db, 'default_chunk_size_bytes', 8 * 1024 * 1024);
    const discordCapBytes = Math.min(24, Math.max(1, getSettingNumber(db, 'discord_max_chunk_mb', 8))) * 1024 * 1024;
    const desiredChunk = Number(chunk_size || provider.chunk_size_bytes || globalDefaultChunk);
    const maxAllowedChunk = provider.provider_type === 'discord_webhook' ? discordCapBytes : 16 * 1024 * 1024;
    const resolvedChunkSize = Math.floor(Math.min(maxAllowedChunk, directMode ? (10 * 1024 * 1024 - 28) : 20 * 1024 * 1024, Math.max(256 * 1024, Number.isFinite(desiredChunk) ? desiredChunk : globalDefaultChunk)));
    const totalParts = totalSize === 0 ? 1 : Math.ceil(totalSize / resolvedChunkSize);
    const shouldEncrypt =
      encrypt !== undefined
        ? Boolean(encrypt)
        : provider.provider_type === 'discord_webhook' || getSettingBoolean(db, 'encrypt_new_uploads_by_default', false);

    const sessionId = crypto.randomUUID();
    const now = new Date().toISOString();
    const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();

    fs.mkdirSync(safeResolvePath(UPLOADS_ROOT, sessionId), { recursive: true });

    db.prepare(
      `INSERT INTO upload_sessions (
        id, owner_id, parent_folder_id, provider_id, filename, mime_type, total_size,
        chunk_size, total_parts, visibility, encrypt_at_rest, conflict_strategy, status, created_at, updated_at, expires_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?)`
    ).run(
      sessionId,
      userId,
      parent_folder_id || null,
      provider.id,
      cleanName,
      typeof mime_type === 'string' && mime_type ? mime_type : 'application/octet-stream',
      totalSize,
      resolvedChunkSize,
      totalParts,
      ['private', 'public', 'link_only'].includes(visibility) ? visibility : 'private',
      shouldEncrypt ? 1 : 0,
      ['rename', 'overwrite', 'keep_both'].includes(conflict_strategy) ? conflict_strategy : 'rename',
      now,
      now,
      expiresAt
    );

    if (directMode && directTargets.length > 0) {
      const marker = directMode === 'direct-pool' ? `pool:${directTargets[0].id}` : `personal:${directTargets[0].id}`;
      db.prepare('INSERT INTO direct_upload_sessions(session_id,webhook_db_id) VALUES (?,?)').run(sessionId, marker);
      res.setHeader('Cache-Control', 'no-store');
    }
    res.status(201).json({
      ...(directMode && directTargets.length > 0
        ? {
            transport: directMode,
            direct_key: directObjectKey(`obj/${sessionId}`).toString('base64'),
            direct_webhook_id: directTargets[0].id,
            direct_target_count: directTargets.length,
            max_concurrency: maxConcurrency,
            pacing_ms: pacingMs,
          }
        : { transport: 'relay' }),
      upload_id: sessionId,
      filename: cleanName,
      total_size: totalSize,
      chunk_size: resolvedChunkSize,
      total_parts: totalParts,
      uploaded_parts: [],
      expires_at: expiresAt,
    });
  });

  // "Upload from link" — the server itself fetches a direct-download URL and stores it
  // as a new file, going through the exact same resumable-upload session machinery
  // (POST /api/v1/uploads → .../parts/:index → .../complete) as a normal relay upload,
  // via an internal loopback call carrying the caller's own Bearer token. That keeps
  // quota checks, webhook/pool selection, encryption, and file/version bookkeeping
  // identical to any other upload — nothing here duplicates that logic.
  // Runs the actual download + chunked relay-upload for one "upload from URL" job, fully
  // detached from the HTTP request that created it. This is what lets a huge file import
  // survive a reverse-proxy / hosting request timeout: the request that enqueues the job
  // returns in milliseconds, and this function keeps running in the background for as long
  // as the download and the internal relay-upload actually take, updating `url_import_jobs`
  // as it goes so the client can poll for progress.
  async function processUrlImportJob(jobId: string, loopbackAuth: Record<string,string>, source: () => Promise<Download>): Promise<void> {
    const now = () => new Date().toISOString();
    const markJob = (fields: Record<string, string | number | null>) => {
      const keys = Object.keys(fields);
      if (keys.length === 0) return;
      const setSql = keys.map((k) => `${k}=?`).join(', ');
      db.prepare(`UPDATE url_import_jobs SET ${setSql}, updated_at=? WHERE id=?`).run(...keys.map((k) => fields[k]), now(), jobId);
    };

    const job = db.prepare('SELECT * FROM url_import_jobs WHERE id=?').get(jobId) as
      | { id: string; owner_id: string; url: string; display_name: string | null; parent_folder_id: string | null }
      | undefined;
    if (!job) return;

    const owner = db.prepare('SELECT id, role, quota_bytes FROM users WHERE id=?').get(job.owner_id) as
      | { id: string; role: string; quota_bytes: number }
      | undefined;
    if (!owner) { markJob({ status: 'failed', error_message: 'Tài khoản không còn tồn tại.' }); return; }

    const isAdmin = owner.role === 'admin';
    const maxUploadSetting = db.prepare("SELECT value FROM system_settings WHERE key = 'max_upload_size_bytes'").get() as { value: string } | undefined;
    const maxUpload = Number(maxUploadSetting?.value || 10 * 1024 * 1024 * 1024);
    const usedBytes = getUserStorageUsedBytes(db, owner.id);
    const remainingQuota = isAdmin || hasUnlimitedQuota(owner) ? Infinity : Math.max(0, owner.quota_bytes - usedBytes);
    const hardCap = Math.min(isAdmin ? Infinity : maxUpload, remainingQuota);

    const importId = crypto.randomUUID();
    const tempPath = safeResolvePath(UPLOADS_ROOT, 'url-import', `${importId}.bin`);
    const cleanupTemp = () => { fs.promises.unlink(tempPath).catch(() => {}); };

    try {
      markJob({ status: 'downloading' });
      const download = await source();
      if (download.bytes > hardCap) throw new Error('Tệp vượt quota còn lại.');
      if (download.bytes) markJob({total_size: download.bytes});
      let externalResponse: SourceResponse;
      let finalUrl: URL;
      try {
        ({ response: externalResponse, finalUrl } = await fetchExternalUrlForImport(download.url));
      } catch (err) {
        const detail = err instanceof Error ? err.message : 'Không thể tải nội dung từ URL này.';
        markJob({ status: 'failed', error_message: detail });
        try {
          writeAuditLog(db, {
            actorId:owner.id, action:'files.import_source.failed', resourceType:'url_import_job',
            resourceId:jobId, requestId:jobId,
            statusCode:Number(detail.match(/\bHTTP ([45]\d\d)\b/)?.[1] ?? 0), detail,
          });
        } catch { /* keep the original error */ }
        return;
      }

      const declaredLength = Number(externalResponse.headers['content-length']);
      if (Number.isFinite(declaredLength) && declaredLength > 0 && declaredLength > hardCap) {
        externalResponse.destroy();
        markJob({ status: 'failed', error_message: 'Tệp tại URL vượt quá dung lượng tối đa cho phép hoặc quota còn lại.' });
        return;
      }
      if (download.bytes && Number.isFinite(declaredLength) && download.bytes !== declaredLength) {
        externalResponse.destroy();
        throw new Error('Dung lượng do nguồn trả về không khớp vé. Đã dừng trước khi lưu.');
      }
      if (declaredLength > 0 || download.bytes) markJob({ total_size: declaredLength || download.bytes });

      const contentDisposition = String(externalResponse.headers['content-disposition'] || '');
      const cdMatch = /filename\*?=(?:UTF-8''|")?([^";]+)"?/i.exec(contentDisposition);
      const decoded = (s: string) => { try { return decodeURIComponent(s); } catch { return s; } };
      const urlNameGuess = decoded(finalUrl.pathname.split('/').filter(Boolean).pop() || '');
      const rawName = (job.display_name && job.display_name.trim()) || download.name || (cdMatch ? decoded(cdMatch[1]) : '') || urlNameGuess || 'downloaded_file';
      const displayName = sanitizeDisplayName(rawName);
      const declaredMime = String(externalResponse.headers['content-type'] || '').split(';')[0].trim();
      markJob({ display_name: displayName });

      let receivedBytes = 0;
      let firstSample = Buffer.alloc(0);
      let lastProgressWrite = 0;
      try {
        await fs.promises.mkdir(path.dirname(tempPath), { recursive: true, mode: 0o700 });
        const counter = new Transform({
          transform(chunk: Buffer, _encoding, done) {
            receivedBytes += chunk.length;
            if (receivedBytes > hardCap || (download.bytes && receivedBytes > download.bytes)) {
              done(new Error('Tệp vượt quota hoặc lớn hơn kích thước ghi trên vé.'));
              return;
            }
            if (firstSample.length < 512) firstSample = Buffer.concat([firstSample,chunk.subarray(0,512-firstSample.length)]);
            if (Date.now() - lastProgressWrite > 1000) {
              try { markJob({ received_bytes: receivedBytes }); }
              catch { done(new Error('Không cập nhật được tiến độ.')); return; }
              lastProgressWrite = Date.now();
            }
            done(null,chunk);
          }
        });
        await pipeline(externalResponse,counter,fs.createWriteStream(tempPath,{mode:0o600,flags:'wx'}));
      } catch (err) {
        externalResponse.destroy();
        const diskFull = (err as NodeJS.ErrnoException).code === 'ENOSPC';
        throw new Error(diskFull ? 'Máy chủ không đủ dung lượng tạm để nhận tệp.' :
          'Tải nguồn dừng sau ' + receivedBytes + ' byte · ' + externalResponse.protocolLabel + ' · ' +
          (err instanceof Error && /^(Tệp vượt quota|Không cập nhật được tiến độ)/.test(err.message) ? err.message : (h2ResetCode(err) || transportCode(err))));
      }
      if ((Number.isFinite(declaredLength) && declaredLength !== receivedBytes) ||
          (download.bytes && download.bytes !== receivedBytes)) throw new Error('Nguồn trả thiếu dữ liệu. Không lưu tệp dở dang.');
      if ((download.bytes || new URL(download.url).hostname === 'dl.downfshare.top') &&
          /^\s*(?:<!doctype html|<html|<head|<body)/i.test(firstSample.toString('utf8'))) throw new Error('Nguồn trả trang HTML thay cho video.');

      if (receivedBytes === 0) {
        markJob({ status: 'failed', error_message: 'URL không trả về nội dung nào (0 byte).' });
        return;
      }
      markJob({ received_bytes: receivedBytes, total_size: receivedBytes });

      const mimeType = detectMimeType(firstSample, displayName, declaredMime);
      const selfOrigin = `http://127.0.0.1:${Number(process.env.PORT || 3000)}`;

      markJob({ status: 'uploading' });
      const initResp = await fetch(`${selfOrigin}/api/v1/uploads`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...loopbackAuth }, redirect: 'error',
        body: JSON.stringify({
          filename: displayName,
          total_size: receivedBytes,
          mime_type: mimeType,
          parent_folder_id: job.parent_folder_id || null,
          prefer_direct: false,
        }),
      });
      const initJson = (await initResp.json()) as { upload_id?: string; chunk_size?: number; total_parts?: number; error?: string };
      if (!initResp.ok || !initJson.upload_id) {
        markJob({ status: 'failed', error_message: initJson.error || 'Không thể khởi tạo phiên upload.' });
        return;
      }
      const { upload_id: uploadId, chunk_size: chunkSize, total_parts: totalParts } = initJson as { upload_id: string; chunk_size: number; total_parts: number };

      const fd = await fs.promises.open(tempPath, 'r');
      try {
        for (let i = 0; i < totalParts; i += 1) {
          const size = Math.min(chunkSize, receivedBytes - i * chunkSize);
          const buf = Buffer.alloc(size);
          const {bytesRead} = await fd.read(buf, 0, size, i * chunkSize);
          if (bytesRead !== size) throw new Error('Không đọc đủ dữ liệu tệp tạm.');
          markJob({status:'uploading'});
          const partResp = await fetch(`${selfOrigin}/api/v1/uploads/${uploadId}/parts/${i}`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/octet-stream', ...loopbackAuth }, redirect: 'error',
            body: buf,
          });
          if (!partResp.ok) {
            const j = await partResp.json().catch(() => ({}) as { error?: string });
            throw new Error(j.error || `Lỗi tải phần ${i} lên.`);
          }
        }
      } finally {
        await fd.close();
      }

      const completeResp = await fetch(`${selfOrigin}/api/v1/uploads/${uploadId}/complete`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...loopbackAuth }, redirect: 'error',
        body: JSON.stringify({}),
      });
      const completeJson = (await completeResp.json()) as { error?: string; file_id?: string };
      if (!completeResp.ok) {
        markJob({ status: 'failed', error_message: completeJson.error || 'Không thể hoàn tất upload.' });
        return;
      }
      try {
        writeAuditLog(db, {
          actorId: owner.id,
          action: 'files.import_url',
          resourceType: 'file',
          resourceId: String(completeJson.file_id || ''),
          requestId: jobId,
          statusCode: 200,
          detail: `${displayName} (${receivedBytes} B) from ${finalUrl.hostname} · ${externalResponse.fallbackFrom ? externalResponse.fallbackFrom + " → " : ""}${externalResponse.protocolLabel}`,
        });
      } catch { /* diagnostics only */ }
      markJob({ status: 'completed', file_id: completeJson.file_id || null });
    } catch (err) {
      markJob({ status: 'failed', error_message: err instanceof Error ? err.message : 'Lỗi trong quá trình tải lên từ URL.' });
    } finally {
      cleanupTemp();
    }
  }

  router.post('/api/v1/files/from-url', requireAuth, async (req: AuthedRequest, res) => {
    const uid = req.authUser!.id;
    if (req.body?.xem20 != null) {
      res.status(403).json({error:'Chế độ nguồn video bên ngoài chưa được hỗ trợ trong bản triển khai này.'}); return;
    }
    let source: () => Promise<Download>;
    let origin: string;
    const rawUrl = String(req.body?.url || '').trim();
    if (!rawUrl) { res.status(400).json({error:'Thiếu URL cần tải về.'}); return; }
    try {
      const u = validateImportUrl(rawUrl);
      origin = u.origin;
      source = async () => ({url:rawUrl,name:'',bytes:0});
    } catch(err) {
      res.status(400).json({error:err instanceof Error ? err.message : 'URL không hợp lệ.'}); return;
    }
    if (req.body?.parent_folder_id && !db.prepare('SELECT id FROM folders WHERE id=? AND owner_id=? AND deleted_at IS NULL').get(req.body.parent_folder_id, req.authUser!.id)) {
      res.status(403).json({ error: 'Thư mục không hợp lệ.' });
      return;
    }

    const jobId = crypto.randomUUID();
    const displayNameInput = typeof req.body?.display_name === 'string' ? req.body.display_name.trim() : null;
    const nowIso = new Date().toISOString();
    db.prepare(
      `INSERT INTO url_import_jobs (id, owner_id, url, display_name, parent_folder_id, status, received_bytes, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 'pending', 0, ?, ?)`
    ).run(jobId, req.authUser!.id, origin, displayNameInput, req.body?.parent_folder_id || null, nowIso, nowIso);

    res.status(202).json({ job_id: jobId, status: 'pending' });

    // Fire-and-forget: intentionally not awaited so the HTTP response above returns at once,
    // regardless of how long the actual download + upload ends up taking.
    const loopbackAuth: Record<string,string> = req.authUser!.api_key_id
      ? { 'X-API-Key': String(req.headers['x-api-key']) }
      : { Authorization: req.headers.authorization || '' };
    processUrlImportJob(jobId, loopbackAuth, source).catch((err) => {
      try {
        db.prepare('UPDATE url_import_jobs SET status=?, error_message=?, updated_at=? WHERE id=?')
          .run('failed', err instanceof Error ? err.message : 'Lỗi không xác định.', new Date().toISOString(), jobId);
      } catch { /* best-effort */ }
    });
  });

  router.get('/api/v1/files/from-url/:jobId', requireAuth, (req: AuthedRequest, res) => {
    const job = db.prepare('SELECT * FROM url_import_jobs WHERE id=?').get(req.params.jobId) as
      | {
          id: string; owner_id: string; url: string; display_name: string | null; status: string;
          total_size: number | null; received_bytes: number; file_id: string | null; error_message: string | null;
          created_at: string; updated_at: string;
        }
      | undefined;
    if (!job || (job.owner_id !== req.authUser!.id && req.authUser!.role !== 'admin')) {
      res.status(404).json({ error: 'Không tìm thấy tác vụ.' });
      return;
    }
    // A job stuck mid-flight for a long time with no progress update almost certainly means
    // the server process restarted (e.g. a redeploy) while it was running; report it as
    // failed rather than leaving the client polling forever.
    const STALE_MS = 10 * 60 * 1000;
    const isStale = ['pending', 'downloading', 'uploading'].includes(job.status) && Date.now() - new Date(job.updated_at).getTime() > STALE_MS;
    res.json({
      job_id: job.id,
      status: isStale ? 'failed' : job.status,
      display_name: job.display_name,
      total_size: job.total_size,
      received_bytes: job.received_bytes,
      file_id: job.file_id,
      error: isStale ? 'Tác vụ bị gián đoạn (có thể do máy chủ khởi động lại). Vui lòng thử lại.' : job.error_message,
    });
  });

  // Restore active resumable uploads after login or page reload. No keys, tokens or file data returned.
  router.get('/api/v1/uploads', requireAuth, (req: AuthedRequest,res) => {
    res.setHeader('Cache-Control','no-store');
    if(req.authUser!.api_key_id){res.status(403).json({error:'Yêu cầu phiên đăng nhập.'});return;}
    const sessions=db.prepare(`SELECT s.id,s.filename,s.mime_type,s.parent_folder_id,s.visibility,s.encrypt_at_rest,
      s.total_size,s.chunk_size,s.total_parts,s.expires_at,s.updated_at,
      CASE
        WHEN d.session_id IS NULL THEN 'relay'
        WHEN d.webhook_db_id LIKE 'pool:%' THEN 'direct-pool'
        ELSE 'direct-personal'
      END AS transport
      FROM upload_sessions s LEFT JOIN direct_upload_sessions d ON d.session_id=s.id
      WHERE s.owner_id=? AND s.status='active' AND s.expires_at>?
      ORDER BY s.updated_at DESC LIMIT 50`).all(req.authUser!.id,new Date().toISOString()) as Array<{id:string}>;
    const listParts=db.prepare('SELECT part_index,size_bytes FROM upload_parts WHERE session_id=? ORDER BY part_index');
    res.json({uploads:sessions.map(s=>({...s,parts:listParts.all(s.id)}))});
  });

  router.get('/api/v1/uploads/:id', requireAuth, (req: AuthedRequest, res) => {
    const session = db
      .prepare('SELECT * FROM upload_sessions WHERE id = ? AND owner_id = ?')
      .get(req.params.id, req.authUser!.id) as Record<string, unknown> | undefined;
    if (!session) {
      res.status(404).json({ error: 'Không tìm thấy phiên upload.' });
      return;
    }
    const parts = db
      .prepare('SELECT part_index, size_bytes, sha256, uploaded_at FROM upload_parts WHERE session_id = ? ORDER BY part_index ASC')
      .all(req.params.id);
    const direct = db.prepare('SELECT webhook_db_id FROM direct_upload_sessions WHERE session_id=?').get(req.params.id) as {webhook_db_id:string}|undefined;
    const transport = !direct ? 'relay' : direct.webhook_db_id.startsWith('pool:') ? 'direct-pool' : 'direct-personal';
    const rawWebhookId = direct ? direct.webhook_db_id.replace(/^(pool:|personal:)/, '') : undefined;
    res.setHeader('Cache-Control','no-store');
    res.json({ session, uploaded_parts: parts, transport, ...(rawWebhookId ? { direct_webhook_id: rawWebhookId } : {}) });
  });

  router.post('/api/v1/uploads/:id/direct-config', requireAuth, (req: AuthedRequest,res) => {
    res.setHeader('Cache-Control','no-store');
    const sessionId=String(req.params.id);
    const direct=db.prepare("SELECT d.webhook_db_id FROM direct_upload_sessions d JOIN upload_sessions s ON s.id=d.session_id WHERE d.session_id=? AND s.owner_id=? AND s.status='active' AND s.expires_at>?").get(sessionId,req.authUser!.id,new Date().toISOString()) as {webhook_db_id:string}|undefined;
    if (req.authUser!.api_key_id || !direct) { res.status(403).json({ error: 'Không thể tiếp tục phiên tải trực tiếp.' }); return; }
    const isPool = direct.webhook_db_id.startsWith('pool:');
    const isAdmin = req.authUser!.role === 'admin';
    if (isPool) {
      const poolLimits = getSharedPoolMemberLimits(db);
      const targets = getDirectPoolWebhooks(
        db,
        isAdmin ? Math.max(32, poolLimits.admin_max_concurrency) : Math.max(2, poolLimits.member_max_concurrency * 2)
      );
      if (targets.length === 0) { res.status(403).json({ error: 'Pool Discord Webhook hiện không khả dụng.' }); return; }
      res.json({
        transport: 'direct-pool',
        direct_key: directObjectKey(`obj/${sessionId}`).toString('base64'),
        direct_webhook_id: targets[0].id,
        direct_targets: targets.map((w) => ({ id: w.id, url: w.url })),
        max_concurrency: isAdmin
          ? Math.min(poolLimits.admin_max_concurrency, Math.max(6, targets.length))
          : poolLimits.member_max_concurrency,
        pacing_ms: isAdmin ? 0 : poolLimits.member_pacing_ms,
      });
      return;
    }
    const personalTargets = getDirectPersonalWebhooks(db, req.authUser!.id);
    if (personalTargets.length === 0) { res.status(403).json({ error: 'Không tìm thấy webhook cá nhân hoạt động để tiếp tục.' }); return; }
    res.json({
      transport: 'direct-personal',
      direct_key: directObjectKey(`obj/${sessionId}`).toString('base64'),
      direct_webhook_id: personalTargets[0].id,
      direct_targets: personalTargets.map((w) => ({ id: w.id, url: w.url })),
      max_concurrency: Math.min(8, Math.max(2, personalTargets.length * 2)),
      pacing_ms: 0,
    });
  });

  router.post('/api/v1/uploads/:id/direct-parts/:index', requireAuth, async (req: AuthedRequest,res) => {
    res.setHeader('Cache-Control','no-store');
    const sessionId=String(req.params.id), index=Number(req.params.index);
    const session=db.prepare("SELECT s.*,d.webhook_db_id FROM upload_sessions s JOIN direct_upload_sessions d ON d.session_id=s.id WHERE s.id=? AND s.owner_id=? AND s.status='active' AND s.expires_at>?").get(sessionId,req.authUser!.id,new Date().toISOString()) as {total_parts:number;total_size:number;chunk_size:number;webhook_db_id:string}|undefined;
    if(req.authUser!.api_key_id||!session){res.status(403).json({error:'Phiên tải trực tiếp không hợp lệ.'});return;}
    const sha=String(req.body?.sha256||''), messageId=String(req.body?.message_id||'');
    if(!Number.isInteger(index)||index<0||index>=session.total_parts||!(/^[a-f0-9]{64}$/).test(sha)||!(/^\d{15,22}$/).test(messageId)){res.status(400).json({error:'Metadata phần không hợp lệ.'});return;}
    const isPool = session.webhook_db_id.startsWith('pool:');
    const defaultWebhookDbId = session.webhook_db_id.replace(/^(pool:|personal:)/, '');
    const usedWebhookDbId = typeof req.body?.webhook_db_id === 'string' && req.body.webhook_db_id.trim()
      ? req.body.webhook_db_id.trim()
      : defaultWebhookDbId;
    const size=Math.min(session.chunk_size,Math.max(0,session.total_size-index*session.chunk_size));
    const existing=db.prepare('SELECT sha256,part_path FROM upload_parts WHERE session_id=? AND part_index=?').get(sessionId,index) as {sha256:string;part_path:string}|undefined;
    if(existing){if(existing.sha256===sha&&JSON.parse(existing.part_path.slice(8)).messageId===messageId)res.json({part_index:index,size_bytes:size,sha256:sha});else res.status(409).json({error:'Phần đã được xác nhận với dữ liệu khác.'});return;}
    const claimToken=crypto.randomUUID();
    const claim=db.prepare('INSERT INTO upload_part_claims(session_id,part_index,claim_token,expires_ms) VALUES (?,?,?,?) ON CONFLICT(session_id,part_index) DO UPDATE SET claim_token=excluded.claim_token,expires_ms=excluded.expires_ms WHERE upload_part_claims.expires_ms < ?').run(sessionId,index,claimToken,Date.now()+60000,Date.now());
    if(!claim.changes){res.setHeader('Retry-After','2');res.status(429).json({error:'Phần đang được xác nhận.'});return;}
    const started=performance.now();
    try{
      const uploaded=await confirmDirectDiscordPartAny(db,req.authUser!.id,isPool,usedWebhookDbId,sessionId,index,size,sha,messageId);
      if(!db.prepare("SELECT id FROM upload_sessions WHERE id=? AND status='active'").get(sessionId)){res.status(409).json({error:'Phiên tải đã kết thúc.'});return;}
      const now=new Date().toISOString();
      db.prepare('INSERT INTO upload_parts(session_id,part_index,size_bytes,sha256,part_path,uploaded_at) VALUES (?,?,?,?,?,?)').run(sessionId,index,size,sha,'discord:'+JSON.stringify(uploaded),now);
      db.prepare('UPDATE upload_sessions SET updated_at=? WHERE id=?').run(now,sessionId);
      if (isPool) {
        if (req.authUser!.role !== 'admin') {
          incrementMemberSharedPoolDailyBytes(db, req.authUser!.id, size);
        }
      } else {
        db.prepare("UPDATE user_webhooks SET bytes_stored=bytes_stored+?,upload_count=upload_count+1,status='healthy',channel_id=?,updated_at=? WHERE id=? AND user_id=?").run(size,uploaded.channelId,now,usedWebhookDbId,req.authUser!.id);
      }
      res.json({part_index:index,size_bytes:size,sha256:sha});
      try {writeAuditLog(db,{actorId:req.authUser!.id,action:'upload.part',resourceType:'upload_session',resourceId:sessionId,requestId:req.requestId,statusCode:200,detail:JSON.stringify({part:index,bytes:size,transport:isPool?'direct-pool':'direct-personal',receiveMs:0,hashMs:0,encryptMs:0,queueMs:0,discordMs:Math.round(performance.now()-started),stageMs:0,totalMs:Math.round(performance.now()-started),upstreamStatus:200,attempts:1,reason:'direct_metadata_confirmed'})});}catch{}
    }catch(e){const err=e instanceof DiscordUploadError?e:null;if(err?.retryAfterSeconds)res.setHeader('Retry-After',String(err.retryAfterSeconds));res.status(err?.status||502).json({error:err?.message||'Xác nhận Discord chưa thành công.'});}
    finally{db.prepare('DELETE FROM upload_part_claims WHERE session_id=? AND part_index=? AND claim_token=?').run(sessionId,index,claimToken);}
  });

  router.put(
    '/api/v1/uploads/:id/parts/:index',
    requireAuth,
    (req: AuthedRequest, _res: Response, next: NextFunction) => { req.uploadStartedAt = performance.now(); next(); },
    express.raw({ type: '*/*', limit: '20mb' }),
    async (req: AuthedRequest, res) => {
      const sessionId = String(req.params.id);
      const partIndex = Number.parseInt(String(req.params.index), 10);
      const session = db
        .prepare("SELECT * FROM upload_sessions WHERE id = ? AND owner_id = ? AND status = 'active'")
        .get(sessionId, req.authUser!.id) as
        | { id: string; provider_id: string; total_parts: number; chunk_size: number; total_size: number; expires_at: string }
        | undefined;
      if (!session) {
        res.status(404).json({ error: 'Phiên upload không tồn tại hoặc đã kết thúc.' });
        return;
      }
      if (!Number.isInteger(partIndex) || partIndex < 0 || partIndex >= session.total_parts) {
        res.status(400).json({ error: 'Chỉ số phần upload (part index) không hợp lệ.' });
        return;
      }

      if(db.prepare('SELECT 1 FROM direct_upload_sessions WHERE session_id=?').get(sessionId)){res.status(409).json({error:'Phiên trực tiếp không thể nhận dữ liệu qua server.'});return;}

      const buf = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
      const requiredSize = Math.min(session.chunk_size, Math.max(0,session.total_size-partIndex*session.chunk_size));
      if (!Buffer.isBuffer(req.body) || buf.length !== requiredSize || new Date(session.expires_at).getTime() < Date.now()) { res.status(400).json({error:'Kích thước hoặc thời hạn upload part không hợp lệ.'}); return; }
      const partStarted = req.uploadStartedAt ?? performance.now();
      const hashStart = performance.now();
      const receiveMs = hashStart - partStarted;
      const checksum = sha256Hex(buf);
      const hashMs = performance.now() - hashStart;
      const timing: UploadChunkTiming = {encryptMs:0,queueMs:0,discordMs:0,upstreamStatus:0,attempts:0};
      let stageMs = 0;
      const logPart = (status: number, reason: string) => {
        const totalMs = performance.now() - partStarted;
        const round = (n: number) => Math.round(n);
        const detail = {part:partIndex,bytes:buf.length,receiveMs:round(receiveMs),hashMs:round(hashMs),encryptMs:round(timing.encryptMs),queueMs:round(timing.queueMs),discordMs:round(timing.discordMs),stageMs:round(stageMs),totalMs:round(totalMs),upstreamStatus:timing.upstreamStatus,attempts:timing.attempts,reason};
        res.setHeader('Server-Timing', `receive;dur=${detail.receiveMs}, hash;dur=${detail.hashMs}, encrypt;dur=${detail.encryptMs}, queue;dur=${detail.queueMs}, discord;dur=${detail.discordMs}, staging;dur=${detail.stageMs}`);
        try { writeAuditLog(db,{actorId:req.authUser!.id,action:'upload.part',resourceType:'upload_session',resourceId:sessionId,requestId:req.requestId,statusCode:status,detail:JSON.stringify(detail)}); } catch { /* Diagnostics must not interrupt writes. */ }
      };
      const priorPart = db.prepare('SELECT size_bytes,sha256 FROM upload_parts WHERE session_id=? AND part_index=?').get(sessionId,partIndex) as {size_bytes:number;sha256:string}|undefined;
      if (priorPart) {
        if (priorPart.size_bytes === buf.length && priorPart.sha256===checksum) { logPart(200,'already_recorded'); res.json({part_index:partIndex,size_bytes:buf.length,sha256:checksum}); }
        else res.status(409).json({error:'Part đã tồn tại; cần tạo phiên upload mới khi nội dung thay đổi.'});
        return;
      }
      const expectedPartSha = req.headers['x-part-sha256'];
      if (typeof expectedPartSha === 'string' && expectedPartSha && expectedPartSha !== checksum) {
        res.status(400).json({ error: 'Checksum SHA-256 của phần upload không khớp.' });
        return;
      }

      // Multiple lsnode workers may handle the same resumed part. Claim it in SQLite before contacting Discord.
      const claimToken = crypto.randomUUID();
      const claim = db.prepare(`INSERT INTO upload_part_claims(session_id,part_index,claim_token,expires_ms) VALUES (?,?,?,?) ON CONFLICT(session_id,part_index) DO UPDATE SET claim_token=excluded.claim_token,expires_ms=excluded.expires_ms WHERE upload_part_claims.expires_ms < ?`).run(sessionId,partIndex,claimToken,Date.now()+300_000,Date.now());
      if (!claim.changes) { logPart(409,'part_in_progress'); res.status(409).json({error:'Phần này đang được xử lý trên máy chủ. Hãy đợi rồi tiếp tục phiên upload.'});return; }
      try {
        const existing = db.prepare('SELECT size_bytes,sha256 FROM upload_parts WHERE session_id=? AND part_index=?').get(sessionId,partIndex) as {size_bytes:number;sha256:string}|undefined;
        if(existing){if(existing.size_bytes===buf.length&&existing.sha256===checksum){logPart(200,'already_recorded');res.json({part_index:partIndex,size_bytes:buf.length,sha256:checksum});}else res.status(409).json({error:'Part đã tồn tại với nội dung khác.'});return;}
      const providerRow = db
        .prepare('SELECT id, provider_type FROM storage_providers WHERE id = ?')
        .get(session.provider_id) as { id: string; provider_type: string } | undefined;

      let partPath: string;
      if (providerRow?.provider_type === 'discord_webhook') {
        try {
          const objectKey = `obj/${sessionId}`;
          const uploadedChunk = await uploadEncryptedChunkToDiscord(db, objectKey, partIndex, buf, {
            ownerUserId: req.authUser!.id, checksum, timing,
          });
          const stageStart = performance.now();
          // Keep a temporary authenticated encrypted copy solely to compute the exact whole-file SHA-256 at completion.
          const staged = safeResolvePath(UPLOADS_ROOT,sessionId,'verify_'+partIndex);
          await fs.promises.mkdir(path.dirname(staged),{recursive:true,mode:0o700});
          await fs.promises.writeFile(staged,encryptServerBytes(buf,'verify:'+sessionId+':'+partIndex),{mode:0o600});
          stageMs = performance.now() - stageStart;
          partPath =
            'discord:' +
            JSON.stringify({
              ...uploadedChunk,
              // no plaintext fragment in database metadata
            });
        } catch (err) {
          const status = err instanceof DiscordUploadError ? err.status : 502;
          const retryAfter = err instanceof DiscordUploadError ? err.retryAfterSeconds : 0;
          if (retryAfter > 0) res.setHeader('Retry-After', String(retryAfter));
          logPart(status,status===429?'rate_limited':status===504?'discord_timeout':'upstream_or_stage_error');
          res.status(status).json({error: err instanceof DiscordUploadError ? err.message : 'Lỗi xử lý phần upload. Hãy tiếp tục phiên để kiểm tra phần đã lưu.'});
          return;
        }
      } else {
        partPath = safeResolvePath(UPLOADS_ROOT, sessionId, `part_${partIndex}`);
        await fs.promises.mkdir(path.dirname(partPath), { recursive: true });
        await fs.promises.writeFile(partPath, buf);
      }

      const now = new Date().toISOString();
      db.prepare(
        `INSERT INTO upload_parts (session_id, part_index, size_bytes, sha256, part_path, uploaded_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(session_id, part_index) DO UPDATE SET
           size_bytes = excluded.size_bytes,
           sha256 = excluded.sha256,
           part_path = excluded.part_path,
           uploaded_at = excluded.uploaded_at`
      ).run(sessionId, partIndex, buf.length, checksum, partPath, now);
      db.prepare('UPDATE upload_sessions SET updated_at = ? WHERE id = ?').run(now, sessionId);

      logPart(200,'confirmed');
      res.json({ part_index: partIndex, size_bytes: buf.length, sha256: checksum });
      } finally {
        try {db.prepare('DELETE FROM upload_part_claims WHERE session_id=? AND part_index=? AND claim_token=?').run(sessionId,partIndex,claimToken);} catch { /* An expired claim can be recovered safely. */ }
      }
    }
  );

  router.post('/api/v1/uploads/:id/complete', requireAuth, async (req: AuthedRequest, res) => {
    const finalizeStart = performance.now();
    const sessionId = String(req.params.id);
    const session = db
      .prepare("SELECT * FROM upload_sessions WHERE id = ? AND owner_id = ? AND status = 'active'")
      .get(sessionId, req.authUser!.id) as {
        id: string;
        owner_id: string;
        parent_folder_id: string | null;
        provider_id: string;
        filename: string;
        mime_type: string;
        total_size: number;
        chunk_size: number;
        total_parts: number;
        visibility: string;
        encrypt_at_rest: number;
        conflict_strategy: string;
      } | undefined;
    if (!session) {
      res.status(404).json({ error: 'Phiên upload không tồn tại hoặc đã hoàn tất.' });
      return;
    }

    const direct = db.prepare('SELECT webhook_db_id FROM direct_upload_sessions WHERE session_id=?').get(sessionId);
    if (direct && !db.prepare('SELECT 1 FROM upload_sessions WHERE id=? AND expires_at>?').get(sessionId,new Date().toISOString())){res.status(400).json({error:'Phiên upload đã hết hạn.'});return;}
    if (direct && req.authUser!.api_key_id) {res.status(403).json({error:'Yêu cầu phiên đăng nhập.'});return;}
    const reportedSha = String(req.body?.sha256 || '').toLowerCase();
    if(direct && !/^[a-f0-9]{64}$/.test(reportedSha)){res.status(400).json({error:'Thiếu SHA-256 toàn tệp.'});return;}
    if(direct && exceedsQuota(req.authUser!,getUserStorageUsedBytes(db,session.owner_id),session.total_size)){res.status(413).json({error:'Không đủ dung lượng.'});return;}

    const parts = db
      .prepare('SELECT * FROM upload_parts WHERE session_id = ? ORDER BY part_index ASC')
      .all(sessionId) as Array<{ part_index: number; size_bytes: number; sha256: string; part_path: string }>;

    if (parts.length !== session.total_parts) {
      res.status(400).json({
        error: `Thiếu phần dữ liệu: đã nhận ${parts.length}/${session.total_parts} phần.`,
        uploaded_parts: parts.map((p) => p.part_index),
      });
      return;
    }

    const providerRow = db
      .prepare('SELECT id, provider_type FROM storage_providers WHERE id = ?')
      .get(session.provider_id) as { id: string; provider_type: string } | undefined;
    const isDiscordProvider = providerRow?.provider_type === 'discord_webhook';
    const adapter = getStorageAdapterForProvider(db, session.provider_id);
    const objectKey = isDiscordProvider ? `obj/${sessionId}` : `obj/${crypto.randomUUID()}`;
    const storageObjectId = crypto.randomUUID();
    const overallHasher = crypto.createHash('sha256');
    let firstChunkSample: Buffer | null = null;
    let totalBytes = 0;
    const encryptAtRest = Boolean(session.encrypt_at_rest) || isDiscordProvider;
    const useChunkedStorage = session.total_parts > 1 || encryptAtRest || isDiscordProvider;
    let resolvedEncryptionMode = encryptAtRest ? 'aes-256-gcm' : 'none';
    const chunkRows: Array<{
      index: number;
      key: string;
      origSize: number;
      encSize: number;
      sha: string;
      externalUrl?: string | null;
      metadataJson?: string;
    }> = [];

    try {
      if (isDiscordProvider) {
        for (const p of parts) {
          const chunkObjKey = `${objectKey}/c${p.part_index}`;
          if (p.part_path.startsWith('discord:')) {
            const uploadedChunk = JSON.parse(p.part_path.slice('discord:'.length)) as {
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
              firstSampleB64?: string;
            };
            if(direct){
              if(uploadedChunk.encryptionMode!=='puchcloud-direct-aes-256-gcm'||p.sha256!==uploadedChunk.checksum||p.size_bytes!==uploadedChunk.originalSize||uploadedChunk.encryptedSize!==p.size_bytes+28)throw new Error('Metadata tải trực tiếp không khớp.');
            }else{
              const staged = await fs.promises.readFile(safeResolvePath(UPLOADS_ROOT,sessionId,'verify_'+p.part_index));
              const original = decryptServerBytes(staged,'verify:'+sessionId+':'+p.part_index);
              if (original.length !== uploadedChunk.originalSize || sha256Hex(original)!==p.sha256 || p.sha256!==uploadedChunk.checksum) throw new Error('Dữ liệu part hoặc checksum không hợp lệ.');
              if (p.part_index===0) firstChunkSample=original.subarray(0,512);
              overallHasher.update(original);
            }
            totalBytes += uploadedChunk.originalSize;
            resolvedEncryptionMode = uploadedChunk.encryptionMode;
            chunkRows.push({
              index: p.part_index,
              key: chunkObjKey,
              origSize: uploadedChunk.originalSize,
              encSize: uploadedChunk.encryptedSize,
              sha: uploadedChunk.checksum,
              externalUrl: uploadedChunk.attachmentUrl,
              metadataJson: JSON.stringify({
                attachment_id: uploadedChunk.attachmentId,
                message_id: uploadedChunk.messageId,
                channel_id: uploadedChunk.channelId,
                webhook_db_id: uploadedChunk.webhookDbId,
                url_expires_at: uploadedChunk.urlExpiresAt,
                salt_b64: uploadedChunk.saltB64,
                kdf_iterations: uploadedChunk.kdfIterations,
              }),
            });
          } else {
            const partData = await fs.promises.readFile(p.part_path);
            if (p.part_index === 0) firstChunkSample = partData.subarray(0, 512);
            overallHasher.update(partData);
            totalBytes += partData.length;
            const uploadedChunk = await uploadEncryptedChunkToDiscord(db, objectKey, p.part_index, partData, {
              ownerUserId: session.owner_id,
            });
            resolvedEncryptionMode = uploadedChunk.encryptionMode;
            chunkRows.push({
              index: p.part_index,
              key: chunkObjKey,
              origSize: uploadedChunk.originalSize,
              encSize: uploadedChunk.encryptedSize,
              sha: uploadedChunk.checksum,
              externalUrl: uploadedChunk.attachmentUrl,
              metadataJson: JSON.stringify({
                attachment_id: uploadedChunk.attachmentId,
                message_id: uploadedChunk.messageId,
                channel_id: uploadedChunk.channelId,
                webhook_db_id: uploadedChunk.webhookDbId,
                url_expires_at: uploadedChunk.urlExpiresAt,
                salt_b64: uploadedChunk.saltB64,
                kdf_iterations: uploadedChunk.kdfIterations,
              }),
            });
          }
        }
      } else if (useChunkedStorage) {
        for (const p of parts) {
          const partData = await fs.promises.readFile(p.part_path);
          if (p.part_index === 0) firstChunkSample = partData.subarray(0, 512);
          overallHasher.update(partData);
          totalBytes += partData.length;
          const chunkObjKey = `${objectKey}/c${p.part_index}`;
          const uploadedChunk = await adapter.upload(chunkObjKey, partData, {
            encrypt: encryptAtRest,
            aad: `${objectKey}:${p.part_index}`,
          });
          chunkRows.push({
            index: p.part_index,
            key: chunkObjKey,
            origSize: partData.length,
            encSize: encryptAtRest ? partData.length + 28 : partData.length,
            sha: uploadedChunk.checksum,
          });
        }
      } else {
        const partData = await fs.promises.readFile(parts[0].part_path);
        firstChunkSample = partData.subarray(0, 512);
        overallHasher.update(partData);
        totalBytes = partData.length;
        await adapter.upload(objectKey, partData, { encrypt: false });
      }
    } catch (err) {
      res.status(500).json({ error: `Lỗi lưu trữ file: ${err instanceof Error ? err.message : 'Unknown error'}` });
      return;
    }

    const expectedSha256 = typeof req.body?.sha256 === 'string' ? req.body.sha256.trim().toLowerCase() : '';
    const actualSha256 = direct ? reportedSha : overallHasher.digest('hex');
    if (totalBytes!==session.total_size) {res.status(400).json({error:'Tổng kích thước file không khớp.'});return;}
    if (expectedSha256 && expectedSha256 !== actualSha256) {
      res.status(400).json({ error: 'Kiểm tra toàn vẹn SHA-256 thất bại.' });
      return;
    }

    const now = new Date().toISOString();
    const detectedMime = detectMimeType(firstChunkSample, session.filename, direct ? undefined : session.mime_type);

    let fileId: string;
    let finalName = session.filename;
    const versionId = crypto.randomUUID();
    try {
      db.exec('BEGIN IMMEDIATE');
      if(!db.prepare("SELECT 1 FROM upload_sessions WHERE id=? AND status='active'").get(sessionId)){db.exec('ROLLBACK');res.status(409).json({error:'Phiên upload đã hoàn tất hoặc hủy.'});return;}
      if(direct && exceedsQuota(req.authUser!,getUserStorageUsedBytes(db,session.owner_id),totalBytes)){db.exec('ROLLBACK');res.status(413).json({error:'Không đủ dung lượng.'});return;}
    db.prepare(
      `INSERT INTO storage_objects (id, provider_id, object_key, size_bytes, encryption_mode, checksum, status, metadata_json, ref_count, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 'ready', ?, 1, ?)`
    ).run(
      storageObjectId,
      session.provider_id,
      objectKey,
      totalBytes,
      resolvedEncryptionMode,
      actualSha256,
      JSON.stringify({ chunk_size: session.chunk_size, total_chunks: chunkRows.length, ...(direct ? {transport:"direct-personal",checksum_source:"client",verification:"metadata-confirmed; chunk hash and AES-GCM verified on read"}:{}) }),
      now
    );

    for (const cr of chunkRows) {
      db.prepare(
        `INSERT INTO file_chunks (id, storage_object_id, chunk_index, object_key, original_size, encrypted_size, checksum, external_url, metadata_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        crypto.randomUUID(),
        storageObjectId,
        cr.index,
        cr.key,
        cr.origSize,
        cr.encSize,
        cr.sha,
        cr.externalUrl || null,
        cr.metadataJson || '{}'
      );
    }

    // Handle duplicate filename strategy

    const duplicate = db
      .prepare(
        `SELECT id, display_name FROM files
         WHERE owner_id = ? AND COALESCE(parent_folder_id, '') = COALESCE(?, '') AND lower(display_name) = lower(?) AND deleted_at IS NULL`
      )
      .get(session.owner_id, session.parent_folder_id, session.filename) as { id: string; display_name: string } | undefined;

    if (duplicate && session.conflict_strategy === 'overwrite') {
      fileId = duplicate.id;
      const verRow = db
        .prepare('SELECT COALESCE(MAX(version_number), 0) as max_v FROM file_versions WHERE file_id = ?')
        .get(fileId) as { max_v: number };
      db.prepare(
        `UPDATE files SET storage_object_id = ?, current_version_id = ?, size_bytes = ?, sha256 = ?, mime_type = ?, updated_at = ?
         WHERE id = ?`
      ).run(storageObjectId, versionId, totalBytes, actualSha256, detectedMime, now, fileId);
      db.prepare(
        `INSERT INTO file_versions (id, file_id, version_number, storage_object_id, size_bytes, sha256, mime_type, updated_by, note, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'Uploaded new version', ?)`
      ).run(versionId, fileId, verRow.max_v + 1, storageObjectId, totalBytes, actualSha256, detectedMime, session.owner_id, now);
    } else {
      fileId = crypto.randomUUID();
      if (duplicate) {
        finalName = resolveUniqueFilename(db, session.owner_id, session.parent_folder_id, session.filename);
      }
      db.prepare(
        `INSERT INTO files (id, owner_id, parent_folder_id, original_filename, display_name, mime_type, size_bytes, sha256, storage_object_id, current_version_id, visibility, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ready', ?, ?)`
      ).run(
        fileId,
        session.owner_id,
        session.parent_folder_id,
        session.filename,
        finalName,
        detectedMime,
        totalBytes,
        actualSha256,
        storageObjectId,
        versionId,
        session.visibility,
        now,
        now
      );
      db.prepare(
        `INSERT INTO file_versions (id, file_id, version_number, storage_object_id, size_bytes, sha256, mime_type, updated_by, note, created_at)
         VALUES (?, ?, 1, ?, ?, ?, ?, ?, 'Initial upload', ?)`
      ).run(versionId, fileId, storageObjectId, totalBytes, actualSha256, detectedMime, session.owner_id, now);
    }

    db.prepare("UPDATE upload_sessions SET status = 'completed', file_id = ?, updated_at = ? WHERE id = ?").run(
      fileId,
      now,
      sessionId
    );
      db.exec('COMMIT');
    } catch {
      try{db.exec('ROLLBACK');}catch{}
      res.status(500).json({error:'Không thể hoàn tất giao dịch metadata. Hãy tiếp tục phiên upload.'});return;
    }
    // Cleanup temporary upload directory
    const sessionDir = safeResolvePath(UPLOADS_ROOT, sessionId);
    void fs.promises.rm(sessionDir, { recursive: true, force: true }).catch(() => {});

    recordDailyUsage(db, session.owner_id, { uploadBytes: totalBytes, uploadCount: 1 });
    writeAuditLog(db, {
      actorId: session.owner_id,
      actorEmail: req.authUser!.email,
      action: 'upload.complete',
      resourceType: 'file',
      resourceId: fileId,
      requestId: req.requestId,
      ipAddress: req.ip,
      statusCode: 201,
      detail: `${finalName} (${totalBytes} B, ${session.total_parts} parts, finalize ${Math.round(performance.now()-finalizeStart)} ms)`,
    });

    const urls = formatFileUrls(req, {
      id: fileId,
      current_version_id: versionId,
      display_name: finalName,
      visibility: session.visibility,
    });

    res.status(201).json({
      file_id: fileId,
      filename: finalName,
      mime_type: detectedMime,
      size: totalBytes,
      sha256: actualSha256,
      status: 'ready',
      ...urls,
    });
  });

  router.delete('/api/v1/uploads/:id', requireAuth, async (req: AuthedRequest, res) => {
    const sessionId = String(req.params.id);
    const session = db
      .prepare('SELECT id FROM upload_sessions WHERE id = ? AND owner_id = ?')
      .get(sessionId, req.authUser!.id);
    if (!session) {
      res.status(404).json({ error: 'Không tìm thấy phiên upload.' });
      return;
    }
    db.prepare("UPDATE upload_sessions SET status = 'aborted', updated_at = ? WHERE id = ? AND status='active'").run(
      new Date().toISOString(),
      sessionId
    );
    const sessionDir = safeResolvePath(UPLOADS_ROOT, sessionId);
    await fs.promises.rm(sessionDir, { recursive: true, force: true }).catch(() => {});
    res.json({ aborted: true });
  });

  // ─── Single File Operations, Versions, Copy, Star, Tags ──────────

  router.get('/api/v1/files/:id', requireAuth, (req: AuthedRequest, res) => {
    const file = db
      .prepare(
        `SELECT f.*, u.display_name as owner_name, u.email as owner_email, so.encryption_mode, so.provider_id, sp.name as provider_name
         FROM files f
         JOIN users u ON u.id = f.owner_id
         JOIN storage_objects so ON so.id = f.storage_object_id
         JOIN storage_providers sp ON sp.id = so.provider_id
         WHERE f.id = ?`
      )
      .get(req.params.id) as Record<string, unknown> | undefined;

    if (!file) {
      res.status(404).json({ error: 'Không tìm thấy tệp.' });
      return;
    }
    if (
      !canReadFile(
        db,
        {
          id: String(file.id),
          owner_id: String(file.owner_id),
          visibility: String(file.visibility),
          current_version_id: file.current_version_id ? String(file.current_version_id) : null,
        },
        req.authUser
      )
    ) {
      res.status(403).json({ error: 'Bạn không có quyền truy cập tệp này.' });
      return;
    }

    const fileIdStr = String(file.id);
    const versions = db
      .prepare(
        `SELECT fv.*, u.display_name as updated_by_name
         FROM file_versions fv JOIN users u ON u.id = fv.updated_by
         WHERE fv.file_id = ? ORDER BY fv.version_number DESC`
      )
      .all(fileIdStr);
    const tags = db
      .prepare('SELECT t.id, t.name, t.color FROM file_tags ft JOIN tags t ON t.id = ft.tag_id WHERE ft.file_id = ?')
      .all(fileIdStr);
    const permissions = db
      .prepare(
        `SELECT fp.id, fp.permission, fp.created_at, u.id as user_id, u.email, u.display_name
         FROM file_permissions fp JOIN users u ON u.id = fp.user_id WHERE fp.file_id = ?`
      )
      .all(fileIdStr);
    const shares = db
      .prepare('SELECT * FROM share_links WHERE file_id = ? ORDER BY created_at DESC')
      .all(fileIdStr);

    const urls = formatFileUrls(req, {
      id: String(file.id),
      current_version_id: file.current_version_id ? String(file.current_version_id) : null,
      display_name: String(file.display_name),
      visibility: String(file.visibility),
    });

    res.json({
      file: {
        ...file,
        category: classifyFileCategory(String(file.mime_type), String(file.display_name)),
        ...urls,
      },
      versions,
      tags,
      permissions,
      shares,
    });
  });

  router.patch('/api/v1/files/:id', requireAuth, async (req: AuthedRequest, res) => {
    const fileId = String(req.params.id);
    const file = db
      .prepare('SELECT * FROM files WHERE id = ? AND deleted_at IS NULL')
      .get(fileId) as {
        id: string;
        owner_id: string;
        display_name: string;
        parent_folder_id: string | null;
        visibility: string;
        allowed_domains: string;
        storage_object_id: string;
        mime_type: string;
      } | undefined;
    if (!file) {
      res.status(404).json({ error: 'Không tìm thấy tệp.' });
      return;
    }
    const isOwnerOrAdmin = file.owner_id === req.authUser!.id || req.authUser!.role === 'admin';
    if (!isOwnerOrAdmin && !canEditFile(db, file, req.authUser)) {
      res.status(403).json({ error: 'Bạn không có quyền chỉnh sửa tệp này.' });
      return;
    }

    // An invited "Editor" (file_permissions.permission = 'edit') may rename the file
    // and edit its content, but sharing/visibility settings and moving stay owner/admin-only.
    const body = req.body || {};
    const { display_name, text_content } = body;
    const parent_folder_id = isOwnerOrAdmin ? body.parent_folder_id : undefined;
    const visibility = isOwnerOrAdmin ? body.visibility : undefined;
    const allowed_domains = isOwnerOrAdmin ? body.allowed_domains : undefined;
    const now = new Date().toISOString();

    let nextName = file.display_name;
    let nextParent = file.parent_folder_id;
    let nextVisibility = file.visibility;
    let nextDomains = file.allowed_domains;

    if (typeof display_name === 'string' && display_name.trim()) {
      nextName = sanitizeDisplayName(display_name);
    }
    if (parent_folder_id !== undefined) {
      if (parent_folder_id) {
        const exists = db
          .prepare('SELECT id FROM folders WHERE id = ? AND owner_id = ? AND deleted_at IS NULL')
          .get(String(parent_folder_id), file.owner_id);
        if (!exists) {
          res.status(404).json({ error: 'Thư mục đích không tồn tại.' });
          return;
        }
        nextParent = String(parent_folder_id);
      } else {
        nextParent = null;
      }
    }
    if (typeof visibility === 'string' && ['private', 'public', 'link_only'].includes(visibility)) {
      nextVisibility = visibility;
    }
    if (typeof allowed_domains === 'string') {
      nextDomains = allowed_domains.trim();
    }

    // If saving edited text content, create a new immutable storage object & version
    if (typeof text_content === 'string') {
      const buf = Buffer.from(text_content, 'utf8');
      const curObj = db
        .prepare('SELECT provider_id, encryption_mode FROM storage_objects WHERE id = ?')
        .get(file.storage_object_id) as { provider_id: string; encryption_mode: string };
      const adapter = getStorageAdapterForProvider(db, curObj.provider_id);
      const newObjKey = `obj/${crypto.randomUUID()}`;
      const encrypted = curObj.encryption_mode === 'aes-256-gcm';
      const uploaded = await adapter.upload(newObjKey, buf, { encrypt: encrypted, aad: newObjKey });

      const newObjId = crypto.randomUUID();
      const newVerId = crypto.randomUUID();
      const maxV = db
        .prepare('SELECT COALESCE(MAX(version_number), 0) as m FROM file_versions WHERE file_id = ?')
        .get(fileId) as { m: number };

      db.prepare(
        `INSERT INTO storage_objects (id, provider_id, object_key, size_bytes, encryption_mode, checksum, status, metadata_json, ref_count, created_at)
         VALUES (?, ?, ?, ?, ?, ?, 'ready', '{}', 1, ?)`
      ).run(newObjId, curObj.provider_id, newObjKey, uploaded.sizeBytes, curObj.encryption_mode, uploaded.checksum, now);

      db.prepare(
        `INSERT INTO file_versions (id, file_id, version_number, storage_object_id, size_bytes, sha256, mime_type, updated_by, note, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'Edited in DisCloud Editor', ?)`
      ).run(newVerId, fileId, maxV.m + 1, newObjId, uploaded.sizeBytes, uploaded.checksum, file.mime_type, req.authUser!.id, now);

      db.prepare(
        `UPDATE files SET display_name = ?, parent_folder_id = ?, visibility = ?, allowed_domains = ?,
         storage_object_id = ?, current_version_id = ?, size_bytes = ?, sha256 = ?, updated_at = ? WHERE id = ?`
      ).run(
        nextName,
        nextParent,
        nextVisibility,
        nextDomains,
        newObjId,
        newVerId,
        uploaded.sizeBytes,
        uploaded.checksum,
        now,
        fileId
      );
    } else {
      db.prepare(
        `UPDATE files SET display_name = ?, parent_folder_id = ?, visibility = ?, allowed_domains = ?, updated_at = ? WHERE id = ?`
      ).run(nextName, nextParent, nextVisibility, nextDomains, now, fileId);
    }

    // Đổi file về riêng tư => thu hồi toàn bộ liên kết chia sẻ công khai của file đó
    if (nextVisibility === 'private' && file.visibility !== 'private') {
      db.prepare('UPDATE share_links SET is_active = 0 WHERE file_id = ?').run(fileId);
    }

    writeAuditLog(db, {
      actorId: req.authUser!.id,
      actorEmail: req.authUser!.email,
      action: 'file.update',
      resourceType: 'file',
      resourceId: fileId,
      requestId: req.requestId,
      ipAddress: req.ip,
      detail: `name=${nextName}, visibility=${nextVisibility}`,
    });

    const updated = db.prepare('SELECT * FROM files WHERE id = ?').get(fileId) as Record<string, unknown>;
    res.json({
      file: {
        ...updated,
        ...formatFileUrls(req, {
          id: String(updated.id),
          current_version_id: updated.current_version_id ? String(updated.current_version_id) : null,
          display_name: String(updated.display_name),
          visibility: String(updated.visibility),
        }),
      },
    });
  });

  router.post('/api/v1/files/:id/copy', requireAuth, (req: AuthedRequest, res) => {
    const fileId = String(req.params.id);
    const src = db
      .prepare('SELECT * FROM files WHERE id = ? AND owner_id = ? AND deleted_at IS NULL')
      .get(fileId, req.authUser!.id) as Record<string, unknown> | undefined;
    if (!src) {
      res.status(404).json({ error: 'Không tìm thấy tệp để sao chép.' });
      return;
    }

    const now = new Date().toISOString();
    const newId = crypto.randomUUID();
    const newVerId = crypto.randomUUID();
    const copyName = resolveUniqueFilename(
      db,
      req.authUser!.id,
      src.parent_folder_id ? String(src.parent_folder_id) : null,
      `Copy of ${src.display_name}`
    );

    // Increment ref_count on shared storage object so physical data is preserved safely
    const srcStorageId = String(src.storage_object_id);
    const srcParentId = src.parent_folder_id ? String(src.parent_folder_id) : null;
    const srcMime = String(src.mime_type);
    const srcSize = Number(src.size_bytes);
    const srcSha = String(src.sha256);

    db.prepare('UPDATE storage_objects SET ref_count = ref_count + 1 WHERE id = ?').run(srcStorageId);
    db.prepare(
      `INSERT INTO files (id, owner_id, parent_folder_id, original_filename, display_name, mime_type, size_bytes, sha256, storage_object_id, current_version_id, visibility, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'private', 'ready', ?, ?)`
    ).run(
      newId,
      req.authUser!.id,
      srcParentId,
      copyName,
      copyName,
      srcMime,
      srcSize,
      srcSha,
      srcStorageId,
      newVerId,
      now,
      now
    );
    db.prepare(
      `INSERT INTO file_versions (id, file_id, version_number, storage_object_id, size_bytes, sha256, mime_type, updated_by, note, created_at)
       VALUES (?, ?, 1, ?, ?, ?, ?, ?, 'Copied from existing file', ?)`
    ).run(newVerId, newId, srcStorageId, srcSize, srcSha, srcMime, req.authUser!.id, now);

    const created = db.prepare('SELECT * FROM files WHERE id = ?').get(newId);
    res.status(201).json({ file: created });
  });

  router.delete('/api/v1/files/:id', requireAuth, (req: AuthedRequest, res) => {
    const fileId = String(req.params.id);
    const permanent = req.query.permanent === 'true';
    const file = db
      .prepare('SELECT * FROM files WHERE id = ?')
      .get(fileId) as { id: string; owner_id: string; storage_object_id: string; display_name: string } | undefined;
    if (!file) {
      res.status(404).json({ error: 'Không tìm thấy tệp.' });
      return;
    }
    if (file.owner_id !== req.authUser!.id && req.authUser!.role !== 'admin') {
      res.status(403).json({ error: 'Bạn không có quyền xóa tệp này.' });
      return;
    }

    if (permanent) {
      const versionObjs = db
        .prepare('SELECT DISTINCT storage_object_id FROM file_versions WHERE file_id = ?')
        .all(fileId) as Array<{ storage_object_id: string }>;
      const objIds = new Set([file.storage_object_id, ...versionObjs.map((v) => v.storage_object_id)]);
      db.prepare('DELETE FROM files WHERE id = ?').run(fileId);
      for (const objId of objIds) {
        decrementAndCleanupStorageObject(db, objId);
      }
      writeAuditLog(db, {
        actorId: req.authUser!.id,
        actorEmail: req.authUser!.email,
        action: 'file.delete_permanent',
        resourceType: 'file',
        resourceId: fileId,
        requestId: req.requestId,
        ipAddress: req.ip,
        detail: file.display_name,
      });
      res.json({ deleted: true, permanent: true });
      return;
    }

    const now = new Date().toISOString();
    db.prepare(
      'UPDATE files SET deleted_at = ?, deleted_by = ?, original_parent_id = parent_folder_id, updated_at = ? WHERE id = ?'
    ).run(now, req.authUser!.id, now, fileId);
    // Deactivate public shares when moved to trash
    db.prepare('UPDATE share_links SET is_active = 0 WHERE file_id = ?').run(fileId);

    writeAuditLog(db, {
      actorId: req.authUser!.id,
      actorEmail: req.authUser!.email,
      action: 'file.trash',
      resourceType: 'file',
      resourceId: fileId,
      requestId: req.requestId,
      ipAddress: req.ip,
      detail: file.display_name,
    });
    res.json({ deleted: true, permanent: false });
  });

  router.post('/api/v1/files/:id/restore', requireAuth, (req: AuthedRequest, res) => {
    const fileId = String(req.params.id);
    const file = db
      .prepare('SELECT * FROM files WHERE id = ? AND owner_id = ? AND deleted_at IS NOT NULL')
      .get(fileId, req.authUser!.id) as { id: string; original_parent_id: string | null } | undefined;
    if (!file) {
      res.status(404).json({ error: 'Không tìm thấy tệp trong thùng rác.' });
      return;
    }

    let restoreParent: string | null = null;
    if (file.original_parent_id) {
      const exists = db
        .prepare('SELECT id FROM folders WHERE id = ? AND owner_id = ? AND deleted_at IS NULL')
        .get(file.original_parent_id, req.authUser!.id);
      if (exists) restoreParent = file.original_parent_id;
    }

    db.prepare(
      'UPDATE files SET deleted_at = NULL, deleted_by = NULL, parent_folder_id = ?, updated_at = ? WHERE id = ?'
    ).run(restoreParent, new Date().toISOString(), fileId);
    res.json({ restored: true, parent_folder_id: restoreParent });
  });

  router.post('/api/v1/trash/empty', requireAuth, (req: AuthedRequest, res) => {
    const userId = req.authUser!.id;
    const trashedFiles = db
      .prepare('SELECT id, storage_object_id FROM files WHERE owner_id = ? AND deleted_at IS NOT NULL')
      .all(userId) as Array<{ id: string; storage_object_id: string }>;
    for (const f of trashedFiles) {
      const verObjs = db
        .prepare('SELECT DISTINCT storage_object_id FROM file_versions WHERE file_id = ?')
        .all(f.id) as Array<{ storage_object_id: string }>;
      const objIds = new Set([f.storage_object_id, ...verObjs.map((v) => v.storage_object_id)]);
      db.prepare('DELETE FROM files WHERE id = ?').run(f.id);
      for (const objId of objIds) {
        decrementAndCleanupStorageObject(db, objId);
      }
    }
    db.prepare('DELETE FROM folders WHERE owner_id = ? AND deleted_at IS NOT NULL').run(userId);
    res.json({ emptied: true, files_removed: trashedFiles.length });
  });

  router.post('/api/v1/files/:id/star', requireAuth, (req: AuthedRequest, res) => {
    const fileId = String(req.params.id);
    const existing = db
      .prepare("SELECT 1 FROM starred_items WHERE user_id = ? AND item_type = 'file' AND item_id = ?")
      .get(req.authUser!.id, fileId);
    if (existing) {
      db.prepare("DELETE FROM starred_items WHERE user_id = ? AND item_type = 'file' AND item_id = ?").run(
        req.authUser!.id,
        fileId
      );
      res.json({ starred: false });
    } else {
      db.prepare("INSERT OR IGNORE INTO starred_items (user_id, item_type, item_id, created_at) VALUES (?, 'file', ?, ?)").run(
        req.authUser!.id,
        fileId,
        new Date().toISOString()
      );
      res.json({ starred: true });
    }
  });

  router.post('/api/v1/files/:id/versions/:versionId/restore', requireAuth, (req: AuthedRequest, res) => {
    const fileId = String(req.params.id);
    const versionId = String(req.params.versionId);
    const file = db
      .prepare('SELECT * FROM files WHERE id = ? AND owner_id = ? AND deleted_at IS NULL')
      .get(fileId, req.authUser!.id);
    if (!file) {
      res.status(404).json({ error: 'Không tìm thấy tệp.' });
      return;
    }
    const ver = db
      .prepare('SELECT * FROM file_versions WHERE id = ? AND file_id = ?')
      .get(versionId, fileId) as {
        id: string;
        version_number: number;
        storage_object_id: string;
        size_bytes: number;
        sha256: string;
        mime_type: string;
      } | undefined;
    if (!ver) {
      res.status(404).json({ error: 'Không tìm thấy phiên bản.' });
      return;
    }

    const now = new Date().toISOString();
    const newVerId = crypto.randomUUID();
    const maxV = db
      .prepare('SELECT COALESCE(MAX(version_number), 0) as m FROM file_versions WHERE file_id = ?')
      .get(fileId) as { m: number };
    db.prepare('UPDATE storage_objects SET ref_count = ref_count + 1 WHERE id = ?').run(ver.storage_object_id);
    db.prepare(
      `INSERT INTO file_versions (id, file_id, version_number, storage_object_id, size_bytes, sha256, mime_type, updated_by, note, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      newVerId,
      fileId,
      maxV.m + 1,
      ver.storage_object_id,
      ver.size_bytes,
      ver.sha256,
      ver.mime_type,
      req.authUser!.id,
      `Restored from v${ver.version_number}`,
      now
    );
    db.prepare(
      'UPDATE files SET storage_object_id = ?, current_version_id = ?, size_bytes = ?, sha256 = ?, updated_at = ? WHERE id = ?'
    ).run(ver.storage_object_id, newVerId, ver.size_bytes, ver.sha256, now, fileId);
    res.json({ restored: true, version_id: newVerId });
  });

  router.post('/api/v1/files/batch-download', requireAuth, async (req: AuthedRequest, res) => {
    const fileIds = Array.isArray(req.body?.file_ids) ? req.body.file_ids.map(String) : [];
    const folderIds = Array.isArray(req.body?.folder_ids) ? req.body.folder_ids.map(String) : [];
    const entries: Array<{ name: string; data: Buffer }> = [];

    for (const fid of fileIds) {
      const f = db
        .prepare('SELECT id, display_name, storage_object_id, owner_id, visibility, current_version_id FROM files WHERE id = ? AND deleted_at IS NULL')
        .get(fid) as { id: string; display_name: string; storage_object_id: string; owner_id: string; visibility: string; current_version_id: string | null } | undefined;
      if (f && canReadFile(db, f, req.authUser, undefined, req)) {
        try {
          const data = await readFullFileBytes(db, f.storage_object_id);
          entries.push({ name: f.display_name, data });
        } catch {
          // ignore
        }
      }
    }

    for (const dirId of folderIds) {
      const dir = db
        .prepare('SELECT id, name FROM folders WHERE id = ? AND owner_id = ? AND deleted_at IS NULL')
        .get(dirId, req.authUser!.id) as { id: string; name: string } | undefined;
      if (!dir) continue;
      const files = db
        .prepare('SELECT display_name, storage_object_id FROM files WHERE parent_folder_id = ? AND owner_id = ? AND deleted_at IS NULL')
        .all(dir.id, req.authUser!.id) as Array<{ display_name: string; storage_object_id: string }>;
      for (const f of files) {
        try {
          const data = await readFullFileBytes(db, f.storage_object_id);
          entries.push({ name: `${dir.name}/${f.display_name}`, data });
        } catch {
          // ignore
        }
      }
    }

    if (entries.length === 0) {
      res.status(400).json({ error: 'Không có tệp hợp lệ để nén tải xuống.' });
      return;
    }

    const zipBuf = buildZipBuffer(entries);
    recordDailyUsage(db, req.authUser!.id, { downloadBytes: zipBuf.length, downloadCount: 1 });
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', 'attachment; filename="discloud-selection.zip"');
    res.setHeader('Content-Length', String(zipBuf.length));
    res.send(zipBuf);
  });

  // ─── Streaming, Direct Asset Serving & Download (HTTP 200 / 206 / 304 / 416) ───

  async function serveFileContent(
    req: AuthedRequest,
    res: Response,
    fileId: string,
    opts: { download?: boolean; headOnly?: boolean; versionId?: string }
  ) {
    const file = db
      .prepare('SELECT * FROM files WHERE id = ? AND deleted_at IS NULL')
      .get(fileId) as {
        id: string;
        owner_id: string;
        display_name: string;
        mime_type: string;
        size_bytes: number;
        sha256: string;
        storage_object_id: string;
        current_version_id: string | null;
        visibility: string;
        allowed_domains: string;
      } | undefined;

    if (!file) {
      res.status(404).json({ error: 'Không tìm thấy tệp.' });
      return;
    }

    if (!canReadFile(db, file, req.authUser, req.query as Record<string, unknown>, req)) {
      res.status(403).json({ error: 'Không có quyền truy cập tệp này.' });
      return;
    }

    // Optional Referer domain allowlist check for public embedded assets (advisory anti-hotlink)
    if (file.visibility === 'public' && file.allowed_domains.trim() && !req.authUser) {
      const referer = req.headers.referer;
      if (referer) {
        try {
          const refHost = new URL(referer).hostname.toLowerCase();
          const allowed = file.allowed_domains
            .split(',')
            .map((d) => d.trim().toLowerCase())
            .filter(Boolean);
          const matched = allowed.some((d) => refHost === d || refHost.endsWith(`.${d}`));
          if (!matched) {
            res.status(403).json({ error: 'Domain không nằm trong danh sách cho phép nhúng ảnh/tệp.' });
            return;
          }
        } catch {
          // ignore malformed referer
        }
      }
    }

    let storageObjectId = file.storage_object_id;
    let totalSize = file.size_bytes;
    let etag = `"${file.sha256 || file.id}"`;

    if (opts.versionId && opts.versionId !== 'v1' && opts.versionId !== file.current_version_id) {
      const ver = db
        .prepare('SELECT storage_object_id, size_bytes, sha256 FROM file_versions WHERE id = ? AND file_id = ?')
        .get(opts.versionId, file.id) as { storage_object_id: string; size_bytes: number; sha256: string } | undefined;
      if (ver) {
        storageObjectId = ver.storage_object_id;
        totalSize = ver.size_bytes;
        etag = `"${ver.sha256}"`;
      } else { res.status(404).json({error:'Phiên bản không tồn tại.'}); return; }
    }

    // Cache-Control discipline: NEVER cache private files publicly!
    if (file.visibility === 'public' && process.env.ENABLE_PUBLIC_CACHE === 'true' && opts.versionId === file.current_version_id && !opts.download) {
      res.setHeader('Cache-Control', 'public, max-age=300');
    } else {
      res.setHeader('Cache-Control', 'private, no-store, max-age=0');
      res.setHeader('Vary', 'Authorization, X-API-Key');
    }
    res.setHeader('ETag', etag);

    if (req.headers['if-none-match'] === etag && !req.headers.range) {
      res.status(304).end();
      return;
    }

    const obj = db
      .prepare('SELECT * FROM storage_objects WHERE id = ?')
      .get(storageObjectId) as {
        id: string;
        provider_id: string;
        object_key: string;
        encryption_mode: string;
        metadata_json: string;
      } | undefined;
    if (!obj) {
      res.status(404).json({ error: 'Dữ liệu vật lý của tệp không tồn tại.' });
      return;
    }

    // SVG hardening: prevent script execution on direct SVG display
    if (file.mime_type === 'image/svg+xml' && !opts.download) {
      res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; sandbox");
    }

    const encodedName = encodeURIComponent(file.display_name);
    const unsafeInline = /(?:text\/html|application\/xhtml\+xml|(?:application|text)\/(?:java|ecma)script)/i.test(file.mime_type || '');
    res.setHeader('Content-Type', unsafeInline ? 'application/octet-stream' : (file.mime_type || 'application/octet-stream'));
    res.setHeader(
      'Content-Disposition',
      `${opts.download || unsafeInline ? 'attachment' : 'inline'}; filename*=UTF-8''${encodedName}`
    );
    res.setHeader('Accept-Ranges', 'bytes');

    if (totalSize === 0) {
      res.setHeader('Content-Length', '0');
      res.status(200).end();
      return;
    }

    const meta = JSON.parse(obj.metadata_json || '{}') as { chunk_size?: number };
    const chunkSize = meta.chunk_size || 8 * 1024 * 1024;

    const resolvedRange = resolveStreamingRange(req.headers.range, totalSize, {
      isDownload: Boolean(opts.download),
      chunkSize,
    });
    if (!resolvedRange) {
      res.setHeader('Content-Range', `bytes */${totalSize}`);
      res.status(416).end();
      return;
    }

    const { start, end, statusCode, isPartial } = resolvedRange;
    if (isPartial) {
      res.setHeader('Content-Range', `bytes ${start}-${end}/${totalSize}`);
    }

    const contentLength = end - start + 1;
    res.setHeader('Content-Length', String(contentLength));

    if (opts.headOnly) {
      res.status(statusCode).end();
      return;
    }

    if (obj.object_key.startsWith('legacy:')) {
      res.status(502).json({
        error: 'Tệp này được import từ metadata DisCloud cũ. Cần migrate sang Local/S3 storage với mật khẩu giải mã hợp lệ để phát trực tiếp.',
      });
      return;
    }

    const abortController = new AbortController();
    const onClose = () => {
      if (!res.writableEnded) {
        abortController.abort();
      }
    };
    res.on('close', onClose);

    let headersFlushed = false;
    const writeSlice = async (slice: Buffer): Promise<void> => {
      if (abortController.signal.aborted || res.destroyed) return;
      if (!headersFlushed) {
        headersFlushed = true;
        res.status(statusCode);
      }
      const canContinue = res.write(slice);
      if (!canContinue && !abortController.signal.aborted && !res.destroyed) {
        await new Promise<void>((resolve) => {
          const done = () => {
            res.off('drain', done);
            res.off('close', done);
            resolve();
          };
          res.once('drain', done);
          res.once('close', done);
        });
      }
    };

    try {
      const providerRow = db
        .prepare('SELECT provider_type FROM storage_providers WHERE id = ?')
        .get(obj.provider_id) as { provider_type: string } | undefined;

      let sentBytes = 0;
      if (providerRow?.provider_type === 'discord_webhook') {
        sentBytes = await streamDiscordChunkedRange(
          db,
          obj.id,
          obj.object_key,
          start,
          end,
          chunkSize,
          obj.encryption_mode,
          writeSlice,
          abortController.signal
        );
      } else {
        const adapter = getStorageAdapterForProvider(db, obj.provider_id);
        const chunks = db
          .prepare('SELECT * FROM file_chunks WHERE storage_object_id = ? ORDER BY chunk_index ASC')
          .all(obj.id) as unknown as ChunkRecord[];
        sentBytes = await adapter.streamRange(obj.object_key, start, end, writeSlice, {
          encrypted: obj.encryption_mode === 'aes-256-gcm',
          aad: obj.object_key,
          chunkMeta: chunks.length > 0 ? chunks : undefined,
          chunkSize,
          signal: abortController.signal,
        });
      }

      if (!abortController.signal.aborted && !res.destroyed) {
        if (!headersFlushed) {
          res.status(statusCode);
        }
        res.end();
      }

      // Update access/download counters & daily usage (only count initial/full access)
      if (sentBytes > 0) {
        db.prepare('UPDATE files SET access_count = access_count + 1, download_count = download_count + ? WHERE id = ?').run(
          opts.download ? 1 : 0,
          file.id
        );
        recordDailyUsage(db, file.owner_id, {
          downloadBytes: sentBytes,
          downloadCount: opts.download ? 1 : 0,
          imageViews: file.mime_type.startsWith('image/') && !opts.download ? 1 : 0,
        });
      }
    } catch (err) {
      if (abortController.signal.aborted || res.destroyed) {
        return;
      }
      if (!headersFlushed && !res.headersSent) {
        // Content-Type was already set above to the file's own MIME type (e.g.
        // video/mp4) before streaming started; res.json() only sets a default when
        // none is set yet, so without this override the error below would be sent
        // as valid JSON bytes mislabeled "video/mp4" — the player/fetch code that
        // reads it to show a real error message checks the Content-Type header and
        // silently falls back to a generic "HTTP 500" message instead.
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.status(500).json({ error: `Lỗi đọc dữ liệu tệp: ${err instanceof Error ? err.message : 'Storage error'}` });
      } else {
        res.destroy();
      }
    } finally {
      res.off('close', onClose);
    }
  }

  /**
   * Serves a small resized WebP thumbnail for image files instead of the full-size
   * original (previously this route was just an alias for serveFileContent, so every
   * grid tile downloaded the entire photo). Non-image files, and anything the
   * thumbnailer can't or shouldn't handle (unsupported/corrupt image, oversized
   * source, sharp unavailable on this host), fall straight back to serveFileContent
   * so there is zero regression risk — a thumbnail that fails just costs more
   * bandwidth, exactly like before this change, never a broken preview.
   */
  async function serveImageThumbnail(req: AuthedRequest, res: Response, fileId: string) {
    const file = db
      .prepare('SELECT * FROM files WHERE id = ? AND deleted_at IS NULL')
      .get(fileId) as {
        id: string;
        owner_id: string;
        mime_type: string;
        size_bytes: number;
        sha256: string;
        storage_object_id: string;
        current_version_id: string | null;
        visibility: string;
        allowed_domains: string;
      } | undefined;

    if (!file) {
      res.status(404).json({ error: 'Không tìm thấy tệp.' });
      return;
    }
    if (!canReadFile(db, file, req.authUser, req.query as Record<string, unknown>, req)) {
      res.status(403).json({ error: 'Không có quyền truy cập tệp này.' });
      return;
    }
    if (!isThumbnailableImage(file.mime_type)) {
      void serveFileContent(req, res, fileId, { download: false });
      return;
    }

    const cacheKey = `${file.id}:${file.current_version_id || 'v1'}`;
    const thumb = await getOrGenerateImageThumbnail(cacheKey, file.mime_type, file.size_bytes, () =>
      readFullFileBytes(db, file.storage_object_id)
    ).catch(() => null);

    if (!thumb) {
      void serveFileContent(req, res, fileId, { download: false });
      return;
    }

    const etag = `"thumb-${file.sha256 || file.id}"`;
    if (file.visibility === 'public' && process.env.ENABLE_PUBLIC_CACHE === 'true') {
      res.setHeader('Cache-Control', 'public, max-age=300');
    } else {
      res.setHeader('Cache-Control', 'private, no-store, max-age=0');
      res.setHeader('Vary', 'Authorization, X-API-Key');
    }
    res.setHeader('ETag', etag);
    if (req.headers['if-none-match'] === etag) {
      res.status(304).end();
      return;
    }
    res.setHeader('Content-Type', 'image/webp');
    res.setHeader('Content-Length', String(thumb.length));
    res.status(200).end(thumb);
  }

  router.head('/api/v1/files/:id/content', (req: AuthedRequest, res) => {
    void serveFileContent(req, res, String(req.params.id), { headOnly: true });
  });

  router.get('/api/v1/files/:id/content', (req: AuthedRequest, res) => {
    void serveFileContent(req, res, String(req.params.id), { download: false });
  });

  router.get('/api/v1/files/:id/download', (req: AuthedRequest, res) => {
    void serveFileContent(req, res, String(req.params.id), {
      download: true,
      versionId: req.query.version_id ? String(req.query.version_id) : undefined,
    });
  });

  router.get('/api/v1/files/:id/thumbnail', (req: AuthedRequest, res) => {
    void serveImageThumbnail(req, res, String(req.params.id));
  });

  // Direct Asset URL (Image/Video hosting): /files/:id/:version/:filename
  router.head('/files/:id/:version/:filename', (req: AuthedRequest, res) => {
    void serveFileContent(req, res, String(req.params.id), {
      headOnly: true,
      versionId: String(req.params.version),
    });
  });

  router.get('/files/:id/:version/:filename', (req: AuthedRequest, res) => {
    void serveFileContent(req, res, String(req.params.id), {
      download: false,
      versionId: String(req.params.version),
    });
  });

  // ─── Tags ────────────────────────────────────────────────────────

  router.get('/api/v1/tags', requireAuth, (req: AuthedRequest, res) => {
    const tags = db.prepare('SELECT * FROM tags WHERE owner_id = ? ORDER BY name ASC').all(req.authUser!.id);
    res.json({ tags });
  });

  router.post('/api/v1/tags', requireAuth, (req: AuthedRequest, res) => {
    const name = typeof req.body?.name === 'string' ? req.body.name.trim().slice(0, 40) : '';
    const color = typeof req.body?.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(req.body.color) ? req.body.color : '#2563EB';
    if (!name) {
      res.status(400).json({ error: 'Tên nhãn không được để trống.' });
      return;
    }
    const existing = db
      .prepare('SELECT * FROM tags WHERE owner_id = ? AND lower(name) = lower(?)')
      .get(req.authUser!.id, name);
    if (existing) {
      res.json({ tag: existing });
      return;
    }
    const id = crypto.randomUUID();
    db.prepare('INSERT INTO tags (id, owner_id, name, color) VALUES (?, ?, ?, ?)').run(id, req.authUser!.id, name, color);
    res.status(201).json({ tag: { id, owner_id: req.authUser!.id, name, color } });
  });

  router.post('/api/v1/files/:id/tags', requireAuth, (req: AuthedRequest, res) => {
    const fileId = String(req.params.id);
    const tagId = String(req.body?.tag_id || '');
    const file = db.prepare('SELECT id FROM files WHERE id = ? AND owner_id = ?').get(fileId, req.authUser!.id);
    const tag = db.prepare('SELECT id FROM tags WHERE id = ? AND owner_id = ?').get(tagId, req.authUser!.id);
    if (!file || !tag) {
      res.status(404).json({ error: 'Không tìm thấy tệp hoặc nhãn.' });
      return;
    }
    db.prepare('INSERT OR IGNORE INTO file_tags (file_id, tag_id) VALUES (?, ?)').run(fileId, tagId);
    res.json({ ok: true });
  });

  router.delete('/api/v1/files/:id/tags/:tagId', requireAuth, (req: AuthedRequest, res) => {
    db.prepare('DELETE FROM file_tags WHERE file_id = ? AND tag_id = ?').run(req.params.id, req.params.tagId);
    res.json({ ok: true });
  });

  // ─── Sharing & Share Links ───────────────────────────────────────

  router.get('/api/v1/shares', requireAuth, (req: AuthedRequest, res) => {
    const baseUrl = getBaseUrl(req);
    const rows = db
      .prepare(
        `SELECT sl.*, f.display_name as file_name, f.mime_type, f.size_bytes, u.display_name as creator_name
         FROM share_links sl
         JOIN files f ON f.id = sl.file_id
         JOIN users u ON u.id = sl.created_by
         WHERE sl.created_by = ?
         ORDER BY sl.created_at DESC`
      )
      .all(req.authUser!.id) as Array<Record<string, unknown>>;

    res.json({
      shares: rows.map((r) => ({
        id: r.id,
        file_id: r.file_id,
        file_name: r.file_name,
        mime_type: r.mime_type,
        size_bytes: r.size_bytes,
        creator_name: r.creator_name,
        token: r.token,
        share_url: `${baseUrl}/s/${r.token}`,
        mode: r.password_hash ? 'password' : r.access_key_hash ? 'link_key' : 'none',
        has_password: Boolean(r.password_hash),
        has_key: Boolean(r.access_key_hash),
        expires_at: r.expires_at,
        max_downloads: r.max_downloads,
        allow_view: Boolean(r.allow_view),
        allow_download: Boolean(r.allow_download),
        allow_edit: Boolean(r.allow_edit),
        view_count: r.view_count,
        download_count: r.download_count,
        bytes_transferred: r.bytes_transferred,
        is_active: Boolean(r.is_active),
        created_at: r.created_at,
      })),
    });
  });

  router.post('/api/v1/shares', requireAuth, (req: AuthedRequest, res) => {
    const {
      file_id,
      target_email,
      permission,
      password,
      expires_at,
      max_downloads,
      allow_view,
      allow_download,
      allow_edit,
    } = req.body || {};

    const file = db
      .prepare('SELECT id, owner_id, display_name FROM files WHERE id = ? AND deleted_at IS NULL')
      .get(String(file_id || '')) as { id: string; owner_id: string; display_name: string } | undefined;
    if (!file || (file.owner_id !== req.authUser!.id && req.authUser!.role !== 'admin')) {
      res.status(404).json({ error: 'Không tìm thấy tệp hoặc không có quyền chia sẻ.' });
      return;
    }

    const now = new Date().toISOString();

    // Direct share with another user
    if (typeof target_email === 'string' && target_email.trim()) {
      const targetUser = db
        .prepare('SELECT id, email, display_name FROM users WHERE email = ?')
        .get(target_email.trim().toLowerCase()) as { id: string; email: string; display_name: string } | undefined;
      if (!targetUser) {
        res.status(404).json({ error: 'Không tìm thấy người dùng với email này trên hệ thống.' });
        return;
      }
      const perm = permission === 'edit' ? 'edit' : 'view';
      const permId = crypto.randomUUID();
      db.prepare(
        `INSERT INTO file_permissions (id, file_id, user_id, permission, granted_by, created_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(file_id, user_id) DO UPDATE SET permission = excluded.permission`
      ).run(permId, file.id, targetUser.id, perm, req.authUser!.id, now);
      res.status(201).json({ shared_user: { ...targetUser, permission: perm } });
      return;
    }

    // Create randomized cryptographically strong share link token.
    // Every link is protected the same way DisCloud.cc does it: either a user-chosen
    // password, or (the default) a high-entropy access key that travels only in the
    // URL fragment (after '#') and is therefore never sent to the server on normal
    // navigation. The server stores only a one-way hash of whichever secret is used,
    // so a leaked database never reveals the secret itself.
    const shareId = crypto.randomUUID();
    const token = randomToken(18);
    const maxDl = max_downloads ? Math.max(1, Number.parseInt(String(max_downloads), 10)) : null;

    const wantsPassword = typeof password === 'string' && password.trim().length > 0;
    let pwHash: string | null = null;
    let accessKeyHash: string | null = null;
    let rawAccessKey: string | null = null;

    if (wantsPassword) {
      if (password.trim().length < 10) {
        res.status(400).json({ error: 'Mật khẩu bảo vệ liên kết phải có tối thiểu 10 ký tự.' });
        return;
      }
      pwHash = hashPassword(password.trim());
    } else {
      rawAccessKey = randomToken(24);
      accessKeyHash = sha256Hex(rawAccessKey);
    }

    db.prepare(
      `INSERT INTO share_links (
        id, file_id, created_by, token, password_hash, access_key_hash, expires_at, max_downloads,
        allow_view, allow_download, allow_edit, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      shareId,
      file.id,
      req.authUser!.id,
      token,
      pwHash,
      accessKeyHash,
      expires_at || null,
      maxDl,
      allow_view === false ? 0 : 1,
      allow_download === false ? 0 : 1,
      allow_edit === true ? 1 : 0,
      now
    );

    const baseUrl = getBaseUrl(req);
    const linkOnlyUrl = `${baseUrl}/s/${token}`;
    res.status(201).json({
      share: {
        id: shareId,
        file_id: file.id,
        token,
        mode: wantsPassword ? 'password' : 'link_key',
        // Full link already embeds the access key as a URL fragment for convenience;
        // link_only_url/access_key let the UI offer "copy link only" / "copy key only"
        // so the two halves can be sent through separate channels if the user wants that.
        share_url: rawAccessKey ? `${linkOnlyUrl}#${rawAccessKey}` : linkOnlyUrl,
        link_only_url: linkOnlyUrl,
        access_key: rawAccessKey,
        has_password: Boolean(pwHash),
        has_key: Boolean(accessKeyHash),
        expires_at: expires_at || null,
        max_downloads: maxDl,
        allow_view: allow_view !== false,
        allow_download: allow_download !== false,
        allow_edit: allow_edit === true,
        is_active: true,
        created_at: now,
      },
    });
  });

  router.patch('/api/v1/shares/:id', requireAuth, (req: AuthedRequest, res) => {
    const share = db
      .prepare('SELECT id FROM share_links WHERE id = ? AND created_by = ?')
      .get(req.params.id, req.authUser!.id);
    if (!share) {
      res.status(404).json({ error: 'Không tìm thấy liên kết chia sẻ.' });
      return;
    }
    const { is_active, expires_at, max_downloads } = req.body || {};
    if (typeof is_active === 'boolean') {
      db.prepare('UPDATE share_links SET is_active = ? WHERE id = ?').run(is_active ? 1 : 0, req.params.id);
    }
    if (expires_at !== undefined) {
      db.prepare('UPDATE share_links SET expires_at = ? WHERE id = ?').run(expires_at || null, req.params.id);
    }
    if (max_downloads !== undefined) {
      db.prepare('UPDATE share_links SET max_downloads = ? WHERE id = ?').run(
        max_downloads ? Number(max_downloads) : null,
        req.params.id
      );
    }
    res.json({ ok: true });
  });

  router.delete('/api/v1/shares/:id', requireAuth, (req: AuthedRequest, res) => {
    // ?purge=1 permanently removes the row (the trash icon in the share list);
    // the default is a soft revoke (the circle-slash icon), which keeps the row
    // for audit purposes but makes the link unusable immediately and permanently.
    const purge = req.query?.purge === '1' || req.query?.purge === 'true';
    const result = purge
      ? db.prepare('DELETE FROM share_links WHERE id = ? AND created_by = ?').run(req.params.id, req.authUser!.id)
      : db.prepare('UPDATE share_links SET is_active = 0 WHERE id = ? AND created_by = ?').run(req.params.id, req.authUser!.id);
    if (result.changes === 0) {
      res.status(404).json({ error: 'Không tìm thấy liên kết chia sẻ.' });
      return;
    }
    res.json({ revoked: true, purged: purge });
  });

  // Remove a direct account-to-account share ("People with access" → remove).
  // Only the file's owner/admin may do this — matches who may grant it in the first place.
  router.delete('/api/v1/files/:id/permissions/:permId', requireAuth, (req: AuthedRequest, res) => {
    const file = db
      .prepare('SELECT id, owner_id FROM files WHERE id = ? AND deleted_at IS NULL')
      .get(req.params.id) as { id: string; owner_id: string } | undefined;
    if (!file || (file.owner_id !== req.authUser!.id && req.authUser!.role !== 'admin')) {
      res.status(404).json({ error: 'Không tìm thấy tệp hoặc không có quyền.' });
      return;
    }
    const result = db
      .prepare('DELETE FROM file_permissions WHERE id = ? AND file_id = ?')
      .run(req.params.permId, file.id);
    if (result.changes === 0) {
      res.status(404).json({ error: 'Không tìm thấy quyền chia sẻ này.' });
      return;
    }
    res.json({ removed: true });
  });

  // Public share link inspection & download
  router.get('/api/v1/public/share/:token', (req, res) => {
    const link = db
      .prepare(
        `SELECT sl.*, f.display_name, f.mime_type, f.size_bytes, f.sha256, f.current_version_id, f.deleted_at
         FROM share_links sl JOIN files f ON f.id = sl.file_id
         WHERE sl.token = ?`
      )
      .get(req.params.token) as Record<string, unknown> | undefined;

    if (!link || !link.is_active || link.deleted_at) {
      res.status(404).json({ error: 'Liên kết chia sẻ không tồn tại hoặc đã bị thu hồi.' });
      return;
    }
    if (link.expires_at && new Date(String(link.expires_at)).getTime() < Date.now()) {
      res.status(410).json({ error: 'Liên kết chia sẻ đã hết hạn.' });
      return;
    }

    db.prepare('UPDATE share_links SET view_count = view_count + 1 WHERE id = ?').run(String(link.id));

    const hasPassword = Boolean(link.password_hash);
    const hasKey = Boolean(link.access_key_hash);
    // Neither the password nor the access key ever reach this endpoint (no secret has
    // been presented yet), so when either protection is set, the signed content/download
    // URLs are withheld entirely until POST .../verify confirms the secret.
    const needsSecret = hasPassword || hasKey;
    const exp = Math.floor(Date.now() / 1000) + 1800;
    const sig = !needsSecret
      ? signFileAccessUrl(String(link.file_id), String(link.current_version_id || 'v1'), exp)
      : null;
    const baseUrl = getBaseUrl(req);

    res.json({
      file_id: link.file_id,
      filename: link.display_name,
      mime_type: link.mime_type,
      size_bytes: link.size_bytes,
      sha256: link.sha256,
      requires_password: hasPassword,
      requires_key: hasKey,
      allow_view: Boolean(link.allow_view),
      allow_download: Boolean(link.allow_download),
      max_downloads: link.max_downloads,
      download_count: link.download_count,
      expires_at: link.expires_at,
      content_url: sig && link.allow_view ? `${baseUrl}/api/v1/files/${link.file_id}/content?exp=${exp}&sig=${sig}` : null,
      download_url: sig && link.allow_download ? `${baseUrl}/api/v1/public/share/${req.params.token}/download` : null,
      allow_edit: Boolean(link.allow_edit),
    });
  });

  // Lets an anonymous recipient of an "Editor" share link save changes to a text
  // file's content — the same mechanism as the in-app text editor, just reached
  // without an account, and only when the link's creator explicitly turned it on.
  router.post('/api/v1/public/share/:token/edit', async (req, res) => {
    const link = db
      .prepare(
        `SELECT sl.*, f.id as f_id, f.storage_object_id, f.mime_type, f.owner_id, f.deleted_at as f_deleted_at
         FROM share_links sl JOIN files f ON f.id = sl.file_id
         WHERE sl.token = ?`
      )
      .get(req.params.token) as
      | {
          is_active: number;
          allow_edit: number;
          expires_at: string | null;
          password_hash: string | null;
          access_key_hash: string | null;
          f_id: string;
          storage_object_id: string;
          mime_type: string;
          owner_id: string;
          f_deleted_at: string | null;
        }
      | undefined;
    if (!link || !link.is_active || link.f_deleted_at) {
      res.status(404).json({ error: 'Liên kết không tồn tại hoặc đã bị thu hồi.' });
      return;
    }
    if (!link.allow_edit) {
      res.status(403).json({ error: 'Liên kết này không cho phép chỉnh sửa.' });
      return;
    }
    if (link.expires_at && new Date(link.expires_at).getTime() < Date.now()) {
      res.status(410).json({ error: 'Liên kết đã hết hạn.' });
      return;
    }
    if (!/^text\/|^application\/(json|javascript|xml)/.test(link.mime_type)) {
      res.status(400).json({ error: 'Chỉ có thể chỉnh sửa trực tiếp các tệp văn bản/mã nguồn.' });
      return;
    }
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    if (link.password_hash && !verifyPassword(password, link.password_hash)) {
      res.status(401).json({ error: 'Mật khẩu chia sẻ không đúng.' });
      return;
    }
    if (link.access_key_hash) {
      const submittedKey = typeof req.body?.access_key === 'string' ? req.body.access_key.trim() : '';
      const expectedHash = Buffer.from(link.access_key_hash, 'hex');
      const submittedHash = Buffer.from(sha256Hex(submittedKey), 'hex');
      const matches = expectedHash.length === submittedHash.length && crypto.timingSafeEqual(expectedHash, submittedHash);
      if (!submittedKey || !matches) {
        res.status(401).json({ error: 'Khóa truy cập không đúng hoặc liên kết chưa đầy đủ.' });
        return;
      }
    }
    const content = req.body?.content;
    if (typeof content !== 'string' || content.length > 5 * 1024 * 1024) {
      res.status(400).json({ error: 'Nội dung không hợp lệ hoặc quá lớn (tối đa 5MB).' });
      return;
    }
    await applyNewTextVersion(
      db,
      { id: link.f_id, storage_object_id: link.storage_object_id, mime_type: link.mime_type },
      content,
      link.owner_id,
      'Edited via Editor share link'
    );
    res.json({ saved: true });
  });

  router.post('/api/v1/public/share/:token/verify', (req, res) => {
    const link = db
      .prepare(
        `SELECT sl.*, f.current_version_id FROM share_links sl JOIN files f ON f.id = sl.file_id
         WHERE sl.token = ? AND sl.is_active = 1 AND f.deleted_at IS NULL`
      )
      .get(req.params.token) as Record<string, unknown> | undefined;
    if (!link) {
      res.status(404).json({ error: 'Liên kết không tồn tại.' });
      return;
    }
    if (link.expires_at && new Date(String(link.expires_at)).getTime() < Date.now()) {
      res.status(410).json({ error: 'Liên kết đã hết hạn.' });
      return;
    }
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    if (link.password_hash && !verifyPassword(password, String(link.password_hash))) {
      res.status(401).json({ error: 'Mật khẩu chia sẻ không đúng.' });
      return;
    }
    if (link.access_key_hash) {
      // The access key normally lives only in the URL fragment (after '#'), which browsers
      // never transmit to any server on their own — the client must read it from
      // window.location.hash itself and send it here explicitly to prove it holds the
      // full link. A high-entropy random key doesn't need slow password hashing; a plain
      // SHA-256 compared in constant time is the appropriate (and standard) check here.
      const submittedKey = typeof req.body?.access_key === 'string' ? req.body.access_key.trim() : '';
      const expectedHash = Buffer.from(String(link.access_key_hash), 'hex');
      const submittedHash = Buffer.from(sha256Hex(submittedKey), 'hex');
      const matches = expectedHash.length === submittedHash.length && crypto.timingSafeEqual(expectedHash, submittedHash);
      if (!submittedKey || !matches) {
        res.status(401).json({ error: 'Khóa truy cập không đúng hoặc liên kết chưa đầy đủ.' });
        return;
      }
    }
    const exp = Math.floor(Date.now() / 1000) + 1800;
    const sig = signFileAccessUrl(String(link.file_id), String(link.current_version_id || 'v1'), exp);
    const baseUrl = getBaseUrl(req);
    res.json({
      verified: true,
      content_url: link.allow_view ? `${baseUrl}/api/v1/files/${link.file_id}/content?exp=${exp}&sig=${sig}` : null,
      download_url: link.allow_download ? `${baseUrl}/api/v1/files/${link.file_id}/download?exp=${exp}&sig=${sig}` : null,
    });
  });

  router.get('/api/v1/public/share/:token/download', (req: AuthedRequest, res) => {
    const link = db
      .prepare('SELECT * FROM share_links WHERE token = ? AND is_active = 1')
      .get(req.params.token) as {
        id: string;
        file_id: string;
        password_hash: string | null;
        access_key_hash: string | null;
        expires_at: string | null;
        max_downloads: number | null;
        download_count: number;
        allow_download: number;
      } | undefined;
    if (!link || !link.allow_download) {
      res.status(404).json({ error: 'Liên kết tải xuống không khả dụng.' });
      return;
    }
    if (link.expires_at && new Date(link.expires_at).getTime() < Date.now()) {
      res.status(410).json({ error: 'Liên kết đã hết hạn.' });
      return;
    }
    if (link.max_downloads !== null && link.download_count >= link.max_downloads) {
      res.status(403).json({ error: 'Liên kết đã đạt giới hạn lượt tải xuống.' });
      return;
    }
    // This legacy unauthenticated path only ever serves links with no protection at
    // all (pre-migration rows); anything requiring a password or an access key must
    // go through /verify, which issues its own short-lived signed download URL.
    if (link.password_hash || link.access_key_hash) {
      res.status(401).json({ error: 'Liên kết này yêu cầu xác thực trước khi tải.' });
      return;
    }

    const f = db.prepare('SELECT size_bytes FROM files WHERE id = ?').get(link.file_id) as { size_bytes: number } | undefined;
    db.prepare('UPDATE share_links SET download_count = download_count + 1, bytes_transferred = bytes_transferred + ? WHERE id = ?').run(
      f?.size_bytes || 0,
      link.id
    );
    req.query.share_token = req.params.token;
    void serveFileContent(req, res, link.file_id, { download: true });
  });

  // ─── API Keys ────────────────────────────────────────────────────

  router.get('/api/v1/api-keys', requireAuth, (req: AuthedRequest, res) => {
    const keys = db
      .prepare(
        `SELECT id, name, key_prefix, scopes, ip_allowlist, rate_limit_per_min, expires_at, last_used_at, request_count, revoked_at, created_at
         FROM api_keys WHERE owner_id = ? ORDER BY created_at DESC`
      )
      .all(req.authUser!.id);
    res.json({ api_keys: keys });
  });

  router.post('/api/v1/api-keys', requireAuth, (req: AuthedRequest, res) => {
    const { name, scopes, ip_allowlist, rate_limit_per_min, expires_in_days } = req.body || {};
    const cleanName = typeof name === 'string' && name.trim() ? name.trim().slice(0, 80) : '';
    if (!cleanName) {
      res.status(400).json({ error: 'Vui lòng đặt tên cho API Key.' });
      return;
    }
    const rawKey = `dc_live_${randomToken(28)}`;
    const prefix = rawKey.slice(0, 14);
    const hash = sha256Hex(rawKey);
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    const expiresAt =
      expires_in_days && Number(expires_in_days) > 0
        ? new Date(Date.now() + Number(expires_in_days) * 86_400_000).toISOString()
        : null;
    const scopeStr =
      Array.isArray(scopes) && scopes.length > 0
        ? scopes.map(String).join(',')
        : 'files:read,files:write';
    const rateLimit = Math.min(2000, Math.max(10, Number(rate_limit_per_min || 120)));

    db.prepare(
      `INSERT INTO api_keys (id, owner_id, name, key_prefix, key_hash, scopes, ip_allowlist, rate_limit_per_min, expires_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(id, req.authUser!.id, cleanName, prefix, hash, scopeStr, typeof ip_allowlist === 'string' ? ip_allowlist.trim() : '', rateLimit, expiresAt, now);

    writeAuditLog(db, {
      actorId: req.authUser!.id,
      actorEmail: req.authUser!.email,
      action: 'api_key.create',
      resourceType: 'api_key',
      resourceId: id,
      requestId: req.requestId,
      ipAddress: req.ip,
      statusCode: 201,
      detail: cleanName,
    });

    res.status(201).json({
      api_key: {
        id,
        name: cleanName,
        key_prefix: prefix,
        secret_key: rawKey, // Displayed ONLY ONCE upon creation
        scopes: scopeStr,
        rate_limit_per_min: rateLimit,
        expires_at: expiresAt,
        created_at: now,
      },
    });
  });

  router.delete('/api/v1/api-keys/:id', requireAuth, (req: AuthedRequest, res) => {
    const result = db
      .prepare('UPDATE api_keys SET revoked_at = ? WHERE id = ? AND owner_id = ?')
      .run(new Date().toISOString(), req.params.id, req.authUser!.id);
    if (result.changes === 0) {
      res.status(404).json({ error: 'Không tìm thấy API Key.' });
      return;
    }
    res.json({ revoked: true });
  });

  // ─── Admin: System Overview & Real Analytics ─────────────────────

  router.get('/api/v1/admin/stats', requireAdmin, (_req, res) => {
    const todayKey = new Date().toISOString().slice(0, 10);

    const totalUsers = (db.prepare('SELECT COUNT(*) as c FROM users').get() as { c: number }).c;
    const totalFiles = (db.prepare('SELECT COUNT(*) as c FROM files WHERE deleted_at IS NULL').get() as { c: number }).c;
    const totalStorageBytes = (
      db.prepare('SELECT COALESCE(SUM(size_bytes), 0) as s FROM files WHERE deleted_at IS NULL').get() as { s: number }
    ).s;
    const todayAddedBytes = (
      db.prepare('SELECT COALESCE(SUM(upload_bytes), 0) as s FROM daily_usage WHERE date_key = ?').get(todayKey) as { s: number }
    ).s;

    const usageTotals = db
      .prepare(
        `SELECT
          COALESCE(SUM(upload_bytes), 0) as upload_bytes,
          COALESCE(SUM(download_bytes), 0) as download_bytes,
          COALESCE(SUM(upload_count), 0) as upload_count,
          COALESCE(SUM(download_count), 0) as download_count,
          COALESCE(SUM(image_views), 0) as image_views
         FROM daily_usage`
      )
      .get() as Record<string, number>;

    const jobsRunning = (db.prepare("SELECT COUNT(*) as c FROM background_jobs WHERE status IN ('queued', 'running')").get() as { c: number }).c;
    const jobsFailed = (db.prepare("SELECT COUNT(*) as c FROM background_jobs WHERE status = 'failed'").get() as { c: number }).c;

    // Latency percentiles from real access_logs
    const recentLogs = db
      .prepare('SELECT latency_ms, status_code, source FROM access_logs ORDER BY created_at DESC LIMIT 1000')
      .all() as Array<{ latency_ms: number; status_code: number; source: string }>;
    const latencies = recentLogs.map((r) => Number(r.latency_ms)).sort((a, b) => a - b);
    const pct = (p: number) =>
      latencies.length > 0 ? latencies[Math.min(latencies.length - 1, Math.floor((p / 100) * latencies.length))] : 0;

    const http4xx = recentLogs.filter((r) => r.status_code >= 400 && r.status_code < 500).length;
    const http5xx = recentLogs.filter((r) => r.status_code >= 500).length;
    const http429 = recentLogs.filter((r) => r.status_code === 429).length;

    // Time-series usage (last 14 days)
    const dailySeries = db
      .prepare(
        `SELECT date_key, SUM(upload_bytes) as upload_bytes, SUM(download_bytes) as download_bytes,
                SUM(upload_count) as uploads, SUM(download_count) as downloads, SUM(image_views) as image_views
         FROM daily_usage GROUP BY date_key ORDER BY date_key ASC LIMIT 30`
      )
      .all();

    // Hourly requests from access_logs
    const hourlySeries = db
      .prepare(
        `SELECT substr(created_at, 1, 13) as hour_bucket, COUNT(*) as requests,
                SUM(CASE WHEN status_code >= 400 THEN 1 ELSE 0 END) as errors
         FROM access_logs GROUP BY hour_bucket ORDER BY hour_bucket DESC LIMIT 24`
      )
      .all()
      .reverse();

    // Top accessed files
    const topFiles = db
      .prepare(
        `SELECT id, display_name, mime_type, size_bytes, access_count, download_count, visibility
         FROM files WHERE deleted_at IS NULL ORDER BY access_count DESC LIMIT 8`
      )
      .all();

    // Top API keys
    const topApiKeys = db
      .prepare(
        `SELECT ak.id, ak.name, ak.key_prefix, ak.request_count, ak.last_used_at, u.email as owner_email
         FROM api_keys ak JOIN users u ON u.id = ak.owner_id ORDER BY ak.request_count DESC LIMIT 8`
      )
      .all();

    // Storage breakdown by file category
    const allFilesMeta = db
      .prepare('SELECT mime_type, display_name, size_bytes FROM files WHERE deleted_at IS NULL')
      .all() as Array<{ mime_type: string; display_name: string; size_bytes: number }>;
    const catTotals: Record<string, { bytes: number; count: number }> = {
      image: { bytes: 0, count: 0 },
      video: { bytes: 0, count: 0 },
      audio: { bytes: 0, count: 0 },
      document: { bytes: 0, count: 0 },
      archive: { bytes: 0, count: 0 },
      other: { bytes: 0, count: 0 },
    };
    for (const f of allFilesMeta) {
      const cat = classifyFileCategory(f.mime_type, f.display_name);
      catTotals[cat].bytes += Number(f.size_bytes);
      catTotals[cat].count += 1;
    }

    // Real OS server health metrics
    const totalMem = os.totalmem();
    const freeMem = os.freemem();
    const usedMem = totalMem - freeMem;
    const loadAvg = os.loadavg();
    const cpuCount = os.cpus().length || 1;
    const cpuPct = Math.min(100, Number(((loadAvg[0] / cpuCount) * 100).toFixed(1)));
    const memPct = Number(((usedMem / totalMem) * 100).toFixed(1));
    let diskStats: { total: number; free: number; usedPct: number } | null = null;
    try {
      const sfs = fs.statfsSync(process.cwd());
      const totalDisk = sfs.blocks * sfs.bsize;
      const freeDisk = sfs.bavail * sfs.bsize;
      diskStats = {
        total: totalDisk,
        free: freeDisk,
        usedPct: totalDisk > 0 ? Number((((totalDisk - freeDisk) / totalDisk) * 100).toFixed(1)) : 0,
      };
    } catch {
      diskStats = null;
    }

    const cacheStats = streamChunkCache.stats();
    const settingsRows = db.prepare('SELECT key, value FROM system_settings').all() as Array<{ key: string; value: string }>;
    const settings: Record<string, string> = {};
    for (const r of settingsRows) {
      if (!r.key.endsWith('_encrypted')) settings[r.key] = r.value;
    }

    res.json({
      overview: {
        total_users: totalUsers,
        total_files: totalFiles,
        total_storage_bytes: totalStorageBytes,
        today_added_bytes: todayAddedBytes,
        total_uploads: Number(usageTotals?.upload_count || 0),
        total_downloads: Number(usageTotals?.download_count || 0),
        total_image_views: Number(usageTotals?.image_views || 0),
        upload_bandwidth_bytes: Number(usageTotals?.upload_bytes || 0),
        download_bandwidth_bytes: Number(usageTotals?.download_bytes || 0),
        cache_hit_rate: cacheStats.hitRate,
        cache_bytes: cacheStats.bytes,
        cache_max_bytes: cacheStats.maxBytes,
        jobs_running: jobsRunning,
        jobs_failed: jobsFailed,
      },
      traffic: {
        origin_requests: recentLogs.length,
        cdn_requests: null, // Explicitly null -> UI shows "Chưa có dữ liệu" when external CDN logs aren't connected
        latency_p50_ms: pct(50),
        latency_p95_ms: pct(95),
        latency_p99_ms: pct(99),
        http_4xx: http4xx,
        http_5xx: http5xx,
        http_429: http429,
      },
      server: {
        cpu_percent: cpuPct,
        cpu_cores: cpuCount,
        ram_percent: memPct,
        ram_used_bytes: usedMem,
        ram_total_bytes: totalMem,
        disk: diskStats,
        uptime_seconds: Math.floor(process.uptime()),
        database_status: 'connected (SQLite WAL)',
        redis_status: process.env.REDIS_URL ? 'configured (Docker worker)' : 'not_connected',
        queue_depth: jobsRunning,
      },
      charts: {
        daily_usage: dailySeries,
        hourly_requests: hourlySeries,
        storage_by_category: Object.entries(catTotals).map(([category, val]) => ({
          category,
          bytes: val.bytes,
          count: val.count,
        })),
        top_files: topFiles,
        top_api_keys: topApiKeys,
      },
      settings,
    });
  });

  // ─── Admin: Users Management ─────────────────────────────────────

  router.get('/api/v1/admin/users', requireAdmin, (_req, res) => {
    const users = db
      .prepare(
        `SELECT u.id, u.email, u.display_name, u.role, u.quota_bytes, u.bandwidth_quota_bytes, u.is_active, u.created_at,
          (SELECT COUNT(*) FROM files f WHERE f.owner_id = u.id AND f.deleted_at IS NULL) as file_count,
          (SELECT COALESCE(SUM(f.size_bytes), 0) FROM files f WHERE f.owner_id = u.id AND f.deleted_at IS NULL) as used_bytes
         FROM users u ORDER BY u.created_at DESC`
      )
      .all();
    res.json({ users });
  });

  router.patch('/api/v1/admin/users/:id', requireAdmin, (req: AuthedRequest, res) => {
    const targetId = String(req.params.id);
    const { role, quota_bytes, bandwidth_quota_bytes, is_active } = req.body || {};
    const target = db.prepare('SELECT id, role FROM users WHERE id = ?').get(targetId) as { id: string; role: string } | undefined;
    if (!target) {
      res.status(404).json({ error: 'Không tìm thấy người dùng.' });
      return;
    }

    if (targetId === req.authUser!.id && (is_active === false || role === 'user')) {
      res.status(400).json({ error: 'Không thể tự hạ quyền hoặc khóa tài khoản quản trị đang đăng nhập.' });
      return;
    }

    const now = new Date().toISOString();
    const finalRole = role === 'admin' || role === 'user' ? role : target.role;
    if (role === 'admin' || role === 'user') {
      db.prepare('UPDATE users SET role = ?, updated_at = ? WHERE id = ?').run(role, now, targetId);
    }
    // 0 / null / "unlimited" = no storage limit. Administrators are always unlimited.
    if (finalRole === 'admin') {
      db.prepare('UPDATE users SET quota_bytes = 0, updated_at = ? WHERE id = ?').run(now, targetId);
    } else if (quota_bytes !== undefined) {
      const unlimited = quota_bytes === null || quota_bytes === 'unlimited' || Number(quota_bytes) === 0;
      const bytes = unlimited ? 0 : Math.round(Number(quota_bytes));
      if (!unlimited && (!Number.isFinite(bytes) || bytes < 1024 * 1024)) {
        res.status(400).json({ error: 'Hạn mức không hợp lệ (tối thiểu 1 MiB, hoặc chọn Không giới hạn).' });
        return;
      }
      db.prepare('UPDATE users SET quota_bytes = ?, updated_at = ? WHERE id = ?').run(bytes, now, targetId);
    } else if (role === 'user' && target.role === 'admin') {
      // Demoted administrators fall back to the default member quota.
      db.prepare('UPDATE users SET quota_bytes = ?, updated_at = ? WHERE id = ?').run(defaultUserQuota(), now, targetId);
    }
    if (bandwidth_quota_bytes !== undefined && Number.isFinite(Number(bandwidth_quota_bytes))) {
      db.prepare('UPDATE users SET bandwidth_quota_bytes = ?, updated_at = ? WHERE id = ?').run(
        Number(bandwidth_quota_bytes),
        now,
        targetId
      );
    }
    if (typeof is_active === 'boolean') {
      db.prepare('UPDATE users SET is_active = ?, updated_at = ? WHERE id = ?').run(is_active ? 1 : 0, now, targetId);
    }

    writeAuditLog(db, {
      actorId: req.authUser!.id,
      actorEmail: req.authUser!.email,
      action: 'admin.user_update',
      resourceType: 'user',
      resourceId: targetId,
      requestId: req.requestId,
      ipAddress: req.ip,
    });
    res.json({ ok: true });
  });

  // ─── Admin: Storage Providers & DisCloud Legacy Import ───────────

  router.get('/api/v1/admin/storage-providers', requireAdmin, (_req, res) => {
    const rows = db
      .prepare(
        `SELECT sp.id, sp.name, sp.provider_type, sp.is_default, sp.accept_uploads, sp.quota_bytes,
                sp.chunk_size_bytes, sp.status, sp.last_error, sp.last_latency_ms, sp.created_at, sp.updated_at,
                (SELECT COUNT(*) FROM storage_objects so WHERE so.provider_id = sp.id) as object_count,
                (SELECT COALESCE(SUM(so.size_bytes), 0) FROM storage_objects so WHERE so.provider_id = sp.id) as used_bytes
         FROM storage_providers sp ORDER BY sp.is_default DESC, sp.created_at ASC`
      )
      .all();
    res.json({
      providers: rows.map((r: Record<string, unknown>) => ({
        ...r,
        is_default: Boolean(r.is_default),
        accept_uploads: Boolean(r.accept_uploads),
        // Secrets are NEVER returned to the UI
        has_credentials: r.provider_type !== 'local',
      })),
    });
  });

  router.post('/api/v1/admin/storage-providers', requireAdmin, (req: AuthedRequest, res) => {
    const { name, provider_type, endpoint, bucket, region, access_key, secret_key, quota_bytes, chunk_size_bytes } = req.body || {};
    const validTypes = ['local', 's3', 'r2', 'minio', 'discord_webhook', 'discloud_legacy'];
    if (!name || !validTypes.includes(provider_type)) {
      res.status(400).json({ error: 'Tên hoặc loại storage provider không hợp lệ.' });
      return;
    }

    const secretConfig: Record<string, string> = {};
    if (endpoint) secretConfig.endpoint = String(endpoint).trim();
    if (bucket) secretConfig.bucket = String(bucket).trim();
    if (region) secretConfig.region = String(region).trim();
    if (access_key) secretConfig.access_key = String(access_key).trim();
    if (secret_key) secretConfig.secret_key = String(secret_key).trim();

    const id = `${provider_type}-${crypto.randomBytes(4).toString('hex')}`;
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO storage_providers (
        id, name, provider_type, config_encrypted, is_default, accept_uploads,
        quota_bytes, chunk_size_bytes, status, created_at, updated_at
      ) VALUES (?, ?, ?, ?, 0, 1, ?, ?, 'configured', ?, ?)`
    ).run(
      id,
      String(name).trim().slice(0, 80),
      provider_type,
      encryptSecretString(JSON.stringify(secretConfig)),
      quota_bytes ? Number(quota_bytes) : null,
      chunk_size_bytes ? Number(chunk_size_bytes) : 8 * 1024 * 1024,
      now,
      now
    );

    writeAuditLog(db, {
      actorId: req.authUser!.id,
      actorEmail: req.authUser!.email,
      action: 'admin.storage_provider_create',
      resourceType: 'storage_provider',
      resourceId: id,
      requestId: req.requestId,
      ipAddress: req.ip,
      statusCode: 201,
      detail: `${name} (${provider_type})`,
    });

    res.status(201).json({ id, name, provider_type, status: 'configured' });
  });

  router.patch('/api/v1/admin/storage-providers/:id', requireAdmin, (req: AuthedRequest, res) => {
    const providerId = String(req.params.id);
    const existing = db.prepare('SELECT * FROM storage_providers WHERE id = ?').get(providerId);
    if (!existing) {
      res.status(404).json({ error: 'Không tìm thấy storage provider.' });
      return;
    }
    const { is_default, accept_uploads, chunk_size_bytes, quota_bytes } = req.body || {};
    const now = new Date().toISOString();

    if (is_default === true) {
      db.prepare('UPDATE storage_providers SET is_default = 0').run();
      db.prepare('UPDATE storage_providers SET is_default = 1, updated_at = ? WHERE id = ?').run(now, providerId);
    }
    if (typeof accept_uploads === 'boolean') {
      db.prepare('UPDATE storage_providers SET accept_uploads = ?, updated_at = ? WHERE id = ?').run(
        accept_uploads ? 1 : 0,
        now,
        providerId
      );
    }
    if (chunk_size_bytes && Number(chunk_size_bytes) >= 262_144) {
      db.prepare('UPDATE storage_providers SET chunk_size_bytes = ?, updated_at = ? WHERE id = ?').run(
        Number(chunk_size_bytes),
        now,
        providerId
      );
    }
    if (quota_bytes !== undefined) {
      db.prepare('UPDATE storage_providers SET quota_bytes = ?, updated_at = ? WHERE id = ?').run(
        quota_bytes ? Number(quota_bytes) : null,
        now,
        providerId
      );
    }

    res.json({ ok: true });
  });

  router.post('/api/v1/admin/storage-providers/:id/test', requireAdmin, async (req: AuthedRequest, res) => {
    const providerId = String(req.params.id);
    const provider = db
      .prepare('SELECT * FROM storage_providers WHERE id = ?')
      .get(providerId) as { id: string; provider_type: string; config_encrypted: string } | undefined;
    if (!provider) {
      res.status(404).json({ error: 'Không tìm thấy storage provider.' });
      return;
    }

    let health;
    if (provider.provider_type === 'local') {
      const adapter = getStorageAdapterForProvider(db, provider.id);
      health = await adapter.getHealth();
    } else if (provider.provider_type === 'discord_webhook') {
      const result = await testDiscordPoolHealth(db);
      health = result.health;
    } else if (provider.provider_type === 'discloud_legacy') {
      health = {
        healthy: true,
        latencyMs: 1.2,
        message: 'DisCloud Legacy metadata parser & AES-256-GCM decryptor ready',
        providerType: 'discloud_legacy',
      };
    } else {
      let endpoint = '';
      try {
        const { decryptSecretString } = await import('./crypto.ts');
        const cfg = JSON.parse(decryptSecretString(provider.config_encrypted)) as { endpoint?: string };
        endpoint = cfg.endpoint || '';
      } catch {
        endpoint = '';
      }
      if (!endpoint) {
        health = { healthy: false, latencyMs: 0, message: 'Chưa cấu hình Endpoint URL.', providerType: provider.provider_type };
      } else {
        health = await testExternalEndpointHealth(endpoint);
      }
    }

    db.prepare('UPDATE storage_providers SET status = ?, last_error = ?, last_latency_ms = ?, updated_at = ? WHERE id = ?').run(
      health.healthy ? 'healthy' : 'error',
      health.healthy ? null : health.message,
      health.latencyMs,
      new Date().toISOString(),
      provider.id
    );

    res.json({ health });
  });

  // DisCloud Legacy Metadata Import (v2, v3, v4.2)
  router.post('/api/v1/admin/legacy/import', requireAdmin, (req: AuthedRequest, res) => {
    const { metadata_json, password, parent_folder_id } = req.body || {};
    let parsedRaw: unknown;
    try {
      parsedRaw = typeof metadata_json === 'string' ? JSON.parse(metadata_json) : metadata_json;
    } catch {
      res.status(400).json({ error: 'Nội dung metadata không phải định dạng JSON hợp lệ.' });
      return;
    }

    let parsed;
    try {
      parsed = parseDisCloudLegacyMetadata(parsedRaw);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Metadata DisCloud không hợp lệ.' });
      return;
    }

    let passwordVerified: boolean | null = null;
    if (typeof password === 'string' && password.trim()) {
      const ok = verifyLegacyMetadataPassword(parsed, password.trim());
      if (!ok) {
        res.status(401).json({ error: 'Mật khẩu giải mã không khớp với key_verifier trong metadata DisCloud.' });
        return;
      }
      passwordVerified = true;
    }

    // Ensure discloud_legacy provider exists
    const now = new Date().toISOString();
    let legacyProvider = db
      .prepare("SELECT id FROM storage_providers WHERE provider_type = 'discloud_legacy' LIMIT 1")
      .get() as { id: string } | undefined;
    if (!legacyProvider) {
      const pid = 'discloud-legacy';
      db.prepare(
        `INSERT INTO storage_providers (id, name, provider_type, config_encrypted, is_default, accept_uploads, chunk_size_bytes, status, created_at, updated_at)
         VALUES (?, 'DisCloud Legacy Storage', 'discloud_legacy', '{}', 0, 0, ?, 'healthy', ?, ?)`
      ).run(pid, parsed.chunk_size, now, now);
      legacyProvider = { id: pid };
    }

    const storageObjectId = crypto.randomUUID();
    const fileId = crypto.randomUUID();
    const versionId = crypto.randomUUID();
    const mimeType = detectMimeType(null, parsed.original_filename);
    const finalName = resolveUniqueFilename(db, req.authUser!.id, parent_folder_id || null, parsed.original_filename);

    db.prepare(
      `INSERT INTO storage_objects (id, provider_id, object_key, size_bytes, encryption_mode, checksum, status, metadata_json, ref_count, created_at)
       VALUES (?, ?, ?, ?, 'discloud-legacy-aes-256-gcm', ?, 'legacy_imported', ?, 1, ?)`
    ).run(
      storageObjectId,
      legacyProvider.id,
      `legacy:${parsed.file_id}`,
      parsed.original_size,
      parsed.original_hash_sha256,
      JSON.stringify({
        legacy_version: parsed.version,
        file_id: parsed.file_id,
        chunk_size: parsed.chunk_size,
        total_chunks: parsed.total_chunks,
        encryption: parsed.encryption, // Never stores plaintext password!
      }),
      now
    );

    for (const ch of parsed.chunks) {
      db.prepare(
        `INSERT INTO file_chunks (id, storage_object_id, chunk_index, object_key, original_size, encrypted_size, checksum, external_url, metadata_json)
         VALUES (?, ?, ?, ?, ?, ?, '', ?, ?)`
      ).run(
        crypto.randomUUID(),
        storageObjectId,
        ch.index,
        `legacy:${parsed.file_id}:${ch.index}`,
        ch.original_size,
        ch.encrypted_size,
        ch.attachment_url,
        JSON.stringify({
          attachment_id: ch.attachment_id,
          message_id: ch.message_id,
          channel_id: ch.channel_id,
          url_expires_at: ch.url_expires_at,
          url_is_expired: ch.url_is_expired,
        })
      );
    }

    db.prepare(
      `INSERT INTO files (id, owner_id, parent_folder_id, original_filename, display_name, mime_type, size_bytes, sha256, storage_object_id, current_version_id, visibility, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'private', 'legacy_imported', ?, ?)`
    ).run(
      fileId,
      req.authUser!.id,
      parent_folder_id || null,
      parsed.original_filename,
      finalName,
      mimeType,
      parsed.original_size,
      parsed.original_hash_sha256,
      storageObjectId,
      versionId,
      now,
      now
    );

    db.prepare(
      `INSERT INTO file_versions (id, file_id, version_number, storage_object_id, size_bytes, sha256, mime_type, updated_by, note, created_at)
       VALUES (?, ?, 1, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      versionId,
      fileId,
      storageObjectId,
      parsed.original_size,
      parsed.original_hash_sha256,
      mimeType,
      req.authUser!.id,
      `Imported from ${parsed.version} (${parsed.total_chunks} chunks)`,
      now
    );

    const expiredChunks = parsed.chunks.filter((c) => c.url_is_expired === true).length;
    writeAuditLog(db, {
      actorId: req.authUser!.id,
      actorEmail: req.authUser!.email,
      action: 'admin.legacy_import',
      resourceType: 'file',
      resourceId: fileId,
      requestId: req.requestId,
      ipAddress: req.ip,
      statusCode: 201,
      detail: `${finalName} (${parsed.version}, ${parsed.total_chunks} chunks, expired=${expiredChunks})`,
    });

    res.status(201).json({
      file_id: fileId,
      filename: finalName,
      legacy_version: parsed.version,
      total_chunks: parsed.total_chunks,
      expired_chunks: expiredChunks,
      password_verified: passwordVerified,
      encryption_algorithm: parsed.encryption.algorithm,
      use_aad: parsed.encryption.use_aad,
    });
  });

  // ─── Admin: Logs & System Settings ───────────────────────────────

  router.get('/api/v1/admin/logs', requireAdmin, (req, res) => {
    const limit = Math.min(200, Math.max(10, Number(req.query.limit || 80)));
    const auditLogs = db
      .prepare('SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT ?')
      .all(limit);
    const accessLogs = db
      .prepare('SELECT * FROM access_logs ORDER BY created_at DESC LIMIT ?')
      .all(limit);
    const jobs = db
      .prepare('SELECT * FROM background_jobs ORDER BY created_at DESC LIMIT 30')
      .all();
    const diagnostics = db.prepare("SELECT id, resource_id, request_id, status_code, detail, created_at FROM audit_logs WHERE action='upload.part' ORDER BY created_at DESC LIMIT ?").all(limit);
    res.json({ audit_logs: auditLogs, access_logs: accessLogs, background_jobs: jobs, upload_diagnostics: diagnostics });
  });

  // ─── Admin-Only Comprehensive System Settings & Discord Multi-Webhook Pool ───

  router.get('/api/v1/admin/settings', requireAdmin, (_req, res) => {
    const rows = db.prepare('SELECT key, value FROM system_settings').all() as Array<{ key: string; value: string }>;
    const map = new Map(rows.map((r) => [r.key, r.value]));
    const botToken = getConfiguredDiscordBotToken(db);
    const encPass = getConfiguredDefaultEncryptionPassword(db);
    const webhooks = toMaskedWebhooks(loadStoredDiscordWebhooks(db));
    const providers = db
      .prepare('SELECT id, name, provider_type, is_default, accept_uploads, status, chunk_size_bytes FROM storage_providers ORDER BY is_default DESC, created_at ASC')
      .all() as Array<Record<string, unknown>>;
    const defaultProvider = providers.find((p) => Boolean(p.is_default));

    res.json({
      settings: {
        // Storage, Chunking & Cache
        default_storage_provider_id: defaultProvider ? String(defaultProvider.id) : 'local-default',
        default_chunk_size_bytes: Number(map.get('default_chunk_size_bytes') || 8 * 1024 * 1024),
        max_upload_size_bytes: Number(map.get('max_upload_size_bytes') || 10 * 1024 * 1024 * 1024),
        cache_max_bytes: Number(map.get('cache_max_bytes') || 64 * 1024 * 1024),
        encrypt_new_uploads_by_default: map.get('encrypt_new_uploads_by_default') === 'true',
        default_encryption_password_configured: Boolean(encPass),

        // Discord Multi-Webhook Pool & Bot Token (Secrets strictly masked!)
        discord_webhooks: webhooks,
        discord_bot_token_configured: Boolean(botToken),
        discord_bot_token_masked: botToken ? maskSecretToken(botToken) : '',
        discord_auto_refresh_enabled: map.get('discord_auto_refresh_enabled') !== 'false',
        discord_max_chunk_mb: Number(map.get('discord_max_chunk_mb') || 8),
        discord_rate_limit_delay_ms: Number(map.get('discord_rate_limit_delay_ms') || 350),
        shared_pool_daily_limit: Number(map.get('shared_pool_daily_limit') || 100_000),
        shared_pool_member_daily_mb: Number(map.get('shared_pool_member_daily_mb') ?? 2048),
        shared_pool_member_max_concurrency: Number(map.get('shared_pool_member_max_concurrency') || 1),
        shared_pool_member_pacing_ms: Number(map.get('shared_pool_member_pacing_ms') ?? 600),
        admin_pool_max_concurrency: Number(map.get('admin_pool_max_concurrency') || 10),

        // Network, Users & Retention
        public_base_url: map.get('public_base_url') || '',
        cdn_base_url: map.get('cdn_base_url') || '',
        cors_allowed_origins: map.get('cors_allowed_origins') || '',
        allow_public_registration: map.get('allow_public_registration') !== 'false',
        default_user_quota_bytes: map.has('default_user_quota_bytes') ? Number(map.get('default_user_quota_bytes')) : 50 * 1024 * 1024 * 1024,
        trash_retention_days: Number(map.get('trash_retention_days') || 30),
        runtime_port: Number(process.env.PORT || 3000),

        // Monitoring Alerts
        alert_cpu_threshold: Number(map.get('alert_cpu_threshold') || 85),
        alert_ram_threshold: Number(map.get('alert_ram_threshold') || 85),
        alert_error_rate_threshold: Number(map.get('alert_error_rate_threshold') || 5),
      },
      providers: providers.map((p) => ({
        ...p,
        is_default: Boolean(p.is_default),
        accept_uploads: Boolean(p.accept_uploads),
      })),
    });
  });

  router.patch('/api/v1/admin/settings', requireAdmin, (req: AuthedRequest, res) => {
    const body = req.body || {};
    const now = new Date().toISOString();
    const stmt = db.prepare(
      'INSERT INTO system_settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at'
    );
    const updatedKeys: string[] = [];

    const savePlain = (key: string, val: string) => {
      stmt.run(key, val, now);
      updatedKeys.push(key);
    };

    // Numeric settings with safe validation bounds
    if (body.trash_retention_days !== undefined) {
      const v = Math.min(365, Math.max(1, Math.round(Number(body.trash_retention_days))));
      if (Number.isFinite(v)) savePlain('trash_retention_days', String(v));
    }
    if (body.max_upload_size_bytes !== undefined) {
      const v = Math.min(100 * 1024 * 1024 * 1024, Math.max(1024 * 1024, Math.round(Number(body.max_upload_size_bytes))));
      if (Number.isFinite(v)) savePlain('max_upload_size_bytes', String(v));
    }
    if (body.default_chunk_size_bytes !== undefined) {
      const v = Math.min(24 * 1024 * 1024, Math.max(256 * 1024, Math.round(Number(body.default_chunk_size_bytes))));
      if (Number.isFinite(v)) savePlain('default_chunk_size_bytes', String(v));
    }
    if (body.cache_max_bytes !== undefined) {
      const v = Math.min(1024 * 1024 * 1024, Math.max(8 * 1024 * 1024, Math.round(Number(body.cache_max_bytes))));
      if (Number.isFinite(v)) {
        savePlain('cache_max_bytes', String(v));
        streamChunkCache.setMaxBytes(v);
      }
    }
    if (body.default_user_quota_bytes !== undefined) {
      const raw = Number(body.default_user_quota_bytes);
      const v = raw === 0 || body.default_user_quota_bytes === null ? 0 : Math.min(1024 * 1024 * 1024 * 1024 * 1024, Math.max(100 * 1024 * 1024, Math.round(raw)));
      if (Number.isFinite(v)) savePlain('default_user_quota_bytes', String(v));
    }
    if (body.discord_max_chunk_mb !== undefined) {
      const v = Math.min(24, Math.max(1, Math.round(Number(body.discord_max_chunk_mb))));
      if (Number.isFinite(v)) {
        savePlain('discord_max_chunk_mb', String(v));
        db.prepare("UPDATE storage_providers SET chunk_size_bytes = ?, updated_at = ? WHERE provider_type = 'discord_webhook'").run(
          v * 1024 * 1024,
          now
        );
      }
    }
    if (body.shared_pool_daily_limit !== undefined) {
      const v = Math.min(10_000_000, Math.max(100, Math.round(Number(body.shared_pool_daily_limit))));
      if (Number.isFinite(v)) savePlain('shared_pool_daily_limit', String(v));
    }
    if (body.shared_pool_member_daily_mb !== undefined) {
      const v = Math.min(1024 * 1024, Math.max(0, Math.round(Number(body.shared_pool_member_daily_mb))));
      if (Number.isFinite(v)) savePlain('shared_pool_member_daily_mb', String(v));
    }
    if (body.shared_pool_member_max_concurrency !== undefined) {
      const v = Math.min(8, Math.max(1, Math.round(Number(body.shared_pool_member_max_concurrency))));
      if (Number.isFinite(v)) savePlain('shared_pool_member_max_concurrency', String(v));
    }
    if (body.shared_pool_member_pacing_ms !== undefined) {
      const v = Math.min(10000, Math.max(0, Math.round(Number(body.shared_pool_member_pacing_ms))));
      if (Number.isFinite(v)) savePlain('shared_pool_member_pacing_ms', String(v));
    }
    if (body.admin_pool_max_concurrency !== undefined) {
      const v = Math.min(50, Math.max(1, Math.round(Number(body.admin_pool_max_concurrency))));
      if (Number.isFinite(v)) savePlain('admin_pool_max_concurrency', String(v));
    }
    if (body.discord_rate_limit_delay_ms !== undefined) {
      const v = Math.min(5000, Math.max(0, Math.round(Number(body.discord_rate_limit_delay_ms))));
      if (Number.isFinite(v)) savePlain('discord_rate_limit_delay_ms', String(v));
    }
    if (body.alert_cpu_threshold !== undefined) {
      const v = Math.min(100, Math.max(10, Math.round(Number(body.alert_cpu_threshold))));
      if (Number.isFinite(v)) savePlain('alert_cpu_threshold', String(v));
    }
    if (body.alert_ram_threshold !== undefined) {
      const v = Math.min(100, Math.max(10, Math.round(Number(body.alert_ram_threshold))));
      if (Number.isFinite(v)) savePlain('alert_ram_threshold', String(v));
    }
    if (body.alert_error_rate_threshold !== undefined) {
      const v = Math.min(100, Math.max(1, Math.round(Number(body.alert_error_rate_threshold))));
      if (Number.isFinite(v)) savePlain('alert_error_rate_threshold', String(v));
    }

    // Boolean settings
    if (typeof body.allow_public_registration === 'boolean') {
      savePlain('allow_public_registration', String(body.allow_public_registration));
    }
    if (typeof body.encrypt_new_uploads_by_default === 'boolean') {
      savePlain('encrypt_new_uploads_by_default', String(body.encrypt_new_uploads_by_default));
    }
    if (typeof body.discord_auto_refresh_enabled === 'boolean') {
      savePlain('discord_auto_refresh_enabled', String(body.discord_auto_refresh_enabled));
    }

    // String network settings
    if (typeof body.public_base_url === 'string') {
      savePlain('public_base_url', body.public_base_url.trim().slice(0, 250));
    }
    if (typeof body.cdn_base_url === 'string') {
      savePlain('cdn_base_url', body.cdn_base_url.trim().slice(0, 250));
    }
    if (typeof body.cors_allowed_origins === 'string') {
      savePlain('cors_allowed_origins', body.cors_allowed_origins.trim().slice(0, 500));
    }

    // Encrypted secrets (NEVER logged in plaintext!)
    if (body.clear_discord_bot_token === true) {
      db.prepare("DELETE FROM system_settings WHERE key = 'discord_bot_token_encrypted'").run();
      updatedKeys.push('discord_bot_token(cleared)');
    } else if (typeof body.discord_bot_token === 'string' && body.discord_bot_token.trim().length > 0) {
      stmt.run('discord_bot_token_encrypted', encryptSecretString(body.discord_bot_token.trim()), now);
      updatedKeys.push('discord_bot_token(updated)');
    }

    if (body.clear_default_encryption_password === true) {
      db.prepare("DELETE FROM system_settings WHERE key = 'default_encryption_password_encrypted'").run();
      updatedKeys.push('default_encryption_password(cleared)');
    } else if (typeof body.default_encryption_password === 'string' && body.default_encryption_password.trim().length > 0) {
      if (body.default_encryption_password.trim().length < 6) {
        res.status(400).json({ error: 'Mật khẩu mã hóa mặc định phải có ít nhất 6 ký tự.' });
        return;
      }
      stmt.run('default_encryption_password_encrypted', encryptSecretString(body.default_encryption_password.trim()), now);
      updatedKeys.push('default_encryption_password(updated)');
    }

    // Default storage provider switch
    if (typeof body.default_storage_provider_id === 'string' && body.default_storage_provider_id.trim()) {
      const targetId = body.default_storage_provider_id.trim();
      const target = db.prepare('SELECT id, provider_type FROM storage_providers WHERE id = ?').get(targetId) as
        | { id: string; provider_type: string }
        | undefined;
      if (!target) {
        res.status(404).json({ error: 'Storage provider mặc định không tồn tại.' });
        return;
      }
      if (target.provider_type === 'discord_webhook') {
        const enabledWebhooks = loadStoredDiscordWebhooks(db).filter((w) => w.enabled);
        if (enabledWebhooks.length === 0) {
          res.status(400).json({ error: 'Cần thêm và bật ít nhất 1 Discord Webhook trước khi đặt làm nơi lưu trữ mặc định.' });
          return;
        }
      }
      db.prepare('UPDATE storage_providers SET is_default = 0').run();
      db.prepare('UPDATE storage_providers SET is_default = 1, accept_uploads = 1, updated_at = ? WHERE id = ?').run(now, targetId);
      updatedKeys.push(`default_storage_provider(${targetId})`);
    }

    writeAuditLog(db, {
      actorId: req.authUser!.id,
      actorEmail: req.authUser!.email,
      action: 'admin.settings_update',
      resourceType: 'system_settings',
      requestId: req.requestId,
      ipAddress: req.ip,
      statusCode: 200,
      detail: updatedKeys.join(', ').slice(0, 300),
    });

    res.json({ ok: true, updated: updatedKeys });
  });

  // Admin-Only Discord Multi-Webhook Pool CRUD & Health Testing
  router.post('/api/v1/admin/discord-webhooks', requireAdmin, (req: AuthedRequest, res) => {
    const raw = String(req.body?.webhooks_input || req.body?.url || '').trim();
    if (!raw) {
      res.status(400).json({ error: 'Vui lòng nhập ít nhất một Discord Webhook URL hoặc nội dung file JSON danh sách webhook.' });
      return;
    }

    let parsed;
    try {
      parsed = parseDiscordWebhooksInput(raw);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Danh sách Discord Webhook không hợp lệ.' });
      return;
    }

    if (parsed.length === 0) {
      res.status(400).json({ error: 'Không tìm thấy Discord Webhook URL hợp lệ nào trong dữ liệu đầu vào.' });
      return;
    }

    const result = addWebhooksToPool(db, parsed);
    const providerId = ensureDiscordStorageProviderRow(db);

    writeAuditLog(db, {
      actorId: req.authUser!.id,
      actorEmail: req.authUser!.email,
      action: 'admin.discord_webhooks_add',
      resourceType: 'discord_webhooks',
      resourceId: providerId,
      requestId: req.requestId,
      ipAddress: req.ip,
      statusCode: 201,
      detail: `Added ${result.added} webhook(s), total=${result.total}`,
    });

    res.status(201).json({
      added: result.added,
      total: result.total,
      provider_id: providerId,
      webhooks: result.webhooks,
    });
  });

  router.patch('/api/v1/admin/discord-webhooks/:id', requireAdmin, (req: AuthedRequest, res) => {
    const id = String(req.params.id);
    const list = loadStoredDiscordWebhooks(db);
    const idx = list.findIndex((w) => w.id === id);
    if (idx === -1) {
      res.status(404).json({ error: 'Không tìm thấy Discord Webhook.' });
      return;
    }
    if (typeof req.body?.enabled === 'boolean') {
      list[idx].enabled = req.body.enabled;
    }
    if (typeof req.body?.label === 'string' && req.body.label.trim()) {
      list[idx].label = req.body.label.trim().slice(0, 60);
    }
    list[idx].updated_at = new Date().toISOString();
    saveStoredDiscordWebhooks(db, list);

    writeAuditLog(db, {
      actorId: req.authUser!.id,
      actorEmail: req.authUser!.email,
      action: 'admin.discord_webhook_update',
      resourceType: 'discord_webhooks',
      resourceId: id,
      requestId: req.requestId,
      ipAddress: req.ip,
      statusCode: 200,
      detail: `${list[idx].label} (enabled=${list[idx].enabled})`,
    });

    res.json({ webhooks: toMaskedWebhooks(list) });
  });

  router.delete('/api/v1/admin/discord-webhooks/:id', requireAdmin, (req: AuthedRequest, res) => {
    const id = String(req.params.id);
    const list = loadStoredDiscordWebhooks(db);
    const next = list.filter((w) => w.id !== id);
    if (next.length === list.length) {
      res.status(404).json({ error: 'Không tìm thấy Discord Webhook.' });
      return;
    }
    saveStoredDiscordWebhooks(db, next);

    writeAuditLog(db, {
      actorId: req.authUser!.id,
      actorEmail: req.authUser!.email,
      action: 'admin.discord_webhook_delete',
      resourceType: 'discord_webhooks',
      resourceId: id,
      requestId: req.requestId,
      ipAddress: req.ip,
      statusCode: 200,
      detail: `Removed webhook ${id}, remaining=${next.length}`,
    });

    res.json({ webhooks: toMaskedWebhooks(next) });
  });

  router.delete('/api/v1/admin/discord-webhooks', requireAdmin, (req: AuthedRequest, res) => {
    const prevCount = loadStoredDiscordWebhooks(db).length;
    saveStoredDiscordWebhooks(db, []);

    // If Discord pool was default provider, safely revert default back to local-default
    const currentDefault = db
      .prepare("SELECT id, provider_type FROM storage_providers WHERE is_default = 1 LIMIT 1")
      .get() as { id: string; provider_type: string } | undefined;
    if (currentDefault?.provider_type === 'discord_webhook') {
      const now = new Date().toISOString();
      db.prepare('UPDATE storage_providers SET is_default = 0').run();
      db.prepare("UPDATE storage_providers SET is_default = 1, updated_at = ? WHERE id = 'local-default'").run(now);
    }

    writeAuditLog(db, {
      actorId: req.authUser!.id,
      actorEmail: req.authUser!.email,
      action: 'admin.discord_webhooks_clear',
      resourceType: 'discord_webhooks',
      requestId: req.requestId,
      ipAddress: req.ip,
      statusCode: 200,
      detail: `Cleared ${prevCount} webhook(s) from pool`,
    });

    res.json({ cleared: prevCount, webhooks: [] });
  });

  router.post('/api/v1/admin/discord-webhooks/test', requireAdmin, async (req: AuthedRequest, res) => {
    const result = await testDiscordPoolHealth(db);
    const providerId = ensureDiscordStorageProviderRow(db);
    db.prepare('UPDATE storage_providers SET status = ?, last_error = ?, last_latency_ms = ?, updated_at = ? WHERE id = ?').run(
      result.health.healthy ? 'healthy' : 'error',
      result.health.healthy ? null : result.health.message,
      result.health.latencyMs,
      new Date().toISOString(),
      providerId
    );
    writeAuditLog(db, {
      actorId: req.authUser!.id,
      actorEmail: req.authUser!.email,
      action: 'admin.discord_webhooks_test',
      resourceType: 'discord_webhooks',
      resourceId: providerId,
      requestId: req.requestId,
      ipAddress: req.ip,
      statusCode: 200,
      detail: result.health.message,
    });
    res.json(result);
  });

  // ─── Discord Infrastructure Builder (Auto-create Servers / Channels / Webhooks) ───

  router.post('/api/v1/admin/discord-infra/verify', requireAdmin, async (req: AuthedRequest, res) => {
    const token = String(req.body?.token || '').trim();
    const guildId = req.body?.guild_id ? String(req.body.guild_id).trim() : undefined;
    const proxyUrl = req.body?.proxy_url ? String(req.body.proxy_url).trim() : undefined;
    if (!token) {
      res.status(400).json({ error: 'Vui lòng nhập Discord Authorization Token.' });
      return;
    }
    const result = await verifyDiscordInfraToken(token, guildId, proxyUrl);
    if (!result.valid) {
      res.status(400).json({ error: result.error || 'Token không hợp lệ.', user: result.user });
      return;
    }
    res.json(result);
  });

  router.post('/api/v1/admin/discord-infra/start', requireAdmin, (req: AuthedRequest, res) => {
    const token = String(req.body?.token || '').trim();
    const proxyUrl = req.body?.proxy_url ? String(req.body.proxy_url).trim() : undefined;
    if (!token) {
      res.status(400).json({ error: 'Vui lòng nhập Discord Authorization Token.' });
      return;
    }
    const mode = req.body?.mode === 'create_guilds' ? 'create_guilds' : 'existing_guild';
    const guildId = req.body?.guild_id ? String(req.body.guild_id).trim() : undefined;
    if (mode === 'existing_guild' && !guildId) {
      res.status(400).json({ error: 'Vui lòng nhập Guild ID (Server ID) hoặc chọn chế độ Tự tạo server mới.' });
      return;
    }
    const numServers = Number(req.body?.num_servers ?? 1);
    const channelsPerServer = Number(req.body?.channels_per_server ?? 10);
    const webhooksPerChannel = Number(req.body?.webhooks_per_channel ?? 5);
    const timeoutSec = Number(req.body?.timeout_sec ?? 3);
    const useCategory = req.body?.use_category !== false;
    const autoImportToPool = req.body?.auto_import_to_pool !== false;

    if (!Number.isFinite(channelsPerServer) || channelsPerServer < 1 || channelsPerServer > 500) {
      res.status(400).json({ error: 'Số kênh mỗi server phải từ 1 đến 500.' });
      return;
    }
    if (!Number.isFinite(webhooksPerChannel) || webhooksPerChannel < 1 || webhooksPerChannel > 15) {
      res.status(400).json({ error: 'Số webhook mỗi kênh phải từ 1 đến 15.' });
      return;
    }
    if (mode === 'create_guilds' && (!Number.isFinite(numServers) || numServers < 1 || numServers > 10)) {
      res.status(400).json({ error: 'Số server tạo mới phải từ 1 đến 10.' });
      return;
    }

    let job;
    try {
      job = startInfraBuildJob(
        {
          token,
          mode,
          guildId,
          numServers,
          channelsPerServer,
          webhooksPerChannel,
          timeoutSec: Number.isFinite(timeoutSec) ? timeoutSec : 3,
          useCategory,
          autoImportToPool,
          proxyUrl,
        },
        (webhooks) => {
          if (!autoImportToPool || webhooks.length === 0) return 0;
          const parsed = parseDiscordWebhooksInput(webhooks.map((w) => w.url).join('\n'));
          if (parsed.length === 0) return 0;
          const added = addWebhooksToPool(db, parsed);
          ensureDiscordStorageProviderRow(db);
          return added.added;
        }
      );
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Cấu hình không hợp lệ.' });
      return;
    }

    writeAuditLog(db, {
      actorId: req.authUser!.id,
      actorEmail: req.authUser!.email,
      action: 'admin.discord_infra_start',
      resourceType: 'discord_infra',
      resourceId: job.id,
      requestId: req.requestId,
      ipAddress: req.ip,
      statusCode: 201,
      detail: `mode=${mode}, plan=${job.plan.num_servers}x${job.plan.channels_per_server}x${job.plan.webhooks_per_channel}`,
    });

    res.status(201).json({ job });
  });

  router.get('/api/v1/admin/discord-infra/jobs', requireAdmin, (_req, res) => {
    res.json({ jobs: listInfraBuildJobs() });
  });

  router.get('/api/v1/admin/discord-infra/jobs/:id', requireAdmin, (req, res) => {
    const job = getInfraBuildJob(String(req.params.id));
    if (!job) {
      res.status(404).json({ error: 'Không tìm thấy tiến trình Discord Infra Builder.' });
      return;
    }
    res.json({ job });
  });

  router.post('/api/v1/admin/discord-infra/jobs/:id/cancel', requireAdmin, (req: AuthedRequest, res) => {
    const job = cancelInfraBuildJob(String(req.params.id));
    if (!job) {
      res.status(404).json({ error: 'Không tìm thấy tiến trình Discord Infra Builder.' });
      return;
    }
    writeAuditLog(db, {
      actorId: req.authUser!.id,
      actorEmail: req.authUser!.email,
      action: 'admin.discord_infra_cancel',
      resourceType: 'discord_infra',
      resourceId: job.id,
      requestId: req.requestId,
      ipAddress: req.ip,
      statusCode: 200,
      detail: `Cancelled job ${job.id}`,
    });
    res.json({ job });
  });

  router.get('/api/v1/admin/discord-infra/jobs/:id/export', requireAdmin, (req, res) => {
    const data = exportInfraBuildJobJson(String(req.params.id));
    if (!data) {
      res.status(404).json({ error: 'Không tìm thấy tiến trình để xuất JSON.' });
      return;
    }
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="discord_infra_${String(req.params.id)}.json"`);
    res.send(JSON.stringify(data, null, 2));
  });

  // ─── Per-User Personal Storage Infrastructure (BYO Discord Webhooks) ───

  router.get('/api/v1/user/storage-settings', requireAuth, (req: AuthedRequest, res) => {
    const userId = req.authUser!.id;
    const webhooks = loadUserWebhooks(db, userId);
    const hasPersonal = hasActiveUserWebhooks(db, userId);
    const useSharedPool = getUserUseSharedPool(db, userId);
    const sharedPoolStats = getSharedPoolDailyStats(db);
    const fallbackProvider = db
      .prepare('SELECT id, name, provider_type, status FROM storage_providers WHERE accept_uploads = 1 LIMIT 1')
      .get() as { id: string; name: string; provider_type: string; status: string } | undefined;

    const poolLimits = getSharedPoolMemberLimits(db);
    const memberUsedBytesToday = getMemberSharedPoolDailyBytes(db, userId);
    const isAdmin = req.authUser!.role === 'admin';
    res.json({
      is_admin: isAdmin,
      direct_upload_enabled: true,
      use_shared_pool: useSharedPool,
      has_personal_webhooks: hasPersonal,
      shared_pool: sharedPoolStats,
      member_pool_limits: {
        ...poolLimits,
        used_bytes_today: memberUsedBytesToday,
        remaining_bytes_today:
          poolLimits.member_daily_bytes > 0
            ? Math.max(0, poolLimits.member_daily_bytes - memberUsedBytesToday)
            : null,
        unlimited: isAdmin || poolLimits.member_daily_bytes === 0,
      },
      fallback_ready: Boolean(fallbackProvider),
      fallback_provider_name: fallbackProvider?.name || null,
      webhooks: toMaskedUserWebhooks(webhooks),
    });
  });

  router.patch('/api/v1/user/storage-settings', requireAuth, (req: AuthedRequest, res) => {
    const userId = req.authUser!.id;
    const { use_shared_pool } = req.body || {};
    if (typeof use_shared_pool !== 'boolean') {
      res.status(400).json({ error: 'Giá trị use_shared_pool phải là boolean.' });
      return;
    }

    setUserUseSharedPool(db, userId, use_shared_pool);
    writeAuditLog(db, {
      actorId: userId,
      actorEmail: req.authUser!.email,
      action: 'user.storage_prefs_update',
      resourceType: 'user_storage_prefs',
      resourceId: userId,
      requestId: req.requestId,
      ipAddress: req.ip,
      statusCode: 200,
      detail: `use_shared_pool=${use_shared_pool}`,
    });

    res.json({
      use_shared_pool,
      has_personal_webhooks: hasActiveUserWebhooks(db, userId),
      shared_pool: getSharedPoolDailyStats(db),
    });
  });

  router.post('/api/v1/user/webhooks', requireAuth, (req: AuthedRequest, res) => {
    const userId = req.authUser!.id;
    const { url, label } = req.body || {};
    if (typeof url !== 'string' || !url.trim()) {
      res.status(400).json({ error: 'Vui lòng nhập URL Discord Webhook.' });
      return;
    }

    try {
      const created = addUserWebhook(db, userId, url, typeof label === 'string' ? label : undefined);
      const all = toMaskedUserWebhooks(loadUserWebhooks(db, userId));
      writeAuditLog(db, {
        actorId: userId,
        actorEmail: req.authUser!.email,
        action: 'user.webhook_add',
        resourceType: 'user_webhooks',
        resourceId: created.id,
        requestId: req.requestId,
        ipAddress: req.ip,
        statusCode: 201,
        detail: `Added personal webhook ${created.label} (${created.webhook_id})`,
      });
      res.status(201).json({
        webhook: created,
        webhooks: all,
        has_personal_webhooks: hasActiveUserWebhooks(db, userId),
      });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'URL Discord Webhook không hợp lệ.',
      });
    }
  });

  router.post('/api/v1/user/webhooks/:id/test', requireAuth, async (req: AuthedRequest, res) => {
    const userId = req.authUser!.id;
    const id = String(req.params.id);
    const owned = loadUserWebhooks(db, userId).some((w) => w.id === id);
    if (!owned) {
      res.status(404).json({ error: 'Không tìm thấy kênh lưu trữ cá nhân.' });
      return;
    }

    try {
      const result = await testUserWebhook(db, userId, id);
      res.json(result);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Kiểm tra webhook thất bại.',
      });
    }
  });

  router.delete('/api/v1/user/webhooks/:id', requireAuth, (req: AuthedRequest, res) => {
    const userId = req.authUser!.id;
    const id = String(req.params.id);
    const deleted = deleteUserWebhook(db, userId, id);
    if (!deleted) {
      res.status(404).json({ error: 'Không tìm thấy kênh lưu trữ cá nhân.' });
      return;
    }
    db.prepare('DELETE FROM user_direct_upload WHERE user_id = ? AND webhook_db_id = ?').run(userId, id);

    const all = toMaskedUserWebhooks(loadUserWebhooks(db, userId));
    writeAuditLog(db, {
      actorId: userId,
      actorEmail: req.authUser!.email,
      action: 'user.webhook_delete',
      resourceType: 'user_webhooks',
      resourceId: id,
      requestId: req.requestId,
      ipAddress: req.ip,
      statusCode: 200,
      detail: `Deleted personal webhook ${id}`,
    });

    res.json({
      deleted: true,
      webhooks: all,
      has_personal_webhooks: hasActiveUserWebhooks(db, userId),
    });
  });

  return router;
}
