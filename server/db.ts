import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { hashPassword } from './crypto.ts';

export const DATA_ROOT = path.resolve(process.env.DISCLOUD_DATA_DIR || path.join(process.cwd(), 'data'));
export const DB_PATH = path.join(DATA_ROOT, 'discloud.db');
export const STORAGE_ROOT = path.resolve(process.env.STORAGE_PATH || path.join(DATA_ROOT, 'storage'));
export const UPLOADS_ROOT = path.join(DATA_ROOT, 'uploads');

let _db: DatabaseSync | null = null;

export function getDb(): DatabaseSync {
  if (_db) return _db;
  fs.mkdirSync(DATA_ROOT, { recursive: true, mode: 0o700 });
  fs.mkdirSync(STORAGE_ROOT, { recursive: true });
  fs.mkdirSync(UPLOADS_ROOT, { recursive: true });

  const db = new DatabaseSync(DB_PATH);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA busy_timeout = 5000;');
  initSchema(db);
  runMigrations(db);
  seedBaseline(db);
  _db = db;
  return db;
}

/**
 * Idempotent, additive-only migrations for databases created before a column existed.
 * CREATE TABLE IF NOT EXISTS leaves pre-existing tables untouched, so new columns added
 * to a table definition must also be migrated in here for already-deployed databases.
 */
function runMigrations(db: DatabaseSync): void {
  const hasColumn = (table: string, column: string): boolean => {
    const cols = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
    return cols.some((c) => c.name === column);
  };
  if (!hasColumn('share_links', 'access_key_hash')) {
    db.exec('ALTER TABLE share_links ADD COLUMN access_key_hash TEXT');
  }
  if (!hasColumn('users', 'idle_logout_minutes')) {
    db.exec('ALTER TABLE users ADD COLUMN idle_logout_minutes INTEGER NOT NULL DEFAULT 0');
  }
  if (!hasColumn('share_links', 'allow_edit')) {
    db.exec('ALTER TABLE share_links ADD COLUMN allow_edit INTEGER NOT NULL DEFAULT 0');
  }
  if (!hasColumn('users', 'referral_code')) {
    db.exec('ALTER TABLE users ADD COLUMN referral_code TEXT');
  }
  if (!hasColumn('users', 'referred_by')) {
    db.exec('ALTER TABLE users ADD COLUMN referred_by TEXT REFERENCES users(id)');
  }
  if (!hasColumn('users', 'bonus_quota_bytes')) {
    db.exec('ALTER TABLE users ADD COLUMN bonus_quota_bytes INTEGER NOT NULL DEFAULT 0');
  }
  if (!hasColumn('users', 'bonus_pool_daily_requests')) {
    db.exec('ALTER TABLE users ADD COLUMN bonus_pool_daily_requests INTEGER NOT NULL DEFAULT 0');
  }
  if (!hasColumn('users', 'bonus_share_links')) {
    db.exec('ALTER TABLE users ADD COLUMN bonus_share_links INTEGER NOT NULL DEFAULT 0');
  }
  if (!hasColumn('users', 'vip_until')) {
    db.exec('ALTER TABLE users ADD COLUMN vip_until TEXT');
  }
  if (!hasColumn('users', 'referral_count')) {
    db.exec('ALTER TABLE users ADD COLUMN referral_count INTEGER NOT NULL DEFAULT 0');
  }
  // Backfill a referral code for every pre-existing user that doesn't have one yet.
  const missingCode = db.prepare('SELECT id FROM users WHERE referral_code IS NULL').all() as Array<{ id: string }>;
  if (missingCode.length > 0) {
    const stmt = db.prepare('UPDATE users SET referral_code = ? WHERE id = ?');
    for (const row of missingCode) {
      stmt.run(crypto.randomBytes(5).toString('hex').toUpperCase(), row.id);
    }
  }
}

export function initSchema(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS roles (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL UNIQUE,
      permissions_json TEXT NOT NULL DEFAULT '{}'
    );

    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE,
      display_name TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'user',
      quota_bytes INTEGER NOT NULL DEFAULT 10737418240,
      bandwidth_quota_bytes INTEGER NOT NULL DEFAULT 107374182400,
      is_active INTEGER NOT NULL DEFAULT 1,
      idle_logout_minutes INTEGER NOT NULL DEFAULT 0,
      referral_code TEXT,
      referred_by TEXT REFERENCES users(id),
      bonus_quota_bytes INTEGER NOT NULL DEFAULT 0,
      bonus_pool_daily_requests INTEGER NOT NULL DEFAULT 0,
      bonus_share_links INTEGER NOT NULL DEFAULT 0,
      vip_until TEXT,
      referral_count INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS storage_providers (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      provider_type TEXT NOT NULL,
      config_encrypted TEXT NOT NULL DEFAULT '{}',
      is_default INTEGER NOT NULL DEFAULT 0,
      accept_uploads INTEGER NOT NULL DEFAULT 1,
      quota_bytes INTEGER,
      chunk_size_bytes INTEGER NOT NULL DEFAULT 8388608,
      status TEXT NOT NULL DEFAULT 'healthy',
      last_error TEXT,
      last_latency_ms REAL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS folders (
      id TEXT PRIMARY KEY,
      owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      parent_folder_id TEXT REFERENCES folders(id) ON DELETE SET NULL,
      name TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      deleted_at TEXT,
      deleted_by TEXT,
      original_parent_id TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_folders_owner_parent ON folders(owner_id, parent_folder_id, deleted_at);

    CREATE TABLE IF NOT EXISTS storage_objects (
      id TEXT PRIMARY KEY,
      provider_id TEXT NOT NULL REFERENCES storage_providers(id),
      object_key TEXT NOT NULL,
      size_bytes INTEGER NOT NULL,
      encryption_mode TEXT NOT NULL DEFAULT 'none',
      checksum TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'ready',
      metadata_json TEXT NOT NULL DEFAULT '{}',
      ref_count INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS files (
      id TEXT PRIMARY KEY,
      owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      parent_folder_id TEXT REFERENCES folders(id) ON DELETE SET NULL,
      original_filename TEXT NOT NULL,
      display_name TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      size_bytes INTEGER NOT NULL,
      sha256 TEXT NOT NULL,
      storage_object_id TEXT NOT NULL REFERENCES storage_objects(id),
      current_version_id TEXT,
      visibility TEXT NOT NULL DEFAULT 'private',
      status TEXT NOT NULL DEFAULT 'ready',
      access_count INTEGER NOT NULL DEFAULT 0,
      download_count INTEGER NOT NULL DEFAULT 0,
      allowed_domains TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      deleted_at TEXT,
      deleted_by TEXT,
      original_parent_id TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_files_owner_folder ON files(owner_id, parent_folder_id, deleted_at);
    CREATE INDEX IF NOT EXISTS idx_files_visibility ON files(visibility, deleted_at);

    CREATE TABLE IF NOT EXISTS file_versions (
      id TEXT PRIMARY KEY,
      file_id TEXT NOT NULL REFERENCES files(id) ON DELETE CASCADE,
      version_number INTEGER NOT NULL,
      storage_object_id TEXT NOT NULL REFERENCES storage_objects(id),
      size_bytes INTEGER NOT NULL,
      sha256 TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      updated_by TEXT NOT NULL REFERENCES users(id),
      note TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_file_versions_file ON file_versions(file_id, version_number DESC);

    CREATE TABLE IF NOT EXISTS file_chunks (
      id TEXT PRIMARY KEY,
      storage_object_id TEXT NOT NULL REFERENCES storage_objects(id) ON DELETE CASCADE,
      chunk_index INTEGER NOT NULL,
      object_key TEXT NOT NULL,
      original_size INTEGER NOT NULL,
      encrypted_size INTEGER NOT NULL,
      checksum TEXT NOT NULL DEFAULT '',
      external_url TEXT,
      metadata_json TEXT NOT NULL DEFAULT '{}'
    );
    CREATE INDEX IF NOT EXISTS idx_file_chunks_obj ON file_chunks(storage_object_id, chunk_index);

    CREATE TABLE IF NOT EXISTS upload_sessions (
      id TEXT PRIMARY KEY,
      owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      parent_folder_id TEXT REFERENCES folders(id) ON DELETE SET NULL,
      provider_id TEXT NOT NULL REFERENCES storage_providers(id),
      filename TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      total_size INTEGER NOT NULL,
      chunk_size INTEGER NOT NULL,
      total_parts INTEGER NOT NULL,
      visibility TEXT NOT NULL DEFAULT 'private',
      encrypt_at_rest INTEGER NOT NULL DEFAULT 0,
      conflict_strategy TEXT NOT NULL DEFAULT 'rename',
      status TEXT NOT NULL DEFAULT 'active',
      file_id TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      expires_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS direct_upload_sessions (
      session_id TEXT PRIMARY KEY REFERENCES upload_sessions(id) ON DELETE CASCADE,
      webhook_db_id TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS url_import_jobs (
      id TEXT PRIMARY KEY,
      owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      url TEXT NOT NULL,
      display_name TEXT,
      parent_folder_id TEXT REFERENCES folders(id) ON DELETE SET NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      total_size INTEGER,
      received_bytes INTEGER NOT NULL DEFAULT 0,
      file_id TEXT,
      error_message TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_url_import_jobs_owner ON url_import_jobs(owner_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS user_direct_upload (
      user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      webhook_db_id TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS auth_sessions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      token_hash TEXT NOT NULL UNIQUE,
      created_at TEXT NOT NULL,
      last_used_at TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      absolute_expires_at TEXT NOT NULL,
      revoked_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_auth_sessions_user ON auth_sessions(user_id);

    CREATE TABLE IF NOT EXISTS upload_part_claims (
      session_id TEXT NOT NULL REFERENCES upload_sessions(id) ON DELETE CASCADE,
      part_index INTEGER NOT NULL,
      claim_token TEXT NOT NULL,
      expires_ms INTEGER NOT NULL,
      PRIMARY KEY(session_id,part_index)
    );

    CREATE TABLE IF NOT EXISTS upload_parts (
      session_id TEXT NOT NULL REFERENCES upload_sessions(id) ON DELETE CASCADE,
      part_index INTEGER NOT NULL,
      size_bytes INTEGER NOT NULL,
      sha256 TEXT NOT NULL,
      part_path TEXT NOT NULL,
      uploaded_at TEXT NOT NULL,
      PRIMARY KEY (session_id, part_index)
    );

    CREATE TABLE IF NOT EXISTS file_permissions (
      id TEXT PRIMARY KEY,
      file_id TEXT NOT NULL REFERENCES files(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      permission TEXT NOT NULL DEFAULT 'view',
      granted_by TEXT NOT NULL REFERENCES users(id),
      created_at TEXT NOT NULL,
      UNIQUE(file_id, user_id)
    );

    CREATE TABLE IF NOT EXISTS share_links (
      id TEXT PRIMARY KEY,
      file_id TEXT NOT NULL REFERENCES files(id) ON DELETE CASCADE,
      created_by TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      token TEXT NOT NULL UNIQUE,
      password_hash TEXT,
      access_key_hash TEXT,
      expires_at TEXT,
      max_downloads INTEGER,
      allow_view INTEGER NOT NULL DEFAULT 1,
      allow_download INTEGER NOT NULL DEFAULT 1,
      allow_edit INTEGER NOT NULL DEFAULT 0,
      view_count INTEGER NOT NULL DEFAULT 0,
      download_count INTEGER NOT NULL DEFAULT 0,
      bytes_transferred INTEGER NOT NULL DEFAULT 0,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_share_links_token ON share_links(token);

    CREATE TABLE IF NOT EXISTS api_keys (
      id TEXT PRIMARY KEY,
      owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      key_prefix TEXT NOT NULL,
      key_hash TEXT NOT NULL UNIQUE,
      scopes TEXT NOT NULL DEFAULT 'files:read,files:write',
      ip_allowlist TEXT NOT NULL DEFAULT '',
      rate_limit_per_min INTEGER NOT NULL DEFAULT 120,
      expires_at TEXT,
      last_used_at TEXT,
      request_count INTEGER NOT NULL DEFAULT 0,
      revoked_at TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS starred_items (
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      item_type TEXT NOT NULL,
      item_id TEXT NOT NULL,
      created_at TEXT NOT NULL,
      PRIMARY KEY (user_id, item_type, item_id)
    );

    CREATE TABLE IF NOT EXISTS tags (
      id TEXT PRIMARY KEY,
      owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      color TEXT NOT NULL DEFAULT '#2563EB',
      UNIQUE(owner_id, name)
    );

    CREATE TABLE IF NOT EXISTS file_tags (
      file_id TEXT NOT NULL REFERENCES files(id) ON DELETE CASCADE,
      tag_id TEXT NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
      PRIMARY KEY (file_id, tag_id)
    );

    CREATE TABLE IF NOT EXISTS background_jobs (
      id TEXT PRIMARY KEY,
      job_type TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'queued',
      payload_json TEXT NOT NULL DEFAULT '{}',
      result_json TEXT NOT NULL DEFAULT '{}',
      error_message TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id TEXT PRIMARY KEY,
      actor_id TEXT,
      actor_email TEXT,
      action TEXT NOT NULL,
      resource_type TEXT NOT NULL,
      resource_id TEXT,
      request_id TEXT,
      ip_address TEXT,
      status_code INTEGER,
      detail TEXT,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_audit_logs_created ON audit_logs(created_at DESC);

    CREATE TABLE IF NOT EXISTS access_logs (
      id TEXT PRIMARY KEY,
      file_id TEXT,
      user_id TEXT,
      api_key_id TEXT,
      method TEXT NOT NULL,
      path TEXT NOT NULL,
      status_code INTEGER NOT NULL,
      latency_ms REAL NOT NULL,
      bytes_sent INTEGER NOT NULL DEFAULT 0,
      source TEXT NOT NULL DEFAULT 'origin',
      request_id TEXT NOT NULL,
      error_reason TEXT,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_access_logs_created ON access_logs(created_at DESC);

    CREATE TABLE IF NOT EXISTS daily_usage (
      date_key TEXT NOT NULL,
      user_id TEXT NOT NULL,
      upload_bytes INTEGER NOT NULL DEFAULT 0,
      download_bytes INTEGER NOT NULL DEFAULT 0,
      upload_count INTEGER NOT NULL DEFAULT 0,
      download_count INTEGER NOT NULL DEFAULT 0,
      image_views INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (date_key, user_id)
    );

    CREATE TABLE IF NOT EXISTS system_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS user_storage_prefs (
      user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      use_shared_pool INTEGER NOT NULL DEFAULT 1,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS user_webhooks (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      label TEXT NOT NULL,
      webhook_id TEXT NOT NULL,
      url_encrypted TEXT NOT NULL,
      channel_id TEXT,
      enabled INTEGER NOT NULL DEFAULT 1,
      status TEXT NOT NULL DEFAULT 'configured',
      last_error TEXT,
      last_latency_ms REAL,
      bytes_stored INTEGER NOT NULL DEFAULT 0,
      upload_count INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(user_id, webhook_id)
    );
    CREATE INDEX IF NOT EXISTS idx_user_webhooks_user ON user_webhooks(user_id);
  `);
}

function seedBaseline(db: DatabaseSync): void {
  const now = new Date().toISOString();

  // Seed roles
  const insertRole = db.prepare('INSERT OR IGNORE INTO roles (id, name, permissions_json) VALUES (?, ?, ?)');
  insertRole.run('role_admin', 'admin', JSON.stringify({ all: true }));
  insertRole.run('role_user', 'user', JSON.stringify({ drive: true, shares: true, api_keys: true }));

  // Seed default Local Storage provider
  const providerCount = db.prepare('SELECT COUNT(*) as c FROM storage_providers').get() as { c: number };
  if (providerCount.c === 0 && process.env.NODE_ENV === 'production') {
    db.prepare(`INSERT INTO storage_providers (id,name,provider_type,config_encrypted,is_default,accept_uploads,chunk_size_bytes,status,created_at,updated_at) VALUES ('discord-webhook-pool','DisCloud Storage','discord_webhook','{}',1,1,?,'configured',?,?)`).run(8*1024*1024,now,now);
  } else if (providerCount.c === 0) {
    db.prepare(
      `INSERT INTO storage_providers (
        id, name, provider_type, config_encrypted, is_default, accept_uploads,
        quota_bytes, chunk_size_bytes, status, last_latency_ms, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      'local-default',
      'Local Disk Storage',
      'local',
      '{}',
      1,
      1,
      null,
      8 * 1024 * 1024,
      'healthy',
      0.8,
      now,
      now
    );
  }

  // Seed default system settings
  const insertSetting = db.prepare('INSERT OR IGNORE INTO system_settings (key, value, updated_at) VALUES (?, ?, ?)');
  insertSetting.run('trash_retention_days', String(process.env.TRASH_RETENTION_DAYS || '30'), now);
  insertSetting.run('max_upload_size_bytes', String(process.env.MAX_UPLOAD_SIZE || String(10 * 1024 * 1024 * 1024)), now);
  insertSetting.run('default_chunk_size_bytes', String(process.env.DEFAULT_CHUNK_SIZE_BYTES || String(8 * 1024 * 1024)), now);
  insertSetting.run('cache_max_bytes', String(process.env.CACHE_MAX_BYTES || String(64 * 1024 * 1024)), now);
  insertSetting.run('default_user_quota_bytes', String(50 * 1024 * 1024 * 1024), now);
  insertSetting.run('encrypt_new_uploads_by_default', 'false', now);
  insertSetting.run('allow_public_registration', process.env.NODE_ENV === 'production' ? 'false' : 'true', now);
  insertSetting.run('public_base_url', String(process.env.PUBLIC_BASE_URL || ''), now);
  insertSetting.run('cdn_base_url', String(process.env.CDN_BASE_URL || ''), now);
  insertSetting.run('cors_allowed_origins', String(process.env.CORS_ALLOWED_ORIGINS || ''), now);
  insertSetting.run('discord_auto_refresh_enabled', 'true', now);
  insertSetting.run('discord_max_chunk_mb', String(process.env.DISCLOUD_CHUNK_SIZE || '8'), now);
  insertSetting.run('discord_rate_limit_delay_ms', '350', now);
  insertSetting.run('alert_cpu_threshold', '85', now);
  insertSetting.run('alert_ram_threshold', '85', now);
  insertSetting.run('alert_error_rate_threshold', '5', now);

  // Optional environment-driven admin bootstrap (never hardcoded passwords!)
  const envEmail = process.env.DISCLOUD_ADMIN_EMAIL?.trim().toLowerCase();
  const envPassword = process.env.DISCLOUD_ADMIN_PASSWORD?.trim();
  const admins = db.prepare("SELECT count(*) AS c FROM users WHERE role = 'admin'").get() as { c: number };
  if (process.env.NODE_ENV === 'production' && admins.c === 0 && (!envEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(envEmail) || !envPassword || envPassword.length < 12)) throw new Error('Set DISCLOUD_ADMIN_EMAIL and DISCLOUD_ADMIN_PASSWORD (12+ characters) for the initial administrator.');
  if (admins.c === 0 && envEmail && envPassword && envPassword.length >= 8) {
    const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(envEmail);
    if (!existing) {
      db.prepare(
        `INSERT INTO users (id, email, display_name, password_hash, role, quota_bytes, bandwidth_quota_bytes, is_active, created_at, updated_at)
         VALUES (?, ?, ?, ?, 'admin', ?, ?, 1, ?, ?)`
      ).run(
        crypto.randomUUID(),
        envEmail,
        'Administrator',
        hashPassword(envPassword),
        0,
        500 * 1024 * 1024 * 1024,
        now,
        now
      );
    }
  }
  // Storage quota 0 means unlimited; administrators are always unlimited.
  db.prepare("UPDATE users SET quota_bytes = 0 WHERE role = 'admin' AND quota_bytes <> 0").run();
}

export function getTodayDateKey(): string {
  return new Date().toISOString().slice(0, 10);
}

export function recordDailyUsage(
  db: DatabaseSync,
  userId: string,
  deltas: {
    uploadBytes?: number;
    downloadBytes?: number;
    uploadCount?: number;
    downloadCount?: number;
    imageViews?: number;
  }
): void {
  const dateKey = getTodayDateKey();
  db.prepare(
    `INSERT INTO daily_usage (date_key, user_id, upload_bytes, download_bytes, upload_count, download_count, image_views)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(date_key, user_id) DO UPDATE SET
       upload_bytes = upload_bytes + excluded.upload_bytes,
       download_bytes = download_bytes + excluded.download_bytes,
       upload_count = upload_count + excluded.upload_count,
       download_count = download_count + excluded.download_count,
       image_views = image_views + excluded.image_views`
  ).run(
    dateKey,
    userId,
    deltas.uploadBytes ?? 0,
    deltas.downloadBytes ?? 0,
    deltas.uploadCount ?? 0,
    deltas.downloadCount ?? 0,
    deltas.imageViews ?? 0
  );
}

export function writeAuditLog(
  db: DatabaseSync,
  entry: {
    actorId?: string | null;
    actorEmail?: string | null;
    action: string;
    resourceType: string;
    resourceId?: string | null;
    requestId?: string | null;
    ipAddress?: string | null;
    statusCode?: number;
    detail?: string;
  }
): void {
  db.prepare(
    `INSERT INTO audit_logs (id, actor_id, actor_email, action, resource_type, resource_id, request_id, ip_address, status_code, detail, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    crypto.randomUUID(),
    entry.actorId ?? null,
    entry.actorEmail ?? null,
    entry.action,
    entry.resourceType,
    entry.resourceId ?? null,
    entry.requestId ?? null,
    entry.ipAddress ?? null,
    entry.statusCode ?? 200,
    entry.detail ?? '',
    new Date().toISOString()
  );
}
