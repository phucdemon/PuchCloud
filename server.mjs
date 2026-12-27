var __defProp = Object.defineProperty;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __esm = (fn, res, err) => function __init() {
  if (err) throw err[0];
  try {
    return fn && (res = (0, fn[__getOwnPropNames(fn)[0]])(fn = 0)), res;
  } catch (e) {
    throw err = [e], e;
  }
};
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};

// server/crypto.ts
var crypto_exports = {};
__export(crypto_exports, {
  CRYPTO_OVERHEAD: () => CRYPTO_OVERHEAD,
  CryptoEngine: () => CryptoEngine,
  NONCE_SIZE: () => NONCE_SIZE,
  PBKDF2_ITERATIONS: () => PBKDF2_ITERATIONS,
  SALT_SIZE: () => SALT_SIZE,
  TAG_SIZE: () => TAG_SIZE,
  decryptDirectChunk: () => decryptDirectChunk,
  decryptSecretString: () => decryptSecretString,
  decryptServerBytes: () => decryptServerBytes,
  directObjectKey: () => directObjectKey,
  encryptSecretString: () => encryptSecretString,
  encryptServerBytes: () => encryptServerBytes,
  hashPassword: () => hashPassword,
  randomToken: () => randomToken,
  sha256Hex: () => sha256Hex,
  signFileAccessUrl: () => signFileAccessUrl,
  signSessionToken: () => signSessionToken,
  verifyFileAccessSignature: () => verifyFileAccessSignature,
  verifyPassword: () => verifyPassword,
  verifySessionToken: () => verifySessionToken
});
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
function loadOrCreateMasterSecret() {
  if (process.env.APP_SECRET && process.env.APP_SECRET.trim().length >= 32) {
    return process.env.APP_SECRET.trim();
  }
  if (process.env.NODE_ENV === "production") throw new Error("Set a strong APP_SECRET (at least 32 characters) in private environment variables.");
  const dataDir = path.resolve(process.env.DISCLOUD_DATA_DIR || path.join(process.cwd(), "data"));
  const keyFile = path.join(dataDir, ".master_key");
  try {
    if (fs.existsSync(keyFile)) {
      const existing = fs.readFileSync(keyFile, "utf8").trim();
      if (existing.length >= 32) {
        return existing;
      }
    }
    fs.mkdirSync(dataDir, { recursive: true });
    const generated = crypto.randomBytes(32).toString("hex");
    fs.writeFileSync(keyFile, generated, { mode: 384 });
    return generated;
  } catch {
    return crypto.randomBytes(32).toString("hex");
  }
}
function encryptServerBytes(plaintext, aadText) {
  const nonce = crypto.randomBytes(NONCE_SIZE);
  const cipher = crypto.createCipheriv("aes-256-gcm", MASTER_KEY, nonce);
  if (aadText) {
    cipher.setAAD(Buffer.from(aadText, "utf8"));
  }
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([nonce, ciphertext, tag]);
}
function decryptServerBytes(encryptedData, aadText) {
  if (encryptedData.length < CRYPTO_OVERHEAD) {
    throw new Error("Encrypted data is truncated or corrupted");
  }
  const nonce = encryptedData.subarray(0, NONCE_SIZE);
  const tag = encryptedData.subarray(encryptedData.length - TAG_SIZE);
  const ciphertext = encryptedData.subarray(NONCE_SIZE, encryptedData.length - TAG_SIZE);
  const decipher = crypto.createDecipheriv("aes-256-gcm", MASTER_KEY, nonce);
  if (aadText) {
    decipher.setAAD(Buffer.from(aadText, "utf8"));
  }
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
}
function directObjectKey(objectKey) {
  return crypto.createHmac("sha256", MASTER_KEY).update("puchcloud-direct-v1:" + objectKey).digest();
}
function decryptDirectChunk(encrypted, objectKey, index) {
  if (encrypted.length < CRYPTO_OVERHEAD) throw new Error("Invalid direct chunk length");
  const decipher = crypto.createDecipheriv("aes-256-gcm", directObjectKey(objectKey), encrypted.subarray(0, NONCE_SIZE));
  decipher.setAAD(Buffer.from(`${objectKey}:${index}`, "utf8"));
  decipher.setAuthTag(encrypted.subarray(-TAG_SIZE));
  return Buffer.concat([decipher.update(encrypted.subarray(NONCE_SIZE, -TAG_SIZE)), decipher.final()]);
}
function encryptSecretString(plain) {
  return encryptServerBytes(Buffer.from(plain, "utf8"), "discloud-secret").toString("base64");
}
function decryptSecretString(encoded) {
  return decryptServerBytes(Buffer.from(encoded, "base64"), "discloud-secret").toString("utf8");
}
function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString("hex");
  const hash = crypto.scryptSync(password, salt, 64, { N: 16384, r: 8, p: 1 }).toString("hex");
  return `scrypt$${salt}$${hash}`;
}
function verifyPassword(password, stored) {
  const parts = stored.split("$");
  if (parts.length !== 3 || parts[0] !== "scrypt") {
    return false;
  }
  const [, salt, expectedHex] = parts;
  const derived = crypto.scryptSync(password, salt, 64, { N: 16384, r: 8, p: 1 });
  const expected = Buffer.from(expectedHex, "hex");
  if (derived.length !== expected.length) {
    return false;
  }
  return crypto.timingSafeEqual(derived, expected);
}
function sha256Hex(data) {
  return crypto.createHash("sha256").update(data).digest("hex");
}
function randomToken(bytes = 32) {
  return crypto.randomBytes(bytes).toString("base64url");
}
function signSessionToken(payload, ttlSeconds = 60 * 60 * 24 * 7) {
  const now = Math.floor(Date.now() / 1e3);
  const full = {
    ...payload,
    iat: now,
    exp: now + ttlSeconds
  };
  const headerB64 = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
  const bodyB64 = Buffer.from(JSON.stringify(full)).toString("base64url");
  const sig = crypto.createHmac("sha256", MASTER_KEY).update(`${headerB64}.${bodyB64}`).digest("base64url");
  return `${headerB64}.${bodyB64}.${sig}`;
}
function verifySessionToken(token) {
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const [headerB64, bodyB64, sigB64] = parts;
  const expected = crypto.createHmac("sha256", MASTER_KEY).update(`${headerB64}.${bodyB64}`).digest();
  const actual = Buffer.from(sigB64, "base64url");
  if (expected.length !== actual.length || !crypto.timingSafeEqual(expected, actual)) {
    return null;
  }
  try {
    const payload = JSON.parse(Buffer.from(bodyB64, "base64url").toString("utf8"));
    if (!payload.sub || typeof payload.exp !== "number") return null;
    if (Math.floor(Date.now() / 1e3) > payload.exp) return null;
    return payload;
  } catch {
    return null;
  }
}
function signFileAccessUrl(fileId, versionId, expiresAtEpochSec) {
  const sig = crypto.createHmac("sha256", MASTER_KEY).update(`file:${fileId}:${versionId}:${expiresAtEpochSec}`).digest("base64url");
  return sig;
}
function verifyFileAccessSignature(fileId, versionId, expiresAtEpochSec, sig) {
  if (!sig || Math.floor(Date.now() / 1e3) > expiresAtEpochSec) {
    return false;
  }
  const expected = Buffer.from(signFileAccessUrl(fileId, versionId, expiresAtEpochSec), "utf8");
  const actual = Buffer.from(sig, "utf8");
  if (expected.length !== actual.length) return false;
  return crypto.timingSafeEqual(expected, actual);
}
var PBKDF2_ITERATIONS, SALT_SIZE, NONCE_SIZE, TAG_SIZE, CRYPTO_OVERHEAD, RUNTIME_SECRET, MASTER_KEY, CryptoEngine;
var init_crypto = __esm({
  "server/crypto.ts"() {
    PBKDF2_ITERATIONS = 2e5;
    SALT_SIZE = 16;
    NONCE_SIZE = 12;
    TAG_SIZE = 16;
    CRYPTO_OVERHEAD = NONCE_SIZE + TAG_SIZE;
    RUNTIME_SECRET = loadOrCreateMasterSecret();
    MASTER_KEY = crypto.createHash("sha256").update(RUNTIME_SECRET).digest();
    CryptoEngine = class {
      constructor(password, salt, iterations = PBKDF2_ITERATIONS) {
        if (!password) {
          throw new Error("Password is required for CryptoEngine");
        }
        this.key = crypto.pbkdf2Sync(Buffer.from(password, "utf8"), salt, iterations, 32, "sha256");
      }
      keyVerifier() {
        return crypto.createHmac("sha256", this.key).update("discloud-v3-key-verify").digest("hex").slice(0, 32);
      }
      encrypt(plaintext, aad) {
        const nonce = crypto.randomBytes(NONCE_SIZE);
        const cipher = crypto.createCipheriv("aes-256-gcm", this.key, nonce);
        if (aad && aad.length > 0) {
          cipher.setAAD(aad);
        }
        const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
        const tag = cipher.getAuthTag();
        return Buffer.concat([nonce, ciphertext, tag]);
      }
      decrypt(encryptedData, aad) {
        if (encryptedData.length < CRYPTO_OVERHEAD) {
          throw new Error("Encrypted chunk is truncated or corrupted");
        }
        const nonce = encryptedData.subarray(0, NONCE_SIZE);
        const tag = encryptedData.subarray(encryptedData.length - TAG_SIZE);
        const ciphertext = encryptedData.subarray(NONCE_SIZE, encryptedData.length - TAG_SIZE);
        try {
          const decipher = crypto.createDecipheriv("aes-256-gcm", this.key, nonce);
          if (aad && aad.length > 0) {
            decipher.setAAD(aad);
          }
          decipher.setAuthTag(tag);
          return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
        } catch {
          throw new Error("Decryption failed: invalid key or tampered chunk");
        }
      }
    };
  }
});

// server.ts
import "dotenv/config";
import fs5 from "node:fs";
import path6 from "node:path";
import express2 from "express";

// server/source-transport.ts
import net from "node:net";
import tls from "node:tls";
import { setTimeout as delay } from "node:timers/promises";
import { Client } from "undici";
var h1FallbackCodes = /* @__PURE__ */ new Set([
  "NGHTTP2_HTTP_1_1_REQUIRED",
  "NGHTTP2_PROTOCOL_ERROR",
  "NGHTTP2_REFUSED_STREAM",
  "NGHTTP2_INTERNAL_ERROR"
]);
function h2ResetCode(error) {
  if (transportCode(error) !== "ERR_HTTP2_STREAM_ERROR") return null;
  const reason = error.message?.match(/\bNGHTTP2_[A-Z0-9_]+\b/)?.[0];
  if (!reason) return null;
  return h1FallbackCodes.has(reason) || [
    "NGHTTP2_ENHANCE_YOUR_CALM",
    "NGHTTP2_INADEQUATE_SECURITY",
    "NGHTTP2_CANCEL",
    "NGHTTP2_FLOW_CONTROL_ERROR",
    "NGHTTP2_SETTINGS_TIMEOUT",
    "NGHTTP2_STREAM_CLOSED",
    "NGHTTP2_FRAME_SIZE_ERROR",
    "NGHTTP2_COMPRESSION_ERROR",
    "NGHTTP2_CONNECT_ERROR"
  ].includes(reason) ? reason : null;
}
var transient = /* @__PURE__ */ new Set(["ECONNRESET", "UND_ERR_SOCKET", "EPIPE", "ETIMEDOUT", "UND_ERR_CONNECT_TIMEOUT", "UND_ERR_HEADERS_TIMEOUT"]);
function transportCode(e) {
  const code = String(e?.code || "");
  return /^[A-Z][A-Z0-9_]{1,63}$/.test(code) ? code : "NETWORK_ERROR";
}
async function openPinned(url, ip, budget, label, method = "GET") {
  const hostname = url.hostname.replace(/^\[|\]$/g, "");
  const family = net.isIP(ip);
  const secure = url.protocol === "https:";
  if (!family || net.isIP(hostname) && ip !== hostname) throw new Error("\u0110\u1ECBa ch\u1EC9 ngu\u1ED3n kh\xF4ng h\u1EE3p l\u1EC7.");
  const start = performance.now();
  let fallbackFrom = null;
  for (let attempt = 1; ; attempt++) {
    let stage = "k\u1EBFt n\u1ED1i TCP";
    let protocol = "";
    let gotHeaders = false;
    const offerH2 = secure && budget.useHttp1OnOrigin !== url.origin;
    const client = new Client(url.origin, {
      allowH2: offerH2,
      pipelining: 1,
      headersTimeout: 25e3,
      bodyTimeout: 6e4,
      connect(_opts, cb) {
        const options = {
          host: hostname,
          port: Number(url.port || (secure ? 443 : 80)),
          family,
          autoSelectFamily: false,
          lookup: ((_h, _opts2, done) => done(null, ip, family))
        };
        const socket = secure ? tls.connect({
          ...options,
          servername: net.isIP(hostname) ? void 0 : hostname,
          rejectUnauthorized: true,
          ALPNProtocols: offerH2 ? ["h2", "http/1.1"] : ["http/1.1"]
        }) : net.connect(options);
        const timer = setTimeout(() => {
          socket.destroy(Object.assign(new Error("Connection timeout"), { code: "ETIMEDOUT" }));
        }, 12e3);
        const fail = (error) => {
          clearTimeout(timer);
          cb(error, null);
        };
        socket.setNoDelay(true);
        socket.once("error", fail);
        if (secure) socket.once("connect", () => {
          stage = "b\u1EAFt tay TLS";
        });
        socket.once(secure ? "secureConnect" : "connect", () => {
          clearTimeout(timer);
          socket.off("error", fail);
          protocol = socket instanceof tls.TLSSocket && socket.alpnProtocol === "h2" ? "HTTP/2" : "HTTP/1.1";
          stage = "ch\u1EDD ph\u1EA3n h\u1ED3i " + protocol;
          cb(null, socket);
        });
      }
    });
    const dispose = () => {
      void client.destroy().catch(() => {
      });
    };
    try {
      const result = await client.request({
        path: url.pathname + url.search,
        method,
        idempotent: false,
        headers: { "user-agent": "PuchCloud/19", accept: "*/*", "accept-encoding": "identity" },
        onInfo: () => {
          gotHeaders = true;
        }
      });
      gotHeaders = true;
      const { body, statusCode } = result;
      body.on("error", () => {
      });
      body.once("close", dispose);
      if (body.closed) dispose();
      return Object.assign(body, { headers: result.headers, statusCode, protocolLabel: protocol, fallbackFrom });
    } catch (error) {
      dispose();
      const code = transportCode(error);
      const reason = h2ResetCode(error);
      const fallback = protocol === "HTTP/2" && reason !== null && h1FallbackCodes.has(reason);
      if (!gotHeaders && budget.remaining > 0 && (fallback || method === "GET" && transient.has(code))) {
        budget.remaining--;
        if (fallback) {
          budget.useHttp1OnOrigin = url.origin;
          fallbackFrom = reason;
        }
        await delay(500);
        continue;
      }
      const first = fallbackFrom && "HTTP/2 \xB7 " + fallbackFrom + " \u2192 HTTP/1.1";
      throw new Error([
        label,
        first,
        stage,
        code,
        reason,
        "IPv" + family,
        "l\u1EA7n " + attempt,
        Math.round(performance.now() - start) + " ms"
      ].filter(Boolean).join(" \xB7 "));
    }
  }
}

// server/api.ts
import { pipeline } from "node:stream/promises";
import { Transform } from "node:stream";
import crypto7 from "node:crypto";
import fs4 from "node:fs";
import os from "node:os";
import path5 from "node:path";
import express from "express";

// server/db.ts
init_crypto();
import fs2 from "node:fs";
import path2 from "node:path";
import crypto2 from "node:crypto";
import { DatabaseSync } from "node:sqlite";
var DATA_ROOT = path2.resolve(process.env.DISCLOUD_DATA_DIR || path2.join(process.cwd(), "data"));
var DB_PATH = path2.join(DATA_ROOT, "discloud.db");
var STORAGE_ROOT = path2.resolve(process.env.STORAGE_PATH || path2.join(DATA_ROOT, "storage"));
var UPLOADS_ROOT = path2.join(DATA_ROOT, "uploads");
var _db = null;
function getDb() {
  if (_db) return _db;
  fs2.mkdirSync(DATA_ROOT, { recursive: true, mode: 448 });
  fs2.mkdirSync(STORAGE_ROOT, { recursive: true });
  fs2.mkdirSync(UPLOADS_ROOT, { recursive: true });
  const db = new DatabaseSync(DB_PATH);
  db.exec("PRAGMA journal_mode = WAL;");
  db.exec("PRAGMA foreign_keys = ON;");
  db.exec("PRAGMA busy_timeout = 5000;");
  initSchema(db);
  runMigrations(db);
  seedBaseline(db);
  _db = db;
  return db;
}
function runMigrations(db) {
  const hasColumn = (table, column) => {
    const cols = db.prepare(`PRAGMA table_info(${table})`).all();
    return cols.some((c) => c.name === column);
  };
  if (!hasColumn("share_links", "access_key_hash")) {
    db.exec("ALTER TABLE share_links ADD COLUMN access_key_hash TEXT");
  }
  if (!hasColumn("users", "idle_logout_minutes")) {
    db.exec("ALTER TABLE users ADD COLUMN idle_logout_minutes INTEGER NOT NULL DEFAULT 0");
  }
  if (!hasColumn("share_links", "allow_edit")) {
    db.exec("ALTER TABLE share_links ADD COLUMN allow_edit INTEGER NOT NULL DEFAULT 0");
  }
  if (!hasColumn("users", "referral_code")) {
    db.exec("ALTER TABLE users ADD COLUMN referral_code TEXT");
  }
  if (!hasColumn("users", "referred_by")) {
    db.exec("ALTER TABLE users ADD COLUMN referred_by TEXT REFERENCES users(id)");
  }
  if (!hasColumn("users", "bonus_quota_bytes")) {
    db.exec("ALTER TABLE users ADD COLUMN bonus_quota_bytes INTEGER NOT NULL DEFAULT 0");
  }
  if (!hasColumn("users", "bonus_pool_daily_requests")) {
    db.exec("ALTER TABLE users ADD COLUMN bonus_pool_daily_requests INTEGER NOT NULL DEFAULT 0");
  }
  if (!hasColumn("users", "bonus_share_links")) {
    db.exec("ALTER TABLE users ADD COLUMN bonus_share_links INTEGER NOT NULL DEFAULT 0");
  }
  if (!hasColumn("users", "vip_until")) {
    db.exec("ALTER TABLE users ADD COLUMN vip_until TEXT");
  }
  if (!hasColumn("users", "referral_count")) {
    db.exec("ALTER TABLE users ADD COLUMN referral_count INTEGER NOT NULL DEFAULT 0");
  }
  const missingCode = db.prepare("SELECT id FROM users WHERE referral_code IS NULL").all();
  if (missingCode.length > 0) {
    const stmt = db.prepare("UPDATE users SET referral_code = ? WHERE id = ?");
    for (const row of missingCode) {
      stmt.run(crypto2.randomBytes(5).toString("hex").toUpperCase(), row.id);
    }
  }
}
function initSchema(db) {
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
function seedBaseline(db) {
  const now = (/* @__PURE__ */ new Date()).toISOString();
  const insertRole = db.prepare("INSERT OR IGNORE INTO roles (id, name, permissions_json) VALUES (?, ?, ?)");
  insertRole.run("role_admin", "admin", JSON.stringify({ all: true }));
  insertRole.run("role_user", "user", JSON.stringify({ drive: true, shares: true, api_keys: true }));
  const providerCount = db.prepare("SELECT COUNT(*) as c FROM storage_providers").get();
  if (providerCount.c === 0 && process.env.NODE_ENV === "production") {
    db.prepare(`INSERT INTO storage_providers (id,name,provider_type,config_encrypted,is_default,accept_uploads,chunk_size_bytes,status,created_at,updated_at) VALUES ('discord-webhook-pool','DisCloud Storage','discord_webhook','{}',1,1,?,'configured',?,?)`).run(8 * 1024 * 1024, now, now);
  } else if (providerCount.c === 0) {
    db.prepare(
      `INSERT INTO storage_providers (
        id, name, provider_type, config_encrypted, is_default, accept_uploads,
        quota_bytes, chunk_size_bytes, status, last_latency_ms, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      "local-default",
      "Local Disk Storage",
      "local",
      "{}",
      1,
      1,
      null,
      8 * 1024 * 1024,
      "healthy",
      0.8,
      now,
      now
    );
  }
  const insertSetting = db.prepare("INSERT OR IGNORE INTO system_settings (key, value, updated_at) VALUES (?, ?, ?)");
  insertSetting.run("trash_retention_days", String(process.env.TRASH_RETENTION_DAYS || "30"), now);
  insertSetting.run("max_upload_size_bytes", String(process.env.MAX_UPLOAD_SIZE || String(10 * 1024 * 1024 * 1024)), now);
  insertSetting.run("default_chunk_size_bytes", String(process.env.DEFAULT_CHUNK_SIZE_BYTES || String(8 * 1024 * 1024)), now);
  insertSetting.run("cache_max_bytes", String(process.env.CACHE_MAX_BYTES || String(64 * 1024 * 1024)), now);
  insertSetting.run("default_user_quota_bytes", String(50 * 1024 * 1024 * 1024), now);
  insertSetting.run("encrypt_new_uploads_by_default", "false", now);
  insertSetting.run("allow_public_registration", process.env.NODE_ENV === "production" ? "false" : "true", now);
  insertSetting.run("public_base_url", String(process.env.PUBLIC_BASE_URL || ""), now);
  insertSetting.run("cdn_base_url", String(process.env.CDN_BASE_URL || ""), now);
  insertSetting.run("cors_allowed_origins", String(process.env.CORS_ALLOWED_ORIGINS || ""), now);
  insertSetting.run("discord_auto_refresh_enabled", "true", now);
  insertSetting.run("discord_max_chunk_mb", String(process.env.DISCLOUD_CHUNK_SIZE || "8"), now);
  insertSetting.run("discord_rate_limit_delay_ms", "350", now);
  insertSetting.run("alert_cpu_threshold", "85", now);
  insertSetting.run("alert_ram_threshold", "85", now);
  insertSetting.run("alert_error_rate_threshold", "5", now);
  const envEmail = process.env.DISCLOUD_ADMIN_EMAIL?.trim().toLowerCase();
  const envPassword = process.env.DISCLOUD_ADMIN_PASSWORD?.trim();
  const admins = db.prepare("SELECT count(*) AS c FROM users WHERE role = 'admin'").get();
  if (process.env.NODE_ENV === "production" && admins.c === 0 && (!envEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(envEmail) || !envPassword || envPassword.length < 12)) throw new Error("Set DISCLOUD_ADMIN_EMAIL and DISCLOUD_ADMIN_PASSWORD (12+ characters) for the initial administrator.");
  if (admins.c === 0 && envEmail && envPassword && envPassword.length >= 8) {
    const existing = db.prepare("SELECT id FROM users WHERE email = ?").get(envEmail);
    if (!existing) {
      db.prepare(
        `INSERT INTO users (id, email, display_name, password_hash, role, quota_bytes, bandwidth_quota_bytes, is_active, created_at, updated_at)
         VALUES (?, ?, ?, ?, 'admin', ?, ?, 1, ?, ?)`
      ).run(
        crypto2.randomUUID(),
        envEmail,
        "Administrator",
        hashPassword(envPassword),
        0,
        500 * 1024 * 1024 * 1024,
        now,
        now
      );
    }
  }
  db.prepare("UPDATE users SET quota_bytes = 0 WHERE role = 'admin' AND quota_bytes <> 0").run();
}
function getTodayDateKey() {
  return (/* @__PURE__ */ new Date()).toISOString().slice(0, 10);
}
function recordDailyUsage(db, userId, deltas) {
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
function writeAuditLog(db, entry) {
  db.prepare(
    `INSERT INTO audit_logs (id, actor_id, actor_email, action, resource_type, resource_id, request_id, ip_address, status_code, detail, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    crypto2.randomUUID(),
    entry.actorId ?? null,
    entry.actorEmail ?? null,
    entry.action,
    entry.resourceType,
    entry.resourceId ?? null,
    entry.requestId ?? null,
    entry.ipAddress ?? null,
    entry.statusCode ?? 200,
    entry.detail ?? "",
    (/* @__PURE__ */ new Date()).toISOString()
  );
}

// server/api.ts
init_crypto();

// server/range.ts
import path3 from "node:path";
import net2 from "node:net";
var RANGE_RE = /^bytes=(\d*)-(\d*)$/;
function parseRangeHeader(rangeHeader, totalSize) {
  if (!rangeHeader || totalSize <= 0) return null;
  const match = RANGE_RE.exec(rangeHeader.trim());
  if (!match) return null;
  const startStr = match[1];
  const endStr = match[2];
  if (startStr === "" && endStr === "") return null;
  let start;
  let end;
  if (startStr === "") {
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
    end: Math.min(end, totalSize - 1)
  };
}
function resolveStreamingRange(rangeHeader, totalSize, opts = {}) {
  if (totalSize <= 0) {
    return { start: 0, end: 0, statusCode: 200, isPartial: false };
  }
  if (!rangeHeader) {
    return {
      start: 0,
      end: totalSize - 1,
      statusCode: 200,
      isPartial: false
    };
  }
  const parsed = parseRangeHeader(rangeHeader, totalSize);
  if (!parsed) return null;
  const match = RANGE_RE.exec(rangeHeader.trim());
  const isOpenEnded = Boolean(match && match[1] !== "" && match[2] === "");
  let end = parsed.end;
  if (!opts.isDownload && isOpenEnded) {
    const chunkSize = Math.max(256 * 1024, opts.chunkSize || 8 * 1024 * 1024);
    const maxWindow = Math.max(chunkSize, opts.maxOpenEndedWindowBytes || chunkSize);
    const currentChunkEnd = (Math.floor(parsed.start / chunkSize) + 1) * chunkSize - 1;
    const minSliceBytes = Math.min(2 * 1024 * 1024, chunkSize);
    const targetEnd = currentChunkEnd - parsed.start + 1 >= minSliceBytes ? currentChunkEnd : parsed.start + maxWindow - 1;
    end = Math.min(parsed.end, targetEnd);
  }
  return {
    start: parsed.start,
    end,
    statusCode: 206,
    isPartial: true
  };
}
var LruChunkCache = class {
  constructor(maxBytes = 64 * 1024 * 1024) {
    this.currentBytes = 0;
    this.cache = /* @__PURE__ */ new Map();
    this.inFlight = /* @__PURE__ */ new Map();
    this.hits = 0;
    this.misses = 0;
    this.maxBytes = Math.max(1024 * 1024, maxBytes);
  }
  setMaxBytes(newMaxBytes) {
    this.maxBytes = Math.max(1024 * 1024, newMaxBytes);
    while (this.currentBytes > this.maxBytes && this.cache.size > 0) {
      const oldestKey = this.cache.keys().next().value;
      if (oldestKey === void 0) break;
      const oldest = this.cache.get(oldestKey);
      this.cache.delete(oldestKey);
      if (oldest) {
        this.currentBytes -= oldest.length;
      }
    }
  }
  get(key) {
    const val = this.cache.get(key);
    if (!val) return void 0;
    this.cache.delete(key);
    this.cache.set(key, val);
    this.hits += 1;
    return val;
  }
  set(key, data) {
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
      if (oldestKey === void 0) break;
      const oldest = this.cache.get(oldestKey);
      this.cache.delete(oldestKey);
      if (oldest) {
        this.currentBytes -= oldest.length;
      }
    }
    this.cache.set(key, data);
    this.currentBytes += data.length;
  }
  async getOrLoad(key, loader) {
    const cached = this.get(key);
    if (cached) {
      return cached;
    }
    const pending = this.inFlight.get(key);
    if (pending) {
      return pending;
    }
    this.misses += 1;
    const promise = loader().then((buf) => {
      this.set(key, buf);
      return buf;
    }).finally(() => {
      this.inFlight.delete(key);
    });
    this.inFlight.set(key, promise);
    return promise;
  }
  deletePrefix(prefix) {
    for (const key of Array.from(this.cache.keys())) {
      if (key.startsWith(prefix)) {
        const val = this.cache.get(key);
        this.cache.delete(key);
        if (val) this.currentBytes -= val.length;
      }
    }
  }
  stats() {
    const total = this.hits + this.misses;
    return {
      entries: this.cache.size,
      bytes: this.currentBytes,
      maxBytes: this.maxBytes,
      hits: this.hits,
      misses: this.misses,
      hitRate: total > 0 ? Number((this.hits / total * 100).toFixed(2)) : 0
    };
  }
};
function safeResolvePath(baseDir, ...segments) {
  const normalizedBase = path3.resolve(baseDir);
  const resolved = path3.resolve(normalizedBase, ...segments);
  if (resolved !== normalizedBase && !resolved.startsWith(normalizedBase + path3.sep)) {
    throw new Error("Path traversal blocked");
  }
  return resolved;
}
function sanitizeDisplayName(name) {
  const cleaned = name.replace(/[\r\n\t\0]/g, "").replace(/[\\/]+/g, "_").trim();
  if (!cleaned || cleaned === "." || cleaned === "..") {
    return "untitled";
  }
  return cleaned.slice(0, 255);
}
function validateExternalUrl(rawUrl, allowedHosts) {
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error("Invalid URL format");
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new Error("Only http and https URLs are permitted");
  }
  const host = parsed.hostname.toLowerCase();
  if (host === "localhost" || host === "::1" || host === "[::1]" || host.endsWith(".local") || host.endsWith(".internal")) {
    throw new Error("Blocked private or loopback host");
  }
  const ipType = net2.isIP(host.replace(/^\[|\]$/g, ""));
  if (ipType === 4) {
    const parts = host.split(".").map((p) => Number.parseInt(p, 10));
    if (parts[0] === 127 || parts[0] === 10 || parts[0] === 0 || parts[0] === 169 && parts[1] === 254 || parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31 || parts[0] === 192 && parts[1] === 168 || parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127) {
      throw new Error("Blocked private or link-local IPv4 address");
    }
  } else if (ipType === 6) {
    const cleanV6 = host.replace(/^\[|\]$/g, "");
    if (cleanV6 === "::1" || cleanV6.startsWith("fc") || cleanV6.startsWith("fd") || cleanV6.startsWith("fe80")) {
      throw new Error("Blocked private or link-local IPv6 address");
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
var EXT_TO_MIME = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".avif": "image/avif",
  ".svg": "image/svg+xml",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".mov": "video/quicktime",
  ".mkv": "video/x-matroska",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".ogg": "audio/ogg",
  ".flac": "audio/flac",
  ".m4a": "audio/mp4",
  ".pdf": "application/pdf",
  ".txt": "text/plain; charset=utf-8",
  ".md": "text/markdown; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".csv": "text/csv; charset=utf-8",
  ".zip": "application/zip",
  ".tar": "application/x-tar",
  ".gz": "application/gzip",
  ".7z": "application/x-7z-compressed",
  ".rar": "application/vnd.rar",
  ".doc": "application/msword",
  ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".xls": "application/vnd.ms-excel",
  ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
};
function detectMimeType(sample, filename, declaredMime) {
  if (sample && sample.length >= 12) {
    if (sample[0] === 137 && sample[1] === 80 && sample[2] === 78 && sample[3] === 71) {
      return "image/png";
    }
    if (sample[0] === 255 && sample[1] === 216 && sample[2] === 255) {
      return "image/jpeg";
    }
    if (sample.subarray(0, 4).toString("ascii") === "GIF8") {
      return "image/gif";
    }
    if (sample.subarray(0, 4).toString("ascii") === "RIFF" && sample.subarray(8, 12).toString("ascii") === "WEBP") {
      return "image/webp";
    }
    if (sample.subarray(0, 4).toString("ascii") === "RIFF" && sample.subarray(8, 12).toString("ascii") === "WAVE") {
      return "audio/wav";
    }
    if (sample.subarray(0, 5).toString("ascii") === "%PDF-") {
      return "application/pdf";
    }
    if (sample[0] === 80 && sample[1] === 75 && (sample[2] === 3 || sample[2] === 5)) {
      const ext2 = path3.extname(filename).toLowerCase();
      if (ext2 === ".docx" || ext2 === ".xlsx") {
        return EXT_TO_MIME[ext2];
      }
      return "application/zip";
    }
    if (sample.subarray(4, 8).toString("ascii") === "ftyp") {
      const brand = sample.subarray(8, 12).toString("ascii");
      if (brand === "avif" || brand === "avis") return "image/avif";
      if (brand === "M4A ") return "audio/mp4";
      return "video/mp4";
    }
    if (sample[0] === 26 && sample[1] === 69 && sample[2] === 223 && sample[3] === 163) {
      return "video/webm";
    }
    if (sample.subarray(0, 3).toString("ascii") === "ID3" || sample[0] === 255 && (sample[1] & 224) === 224) {
      return "audio/mpeg";
    }
    const headText = sample.subarray(0, 256).toString("utf8").trimStart();
    if (headText.startsWith("<svg") || headText.startsWith("<?xml") && headText.includes("<svg")) {
      return "image/svg+xml";
    }
  }
  const ext = path3.extname(filename).toLowerCase();
  if (EXT_TO_MIME[ext]) {
    return EXT_TO_MIME[ext];
  }
  if (declaredMime && declaredMime.includes("/") && !declaredMime.includes("\n")) {
    return declaredMime;
  }
  return "application/octet-stream";
}
function classifyFileCategory(mimeType, filename) {
  const mime = (mimeType || "").toLowerCase();
  if (mime.startsWith("image/")) return "image";
  if (mime.startsWith("video/")) return "video";
  if (mime.startsWith("audio/")) return "audio";
  if (mime.includes("zip") || mime.includes("tar") || mime.includes("gzip") || mime.includes("7z") || mime.includes("rar") || /\.(zip|tar|gz|7z|rar|bz2|xz)$/i.test(filename)) {
    return "archive";
  }
  if (mime.startsWith("text/") || mime.includes("pdf") || mime.includes("json") || mime.includes("xml") || mime.includes("word") || mime.includes("excel") || mime.includes("spreadsheet") || mime.includes("document") || /\.(txt|md|json|csv|pdf|doc|docx|xls|xlsx|ppt|pptx)$/i.test(filename)) {
    return "document";
  }
  return "other";
}
var CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) !== 0 ? 3988292384 ^ c >>> 1 : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();
function crc32(buf) {
  let crc = 4294967295;
  for (let i = 0; i < buf.length; i += 1) {
    crc = CRC_TABLE[(crc ^ buf[i]) & 255] ^ crc >>> 8;
  }
  return (crc ^ 4294967295) >>> 0;
}
function buildZipBuffer(entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;
  for (const entry of entries) {
    const cleanName = entry.name.replace(/^\/+/, "").replace(/\.\.\//g, "");
    const nameBuf = Buffer.from(cleanName, "utf8");
    const data = entry.data;
    const checksum = crc32(data);
    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(67324752, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(2048, 6);
    localHeader.writeUInt16LE(0, 8);
    localHeader.writeUInt16LE(0, 10);
    localHeader.writeUInt16LE(0, 12);
    localHeader.writeUInt32LE(checksum, 14);
    localHeader.writeUInt32LE(data.length, 18);
    localHeader.writeUInt32LE(data.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);
    localParts.push(localHeader, nameBuf, data);
    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(33639248, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(2048, 8);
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
  eocd.writeUInt32LE(101010256, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralDir.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);
  return Buffer.concat([...localParts, centralDir, eocd]);
}

// server/storage.ts
import fs3 from "node:fs";
import path4 from "node:path";
import crypto3 from "node:crypto";
init_crypto();
var streamChunkCache = new LruChunkCache(
  Number(process.env.CACHE_MAX_BYTES || 64 * 1024 * 1024)
);
var LocalStorageAdapter = class {
  constructor(providerId, baseDir) {
    this.providerType = "local";
    this.providerId = providerId;
    this.baseDir = path4.resolve(baseDir || path4.join(STORAGE_ROOT, providerId));
    fs3.mkdirSync(this.baseDir, { recursive: true });
  }
  resolveKey(objectKey) {
    return safeResolvePath(this.baseDir, objectKey);
  }
  async upload(objectKey, data, opts) {
    const targetPath = this.resolveKey(objectKey);
    fs3.mkdirSync(path4.dirname(targetPath), { recursive: true });
    const checksum = crypto3.createHash("sha256").update(data).digest("hex");
    const payload = opts?.encrypt ? encryptServerBytes(data, opts.aad) : data;
    const tmpPath = `${targetPath}.tmp.${crypto3.randomBytes(6).toString("hex")}`;
    await fs3.promises.writeFile(tmpPath, payload);
    await fs3.promises.rename(tmpPath, targetPath);
    return { sizeBytes: data.length, checksum };
  }
  async download(objectKey, opts) {
    const targetPath = this.resolveKey(objectKey);
    const raw = await fs3.promises.readFile(targetPath);
    return opts?.encrypted ? decryptServerBytes(raw, opts.aad) : raw;
  }
  /**
   * Streams only the requested byte range chunk-by-chunk with bounded RAM and AbortSignal support.
   */
  async streamRange(objectKey, start, end, onChunk, opts) {
    let totalSent = 0;
    if (opts?.chunkMeta && opts.chunkMeta.length > 0 && opts.chunkSize) {
      const chunkSize = opts.chunkSize;
      const firstChunk = Math.floor(start / chunkSize);
      const lastChunk = Math.floor(end / chunkSize);
      const chunkMap = new Map(opts.chunkMeta.map((c) => [c.chunk_index, c]));
      for (let idx = firstChunk; idx <= lastChunk; idx += 1) {
        if (opts.signal?.aborted) break;
        const chunk = chunkMap.get(idx);
        if (!chunk) {
          throw new Error(`Missing chunk ${idx} for object ${objectKey}`);
        }
        const cacheKey = `${this.providerId}:${objectKey}:c${idx}`;
        const plainChunk = await streamChunkCache.getOrLoad(cacheKey, async () => {
          const raw = await fs3.promises.readFile(this.resolveKey(chunk.object_key));
          return opts.encrypted ? decryptServerBytes(raw, `${objectKey}:${idx}`) : raw;
        });
        if (opts.signal?.aborted) break;
        const nextChunk = chunkMap.get(idx + 1);
        if (nextChunk) {
          const nextKey = `${this.providerId}:${objectKey}:c${idx + 1}`;
          void streamChunkCache.getOrLoad(nextKey, async () => {
            const rawNext = await fs3.promises.readFile(this.resolveKey(nextChunk.object_key));
            return opts.encrypted ? decryptServerBytes(rawNext, `${objectKey}:${idx + 1}`) : rawNext;
          }).catch(() => {
          });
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
    const targetPath = this.resolveKey(objectKey);
    if (opts?.encrypted) {
      const cacheKey = `${this.providerId}:${objectKey}:full`;
      const plain = await streamChunkCache.getOrLoad(cacheKey, async () => {
        const raw = await fs3.promises.readFile(targetPath);
        return decryptServerBytes(raw, opts.aad);
      });
      const slice = plain.subarray(start, end + 1);
      await onChunk(slice);
      return slice.length;
    }
    const rs = fs3.createReadStream(targetPath, { start, end, highWaterMark: 256 * 1024 });
    const onAbort = () => rs.destroy();
    opts?.signal?.addEventListener("abort", onAbort, { once: true });
    try {
      for await (const rawChunk of rs) {
        if (opts?.signal?.aborted) break;
        const bufChunk = Buffer.isBuffer(rawChunk) ? rawChunk : Buffer.from(rawChunk);
        await onChunk(bufChunk);
        totalSent += bufChunk.length;
      }
    } finally {
      opts?.signal?.removeEventListener("abort", onAbort);
    }
    return totalSent;
  }
  /**
   * Reads a byte range into a single Buffer (for small ranges and ZIP building).
   */
  async readRange(objectKey, start, end, opts) {
    const slices = [];
    await this.streamRange(
      objectKey,
      start,
      end,
      (slice) => {
        slices.push(Buffer.from(slice));
      },
      opts
    );
    return Buffer.concat(slices);
  }
  async delete(objectKey) {
    const targetPath = this.resolveKey(objectKey);
    streamChunkCache.deletePrefix(`${this.providerId}:${objectKey}`);
    try {
      await fs3.promises.unlink(targetPath);
    } catch (err) {
      if (err.code !== "ENOENT") {
        throw err;
      }
    }
  }
  async exists(objectKey) {
    try {
      await fs3.promises.access(this.resolveKey(objectKey));
      return true;
    } catch {
      return false;
    }
  }
  async getMetadata(objectKey) {
    const targetPath = this.resolveKey(objectKey);
    try {
      const stat = await fs3.promises.stat(targetPath);
      const buf = await fs3.promises.readFile(targetPath);
      return {
        objectKey,
        sizeBytes: stat.size,
        checksum: crypto3.createHash("sha256").update(buf).digest("hex"),
        encryptionMode: "none",
        exists: true
      };
    } catch {
      return {
        objectKey,
        sizeBytes: 0,
        checksum: "",
        encryptionMode: "none",
        exists: false
      };
    }
  }
  async getHealth() {
    const t0 = performance.now();
    try {
      await fs3.promises.mkdir(this.baseDir, { recursive: true });
      const probe = path4.join(this.baseDir, `.health_${crypto3.randomBytes(4).toString("hex")}`);
      await fs3.promises.writeFile(probe, "ok");
      await fs3.promises.unlink(probe);
      return {
        healthy: true,
        latencyMs: Number((performance.now() - t0).toFixed(2)),
        message: "Local storage read/write OK",
        providerType: this.providerType
      };
    } catch (err) {
      return {
        healthy: false,
        latencyMs: Number((performance.now() - t0).toFixed(2)),
        message: err instanceof Error ? err.message : "Local storage inaccessible",
        providerType: this.providerType
      };
    }
  }
  async verifyIntegrity(objectKey, expectedSha256, opts) {
    const data = await this.download(objectKey, opts);
    const actual = crypto3.createHash("sha256").update(data).digest("hex");
    return actual === expectedSha256;
  }
  createSignedUrl(fileId, versionId, filename, ttlSeconds, baseUrl) {
    const exp = Math.floor(Date.now() / 1e3) + ttlSeconds;
    const sig = signFileAccessUrl(fileId, versionId, exp);
    const encodedName = encodeURIComponent(filename);
    return `${baseUrl.replace(/\/$/, "")}/files/${fileId}/${versionId}/${encodedName}?exp=${exp}&sig=${sig}`;
  }
};
function getStorageAdapterForProvider(db, providerId) {
  const row = db.prepare("SELECT id, provider_type FROM storage_providers WHERE id = ?").get(providerId);
  const resolvedId = row?.id || "local-default";
  return new LocalStorageAdapter(resolvedId);
}
async function testExternalEndpointHealth(endpoint) {
  const t0 = performance.now();
  try {
    const parsed = validateExternalUrl(endpoint);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5e3);
    try {
      const resp = await fetch(parsed.toString(), { method: "HEAD", signal: controller.signal });
      return {
        healthy: resp.status < 500,
        latencyMs: Number((performance.now() - t0).toFixed(2)),
        message: `HTTP ${resp.status} reachable`,
        providerType: "s3"
      };
    } finally {
      clearTimeout(timer);
    }
  } catch (err) {
    return {
      healthy: false,
      latencyMs: Number((performance.now() - t0).toFixed(2)),
      message: err instanceof Error ? err.message : "Endpoint unreachable",
      providerType: "s3"
    };
  }
}

// server/legacy.ts
init_crypto();
import crypto4 from "node:crypto";
var DISCORD_ALLOWED_CDN_HOSTS = [
  "cdn.discordapp.com",
  "media.discordapp.net",
  "attachments.discordapp.net"
];
function parseDiscordCdnUrl(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    const exParam = parsed.searchParams.get("ex");
    if (!exParam) {
      return { has_signature: false, expires_at: null, is_expired: null };
    }
    const exTs = Number.parseInt(exParam, 16);
    if (!Number.isFinite(exTs)) {
      return { has_signature: true, expires_at: null, is_expired: null };
    }
    return {
      has_signature: true,
      expires_at: new Date(exTs * 1e3).toISOString(),
      is_expired: Date.now() / 1e3 > exTs
    };
  } catch {
    return { has_signature: false, expires_at: null, is_expired: null };
  }
}
function parseDisCloudLegacyMetadata(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("Metadata ph\u1EA3i l\xE0 m\u1ED9t JSON object h\u1EE3p l\u1EC7.");
  }
  const obj = raw;
  const version = typeof obj.version === "string" ? obj.version : "discloud-v2";
  const originalFilenameRaw = obj.original_filename;
  if (typeof originalFilenameRaw !== "string" || !originalFilenameRaw.trim()) {
    throw new Error("Thi\u1EBFu tr\u01B0\u1EDDng original_filename trong metadata DisCloud.");
  }
  const originalSize = Number(obj.original_size);
  const chunkSize = Number(obj.chunk_size);
  const totalChunks = Number(obj.total_chunks);
  if (!Number.isFinite(originalSize) || originalSize < 0) {
    throw new Error("Tr\u01B0\u1EDDng original_size kh\xF4ng h\u1EE3p l\u1EC7.");
  }
  if (!Number.isFinite(chunkSize) || chunkSize <= 0) {
    throw new Error("Tr\u01B0\u1EDDng chunk_size kh\xF4ng h\u1EE3p l\u1EC7.");
  }
  if (!Number.isFinite(totalChunks) || totalChunks <= 0) {
    throw new Error("Tr\u01B0\u1EDDng total_chunks kh\xF4ng h\u1EE3p l\u1EC7.");
  }
  const encObj = obj.encryption;
  if (!encObj || typeof encObj !== "object" || typeof encObj.salt !== "string") {
    throw new Error("Thi\u1EBFu c\u1EA5u h\xECnh m\xE3 h\xF3a (encryption.salt) trong metadata.");
  }
  const saltBytes = Buffer.from(encObj.salt, "base64");
  if (saltBytes.length < 8) {
    throw new Error("Salt m\xE3 h\xF3a kh\xF4ng h\u1EE3p l\u1EC7.");
  }
  const iterations = Number(encObj.iterations ?? PBKDF2_ITERATIONS);
  if (!Number.isFinite(iterations) || iterations < 1e4 || iterations > 2e6) {
    throw new Error("S\u1ED1 v\xF2ng l\u1EB7p PBKDF2 kh\xF4ng n\u1EB1m trong gi\u1EDBi h\u1EA1n an to\xE0n.");
  }
  if (!Array.isArray(obj.chunks) || obj.chunks.length === 0) {
    throw new Error("Danh s\xE1ch chunks tr\u1ED1ng ho\u1EB7c kh\xF4ng h\u1EE3p l\u1EC7.");
  }
  if (obj.chunks.length !== totalChunks) {
    throw new Error(`S\u1ED1 l\u01B0\u1EE3ng chunks (${obj.chunks.length}) kh\xF4ng kh\u1EDBp total_chunks (${totalChunks}).`);
  }
  const chunks = obj.chunks.map((c, i) => {
    if (!c || typeof c !== "object") {
      throw new Error(`Chunk t\u1EA1i v\u1ECB tr\xED ${i} kh\xF4ng h\u1EE3p l\u1EC7.`);
    }
    const item = c;
    const idx = Number(item.index ?? i);
    const url = typeof item.attachment_url === "string" ? item.attachment_url.trim() : "";
    if (!url) {
      throw new Error(`Chunk ${idx} thi\u1EBFu attachment_url.`);
    }
    validateExternalUrl(url, DISCORD_ALLOWED_CDN_HOSTS);
    const cdnInfo = parseDiscordCdnUrl(url);
    return {
      index: idx,
      original_size: Number(item.original_size ?? 0),
      encrypted_size: Number(item.encrypted_size ?? 0),
      attachment_url: url,
      attachment_id: typeof item.attachment_id === "string" ? item.attachment_id : void 0,
      message_id: typeof item.message_id === "string" ? item.message_id : void 0,
      channel_id: typeof item.channel_id === "string" ? item.channel_id : void 0,
      url_expires_at: cdnInfo.expires_at,
      url_is_expired: cdnInfo.is_expired
    };
  });
  chunks.sort((a, b) => a.index - b.index);
  return {
    version,
    file_id: typeof obj.file_id === "string" && obj.file_id ? obj.file_id : crypto4.randomBytes(6).toString("hex"),
    original_filename: sanitizeDisplayName(originalFilenameRaw),
    original_size: originalSize,
    original_hash_sha256: typeof obj.original_hash_sha256 === "string" ? obj.original_hash_sha256 : "",
    chunk_size: chunkSize,
    total_chunks: totalChunks,
    encryption: {
      algorithm: typeof encObj.algorithm === "string" ? encObj.algorithm : "AES-256-GCM",
      use_aad: Boolean(encObj.use_aad ?? (version.includes("3") || version.includes("4"))),
      kdf: typeof encObj.kdf === "string" ? encObj.kdf : "PBKDF2-SHA256",
      iterations,
      salt: encObj.salt,
      key_verifier: typeof encObj.key_verifier === "string" ? encObj.key_verifier : void 0
    },
    chunks
  };
}
function verifyLegacyMetadataPassword(meta, password) {
  const salt = Buffer.from(meta.encryption.salt, "base64");
  const engine = new CryptoEngine(password, salt, meta.encryption.iterations);
  if (!meta.encryption.key_verifier) {
    return true;
  }
  const actual = Buffer.from(engine.keyVerifier(), "utf8");
  const expected = Buffer.from(meta.encryption.key_verifier, "utf8");
  if (actual.length !== expected.length) return false;
  return crypto4.timingSafeEqual(actual, expected);
}

// server/discord_infra_builder.ts
import crypto5 from "node:crypto";
var API_BASE = "https://discord.com/api/v9";
var CHROME_VERSION = "131";
var CHROME_FULL_VERSION = "131.0.0.0";
var CLIENT_BUILD_NUMBER = 348775;
var CHANNEL_TYPE_TEXT = 0;
var CHANNEL_TYPE_CATEGORY = 4;
var CHANNEL_NAME_POOLS = [
  "logs",
  "monitoring",
  "alerts",
  "metrics",
  "health-check",
  "deploy-logs",
  "ci-cd",
  "build-status",
  "error-tracking",
  "uptime",
  "staging-logs",
  "prod-logs",
  "dev-logs",
  "debug",
  "trace",
  "data-sync",
  "backups",
  "archive",
  "storage",
  "cache",
  "data-pipeline",
  "etl-jobs",
  "db-logs",
  "migrations",
  "snapshots",
  "data-warehouse",
  "replication",
  "sync-status",
  "batch-jobs",
  "queue",
  "api-gateway",
  "auth-service",
  "user-service",
  "payment-logs",
  "notifications",
  "webhook-logs",
  "cron-jobs",
  "task-runner",
  "scheduler",
  "workers",
  "service-mesh",
  "load-balancer",
  "cdn-logs",
  "proxy-logs",
  "dns-logs",
  "audit-log",
  "security-events",
  "access-log",
  "firewall",
  "compliance",
  "incident-response",
  "vulnerability-scan",
  "threat-intel",
  "siem",
  "forensics",
  "general",
  "random",
  "off-topic",
  "announcements",
  "resources",
  "sandbox",
  "testing",
  "experiments",
  "temp",
  "scratch"
];
var WEBHOOK_NAME_POOLS = [
  "Logger",
  "Monitor Bot",
  "Alert Manager",
  "Health Checker",
  "Uptime Bot",
  "Error Reporter",
  "Crash Reporter",
  "Performance Monitor",
  "Latency Tracker",
  "Deploy Bot",
  "CI Runner",
  "Build Agent",
  "Release Manager",
  "Config Sync",
  "Docker Agent",
  "K8s Watcher",
  "Terraform Bot",
  "Ansible Runner",
  "Data Sync",
  "Backup Agent",
  "Archive Bot",
  "Cache Manager",
  "DB Monitor",
  "ETL Worker",
  "Pipeline Runner",
  "Batch Processor",
  "Queue Handler",
  "Replication Agent",
  "Snapshot Bot",
  "Migration Runner",
  "Notifier",
  "Webhook Relay",
  "Event Bridge",
  "Message Queue",
  "PubSub Agent",
  "Stream Processor",
  "Event Handler",
  "Callback Handler",
  "API Monitor",
  "Auth Logger",
  "Session Tracker",
  "Rate Limiter",
  "Gateway Bot",
  "Proxy Agent",
  "DNS Updater",
  "SSL Monitor",
  "CDN Purger",
  "GitHub Bot",
  "GitLab CI",
  "Jenkins Agent",
  "Datadog Agent",
  "Grafana Alert",
  "PagerDuty Bot",
  "Sentry Reporter",
  "New Relic Agent",
  "Prometheus Exporter",
  "Slack Bridge",
  "Teams Connector",
  "Jira Sync",
  "Confluence Bot"
];
var SERVER_NAME_POOLS = [
  "Nexus Labs",
  "Vertex Systems",
  "Quantum Core",
  "Orbital Tech",
  "Prism Network",
  "Atlas Platform",
  "Cipher Group",
  "Helix Cloud",
  "Zenith Ops",
  "Flux Engineering",
  "Nova Systems",
  "Pulse Digital",
  "Apex Solutions",
  "Vortex Labs",
  "Echo Platform",
  "Delta Core",
  "Onyx Network",
  "Spark Infrastructure",
  "Iron Cloud",
  "Storm Ops",
  "Project Aurora",
  "Team Horizon",
  "Dev Hub Central",
  "Cloud Ops HQ",
  "Build Pipeline",
  "Data Forge",
  "Service Mesh",
  "Platform Core",
  "Infra Team",
  "Backend Collective",
  "DevOps Central",
  "SRE Hub",
  "Release Train",
  "Deploy Squad",
  "Monitor Station",
  "Log Vault",
  "Node Cluster Alpha",
  "Storage Pool Beta",
  "Compute Grid",
  "Cache Layer",
  "API Gateway Hub",
  "Event Stream",
  "Task Queue",
  "Worker Pool"
];
var jobs = /* @__PURE__ */ new Map();
var MAX_STORED_JOBS = 20;
var MAX_LOGS_PER_JOB = 200;
function pick(arr) {
  return arr[Math.floor(Math.random() * arr.length)];
}
function randInt(min, max) {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}
function randFloat(min, max) {
  return min + Math.random() * (max - min);
}
function buildSuperProperties() {
  const userAgent = `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${CHROME_FULL_VERSION} Safari/537.36`;
  const props = {
    os: "Windows",
    browser: "Chrome",
    device: "",
    system_locale: "en-US",
    browser_user_agent: userAgent,
    browser_version: CHROME_FULL_VERSION,
    os_version: "10",
    referrer: "",
    referring_domain: "",
    referrer_current: "",
    referring_domain_current: "",
    release_channel: "stable",
    client_build_number: CLIENT_BUILD_NUMBER,
    client_event_source: null,
    design_id: 0
  };
  return Buffer.from(JSON.stringify(props)).toString("base64");
}
function buildBrowserHeaders(token) {
  return {
    Accept: "*/*",
    "Accept-Language": "en-US,en;q=0.9",
    "Content-Type": "application/json",
    Origin: "https://discord.com",
    Referer: "https://discord.com/channels/@me",
    "Sec-Ch-Ua": `"Chromium";v="${CHROME_VERSION}", "Not_A Brand";v="24", "Google Chrome";v="${CHROME_VERSION}"`,
    "Sec-Ch-Ua-Mobile": "?0",
    "Sec-Ch-Ua-Platform": '"Windows"',
    "Sec-Fetch-Dest": "empty",
    "Sec-Fetch-Mode": "cors",
    "Sec-Fetch-Site": "same-origin",
    "User-Agent": `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${CHROME_FULL_VERSION} Safari/537.36`,
    "X-Discord-Locale": "en-US",
    "X-Discord-Timezone": "Asia/Ho_Chi_Minh",
    "X-Super-Properties": buildSuperProperties(),
    Authorization: token
  };
}
function validateProxyUrl(raw) {
  if (!raw || !raw.trim()) return void 0;
  const trimmed = raw.trim();
  const parsed = new URL(trimmed);
  if (!["http:", "https:", "socks4:", "socks5:", "socks5h:"].includes(parsed.protocol)) {
    throw new Error("Proxy URL ph\u1EA3i b\u1EAFt \u0111\u1EA7u b\u1EB1ng http://, https://, socks4:// ho\u1EB7c socks5://");
  }
  return trimmed;
}
var DiscordStealthClient = class {
  constructor(token, proxyUrl, isCancelled, onLog, onStat) {
    this.cookies = /* @__PURE__ */ new Map();
    this.gotScrapingFn = null;
    this.engineInitialized = false;
    this.engineName = "initializing";
    this.warmedUp = false;
    this.token = token;
    this.proxyUrl = proxyUrl;
    this.isCancelled = isCancelled;
    this.onLog = onLog;
    this.onStat = onStat;
  }
  async ensureEngine() {
    if (this.engineInitialized) return;
    this.engineInitialized = true;
    try {
      const mod = await import("got-scraping");
      this.gotScrapingFn = mod.gotScraping;
      this.engineName = "got-scraping-h2-chrome131";
    } catch (err) {
      this.gotScrapingFn = null;
      this.engineName = "node-fetch-fallback";
      this.onLog(
        "warn",
        `Kh\xF4ng th\u1EC3 n\u1EA1p got-scraping (${err instanceof Error ? err.message : String(err)}), d\xF9ng fallback fetch.`
      );
    }
  }
  getCookieHeader() {
    if (this.cookies.size === 0) return void 0;
    return Array.from(this.cookies.entries()).map(([k, v]) => `${k}=${v}`).join("; ");
  }
  captureCookiesFromRaw(setCookies) {
    for (const raw of setCookies) {
      const firstPart = raw.split(";")[0];
      const eq = firstPart.indexOf("=");
      if (eq > 0) {
        const name = firstPart.slice(0, eq).trim();
        const val = firstPart.slice(eq + 1).trim();
        if (name && val) this.cookies.set(name, val);
      }
    }
  }
  async doFetch(url, method, headers, body) {
    await this.ensureEngine();
    const cookieHeader = this.getCookieHeader();
    const mergedHeaders = cookieHeader ? { ...headers, Cookie: cookieHeader } : headers;
    if (this.gotScrapingFn) {
      const resp2 = await this.gotScrapingFn({
        url,
        method,
        headers: mergedHeaders,
        body,
        http2: true,
        throwHttpErrors: false,
        followRedirect: true,
        timeout: { request: 2e4 },
        headerGeneratorOptions: {
          browsers: [{ name: "chrome", minVersion: 130, maxVersion: 132 }],
          operatingSystems: ["windows"],
          devices: ["desktop"]
        },
        ...this.proxyUrl ? { proxyUrl: this.proxyUrl } : {}
      });
      const sc = resp2.headers["set-cookie"];
      if (Array.isArray(sc)) this.captureCookiesFromRaw(sc);
      else if (typeof sc === "string") this.captureCookiesFromRaw([sc]);
      const rawBody = typeof resp2.body === "string" ? resp2.body : String(resp2.body ?? "");
      return {
        ok: resp2.statusCode >= 200 && resp2.statusCode < 300,
        status: resp2.statusCode,
        text: async () => rawBody,
        json: async () => JSON.parse(rawBody)
      };
    }
    const resp = await fetch(url, {
      method,
      headers: mergedHeaders,
      body,
      redirect: "follow"
    });
    const anyHeaders = resp.headers;
    const setCookies = typeof anyHeaders.getSetCookie === "function" ? anyHeaders.getSetCookie() : [];
    this.captureCookiesFromRaw(setCookies);
    return resp;
  }
  async sleep(ms) {
    const end = Date.now() + Math.max(0, ms);
    while (Date.now() < end) {
      if (this.isCancelled()) return false;
      const chunk = Math.min(250, end - Date.now());
      await new Promise((r) => setTimeout(r, chunk));
    }
    return !this.isCancelled();
  }
  async warmup() {
    if (this.warmedUp) return;
    await this.ensureEngine();
    this.onLog("info", `TLS Engine: ${this.engineName} \u2014 Warming up session (gi\u1EA3 l\u1EADp Chrome 131 m\u1EDF Discord)...`);
    try {
      const res = await this.doFetch("https://discord.com/app", "GET", {
        "User-Agent": `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${CHROME_FULL_VERSION} Safari/537.36`,
        Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "Accept-Language": "en-US,en;q=0.9"
      });
      await res.text().catch(() => "");
      const cfNames = ["__dcfduid", "__sdcfduid", "__cfruid"].filter((k) => this.cookies.has(k));
      if (cfNames.length > 0) {
        this.onLog("info", `\u0110\xE3 thu th\u1EADp cookies: ${cfNames.join(", ")}`);
      }
      await this.sleep(randFloat(500, 1500));
      const expRes = await this.doFetch(`${API_BASE}/experiments`, "GET", buildBrowserHeaders(this.token));
      await expRes.text().catch(() => "");
      await this.sleep(randFloat(300, 800));
    } catch (err) {
      this.onLog("warn", `Warmup warning (non-fatal): ${err instanceof Error ? err.message : String(err)}`);
    }
    this.warmedUp = true;
  }
  async request(method, endpoint, body) {
    const url = `${API_BASE}${endpoint}`;
    const maxRetries = 5;
    let backoffMs = 1e3;
    for (let attempt = 0; attempt < maxRetries; attempt++) {
      if (this.isCancelled()) {
        return { ok: false, status: 0, data: null };
      }
      this.onStat("requests_made");
      try {
        const res = await this.doFetch(
          url,
          method,
          buildBrowserHeaders(this.token),
          body ? JSON.stringify(body) : void 0
        );
        if (res.status === 429) {
          this.onStat("rate_limits_hit");
          let retryAfter = 5;
          try {
            const j = await res.json();
            if (typeof j.retry_after === "number") retryAfter = j.retry_after;
          } catch {
          }
          const waitSec = retryAfter + randFloat(0.5, 2);
          this.onLog("warn", `[429] Rate limited tr\xEAn ${endpoint}, ch\u1EDD ${waitSec.toFixed(1)}s (l\u1EA7n ${attempt + 1}/${maxRetries})...`);
          const cont = await this.sleep(waitSec * 1e3);
          if (!cont) return { ok: false, status: 429, data: null };
          continue;
        }
        if (res.status >= 500) {
          this.onStat("errors");
          this.onLog("warn", `Discord server error ${res.status}, th\u1EED l\u1EA1i sau ${(backoffMs / 1e3).toFixed(1)}s...`);
          const cont = await this.sleep(backoffMs);
          if (!cont) return { ok: false, status: res.status, data: null };
          backoffMs *= 2;
          continue;
        }
        let data = null;
        const text = await res.text();
        if (text) {
          try {
            data = JSON.parse(text);
          } catch {
            data = text;
          }
        }
        if (res.status === 401) {
          return {
            ok: false,
            status: 401,
            data,
            checkpoint: true,
            checkpointMsg: "Discord tr\u1EA3 v\u1EC1 HTTP 401 (Token b\u1ECB kh\xF3a t\u1EA1m th\u1EDDi / Checkpoint). N\u1EBFu \u0111ang ch\u1EA1y tr\xEAn IP Hostinger (datacenter), h\xE3y \u0111i\u1EC1n Proxy IP d\xE2n c\u01B0 VN ho\u1EB7c ch\u1EA1y script Python tr\xEAn m\xE1y c\xE1 nh\xE2n r\u1ED3i n\u1EA1p file JSON."
          };
        }
        if (res.status === 403) {
          const code = typeof data === "object" && data ? Number(data.code || 0) : 0;
          const msg = typeof data === "object" && data ? String(data.message || "") : String(data || "");
          if (code === 40002 || msg.toLowerCase().includes("captcha") || msg.toLowerCase().includes("verify")) {
            return {
              ok: false,
              status: 403,
              data,
              checkpoint: true,
              checkpointMsg: msg || "Discord y\xEAu c\u1EA7u x\xE1c minh Captcha / Checkpoint (code 40002)."
            };
          }
          this.onStat("errors");
          return { ok: false, status: 403, data };
        }
        return { ok: res.ok, status: res.status, data };
      } catch (err) {
        this.onStat("errors");
        this.onLog("warn", `L\u1ED7i m\u1EA1ng (${err instanceof Error ? err.message : String(err)}), th\u1EED l\u1EA1i sau ${(backoffMs / 1e3).toFixed(1)}s...`);
        const cont = await this.sleep(backoffMs);
        if (!cont) return { ok: false, status: 0, data: null };
        backoffMs *= 2;
      }
    }
    return { ok: false, status: 0, data: null };
  }
};
async function verifyDiscordInfraToken(token, guildId, proxyUrl) {
  let cleanProxy;
  try {
    cleanProxy = validateProxyUrl(proxyUrl);
  } catch (err) {
    return {
      valid: false,
      tls_engine: "got-scraping-h2-chrome131",
      error: err instanceof Error ? err.message : "Proxy URL kh\xF4ng h\u1EE3p l\u1EC7."
    };
  }
  const client = new DiscordStealthClient(
    token.trim(),
    cleanProxy,
    () => false,
    () => {
    },
    () => {
    }
  );
  await client.warmup();
  const me = await client.request("GET", "/users/@me");
  if (!me.ok || !me.data?.id) {
    return {
      valid: false,
      tls_engine: client.engineName,
      error: `Token kh\xF4ng h\u1EE3p l\u1EC7 ho\u1EB7c \u0111\xE3 h\u1EBFt h\u1EA1n (HTTP ${me.status}). L\u01B0u \xFD: d\xF9ng Authorization token, kh\xF4ng d\xF9ng cookie tr\xECnh duy\u1EC7t.`
    };
  }
  const user = {
    id: String(me.data.id),
    username: String(me.data.username || "unknown"),
    global_name: me.data.global_name ?? null
  };
  if (guildId && guildId.trim()) {
    const g = await client.request("GET", `/guilds/${guildId.trim()}`);
    if (!g.ok || !g.data?.id) {
      return {
        valid: false,
        tls_engine: client.engineName,
        user,
        error: `Token h\u1EE3p l\u1EC7 (${user.username}) nh\u01B0ng kh\xF4ng truy c\u1EADp \u0111\u01B0\u1EE3c Guild ID ${guildId.trim()} (HTTP ${g.status}).`
      };
    }
    return {
      valid: true,
      tls_engine: client.engineName,
      user,
      guild: {
        id: String(g.data.id),
        name: String(g.data.name || ""),
        owner_id: g.data.owner_id ? String(g.data.owner_id) : void 0
      }
    };
  }
  return { valid: true, tls_engine: client.engineName, user };
}
function toPublicJob(job) {
  return {
    id: job.id,
    status: job.status,
    mode: job.mode,
    tls_engine: job.tls_engine,
    using_proxy: job.using_proxy,
    guild_id: job.guild_id,
    auto_import_to_pool: job.auto_import_to_pool,
    use_category: job.use_category,
    timeout_sec: job.timeout_sec,
    started_at: job.started_at,
    updated_at: job.updated_at,
    finished_at: job.finished_at,
    error: job.error,
    plan: { ...job.plan },
    progress: { ...job.progress },
    logs: [...job.logs],
    servers_count: job.servers.length
  };
}
function listInfraBuildJobs() {
  return Array.from(jobs.values()).sort((a, b) => b.started_at.localeCompare(a.started_at)).map(toPublicJob);
}
function getInfraBuildJob(jobId) {
  const job = jobs.get(jobId);
  return job ? toPublicJob(job) : null;
}
function cancelInfraBuildJob(jobId) {
  const job = jobs.get(jobId);
  if (!job) return null;
  if (job.status === "running") {
    job.cancelled = true;
    job.updated_at = (/* @__PURE__ */ new Date()).toISOString();
    appendLog(job, "warn", "\u0110ang d\u1EEBng ti\u1EBFn tr\xECnh theo y\xEAu c\u1EA7u Admin...");
  }
  return toPublicJob(job);
}
function exportInfraBuildJobJson(jobId) {
  const job = jobs.get(jobId);
  if (!job) return null;
  const totalChannels = job.servers.reduce((acc, s) => acc + s.channels.length, 0);
  const totalWebhooks = job.servers.reduce(
    (acc, s) => acc + s.channels.reduce((cAcc, ch) => cAcc + ch.webhooks.length, 0),
    0
  );
  return {
    version: "v3-tls-stealth-web",
    tls_engine: job.tls_engine,
    job_id: job.id,
    status: job.status,
    total_servers: job.servers.length,
    total_channels: totalChannels,
    total_webhooks: totalWebhooks,
    created_at: job.started_at,
    completed_at: job.finished_at || job.updated_at,
    servers: job.servers.map((s) => ({
      guild_id: s.guild_id,
      guild_name: s.guild_name,
      category_id: s.category_id,
      category_name: s.category_name,
      channels: s.channels.map((ch) => ({
        id: ch.id,
        name: ch.name,
        webhooks: ch.webhooks.map((w) => ({
          id: w.id,
          name: w.name,
          token: w.token,
          url: w.url
        }))
      }))
    }))
  };
}
function appendLog(job, level, message) {
  job.logs.push({
    ts: (/* @__PURE__ */ new Date()).toISOString(),
    level,
    message
  });
  if (job.logs.length > MAX_LOGS_PER_JOB) {
    job.logs.splice(0, job.logs.length - MAX_LOGS_PER_JOB);
  }
  job.updated_at = (/* @__PURE__ */ new Date()).toISOString();
}
function generateServerName() {
  if (Math.random() < 0.7) {
    return pick(SERVER_NAME_POOLS);
  }
  const adj = pick(["Alpha", "Beta", "Gamma", "Delta", "Sigma", "Prime", "Neo", "Meta", "Hyper", "Ultra"]);
  const noun = pick(["Labs", "Systems", "Core", "Hub", "Network", "Cloud", "Platform", "Ops", "Stack", "Grid"]);
  return Math.random() > 0.6 ? `${adj} ${noun} ${randInt(1, 99)}` : `${adj} ${noun}`;
}
function generateChannelName(used) {
  for (let i = 0; i < 100; i++) {
    let name;
    if (Math.random() < 0.7) {
      name = pick(CHANNEL_NAME_POOLS);
      if (used.has(name)) {
        const suffix = pick([
          `-${randInt(1, 99)}`,
          `-${pick(["v2", "v3", "prod", "staging", "dev"])}`,
          `-${String.fromCharCode(97 + randInt(0, 25))}${randInt(1, 9)}`
        ]);
        name += suffix;
      }
    } else {
      const prefix = pick(["svc", "app", "node", "worker", "agent", "relay", "proc"]);
      const suffix = pick(["log", "data", "sync", "out", "feed", "stream", "pipe"]);
      name = `${prefix}-${suffix}-${String(randInt(1, 999)).padStart(3, "0")}`;
    }
    if (!used.has(name)) {
      used.add(name);
      return name;
    }
  }
  const fallback = `ch-${crypto5.randomBytes(4).toString("hex")}`;
  used.add(fallback);
  return fallback;
}
function generateWebhookName(used) {
  for (let i = 0; i < 100; i++) {
    let name;
    if (Math.random() < 0.7) {
      name = pick(WEBHOOK_NAME_POOLS);
      if (used.has(name)) {
        const suffix = pick([
          ` #${randInt(2, 9)}`,
          ` v${randInt(2, 5)}`,
          ` (${pick(["prod", "staging", "dev"])})`
        ]);
        name += suffix;
      }
    } else {
      const adj = pick(["Auto", "Smart", "Fast", "Quick", "Live", "Real"]);
      const noun = pick(["Agent", "Worker", "Handler", "Processor", "Runner", "Service"]);
      name = `${adj} ${noun}`;
    }
    if (!used.has(name)) {
      used.add(name);
      return name;
    }
  }
  const fallback = `Hook-${crypto5.randomBytes(3).toString("hex")}`;
  used.add(fallback);
  return fallback;
}
function startInfraBuildJob(req, onWebhooksCreated) {
  const cleanProxy = validateProxyUrl(req.proxyUrl);
  if (jobs.size >= MAX_STORED_JOBS) {
    const oldest = Array.from(jobs.values()).filter((j) => j.status !== "running").sort((a, b) => a.started_at.localeCompare(b.started_at))[0];
    if (oldest) jobs.delete(oldest.id);
  }
  const numServers = req.mode === "create_guilds" ? Math.min(10, Math.max(1, req.numServers || 1)) : 1;
  const channelsPerServer = Math.min(500, Math.max(1, req.channelsPerServer || 10));
  const webhooksPerChannel = Math.min(15, Math.max(1, req.webhooksPerChannel || 5));
  const timeoutSec = Math.min(30, Math.max(1, req.timeoutSec || 3));
  const now = (/* @__PURE__ */ new Date()).toISOString();
  const id = `infra_${Date.now().toString(36)}_${crypto5.randomBytes(3).toString("hex")}`;
  const job = {
    id,
    status: "running",
    mode: req.mode,
    tls_engine: "got-scraping-h2-chrome131",
    using_proxy: Boolean(cleanProxy),
    guild_id: req.mode === "existing_guild" ? req.guildId?.trim() || null : null,
    auto_import_to_pool: req.autoImportToPool,
    use_category: req.useCategory,
    timeout_sec: timeoutSec,
    started_at: now,
    updated_at: now,
    finished_at: null,
    error: null,
    cancelled: false,
    servers: [],
    plan: {
      num_servers: numServers,
      channels_per_server: channelsPerServer,
      webhooks_per_channel: webhooksPerChannel,
      total_channels: numServers * channelsPerServer,
      total_webhooks: numServers * channelsPerServer * webhooksPerChannel
    },
    progress: {
      servers_done: 0,
      channels_done: 0,
      webhooks_created: 0,
      webhooks_imported: 0,
      requests_made: 0,
      rate_limits_hit: 0,
      errors: 0,
      current_step: "\u0110ang kh\u1EDFi t\u1EA1o..."
    },
    logs: [],
    servers_count: 0
  };
  jobs.set(id, job);
  void runJob(job, req.token.trim(), cleanProxy, onWebhooksCreated);
  return toPublicJob(job);
}
async function runJob(job, token, proxyUrl, onWebhooksCreated) {
  const client = new DiscordStealthClient(
    token,
    proxyUrl,
    () => job.cancelled,
    (level, msg) => appendLog(job, level, msg),
    (statKey) => {
      job.progress[statKey] += 1;
      job.updated_at = (/* @__PURE__ */ new Date()).toISOString();
    }
  );
  job.tls_engine = client.engineName;
  const smartDelay = async (multiplier = 1) => {
    const base = job.timeout_sec * multiplier;
    const jitter = base * 0.3;
    const delaySec = Math.max(0.5, base + randFloat(-jitter, jitter));
    return client.sleep(delaySec * 1e3);
  };
  const handleCheckpoint = (msg) => {
    job.status = "checkpoint";
    job.error = msg || "Discord y\xEAu c\u1EA7u Captcha / Checkpoint. \u0110\xE3 d\u1EEBng an to\xE0n v\xE0 gi\u1EEF l\u1EA1i c\xE1c webhook \u0111\xE3 t\u1EA1o.";
    job.progress.current_step = "T\u1EA1m d\u1EEBng do Checkpoint";
    job.finished_at = (/* @__PURE__ */ new Date()).toISOString();
    appendLog(job, "error", `CHECKPOINT DETECTED: ${job.error}`);
  };
  try {
    if (proxyUrl) {
      appendLog(job, "info", "\u0110ang k\u1EBFt n\u1ED1i qua Proxy t\xF9y ch\u1EC9nh (\u1EA9n th\xF4ng tin x\xE1c th\u1EF1c).");
    }
    job.progress.current_step = "Warmup & x\xE1c th\u1EF1c token...";
    await client.warmup();
    job.tls_engine = client.engineName;
    if (job.cancelled) throw new Error("CANCELLED");
    const me = await client.request("GET", "/users/@me");
    if (me.checkpoint) {
      handleCheckpoint(me.checkpointMsg);
      return;
    }
    if (!me.ok || !me.data?.id) {
      throw new Error(`Token kh\xF4ng h\u1EE3p l\u1EC7 (HTTP ${me.status}). H\xE3y d\xF9ng Authorization token t\u1EEB DevTools Network.`);
    }
    appendLog(job, "success", `\u0110\xE3 \u0111\u0103ng nh\u1EADp: ${me.data.username} (ID: ${me.data.id})`);
    if (!await smartDelay(1)) throw new Error("CANCELLED");
    const { num_servers, channels_per_server, webhooks_per_channel } = job.plan;
    for (let s = 0; s < num_servers; s++) {
      if (job.cancelled) throw new Error("CANCELLED");
      let guildId = job.guild_id || "";
      let guildName = "";
      if (job.mode === "create_guilds") {
        job.progress.current_step = `\u0110ang t\u1EA1o server ${s + 1}/${num_servers}...`;
        const serverName = generateServerName();
        appendLog(job, "info", `[Server ${s + 1}/${num_servers}] \u0110ang t\u1EA1o server "${serverName}"...`);
        const gRes = await client.request("POST", "/guilds", {
          name: serverName,
          icon: null,
          channels: [],
          guild_template_code: "2TffvPucqHkN"
        });
        if (gRes.checkpoint) {
          handleCheckpoint(gRes.checkpointMsg);
          return;
        }
        if (!gRes.ok || !gRes.data?.id) {
          appendLog(job, "error", `Kh\xF4ng th\u1EC3 t\u1EA1o server "${serverName}" (HTTP ${gRes.status}). B\u1ECF qua server n\xE0y.`);
          if (!await smartDelay(5)) throw new Error("CANCELLED");
          continue;
        }
        guildId = String(gRes.data.id);
        guildName = String(gRes.data.name || serverName);
        appendLog(job, "success", `\u0110\xE3 t\u1EA1o server "${guildName}" (ID: ${guildId})`);
        if (!await smartDelay(3)) throw new Error("CANCELLED");
        const listRes = await client.request("GET", `/guilds/${guildId}/channels`);
        if (listRes.checkpoint) {
          handleCheckpoint(listRes.checkpointMsg);
          return;
        }
        if (listRes.ok && Array.isArray(listRes.data)) {
          for (const ch of listRes.data) {
            if (job.cancelled) throw new Error("CANCELLED");
            if (ch.type === CHANNEL_TYPE_TEXT) {
              const delRes = await client.request("DELETE", `/channels/${ch.id}`);
              if (delRes.checkpoint) {
                handleCheckpoint(delRes.checkpointMsg);
                return;
              }
              if (delRes.ok) {
                appendLog(job, "info", `\u0110\xE3 x\xF3a k\xEAnh m\u1EB7c \u0111\u1ECBnh #${ch.name}`);
              }
              if (!await smartDelay(0.5)) throw new Error("CANCELLED");
            }
          }
        }
        if (!await smartDelay(1.5)) throw new Error("CANCELLED");
      } else {
        job.progress.current_step = `\u0110ang ki\u1EC3m tra server ${guildId}...`;
        const gRes = await client.request("GET", `/guilds/${guildId}`);
        if (gRes.checkpoint) {
          handleCheckpoint(gRes.checkpointMsg);
          return;
        }
        if (!gRes.ok || !gRes.data?.id) {
          throw new Error(`Kh\xF4ng truy c\u1EADp \u0111\u01B0\u1EE3c Guild ID ${guildId} (HTTP ${gRes.status}).`);
        }
        guildName = String(gRes.data.name || guildId);
        appendLog(job, "success", `K\u1EBFt n\u1ED1i server: ${guildName} (${guildId})`);
        if (!await smartDelay(1)) throw new Error("CANCELLED");
      }
      const serverEntry = {
        guild_id: guildId,
        guild_name: guildName,
        category_id: null,
        category_name: null,
        channels: []
      };
      job.servers.push(serverEntry);
      job.servers_count = job.servers.length;
      if (job.use_category) {
        let catName = pick([
          "Infrastructure",
          "Services",
          "Backend",
          "System",
          "Operations",
          "Platform",
          "Core",
          "Internal",
          "Monitoring",
          "DevOps"
        ]);
        if (Math.random() > 0.5) {
          catName += ` ${pick(["Logs", "Data", "Ops", "Hub"])}`;
        }
        job.progress.current_step = `T\u1EA1o category "${catName}"...`;
        const catRes = await client.request("POST", `/guilds/${guildId}/channels`, {
          name: catName,
          type: CHANNEL_TYPE_CATEGORY
        });
        if (catRes.checkpoint) {
          handleCheckpoint(catRes.checkpointMsg);
          return;
        }
        if (catRes.ok && catRes.data?.id) {
          serverEntry.category_id = String(catRes.data.id);
          serverEntry.category_name = String(catRes.data.name || catName);
          appendLog(job, "success", `\u0110\xE3 t\u1EA1o category "${serverEntry.category_name}"`);
        } else {
          appendLog(job, "warn", `Kh\xF4ng t\u1EA1o \u0111\u01B0\u1EE3c category (HTTP ${catRes.status}), s\u1EBD t\u1EA1o k\xEAnh \u1EDF root.`);
        }
        if (!await smartDelay(1.5)) throw new Error("CANCELLED");
      }
      const usedChannelNames = /* @__PURE__ */ new Set();
      for (let c = 0; c < channels_per_server; c++) {
        if (job.cancelled) throw new Error("CANCELLED");
        const chNum = c + 1;
        const delayMult = chNum <= 3 ? 2 : chNum <= 10 ? 1.5 : 1;
        const chName = generateChannelName(usedChannelNames);
        job.progress.current_step = `[Server ${s + 1}/${num_servers}] T\u1EA1o k\xEAnh ${chNum}/${channels_per_server} (#${chName})...`;
        const payload = {
          name: chName,
          type: CHANNEL_TYPE_TEXT
        };
        if (serverEntry.category_id) {
          payload.parent_id = serverEntry.category_id;
        }
        const chRes = await client.request("POST", `/guilds/${guildId}/channels`, payload);
        if (chRes.checkpoint) {
          handleCheckpoint(chRes.checkpointMsg);
          return;
        }
        if (!chRes.ok || !chRes.data?.id) {
          appendLog(job, "error", `L\u1ED7i t\u1EA1o k\xEAnh #${chName} (HTTP ${chRes.status}), b\u1ECF qua.`);
          if (!await smartDelay(delayMult * 2)) throw new Error("CANCELLED");
          continue;
        }
        const channelId = String(chRes.data.id);
        const channelItem = {
          id: channelId,
          name: String(chRes.data.name || chName),
          webhooks: [],
          created_at: (/* @__PURE__ */ new Date()).toISOString()
        };
        serverEntry.channels.push(channelItem);
        job.progress.channels_done += 1;
        appendLog(job, "info", `\u0110\xE3 t\u1EA1o k\xEAnh #${channelItem.name} (${channelId})`);
        if (!await smartDelay(delayMult * 1.2)) throw new Error("CANCELLED");
        const usedWebhookNames = /* @__PURE__ */ new Set();
        let channelCreatedCount = 0;
        for (let w = 0; w < webhooks_per_channel; w++) {
          if (job.cancelled) throw new Error("CANCELLED");
          const whName = generateWebhookName(usedWebhookNames);
          job.progress.current_step = `#${channelItem.name}: t\u1EA1o webhook ${w + 1}/${webhooks_per_channel}...`;
          const whRes = await client.request("POST", `/channels/${channelId}/webhooks`, {
            name: whName
          });
          if (whRes.checkpoint) {
            handleCheckpoint(whRes.checkpointMsg);
            return;
          }
          if (whRes.ok && whRes.data?.id && whRes.data?.token) {
            const whItem = {
              id: String(whRes.data.id),
              name: String(whRes.data.name || whName),
              token: String(whRes.data.token),
              url: `https://discord.com/api/webhooks/${whRes.data.id}/${whRes.data.token}`,
              channel_id: channelId
            };
            channelItem.webhooks.push(whItem);
            channelCreatedCount += 1;
            job.progress.webhooks_created += 1;
            if (job.auto_import_to_pool && onWebhooksCreated) {
              const added = onWebhooksCreated([whItem]);
              job.progress.webhooks_imported += added;
            }
          } else {
            appendLog(job, "warn", `L\u1ED7i t\u1EA1o webhook "${whName}" tr\xEAn #${channelItem.name} (HTTP ${whRes.status})`);
          }
          if (w < webhooks_per_channel - 1) {
            if (!await smartDelay(delayMult * 0.6)) throw new Error("CANCELLED");
          }
        }
        appendLog(
          job,
          "success",
          `#${channelItem.name}: ho\xE0n t\u1EA5t ${channelCreatedCount} webhook${job.auto_import_to_pool ? " (\u0111\xE3 n\u1EA1p Pool)" : ""}`
        );
        if (chNum % 5 === 0 && c < channels_per_server - 1) {
          const breakSec = randFloat(5, 15);
          job.progress.current_step = `Ngh\u1EC9 ng\u1EAFn ${breakSec.toFixed(0)}s ch\u1ED1ng rate-limit...`;
          appendLog(job, "info", `Micro-break ${breakSec.toFixed(1)}s sau ${chNum} k\xEAnh`);
          if (!await client.sleep(breakSec * 1e3)) throw new Error("CANCELLED");
        } else if (c < channels_per_server - 1) {
          if (!await smartDelay(delayMult)) throw new Error("CANCELLED");
        }
      }
      job.progress.servers_done += 1;
      if (s < num_servers - 1) {
        const interBreak = randFloat(10, 25);
        job.progress.current_step = `Ngh\u1EC9 ${interBreak.toFixed(0)}s tr\u01B0\u1EDBc khi t\u1EA1o server ti\u1EBFp theo...`;
        appendLog(job, "info", `Inter-server break: ${interBreak.toFixed(1)}s`);
        if (!await client.sleep(interBreak * 1e3)) throw new Error("CANCELLED");
      }
    }
    job.status = "completed";
    job.progress.current_step = "Ho\xE0n t\u1EA5t!";
    job.finished_at = (/* @__PURE__ */ new Date()).toISOString();
    appendLog(
      job,
      "success",
      `HO\xC0N T\u1EA4T: ${job.progress.servers_done} server, ${job.progress.channels_done} k\xEAnh, ${job.progress.webhooks_created} webhook (\u0111\xE3 n\u1EA1p ${job.progress.webhooks_imported} v\xE0o Pool).`
    );
  } catch (err) {
    if (job.cancelled || err instanceof Error && err.message === "CANCELLED") {
      job.status = "cancelled";
      job.progress.current_step = "\u0110\xE3 d\u1EEBng b\u1EDFi Admin";
      job.finished_at = (/* @__PURE__ */ new Date()).toISOString();
      appendLog(
        job,
        "warn",
        `\u0110\xE3 d\u1EEBng ti\u1EBFn tr\xECnh. \u0110\xE3 t\u1EA1o ${job.progress.webhooks_created} webhook (\u0111\xE3 n\u1EA1p ${job.progress.webhooks_imported} v\xE0o Pool).`
      );
    } else {
      job.status = "failed";
      job.error = err instanceof Error ? err.message : String(err);
      job.progress.current_step = "L\u1ED7i";
      job.finished_at = (/* @__PURE__ */ new Date()).toISOString();
      appendLog(job, "error", `L\u1ED7i: ${job.error}`);
    }
  }
}

// server/discord_storage.ts
init_crypto();
import crypto6 from "node:crypto";
var DISCORD_WEBHOOK_REGEX = /^https:\/\/(?:(?:canary|ptb)\.)?(?:discord\.com|discordapp\.com)\/api\/(?:v\d+\/)?webhooks\/(\d{15,22})\/([A-Za-z0-9._-]{20,120})\/?$/;
var ALLOWED_DISCORD_CDN_HOSTS = /* @__PURE__ */ new Set([
  "cdn.discordapp.com",
  "media.discordapp.net"
]);
var DiscordUploadError = class extends Error {
  constructor(message, status, retryAfterSeconds = 0) {
    super(message);
    this.status = status;
    this.retryAfterSeconds = retryAfterSeconds;
  }
};
var uploadTimeoutMs = Math.min(18e4, Math.max(3e4, Number(process.env.DISCORD_UPLOAD_TIMEOUT_MS) || 18e4));
var webhookRateLimits = /* @__PURE__ */ new Map();
var webhookCursor = 0;
function validateDiscordWebhookUrl(rawUrl) {
  const trimmed = rawUrl.trim();
  const match = DISCORD_WEBHOOK_REGEX.exec(trimmed);
  if (!match) {
    throw new Error("URL kh\xF4ng ph\u1EA3i \u0111\u1ECBnh d\u1EA1ng Discord Webhook h\u1EE3p l\u1EC7 (https://discord.com/api/webhooks/{id}/{token}).");
  }
  const webhookId = match[1];
  const token = match[2];
  return {
    url: `https://discord.com/api/webhooks/${webhookId}/${token}`,
    webhookId,
    token
  };
}
function maskDiscordWebhookUrl(rawUrl) {
  const match = DISCORD_WEBHOOK_REGEX.exec(rawUrl.trim());
  if (!match) return "https://discord.com/api/webhooks/\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u2022/\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u2022";
  const webhookId = match[1];
  const token = match[2];
  const tail = token.slice(-4);
  return `https://discord.com/api/webhooks/${webhookId}/\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u2022${tail}`;
}
function maskSecretToken(raw) {
  const s = raw.trim();
  if (!s) return "";
  if (s.length <= 6) return "\u2022\u2022\u2022\u2022\u2022\u2022";
  return `${s.slice(0, 4)}\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u2022${s.slice(-4)}`;
}
function assertOfficialDiscordCdnUrl(rawUrl) {
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error("Attachment URL kh\xF4ng h\u1EE3p l\u1EC7.");
  }
  if (parsed.protocol !== "https:" || !ALLOWED_DISCORD_CDN_HOSTS.has(parsed.hostname.toLowerCase())) {
    throw new Error(`Host attachment kh\xF4ng thu\u1ED9c Discord CDN ch\xEDnh th\u1EE9c: ${parsed.hostname}`);
  }
  return parsed;
}
function parseDiscordWebhooksInput(raw) {
  const trimmed = raw.trim();
  if (!trimmed) return [];
  const candidates = [];
  if (trimmed.startsWith("[") || trimmed.startsWith("{")) {
    let parsed;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      throw new Error("N\u1ED9i dung JSON danh s\xE1ch webhook kh\xF4ng h\u1EE3p l\u1EC7.");
    }
    const resolveUrlFromObj = (obj) => {
      const direct = obj.url || obj.webhook_url || obj.webhook;
      if (typeof direct === "string" && direct.trim()) {
        return direct.trim();
      }
      const id = obj.id ?? obj.webhook_id;
      const token = obj.token ?? obj.webhook_token;
      if ((typeof id === "string" || typeof id === "number") && typeof token === "string" && String(id).trim() && token.trim()) {
        return `https://discord.com/api/webhooks/${String(id).trim()}/${token.trim()}`;
      }
      return null;
    };
    const formatLabel = (channelName, itemLabel) => {
      const ch = channelName?.trim();
      const nm = itemLabel?.trim();
      if (ch && nm) return `#${ch} \xB7 ${nm}`;
      if (nm) return nm;
      if (ch) return `#${ch}`;
      return void 0;
    };
    const extractFromArray = (arr, parentChannel) => {
      for (const item of arr) {
        if (typeof item === "string" && item.trim()) {
          candidates.push({
            url: item.trim(),
            label: formatLabel(parentChannel?.name),
            channelId: parentChannel?.id
          });
        } else if (item && typeof item === "object") {
          const obj = item;
          if (Array.isArray(obj.webhooks)) {
            const chId = typeof obj.id === "string" || typeof obj.id === "number" ? String(obj.id).trim() : typeof obj.channel_id === "string" || typeof obj.channel_id === "number" ? String(obj.channel_id).trim() : parentChannel?.id;
            const chName = typeof obj.name === "string" ? obj.name.trim() : typeof obj.channel === "string" ? obj.channel.trim() : parentChannel?.name;
            extractFromArray(obj.webhooks, { id: chId, name: chName });
            continue;
          }
          const resolvedUrl = resolveUrlFromObj(obj);
          if (resolvedUrl) {
            const rawLabel = typeof obj.label === "string" ? obj.label : typeof obj.name === "string" ? obj.name : typeof obj.channel === "string" ? obj.channel : void 0;
            const itemChannelId = typeof obj.channel_id === "string" || typeof obj.channel_id === "number" ? String(obj.channel_id).trim() : parentChannel?.id;
            candidates.push({
              url: resolvedUrl,
              label: formatLabel(parentChannel?.name, rawLabel),
              channelId: itemChannelId || void 0
            });
          }
        }
      }
    };
    if (Array.isArray(parsed)) {
      extractFromArray(parsed);
    } else if (parsed && typeof parsed === "object") {
      const obj = parsed;
      let matchedKnownContainer = false;
      if (Array.isArray(obj.servers)) {
        for (const srv of obj.servers) {
          if (srv && typeof srv === "object" && Array.isArray(srv.channels)) {
            extractFromArray(srv.channels);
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
          const rawLabel = typeof obj.label === "string" ? obj.label : typeof obj.name === "string" ? obj.name : void 0;
          const chId = typeof obj.channel_id === "string" || typeof obj.channel_id === "number" ? String(obj.channel_id).trim() : void 0;
          candidates.push({ url: directUrl, label: rawLabel, channelId: chId });
        } else {
          for (const [k, v] of Object.entries(obj)) {
            if (typeof v === "string" && v.includes("/api/") && v.includes("/webhooks/")) {
              candidates.push({ url: v.trim(), label: k });
            } else if (Array.isArray(v)) {
              extractFromArray(v);
            }
          }
        }
      }
    }
  } else {
    const tokens = trimmed.split(/[\r\n,]+/).map((s) => s.trim()).filter(Boolean);
    for (const tok of tokens) {
      candidates.push({ url: tok });
    }
  }
  const seen = /* @__PURE__ */ new Set();
  const results = [];
  for (const c of candidates) {
    const validated = validateDiscordWebhookUrl(c.url);
    if (seen.has(validated.webhookId)) continue;
    seen.add(validated.webhookId);
    results.push({
      url: validated.url,
      webhookId: validated.webhookId,
      label: c.label?.trim().slice(0, 60),
      channelId: c.channelId?.trim().slice(0, 32) || void 0
    });
  }
  return results;
}
function loadStoredDiscordWebhooks(db) {
  const row = db.prepare("SELECT value FROM system_settings WHERE key = 'discord_webhooks_json'").get();
  if (!row?.value) return [];
  try {
    const parsed = JSON.parse(row.value);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}
function saveStoredDiscordWebhooks(db, list) {
  const now = (/* @__PURE__ */ new Date()).toISOString();
  db.prepare(
    "INSERT INTO system_settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at"
  ).run("discord_webhooks_json", JSON.stringify(list), now);
}
function toMaskedWebhooks(list) {
  return list.map((w) => {
    let masked = `https://discord.com/api/webhooks/${w.webhook_id}/\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u2022`;
    let status = w.status;
    let lastError = w.last_error;
    try {
      masked = maskDiscordWebhookUrl(decryptSecretString(w.url_encrypted));
    } catch {
      status = "error";
      lastError = "Kh\xF3a m\xE1y ch\u1EE7 \u0111\xE3 thay \u0111\u1ED5i tr\u01B0\u1EDBc \u0111\xF3 \u2014 vui l\xF2ng x\xF3a v\xE0 n\u1EA1p l\u1EA1i Webhook n\xE0y";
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
      updated_at: w.updated_at
    };
  });
}
function validateDiscordPoolReadyForUpload(db) {
  const enabled = loadStoredDiscordWebhooks(db).filter((w) => w.enabled);
  if (enabled.length === 0) {
    throw new Error("Ch\u01B0a c\xF3 Discord Webhook n\xE0o \u0111ang b\u1EADt trong C\xE0i \u0111\u1EB7t h\u1EC7 th\u1ED1ng.");
  }
  let validCount = 0;
  for (const w of enabled) {
    try {
      const plainUrl = decryptSecretString(w.url_encrypted);
      validateDiscordWebhookUrl(plainUrl);
      validCount += 1;
      break;
    } catch {
    }
  }
  if (validCount === 0) {
    throw new Error(
      "Kh\xF4ng th\u1EC3 gi\u1EA3i m\xE3 danh s\xE1ch Discord Webhook (do kh\xF3a m\xE1y ch\u1EE7 \u0111\xE3 thay \u0111\u1ED5i sau khi kh\u1EDFi \u0111\u1ED9ng l\u1EA1i tr\u01B0\u1EDBc \u0111\xF3). Vui l\xF2ng v\xE0o C\xE0i \u0111\u1EB7t h\u1EC7 th\u1ED1ng -> X\xF3a t\u1EA5t c\u1EA3 r\u1ED3i n\u1EA1p l\u1EA1i file JSON Webhook."
    );
  }
}
function getConfiguredDiscordBotToken(db) {
  const row = db.prepare("SELECT value FROM system_settings WHERE key = 'discord_bot_token_encrypted'").get();
  if (row?.value) {
    try {
      const decrypted = decryptSecretString(row.value).trim();
      if (decrypted) return decrypted;
    } catch {
    }
  }
  return (process.env.DISCORD_BOT_TOKEN || "").trim();
}
function getConfiguredDefaultEncryptionPassword(db) {
  const row = db.prepare("SELECT value FROM system_settings WHERE key = 'default_encryption_password_encrypted'").get();
  if (row?.value) {
    try {
      const decrypted = decryptSecretString(row.value).trim();
      if (decrypted) return decrypted;
    } catch {
    }
  }
  return (process.env.DISCLOUD_PASSWORD || "").trim();
}
function getSettingNumber(db, key, fallback) {
  const row = db.prepare("SELECT value FROM system_settings WHERE key = ?").get(key);
  const n = Number(row?.value);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}
function getSettingBoolean(db, key, fallback) {
  const row = db.prepare("SELECT value FROM system_settings WHERE key = ?").get(key);
  if (!row) return fallback;
  return row.value === "true" || row.value === "1";
}
function ensureDiscordStorageProviderRow(db) {
  const existing = db.prepare("SELECT id FROM storage_providers WHERE provider_type = 'discord_webhook' LIMIT 1").get();
  if (existing) return existing.id;
  const id = "discord-webhook-pool";
  const now = (/* @__PURE__ */ new Date()).toISOString();
  const maxChunkMb = getSettingNumber(db, "discord_max_chunk_mb", 8);
  db.prepare(
    `INSERT INTO storage_providers (
      id, name, provider_type, config_encrypted, is_default, accept_uploads,
      quota_bytes, chunk_size_bytes, status, last_latency_ms, created_at, updated_at
    ) VALUES (?, ?, 'discord_webhook', '{}', 0, 1, NULL, ?, 'configured', NULL, ?, ?)`
  ).run(id, "Discord Multi-Webhook Storage", maxChunkMb * 1024 * 1024, now, now);
  return id;
}
function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
var uploadCryptoCache = /* @__PURE__ */ new Map();
function getOrCreateUploadCryptoEngine(objectKey, password) {
  const passwordHash = crypto6.createHash("sha256").update(password).digest("hex");
  const existing = uploadCryptoCache.get(objectKey);
  if (existing && existing.passwordHash === passwordHash) {
    return existing;
  }
  if (uploadCryptoCache.size >= 200) {
    const oldestKey = uploadCryptoCache.keys().next().value;
    if (oldestKey) uploadCryptoCache.delete(oldestKey);
  }
  const salt = crypto6.randomBytes(16);
  const kdfIterations = 12e4;
  const engine = new CryptoEngine(password, salt, kdfIterations);
  const entry = { engine, saltB64: salt.toString("base64"), kdfIterations, passwordHash };
  uploadCryptoCache.set(objectKey, entry);
  return entry;
}
async function acquireWebhookSlot(db, ownerUserId) {
  const tryDecryptCandidate = (urlEncrypted) => {
    try {
      return validateDiscordWebhookUrl(decryptSecretString(urlEncrypted)).url;
    } catch {
      return null;
    }
  };
  if (ownerUserId) {
    const personal = loadUserWebhooks(db, ownerUserId).filter((w) => w.enabled);
    if (personal.length > 0) {
      const now2 = Date.now();
      let chosen2 = null;
      let soonestWaitMs2 = Infinity;
      let soonestCandidate2 = null;
      const startCursor2 = webhookCursor;
      for (let i = 0; i < personal.length; i += 1) {
        const idx = (startCursor2 + i) % personal.length;
        const candidate = personal[idx];
        const rl = webhookRateLimits.get(`u:${candidate.id}`);
        if (!rl || rl.remaining > 0 || rl.resetAtMs <= now2) {
          const url = tryDecryptCandidate(candidate.url_encrypted);
          if (!url) continue;
          chosen2 = { item: candidate, url };
          webhookCursor = (idx + 1) % personal.length;
          if (rl && rl.remaining > 0) {
            rl.remaining = Math.max(0, rl.remaining - 1);
          }
          break;
        }
        const wait = rl.resetAtMs - now2;
        if (wait < soonestWaitMs2) {
          const url = tryDecryptCandidate(candidate.url_encrypted);
          if (url) {
            soonestWaitMs2 = wait;
            soonestCandidate2 = { item: candidate, url };
          }
        }
      }
      if (!chosen2 && soonestCandidate2) {
        const waitMs = Math.max(150, soonestWaitMs2);
        if (waitMs > 1e4) throw new DiscordUploadError("Discord \u0111ang gi\u1EDBi h\u1EA1n t\u1ED1c \u0111\u1ED9. Vui l\xF2ng \u0111\u1EE3i.", 429, Math.ceil(waitMs / 1e3));
        await sleep(waitMs);
        chosen2 = soonestCandidate2;
      }
      if (chosen2) {
        return {
          record: { id: chosen2.item.id, channel_id: chosen2.item.channel_id },
          url: chosen2.url,
          scope: "personal",
          poolSize: personal.length
        };
      }
    }
    if (!getUserUseSharedPool(db, ownerUserId)) {
      throw new Error(
        "B\u1EA1n \u0111\xE3 t\u1EAFt H\u1EA1 t\u1EA7ng l\u01B0u tr\u1EEF chung v\xE0 ch\u01B0a c\xF3 K\xEAnh l\u01B0u tr\u1EEF c\xE1 nh\xE2n (Webhook) n\xE0o ho\u1EA1t \u0111\u1ED9ng. Vui l\xF2ng th\xEAm Webhook c\xE1 nh\xE2n ho\u1EB7c b\u1EADt l\u1EA1i Pool chung trong m\u1EE5c C\xE0i \u0111\u1EB7t."
      );
    }
  }
  const all = loadStoredDiscordWebhooks(db).filter((w) => w.enabled);
  if (all.length === 0) {
    throw new Error("Ch\u01B0a c\xF3 Discord Webhook n\xE0o \u0111ang b\u1EADt trong C\xE0i \u0111\u1EB7t h\u1EC7 th\u1ED1ng.");
  }
  const now = Date.now();
  let chosen = null;
  let soonestWaitMs = Infinity;
  let soonestCandidate = null;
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
    if (waitMs > 1e4) throw new DiscordUploadError("Discord \u0111ang gi\u1EDBi h\u1EA1n t\u1ED1c \u0111\u1ED9. Vui l\xF2ng \u0111\u1EE3i.", 429, Math.ceil(waitMs / 1e3));
    await sleep(waitMs);
    chosen = soonestCandidate;
  }
  if (!chosen) {
    throw new Error(
      "Kh\xF4ng th\u1EC3 gi\u1EA3i m\xE3 URL Discord Webhook (do kh\xF3a m\xE1y ch\u1EE7 \u0111\xE3 thay \u0111\u1ED5i tr\u01B0\u1EDBc \u0111\xF3). Vui l\xF2ng v\xE0o C\xE0i \u0111\u1EB7t h\u1EC7 th\u1ED1ng -> X\xF3a t\u1EA5t c\u1EA3 v\xE0 n\u1EA1p l\u1EA1i danh s\xE1ch Webhook."
    );
  }
  return { record: chosen.item, url: chosen.url, scope: "shared", poolSize: all.length };
}
function updateRateLimitFromHeaders(webhookDbId, headers) {
  const remHeader = headers.get("x-ratelimit-remaining");
  const resetAfterHeader = headers.get("x-ratelimit-reset-after");
  const retryAfterHeader = headers.get("retry-after");
  const remaining = remHeader !== null ? Number(remHeader) : 1;
  const resetSec = retryAfterHeader ? Number(retryAfterHeader) : resetAfterHeader ? Number(resetAfterHeader) : 0;
  if (Number.isFinite(remaining) && Number.isFinite(resetSec)) {
    webhookRateLimits.set(webhookDbId, {
      remaining: Math.max(0, remaining),
      resetAtMs: Date.now() + Math.ceil(Math.max(0, resetSec) * 1e3) + 150
    });
  }
}
async function uploadEncryptedChunkToDiscord(db, objectKey, chunkIndex, plainData, opts) {
  const encStart = performance.now();
  const timing = opts?.timing;
  const checksum = opts?.checksum ?? crypto6.createHash("sha256").update(plainData).digest("hex");
  const defaultPassword = getConfiguredDefaultEncryptionPassword(db);
  let encryptedPayload;
  let encryptionMode;
  let saltB64;
  let kdfIterations;
  if (defaultPassword) {
    const cached = getOrCreateUploadCryptoEngine(objectKey, defaultPassword);
    kdfIterations = cached.kdfIterations;
    const aadBuf = Buffer.from(`${objectKey}:${chunkIndex}`, "utf8");
    encryptedPayload = cached.engine.encrypt(plainData, aadBuf);
    encryptionMode = "discloud-aes-256-gcm";
    saltB64 = cached.saltB64;
  } else {
    encryptedPayload = encryptServerBytes(plainData, `${objectKey}:${chunkIndex}`);
    encryptionMode = "aes-256-gcm";
  }
  const politenessDelayMs = Math.min(5e3, Math.max(0, getSettingNumber(db, "discord_rate_limit_delay_ms", 350)));
  if (timing) timing.encryptMs = performance.now() - encStart;
  const maxAttempts = 1;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const waitStart = performance.now();
    const globalUntil = getSettingNumber(db, "discord_upload_global_retry_at_ms", 0);
    if (globalUntil > Date.now()) throw new DiscordUploadError("Discord \u0111ang gi\u1EDBi h\u1EA1n t\u1ED1c \u0111\u1ED9 to\xE0n h\u1EC7 th\u1ED1ng.", 429, Math.ceil((globalUntil - Date.now()) / 1e3));
    const { record, url, scope, poolSize } = await acquireWebhookSlot(db, opts?.ownerUserId);
    if (timing) {
      timing.queueMs += performance.now() - waitStart;
      timing.attempts += 1;
    }
    const rateLimitKey = scope === "personal" ? `u:${record.id}` : record.id;
    const t0 = performance.now();
    const form = new FormData();
    const attachmentName = `puchcloud_${crypto6.randomBytes(6).toString("hex")}_c${chunkIndex}.dchunk`;
    const blob = new Blob([new Uint8Array(encryptedPayload.buffer, encryptedPayload.byteOffset, encryptedPayload.byteLength)], { type: "application/octet-stream" });
    form.append("files[0]", blob, attachmentName);
    form.append(
      "payload_json",
      JSON.stringify({
        content: `PuchCloud chunk #${chunkIndex} (${encryptedPayload.length} B)`
      })
    );
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), uploadTimeoutMs);
    let resp;
    try {
      resp = await fetch(`${url}?wait=true`, {
        method: "POST",
        body: form,
        signal: controller.signal
      });
    } catch {
      throw new DiscordUploadError(controller.signal.aborted ? `Discord ch\u01B0a ph\u1EA3n h\u1ED3i trong ${uploadTimeoutMs / 1e3} gi\xE2y. H\xE3y ti\u1EBFp t\u1EE5c phi\xEAn upload \u0111\u1EC3 ki\u1EC3m tra ph\u1EA7n \u0111\xE3 l\u01B0u.` : "K\u1EBFt n\u1ED1i t\u1EEB m\xE1y ch\u1EE7 t\u1EDBi Discord b\u1ECB l\u1ED7i. H\xE3y ti\u1EBFp t\u1EE5c phi\xEAn upload.", controller.signal.aborted ? 504 : 502);
    } finally {
      clearTimeout(timeout);
      if (timing) timing.discordMs += performance.now() - t0;
    }
    if (timing) timing.upstreamStatus = resp.status;
    const latencyMs = Number((performance.now() - t0).toFixed(2));
    updateRateLimitFromHeaders(rateLimitKey, resp.headers);
    if (resp.status === 429) {
      let retrySec = Number(resp.headers.get("retry-after") || 2);
      let global = false;
      try {
        const body = await resp.json();
        if (Number.isFinite(body.retry_after)) retrySec = Math.max(retrySec, body.retry_after);
        global = body.global === true;
      } catch {
      }
      retrySec = Number.isFinite(retrySec) && retrySec >= 0 ? retrySec : 2;
      const resumeAt = Date.now() + Math.ceil(retrySec * 1e3) + 250;
      webhookRateLimits.set(rateLimitKey, { remaining: 0, resetAtMs: resumeAt });
      if (global) db.prepare(`INSERT INTO system_settings (key,value,updated_at) VALUES ('discord_upload_global_retry_at_ms',?,?) ON CONFLICT(key) DO UPDATE SET value=CAST(MAX(CAST(value AS REAL),CAST(excluded.value AS REAL)) AS TEXT),updated_at=excluded.updated_at`).run(String(resumeAt), (/* @__PURE__ */ new Date()).toISOString());
      throw new DiscordUploadError("Discord \u0111ang gi\u1EDBi h\u1EA1n t\u1ED1c \u0111\u1ED9. H\u1EC7 th\u1ED1ng s\u1EBD ch\u1EDD \u0111\xFAng Retry-After.", 429, Math.ceil(retrySec + 0.25));
    }
    if (!resp.ok) {
      await resp.body?.cancel().catch(() => {
      });
      if (scope === "personal") {
        markUserWebhookStatus(db, record.id, "error", `HTTP ${resp.status}`, latencyMs);
      } else {
        markWebhookStatus(db, record.id, "error", `HTTP ${resp.status}`, latencyMs);
      }
      if (resp.status >= 500 && attempt < maxAttempts) {
        await sleep(500 * attempt);
        continue;
      }
      throw new DiscordUploadError(`Discord Webhook upload th\u1EA5t b\u1EA1i (HTTP ${resp.status}).`, 502);
    }
    const json = await resp.json();
    const attachment = json.attachments?.[0];
    if (!attachment?.url) {
      throw new Error("Discord Webhook kh\xF4ng tr\u1EA3 v\u1EC1 URL attachment h\u1EE3p l\u1EC7.");
    }
    assertOfficialDiscordCdnUrl(attachment.url);
    const expiryInfo = parseDiscordCdnUrl(attachment.url);
    if (scope === "personal") {
      markUserWebhookStatus(
        db,
        record.id,
        "healthy",
        null,
        latencyMs,
        json.channel_id || record.channel_id,
        plainData.length
      );
    } else {
      markWebhookStatus(db, record.id, "healthy", null, latencyMs, json.channel_id || record.channel_id, true);
      incrementSharedPoolDailyUsage(db, 1);
    }
    if (politenessDelayMs > 0 && poolSize <= 1) {
      const rl = webhookRateLimits.get(rateLimitKey);
      if (!rl || rl.remaining <= 1) {
        await sleep(Math.min(politenessDelayMs, 250));
      }
    }
    return {
      attachmentUrl: attachment.url,
      attachmentId: String(attachment.id || ""),
      messageId: String(json.id || ""),
      channelId: String(json.channel_id || record.channel_id || ""),
      webhookDbId: record.id,
      urlExpiresAt: expiryInfo.expires_at,
      originalSize: plainData.length,
      encryptedSize: encryptedPayload.length,
      checksum,
      encryptionMode,
      saltB64,
      kdfIterations
    };
  }
  throw new Error("Kh\xF4ng th\u1EC3 upload chunk l\xEAn Discord Webhook sau nhi\u1EC1u l\u1EA7n th\u1EED.");
}
var pendingSharedWebhookUpdates = /* @__PURE__ */ new Map();
var sharedWebhookFlushTimer = null;
function flushPendingSharedWebhookUpdates(db) {
  if (sharedWebhookFlushTimer) {
    clearTimeout(sharedWebhookFlushTimer);
    sharedWebhookFlushTimer = null;
  }
  if (pendingSharedWebhookUpdates.size === 0) return;
  const list = loadStoredDiscordWebhooks(db);
  const now = (/* @__PURE__ */ new Date()).toISOString();
  let changed = false;
  for (let i = 0; i < list.length; i += 1) {
    const patch = pendingSharedWebhookUpdates.get(list[i].id);
    if (!patch) continue;
    list[i] = {
      ...list[i],
      status: patch.status,
      last_error: patch.lastError,
      last_latency_ms: patch.latencyMs,
      channel_id: patch.channelId !== void 0 ? patch.channelId : list[i].channel_id,
      upload_count: list[i].upload_count + patch.inc,
      updated_at: now
    };
    changed = true;
  }
  pendingSharedWebhookUpdates.clear();
  if (changed) {
    saveStoredDiscordWebhooks(db, list);
  }
}
function markWebhookStatus(db, webhookDbId, status, lastError, latencyMs, channelId, incrementUploads = false) {
  const prev = pendingSharedWebhookUpdates.get(webhookDbId);
  pendingSharedWebhookUpdates.set(webhookDbId, {
    status,
    lastError,
    latencyMs,
    channelId: channelId !== void 0 ? channelId : prev?.channelId,
    inc: (prev?.inc || 0) + (incrementUploads ? 1 : 0)
  });
  if (status === "error" || status === "rate_limited") {
    flushPendingSharedWebhookUpdates(db);
    return;
  }
  if (!sharedWebhookFlushTimer) {
    sharedWebhookFlushTimer = setTimeout(() => {
      try {
        flushPendingSharedWebhookUpdates(db);
      } catch {
      }
    }, 2e3);
    sharedWebhookFlushTimer.unref?.();
  }
}
async function refreshDiscordAttachmentUrls(db, expiredUrls) {
  const botToken = getConfiguredDiscordBotToken(db);
  if (!botToken) {
    throw new Error("Ch\u01B0a c\u1EA5u h\xECnh DISCORD_BOT_TOKEN \u0111\u1EC3 l\xE0m m\u1EDBi URL attachment h\u1EBFt h\u1EA1n.");
  }
  const validUrls = expiredUrls.map((u) => assertOfficialDiscordCdnUrl(u).toString());
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15e3);
  let resp;
  try {
    resp = await fetch("https://discord.com/api/v10/attachments/refresh-urls", {
      method: "POST",
      headers: {
        Authorization: `Bot ${botToken}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({ attachment_urls: validUrls }),
      signal: controller.signal
    });
  } finally {
    clearTimeout(timeout);
  }
  if (!resp.ok) {
    throw new Error(`Discord refresh-urls th\u1EA5t b\u1EA1i (HTTP ${resp.status}).`);
  }
  const data = await resp.json();
  const map = /* @__PURE__ */ new Map();
  for (const item of data.refreshed_urls || []) {
    if (item.original && item.refreshed) {
      assertOfficialDiscordCdnUrl(item.refreshed);
      map.set(item.original, item.refreshed);
    }
  }
  return map;
}
var readCryptoEngineCache = /* @__PURE__ */ new Map();
function getOrCreateReadCryptoEngine(password, saltB64, iterations) {
  const pwDigest = crypto6.createHash("sha256").update(password).digest("hex").slice(0, 16);
  const key = `${pwDigest}:${saltB64}:${iterations}`;
  const existing = readCryptoEngineCache.get(key);
  if (existing) return existing;
  if (readCryptoEngineCache.size >= 32) {
    const oldest = readCryptoEngineCache.keys().next().value;
    if (oldest) readCryptoEngineCache.delete(oldest);
  }
  const engine = new CryptoEngine(password, Buffer.from(saltB64, "base64"), iterations);
  readCryptoEngineCache.set(key, engine);
  return engine;
}
async function streamDiscordChunkedRange(db, storageObjectId, objectKey, start, end, chunkSize, encryptionMode, onChunk, signal) {
  const rows = db.prepare("SELECT * FROM file_chunks WHERE storage_object_id = ? ORDER BY chunk_index ASC").all(storageObjectId);
  if (rows.length === 0) {
    throw new Error("Kh\xF4ng t\xECm th\u1EA5y metadata ph\xE2n m\u1EA3nh Discord c\u1EE7a t\u1EC7p n\xE0y.");
  }
  const chunkMap = new Map(rows.map((r) => [r.chunk_index, r]));
  const firstChunk = Math.floor(start / chunkSize);
  const lastChunk = Math.floor(end / chunkSize);
  const autoRefresh = getSettingBoolean(db, "discord_auto_refresh_enabled", true);
  const fetchAndDecryptChunk = async (idx, fetchSignal) => {
    const chunk = chunkMap.get(idx);
    if (!chunk || !chunk.external_url) {
      throw new Error(`Thi\u1EBFu URL ph\xE2n m\u1EA3nh #${idx} tr\xEAn Discord.`);
    }
    const cacheKey = `discord:${storageObjectId}:c${idx}`;
    return streamChunkCache.getOrLoad(cacheKey, async () => {
      let currentUrl = chunk.external_url;
      const exp = parseDiscordCdnUrl(currentUrl);
      const botToken = getConfiguredDiscordBotToken(db);
      const isDirect = encryptionMode === "puchcloud-direct-aes-256-gcm";
      const refreshDirect = async () => {
        const meta2 = JSON.parse(chunk.metadata_json || "{}");
        const owner = meta2.webhook_db_id && db.prepare("SELECT user_id FROM user_webhooks WHERE id=?").get(meta2.webhook_db_id);
        if (!owner || !meta2.message_id || !meta2.webhook_db_id) throw new Error("Webhook c\xE1 nh\xE2n c\u1EA7n \u0111\u01B0\u1EE3c gi\u1EEF ho\u1EA1t \u0111\u1ED9ng \u0111\u1EC3 l\xE0m m\u1EDBi URL.");
        const confirmed = await confirmDirectDiscordPart(db, owner.user_id, meta2.webhook_db_id, objectKey.slice(4), idx, chunk.original_size, chunk.checksum, meta2.message_id);
        if (confirmed.attachmentId !== meta2.attachment_id) throw new Error("Attachment ID \u0111\xE3 thay \u0111\u1ED5i.");
        db.prepare("UPDATE file_chunks SET external_url=? WHERE id=?").run(confirmed.attachmentUrl, chunk.id);
        return confirmed.attachmentUrl;
      };
      const refreshViaBotToken = async (url) => {
        if (!autoRefresh || !botToken) return null;
        try {
          const refreshedMap = await refreshDiscordAttachmentUrls(db, [url]);
          const fresh = refreshedMap.get(url);
          if (fresh) db.prepare("UPDATE file_chunks SET external_url = ? WHERE id = ?").run(fresh, chunk.id);
          return fresh || null;
        } catch {
          return null;
        }
      };
      const refreshUrl = async (url) => {
        if (isDirect) {
          try {
            return await refreshDirect();
          } catch (directErr) {
            const viaBotToken2 = await refreshViaBotToken(url);
            if (viaBotToken2) return viaBotToken2;
            throw directErr;
          }
        }
        const viaBotToken = await refreshViaBotToken(url);
        if (viaBotToken) return viaBotToken;
        throw new Error(
          "Li\xEAn k\u1EBFt \u0111\xE3 h\u1EBFt h\u1EA1n v\xE0 kh\xF4ng th\u1EC3 t\u1EF1 \u0111\u1ED9ng l\xE0m m\u1EDBi (ki\u1EC3m tra Discord Bot Token trong C\xE0i \u0111\u1EB7t h\u1EC7 th\u1ED1ng c\xF2n h\u1EE3p l\u1EC7 v\xE0 t\xF9y ch\u1ECDn auto-refresh \u0111ang b\u1EADt, ho\u1EB7c t\u1EC7p/tin nh\u1EAFn g\u1ED1c \u0111\xE3 b\u1ECB xo\xE1 tr\xEAn Discord)."
        );
      };
      if (exp.is_expired) currentUrl = await refreshUrl(currentUrl);
      assertOfficialDiscordCdnUrl(currentUrl);
      let resp = await fetch(currentUrl, { signal: fetchSignal, ...isDirect ? { redirect: "error" } : {} });
      if (resp.status === 403 || resp.status === 404) {
        await resp.body?.cancel().catch(() => {
        });
        currentUrl = await refreshUrl(currentUrl);
        resp = await fetch(currentUrl, { signal: fetchSignal, ...isDirect ? { redirect: "error" } : {} });
      }
      if (!resp.ok) {
        if (resp.status === 404 || resp.status === 403) {
          throw new Error(
            `Li\xEAn k\u1EBFt ph\xE2n m\u1EA3nh #${idx} tr\xEAn Discord CDN \u0111\xE3 h\u1EBFt h\u1EA1n (HTTP ${resp.status}). H\xE3y c\u1EA5u h\xECnh Discord Bot Token trong C\xE0i \u0111\u1EB7t h\u1EC7 th\u1ED1ng \u0111\u1EC3 t\u1EF1 \u0111\u1ED9ng l\xE0m m\u1EDBi URL.`
          );
        }
        throw new Error(`Kh\xF4ng th\u1EC3 t\u1EA3i ph\xE2n m\u1EA3nh #${idx} t\u1EEB Discord CDN (HTTP ${resp.status}).`);
      }
      const encryptedBytes = Buffer.from(await resp.arrayBuffer());
      if (isDirect && encryptedBytes.length !== chunk.encrypted_size) throw new Error("Direct ciphertext size mismatch.");
      const meta = JSON.parse(chunk.metadata_json || "{}");
      if (encryptionMode === "discloud-aes-256-gcm" && meta.salt_b64) {
        const pw = getConfiguredDefaultEncryptionPassword(db);
        if (!pw) {
          throw new Error("Thi\u1EBFu m\u1EADt kh\u1EA9u gi\u1EA3i m\xE3 DisCloud m\u1EB7c \u0111\u1ECBnh trong C\xE0i \u0111\u1EB7t h\u1EC7 th\u1ED1ng.");
        }
        const engine = getOrCreateReadCryptoEngine(pw, meta.salt_b64, meta.kdf_iterations || 12e4);
        const aadBuf = Buffer.from(`${objectKey}:${idx}`, "utf8");
        return engine.decrypt(encryptedBytes, aadBuf);
      }
      if (encryptionMode === "puchcloud-direct-aes-256-gcm") {
        const plain = decryptDirectChunk(encryptedBytes, objectKey, idx);
        if (plain.length !== chunk.original_size || crypto6.createHash("sha256").update(plain).digest("hex") !== chunk.checksum) {
          throw new Error("Direct chunk integrity verification failed.");
        }
        return plain;
      }
      if (encryptionMode === "aes-256-gcm") {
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
    if (!signal?.aborted && chunkMap.has(idx + 1)) {
      void fetchAndDecryptChunk(idx + 1).catch(() => {
      });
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
async function readDiscordChunkedRange(db, storageObjectId, objectKey, start, end, chunkSize, encryptionMode) {
  const slices = [];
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
async function testDiscordPoolHealth(db) {
  const list = loadStoredDiscordWebhooks(db);
  const enabledList = list.filter((w) => w.enabled);
  const targets = enabledList;
  let healthyCount = 0;
  let totalLatency = 0;
  let checkedCount = 0;
  const checkOne = async (item) => {
    checkedCount += 1;
    const t0 = performance.now();
    try {
      const url = decryptSecretString(item.url_encrypted);
      const validated = validateDiscordWebhookUrl(url);
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 4500);
      try {
        const resp = await fetch(validated.url, { method: "GET", signal: controller.signal });
        const latencyMs = Number((performance.now() - t0).toFixed(2));
        totalLatency += latencyMs;
        if (resp.ok) {
          const meta = await resp.json();
          healthyCount += 1;
          item.status = "healthy";
          item.last_error = null;
          item.last_latency_ms = latencyMs;
          if (meta.channel_id) item.channel_id = String(meta.channel_id);
          if (!item.label && meta.name) item.label = String(meta.name).slice(0, 60);
        } else {
          item.status = resp.status === 429 ? "rate_limited" : "error";
          item.last_error = `HTTP ${resp.status}`;
          item.last_latency_ms = latencyMs;
        }
      } finally {
        clearTimeout(timer);
      }
    } catch (err) {
      item.status = "error";
      item.last_error = err instanceof Error ? err.message : "Connection failed";
      item.last_latency_ms = Number((performance.now() - t0).toFixed(2));
    }
    item.updated_at = (/* @__PURE__ */ new Date()).toISOString();
  };
  const concurrency = 15;
  for (let i = 0; i < targets.length; i += concurrency) {
    await Promise.all(targets.slice(i, i + concurrency).map((item) => checkOne(item)));
  }
  saveStoredDiscordWebhooks(db, list);
  const botToken = getConfiguredDiscordBotToken(db);
  let botStatus = {
    configured: Boolean(botToken),
    healthy: false,
    botTag: null,
    message: botToken ? "Not checked" : "Ch\u01B0a c\u1EA5u h\xECnh Bot Token"
  };
  if (botToken) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5e3);
      try {
        const resp = await fetch("https://discord.com/api/v10/users/@me", {
          headers: { Authorization: `Bot ${botToken}` },
          signal: controller.signal
        });
        if (resp.ok) {
          const u = await resp.json();
          botStatus = {
            configured: true,
            healthy: true,
            botTag: u.username ? `${u.username}${u.discriminator && u.discriminator !== "0" ? `#${u.discriminator}` : ""}` : "Discord Bot",
            message: "Bot Token h\u1EE3p l\u1EC7 (s\u1EB5n s\xE0ng auto-refresh URL)"
          };
        } else {
          botStatus = {
            configured: true,
            healthy: false,
            botTag: null,
            message: `Bot Token kh\xF4ng h\u1EE3p l\u1EC7 (HTTP ${resp.status})`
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
        message: err instanceof Error ? err.message : "Kh\xF4ng k\u1EBFt n\u1ED1i \u0111\u01B0\u1EE3c Discord API"
      };
    }
  }
  const avgLatency = checkedCount > 0 ? Number((totalLatency / checkedCount).toFixed(2)) : 0;
  const health = {
    healthy: checkedCount > 0 && healthyCount > 0,
    latencyMs: avgLatency,
    message: checkedCount === 0 ? "Ch\u01B0a c\xF3 Discord Webhook n\xE0o \u0111ang b\u1EADt." : `${healthyCount}/${checkedCount} Discord Webhook ho\u1EA1t \u0111\u1ED9ng b\xECnh th\u01B0\u1EDDng`,
    providerType: "discord_webhook"
  };
  return { health, webhooks: toMaskedWebhooks(list), botStatus };
}
function addWebhooksToPool(db, parsedList) {
  const existing = loadStoredDiscordWebhooks(db);
  const byWebhookId = new Map(existing.map((w) => [w.webhook_id, w]));
  const now = (/* @__PURE__ */ new Date()).toISOString();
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
      const entry = {
        id: crypto6.randomUUID(),
        label: item.label || `Webhook #${nextIndex}`,
        webhook_id: item.webhookId,
        url_encrypted: encryptSecretString(item.url),
        channel_id: item.channelId || null,
        enabled: true,
        status: "configured",
        last_error: null,
        last_latency_ms: null,
        upload_count: 0,
        created_at: now,
        updated_at: now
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
function getTodayUtcKey() {
  return (/* @__PURE__ */ new Date()).toISOString().slice(0, 10);
}
function getSharedPoolDailyStats(db) {
  const dailyLimit = getSettingNumber(db, "shared_pool_daily_limit", 1e5);
  const key = `shared_pool_usage_${getTodayUtcKey()}`;
  const row = db.prepare("SELECT value FROM system_settings WHERE key = ?").get(key);
  const used = Math.max(0, Number(row?.value || 0));
  const remaining = Math.max(0, dailyLimit - used);
  const pct = dailyLimit > 0 ? Math.min(100, Math.round(used / dailyLimit * 100)) : 0;
  return {
    daily_limit: dailyLimit,
    used_today: used,
    remaining_today: remaining,
    pct_used: pct,
    reset_utc: "00:00 UTC"
  };
}
function incrementSharedPoolDailyUsage(db, delta = 1) {
  const key = `shared_pool_usage_${getTodayUtcKey()}`;
  const now = (/* @__PURE__ */ new Date()).toISOString();
  const row = db.prepare("SELECT value FROM system_settings WHERE key = ?").get(key);
  const next = Math.max(0, Number(row?.value || 0)) + Math.max(1, delta);
  db.prepare(
    "INSERT INTO system_settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at"
  ).run(key, String(next), now);
}
function getUserUseSharedPool(db, userId) {
  const row = db.prepare("SELECT use_shared_pool FROM user_storage_prefs WHERE user_id = ?").get(userId);
  if (!row) return true;
  return Boolean(row.use_shared_pool);
}
function setUserUseSharedPool(db, userId, enabled) {
  const now = (/* @__PURE__ */ new Date()).toISOString();
  db.prepare(
    `INSERT INTO user_storage_prefs (user_id, use_shared_pool, updated_at)
     VALUES (?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET use_shared_pool = excluded.use_shared_pool, updated_at = excluded.updated_at`
  ).run(userId, enabled ? 1 : 0, now);
}
function loadUserWebhooks(db, userId) {
  const rows = db.prepare("SELECT * FROM user_webhooks WHERE user_id = ? ORDER BY created_at DESC").all(userId);
  return rows.map((r) => ({
    id: String(r.id),
    user_id: String(r.user_id),
    label: String(r.label),
    webhook_id: String(r.webhook_id),
    url_encrypted: String(r.url_encrypted),
    channel_id: r.channel_id ? String(r.channel_id) : null,
    enabled: Boolean(r.enabled),
    status: String(r.status || "configured"),
    last_error: r.last_error ? String(r.last_error) : null,
    last_latency_ms: r.last_latency_ms !== null && r.last_latency_ms !== void 0 ? Number(r.last_latency_ms) : null,
    bytes_stored: Number(r.bytes_stored || 0),
    upload_count: Number(r.upload_count || 0),
    created_at: String(r.created_at),
    updated_at: String(r.updated_at)
  }));
}
function hasActiveUserWebhooks(db, userId) {
  const list = loadUserWebhooks(db, userId).filter((w) => w.enabled);
  for (const w of list) {
    try {
      validateDiscordWebhookUrl(decryptSecretString(w.url_encrypted));
      return true;
    } catch {
    }
  }
  return false;
}
function toMaskedUserWebhooks(list) {
  return list.map((w) => {
    let masked = `https://discord.com/api/webhooks/${w.webhook_id}/\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u2022`;
    let status = w.status;
    let lastError = w.last_error;
    try {
      masked = maskDiscordWebhookUrl(decryptSecretString(w.url_encrypted));
    } catch {
      status = "error";
      lastError = "C\u1EA7n x\xF3a v\xE0 th\xEAm l\u1EA1i Webhook n\xE0y";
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
      updated_at: w.updated_at
    };
  });
}
function markUserWebhookStatus(db, id, status, lastError, latencyMs, channelId, addBytes = 0) {
  const now = (/* @__PURE__ */ new Date()).toISOString();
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
function addUserWebhook(db, userId, rawUrl, optionalLabel) {
  const validated = validateDiscordWebhookUrl(rawUrl);
  const existing = db.prepare("SELECT id, label FROM user_webhooks WHERE user_id = ? AND webhook_id = ?").get(userId, validated.webhookId);
  const now = (/* @__PURE__ */ new Date()).toISOString();
  const cleanLabel = optionalLabel?.trim().slice(0, 60) || "";
  const encrypted = encryptSecretString(validated.url);
  let targetId;
  if (existing) {
    targetId = existing.id;
    db.prepare(
      `UPDATE user_webhooks SET url_encrypted = ?, label = ?, enabled = 1, status = 'configured', last_error = NULL, updated_at = ? WHERE id = ? AND user_id = ?`
    ).run(encrypted, cleanLabel || existing.label, now, existing.id, userId);
  } else {
    const countRow = db.prepare("SELECT COUNT(*) as c FROM user_webhooks WHERE user_id = ?").get(userId);
    targetId = crypto6.randomUUID();
    const label = cleanLabel || `K\xEAnh l\u01B0u tr\u1EEF ${(countRow?.c || 0) + 1}`;
    db.prepare(
      `INSERT INTO user_webhooks (
        id, user_id, label, webhook_id, url_encrypted, channel_id, enabled, status,
        last_error, last_latency_ms, bytes_stored, upload_count, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, NULL, 1, 'healthy', NULL, NULL, 0, 0, ?, ?)`
    ).run(targetId, userId, label, validated.webhookId, encrypted, now, now);
  }
  ensureDiscordStorageProviderRow(db);
  const loaded = loadUserWebhooks(db, userId).find((w) => w.id === targetId);
  return toMaskedUserWebhooks([loaded])[0];
}
function deleteUserWebhook(db, userId, id) {
  const res = db.prepare("DELETE FROM user_webhooks WHERE id = ? AND user_id = ?").run(id, userId);
  return Number(res.changes || 0) > 0;
}
async function testUserWebhook(db, userId, id) {
  const list = loadUserWebhooks(db, userId);
  const item = list.find((w) => w.id === id);
  if (!item) {
    throw new Error("Kh\xF4ng t\xECm th\u1EA5y k\xEAnh l\u01B0u tr\u1EEF c\xE1 nh\xE2n.");
  }
  const t0 = performance.now();
  let healthy = false;
  let message = "";
  try {
    const plainUrl = decryptSecretString(item.url_encrypted);
    const validated = validateDiscordWebhookUrl(plainUrl);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5e3);
    try {
      const resp = await fetch(validated.url, { method: "GET", signal: controller.signal });
      const latencyMs = Number((performance.now() - t0).toFixed(2));
      if (resp.ok) {
        const meta = await resp.json();
        healthy = true;
        message = `K\u1EBFt n\u1ED1i th\xE0nh c\xF4ng (${latencyMs} ms)`;
        const updatedLabel = meta.name && /^Kênh lưu trữ \d+$/.test(item.label) ? String(meta.name).slice(0, 60) : item.label;
        db.prepare(
          `UPDATE user_webhooks
           SET status = 'healthy', last_error = NULL, last_latency_ms = ?, channel_id = COALESCE(?, channel_id), label = ?, updated_at = ?
           WHERE id = ? AND user_id = ?`
        ).run(latencyMs, meta.channel_id ? String(meta.channel_id) : null, updatedLabel, (/* @__PURE__ */ new Date()).toISOString(), id, userId);
      } else {
        message = `Webhook ph\u1EA3n h\u1ED3i l\u1ED7i HTTP ${resp.status}`;
        markUserWebhookStatus(db, id, resp.status === 429 ? "rate_limited" : "error", message, latencyMs);
      }
    } finally {
      clearTimeout(timer);
    }
  } catch (err) {
    const latencyMs = Number((performance.now() - t0).toFixed(2));
    message = err instanceof Error ? err.message : "Kh\xF4ng th\u1EC3 k\u1EBFt n\u1ED1i \u0111\u1EBFn Discord Webhook";
    markUserWebhookStatus(db, id, "error", message, latencyMs);
  }
  const updated = loadUserWebhooks(db, userId).find((w) => w.id === id);
  return {
    healthy,
    latencyMs: updated.last_latency_ms ?? 0,
    message,
    webhook: toMaskedUserWebhooks([updated])[0]
  };
}
function directPersonalWebhook(db, ownerId, webhookDbId) {
  const item = loadUserWebhooks(db, ownerId).find((w) => w.id === webhookDbId && w.enabled);
  if (!item || loadStoredDiscordWebhooks(db).some((w) => w.webhook_id === item.webhook_id) || db.prepare("SELECT 1 FROM user_webhooks WHERE webhook_id=? AND user_id<>? LIMIT 1").get(item.webhook_id, ownerId)) return null;
  try {
    return { item, url: validateDiscordWebhookUrl(decryptSecretString(item.url_encrypted)).url };
  } catch {
    return null;
  }
}
function getDirectPersonalWebhooks(db, ownerId) {
  const list = loadUserWebhooks(db, ownerId).filter((w) => w.enabled);
  const out = [];
  for (const item of list) {
    try {
      const validated = validateDiscordWebhookUrl(decryptSecretString(item.url_encrypted));
      out.push({ id: item.id, webhook_id: item.webhook_id, url: validated.url });
    } catch {
    }
  }
  return out;
}
function getDirectPoolWebhooks(db, maxCount = 12) {
  const list = loadStoredDiscordWebhooks(db).filter((w) => w.enabled && w.status !== "error");
  const active = list.length > 0 ? list : loadStoredDiscordWebhooks(db).filter((w) => w.enabled);
  if (active.length === 0) return [];
  const offset = Math.floor(Math.random() * active.length);
  const count = Math.min(active.length, Math.max(1, maxCount));
  const out = [];
  for (let i = 0; i < count; i++) {
    const item = active[(offset + i) % active.length];
    try {
      const validated = validateDiscordWebhookUrl(decryptSecretString(item.url_encrypted));
      out.push({ id: item.id, webhook_id: item.webhook_id, url: validated.url });
    } catch {
    }
  }
  return out;
}
function getSharedPoolMemberLimits(db) {
  const dailyRequests = Math.max(100, getSettingNumber(db, "shared_pool_daily_limit", 1e5));
  const memberDailyMb = Math.max(0, getSettingNumber(db, "shared_pool_member_daily_mb", 2048));
  const memberMaxConcurrency = Math.min(8, Math.max(1, getSettingNumber(db, "shared_pool_member_max_concurrency", 1)));
  const memberPacingMs = Math.min(1e4, Math.max(0, getSettingNumber(db, "shared_pool_member_pacing_ms", 600)));
  const adminMaxConcurrency = Math.min(50, Math.max(1, getSettingNumber(db, "admin_pool_max_concurrency", 10)));
  return {
    daily_requests_limit: dailyRequests,
    member_daily_mb: memberDailyMb,
    member_daily_bytes: memberDailyMb * 1024 * 1024,
    member_max_concurrency: memberMaxConcurrency,
    member_pacing_ms: memberPacingMs,
    admin_max_concurrency: adminMaxConcurrency
  };
}
function getMemberSharedPoolDailyBytes(db, userId) {
  const key = `shared_pool_user_bytes_${getTodayUtcKey()}_${userId}`;
  const row = db.prepare("SELECT value FROM system_settings WHERE key = ?").get(key);
  return Math.max(0, Number(row?.value || 0));
}
function incrementMemberSharedPoolDailyBytes(db, userId, bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return getMemberSharedPoolDailyBytes(db, userId);
  const key = `shared_pool_user_bytes_${getTodayUtcKey()}_${userId}`;
  const now = (/* @__PURE__ */ new Date()).toISOString();
  const next = getMemberSharedPoolDailyBytes(db, userId) + Math.floor(bytes);
  db.prepare(
    "INSERT INTO system_settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at"
  ).run(key, String(next), now);
  return next;
}
async function confirmDirectDiscordPartAny(db, ownerId, isPool, webhookDbId, sessionId, partIndex, originalSize, sha256, messageId) {
  let targetUrl = "";
  let targetWebhookId = "";
  if (isPool) {
    const poolList = loadStoredDiscordWebhooks(db);
    const poolItem = poolList.find((w) => w.id === webhookDbId && w.enabled);
    if (!poolItem) throw new DiscordUploadError("Webhook Pool m\u1EB7c \u0111\u1ECBnh kh\xF4ng c\xF2n kh\u1EA3 d\u1EE5ng.", 403);
    try {
      targetUrl = validateDiscordWebhookUrl(decryptSecretString(poolItem.url_encrypted)).url;
      targetWebhookId = poolItem.webhook_id;
    } catch {
      throw new DiscordUploadError("URL Webhook Pool m\u1EB7c \u0111\u1ECBnh kh\xF4ng h\u1EE3p l\u1EC7.", 500);
    }
  } else {
    const userItem = loadUserWebhooks(db, ownerId).find((w) => w.id === webhookDbId && w.enabled);
    if (!userItem) throw new DiscordUploadError("Webhook c\xE1 nh\xE2n kh\xF4ng c\xF2n \u0111\u1EE7 \u0111i\u1EC1u ki\u1EC7n t\u1EA3i tr\u1EF1c ti\u1EBFp.", 403);
    try {
      targetUrl = validateDiscordWebhookUrl(decryptSecretString(userItem.url_encrypted)).url;
      targetWebhookId = userItem.webhook_id;
    } catch {
      throw new DiscordUploadError("URL Webhook c\xE1 nh\xE2n kh\xF4ng h\u1EE3p l\u1EC7.", 400);
    }
  }
  if (!/^\d{15,22}$/.test(messageId) || !/^[a-f0-9]{64}$/.test(sha256)) {
    throw new DiscordUploadError("Metadata ph\u1EA7n kh\xF4ng h\u1EE3p l\u1EC7.", 400);
  }
  let resp;
  try {
    resp = await fetch(`${targetUrl}/messages/${messageId}`, { signal: AbortSignal.timeout(2e4), redirect: "error" });
  } catch {
    throw new DiscordUploadError("Ch\u01B0a x\xE1c nh\u1EADn metadata Discord. Ti\u1EBFp t\u1EE5c \u0111\u1EC3 x\xE1c nh\u1EADn l\u1EA1i, kh\xF4ng t\u1EA3i l\u1EA1i chunk.", 502);
  }
  if (resp.status === 429) {
    let retry = Number(resp.headers.get("retry-after") || 2);
    try {
      const b = await resp.json();
      if (typeof b.retry_after === "number" && Number.isFinite(b.retry_after)) retry = Math.max(retry, b.retry_after);
    } catch {
    }
    throw new DiscordUploadError("Discord gi\u1EDBi h\u1EA1n request x\xE1c nh\u1EADn.", 429, Math.max(1, Number.isFinite(retry) ? Math.ceil(retry) : 2));
  }
  if (!resp.ok) {
    await resp.body?.cancel().catch(() => {
    });
    throw new DiscordUploadError("Kh\xF4ng th\u1EC3 x\xE1c nh\u1EADn message Discord.", 502);
  }
  const msg = await resp.json();
  const a = msg.attachments?.[0];
  const expectedName = `pc_${sessionId}_${partIndex}.dchunk`;
  if (msg.id !== messageId || msg.webhook_id !== targetWebhookId || !/^\d{15,22}$/.test(String(msg.channel_id)) || msg.content !== `pc-direct-v1:${sessionId}:${partIndex}:${sha256}` || msg.attachments?.length !== 1 || !a?.url || !/^\d{15,22}$/.test(String(a.id)) || a.filename !== expectedName || a.size !== originalSize + 28) {
    throw new DiscordUploadError("Message ho\u1EB7c k\xEDch th\u01B0\u1EDBc attachment kh\xF4ng \u0111\xFAng phi\xEAn upload.", 400);
  }
  assertOfficialDiscordCdnUrl(a.url);
  const cdn = new URL(a.url);
  if (cdn.username || cdn.password || cdn.port || !cdn.pathname.startsWith(`/attachments/${msg.channel_id}/${a.id}/`)) {
    throw new DiscordUploadError("Metadata CDN kh\xF4ng h\u1EE3p l\u1EC7.", 400);
  }
  if (isPool) {
    incrementSharedPoolDailyUsage(db, 1);
    const poolList = loadStoredDiscordWebhooks(db);
    const idx = poolList.findIndex((w) => w.id === webhookDbId);
    if (idx !== -1) {
      poolList[idx].upload_count = (poolList[idx].upload_count || 0) + 1;
      poolList[idx].channel_id = String(msg.channel_id);
      poolList[idx].status = "healthy";
      poolList[idx].updated_at = (/* @__PURE__ */ new Date()).toISOString();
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
    encryptionMode: "puchcloud-direct-aes-256-gcm",
    urlExpiresAt: parseDiscordCdnUrl(a.url).expires_at
  };
}
async function confirmDirectDiscordPart(db, ownerId, webhookDbId, sessionId, partIndex, originalSize, sha256, messageId) {
  return confirmDirectDiscordPartAny(db, ownerId, false, webhookDbId, sessionId, partIndex, originalSize, sha256, messageId);
}

// server/openapi.ts
function buildOpenApiSpec(baseUrl) {
  return {
    openapi: "3.1.0",
    info: {
      title: "DisCloud Storage & Streaming REST API",
      version: "1.0.0",
      description: "Self-hosted cloud storage API supporting resumable chunked uploads, AES-256-GCM server-side encryption, HTTP Range streaming, direct asset hosting, share links, and API keys."
    },
    servers: [{ url: `${baseUrl.replace(/\/$/, "")}/api/v1` }],
    components: {
      securitySchemes: {
        BearerAuth: { type: "http", scheme: "bearer", bearerFormat: "JWT" },
        ApiKeyAuth: { type: "apiKey", in: "header", name: "X-API-Key" }
      }
    },
    security: [{ BearerAuth: [] }, { ApiKeyAuth: [] }],
    paths: {
      "/auth/login": {
        post: {
          summary: "Sign in with email and password",
          tags: ["Auth"],
          responses: { "200": { description: "Access token and user profile" } }
        }
      },
      "/auth/me": {
        get: {
          summary: "Get current user profile and quota metrics",
          tags: ["Auth"],
          responses: { "200": { description: "Current user object" } }
        }
      },
      "/files": {
        get: {
          summary: "List files and folders with filters and sorting",
          tags: ["Files"],
          responses: { "200": { description: "Paginated folder and file list" } }
        },
        post: {
          summary: "Upload a file directly (single request) or create a quick text file",
          tags: ["Files"],
          responses: { "201": { description: "Created file metadata with preview, direct, and download URLs" } }
        }
      },
      "/files/{id}": {
        get: { summary: "Get file metadata, versions, and URLs", tags: ["Files"], responses: { "200": { description: "File details" } } },
        patch: { summary: "Rename, move, update visibility, or save text content", tags: ["Files"], responses: { "200": { description: "Updated file" } } },
        delete: { summary: "Soft delete to trash or permanently delete", tags: ["Files"], responses: { "200": { description: "Deleted" } } }
      },
      "/files/{id}/content": {
        get: { summary: "Stream file content with HTTP 206 Range support", tags: ["Streaming"], responses: { "200": { description: "Full content" }, "206": { description: "Partial content" }, "416": { description: "Invalid byte range" } } },
        head: { summary: "Inspect content headers and byte length", tags: ["Streaming"], responses: { "200": { description: "Headers only" } } }
      },
      "/files/{id}/download": {
        get: { summary: "Download file as attachment with resume support", tags: ["Files"], responses: { "200": { description: "File stream" } } }
      },
      "/uploads": {
        post: { summary: "Initialize a resumable chunked upload session", tags: ["Resumable Upload"], responses: { "201": { description: "Upload session details" } } }
      },
      "/uploads/{id}": {
        get: { summary: "Inspect completed parts of a resumable upload session", tags: ["Resumable Upload"], responses: { "200": { description: "Session state" } } },
        delete: { summary: "Abort upload session and clean up temporary parts", tags: ["Resumable Upload"], responses: { "200": { description: "Aborted" } } }
      },
      "/uploads/{id}/parts/{index}": {
        put: { summary: "Upload an individual binary chunk part", tags: ["Resumable Upload"], responses: { "200": { description: "Part stored and checksummed" } } }
      },
      "/uploads/{id}/complete": {
        post: { summary: "Finalize upload, verify SHA-256, and commit metadata", tags: ["Resumable Upload"], responses: { "201": { description: "Completed file record" } } }
      },
      "/folders": {
        post: { summary: "Create a folder", tags: ["Folders"], responses: { "201": { description: "Created folder" } } }
      },
      "/shares": {
        get: { summary: "List active and revoked share links", tags: ["Sharing"], responses: { "200": { description: "Share link list" } } },
        post: { summary: "Create a share link or grant user permission", tags: ["Sharing"], responses: { "201": { description: "Created share link" } } }
      },
      "/api-keys": {
        get: { summary: "List API keys", tags: ["API Keys"], responses: { "200": { description: "API key list" } } },
        post: { summary: "Create a scoped API key", tags: ["API Keys"], responses: { "201": { description: "New API key (shown once)" } } }
      },
      "/health": { get: { summary: "Liveness probe", tags: ["System"], responses: { "200": { description: "Healthy" } } } },
      "/ready": { get: { summary: "Readiness probe (DB & default storage)", tags: ["System"], responses: { "200": { description: "Ready" } } } },
      "/admin/stats": { get: { summary: "Admin system analytics and server metrics", tags: ["Admin"], responses: { "200": { description: "Analytics payload" } } } },
      "/admin/logs": { get: { summary: "Admin audit and sanitized access logs", tags: ["Admin"], responses: { "200": { description: "Log entries" } } } },
      "/admin/storage-providers": { get: { summary: "List storage providers", tags: ["Admin"], responses: { "200": { description: "Storage providers" } } } }
    }
  };
}

// server/thumbnails.ts
var THUMB_MAX_DIM = 480;
var THUMB_MAX_SOURCE_BYTES = 40 * 1024 * 1024;
var THUMB_CACHE_MAX_ENTRIES = 500;
var THUMBNAILABLE_MIME = /^image\/(jpeg|pjpeg|png|gif|webp|bmp|tiff|avif|heic|heif)$/i;
function isThumbnailableImage(mimeType) {
  return THUMBNAILABLE_MIME.test(mimeType || "");
}
var sharpPromise = null;
function loadSharp() {
  if (!sharpPromise) {
    sharpPromise = import("sharp").then((m) => m.default || m).catch(() => null);
  }
  return sharpPromise;
}
var thumbCache = /* @__PURE__ */ new Map();
function cacheGet(key) {
  const hit = thumbCache.get(key);
  if (hit) {
    thumbCache.delete(key);
    thumbCache.set(key, hit);
  }
  return hit;
}
function cacheSet(key, buf) {
  thumbCache.delete(key);
  thumbCache.set(key, buf);
  while (thumbCache.size > THUMB_CACHE_MAX_ENTRIES) {
    const oldest = thumbCache.keys().next().value;
    if (oldest === void 0) break;
    thumbCache.delete(oldest);
  }
}
async function getOrGenerateImageThumbnail(cacheKey, mimeType, sizeBytes, readSourceBytes) {
  if (!isThumbnailableImage(mimeType)) return null;
  if (sizeBytes <= 0 || sizeBytes > THUMB_MAX_SOURCE_BYTES) return null;
  const cached = cacheGet(cacheKey);
  if (cached) return cached;
  const sharp = await loadSharp();
  if (!sharp) return null;
  try {
    const source = await readSourceBytes();
    const webp = await sharp(source, { failOn: "none", limitInputPixels: 268402689 }).rotate().resize({ width: THUMB_MAX_DIM, height: THUMB_MAX_DIM, fit: "inside", withoutEnlargement: true }).webp({ quality: 72 }).toBuffer();
    cacheSet(cacheKey, webp);
    return webp;
  } catch {
    return null;
  }
}

// server/api.ts
var rateWindows = /* @__PURE__ */ new Map();
function checkRateLimit(key, limitPerMin) {
  const now = Date.now();
  const existing = rateWindows.get(key);
  if (!existing || now >= existing.resetAt) {
    if (rateWindows.size > 1e4) {
      rateWindows.clear();
    }
    rateWindows.set(key, { count: 1, resetAt: now + 6e4 });
    return { allowed: true, retryAfterSec: 0 };
  }
  if (existing.count >= limitPerMin) {
    return { allowed: false, retryAfterSec: Math.max(1, Math.ceil((existing.resetAt - now) / 1e3)) };
  }
  existing.count += 1;
  return { allowed: true, retryAfterSec: 0 };
}
function getBaseUrl(req) {
  if (process.env.PUBLIC_BASE_URL) {
    return process.env.PUBLIC_BASE_URL.replace(/\/$/, "");
  }
  const proto = req.headers["x-forwarded-proto"] || req.protocol || "http";
  const host = req.headers["x-forwarded-host"] || req.get("host") || "localhost:3000";
  return `${proto}://${host}`;
}
function getCdnBaseUrl(req) {
  if (process.env.CDN_BASE_URL && process.env.CDN_BASE_URL.trim()) {
    return process.env.CDN_BASE_URL.trim().replace(/\/$/, "");
  }
  return getBaseUrl(req);
}
function formatFileUrls(req, file) {
  const baseUrl = getBaseUrl(req);
  const cdnBase = getCdnBaseUrl(req);
  const ver = file.current_version_id || "v1";
  const encodedName = encodeURIComponent(file.display_name);
  const exp = Math.floor(Date.now() / 1e3) + 3600;
  const sig = signFileAccessUrl(file.id, ver, exp);
  return {
    preview_url: `${baseUrl}/file/${file.id}`,
    direct_url: file.visibility === "public" ? `${cdnBase}/files/${file.id}/${ver}/${encodedName}` : null,
    signed_url: `${cdnBase}/files/${file.id}/${ver}/${encodedName}?exp=${exp}&sig=${sig}`,
    stream_url: `${baseUrl}/api/v1/files/${file.id}/content?exp=${exp}&sig=${sig}`,
    download_url: `${baseUrl}/api/v1/files/${file.id}/download`,
    thumbnail_url: `${baseUrl}/api/v1/files/${file.id}/thumbnail?exp=${exp}&sig=${sig}`
  };
}
function isDescendantFolder(db, folderId, candidateParentId) {
  let cursor = candidateParentId;
  let guard = 0;
  while (cursor && guard < 100) {
    if (cursor === folderId) return true;
    const row = db.prepare("SELECT parent_folder_id FROM folders WHERE id = ?").get(cursor);
    cursor = row?.parent_folder_id ?? null;
    guard += 1;
  }
  return false;
}
function buildBreadcrumb(db, folderId, ownerId) {
  const trail = [];
  let cursor = folderId;
  let guard = 0;
  while (cursor && guard < 50) {
    const row = db.prepare("SELECT id, name, parent_folder_id FROM folders WHERE id = ? AND owner_id = ? AND deleted_at IS NULL").get(cursor, ownerId);
    if (!row) break;
    trail.unshift({ id: row.id, name: row.name });
    cursor = row.parent_folder_id;
    guard += 1;
  }
  return trail;
}
function resolveUniqueFilename(db, ownerId, parentFolderId, desiredName) {
  const existing = db.prepare(
    `SELECT display_name FROM files
       WHERE owner_id = ? AND COALESCE(parent_folder_id, '') = COALESCE(?, '') AND deleted_at IS NULL`
  ).all(ownerId, parentFolderId);
  const existingSet = new Set(existing.map((r) => r.display_name.toLowerCase()));
  if (!existingSet.has(desiredName.toLowerCase())) {
    return desiredName;
  }
  const ext = path5.extname(desiredName);
  const stem = ext ? desiredName.slice(0, -ext.length) : desiredName;
  for (let i = 1; i <= 999; i += 1) {
    const candidate = `${stem} (${i})${ext}`;
    if (!existingSet.has(candidate.toLowerCase())) {
      return candidate;
    }
  }
  return `${stem}_${Date.now()}${ext}`;
}
function getUserStorageUsedBytes(db, userId) {
  const row = db.prepare("SELECT COALESCE(SUM(size_bytes), 0) as total FROM files WHERE owner_id = ? AND deleted_at IS NULL").get(userId);
  return Number(row?.total || 0);
}
function getUserMonthlyMetrics(db, userId) {
  const monthPrefix = (/* @__PURE__ */ new Date()).toISOString().slice(0, 7);
  const usage = db.prepare(
    `SELECT
        COALESCE(SUM(upload_bytes), 0) as upload_bytes,
        COALESCE(SUM(download_bytes), 0) as download_bytes,
        COALESCE(SUM(upload_count), 0) as upload_count,
        COALESCE(SUM(download_count), 0) as download_count,
        COALESCE(SUM(image_views), 0) as image_views
       FROM daily_usage WHERE user_id = ? AND date_key LIKE ?`
  ).get(userId, `${monthPrefix}%`);
  const accessRow = db.prepare("SELECT COALESCE(SUM(access_count), 0) as total_access FROM files WHERE owner_id = ? AND deleted_at IS NULL").get(userId);
  const provider = db.prepare("SELECT id, name, provider_type, status, quota_bytes FROM storage_providers WHERE is_default = 1 LIMIT 1").get();
  const personalWebhooksCount = loadUserWebhooks(db, userId).filter((w) => w.enabled).length;
  return {
    storage_used_bytes: getUserStorageUsedBytes(db, userId),
    monthly_upload_bytes: Number(usage?.upload_bytes || 0),
    monthly_download_bytes: Number(usage?.download_bytes || 0),
    monthly_bandwidth_bytes: Number(usage?.upload_bytes || 0) + Number(usage?.download_bytes || 0),
    total_file_accesses: Number(accessRow?.total_access || 0),
    active_provider: provider || null,
    shared_pool: getSharedPoolDailyStats(db),
    personal_webhooks_count: personalWebhooksCount
  };
}
function canReadFile(db, file, user, query, req) {
  if (file.visibility === "public") return true;
  if (user && (user.role === "admin" || user.id === file.owner_id)) return true;
  if (user) {
    const perm = db.prepare("SELECT id FROM file_permissions WHERE file_id = ? AND user_id = ?").get(file.id, user.id);
    if (perm) return true;
  }
  if (file.visibility === "private") {
    if (!req) return false;
    const cookieUser = resolveCookieSessionUser(db, req);
    if (!cookieUser) return false;
    if (cookieUser.role === "admin" || cookieUser.id === file.owner_id) return true;
    const perm = db.prepare("SELECT id FROM file_permissions WHERE file_id = ? AND user_id = ?").get(file.id, cookieUser.id);
    return Boolean(perm);
  }
  const expRaw = query?.exp;
  const sigRaw = query?.sig;
  if (typeof expRaw === "string" && typeof sigRaw === "string") {
    const exp = Number.parseInt(expRaw, 10);
    if (Number.isFinite(exp) && verifyFileAccessSignature(file.id, file.current_version_id || "v1", exp, sigRaw)) {
      return true;
    }
  }
  const shareToken = query?.share_token;
  if (typeof shareToken === "string" && shareToken.length >= 16) {
    const link = db.prepare("SELECT * FROM share_links WHERE token = ? AND file_id = ? AND is_active = 1").get(shareToken, file.id);
    if (link && !link.password_hash && !link.access_key_hash) {
      if (link.expires_at && new Date(link.expires_at).getTime() < Date.now()) return false;
      return true;
    }
  }
  return false;
}
function canEditFile(db, file, user, shareToken) {
  if (user) {
    if (user.role === "admin" || user.id === file.owner_id) return true;
    const perm = db.prepare("SELECT permission FROM file_permissions WHERE file_id = ? AND user_id = ?").get(file.id, user.id);
    if (perm?.permission === "edit") return true;
  }
  if (shareToken && shareToken.length >= 16) {
    const link = db.prepare("SELECT allow_edit, is_active, expires_at FROM share_links WHERE token = ? AND file_id = ?").get(shareToken, file.id);
    if (link && link.is_active && link.allow_edit) {
      if (!link.expires_at || new Date(link.expires_at).getTime() >= Date.now()) return true;
    }
  }
  return false;
}
async function applyNewTextVersion(db, file, content, updatedByUserId, note) {
  const now = (/* @__PURE__ */ new Date()).toISOString();
  const buf = Buffer.from(content, "utf8");
  const curObj = db.prepare("SELECT provider_id, encryption_mode FROM storage_objects WHERE id = ?").get(file.storage_object_id);
  const adapter = getStorageAdapterForProvider(db, curObj.provider_id);
  const newObjKey = `obj/${crypto7.randomUUID()}`;
  const encrypted = curObj.encryption_mode === "aes-256-gcm";
  const uploaded = await adapter.upload(newObjKey, buf, { encrypt: encrypted, aad: newObjKey });
  const newObjId = crypto7.randomUUID();
  const newVerId = crypto7.randomUUID();
  const maxV = db.prepare("SELECT COALESCE(MAX(version_number), 0) as m FROM file_versions WHERE file_id = ?").get(file.id);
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
function awardTopReferrersVip(db) {
  const top = db.prepare("SELECT id, vip_until FROM users WHERE referral_count > 0 ORDER BY referral_count DESC, created_at ASC LIMIT 10").all();
  const target = new Date(Date.now() + 365 * 864e5).toISOString();
  const now = (/* @__PURE__ */ new Date()).toISOString();
  for (const u of top) {
    if (!u.vip_until || new Date(u.vip_until).getTime() < new Date(target).getTime()) {
      db.prepare("UPDATE users SET vip_until = ?, updated_at = ? WHERE id = ?").run(target, now, u.id);
    }
  }
}
function reconcileUrlImportJobsOnBoot(db) {
  const stuck = db.prepare("SELECT id FROM url_import_jobs WHERE status IN ('pending','downloading','uploading')").all();
  if (stuck.length === 0) return;
  const now = (/* @__PURE__ */ new Date()).toISOString();
  const markFailed = db.prepare("UPDATE url_import_jobs SET status='failed', error_message=?, updated_at=? WHERE id=?");
  for (const { id } of stuck) {
    markFailed.run("M\xE1y ch\u1EE7 \u0111\xE3 kh\u1EDFi \u0111\u1ED9ng l\u1EA1i (v\xED d\u1EE5 do tri\u1EC3n khai b\u1EA3n m\u1EDBi) trong khi \u0111ang x\u1EED l\xFD. Vui l\xF2ng th\u1EED l\u1EA1i.", now, id);
  }
  try {
    const dir = safeResolvePath(UPLOADS_ROOT, "url-import");
    if (fs4.existsSync(dir)) {
      for (const name of fs4.readdirSync(dir)) {
        fs4.promises.unlink(path5.join(dir, name)).catch(() => {
        });
      }
    }
  } catch {
  }
}
function decrementAndCleanupStorageObject(db, storageObjectId) {
  const obj = db.prepare("SELECT * FROM storage_objects WHERE id = ?").get(storageObjectId);
  if (!obj) return;
  const newCount = Math.max(0, Number(obj.ref_count) - 1);
  if (newCount > 0) {
    db.prepare("UPDATE storage_objects SET ref_count = ? WHERE id = ?").run(newCount, obj.id);
    return;
  }
  const fileRefs = db.prepare("SELECT COUNT(*) as c FROM files WHERE storage_object_id = ?").get(obj.id);
  const verRefs = db.prepare("SELECT COUNT(*) as c FROM file_versions WHERE storage_object_id = ?").get(obj.id);
  if (fileRefs.c > 0 || verRefs.c > 0) {
    db.prepare("UPDATE storage_objects SET ref_count = ? WHERE id = ?").run(fileRefs.c + verRefs.c, obj.id);
    return;
  }
  const chunks = db.prepare("SELECT object_key FROM file_chunks WHERE storage_object_id = ?").all(obj.id);
  const adapter = getStorageAdapterForProvider(db, obj.provider_id);
  for (const ch of chunks) {
    if (ch.object_key && !ch.object_key.startsWith("legacy:")) {
      void adapter.delete(ch.object_key).catch(() => {
      });
    }
  }
  if (!obj.object_key.startsWith("legacy:")) {
    void adapter.delete(obj.object_key).catch(() => {
    });
  }
  db.prepare("DELETE FROM storage_objects WHERE id = ?").run(obj.id);
}
async function readFullFileBytes(db, storageObjectId) {
  const obj = db.prepare("SELECT * FROM storage_objects WHERE id = ?").get(storageObjectId);
  if (!obj) {
    throw new Error("Storage object not found");
  }
  const adapter = getStorageAdapterForProvider(db, obj.provider_id);
  const chunks = db.prepare("SELECT * FROM file_chunks WHERE storage_object_id = ? ORDER BY chunk_index ASC").all(obj.id);
  const encrypted = obj.encryption_mode === "aes-256-gcm";
  if (obj.size_bytes === 0) {
    return Buffer.alloc(0);
  }
  if (chunks.length > 0) {
    const meta = JSON.parse(obj.metadata_json || "{}");
    if (db.prepare("SELECT provider_type FROM storage_providers WHERE id=?").get(obj.provider_id)?.provider_type === "discord_webhook") {
      return readDiscordChunkedRange(db, obj.id, obj.object_key, 0, obj.size_bytes - 1, meta.chunk_size || 8 * 1024 * 1024, obj.encryption_mode);
    }
    return adapter.readRange(obj.object_key, 0, obj.size_bytes - 1, {
      encrypted,
      aad: obj.object_key,
      chunkMeta: chunks,
      chunkSize: meta.chunk_size || 8 * 1024 * 1024
    });
  }
  return adapter.download(obj.object_key, { encrypted, aad: obj.object_key });
}
var SESSION_COOKIE = "pc_session";
var SESSION_COOKIE_PATH = "/";
var SESSION_IDLE_MS = 30 * 24 * 60 * 60 * 1e3;
var SESSION_ABSOLUTE_MS = 90 * 24 * 60 * 60 * 1e3;
function readCookie(req, name) {
  const header = req.headers.cookie;
  if (typeof header !== "string") return null;
  for (const part of header.split(";")) {
    const idx = part.indexOf("=");
    if (idx < 0) continue;
    if (part.slice(0, idx).trim() === name) {
      try {
        return decodeURIComponent(part.slice(idx + 1).trim());
      } catch {
        return null;
      }
    }
  }
  return null;
}
function sessionCookieAttrs(req, maxAgeSec) {
  const secure = req.secure || process.env.NODE_ENV === "production";
  return `Path=${SESSION_COOKIE_PATH}; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSec}${secure ? "; Secure" : ""}`;
}
function issueBrowserSession(db, req, res, userId) {
  const raw = crypto7.randomBytes(32).toString("base64url");
  const now = Date.now();
  db.prepare(
    "INSERT INTO auth_sessions (id, user_id, token_hash, created_at, last_used_at, expires_at, absolute_expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)"
  ).run(
    crypto7.randomUUID(),
    userId,
    sha256Hex(raw),
    new Date(now).toISOString(),
    new Date(now).toISOString(),
    new Date(now + SESSION_IDLE_MS).toISOString(),
    new Date(now + SESSION_ABSOLUTE_MS).toISOString()
  );
  res.append("Set-Cookie", `${SESSION_COOKIE}=${raw}; ${sessionCookieAttrs(req, Math.floor(SESSION_IDLE_MS / 1e3))}`);
}
function clearBrowserSession(db, req, res) {
  const raw = readCookie(req, SESSION_COOKIE);
  if (raw) {
    try {
      db.prepare("UPDATE auth_sessions SET revoked_at = ? WHERE token_hash = ? AND revoked_at IS NULL").run((/* @__PURE__ */ new Date()).toISOString(), sha256Hex(raw));
    } catch {
    }
  }
  res.append("Set-Cookie", `${SESSION_COOKIE}=; ${sessionCookieAttrs(req, 0)}`);
}
function resolveCookieSessionUser(db, req) {
  const raw = readCookie(req, SESSION_COOKIE);
  if (!raw) return null;
  const row = db.prepare(
    `SELECT u.id, u.email, u.display_name, u.role, u.quota_bytes, u.bandwidth_quota_bytes, u.is_active
       FROM auth_sessions s JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ? AND s.revoked_at IS NULL AND u.is_active = 1
         AND s.expires_at > ? AND s.absolute_expires_at > ?`
  ).get(sha256Hex(raw), (/* @__PURE__ */ new Date()).toISOString(), (/* @__PURE__ */ new Date()).toISOString());
  return row || null;
}
function hasUnlimitedQuota(user) {
  return user.role === "admin" || !(Number(user.quota_bytes) > 0);
}
function exceedsQuota(user, usedBytes, addBytes) {
  return !hasUnlimitedQuota(user) && usedBytes + addBytes > user.quota_bytes;
}
function testAllowsLoopbackImport() {
  return process.env.NODE_ENV !== "production" && process.env.DISCLOUD_TEST_ALLOW_LOOPBACK_FETCH === "1";
}
function validateImportUrl(raw) {
  let u;
  try {
    u = new URL(raw);
  } catch {
    throw new Error("\u0110\u01B0\u1EDDng d\u1EABn ngu\u1ED3n kh\xF4ng h\u1EE3p l\u1EC7.");
  }
  if (u.username || u.password) throw new Error("Kh\xF4ng ch\u1EA5p nh\u1EADn th\xF4ng tin \u0111\u0103ng nh\u1EADp trong URL.");
  const host = u.hostname.toLowerCase().replace(/\.$/, "");
  if (host === "xem20.net" || host.endsWith(".xem20.net") || host === "downfshare.top" || host.endsWith(".downfshare.top")) {
    throw new Error("Ngu\u1ED3n video n\xE0y ch\u01B0a \u0111\u01B0\u1EE3c h\u1ED7 tr\u1EE3 trong b\u1EA3n tri\u1EC3n khai n\xE0y.");
  }
  if (testAllowsLoopbackImport() && ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname) && ["http:", "https:"].includes(u.protocol)) return u;
  if (/^\[(?:::|fe[89ab]|ff)/i.test(u.hostname)) throw new Error("\u0110\u1ECBa ch\u1EC9 IPv6 b\u1ECB ch\u1EB7n.");
  return validateExternalUrl(raw);
}
async function importAddress(current) {
  const dns = (await import("node:dns/promises")).default;
  const host = current.hostname.replace(/^\[|\]$/g, "");
  if (testAllowsLoopbackImport() && ["localhost", "127.0.0.1", "::1"].includes(host)) {
    return host === "localhost" ? "127.0.0.1" : host;
  }
  let timer;
  const addrs = await Promise.race([
    dns.lookup(host, { all: true, verbatim: true }),
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(Object.assign(new Error(), { code: "ETIMEDOUT" })), 8e3);
    })
  ]).catch((e) => {
    throw new Error("Kh\xF4ng ph\xE2n gi\u1EA3i \u0111\u01B0\u1EE3c t\xEAn mi\u1EC1n ngu\u1ED3n \xB7 DNS \xB7 " + transportCode(e));
  }).finally(() => clearTimeout(timer));
  if (!addrs.length) throw new Error("DNS kh\xF4ng tr\u1EA3 v\u1EC1 \u0111\u1ECBa ch\u1EC9 ngu\u1ED3n.");
  for (const a of addrs) {
    const literal = a.family === 6 ? "[" + a.address + "]" : a.address;
    validateImportUrl(current.protocol + "//" + literal + "/");
  }
  return addrs[0].address;
}
async function fetchExternalUrlForImport(rawUrl, maxRedirects = 5) {
  let current = validateImportUrl(rawUrl);
  let isTicket = false;
  const budget = { remaining: 1 };
  for (let hop = 0; ; hop += 1) {
    isTicket ||= current.hostname === "dl.downfshare.top";
    if (isTicket && current.protocol !== "https:") throw new Error("DownFshare y\xEAu c\u1EA7u link HTTPS.");
    const ip = await importAddress(current);
    const source = (isTicket ? "DownFshare" : "M\xE1y ch\u1EE7 ngu\u1ED3n") + " \xB7 ch\u1EB7ng " + (hop + 1);
    const response = await openPinned(current, ip, budget, source);
    if (response.statusCode && response.statusCode >= 300 && response.statusCode < 400 && response.headers.location) {
      response.destroy();
      if (hop >= maxRedirects) throw new Error("URL chuy\u1EC3n h\u01B0\u1EDBng qu\xE1 nhi\u1EC1u l\u1EA7n.");
      let target;
      try {
        target = new URL(response.headers.location, current);
      } catch {
        throw new Error("\u0110\u1ECBa ch\u1EC9 chuy\u1EC3n h\u01B0\u1EDBng kh\xF4ng h\u1EE3p l\u1EC7.");
      }
      current = validateImportUrl(target.toString());
      if (isTicket && current.protocol !== "https:") throw new Error("T\u1EEB ch\u1ED1i chuy\u1EC3n h\u01B0\u1EDBng v\xE9 sang HTTP.");
      continue;
    }
    if (!response.statusCode || response.statusCode < 200 || response.statusCode >= 300) {
      const code = response.statusCode || 0;
      let snippet = "";
      if (code === 403) {
        const timer = setTimeout(() => response.destroy(), 3e3);
        try {
          for await (const part of response) {
            snippet += Buffer.from(part).subarray(0, 16384).toString("utf8");
            if (snippet.length >= 16384) break;
          }
        } catch {
        } finally {
          clearTimeout(timer);
        }
      }
      response.destroy();
      const label = (isTicket ? "DownFshare" : "M\xE1y ch\u1EE7 ngu\u1ED3n") + (response.fallbackFrom ? " \xB7 HTTP/2 \xB7 " + response.fallbackFrom + " \u2192 HTTP/1.1 \xB7" : "");
      if (/download ticket is invalid or expired/i.test(snippet))
        throw new Error(label + " HTTP 403 \u2014 v\xE9 t\u1EA3i kh\xF4ng h\u1EE3p l\u1EC7 ho\u1EB7c \u0111\xE3 h\u1EBFt h\u1EA1n. H\xE3y xin v\xE9 m\u1EDBi t\u1EEB ngu\u1ED3n.");
      if (code === 429) throw new Error(label + " HTTP 429 \u2014 ngu\u1ED3n gi\u1EDBi h\u1EA1n s\u1ED1 y\xEAu c\u1EA7u. Vui l\xF2ng th\u1EED sau.");
      if (code === 403) throw new Error(label + " HTTP 403 \u2014 ngu\u1ED3n t\u1EEB ch\u1ED1i t\u1EA3i. Ch\u01B0a x\xE1c \u0111\u1ECBnh \u0111\u01B0\u1EE3c nguy\xEAn nh\xE2n.");
      throw new Error(label + " tr\u1EA3 v\u1EC1 l\u1ED7i HTTP " + code + ".");
    }
    const mime = String(response.headers["content-type"] || "").split(";")[0].trim().toLowerCase();
    if (response.statusCode === 206 && !/^bytes 0-([0-9]+)\/([0-9]+)$/.test(response.headers["content-range"] || "")) {
      response.destroy();
      throw new Error("Ngu\u1ED3n tr\u1EA3 m\u1ED9t ph\u1EA7n t\u1EC7p kh\xF4ng x\xE1c \u0111\u1ECBnh.");
    }
    if (response.statusCode === 206) {
      const [end, total] = response.headers["content-range"].slice(8).split("/").map(Number);
      if (end + 1 !== total || Number(response.headers["content-length"]) !== total) {
        response.destroy();
        throw new Error("Ngu\u1ED3n ch\u1EC9 tr\u1EA3 m\u1ED9t ph\u1EA7n t\u1EC7p. \u0110\xE3 d\u1EEBng \u0111\u1EC3 tr\xE1nh l\u01B0u thi\u1EBFu d\u1EEF li\u1EC7u.");
      }
    }
    if ((mime === "text/html" || mime === "application/xhtml+xml") && (isTicket || !/^attachment/i.test(response.headers["content-disposition"] || "")) || isTicket && (mime.startsWith("text/") || mime.includes("json"))) {
      response.destroy();
      throw new Error("Ngu\u1ED3n tr\u1EA3 trang web ho\u1EB7c th\xF4ng b\xE1o l\u1ED7i thay v\xEC t\u1EC7p t\u1EA3i xu\u1ED1ng.");
    }
    return { response, finalUrl: current };
  }
}
function createApiRouter() {
  const router = express.Router();
  const db = getDb();
  const defaultUserQuota = () => {
    const row = db.prepare("SELECT value FROM system_settings WHERE key = 'default_user_quota_bytes'").get();
    const v = row ? Number(row.value) : 50 * 1024 * 1024 * 1024;
    return Number.isFinite(v) && v >= 0 ? Math.round(v) : 50 * 1024 * 1024 * 1024;
  };
  const folderItemCount = db.prepare(
    `SELECT (SELECT COUNT(*) FROM files WHERE owner_id = ? AND parent_folder_id = ? AND deleted_at IS NULL)
          + (SELECT COUNT(*) FROM folders WHERE owner_id = ? AND parent_folder_id = ? AND deleted_at IS NULL) AS n`
  );
  const REFERRAL_REWARD = {
    quotaBytes: 10 * 1024 * 1024 * 1024,
    poolDailyRequests: 100,
    shareLinks: 10,
    vipDays: 3
  };
  const grantReferralReward = (dbRef, referrerId) => {
    const now = (/* @__PURE__ */ new Date()).toISOString();
    const referrer = dbRef.prepare("SELECT vip_until FROM users WHERE id = ?").get(referrerId);
    const base = referrer?.vip_until && new Date(referrer.vip_until).getTime() > Date.now() ? new Date(referrer.vip_until).getTime() : Date.now();
    const newVipUntil = new Date(base + REFERRAL_REWARD.vipDays * 864e5).toISOString();
    dbRef.prepare(
      `UPDATE users SET
           bonus_quota_bytes = bonus_quota_bytes + ?,
           bonus_pool_daily_requests = bonus_pool_daily_requests + ?,
           bonus_share_links = bonus_share_links + ?,
           vip_until = ?,
           referral_count = referral_count + 1,
           quota_bytes = quota_bytes + ?,
           updated_at = ?
         WHERE id = ?`
    ).run(
      REFERRAL_REWARD.quotaBytes,
      REFERRAL_REWARD.poolDailyRequests,
      REFERRAL_REWARD.shareLinks,
      newVipUntil,
      REFERRAL_REWARD.quotaBytes,
      now,
      referrerId
    );
  };
  router.use((req, res, next) => {
    const requestId = crypto7.randomUUID();
    req.requestId = requestId;
    res.setHeader("X-Request-Id", requestId);
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
    const startMs = performance.now();
    res.on("finish", () => {
      if (req.path === "/api/v1/health" || req.path === "/api/v1/ready" || !/^\/(api\/|files\/)/.test(req.path)) return;
      const latencyMs = Number((performance.now() - startMs).toFixed(2));
      const bytesSent = Number(res.getHeader("content-length") || 0);
      try {
        db.prepare(
          `INSERT INTO access_logs (id, file_id, user_id, api_key_id, method, path, status_code, latency_ms, bytes_sent, source, request_id, error_reason, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'origin', ?, ?, ?)`
        ).run(
          crypto7.randomUUID(),
          req.params?.id || null,
          req.authUser?.id || null,
          req.authUser?.api_key_id || null,
          req.method,
          req.path.replace(/(\/public\/share\/)[^/]+/g, "$1[redacted]").slice(0, 200),
          res.statusCode,
          latencyMs,
          Number.isFinite(bytesSent) ? bytesSent : 0,
          requestId,
          res.statusCode >= 400 ? `HTTP ${res.statusCode}` : null,
          (/* @__PURE__ */ new Date()).toISOString()
        );
      } catch {
      }
    });
    next();
  });
  router.use((req, res, next) => {
    const ip = req.ip || req.socket.remoteAddress || "unknown";
    const apiKeyHeader = req.headers["x-api-key"];
    if (typeof apiKeyHeader === "string" && apiKeyHeader.trim()) {
      const keyHash = sha256Hex(apiKeyHeader.trim());
      const keyRow = db.prepare("SELECT * FROM api_keys WHERE key_hash = ? AND revoked_at IS NULL").get(keyHash);
      if (!keyRow) {
        res.status(401).json({ error: "API Key kh\xF4ng h\u1EE3p l\u1EC7 ho\u1EB7c \u0111\xE3 b\u1ECB thu h\u1ED3i." });
        return;
      }
      if (keyRow.expires_at && new Date(keyRow.expires_at).getTime() < Date.now()) {
        res.status(401).json({ error: "API Key \u0111\xE3 h\u1EBFt h\u1EA1n." });
        return;
      }
      if (keyRow.ip_allowlist.trim()) {
        const allowed = keyRow.ip_allowlist.split(",").map((s) => s.trim()).filter(Boolean);
        if (allowed.length > 0 && !allowed.includes(ip)) {
          res.status(403).json({ error: "\u0110\u1ECBa ch\u1EC9 IP kh\xF4ng n\u1EB1m trong danh s\xE1ch cho ph\xE9p c\u1EE7a API Key." });
          return;
        }
      }
      const rl = checkRateLimit(`apikey:${keyRow.id}`, keyRow.rate_limit_per_min || 120);
      if (!rl.allowed) {
        res.setHeader("Retry-After", String(rl.retryAfterSec));
        res.status(429).json({
          error: `V\u01B0\u1EE3t qu\xE1 gi\u1EDBi h\u1EA1n request c\u1EE7a API Key. Vui l\xF2ng th\u1EED l\u1EA1i sau ${rl.retryAfterSec} gi\xE2y.`,
          retry_after: rl.retryAfterSec
        });
        return;
      }
      const userRow = db.prepare("SELECT id, email, display_name, role, quota_bytes, bandwidth_quota_bytes, is_active FROM users WHERE id = ? AND is_active = 1").get(keyRow.owner_id);
      if (!userRow) {
        res.status(401).json({ error: "T\xE0i kho\u1EA3n API Key kh\xF4ng ho\u1EA1t \u0111\u1ED9ng." });
        return;
      }
      const scopes = keyRow.scopes.split(",").map((v) => v.trim());
      const isRead = req.method === "GET" || req.method === "HEAD" || req.path === "/api/v1/files/batch-download";
      const isFilePath = /^\/api\/v1\/(files|folders)(?:\/|$)/.test(req.path) || /^\/files\//.test(req.path);
      const isUploadPath = /^\/api\/v1\/uploads(?:\/|$)/.test(req.path);
      const allowedScope = isFilePath ? scopes.includes(isRead ? "files:read" : "files:write") : isUploadPath && (scopes.includes("uploads:write") || scopes.includes("files:write"));
      if (!allowedScope) {
        res.status(403).json({ error: "API Key kh\xF4ng c\xF3 quy\u1EC1n ph\xF9 h\u1EE3p." });
        return;
      }
      if (userRow) {
        req.authUser = {
          ...userRow,
          api_key_id: keyRow.id,
          api_key_scopes: keyRow.scopes.split(",").map((s) => s.trim()).filter(Boolean)
        };
        db.prepare("UPDATE api_keys SET last_used_at = ?, request_count = request_count + 1 WHERE id = ?").run(
          (/* @__PURE__ */ new Date()).toISOString(),
          keyRow.id
        );
      }
      next();
      return;
    }
    const authHeader = req.headers.authorization;
    let rawToken = "";
    if (typeof authHeader === "string" && authHeader.startsWith("Bearer ")) {
      rawToken = authHeader.slice(7).trim();
    }
    if (rawToken) {
      const payload = verifySessionToken(rawToken);
      if (payload) {
        const userRow = db.prepare("SELECT id, email, display_name, role, quota_bytes, bandwidth_quota_bytes, is_active FROM users WHERE id = ? AND is_active = 1").get(payload.sub);
        if (userRow) {
          req.authUser = userRow;
        }
      }
    }
    const ipRl = checkRateLimit(`ip:${ip}`, 600);
    if (!ipRl.allowed) {
      res.setHeader("Retry-After", String(ipRl.retryAfterSec));
      res.status(429).json({
        error: `Qu\xE1 nhi\u1EC1u y\xEAu c\u1EA7u t\u1EEB \u0111\u1ECBa ch\u1EC9 IP c\u1EE7a b\u1EA1n. Th\u1EED l\u1EA1i sau ${ipRl.retryAfterSec} gi\xE2y.`,
        retry_after: ipRl.retryAfterSec
      });
      return;
    }
    next();
  });
  function requireAuth(req, res, next) {
    if (!req.authUser) {
      res.status(401).json({ error: "Y\xEAu c\u1EA7u \u0111\u0103ng nh\u1EADp ho\u1EB7c API Key h\u1EE3p l\u1EC7." });
      return;
    }
    next();
  }
  function requireAdmin(req, res, next) {
    if (!req.authUser || req.authUser.api_key_id) {
      res.status(401).json({ error: "Y\xEAu c\u1EA7u phi\xEAn \u0111\u0103ng nh\u1EADp qu\u1EA3n tr\u1ECB." });
      return;
    }
    if (req.authUser.role !== "admin") {
      res.status(403).json({ error: "Ch\u1EC9 qu\u1EA3n tr\u1ECB vi\xEAn (Admin) m\u1EDBi c\xF3 quy\u1EC1n truy c\u1EADp." });
      return;
    }
    next();
  }
  router.get("/api/v1/health", (_req, res) => {
    res.json({ status: "ok", service: "discloud-api", timestamp: (/* @__PURE__ */ new Date()).toISOString() });
  });
  router.get("/api/v1/ready", async (_req, res) => {
    try {
      db.prepare("SELECT 1 as ok").get();
      const adapter = getStorageAdapterForProvider(db, "local-default");
      const health = await adapter.getHealth();
      res.status(health.healthy ? 200 : 503).json({
        ready: health.healthy,
        database: "ok",
        storage: health
      });
    } catch (err) {
      res.status(503).json({ ready: false, error: err instanceof Error ? err.message : "Not ready" });
    }
  });
  router.get("/api/v1/openapi.json", (req, res) => {
    res.json(buildOpenApiSpec(getBaseUrl(req)));
  });
  router.get("/api/v1/auth/bootstrap-status", (_req, res) => {
    const adminCount = db.prepare("SELECT COUNT(*) as c FROM users WHERE role = 'admin'").get();
    const setting = db.prepare("SELECT value FROM system_settings WHERE key = 'allow_public_registration'").get();
    res.json({
      needs_admin_setup: adminCount.c === 0,
      allow_registration: (setting?.value ?? "true") === "true"
    });
  });
  router.post("/api/v1/auth/setup-admin", (req, res) => {
    if (process.env.NODE_ENV === "production") {
      res.status(403).json({ error: "Kh\u1EDFi t\u1EA1o admin qua bi\u1EBFn m\xF4i tr\u01B0\u1EDDng b\u1EA3o m\u1EADt." });
      return;
    }
    const adminCount = db.prepare("SELECT COUNT(*) as c FROM users WHERE role = 'admin'").get();
    if (adminCount.c > 0) {
      res.status(409).json({ error: "T\xE0i kho\u1EA3n qu\u1EA3n tr\u1ECB ban \u0111\u1EA7u \u0111\xE3 \u0111\u01B0\u1EE3c thi\u1EBFt l\u1EADp." });
      return;
    }
    const { email, password, display_name } = req.body || {};
    const cleanEmail = typeof email === "string" ? email.trim().toLowerCase() : "";
    const cleanName = typeof display_name === "string" && display_name.trim() ? display_name.trim().slice(0, 80) : "Administrator";
    if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      res.status(400).json({ error: "Email kh\xF4ng h\u1EE3p l\u1EC7." });
      return;
    }
    if (typeof password !== "string" || password.length < 8) {
      res.status(400).json({ error: "M\u1EADt kh\u1EA9u qu\u1EA3n tr\u1ECB ph\u1EA3i d\xE0i t\u1ED1i thi\u1EC3u 8 k\xFD t\u1EF1." });
      return;
    }
    const now = (/* @__PURE__ */ new Date()).toISOString();
    const userId = crypto7.randomUUID();
    db.prepare(
      `INSERT INTO users (id, email, display_name, password_hash, role, quota_bytes, bandwidth_quota_bytes, is_active, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'admin', ?, ?, 1, ?, ?)`
    ).run(userId, cleanEmail, cleanName, hashPassword(password), 0, 500 * 1024 * 1024 * 1024, now, now);
    writeAuditLog(db, {
      actorId: userId,
      actorEmail: cleanEmail,
      action: "admin.bootstrap",
      resourceType: "user",
      resourceId: userId,
      requestId: req.requestId,
      ipAddress: req.ip,
      statusCode: 201,
      detail: "Initial administrator account claimed"
    });
    const token = signSessionToken({ sub: userId, email: cleanEmail, role: "admin" });
    issueBrowserSession(db, req, res, userId);
    res.status(201).json({
      access_token: token,
      token_type: "Bearer",
      user: {
        id: userId,
        email: cleanEmail,
        display_name: cleanName,
        role: "admin",
        quota_bytes: 0,
        bandwidth_quota_bytes: 500 * 1024 * 1024 * 1024
      }
    });
  });
  router.post("/api/v1/auth/register", (req, res) => {
    const setting = db.prepare("SELECT value FROM system_settings WHERE key = 'allow_public_registration'").get();
    if ((setting?.value ?? "true") !== "true") {
      res.status(403).json({ error: "\u0110\u0103ng k\xFD t\xE0i kho\u1EA3n m\u1EDBi \u0111ang t\u1EA1m kh\xF3a b\u1EDFi qu\u1EA3n tr\u1ECB vi\xEAn." });
      return;
    }
    const { email, password, display_name, referral_code } = req.body || {};
    const cleanEmail = typeof email === "string" ? email.trim().toLowerCase() : "";
    const cleanName = typeof display_name === "string" && display_name.trim() ? display_name.trim().slice(0, 80) : cleanEmail.split("@")[0];
    if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      res.status(400).json({ error: "Email kh\xF4ng h\u1EE3p l\u1EC7." });
      return;
    }
    if (typeof password !== "string" || password.length < 8) {
      res.status(400).json({ error: "M\u1EADt kh\u1EA9u ph\u1EA3i d\xE0i t\u1ED1i thi\u1EC3u 8 k\xFD t\u1EF1." });
      return;
    }
    const existing = db.prepare("SELECT id FROM users WHERE email = ?").get(cleanEmail);
    if (existing) {
      res.status(409).json({ error: "Email n\xE0y \u0111\xE3 \u0111\u01B0\u1EE3c \u0111\u0103ng k\xFD." });
      return;
    }
    let referrer;
    const cleanReferralCode = typeof referral_code === "string" ? referral_code.trim().toUpperCase() : "";
    if (cleanReferralCode) {
      referrer = db.prepare("SELECT id FROM users WHERE referral_code = ?").get(cleanReferralCode);
    }
    const now = (/* @__PURE__ */ new Date()).toISOString();
    const userId = crypto7.randomUUID();
    const ownReferralCode = crypto7.randomBytes(5).toString("hex").toUpperCase();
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
        action: "referral.redeemed",
        resourceType: "user",
        resourceId: referrer.id,
        requestId: req.requestId,
        ipAddress: req.ip,
        statusCode: 201,
        detail: `new_user=${userId}`
      });
    }
    writeAuditLog(db, {
      actorId: userId,
      actorEmail: cleanEmail,
      action: "auth.register",
      resourceType: "user",
      resourceId: userId,
      requestId: req.requestId,
      ipAddress: req.ip,
      statusCode: 201
    });
    const token = signSessionToken({ sub: userId, email: cleanEmail, role: "user" });
    issueBrowserSession(db, req, res, userId);
    res.status(201).json({
      access_token: token,
      token_type: "Bearer",
      user: {
        id: userId,
        email: cleanEmail,
        display_name: cleanName,
        role: "user",
        quota_bytes: defaultUserQuota(),
        bandwidth_quota_bytes: 100 * 1024 * 1024 * 1024
      }
    });
  });
  router.post("/api/v1/auth/login", (req, res) => {
    const { email, password } = req.body || {};
    const cleanEmail = typeof email === "string" ? email.trim().toLowerCase() : "";
    if (!cleanEmail || typeof password !== "string" || !password) {
      res.status(400).json({ error: "Vui l\xF2ng nh\u1EADp \u0111\u1EA7y \u0111\u1EE7 email v\xE0 m\u1EADt kh\u1EA9u." });
      return;
    }
    const row = db.prepare("SELECT * FROM users WHERE email = ?").get(cleanEmail);
    if (!row || !verifyPassword(password, row.password_hash)) {
      writeAuditLog(db, {
        actorEmail: cleanEmail,
        action: "auth.login_failed",
        resourceType: "session",
        requestId: req.requestId,
        ipAddress: req.ip,
        statusCode: 401,
        detail: "Invalid credentials"
      });
      res.status(401).json({ error: "Email ho\u1EB7c m\u1EADt kh\u1EA9u kh\xF4ng ch\xEDnh x\xE1c." });
      return;
    }
    if (!row.is_active) {
      res.status(403).json({ error: "T\xE0i kho\u1EA3n \u0111\xE3 b\u1ECB v\xF4 hi\u1EC7u h\xF3a." });
      return;
    }
    const token = signSessionToken({ sub: row.id, email: row.email, role: row.role });
    issueBrowserSession(db, req, res, row.id);
    writeAuditLog(db, {
      actorId: row.id,
      actorEmail: row.email,
      action: "auth.login",
      resourceType: "session",
      requestId: req.requestId,
      ipAddress: req.ip,
      statusCode: 200
    });
    res.json({
      access_token: token,
      token_type: "Bearer",
      user: {
        id: row.id,
        email: row.email,
        display_name: row.display_name,
        role: row.role,
        quota_bytes: row.quota_bytes,
        bandwidth_quota_bytes: row.bandwidth_quota_bytes
      }
    });
  });
  router.post("/api/v1/auth/refresh", (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    if (req.headers["x-puchcloud-session"] !== "1") {
      res.status(400).json({ error: "Y\xEAu c\u1EA7u kh\xF4ng h\u1EE3p l\u1EC7." });
      return;
    }
    const raw = readCookie(req, SESSION_COOKIE);
    if (!raw) {
      res.status(401).json({ error: "Ch\u01B0a c\xF3 phi\xEAn \u0111\u0103ng nh\u1EADp." });
      return;
    }
    const row = db.prepare(
      `SELECT s.id AS session_id, s.expires_at, s.absolute_expires_at, u.id, u.email, u.display_name, u.role, u.quota_bytes, u.bandwidth_quota_bytes
       FROM auth_sessions s JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ? AND s.revoked_at IS NULL AND u.is_active = 1`
    ).get(sha256Hex(raw));
    const now = Date.now();
    if (!row || new Date(row.expires_at).getTime() < now || new Date(row.absolute_expires_at).getTime() < now) {
      res.append("Set-Cookie", `${SESSION_COOKIE}=; ${sessionCookieAttrs(req, 0)}`);
      res.status(401).json({ error: "Phi\xEAn \u0111\u0103ng nh\u1EADp \u0111\xE3 h\u1EBFt h\u1EA1n. Vui l\xF2ng \u0111\u0103ng nh\u1EADp l\u1EA1i." });
      return;
    }
    const idleUntil = Math.min(now + SESSION_IDLE_MS, new Date(row.absolute_expires_at).getTime());
    db.prepare("UPDATE auth_sessions SET last_used_at = ?, expires_at = ? WHERE id = ?").run(new Date(now).toISOString(), new Date(idleUntil).toISOString(), row.session_id);
    res.append("Set-Cookie", `${SESSION_COOKIE}=${raw}; ${sessionCookieAttrs(req, Math.max(0, Math.floor((idleUntil - now) / 1e3)))}`);
    res.json({
      access_token: signSessionToken({ sub: row.id, email: row.email, role: row.role }),
      token_type: "Bearer",
      user: { id: row.id, email: row.email, display_name: row.display_name, role: row.role, quota_bytes: row.quota_bytes, bandwidth_quota_bytes: row.bandwidth_quota_bytes }
    });
  });
  router.post("/api/v1/auth/logout", (req, res) => {
    clearBrowserSession(db, req, res);
    if (req.authUser) {
      writeAuditLog(db, {
        actorId: req.authUser.id,
        actorEmail: req.authUser.email,
        action: "auth.logout",
        resourceType: "session",
        requestId: req.requestId,
        ipAddress: req.ip
      });
    }
    res.json({ ok: true });
  });
  router.get("/api/v1/auth/me", requireAuth, (req, res) => {
    const metrics = getUserMonthlyMetrics(db, req.authUser.id);
    const extra = db.prepare(
      "SELECT idle_logout_minutes, referral_code, referral_count, vip_until, bonus_quota_bytes, bonus_pool_daily_requests, bonus_share_links FROM users WHERE id = ?"
    ).get(req.authUser.id);
    res.json({
      user: {
        id: req.authUser.id,
        email: req.authUser.email,
        display_name: req.authUser.display_name,
        role: req.authUser.role,
        quota_bytes: req.authUser.quota_bytes,
        bandwidth_quota_bytes: req.authUser.bandwidth_quota_bytes,
        idle_logout_minutes: extra?.idle_logout_minutes ?? 0,
        referral_code: extra?.referral_code ?? null,
        referral_count: extra?.referral_count ?? 0,
        vip_until: extra?.vip_until ?? null,
        is_vip: Boolean(extra?.vip_until && new Date(extra.vip_until).getTime() > Date.now()),
        bonus_quota_bytes: extra?.bonus_quota_bytes ?? 0,
        bonus_pool_daily_requests: extra?.bonus_pool_daily_requests ?? 0,
        bonus_share_links: extra?.bonus_share_links ?? 0
      },
      metrics
    });
  });
  router.patch("/api/v1/auth/me", requireAuth, (req, res) => {
    const { display_name, current_password, new_password, idle_logout_minutes } = req.body || {};
    const now = (/* @__PURE__ */ new Date()).toISOString();
    if (typeof display_name === "string" && display_name.trim()) {
      db.prepare("UPDATE users SET display_name = ?, updated_at = ? WHERE id = ?").run(
        display_name.trim().slice(0, 80),
        now,
        req.authUser.id
      );
    }
    if (idle_logout_minutes !== void 0) {
      const allowed = [0, 5, 15, 30, 60];
      const v = Number(idle_logout_minutes);
      if (!allowed.includes(v)) {
        res.status(400).json({ error: "Gi\xE1 tr\u1ECB t\u1EF1 \u0111\u1ED9ng \u0111\u0103ng xu\u1EA5t kh\xF4ng h\u1EE3p l\u1EC7." });
        return;
      }
      db.prepare("UPDATE users SET idle_logout_minutes = ?, updated_at = ? WHERE id = ?").run(v, now, req.authUser.id);
    }
    if (new_password !== void 0) {
      if (typeof new_password !== "string" || new_password.length < 8) {
        res.status(400).json({ error: "M\u1EADt kh\u1EA9u m\u1EDBi ph\u1EA3i d\xE0i t\u1ED1i thi\u1EC3u 8 k\xFD t\u1EF1." });
        return;
      }
      const userRow = db.prepare("SELECT password_hash FROM users WHERE id = ?").get(req.authUser.id);
      if (typeof current_password !== "string" || !verifyPassword(current_password, userRow.password_hash)) {
        res.status(400).json({ error: "M\u1EADt kh\u1EA9u hi\u1EC7n t\u1EA1i kh\xF4ng \u0111\xFAng." });
        return;
      }
      db.prepare("UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?").run(
        hashPassword(new_password),
        now,
        req.authUser.id
      );
      db.prepare("UPDATE auth_sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL").run(now, req.authUser.id);
      if (!req.authUser.api_key_id) issueBrowserSession(db, req, res, req.authUser.id);
    }
    const updated = db.prepare(
      "SELECT id, email, display_name, role, quota_bytes, bandwidth_quota_bytes, idle_logout_minutes FROM users WHERE id = ?"
    ).get(req.authUser.id);
    res.json({ user: updated });
  });
  router.get("/api/v1/referrals/leaderboard", requireAuth, (req, res) => {
    const top = db.prepare(
      `SELECT display_name, referral_count FROM users
         WHERE referral_count > 0 ORDER BY referral_count DESC, created_at ASC LIMIT 10`
    ).all();
    res.json({ leaderboard: top, reward_vip_days: 365 });
  });
  router.get("/api/v1/storage/breakdown", requireAuth, (req, res) => {
    const rows = db.prepare("SELECT mime_type, display_name, size_bytes FROM files WHERE owner_id = ? AND deleted_at IS NULL").all(req.authUser.id);
    const totals = {};
    for (const f of rows) {
      const cat = classifyFileCategory(f.mime_type || "", f.display_name || "");
      if (!totals[cat]) totals[cat] = { bytes: 0, count: 0 };
      totals[cat].bytes += Number(f.size_bytes) || 0;
      totals[cat].count += 1;
    }
    res.json({
      breakdown: Object.entries(totals).map(([category, v]) => ({ category, bytes: v.bytes, count: v.count })).sort((a, b) => b.bytes - a.bytes)
    });
  });
  router.post("/api/v1/folders", requireAuth, (req, res) => {
    const { name, parent_folder_id } = req.body || {};
    const cleanName = sanitizeDisplayName(typeof name === "string" ? name : "");
    if (!cleanName || cleanName === "untitled") {
      if (!name || !String(name).trim()) {
        res.status(400).json({ error: "T\xEAn th\u01B0 m\u1EE5c kh\xF4ng \u0111\u01B0\u1EE3c \u0111\u1EC3 tr\u1ED1ng." });
        return;
      }
    }
    const parentId = typeof parent_folder_id === "string" && parent_folder_id ? parent_folder_id : null;
    if (parentId) {
      const parent = db.prepare("SELECT id FROM folders WHERE id = ? AND owner_id = ? AND deleted_at IS NULL").get(parentId, req.authUser.id);
      if (!parent) {
        res.status(404).json({ error: "Th\u01B0 m\u1EE5c cha kh\xF4ng t\u1ED3n t\u1EA1i." });
        return;
      }
      const trail = buildBreadcrumb(db, parentId, req.authUser.id);
      if (trail.length >= 25) {
        res.status(400).json({ error: "\u0110\u1EA1t gi\u1EDBi h\u1EA1n \u0111\u1ED9 s\xE2u th\u01B0 m\u1EE5c cho ph\xE9p (25 c\u1EA5p)." });
        return;
      }
    }
    const existing = db.prepare(
      `SELECT id FROM folders
         WHERE owner_id = ? AND COALESCE(parent_folder_id, '') = COALESCE(?, '') AND lower(name) = lower(?) AND deleted_at IS NULL`
    ).get(req.authUser.id, parentId, cleanName);
    if (existing) {
      res.status(409).json({ error: "\u0110\xE3 t\u1ED3n t\u1EA1i th\u01B0 m\u1EE5c c\xF9ng t\xEAn trong v\u1ECB tr\xED n\xE0y." });
      return;
    }
    const now = (/* @__PURE__ */ new Date()).toISOString();
    const id = crypto7.randomUUID();
    db.prepare(
      `INSERT INTO folders (id, owner_id, parent_folder_id, name, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)`
    ).run(id, req.authUser.id, parentId, cleanName, now, now);
    const folder = db.prepare("SELECT * FROM folders WHERE id = ?").get(id);
    res.status(201).json({ folder });
  });
  router.get("/api/v1/folders/tree", requireAuth, (req, res) => {
    const folders = db.prepare("SELECT id, parent_folder_id, name FROM folders WHERE owner_id = ? AND deleted_at IS NULL ORDER BY name ASC").all(req.authUser.id);
    res.json({ folders });
  });
  router.get("/api/v1/folders/:id", requireAuth, (req, res) => {
    const folder = db.prepare("SELECT * FROM folders WHERE id = ? AND owner_id = ?").get(req.params.id, req.authUser.id);
    if (!folder) {
      res.status(404).json({ error: "Kh\xF4ng t\xECm th\u1EA5y th\u01B0 m\u1EE5c." });
      return;
    }
    res.json({
      folder,
      breadcrumbs: buildBreadcrumb(db, String(req.params.id), req.authUser.id)
    });
  });
  router.patch("/api/v1/folders/:id", requireAuth, (req, res) => {
    const folderId = String(req.params.id);
    const folder = db.prepare("SELECT * FROM folders WHERE id = ? AND owner_id = ? AND deleted_at IS NULL").get(folderId, req.authUser.id);
    if (!folder) {
      res.status(404).json({ error: "Kh\xF4ng t\xECm th\u1EA5y th\u01B0 m\u1EE5c." });
      return;
    }
    const { name, parent_folder_id } = req.body || {};
    let nextName = folder.name;
    let nextParent = folder.parent_folder_id;
    if (typeof name === "string" && name.trim()) {
      nextName = sanitizeDisplayName(name);
    }
    if (parent_folder_id !== void 0) {
      const targetParent = parent_folder_id ? String(parent_folder_id) : null;
      if (targetParent) {
        if (targetParent === folderId || isDescendantFolder(db, folderId, targetParent)) {
          res.status(400).json({ error: "Kh\xF4ng th\u1EC3 di chuy\u1EC3n th\u01B0 m\u1EE5c v\xE0o ch\xEDnh n\xF3 ho\u1EB7c th\u01B0 m\u1EE5c con c\u1EE7a n\xF3." });
          return;
        }
        const exists = db.prepare("SELECT id FROM folders WHERE id = ? AND owner_id = ? AND deleted_at IS NULL").get(targetParent, req.authUser.id);
        if (!exists) {
          res.status(404).json({ error: "Th\u01B0 m\u1EE5c \u0111\xEDch kh\xF4ng t\u1ED3n t\u1EA1i." });
          return;
        }
      }
      nextParent = targetParent;
    }
    db.prepare("UPDATE folders SET name = ?, parent_folder_id = ?, updated_at = ? WHERE id = ?").run(
      nextName,
      nextParent,
      (/* @__PURE__ */ new Date()).toISOString(),
      folderId
    );
    const updated = db.prepare("SELECT * FROM folders WHERE id = ?").get(folderId);
    res.json({ folder: updated });
  });
  router.post("/api/v1/folders/:id/star", requireAuth, (req, res) => {
    const folderId = String(req.params.id);
    const existing = db.prepare("SELECT 1 FROM starred_items WHERE user_id = ? AND item_type = 'folder' AND item_id = ?").get(req.authUser.id, folderId);
    if (existing) {
      db.prepare("DELETE FROM starred_items WHERE user_id = ? AND item_type = 'folder' AND item_id = ?").run(
        req.authUser.id,
        folderId
      );
      res.json({ starred: false });
    } else {
      db.prepare("INSERT OR IGNORE INTO starred_items (user_id, item_type, item_id, created_at) VALUES (?, 'folder', ?, ?)").run(
        req.authUser.id,
        folderId,
        (/* @__PURE__ */ new Date()).toISOString()
      );
      res.json({ starred: true });
    }
  });
  router.delete("/api/v1/folders/:id", requireAuth, (req, res) => {
    const folderId = String(req.params.id);
    const permanent = req.query.permanent === "true";
    const folder = db.prepare("SELECT * FROM folders WHERE id = ? AND owner_id = ?").get(folderId, req.authUser.id);
    if (!folder) {
      res.status(404).json({ error: "Kh\xF4ng t\xECm th\u1EA5y th\u01B0 m\u1EE5c." });
      return;
    }
    if (permanent) {
      const subFiles = db.prepare("SELECT id, storage_object_id FROM files WHERE parent_folder_id = ? AND owner_id = ?").all(folderId, req.authUser.id);
      for (const f of subFiles) {
        db.prepare("DELETE FROM files WHERE id = ?").run(f.id);
        decrementAndCleanupStorageObject(db, f.storage_object_id);
      }
      db.prepare("DELETE FROM folders WHERE id = ?").run(folderId);
      res.json({ deleted: true, permanent: true });
      return;
    }
    const now = (/* @__PURE__ */ new Date()).toISOString();
    db.prepare(
      "UPDATE folders SET deleted_at = ?, deleted_by = ?, original_parent_id = parent_folder_id, updated_at = ? WHERE id = ?"
    ).run(now, req.authUser.id, now, folderId);
    res.json({ deleted: true, permanent: false });
  });
  router.post("/api/v1/folders/:id/restore", requireAuth, (req, res) => {
    const folderId = String(req.params.id);
    const folder = db.prepare("SELECT * FROM folders WHERE id = ? AND owner_id = ? AND deleted_at IS NOT NULL").get(folderId, req.authUser.id);
    if (!folder) {
      res.status(404).json({ error: "Kh\xF4ng t\xECm th\u1EA5y th\u01B0 m\u1EE5c trong th\xF9ng r\xE1c." });
      return;
    }
    let restoreParent = null;
    if (folder.original_parent_id) {
      const exists = db.prepare("SELECT id FROM folders WHERE id = ? AND owner_id = ? AND deleted_at IS NULL").get(folder.original_parent_id, req.authUser.id);
      if (exists) restoreParent = folder.original_parent_id;
    }
    db.prepare(
      "UPDATE folders SET deleted_at = NULL, deleted_by = NULL, parent_folder_id = ?, updated_at = ? WHERE id = ?"
    ).run(restoreParent, (/* @__PURE__ */ new Date()).toISOString(), folderId);
    res.json({ restored: true, parent_folder_id: restoreParent });
  });
  router.get("/api/v1/folders/:id/download", requireAuth, async (req, res) => {
    const folderId = String(req.params.id);
    const folder = db.prepare("SELECT id, name FROM folders WHERE id = ? AND owner_id = ? AND deleted_at IS NULL").get(folderId, req.authUser.id);
    if (!folder) {
      res.status(404).json({ error: "Kh\xF4ng t\xECm th\u1EA5y th\u01B0 m\u1EE5c." });
      return;
    }
    const entries = [];
    const walk = async (curFolderId, prefix) => {
      const files = db.prepare("SELECT id, display_name, storage_object_id FROM files WHERE parent_folder_id = ? AND owner_id = ? AND deleted_at IS NULL").all(curFolderId, req.authUser.id);
      for (const f of files) {
        try {
          const data = await readFullFileBytes(db, f.storage_object_id);
          entries.push({ name: `${prefix}${f.display_name}`, data });
        } catch {
        }
      }
      const subs = db.prepare("SELECT id, name FROM folders WHERE parent_folder_id = ? AND owner_id = ? AND deleted_at IS NULL").all(curFolderId, req.authUser.id);
      for (const s of subs) {
        await walk(s.id, `${prefix}${s.name}/`);
      }
    };
    await walk(folder.id, `${folder.name}/`);
    const zipBuf = buildZipBuffer(entries);
    recordDailyUsage(db, req.authUser.id, { downloadBytes: zipBuf.length, downloadCount: 1 });
    res.setHeader("Content-Type", "application/zip");
    res.setHeader("Content-Disposition", `attachment; filename*=UTF-8''${encodeURIComponent(folder.name + ".zip")}`);
    res.setHeader("Content-Length", String(zipBuf.length));
    res.send(zipBuf);
  });
  router.get("/api/v1/files", requireAuth, (req, res) => {
    const userId = req.authUser.id;
    const view = String(req.query.view || "my_drive");
    const folderId = req.query.folder_id ? String(req.query.folder_id) : null;
    const search = typeof req.query.search === "string" ? req.query.search.trim().toLowerCase() : "";
    const category = String(req.query.category || "all");
    const tagId = typeof req.query.tag_id === "string" ? req.query.tag_id.trim() : "";
    const dateRange = String(req.query.date_range || "all");
    const sortBy = String(req.query.sort_by || "name");
    const sortDir = String(req.query.sort_dir || "asc").toLowerCase() === "desc" ? "DESC" : "ASC";
    const page = Math.max(1, Number.parseInt(String(req.query.page || "1"), 10) || 1);
    const limit = Math.min(200, Math.max(1, Number.parseInt(String(req.query.limit || "100"), 10) || 100));
    let folders = [];
    let rawFiles = [];
    if (view === "trash") {
      folders = db.prepare(
        `SELECT f.*, u.display_name as owner_name,
            EXISTS(SELECT 1 FROM starred_items s WHERE s.user_id = ? AND s.item_type = 'folder' AND s.item_id = f.id) as is_starred
           FROM folders f JOIN users u ON u.id = f.owner_id
           WHERE f.owner_id = ? AND f.deleted_at IS NOT NULL ORDER BY f.deleted_at DESC`
      ).all(userId, userId);
      rawFiles = db.prepare(
        `SELECT f.*, u.display_name as owner_name, so.encryption_mode, so.provider_id,
            EXISTS(SELECT 1 FROM starred_items s WHERE s.user_id = ? AND s.item_type = 'file' AND s.item_id = f.id) as is_starred,
            (SELECT COUNT(*) FROM share_links sl WHERE sl.file_id = f.id AND sl.is_active = 1) as active_share_count
           FROM files f JOIN users u ON u.id = f.owner_id JOIN storage_objects so ON so.id = f.storage_object_id
           WHERE f.owner_id = ? AND f.deleted_at IS NOT NULL ORDER BY f.deleted_at DESC`
      ).all(userId, userId);
    } else if (view === "shared_with_me") {
      rawFiles = db.prepare(
        `SELECT f.*, u.display_name as owner_name, fp.permission as shared_permission, so.encryption_mode, so.provider_id,
            EXISTS(SELECT 1 FROM starred_items s WHERE s.user_id = ? AND s.item_type = 'file' AND s.item_id = f.id) as is_starred,
            (SELECT COUNT(*) FROM share_links sl WHERE sl.file_id = f.id AND sl.is_active = 1) as active_share_count
           FROM file_permissions fp
           JOIN files f ON f.id = fp.file_id
           JOIN users u ON u.id = f.owner_id
           JOIN storage_objects so ON so.id = f.storage_object_id
           WHERE fp.user_id = ? AND f.deleted_at IS NULL ORDER BY f.updated_at DESC`
      ).all(userId, userId);
    } else if (view === "starred") {
      folders = db.prepare(
        `SELECT f.*, u.display_name as owner_name, 1 as is_starred
           FROM folders f JOIN users u ON u.id = f.owner_id
           JOIN starred_items s ON s.item_id = f.id AND s.item_type = 'folder' AND s.user_id = ?
           WHERE f.owner_id = ? AND f.deleted_at IS NULL`
      ).all(userId, userId);
      rawFiles = db.prepare(
        `SELECT f.*, u.display_name as owner_name, so.encryption_mode, so.provider_id, 1 as is_starred,
            (SELECT COUNT(*) FROM share_links sl WHERE sl.file_id = f.id AND sl.is_active = 1) as active_share_count
           FROM files f JOIN users u ON u.id = f.owner_id JOIN storage_objects so ON so.id = f.storage_object_id
           JOIN starred_items s ON s.item_id = f.id AND s.item_type = 'file' AND s.user_id = ?
           WHERE f.deleted_at IS NULL`
      ).all(userId);
    } else if (view === "recent") {
      rawFiles = db.prepare(
        `SELECT f.*, u.display_name as owner_name, so.encryption_mode, so.provider_id,
            EXISTS(SELECT 1 FROM starred_items s WHERE s.user_id = ? AND s.item_type = 'file' AND s.item_id = f.id) as is_starred,
            (SELECT COUNT(*) FROM share_links sl WHERE sl.file_id = f.id AND sl.is_active = 1) as active_share_count
           FROM files f JOIN users u ON u.id = f.owner_id JOIN storage_objects so ON so.id = f.storage_object_id
           WHERE f.owner_id = ? AND f.deleted_at IS NULL ORDER BY f.updated_at DESC LIMIT 60`
      ).all(userId, userId);
    } else {
      if (search) {
        folders = db.prepare(
          `SELECT f.*, u.display_name as owner_name,
              EXISTS(SELECT 1 FROM starred_items s WHERE s.user_id = ? AND s.item_type = 'folder' AND s.item_id = f.id) as is_starred
             FROM folders f JOIN users u ON u.id = f.owner_id
             WHERE f.owner_id = ? AND f.deleted_at IS NULL AND lower(f.name) LIKE ?`
        ).all(userId, userId, `%${search}%`);
        rawFiles = db.prepare(
          `SELECT f.*, u.display_name as owner_name, so.encryption_mode, so.provider_id,
              EXISTS(SELECT 1 FROM starred_items s WHERE s.user_id = ? AND s.item_type = 'file' AND s.item_id = f.id) as is_starred,
              (SELECT COUNT(*) FROM share_links sl WHERE sl.file_id = f.id AND sl.is_active = 1) as active_share_count
             FROM files f JOIN users u ON u.id = f.owner_id JOIN storage_objects so ON so.id = f.storage_object_id
             WHERE f.owner_id = ? AND f.deleted_at IS NULL AND (lower(f.display_name) LIKE ? OR lower(f.mime_type) LIKE ?)`
        ).all(userId, userId, `%${search}%`, `%${search}%`);
      } else {
        folders = db.prepare(
          `SELECT f.*, u.display_name as owner_name,
              EXISTS(SELECT 1 FROM starred_items s WHERE s.user_id = ? AND s.item_type = 'folder' AND s.item_id = f.id) as is_starred
             FROM folders f JOIN users u ON u.id = f.owner_id
             WHERE f.owner_id = ? AND COALESCE(f.parent_folder_id, '') = COALESCE(?, '') AND f.deleted_at IS NULL`
        ).all(userId, userId, folderId);
        rawFiles = db.prepare(
          `SELECT f.*, u.display_name as owner_name, so.encryption_mode, so.provider_id,
              EXISTS(SELECT 1 FROM starred_items s WHERE s.user_id = ? AND s.item_type = 'file' AND s.item_id = f.id) as is_starred,
              (SELECT COUNT(*) FROM share_links sl WHERE sl.file_id = f.id AND sl.is_active = 1) as active_share_count
             FROM files f JOIN users u ON u.id = f.owner_id JOIN storage_objects so ON so.id = f.storage_object_id
             WHERE f.owner_id = ? AND COALESCE(f.parent_folder_id, '') = COALESCE(?, '') AND f.deleted_at IS NULL`
        ).all(userId, userId, folderId);
      }
    }
    const tagLinks = db.prepare(
      `SELECT ft.file_id, t.id, t.name, t.color
         FROM file_tags ft JOIN tags t ON t.id = ft.tag_id WHERE t.owner_id = ?`
    ).all(userId);
    const tagsByFile = /* @__PURE__ */ new Map();
    for (const tl of tagLinks) {
      const list = tagsByFile.get(tl.file_id) || [];
      list.push({ id: tl.id, name: tl.name, color: tl.color });
      tagsByFile.set(tl.file_id, list);
    }
    const nowMs = Date.now();
    let files = rawFiles.map((f) => {
      const cat = classifyFileCategory(String(f.mime_type), String(f.display_name));
      const urls = formatFileUrls(req, {
        id: String(f.id),
        current_version_id: f.current_version_id ? String(f.current_version_id) : null,
        display_name: String(f.display_name),
        visibility: String(f.visibility)
      });
      return {
        ...f,
        category: cat,
        is_starred: Boolean(f.is_starred),
        tags: tagsByFile.get(String(f.id)) || [],
        ...urls
      };
    });
    if (search && view !== "my_drive") {
      files = files.filter((f) => String(f.display_name).toLowerCase().includes(search));
      folders = folders.filter((f) => String(f.name).toLowerCase().includes(search));
    }
    if (category && category !== "all") {
      files = files.filter((f) => f.category === category);
      folders = [];
    }
    if (tagId) {
      files = files.filter((f) => f.tags.some((t) => t.id === tagId));
      folders = [];
    }
    if (dateRange !== "all") {
      const days = dateRange === "today" ? 1 : dateRange === "7d" ? 7 : dateRange === "30d" ? 30 : 365;
      const cutoff = nowMs - days * 864e5;
      files = files.filter((f) => new Date(String(f.updated_at)).getTime() >= cutoff);
    }
    const dirMul = sortDir === "DESC" ? -1 : 1;
    folders.sort((a, b) => {
      if (sortBy === "updated_at" || sortBy === "created_at") {
        return dirMul * String(a[sortBy] || "").localeCompare(String(b[sortBy] || ""));
      }
      return dirMul * String(a.name).localeCompare(String(b.name));
    });
    files.sort((a, b) => {
      if (sortBy === "size") return dirMul * (Number(a.size_bytes) - Number(b.size_bytes));
      if (sortBy === "type") return dirMul * String(a.mime_type).localeCompare(String(b.mime_type));
      if (sortBy === "created_at") return dirMul * String(a.created_at).localeCompare(String(b.created_at));
      if (sortBy === "updated_at") return dirMul * String(a.updated_at).localeCompare(String(b.updated_at));
      return dirMul * String(a.display_name).localeCompare(String(b.display_name));
    });
    const totalFiles = files.length;
    const pagedFiles = files.slice((page - 1) * limit, page * limit);
    res.json({
      folders: folders.map((f) => {
        const counts = folderItemCount.get(String(f.owner_id), String(f.id), String(f.owner_id), String(f.id));
        return { ...f, is_starred: Boolean(f.is_starred), item_count: counts?.n ?? 0 };
      }),
      files: pagedFiles,
      breadcrumbs: view === "my_drive" ? buildBreadcrumb(db, folderId, userId) : [],
      pagination: { page, limit, total: totalFiles }
    });
  });
  router.post(
    "/api/v1/files",
    requireAuth,
    express.raw({ type: "application/octet-stream", limit: "50mb" }),
    async (req, res) => {
      const userId = req.authUser.id;
      let filename = "";
      let contentBuf;
      let parentFolderId = null;
      let visibility = "private";
      let encryptAtRest = false;
      let declaredMime = "";
      if (Buffer.isBuffer(req.body)) {
        filename = sanitizeDisplayName(String(req.headers["x-filename"] || "upload.bin"));
        parentFolderId = req.headers["x-folder-id"] ? String(req.headers["x-folder-id"]) : null;
        visibility = String(req.headers["x-visibility"] || "private");
        encryptAtRest = String(req.headers["x-encrypt"] || "false") === "true";
        declaredMime = String(req.headers["x-mime-type"] || "");
        contentBuf = req.body;
      } else {
        const body = req.body || {};
        filename = sanitizeDisplayName(String(body.filename || body.name || ""));
        if (!filename || !String(body.filename || body.name || "").trim()) {
          res.status(400).json({ error: "Thi\u1EBFu t\xEAn file." });
          return;
        }
        parentFolderId = body.parent_folder_id ? String(body.parent_folder_id) : null;
        visibility = ["private", "public", "link_only"].includes(body.visibility) ? body.visibility : "private";
        encryptAtRest = Boolean(body.encrypt);
        declaredMime = typeof body.mime_type === "string" ? body.mime_type : "";
        if (typeof body.content_base64 === "string") {
          contentBuf = Buffer.from(body.content_base64, "base64");
        } else {
          contentBuf = Buffer.from(typeof body.content === "string" ? body.content : "", "utf8");
        }
      }
      if (!["private", "public", "link_only"].includes(visibility)) {
        visibility = "private";
      }
      const usedBytes = getUserStorageUsedBytes(db, userId);
      if (exceedsQuota(req.authUser, usedBytes, contentBuf.length)) {
        res.status(413).json({ error: "V\u01B0\u1EE3t qu\xE1 dung l\u01B0\u1EE3ng l\u01B0u tr\u1EEF (quota) \u0111\u01B0\u1EE3c c\u1EA5p." });
        return;
      }
      const userHasPersonalWebhooks = hasActiveUserWebhooks(db, userId);
      const userUsesSharedPool = getUserUseSharedPool(db, userId);
      let provider;
      if (userHasPersonalWebhooks) {
        const discordProvId = ensureDiscordStorageProviderRow(db);
        provider = db.prepare("SELECT id, provider_type, chunk_size_bytes FROM storage_providers WHERE id = ?").get(discordProvId);
      } else if (!userUsesSharedPool) {
        res.status(400).json({
          error: "B\u1EA1n \u0111\xE3 t\u1EAFt H\u1EA1 t\u1EA7ng l\u01B0u tr\u1EEF chung v\xE0 ch\u01B0a c\xF3 K\xEAnh l\u01B0u tr\u1EEF c\xE1 nh\xE2n (Webhook) n\xE0o ho\u1EA1t \u0111\u1ED9ng. Vui l\xF2ng b\u1EADt l\u1EA1i Pool chung ho\u1EB7c th\xEAm Discord Webhook trong m\u1EE5c C\xE0i \u0111\u1EB7t."
        });
        return;
      } else {
        provider = db.prepare("SELECT id, provider_type, chunk_size_bytes FROM storage_providers WHERE is_default = 1 AND accept_uploads = 1 LIMIT 1").get();
      }
      if (!provider) {
        res.status(503).json({ error: "Hi\u1EC7n kh\xF4ng c\xF3 storage provider n\xE0o \u0111ang nh\u1EADn upload." });
        return;
      }
      if (process.env.NODE_ENV === "production" && provider.provider_type !== "discord_webhook") {
        res.status(503).json({ error: "Ch\u1EC9 DisCloud Storage \u0111\u01B0\u1EE3c ph\xE9p nh\u1EADn d\u1EEF li\u1EC7u trong production." });
        return;
      }
      if (provider.provider_type === "discord_webhook" && !userHasPersonalWebhooks) {
        try {
          validateDiscordPoolReadyForUpload(db);
        } catch (err) {
          res.status(400).json({
            error: err instanceof Error ? err.message : "Discord Webhook pool ch\u01B0a s\u1EB5n s\xE0ng nh\u1EADn upload."
          });
          return;
        }
      }
      if (!encryptAtRest && getSettingBoolean(db, "encrypt_new_uploads_by_default", false)) {
        encryptAtRest = true;
      }
      const finalName = resolveUniqueFilename(db, userId, parentFolderId, filename);
      const mimeType = detectMimeType(contentBuf.subarray(0, 512), finalName, declaredMime);
      const objectKey = `obj/${crypto7.randomUUID()}`;
      const now = (/* @__PURE__ */ new Date()).toISOString();
      const storageObjectId = crypto7.randomUUID();
      const fileId = crypto7.randomUUID();
      const versionId = crypto7.randomUUID();
      let uploadedSize = contentBuf.length;
      let uploadedChecksum = crypto7.createHash("sha256").update(contentBuf).digest("hex");
      let storedEncMode = encryptAtRest ? "aes-256-gcm" : "none";
      let storageMetaJson = "{}";
      if (provider.provider_type === "discord_webhook") {
        const maxChunkBytes = Math.min(24, Math.max(1, getSettingNumber(db, "discord_max_chunk_mb", 8))) * 1024 * 1024;
        const totalChunks = contentBuf.length === 0 ? 1 : Math.ceil(contentBuf.length / maxChunkBytes);
        const discordChunks = [];
        try {
          for (let i = 0; i < totalChunks; i += 1) {
            const slice = contentBuf.subarray(i * maxChunkBytes, Math.min(contentBuf.length, (i + 1) * maxChunkBytes));
            const up = await uploadEncryptedChunkToDiscord(db, objectKey, i, slice, { ownerUserId: userId });
            discordChunks.push({ index: i, res: up });
            storedEncMode = up.encryptionMode;
          }
        } catch (err) {
          res.status(502).json({
            error: `L\u1ED7i t\u1EA3i t\u1EC7p l\xEAn Discord Webhook: ${err instanceof Error ? err.message : "Upload failed"}`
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
            crypto7.randomUUID(),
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
              kdf_iterations: ch.res.kdfIterations
            })
          );
        }
      } else {
        const adapter = getStorageAdapterForProvider(db, provider.id);
        const uploaded2 = await adapter.upload(objectKey, contentBuf, {
          encrypt: encryptAtRest,
          aad: objectKey
        });
        uploadedSize = uploaded2.sizeBytes;
        uploadedChecksum = uploaded2.checksum;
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
        actorEmail: req.authUser.email,
        action: "file.create",
        resourceType: "file",
        resourceId: fileId,
        requestId: req.requestId,
        ipAddress: req.ip,
        statusCode: 201,
        detail: `${finalName} (${uploaded.sizeBytes} B)`
      });
      const urls = formatFileUrls(req, {
        id: fileId,
        current_version_id: versionId,
        display_name: finalName,
        visibility
      });
      res.status(201).json({
        file_id: fileId,
        filename: finalName,
        mime_type: mimeType,
        size: uploaded.sizeBytes,
        sha256: uploaded.checksum,
        status: "ready",
        ...urls
      });
    }
  );
  const directCredentialFor = (userId, webhookDbId) => {
    const verified = directPersonalWebhook(db, userId, webhookDbId);
    return verified ? { webhook_db_id: verified.item.id, url: verified.url } : null;
  };
  router.post("/api/v1/user/direct-upload/activate", requireAuth, (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    if (req.authUser.api_key_id) {
      res.status(403).json({ error: "Y\xEAu c\u1EA7u phi\xEAn \u0111\u0103ng nh\u1EADp." });
      return;
    }
    try {
      let webhookDbId = "";
      if (typeof req.body?.webhook_db_id === "string" && req.body.webhook_db_id) {
        webhookDbId = req.body.webhook_db_id;
      } else {
        const submitted = validateDiscordWebhookUrl(String(req.body?.url || ""));
        const own = loadUserWebhooks(db, req.authUser.id).find((w) => w.webhook_id === submitted.webhookId && w.enabled);
        const verified = own && directPersonalWebhook(db, req.authUser.id, own.id);
        if (!verified || verified.url !== submitted.url) {
          res.status(400).json({ error: "Webhook ph\u1EA3i l\xE0 k\xEAnh c\xE1 nh\xE2n ri\xEAng \u0111\xE3 \u0111\u0103ng k\xFD, kh\xF4ng thu\u1ED9c Pool chung ho\u1EB7c t\xE0i kho\u1EA3n kh\xE1c." });
          return;
        }
        webhookDbId = own.id;
      }
      const credential = directCredentialFor(req.authUser.id, webhookDbId);
      if (!credential) {
        res.status(400).json({ error: "Webhook ph\u1EA3i l\xE0 k\xEAnh c\xE1 nh\xE2n ri\xEAng \u0111\xE3 \u0111\u0103ng k\xFD, kh\xF4ng thu\u1ED9c Pool chung ho\u1EB7c t\xE0i kho\u1EA3n kh\xE1c." });
        return;
      }
      db.prepare("INSERT INTO user_direct_upload (user_id, webhook_db_id, updated_at) VALUES (?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET webhook_db_id=excluded.webhook_db_id, updated_at=excluded.updated_at").run(req.authUser.id, credential.webhook_db_id, (/* @__PURE__ */ new Date()).toISOString());
      res.json(credential);
    } catch {
      res.status(400).json({ error: "Webhook c\xE1 nh\xE2n kh\xF4ng h\u1EE3p l\u1EC7." });
    }
  });
  router.post("/api/v1/user/direct-upload/credential", requireAuth, (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    if (req.authUser.api_key_id) {
      res.status(403).json({ error: "Y\xEAu c\u1EA7u phi\xEAn \u0111\u0103ng nh\u1EADp." });
      return;
    }
    const pref = db.prepare("SELECT webhook_db_id FROM user_direct_upload WHERE user_id = ?").get(req.authUser.id);
    const credential = pref ? directCredentialFor(req.authUser.id, pref.webhook_db_id) : null;
    if (!credential) {
      if (pref) db.prepare("DELETE FROM user_direct_upload WHERE user_id = ?").run(req.authUser.id);
      res.json({ enabled: false });
      return;
    }
    res.json({ enabled: true, ...credential });
  });
  router.post("/api/v1/user/direct-upload/deactivate", requireAuth, (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    db.prepare("DELETE FROM user_direct_upload WHERE user_id = ?").run(req.authUser.id);
    res.json({ enabled: false });
  });
  router.post("/api/v1/uploads", requireAuth, (req, res) => {
    const userId = req.authUser.id;
    const {
      filename,
      total_size,
      mime_type,
      parent_folder_id,
      chunk_size,
      visibility,
      encrypt,
      conflict_strategy,
      direct_webhook_id
    } = req.body || {};
    const cleanName = sanitizeDisplayName(String(filename || ""));
    const totalSize = Number(total_size);
    if (!filename || !Number.isSafeInteger(totalSize) || totalSize < 0) {
      res.status(400).json({ error: "Th\xF4ng tin file upload kh\xF4ng h\u1EE3p l\u1EC7." });
      return;
    }
    const isAdmin = req.authUser.role === "admin";
    const maxUploadSetting = db.prepare("SELECT value FROM system_settings WHERE key = 'max_upload_size_bytes'").get();
    const maxUpload = Number(maxUploadSetting?.value || 10 * 1024 * 1024 * 1024);
    if (!isAdmin && totalSize > maxUpload) {
      res.status(413).json({ error: "File v\u01B0\u1EE3t qu\xE1 k\xEDch th\u01B0\u1EDBc t\u1ED1i \u0111a cho ph\xE9p." });
      return;
    }
    const usedBytes = getUserStorageUsedBytes(db, userId);
    if (!isAdmin && exceedsQuota(req.authUser, usedBytes, totalSize)) {
      res.status(413).json({ error: "Kh\xF4ng \u0111\u1EE7 dung l\u01B0\u1EE3ng l\u01B0u tr\u1EEF (quota) cho file n\xE0y." });
      return;
    }
    const requestedDirect = typeof direct_webhook_id === "string" && direct_webhook_id.length > 0;
    const explicitDirect = requestedDirect && !req.authUser.api_key_id ? directPersonalWebhook(db, userId, direct_webhook_id) : null;
    if (requestedDirect && !explicitDirect) {
      res.status(403).json({ error: "Webhook tr\u1EF1c ti\u1EBFp ph\u1EA3i thu\u1ED9c ri\xEAng t\xE0i kho\u1EA3n hi\u1EC7n t\u1EA1i; b\u1EADt l\u1EA1i ch\u1EBF \u0111\u1ED9 t\u1EA3i qua server n\u1EBFu c\u1EA7n." });
      return;
    }
    if (parent_folder_id && !db.prepare("SELECT id FROM folders WHERE id=? AND owner_id=? AND deleted_at IS NULL").get(parent_folder_id, userId)) {
      res.status(403).json({ error: "Th\u01B0 m\u1EE5c kh\xF4ng h\u1EE3p l\u1EC7." });
      return;
    }
    const userHasPersonalWebhooks = hasActiveUserWebhooks(db, userId);
    const userUsesSharedPool = getUserUseSharedPool(db, userId);
    let provider;
    if (userHasPersonalWebhooks) {
      const discordProvId = ensureDiscordStorageProviderRow(db);
      provider = db.prepare("SELECT id, provider_type, chunk_size_bytes FROM storage_providers WHERE id = ?").get(discordProvId);
    } else if (!userUsesSharedPool) {
      res.status(400).json({
        error: "B\u1EA1n \u0111\xE3 t\u1EAFt H\u1EA1 t\u1EA7ng l\u01B0u tr\u1EEF chung v\xE0 ch\u01B0a c\xF3 K\xEAnh l\u01B0u tr\u1EEF c\xE1 nh\xE2n (Webhook) n\xE0o ho\u1EA1t \u0111\u1ED9ng. Vui l\xF2ng b\u1EADt l\u1EA1i Pool chung ho\u1EB7c th\xEAm Discord Webhook trong m\u1EE5c C\xE0i \u0111\u1EB7t."
      });
      return;
    } else {
      provider = db.prepare("SELECT id, provider_type, chunk_size_bytes FROM storage_providers WHERE is_default = 1 AND accept_uploads = 1 LIMIT 1").get();
    }
    if (!provider) {
      res.status(503).json({ error: "Kh\xF4ng c\xF3 storage provider n\xE0o s\u1EB5n s\xE0ng nh\u1EADn upload." });
      return;
    }
    if (process.env.NODE_ENV === "production" && provider.provider_type !== "discord_webhook") {
      res.status(503).json({ error: "Ch\u1EC9 DisCloud Storage \u0111\u01B0\u1EE3c ph\xE9p nh\u1EADn d\u1EEF li\u1EC7u trong production." });
      return;
    }
    if (provider.provider_type === "discord_webhook" && !userHasPersonalWebhooks) {
      try {
        validateDiscordPoolReadyForUpload(db);
      } catch (err) {
        res.status(400).json({
          error: err instanceof Error ? err.message : "Discord Webhook pool ch\u01B0a s\u1EB5n s\xE0ng nh\u1EADn upload."
        });
        return;
      }
    }
    const canUseDirect = !req.authUser.api_key_id && provider.provider_type === "discord_webhook" && req.body?.prefer_direct !== false;
    let directMode = null;
    let directTargets = [];
    let maxConcurrency = 4;
    let pacingMs = 0;
    if (canUseDirect) {
      if (explicitDirect) {
        const allPersonal = getDirectPersonalWebhooks(db, userId);
        directTargets = allPersonal.length > 0 ? allPersonal.map((w) => ({ id: w.id, url: w.url })) : [{ id: explicitDirect.item.id, url: explicitDirect.url }];
        directMode = "direct-personal";
        maxConcurrency = Math.min(8, Math.max(2, directTargets.length * 2));
        pacingMs = 0;
      } else if (userHasPersonalWebhooks) {
        const allPersonal = getDirectPersonalWebhooks(db, userId);
        if (allPersonal.length > 0) {
          directTargets = allPersonal.map((w) => ({ id: w.id, url: w.url }));
          directMode = "direct-personal";
          maxConcurrency = Math.min(8, Math.max(2, directTargets.length * 2));
          pacingMs = 0;
        }
      } else {
        const poolLimits = getSharedPoolMemberLimits(db);
        const poolStats = getSharedPoolDailyStats(db);
        if (!isAdmin) {
          if (poolStats.remaining_today <= 0) {
            res.status(429).json({
              error: "Pool chung \u0111\xE3 \u0111\u1EA1t h\u1EA1n m\u1EE9c request h\xF4m nay. H\xE3y k\u1EBFt n\u1ED1i m\u1ED9t ho\u1EB7c nhi\u1EC1u Discord Webhook ri\xEAng trong C\xE0i \u0111\u1EB7t \u0111\u1EC3 ti\u1EBFp t\u1EE5c t\u1EA3i l\xEAn kh\xF4ng gi\u1EDBi h\u1EA1n."
            });
            return;
          }
          if (poolLimits.member_daily_bytes > 0) {
            const memberUsedToday = getMemberSharedPoolDailyBytes(db, userId);
            if (memberUsedToday + totalSize > poolLimits.member_daily_bytes) {
              const limitGb = (poolLimits.member_daily_bytes / (1024 * 1024 * 1024)).toFixed(2);
              const usedMb = (memberUsedToday / (1024 * 1024)).toFixed(1);
              res.status(429).json({
                error: `B\u1EA1n \u0111\xE3 ch\u1EA1m h\u1EA1n m\u1EE9c upload Pool chung h\xF4m nay (${usedMb} MB / ${limitGb} GB). K\u1EBFt n\u1ED1i th\xEAm Discord Webhook ri\xEAng trong m\u1EE5c C\xE0i \u0111\u1EB7t \u0111\u1EC3 ch\u1EE7 \u0111\u1ED9ng kh\xF4ng gian l\u01B0u tr\u1EEF v\xE0 c\u1ED9ng d\u1ED3n b\u0103ng th\xF4ng t\u1EA3i l\xEAn!`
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
          directMode = "direct-pool";
          maxConcurrency = isAdmin ? Math.min(poolLimits.admin_max_concurrency, Math.max(6, directTargets.length)) : poolLimits.member_max_concurrency;
          pacingMs = isAdmin ? 0 : poolLimits.member_pacing_ms;
        }
      }
    }
    const globalDefaultChunk = getSettingNumber(db, "default_chunk_size_bytes", 8 * 1024 * 1024);
    const discordCapBytes = Math.min(24, Math.max(1, getSettingNumber(db, "discord_max_chunk_mb", 8))) * 1024 * 1024;
    const desiredChunk = Number(chunk_size || provider.chunk_size_bytes || globalDefaultChunk);
    const maxAllowedChunk = provider.provider_type === "discord_webhook" ? discordCapBytes : 16 * 1024 * 1024;
    const resolvedChunkSize = Math.floor(Math.min(maxAllowedChunk, directMode ? 10 * 1024 * 1024 - 28 : 20 * 1024 * 1024, Math.max(256 * 1024, Number.isFinite(desiredChunk) ? desiredChunk : globalDefaultChunk)));
    const totalParts = totalSize === 0 ? 1 : Math.ceil(totalSize / resolvedChunkSize);
    const shouldEncrypt = encrypt !== void 0 ? Boolean(encrypt) : provider.provider_type === "discord_webhook" || getSettingBoolean(db, "encrypt_new_uploads_by_default", false);
    const sessionId = crypto7.randomUUID();
    const now = (/* @__PURE__ */ new Date()).toISOString();
    const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1e3).toISOString();
    fs4.mkdirSync(safeResolvePath(UPLOADS_ROOT, sessionId), { recursive: true });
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
      typeof mime_type === "string" && mime_type ? mime_type : "application/octet-stream",
      totalSize,
      resolvedChunkSize,
      totalParts,
      ["private", "public", "link_only"].includes(visibility) ? visibility : "private",
      shouldEncrypt ? 1 : 0,
      ["rename", "overwrite", "keep_both"].includes(conflict_strategy) ? conflict_strategy : "rename",
      now,
      now,
      expiresAt
    );
    if (directMode && directTargets.length > 0) {
      const marker = directMode === "direct-pool" ? `pool:${directTargets[0].id}` : `personal:${directTargets[0].id}`;
      db.prepare("INSERT INTO direct_upload_sessions(session_id,webhook_db_id) VALUES (?,?)").run(sessionId, marker);
      res.setHeader("Cache-Control", "no-store");
    }
    res.status(201).json({
      ...directMode && directTargets.length > 0 ? {
        transport: directMode,
        direct_key: directObjectKey(`obj/${sessionId}`).toString("base64"),
        direct_webhook_id: directTargets[0].id,
        direct_target_count: directTargets.length,
        max_concurrency: maxConcurrency,
        pacing_ms: pacingMs
      } : { transport: "relay" },
      upload_id: sessionId,
      filename: cleanName,
      total_size: totalSize,
      chunk_size: resolvedChunkSize,
      total_parts: totalParts,
      uploaded_parts: [],
      expires_at: expiresAt
    });
  });
  async function processUrlImportJob(jobId, loopbackAuth, source) {
    const now = () => (/* @__PURE__ */ new Date()).toISOString();
    const markJob = (fields) => {
      const keys = Object.keys(fields);
      if (keys.length === 0) return;
      const setSql = keys.map((k) => `${k}=?`).join(", ");
      db.prepare(`UPDATE url_import_jobs SET ${setSql}, updated_at=? WHERE id=?`).run(...keys.map((k) => fields[k]), now(), jobId);
    };
    const job = db.prepare("SELECT * FROM url_import_jobs WHERE id=?").get(jobId);
    if (!job) return;
    const owner = db.prepare("SELECT id, role, quota_bytes FROM users WHERE id=?").get(job.owner_id);
    if (!owner) {
      markJob({ status: "failed", error_message: "T\xE0i kho\u1EA3n kh\xF4ng c\xF2n t\u1ED3n t\u1EA1i." });
      return;
    }
    const isAdmin = owner.role === "admin";
    const maxUploadSetting = db.prepare("SELECT value FROM system_settings WHERE key = 'max_upload_size_bytes'").get();
    const maxUpload = Number(maxUploadSetting?.value || 10 * 1024 * 1024 * 1024);
    const usedBytes = getUserStorageUsedBytes(db, owner.id);
    const remainingQuota = isAdmin || hasUnlimitedQuota(owner) ? Infinity : Math.max(0, owner.quota_bytes - usedBytes);
    const hardCap = Math.min(isAdmin ? Infinity : maxUpload, remainingQuota);
    const importId = crypto7.randomUUID();
    const tempPath = safeResolvePath(UPLOADS_ROOT, "url-import", `${importId}.bin`);
    const cleanupTemp = () => {
      fs4.promises.unlink(tempPath).catch(() => {
      });
    };
    try {
      markJob({ status: "downloading" });
      const download = await source();
      if (download.bytes > hardCap) throw new Error("T\u1EC7p v\u01B0\u1EE3t quota c\xF2n l\u1EA1i.");
      if (download.bytes) markJob({ total_size: download.bytes });
      let externalResponse;
      let finalUrl;
      try {
        ({ response: externalResponse, finalUrl } = await fetchExternalUrlForImport(download.url));
      } catch (err) {
        const detail = err instanceof Error ? err.message : "Kh\xF4ng th\u1EC3 t\u1EA3i n\u1ED9i dung t\u1EEB URL n\xE0y.";
        markJob({ status: "failed", error_message: detail });
        try {
          writeAuditLog(db, {
            actorId: owner.id,
            action: "files.import_source.failed",
            resourceType: "url_import_job",
            resourceId: jobId,
            requestId: jobId,
            statusCode: Number(detail.match(/\bHTTP ([45]\d\d)\b/)?.[1] ?? 0),
            detail
          });
        } catch {
        }
        return;
      }
      const declaredLength = Number(externalResponse.headers["content-length"]);
      if (Number.isFinite(declaredLength) && declaredLength > 0 && declaredLength > hardCap) {
        externalResponse.destroy();
        markJob({ status: "failed", error_message: "T\u1EC7p t\u1EA1i URL v\u01B0\u1EE3t qu\xE1 dung l\u01B0\u1EE3ng t\u1ED1i \u0111a cho ph\xE9p ho\u1EB7c quota c\xF2n l\u1EA1i." });
        return;
      }
      if (download.bytes && Number.isFinite(declaredLength) && download.bytes !== declaredLength) {
        externalResponse.destroy();
        throw new Error("Dung l\u01B0\u1EE3ng do ngu\u1ED3n tr\u1EA3 v\u1EC1 kh\xF4ng kh\u1EDBp v\xE9. \u0110\xE3 d\u1EEBng tr\u01B0\u1EDBc khi l\u01B0u.");
      }
      if (declaredLength > 0 || download.bytes) markJob({ total_size: declaredLength || download.bytes });
      const contentDisposition = String(externalResponse.headers["content-disposition"] || "");
      const cdMatch = /filename\*?=(?:UTF-8''|")?([^";]+)"?/i.exec(contentDisposition);
      const decoded = (s) => {
        try {
          return decodeURIComponent(s);
        } catch {
          return s;
        }
      };
      const urlNameGuess = decoded(finalUrl.pathname.split("/").filter(Boolean).pop() || "");
      const rawName = job.display_name && job.display_name.trim() || download.name || (cdMatch ? decoded(cdMatch[1]) : "") || urlNameGuess || "downloaded_file";
      const displayName = sanitizeDisplayName(rawName);
      const declaredMime = String(externalResponse.headers["content-type"] || "").split(";")[0].trim();
      markJob({ display_name: displayName });
      let receivedBytes = 0;
      let firstSample = Buffer.alloc(0);
      let lastProgressWrite = 0;
      try {
        await fs4.promises.mkdir(path5.dirname(tempPath), { recursive: true, mode: 448 });
        const counter = new Transform({
          transform(chunk, _encoding, done) {
            receivedBytes += chunk.length;
            if (receivedBytes > hardCap || download.bytes && receivedBytes > download.bytes) {
              done(new Error("T\u1EC7p v\u01B0\u1EE3t quota ho\u1EB7c l\u1EDBn h\u01A1n k\xEDch th\u01B0\u1EDBc ghi tr\xEAn v\xE9."));
              return;
            }
            if (firstSample.length < 512) firstSample = Buffer.concat([firstSample, chunk.subarray(0, 512 - firstSample.length)]);
            if (Date.now() - lastProgressWrite > 1e3) {
              try {
                markJob({ received_bytes: receivedBytes });
              } catch {
                done(new Error("Kh\xF4ng c\u1EADp nh\u1EADt \u0111\u01B0\u1EE3c ti\u1EBFn \u0111\u1ED9."));
                return;
              }
              lastProgressWrite = Date.now();
            }
            done(null, chunk);
          }
        });
        await pipeline(externalResponse, counter, fs4.createWriteStream(tempPath, { mode: 384, flags: "wx" }));
      } catch (err) {
        externalResponse.destroy();
        const diskFull = err.code === "ENOSPC";
        throw new Error(diskFull ? "M\xE1y ch\u1EE7 kh\xF4ng \u0111\u1EE7 dung l\u01B0\u1EE3ng t\u1EA1m \u0111\u1EC3 nh\u1EADn t\u1EC7p." : "T\u1EA3i ngu\u1ED3n d\u1EEBng sau " + receivedBytes + " byte \xB7 " + externalResponse.protocolLabel + " \xB7 " + (err instanceof Error && /^(Tệp vượt quota|Không cập nhật được tiến độ)/.test(err.message) ? err.message : h2ResetCode(err) || transportCode(err)));
      }
      if (Number.isFinite(declaredLength) && declaredLength !== receivedBytes || download.bytes && download.bytes !== receivedBytes) throw new Error("Ngu\u1ED3n tr\u1EA3 thi\u1EBFu d\u1EEF li\u1EC7u. Kh\xF4ng l\u01B0u t\u1EC7p d\u1EDF dang.");
      if ((download.bytes || new URL(download.url).hostname === "dl.downfshare.top") && /^\s*(?:<!doctype html|<html|<head|<body)/i.test(firstSample.toString("utf8"))) throw new Error("Ngu\u1ED3n tr\u1EA3 trang HTML thay cho video.");
      if (receivedBytes === 0) {
        markJob({ status: "failed", error_message: "URL kh\xF4ng tr\u1EA3 v\u1EC1 n\u1ED9i dung n\xE0o (0 byte)." });
        return;
      }
      markJob({ received_bytes: receivedBytes, total_size: receivedBytes });
      const mimeType = detectMimeType(firstSample, displayName, declaredMime);
      const selfOrigin = `http://127.0.0.1:${Number(process.env.PORT || 3e3)}`;
      markJob({ status: "uploading" });
      const initResp = await fetch(`${selfOrigin}/api/v1/uploads`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...loopbackAuth },
        redirect: "error",
        body: JSON.stringify({
          filename: displayName,
          total_size: receivedBytes,
          mime_type: mimeType,
          parent_folder_id: job.parent_folder_id || null,
          prefer_direct: false
        })
      });
      const initJson = await initResp.json();
      if (!initResp.ok || !initJson.upload_id) {
        markJob({ status: "failed", error_message: initJson.error || "Kh\xF4ng th\u1EC3 kh\u1EDFi t\u1EA1o phi\xEAn upload." });
        return;
      }
      const { upload_id: uploadId, chunk_size: chunkSize, total_parts: totalParts } = initJson;
      const fd = await fs4.promises.open(tempPath, "r");
      try {
        for (let i = 0; i < totalParts; i += 1) {
          const size = Math.min(chunkSize, receivedBytes - i * chunkSize);
          const buf = Buffer.alloc(size);
          const { bytesRead } = await fd.read(buf, 0, size, i * chunkSize);
          if (bytesRead !== size) throw new Error("Kh\xF4ng \u0111\u1ECDc \u0111\u1EE7 d\u1EEF li\u1EC7u t\u1EC7p t\u1EA1m.");
          markJob({ status: "uploading" });
          const partResp = await fetch(`${selfOrigin}/api/v1/uploads/${uploadId}/parts/${i}`, {
            method: "PUT",
            headers: { "Content-Type": "application/octet-stream", ...loopbackAuth },
            redirect: "error",
            body: buf
          });
          if (!partResp.ok) {
            const j = await partResp.json().catch(() => ({}));
            throw new Error(j.error || `L\u1ED7i t\u1EA3i ph\u1EA7n ${i} l\xEAn.`);
          }
        }
      } finally {
        await fd.close();
      }
      const completeResp = await fetch(`${selfOrigin}/api/v1/uploads/${uploadId}/complete`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...loopbackAuth },
        redirect: "error",
        body: JSON.stringify({})
      });
      const completeJson = await completeResp.json();
      if (!completeResp.ok) {
        markJob({ status: "failed", error_message: completeJson.error || "Kh\xF4ng th\u1EC3 ho\xE0n t\u1EA5t upload." });
        return;
      }
      try {
        writeAuditLog(db, {
          actorId: owner.id,
          action: "files.import_url",
          resourceType: "file",
          resourceId: String(completeJson.file_id || ""),
          requestId: jobId,
          statusCode: 200,
          detail: `${displayName} (${receivedBytes} B) from ${finalUrl.hostname} \xB7 ${externalResponse.fallbackFrom ? externalResponse.fallbackFrom + " \u2192 " : ""}${externalResponse.protocolLabel}`
        });
      } catch {
      }
      markJob({ status: "completed", file_id: completeJson.file_id || null });
    } catch (err) {
      markJob({ status: "failed", error_message: err instanceof Error ? err.message : "L\u1ED7i trong qu\xE1 tr\xECnh t\u1EA3i l\xEAn t\u1EEB URL." });
    } finally {
      cleanupTemp();
    }
  }
  router.post("/api/v1/files/from-url", requireAuth, async (req, res) => {
    const uid = req.authUser.id;
    if (req.body?.xem20 != null) {
      res.status(403).json({ error: "Ch\u1EBF \u0111\u1ED9 ngu\u1ED3n video b\xEAn ngo\xE0i ch\u01B0a \u0111\u01B0\u1EE3c h\u1ED7 tr\u1EE3 trong b\u1EA3n tri\u1EC3n khai n\xE0y." });
      return;
    }
    let source;
    let origin;
    const rawUrl = String(req.body?.url || "").trim();
    if (!rawUrl) {
      res.status(400).json({ error: "Thi\u1EBFu URL c\u1EA7n t\u1EA3i v\u1EC1." });
      return;
    }
    try {
      const u = validateImportUrl(rawUrl);
      origin = u.origin;
      source = async () => ({ url: rawUrl, name: "", bytes: 0 });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : "URL kh\xF4ng h\u1EE3p l\u1EC7." });
      return;
    }
    if (req.body?.parent_folder_id && !db.prepare("SELECT id FROM folders WHERE id=? AND owner_id=? AND deleted_at IS NULL").get(req.body.parent_folder_id, req.authUser.id)) {
      res.status(403).json({ error: "Th\u01B0 m\u1EE5c kh\xF4ng h\u1EE3p l\u1EC7." });
      return;
    }
    const jobId = crypto7.randomUUID();
    const displayNameInput = typeof req.body?.display_name === "string" ? req.body.display_name.trim() : null;
    const nowIso = (/* @__PURE__ */ new Date()).toISOString();
    db.prepare(
      `INSERT INTO url_import_jobs (id, owner_id, url, display_name, parent_folder_id, status, received_bytes, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 'pending', 0, ?, ?)`
    ).run(jobId, req.authUser.id, origin, displayNameInput, req.body?.parent_folder_id || null, nowIso, nowIso);
    res.status(202).json({ job_id: jobId, status: "pending" });
    const loopbackAuth = req.authUser.api_key_id ? { "X-API-Key": String(req.headers["x-api-key"]) } : { Authorization: req.headers.authorization || "" };
    processUrlImportJob(jobId, loopbackAuth, source).catch((err) => {
      try {
        db.prepare("UPDATE url_import_jobs SET status=?, error_message=?, updated_at=? WHERE id=?").run("failed", err instanceof Error ? err.message : "L\u1ED7i kh\xF4ng x\xE1c \u0111\u1ECBnh.", (/* @__PURE__ */ new Date()).toISOString(), jobId);
      } catch {
      }
    });
  });
  router.get("/api/v1/files/from-url/:jobId", requireAuth, (req, res) => {
    const job = db.prepare("SELECT * FROM url_import_jobs WHERE id=?").get(req.params.jobId);
    if (!job || job.owner_id !== req.authUser.id && req.authUser.role !== "admin") {
      res.status(404).json({ error: "Kh\xF4ng t\xECm th\u1EA5y t\xE1c v\u1EE5." });
      return;
    }
    const STALE_MS = 10 * 60 * 1e3;
    const isStale = ["pending", "downloading", "uploading"].includes(job.status) && Date.now() - new Date(job.updated_at).getTime() > STALE_MS;
    res.json({
      job_id: job.id,
      status: isStale ? "failed" : job.status,
      display_name: job.display_name,
      total_size: job.total_size,
      received_bytes: job.received_bytes,
      file_id: job.file_id,
      error: isStale ? "T\xE1c v\u1EE5 b\u1ECB gi\xE1n \u0111o\u1EA1n (c\xF3 th\u1EC3 do m\xE1y ch\u1EE7 kh\u1EDFi \u0111\u1ED9ng l\u1EA1i). Vui l\xF2ng th\u1EED l\u1EA1i." : job.error_message
    });
  });
  router.get("/api/v1/uploads", requireAuth, (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    if (req.authUser.api_key_id) {
      res.status(403).json({ error: "Y\xEAu c\u1EA7u phi\xEAn \u0111\u0103ng nh\u1EADp." });
      return;
    }
    const sessions = db.prepare(`SELECT s.id,s.filename,s.mime_type,s.parent_folder_id,s.visibility,s.encrypt_at_rest,
      s.total_size,s.chunk_size,s.total_parts,s.expires_at,s.updated_at,
      CASE
        WHEN d.session_id IS NULL THEN 'relay'
        WHEN d.webhook_db_id LIKE 'pool:%' THEN 'direct-pool'
        ELSE 'direct-personal'
      END AS transport
      FROM upload_sessions s LEFT JOIN direct_upload_sessions d ON d.session_id=s.id
      WHERE s.owner_id=? AND s.status='active' AND s.expires_at>?
      ORDER BY s.updated_at DESC LIMIT 50`).all(req.authUser.id, (/* @__PURE__ */ new Date()).toISOString());
    const listParts = db.prepare("SELECT part_index,size_bytes FROM upload_parts WHERE session_id=? ORDER BY part_index");
    res.json({ uploads: sessions.map((s) => ({ ...s, parts: listParts.all(s.id) })) });
  });
  router.get("/api/v1/uploads/:id", requireAuth, (req, res) => {
    const session = db.prepare("SELECT * FROM upload_sessions WHERE id = ? AND owner_id = ?").get(req.params.id, req.authUser.id);
    if (!session) {
      res.status(404).json({ error: "Kh\xF4ng t\xECm th\u1EA5y phi\xEAn upload." });
      return;
    }
    const parts = db.prepare("SELECT part_index, size_bytes, sha256, uploaded_at FROM upload_parts WHERE session_id = ? ORDER BY part_index ASC").all(req.params.id);
    const direct = db.prepare("SELECT webhook_db_id FROM direct_upload_sessions WHERE session_id=?").get(req.params.id);
    const transport = !direct ? "relay" : direct.webhook_db_id.startsWith("pool:") ? "direct-pool" : "direct-personal";
    const rawWebhookId = direct ? direct.webhook_db_id.replace(/^(pool:|personal:)/, "") : void 0;
    res.setHeader("Cache-Control", "no-store");
    res.json({ session, uploaded_parts: parts, transport, ...rawWebhookId ? { direct_webhook_id: rawWebhookId } : {} });
  });
  router.post("/api/v1/uploads/:id/direct-config", requireAuth, (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    const sessionId = String(req.params.id);
    const direct = db.prepare("SELECT d.webhook_db_id FROM direct_upload_sessions d JOIN upload_sessions s ON s.id=d.session_id WHERE d.session_id=? AND s.owner_id=? AND s.status='active' AND s.expires_at>?").get(sessionId, req.authUser.id, (/* @__PURE__ */ new Date()).toISOString());
    if (req.authUser.api_key_id || !direct) {
      res.status(403).json({ error: "Kh\xF4ng th\u1EC3 ti\u1EBFp t\u1EE5c phi\xEAn t\u1EA3i tr\u1EF1c ti\u1EBFp." });
      return;
    }
    const isPool = direct.webhook_db_id.startsWith("pool:");
    const isAdmin = req.authUser.role === "admin";
    if (isPool) {
      const poolLimits = getSharedPoolMemberLimits(db);
      const targets = getDirectPoolWebhooks(
        db,
        isAdmin ? Math.max(32, poolLimits.admin_max_concurrency) : Math.max(2, poolLimits.member_max_concurrency * 2)
      );
      if (targets.length === 0) {
        res.status(403).json({ error: "Pool Discord Webhook hi\u1EC7n kh\xF4ng kh\u1EA3 d\u1EE5ng." });
        return;
      }
      res.json({
        transport: "direct-pool",
        direct_key: directObjectKey(`obj/${sessionId}`).toString("base64"),
        direct_webhook_id: targets[0].id,
        direct_targets: targets.map((w) => ({ id: w.id, url: w.url })),
        max_concurrency: isAdmin ? Math.min(poolLimits.admin_max_concurrency, Math.max(6, targets.length)) : poolLimits.member_max_concurrency,
        pacing_ms: isAdmin ? 0 : poolLimits.member_pacing_ms
      });
      return;
    }
    const personalTargets = getDirectPersonalWebhooks(db, req.authUser.id);
    if (personalTargets.length === 0) {
      res.status(403).json({ error: "Kh\xF4ng t\xECm th\u1EA5y webhook c\xE1 nh\xE2n ho\u1EA1t \u0111\u1ED9ng \u0111\u1EC3 ti\u1EBFp t\u1EE5c." });
      return;
    }
    res.json({
      transport: "direct-personal",
      direct_key: directObjectKey(`obj/${sessionId}`).toString("base64"),
      direct_webhook_id: personalTargets[0].id,
      direct_targets: personalTargets.map((w) => ({ id: w.id, url: w.url })),
      max_concurrency: Math.min(8, Math.max(2, personalTargets.length * 2)),
      pacing_ms: 0
    });
  });
  router.post("/api/v1/uploads/:id/direct-parts/:index", requireAuth, async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    const sessionId = String(req.params.id), index = Number(req.params.index);
    const session = db.prepare("SELECT s.*,d.webhook_db_id FROM upload_sessions s JOIN direct_upload_sessions d ON d.session_id=s.id WHERE s.id=? AND s.owner_id=? AND s.status='active' AND s.expires_at>?").get(sessionId, req.authUser.id, (/* @__PURE__ */ new Date()).toISOString());
    if (req.authUser.api_key_id || !session) {
      res.status(403).json({ error: "Phi\xEAn t\u1EA3i tr\u1EF1c ti\u1EBFp kh\xF4ng h\u1EE3p l\u1EC7." });
      return;
    }
    const sha = String(req.body?.sha256 || ""), messageId = String(req.body?.message_id || "");
    if (!Number.isInteger(index) || index < 0 || index >= session.total_parts || !/^[a-f0-9]{64}$/.test(sha) || !/^\d{15,22}$/.test(messageId)) {
      res.status(400).json({ error: "Metadata ph\u1EA7n kh\xF4ng h\u1EE3p l\u1EC7." });
      return;
    }
    const isPool = session.webhook_db_id.startsWith("pool:");
    const defaultWebhookDbId = session.webhook_db_id.replace(/^(pool:|personal:)/, "");
    const usedWebhookDbId = typeof req.body?.webhook_db_id === "string" && req.body.webhook_db_id.trim() ? req.body.webhook_db_id.trim() : defaultWebhookDbId;
    const size = Math.min(session.chunk_size, Math.max(0, session.total_size - index * session.chunk_size));
    const existing = db.prepare("SELECT sha256,part_path FROM upload_parts WHERE session_id=? AND part_index=?").get(sessionId, index);
    if (existing) {
      if (existing.sha256 === sha && JSON.parse(existing.part_path.slice(8)).messageId === messageId) res.json({ part_index: index, size_bytes: size, sha256: sha });
      else res.status(409).json({ error: "Ph\u1EA7n \u0111\xE3 \u0111\u01B0\u1EE3c x\xE1c nh\u1EADn v\u1EDBi d\u1EEF li\u1EC7u kh\xE1c." });
      return;
    }
    const claimToken = crypto7.randomUUID();
    const claim = db.prepare("INSERT INTO upload_part_claims(session_id,part_index,claim_token,expires_ms) VALUES (?,?,?,?) ON CONFLICT(session_id,part_index) DO UPDATE SET claim_token=excluded.claim_token,expires_ms=excluded.expires_ms WHERE upload_part_claims.expires_ms < ?").run(sessionId, index, claimToken, Date.now() + 6e4, Date.now());
    if (!claim.changes) {
      res.setHeader("Retry-After", "2");
      res.status(429).json({ error: "Ph\u1EA7n \u0111ang \u0111\u01B0\u1EE3c x\xE1c nh\u1EADn." });
      return;
    }
    const started = performance.now();
    try {
      const uploaded = await confirmDirectDiscordPartAny(db, req.authUser.id, isPool, usedWebhookDbId, sessionId, index, size, sha, messageId);
      if (!db.prepare("SELECT id FROM upload_sessions WHERE id=? AND status='active'").get(sessionId)) {
        res.status(409).json({ error: "Phi\xEAn t\u1EA3i \u0111\xE3 k\u1EBFt th\xFAc." });
        return;
      }
      const now = (/* @__PURE__ */ new Date()).toISOString();
      db.prepare("INSERT INTO upload_parts(session_id,part_index,size_bytes,sha256,part_path,uploaded_at) VALUES (?,?,?,?,?,?)").run(sessionId, index, size, sha, "discord:" + JSON.stringify(uploaded), now);
      db.prepare("UPDATE upload_sessions SET updated_at=? WHERE id=?").run(now, sessionId);
      if (isPool) {
        if (req.authUser.role !== "admin") {
          incrementMemberSharedPoolDailyBytes(db, req.authUser.id, size);
        }
      } else {
        db.prepare("UPDATE user_webhooks SET bytes_stored=bytes_stored+?,upload_count=upload_count+1,status='healthy',channel_id=?,updated_at=? WHERE id=? AND user_id=?").run(size, uploaded.channelId, now, usedWebhookDbId, req.authUser.id);
      }
      res.json({ part_index: index, size_bytes: size, sha256: sha });
      try {
        writeAuditLog(db, { actorId: req.authUser.id, action: "upload.part", resourceType: "upload_session", resourceId: sessionId, requestId: req.requestId, statusCode: 200, detail: JSON.stringify({ part: index, bytes: size, transport: isPool ? "direct-pool" : "direct-personal", receiveMs: 0, hashMs: 0, encryptMs: 0, queueMs: 0, discordMs: Math.round(performance.now() - started), stageMs: 0, totalMs: Math.round(performance.now() - started), upstreamStatus: 200, attempts: 1, reason: "direct_metadata_confirmed" }) });
      } catch {
      }
    } catch (e) {
      const err = e instanceof DiscordUploadError ? e : null;
      if (err?.retryAfterSeconds) res.setHeader("Retry-After", String(err.retryAfterSeconds));
      res.status(err?.status || 502).json({ error: err?.message || "X\xE1c nh\u1EADn Discord ch\u01B0a th\xE0nh c\xF4ng." });
    } finally {
      db.prepare("DELETE FROM upload_part_claims WHERE session_id=? AND part_index=? AND claim_token=?").run(sessionId, index, claimToken);
    }
  });
  router.put(
    "/api/v1/uploads/:id/parts/:index",
    requireAuth,
    (req, _res, next) => {
      req.uploadStartedAt = performance.now();
      next();
    },
    express.raw({ type: "*/*", limit: "20mb" }),
    async (req, res) => {
      const sessionId = String(req.params.id);
      const partIndex = Number.parseInt(String(req.params.index), 10);
      const session = db.prepare("SELECT * FROM upload_sessions WHERE id = ? AND owner_id = ? AND status = 'active'").get(sessionId, req.authUser.id);
      if (!session) {
        res.status(404).json({ error: "Phi\xEAn upload kh\xF4ng t\u1ED3n t\u1EA1i ho\u1EB7c \u0111\xE3 k\u1EBFt th\xFAc." });
        return;
      }
      if (!Number.isInteger(partIndex) || partIndex < 0 || partIndex >= session.total_parts) {
        res.status(400).json({ error: "Ch\u1EC9 s\u1ED1 ph\u1EA7n upload (part index) kh\xF4ng h\u1EE3p l\u1EC7." });
        return;
      }
      if (db.prepare("SELECT 1 FROM direct_upload_sessions WHERE session_id=?").get(sessionId)) {
        res.status(409).json({ error: "Phi\xEAn tr\u1EF1c ti\u1EBFp kh\xF4ng th\u1EC3 nh\u1EADn d\u1EEF li\u1EC7u qua server." });
        return;
      }
      const buf = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
      const requiredSize = Math.min(session.chunk_size, Math.max(0, session.total_size - partIndex * session.chunk_size));
      if (!Buffer.isBuffer(req.body) || buf.length !== requiredSize || new Date(session.expires_at).getTime() < Date.now()) {
        res.status(400).json({ error: "K\xEDch th\u01B0\u1EDBc ho\u1EB7c th\u1EDDi h\u1EA1n upload part kh\xF4ng h\u1EE3p l\u1EC7." });
        return;
      }
      const partStarted = req.uploadStartedAt ?? performance.now();
      const hashStart = performance.now();
      const receiveMs = hashStart - partStarted;
      const checksum = sha256Hex(buf);
      const hashMs = performance.now() - hashStart;
      const timing = { encryptMs: 0, queueMs: 0, discordMs: 0, upstreamStatus: 0, attempts: 0 };
      let stageMs = 0;
      const logPart = (status, reason) => {
        const totalMs = performance.now() - partStarted;
        const round = (n) => Math.round(n);
        const detail = { part: partIndex, bytes: buf.length, receiveMs: round(receiveMs), hashMs: round(hashMs), encryptMs: round(timing.encryptMs), queueMs: round(timing.queueMs), discordMs: round(timing.discordMs), stageMs: round(stageMs), totalMs: round(totalMs), upstreamStatus: timing.upstreamStatus, attempts: timing.attempts, reason };
        res.setHeader("Server-Timing", `receive;dur=${detail.receiveMs}, hash;dur=${detail.hashMs}, encrypt;dur=${detail.encryptMs}, queue;dur=${detail.queueMs}, discord;dur=${detail.discordMs}, staging;dur=${detail.stageMs}`);
        try {
          writeAuditLog(db, { actorId: req.authUser.id, action: "upload.part", resourceType: "upload_session", resourceId: sessionId, requestId: req.requestId, statusCode: status, detail: JSON.stringify(detail) });
        } catch {
        }
      };
      const priorPart = db.prepare("SELECT size_bytes,sha256 FROM upload_parts WHERE session_id=? AND part_index=?").get(sessionId, partIndex);
      if (priorPart) {
        if (priorPart.size_bytes === buf.length && priorPart.sha256 === checksum) {
          logPart(200, "already_recorded");
          res.json({ part_index: partIndex, size_bytes: buf.length, sha256: checksum });
        } else res.status(409).json({ error: "Part \u0111\xE3 t\u1ED3n t\u1EA1i; c\u1EA7n t\u1EA1o phi\xEAn upload m\u1EDBi khi n\u1ED9i dung thay \u0111\u1ED5i." });
        return;
      }
      const expectedPartSha = req.headers["x-part-sha256"];
      if (typeof expectedPartSha === "string" && expectedPartSha && expectedPartSha !== checksum) {
        res.status(400).json({ error: "Checksum SHA-256 c\u1EE7a ph\u1EA7n upload kh\xF4ng kh\u1EDBp." });
        return;
      }
      const claimToken = crypto7.randomUUID();
      const claim = db.prepare(`INSERT INTO upload_part_claims(session_id,part_index,claim_token,expires_ms) VALUES (?,?,?,?) ON CONFLICT(session_id,part_index) DO UPDATE SET claim_token=excluded.claim_token,expires_ms=excluded.expires_ms WHERE upload_part_claims.expires_ms < ?`).run(sessionId, partIndex, claimToken, Date.now() + 3e5, Date.now());
      if (!claim.changes) {
        logPart(409, "part_in_progress");
        res.status(409).json({ error: "Ph\u1EA7n n\xE0y \u0111ang \u0111\u01B0\u1EE3c x\u1EED l\xFD tr\xEAn m\xE1y ch\u1EE7. H\xE3y \u0111\u1EE3i r\u1ED3i ti\u1EBFp t\u1EE5c phi\xEAn upload." });
        return;
      }
      try {
        const existing = db.prepare("SELECT size_bytes,sha256 FROM upload_parts WHERE session_id=? AND part_index=?").get(sessionId, partIndex);
        if (existing) {
          if (existing.size_bytes === buf.length && existing.sha256 === checksum) {
            logPart(200, "already_recorded");
            res.json({ part_index: partIndex, size_bytes: buf.length, sha256: checksum });
          } else res.status(409).json({ error: "Part \u0111\xE3 t\u1ED3n t\u1EA1i v\u1EDBi n\u1ED9i dung kh\xE1c." });
          return;
        }
        const providerRow = db.prepare("SELECT id, provider_type FROM storage_providers WHERE id = ?").get(session.provider_id);
        let partPath;
        if (providerRow?.provider_type === "discord_webhook") {
          try {
            const objectKey = `obj/${sessionId}`;
            const uploadedChunk = await uploadEncryptedChunkToDiscord(db, objectKey, partIndex, buf, {
              ownerUserId: req.authUser.id,
              checksum,
              timing
            });
            const stageStart = performance.now();
            const staged = safeResolvePath(UPLOADS_ROOT, sessionId, "verify_" + partIndex);
            await fs4.promises.mkdir(path5.dirname(staged), { recursive: true, mode: 448 });
            await fs4.promises.writeFile(staged, encryptServerBytes(buf, "verify:" + sessionId + ":" + partIndex), { mode: 384 });
            stageMs = performance.now() - stageStart;
            partPath = "discord:" + JSON.stringify({
              ...uploadedChunk
              // no plaintext fragment in database metadata
            });
          } catch (err) {
            const status = err instanceof DiscordUploadError ? err.status : 502;
            const retryAfter = err instanceof DiscordUploadError ? err.retryAfterSeconds : 0;
            if (retryAfter > 0) res.setHeader("Retry-After", String(retryAfter));
            logPart(status, status === 429 ? "rate_limited" : status === 504 ? "discord_timeout" : "upstream_or_stage_error");
            res.status(status).json({ error: err instanceof DiscordUploadError ? err.message : "L\u1ED7i x\u1EED l\xFD ph\u1EA7n upload. H\xE3y ti\u1EBFp t\u1EE5c phi\xEAn \u0111\u1EC3 ki\u1EC3m tra ph\u1EA7n \u0111\xE3 l\u01B0u." });
            return;
          }
        } else {
          partPath = safeResolvePath(UPLOADS_ROOT, sessionId, `part_${partIndex}`);
          await fs4.promises.mkdir(path5.dirname(partPath), { recursive: true });
          await fs4.promises.writeFile(partPath, buf);
        }
        const now = (/* @__PURE__ */ new Date()).toISOString();
        db.prepare(
          `INSERT INTO upload_parts (session_id, part_index, size_bytes, sha256, part_path, uploaded_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(session_id, part_index) DO UPDATE SET
           size_bytes = excluded.size_bytes,
           sha256 = excluded.sha256,
           part_path = excluded.part_path,
           uploaded_at = excluded.uploaded_at`
        ).run(sessionId, partIndex, buf.length, checksum, partPath, now);
        db.prepare("UPDATE upload_sessions SET updated_at = ? WHERE id = ?").run(now, sessionId);
        logPart(200, "confirmed");
        res.json({ part_index: partIndex, size_bytes: buf.length, sha256: checksum });
      } finally {
        try {
          db.prepare("DELETE FROM upload_part_claims WHERE session_id=? AND part_index=? AND claim_token=?").run(sessionId, partIndex, claimToken);
        } catch {
        }
      }
    }
  );
  router.post("/api/v1/uploads/:id/complete", requireAuth, async (req, res) => {
    const finalizeStart = performance.now();
    const sessionId = String(req.params.id);
    const session = db.prepare("SELECT * FROM upload_sessions WHERE id = ? AND owner_id = ? AND status = 'active'").get(sessionId, req.authUser.id);
    if (!session) {
      res.status(404).json({ error: "Phi\xEAn upload kh\xF4ng t\u1ED3n t\u1EA1i ho\u1EB7c \u0111\xE3 ho\xE0n t\u1EA5t." });
      return;
    }
    const direct = db.prepare("SELECT webhook_db_id FROM direct_upload_sessions WHERE session_id=?").get(sessionId);
    if (direct && !db.prepare("SELECT 1 FROM upload_sessions WHERE id=? AND expires_at>?").get(sessionId, (/* @__PURE__ */ new Date()).toISOString())) {
      res.status(400).json({ error: "Phi\xEAn upload \u0111\xE3 h\u1EBFt h\u1EA1n." });
      return;
    }
    if (direct && req.authUser.api_key_id) {
      res.status(403).json({ error: "Y\xEAu c\u1EA7u phi\xEAn \u0111\u0103ng nh\u1EADp." });
      return;
    }
    const reportedSha = String(req.body?.sha256 || "").toLowerCase();
    if (direct && !/^[a-f0-9]{64}$/.test(reportedSha)) {
      res.status(400).json({ error: "Thi\u1EBFu SHA-256 to\xE0n t\u1EC7p." });
      return;
    }
    if (direct && exceedsQuota(req.authUser, getUserStorageUsedBytes(db, session.owner_id), session.total_size)) {
      res.status(413).json({ error: "Kh\xF4ng \u0111\u1EE7 dung l\u01B0\u1EE3ng." });
      return;
    }
    const parts = db.prepare("SELECT * FROM upload_parts WHERE session_id = ? ORDER BY part_index ASC").all(sessionId);
    if (parts.length !== session.total_parts) {
      res.status(400).json({
        error: `Thi\u1EBFu ph\u1EA7n d\u1EEF li\u1EC7u: \u0111\xE3 nh\u1EADn ${parts.length}/${session.total_parts} ph\u1EA7n.`,
        uploaded_parts: parts.map((p) => p.part_index)
      });
      return;
    }
    const providerRow = db.prepare("SELECT id, provider_type FROM storage_providers WHERE id = ?").get(session.provider_id);
    const isDiscordProvider = providerRow?.provider_type === "discord_webhook";
    const adapter = getStorageAdapterForProvider(db, session.provider_id);
    const objectKey = isDiscordProvider ? `obj/${sessionId}` : `obj/${crypto7.randomUUID()}`;
    const storageObjectId = crypto7.randomUUID();
    const overallHasher = crypto7.createHash("sha256");
    let firstChunkSample = null;
    let totalBytes = 0;
    const encryptAtRest = Boolean(session.encrypt_at_rest) || isDiscordProvider;
    const useChunkedStorage = session.total_parts > 1 || encryptAtRest || isDiscordProvider;
    let resolvedEncryptionMode = encryptAtRest ? "aes-256-gcm" : "none";
    const chunkRows = [];
    try {
      if (isDiscordProvider) {
        for (const p of parts) {
          const chunkObjKey = `${objectKey}/c${p.part_index}`;
          if (p.part_path.startsWith("discord:")) {
            const uploadedChunk = JSON.parse(p.part_path.slice("discord:".length));
            if (direct) {
              if (uploadedChunk.encryptionMode !== "puchcloud-direct-aes-256-gcm" || p.sha256 !== uploadedChunk.checksum || p.size_bytes !== uploadedChunk.originalSize || uploadedChunk.encryptedSize !== p.size_bytes + 28) throw new Error("Metadata t\u1EA3i tr\u1EF1c ti\u1EBFp kh\xF4ng kh\u1EDBp.");
            } else {
              const staged = await fs4.promises.readFile(safeResolvePath(UPLOADS_ROOT, sessionId, "verify_" + p.part_index));
              const original = decryptServerBytes(staged, "verify:" + sessionId + ":" + p.part_index);
              if (original.length !== uploadedChunk.originalSize || sha256Hex(original) !== p.sha256 || p.sha256 !== uploadedChunk.checksum) throw new Error("D\u1EEF li\u1EC7u part ho\u1EB7c checksum kh\xF4ng h\u1EE3p l\u1EC7.");
              if (p.part_index === 0) firstChunkSample = original.subarray(0, 512);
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
                kdf_iterations: uploadedChunk.kdfIterations
              })
            });
          } else {
            const partData = await fs4.promises.readFile(p.part_path);
            if (p.part_index === 0) firstChunkSample = partData.subarray(0, 512);
            overallHasher.update(partData);
            totalBytes += partData.length;
            const uploadedChunk = await uploadEncryptedChunkToDiscord(db, objectKey, p.part_index, partData, {
              ownerUserId: session.owner_id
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
                kdf_iterations: uploadedChunk.kdfIterations
              })
            });
          }
        }
      } else if (useChunkedStorage) {
        for (const p of parts) {
          const partData = await fs4.promises.readFile(p.part_path);
          if (p.part_index === 0) firstChunkSample = partData.subarray(0, 512);
          overallHasher.update(partData);
          totalBytes += partData.length;
          const chunkObjKey = `${objectKey}/c${p.part_index}`;
          const uploadedChunk = await adapter.upload(chunkObjKey, partData, {
            encrypt: encryptAtRest,
            aad: `${objectKey}:${p.part_index}`
          });
          chunkRows.push({
            index: p.part_index,
            key: chunkObjKey,
            origSize: partData.length,
            encSize: encryptAtRest ? partData.length + 28 : partData.length,
            sha: uploadedChunk.checksum
          });
        }
      } else {
        const partData = await fs4.promises.readFile(parts[0].part_path);
        firstChunkSample = partData.subarray(0, 512);
        overallHasher.update(partData);
        totalBytes = partData.length;
        await adapter.upload(objectKey, partData, { encrypt: false });
      }
    } catch (err) {
      res.status(500).json({ error: `L\u1ED7i l\u01B0u tr\u1EEF file: ${err instanceof Error ? err.message : "Unknown error"}` });
      return;
    }
    const expectedSha256 = typeof req.body?.sha256 === "string" ? req.body.sha256.trim().toLowerCase() : "";
    const actualSha256 = direct ? reportedSha : overallHasher.digest("hex");
    if (totalBytes !== session.total_size) {
      res.status(400).json({ error: "T\u1ED5ng k\xEDch th\u01B0\u1EDBc file kh\xF4ng kh\u1EDBp." });
      return;
    }
    if (expectedSha256 && expectedSha256 !== actualSha256) {
      res.status(400).json({ error: "Ki\u1EC3m tra to\xE0n v\u1EB9n SHA-256 th\u1EA5t b\u1EA1i." });
      return;
    }
    const now = (/* @__PURE__ */ new Date()).toISOString();
    const detectedMime = detectMimeType(firstChunkSample, session.filename, direct ? void 0 : session.mime_type);
    let fileId;
    let finalName = session.filename;
    const versionId = crypto7.randomUUID();
    try {
      db.exec("BEGIN IMMEDIATE");
      if (!db.prepare("SELECT 1 FROM upload_sessions WHERE id=? AND status='active'").get(sessionId)) {
        db.exec("ROLLBACK");
        res.status(409).json({ error: "Phi\xEAn upload \u0111\xE3 ho\xE0n t\u1EA5t ho\u1EB7c h\u1EE7y." });
        return;
      }
      if (direct && exceedsQuota(req.authUser, getUserStorageUsedBytes(db, session.owner_id), totalBytes)) {
        db.exec("ROLLBACK");
        res.status(413).json({ error: "Kh\xF4ng \u0111\u1EE7 dung l\u01B0\u1EE3ng." });
        return;
      }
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
        JSON.stringify({ chunk_size: session.chunk_size, total_chunks: chunkRows.length, ...direct ? { transport: "direct-personal", checksum_source: "client", verification: "metadata-confirmed; chunk hash and AES-GCM verified on read" } : {} }),
        now
      );
      for (const cr of chunkRows) {
        db.prepare(
          `INSERT INTO file_chunks (id, storage_object_id, chunk_index, object_key, original_size, encrypted_size, checksum, external_url, metadata_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(
          crypto7.randomUUID(),
          storageObjectId,
          cr.index,
          cr.key,
          cr.origSize,
          cr.encSize,
          cr.sha,
          cr.externalUrl || null,
          cr.metadataJson || "{}"
        );
      }
      const duplicate = db.prepare(
        `SELECT id, display_name FROM files
         WHERE owner_id = ? AND COALESCE(parent_folder_id, '') = COALESCE(?, '') AND lower(display_name) = lower(?) AND deleted_at IS NULL`
      ).get(session.owner_id, session.parent_folder_id, session.filename);
      if (duplicate && session.conflict_strategy === "overwrite") {
        fileId = duplicate.id;
        const verRow = db.prepare("SELECT COALESCE(MAX(version_number), 0) as max_v FROM file_versions WHERE file_id = ?").get(fileId);
        db.prepare(
          `UPDATE files SET storage_object_id = ?, current_version_id = ?, size_bytes = ?, sha256 = ?, mime_type = ?, updated_at = ?
         WHERE id = ?`
        ).run(storageObjectId, versionId, totalBytes, actualSha256, detectedMime, now, fileId);
        db.prepare(
          `INSERT INTO file_versions (id, file_id, version_number, storage_object_id, size_bytes, sha256, mime_type, updated_by, note, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'Uploaded new version', ?)`
        ).run(versionId, fileId, verRow.max_v + 1, storageObjectId, totalBytes, actualSha256, detectedMime, session.owner_id, now);
      } else {
        fileId = crypto7.randomUUID();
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
      db.exec("COMMIT");
    } catch {
      try {
        db.exec("ROLLBACK");
      } catch {
      }
      res.status(500).json({ error: "Kh\xF4ng th\u1EC3 ho\xE0n t\u1EA5t giao d\u1ECBch metadata. H\xE3y ti\u1EBFp t\u1EE5c phi\xEAn upload." });
      return;
    }
    const sessionDir = safeResolvePath(UPLOADS_ROOT, sessionId);
    void fs4.promises.rm(sessionDir, { recursive: true, force: true }).catch(() => {
    });
    recordDailyUsage(db, session.owner_id, { uploadBytes: totalBytes, uploadCount: 1 });
    writeAuditLog(db, {
      actorId: session.owner_id,
      actorEmail: req.authUser.email,
      action: "upload.complete",
      resourceType: "file",
      resourceId: fileId,
      requestId: req.requestId,
      ipAddress: req.ip,
      statusCode: 201,
      detail: `${finalName} (${totalBytes} B, ${session.total_parts} parts, finalize ${Math.round(performance.now() - finalizeStart)} ms)`
    });
    const urls = formatFileUrls(req, {
      id: fileId,
      current_version_id: versionId,
      display_name: finalName,
      visibility: session.visibility
    });
    res.status(201).json({
      file_id: fileId,
      filename: finalName,
      mime_type: detectedMime,
      size: totalBytes,
      sha256: actualSha256,
      status: "ready",
      ...urls
    });
  });
  router.delete("/api/v1/uploads/:id", requireAuth, async (req, res) => {
    const sessionId = String(req.params.id);
    const session = db.prepare("SELECT id FROM upload_sessions WHERE id = ? AND owner_id = ?").get(sessionId, req.authUser.id);
    if (!session) {
      res.status(404).json({ error: "Kh\xF4ng t\xECm th\u1EA5y phi\xEAn upload." });
      return;
    }
    db.prepare("UPDATE upload_sessions SET status = 'aborted', updated_at = ? WHERE id = ? AND status='active'").run(
      (/* @__PURE__ */ new Date()).toISOString(),
      sessionId
    );
    const sessionDir = safeResolvePath(UPLOADS_ROOT, sessionId);
    await fs4.promises.rm(sessionDir, { recursive: true, force: true }).catch(() => {
    });
    res.json({ aborted: true });
  });
  router.get("/api/v1/files/:id", requireAuth, (req, res) => {
    const file = db.prepare(
      `SELECT f.*, u.display_name as owner_name, u.email as owner_email, so.encryption_mode, so.provider_id, sp.name as provider_name
         FROM files f
         JOIN users u ON u.id = f.owner_id
         JOIN storage_objects so ON so.id = f.storage_object_id
         JOIN storage_providers sp ON sp.id = so.provider_id
         WHERE f.id = ?`
    ).get(req.params.id);
    if (!file) {
      res.status(404).json({ error: "Kh\xF4ng t\xECm th\u1EA5y t\u1EC7p." });
      return;
    }
    if (!canReadFile(
      db,
      {
        id: String(file.id),
        owner_id: String(file.owner_id),
        visibility: String(file.visibility),
        current_version_id: file.current_version_id ? String(file.current_version_id) : null
      },
      req.authUser
    )) {
      res.status(403).json({ error: "B\u1EA1n kh\xF4ng c\xF3 quy\u1EC1n truy c\u1EADp t\u1EC7p n\xE0y." });
      return;
    }
    const fileIdStr = String(file.id);
    const versions = db.prepare(
      `SELECT fv.*, u.display_name as updated_by_name
         FROM file_versions fv JOIN users u ON u.id = fv.updated_by
         WHERE fv.file_id = ? ORDER BY fv.version_number DESC`
    ).all(fileIdStr);
    const tags = db.prepare("SELECT t.id, t.name, t.color FROM file_tags ft JOIN tags t ON t.id = ft.tag_id WHERE ft.file_id = ?").all(fileIdStr);
    const permissions = db.prepare(
      `SELECT fp.id, fp.permission, fp.created_at, u.id as user_id, u.email, u.display_name
         FROM file_permissions fp JOIN users u ON u.id = fp.user_id WHERE fp.file_id = ?`
    ).all(fileIdStr);
    const shares = db.prepare("SELECT * FROM share_links WHERE file_id = ? ORDER BY created_at DESC").all(fileIdStr);
    const urls = formatFileUrls(req, {
      id: String(file.id),
      current_version_id: file.current_version_id ? String(file.current_version_id) : null,
      display_name: String(file.display_name),
      visibility: String(file.visibility)
    });
    res.json({
      file: {
        ...file,
        category: classifyFileCategory(String(file.mime_type), String(file.display_name)),
        ...urls
      },
      versions,
      tags,
      permissions,
      shares
    });
  });
  router.patch("/api/v1/files/:id", requireAuth, async (req, res) => {
    const fileId = String(req.params.id);
    const file = db.prepare("SELECT * FROM files WHERE id = ? AND deleted_at IS NULL").get(fileId);
    if (!file) {
      res.status(404).json({ error: "Kh\xF4ng t\xECm th\u1EA5y t\u1EC7p." });
      return;
    }
    const isOwnerOrAdmin = file.owner_id === req.authUser.id || req.authUser.role === "admin";
    if (!isOwnerOrAdmin && !canEditFile(db, file, req.authUser)) {
      res.status(403).json({ error: "B\u1EA1n kh\xF4ng c\xF3 quy\u1EC1n ch\u1EC9nh s\u1EEDa t\u1EC7p n\xE0y." });
      return;
    }
    const body = req.body || {};
    const { display_name, text_content } = body;
    const parent_folder_id = isOwnerOrAdmin ? body.parent_folder_id : void 0;
    const visibility = isOwnerOrAdmin ? body.visibility : void 0;
    const allowed_domains = isOwnerOrAdmin ? body.allowed_domains : void 0;
    const now = (/* @__PURE__ */ new Date()).toISOString();
    let nextName = file.display_name;
    let nextParent = file.parent_folder_id;
    let nextVisibility = file.visibility;
    let nextDomains = file.allowed_domains;
    if (typeof display_name === "string" && display_name.trim()) {
      nextName = sanitizeDisplayName(display_name);
    }
    if (parent_folder_id !== void 0) {
      if (parent_folder_id) {
        const exists = db.prepare("SELECT id FROM folders WHERE id = ? AND owner_id = ? AND deleted_at IS NULL").get(String(parent_folder_id), file.owner_id);
        if (!exists) {
          res.status(404).json({ error: "Th\u01B0 m\u1EE5c \u0111\xEDch kh\xF4ng t\u1ED3n t\u1EA1i." });
          return;
        }
        nextParent = String(parent_folder_id);
      } else {
        nextParent = null;
      }
    }
    if (typeof visibility === "string" && ["private", "public", "link_only"].includes(visibility)) {
      nextVisibility = visibility;
    }
    if (typeof allowed_domains === "string") {
      nextDomains = allowed_domains.trim();
    }
    if (typeof text_content === "string") {
      const buf = Buffer.from(text_content, "utf8");
      const curObj = db.prepare("SELECT provider_id, encryption_mode FROM storage_objects WHERE id = ?").get(file.storage_object_id);
      const adapter = getStorageAdapterForProvider(db, curObj.provider_id);
      const newObjKey = `obj/${crypto7.randomUUID()}`;
      const encrypted = curObj.encryption_mode === "aes-256-gcm";
      const uploaded = await adapter.upload(newObjKey, buf, { encrypt: encrypted, aad: newObjKey });
      const newObjId = crypto7.randomUUID();
      const newVerId = crypto7.randomUUID();
      const maxV = db.prepare("SELECT COALESCE(MAX(version_number), 0) as m FROM file_versions WHERE file_id = ?").get(fileId);
      db.prepare(
        `INSERT INTO storage_objects (id, provider_id, object_key, size_bytes, encryption_mode, checksum, status, metadata_json, ref_count, created_at)
         VALUES (?, ?, ?, ?, ?, ?, 'ready', '{}', 1, ?)`
      ).run(newObjId, curObj.provider_id, newObjKey, uploaded.sizeBytes, curObj.encryption_mode, uploaded.checksum, now);
      db.prepare(
        `INSERT INTO file_versions (id, file_id, version_number, storage_object_id, size_bytes, sha256, mime_type, updated_by, note, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'Edited in DisCloud Editor', ?)`
      ).run(newVerId, fileId, maxV.m + 1, newObjId, uploaded.sizeBytes, uploaded.checksum, file.mime_type, req.authUser.id, now);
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
    if (nextVisibility === "private" && file.visibility !== "private") {
      db.prepare("UPDATE share_links SET is_active = 0 WHERE file_id = ?").run(fileId);
    }
    writeAuditLog(db, {
      actorId: req.authUser.id,
      actorEmail: req.authUser.email,
      action: "file.update",
      resourceType: "file",
      resourceId: fileId,
      requestId: req.requestId,
      ipAddress: req.ip,
      detail: `name=${nextName}, visibility=${nextVisibility}`
    });
    const updated = db.prepare("SELECT * FROM files WHERE id = ?").get(fileId);
    res.json({
      file: {
        ...updated,
        ...formatFileUrls(req, {
          id: String(updated.id),
          current_version_id: updated.current_version_id ? String(updated.current_version_id) : null,
          display_name: String(updated.display_name),
          visibility: String(updated.visibility)
        })
      }
    });
  });
  router.post("/api/v1/files/:id/copy", requireAuth, (req, res) => {
    const fileId = String(req.params.id);
    const src = db.prepare("SELECT * FROM files WHERE id = ? AND owner_id = ? AND deleted_at IS NULL").get(fileId, req.authUser.id);
    if (!src) {
      res.status(404).json({ error: "Kh\xF4ng t\xECm th\u1EA5y t\u1EC7p \u0111\u1EC3 sao ch\xE9p." });
      return;
    }
    const now = (/* @__PURE__ */ new Date()).toISOString();
    const newId = crypto7.randomUUID();
    const newVerId = crypto7.randomUUID();
    const copyName = resolveUniqueFilename(
      db,
      req.authUser.id,
      src.parent_folder_id ? String(src.parent_folder_id) : null,
      `Copy of ${src.display_name}`
    );
    const srcStorageId = String(src.storage_object_id);
    const srcParentId = src.parent_folder_id ? String(src.parent_folder_id) : null;
    const srcMime = String(src.mime_type);
    const srcSize = Number(src.size_bytes);
    const srcSha = String(src.sha256);
    db.prepare("UPDATE storage_objects SET ref_count = ref_count + 1 WHERE id = ?").run(srcStorageId);
    db.prepare(
      `INSERT INTO files (id, owner_id, parent_folder_id, original_filename, display_name, mime_type, size_bytes, sha256, storage_object_id, current_version_id, visibility, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'private', 'ready', ?, ?)`
    ).run(
      newId,
      req.authUser.id,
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
    ).run(newVerId, newId, srcStorageId, srcSize, srcSha, srcMime, req.authUser.id, now);
    const created = db.prepare("SELECT * FROM files WHERE id = ?").get(newId);
    res.status(201).json({ file: created });
  });
  router.delete("/api/v1/files/:id", requireAuth, (req, res) => {
    const fileId = String(req.params.id);
    const permanent = req.query.permanent === "true";
    const file = db.prepare("SELECT * FROM files WHERE id = ?").get(fileId);
    if (!file) {
      res.status(404).json({ error: "Kh\xF4ng t\xECm th\u1EA5y t\u1EC7p." });
      return;
    }
    if (file.owner_id !== req.authUser.id && req.authUser.role !== "admin") {
      res.status(403).json({ error: "B\u1EA1n kh\xF4ng c\xF3 quy\u1EC1n x\xF3a t\u1EC7p n\xE0y." });
      return;
    }
    if (permanent) {
      const versionObjs = db.prepare("SELECT DISTINCT storage_object_id FROM file_versions WHERE file_id = ?").all(fileId);
      const objIds = /* @__PURE__ */ new Set([file.storage_object_id, ...versionObjs.map((v) => v.storage_object_id)]);
      db.prepare("DELETE FROM files WHERE id = ?").run(fileId);
      for (const objId of objIds) {
        decrementAndCleanupStorageObject(db, objId);
      }
      writeAuditLog(db, {
        actorId: req.authUser.id,
        actorEmail: req.authUser.email,
        action: "file.delete_permanent",
        resourceType: "file",
        resourceId: fileId,
        requestId: req.requestId,
        ipAddress: req.ip,
        detail: file.display_name
      });
      res.json({ deleted: true, permanent: true });
      return;
    }
    const now = (/* @__PURE__ */ new Date()).toISOString();
    db.prepare(
      "UPDATE files SET deleted_at = ?, deleted_by = ?, original_parent_id = parent_folder_id, updated_at = ? WHERE id = ?"
    ).run(now, req.authUser.id, now, fileId);
    db.prepare("UPDATE share_links SET is_active = 0 WHERE file_id = ?").run(fileId);
    writeAuditLog(db, {
      actorId: req.authUser.id,
      actorEmail: req.authUser.email,
      action: "file.trash",
      resourceType: "file",
      resourceId: fileId,
      requestId: req.requestId,
      ipAddress: req.ip,
      detail: file.display_name
    });
    res.json({ deleted: true, permanent: false });
  });
  router.post("/api/v1/files/:id/restore", requireAuth, (req, res) => {
    const fileId = String(req.params.id);
    const file = db.prepare("SELECT * FROM files WHERE id = ? AND owner_id = ? AND deleted_at IS NOT NULL").get(fileId, req.authUser.id);
    if (!file) {
      res.status(404).json({ error: "Kh\xF4ng t\xECm th\u1EA5y t\u1EC7p trong th\xF9ng r\xE1c." });
      return;
    }
    let restoreParent = null;
    if (file.original_parent_id) {
      const exists = db.prepare("SELECT id FROM folders WHERE id = ? AND owner_id = ? AND deleted_at IS NULL").get(file.original_parent_id, req.authUser.id);
      if (exists) restoreParent = file.original_parent_id;
    }
    db.prepare(
      "UPDATE files SET deleted_at = NULL, deleted_by = NULL, parent_folder_id = ?, updated_at = ? WHERE id = ?"
    ).run(restoreParent, (/* @__PURE__ */ new Date()).toISOString(), fileId);
    res.json({ restored: true, parent_folder_id: restoreParent });
  });
  router.post("/api/v1/trash/empty", requireAuth, (req, res) => {
    const userId = req.authUser.id;
    const trashedFiles = db.prepare("SELECT id, storage_object_id FROM files WHERE owner_id = ? AND deleted_at IS NOT NULL").all(userId);
    for (const f of trashedFiles) {
      const verObjs = db.prepare("SELECT DISTINCT storage_object_id FROM file_versions WHERE file_id = ?").all(f.id);
      const objIds = /* @__PURE__ */ new Set([f.storage_object_id, ...verObjs.map((v) => v.storage_object_id)]);
      db.prepare("DELETE FROM files WHERE id = ?").run(f.id);
      for (const objId of objIds) {
        decrementAndCleanupStorageObject(db, objId);
      }
    }
    db.prepare("DELETE FROM folders WHERE owner_id = ? AND deleted_at IS NOT NULL").run(userId);
    res.json({ emptied: true, files_removed: trashedFiles.length });
  });
  router.post("/api/v1/files/:id/star", requireAuth, (req, res) => {
    const fileId = String(req.params.id);
    const existing = db.prepare("SELECT 1 FROM starred_items WHERE user_id = ? AND item_type = 'file' AND item_id = ?").get(req.authUser.id, fileId);
    if (existing) {
      db.prepare("DELETE FROM starred_items WHERE user_id = ? AND item_type = 'file' AND item_id = ?").run(
        req.authUser.id,
        fileId
      );
      res.json({ starred: false });
    } else {
      db.prepare("INSERT OR IGNORE INTO starred_items (user_id, item_type, item_id, created_at) VALUES (?, 'file', ?, ?)").run(
        req.authUser.id,
        fileId,
        (/* @__PURE__ */ new Date()).toISOString()
      );
      res.json({ starred: true });
    }
  });
  router.post("/api/v1/files/:id/versions/:versionId/restore", requireAuth, (req, res) => {
    const fileId = String(req.params.id);
    const versionId = String(req.params.versionId);
    const file = db.prepare("SELECT * FROM files WHERE id = ? AND owner_id = ? AND deleted_at IS NULL").get(fileId, req.authUser.id);
    if (!file) {
      res.status(404).json({ error: "Kh\xF4ng t\xECm th\u1EA5y t\u1EC7p." });
      return;
    }
    const ver = db.prepare("SELECT * FROM file_versions WHERE id = ? AND file_id = ?").get(versionId, fileId);
    if (!ver) {
      res.status(404).json({ error: "Kh\xF4ng t\xECm th\u1EA5y phi\xEAn b\u1EA3n." });
      return;
    }
    const now = (/* @__PURE__ */ new Date()).toISOString();
    const newVerId = crypto7.randomUUID();
    const maxV = db.prepare("SELECT COALESCE(MAX(version_number), 0) as m FROM file_versions WHERE file_id = ?").get(fileId);
    db.prepare("UPDATE storage_objects SET ref_count = ref_count + 1 WHERE id = ?").run(ver.storage_object_id);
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
      req.authUser.id,
      `Restored from v${ver.version_number}`,
      now
    );
    db.prepare(
      "UPDATE files SET storage_object_id = ?, current_version_id = ?, size_bytes = ?, sha256 = ?, updated_at = ? WHERE id = ?"
    ).run(ver.storage_object_id, newVerId, ver.size_bytes, ver.sha256, now, fileId);
    res.json({ restored: true, version_id: newVerId });
  });
  router.post("/api/v1/files/batch-download", requireAuth, async (req, res) => {
    const fileIds = Array.isArray(req.body?.file_ids) ? req.body.file_ids.map(String) : [];
    const folderIds = Array.isArray(req.body?.folder_ids) ? req.body.folder_ids.map(String) : [];
    const entries = [];
    for (const fid of fileIds) {
      const f = db.prepare("SELECT id, display_name, storage_object_id, owner_id, visibility, current_version_id FROM files WHERE id = ? AND deleted_at IS NULL").get(fid);
      if (f && canReadFile(db, f, req.authUser, void 0, req)) {
        try {
          const data = await readFullFileBytes(db, f.storage_object_id);
          entries.push({ name: f.display_name, data });
        } catch {
        }
      }
    }
    for (const dirId of folderIds) {
      const dir = db.prepare("SELECT id, name FROM folders WHERE id = ? AND owner_id = ? AND deleted_at IS NULL").get(dirId, req.authUser.id);
      if (!dir) continue;
      const files = db.prepare("SELECT display_name, storage_object_id FROM files WHERE parent_folder_id = ? AND owner_id = ? AND deleted_at IS NULL").all(dir.id, req.authUser.id);
      for (const f of files) {
        try {
          const data = await readFullFileBytes(db, f.storage_object_id);
          entries.push({ name: `${dir.name}/${f.display_name}`, data });
        } catch {
        }
      }
    }
    if (entries.length === 0) {
      res.status(400).json({ error: "Kh\xF4ng c\xF3 t\u1EC7p h\u1EE3p l\u1EC7 \u0111\u1EC3 n\xE9n t\u1EA3i xu\u1ED1ng." });
      return;
    }
    const zipBuf = buildZipBuffer(entries);
    recordDailyUsage(db, req.authUser.id, { downloadBytes: zipBuf.length, downloadCount: 1 });
    res.setHeader("Content-Type", "application/zip");
    res.setHeader("Content-Disposition", 'attachment; filename="discloud-selection.zip"');
    res.setHeader("Content-Length", String(zipBuf.length));
    res.send(zipBuf);
  });
  async function serveFileContent(req, res, fileId, opts) {
    const file = db.prepare("SELECT * FROM files WHERE id = ? AND deleted_at IS NULL").get(fileId);
    if (!file) {
      res.status(404).json({ error: "Kh\xF4ng t\xECm th\u1EA5y t\u1EC7p." });
      return;
    }
    if (!canReadFile(db, file, req.authUser, req.query, req)) {
      res.status(403).json({ error: "Kh\xF4ng c\xF3 quy\u1EC1n truy c\u1EADp t\u1EC7p n\xE0y." });
      return;
    }
    if (file.visibility === "public" && file.allowed_domains.trim() && !req.authUser) {
      const referer = req.headers.referer;
      if (referer) {
        try {
          const refHost = new URL(referer).hostname.toLowerCase();
          const allowed = file.allowed_domains.split(",").map((d) => d.trim().toLowerCase()).filter(Boolean);
          const matched = allowed.some((d) => refHost === d || refHost.endsWith(`.${d}`));
          if (!matched) {
            res.status(403).json({ error: "Domain kh\xF4ng n\u1EB1m trong danh s\xE1ch cho ph\xE9p nh\xFAng \u1EA3nh/t\u1EC7p." });
            return;
          }
        } catch {
        }
      }
    }
    let storageObjectId = file.storage_object_id;
    let totalSize = file.size_bytes;
    let etag = `"${file.sha256 || file.id}"`;
    if (opts.versionId && opts.versionId !== "v1" && opts.versionId !== file.current_version_id) {
      const ver = db.prepare("SELECT storage_object_id, size_bytes, sha256 FROM file_versions WHERE id = ? AND file_id = ?").get(opts.versionId, file.id);
      if (ver) {
        storageObjectId = ver.storage_object_id;
        totalSize = ver.size_bytes;
        etag = `"${ver.sha256}"`;
      } else {
        res.status(404).json({ error: "Phi\xEAn b\u1EA3n kh\xF4ng t\u1ED3n t\u1EA1i." });
        return;
      }
    }
    if (file.visibility === "public" && process.env.ENABLE_PUBLIC_CACHE === "true" && opts.versionId === file.current_version_id && !opts.download) {
      res.setHeader("Cache-Control", "public, max-age=300");
    } else {
      res.setHeader("Cache-Control", "private, no-store, max-age=0");
      res.setHeader("Vary", "Authorization, X-API-Key");
    }
    res.setHeader("ETag", etag);
    if (req.headers["if-none-match"] === etag && !req.headers.range) {
      res.status(304).end();
      return;
    }
    const obj = db.prepare("SELECT * FROM storage_objects WHERE id = ?").get(storageObjectId);
    if (!obj) {
      res.status(404).json({ error: "D\u1EEF li\u1EC7u v\u1EADt l\xFD c\u1EE7a t\u1EC7p kh\xF4ng t\u1ED3n t\u1EA1i." });
      return;
    }
    if (file.mime_type === "image/svg+xml" && !opts.download) {
      res.setHeader("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; sandbox");
    }
    const encodedName = encodeURIComponent(file.display_name);
    const unsafeInline = /(?:text\/html|application\/xhtml\+xml|(?:application|text)\/(?:java|ecma)script)/i.test(file.mime_type || "");
    res.setHeader("Content-Type", unsafeInline ? "application/octet-stream" : file.mime_type || "application/octet-stream");
    res.setHeader(
      "Content-Disposition",
      `${opts.download || unsafeInline ? "attachment" : "inline"}; filename*=UTF-8''${encodedName}`
    );
    res.setHeader("Accept-Ranges", "bytes");
    if (totalSize === 0) {
      res.setHeader("Content-Length", "0");
      res.status(200).end();
      return;
    }
    const meta = JSON.parse(obj.metadata_json || "{}");
    const chunkSize = meta.chunk_size || 8 * 1024 * 1024;
    const resolvedRange = resolveStreamingRange(req.headers.range, totalSize, {
      isDownload: Boolean(opts.download),
      chunkSize
    });
    if (!resolvedRange) {
      res.setHeader("Content-Range", `bytes */${totalSize}`);
      res.status(416).end();
      return;
    }
    const { start, end, statusCode, isPartial } = resolvedRange;
    if (isPartial) {
      res.setHeader("Content-Range", `bytes ${start}-${end}/${totalSize}`);
    }
    const contentLength = end - start + 1;
    res.setHeader("Content-Length", String(contentLength));
    if (opts.headOnly) {
      res.status(statusCode).end();
      return;
    }
    if (obj.object_key.startsWith("legacy:")) {
      res.status(502).json({
        error: "T\u1EC7p n\xE0y \u0111\u01B0\u1EE3c import t\u1EEB metadata DisCloud c\u0169. C\u1EA7n migrate sang Local/S3 storage v\u1EDBi m\u1EADt kh\u1EA9u gi\u1EA3i m\xE3 h\u1EE3p l\u1EC7 \u0111\u1EC3 ph\xE1t tr\u1EF1c ti\u1EBFp."
      });
      return;
    }
    const abortController = new AbortController();
    const onClose = () => {
      if (!res.writableEnded) {
        abortController.abort();
      }
    };
    res.on("close", onClose);
    let headersFlushed = false;
    const writeSlice = async (slice) => {
      if (abortController.signal.aborted || res.destroyed) return;
      if (!headersFlushed) {
        headersFlushed = true;
        res.status(statusCode);
      }
      const canContinue = res.write(slice);
      if (!canContinue && !abortController.signal.aborted && !res.destroyed) {
        await new Promise((resolve) => {
          const done = () => {
            res.off("drain", done);
            res.off("close", done);
            resolve();
          };
          res.once("drain", done);
          res.once("close", done);
        });
      }
    };
    try {
      const providerRow = db.prepare("SELECT provider_type FROM storage_providers WHERE id = ?").get(obj.provider_id);
      let sentBytes = 0;
      if (providerRow?.provider_type === "discord_webhook") {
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
        const chunks = db.prepare("SELECT * FROM file_chunks WHERE storage_object_id = ? ORDER BY chunk_index ASC").all(obj.id);
        sentBytes = await adapter.streamRange(obj.object_key, start, end, writeSlice, {
          encrypted: obj.encryption_mode === "aes-256-gcm",
          aad: obj.object_key,
          chunkMeta: chunks.length > 0 ? chunks : void 0,
          chunkSize,
          signal: abortController.signal
        });
      }
      if (!abortController.signal.aborted && !res.destroyed) {
        if (!headersFlushed) {
          res.status(statusCode);
        }
        res.end();
      }
      if (sentBytes > 0) {
        db.prepare("UPDATE files SET access_count = access_count + 1, download_count = download_count + ? WHERE id = ?").run(
          opts.download ? 1 : 0,
          file.id
        );
        recordDailyUsage(db, file.owner_id, {
          downloadBytes: sentBytes,
          downloadCount: opts.download ? 1 : 0,
          imageViews: file.mime_type.startsWith("image/") && !opts.download ? 1 : 0
        });
      }
    } catch (err) {
      if (abortController.signal.aborted || res.destroyed) {
        return;
      }
      if (!headersFlushed && !res.headersSent) {
        res.setHeader("Content-Type", "application/json; charset=utf-8");
        res.status(500).json({ error: `L\u1ED7i \u0111\u1ECDc d\u1EEF li\u1EC7u t\u1EC7p: ${err instanceof Error ? err.message : "Storage error"}` });
      } else {
        res.destroy();
      }
    } finally {
      res.off("close", onClose);
    }
  }
  async function serveImageThumbnail(req, res, fileId) {
    const file = db.prepare("SELECT * FROM files WHERE id = ? AND deleted_at IS NULL").get(fileId);
    if (!file) {
      res.status(404).json({ error: "Kh\xF4ng t\xECm th\u1EA5y t\u1EC7p." });
      return;
    }
    if (!canReadFile(db, file, req.authUser, req.query, req)) {
      res.status(403).json({ error: "Kh\xF4ng c\xF3 quy\u1EC1n truy c\u1EADp t\u1EC7p n\xE0y." });
      return;
    }
    if (!isThumbnailableImage(file.mime_type)) {
      void serveFileContent(req, res, fileId, { download: false });
      return;
    }
    const cacheKey = `${file.id}:${file.current_version_id || "v1"}`;
    const thumb = await getOrGenerateImageThumbnail(
      cacheKey,
      file.mime_type,
      file.size_bytes,
      () => readFullFileBytes(db, file.storage_object_id)
    ).catch(() => null);
    if (!thumb) {
      void serveFileContent(req, res, fileId, { download: false });
      return;
    }
    const etag = `"thumb-${file.sha256 || file.id}"`;
    if (file.visibility === "public" && process.env.ENABLE_PUBLIC_CACHE === "true") {
      res.setHeader("Cache-Control", "public, max-age=300");
    } else {
      res.setHeader("Cache-Control", "private, no-store, max-age=0");
      res.setHeader("Vary", "Authorization, X-API-Key");
    }
    res.setHeader("ETag", etag);
    if (req.headers["if-none-match"] === etag) {
      res.status(304).end();
      return;
    }
    res.setHeader("Content-Type", "image/webp");
    res.setHeader("Content-Length", String(thumb.length));
    res.status(200).end(thumb);
  }
  router.head("/api/v1/files/:id/content", (req, res) => {
    void serveFileContent(req, res, String(req.params.id), { headOnly: true });
  });
  router.get("/api/v1/files/:id/content", (req, res) => {
    void serveFileContent(req, res, String(req.params.id), { download: false });
  });
  router.get("/api/v1/files/:id/download", (req, res) => {
    void serveFileContent(req, res, String(req.params.id), {
      download: true,
      versionId: req.query.version_id ? String(req.query.version_id) : void 0
    });
  });
  router.get("/api/v1/files/:id/thumbnail", (req, res) => {
    void serveImageThumbnail(req, res, String(req.params.id));
  });
  router.head("/files/:id/:version/:filename", (req, res) => {
    void serveFileContent(req, res, String(req.params.id), {
      headOnly: true,
      versionId: String(req.params.version)
    });
  });
  router.get("/files/:id/:version/:filename", (req, res) => {
    void serveFileContent(req, res, String(req.params.id), {
      download: false,
      versionId: String(req.params.version)
    });
  });
  router.get("/api/v1/tags", requireAuth, (req, res) => {
    const tags = db.prepare("SELECT * FROM tags WHERE owner_id = ? ORDER BY name ASC").all(req.authUser.id);
    res.json({ tags });
  });
  router.post("/api/v1/tags", requireAuth, (req, res) => {
    const name = typeof req.body?.name === "string" ? req.body.name.trim().slice(0, 40) : "";
    const color = typeof req.body?.color === "string" && /^#[0-9a-fA-F]{6}$/.test(req.body.color) ? req.body.color : "#2563EB";
    if (!name) {
      res.status(400).json({ error: "T\xEAn nh\xE3n kh\xF4ng \u0111\u01B0\u1EE3c \u0111\u1EC3 tr\u1ED1ng." });
      return;
    }
    const existing = db.prepare("SELECT * FROM tags WHERE owner_id = ? AND lower(name) = lower(?)").get(req.authUser.id, name);
    if (existing) {
      res.json({ tag: existing });
      return;
    }
    const id = crypto7.randomUUID();
    db.prepare("INSERT INTO tags (id, owner_id, name, color) VALUES (?, ?, ?, ?)").run(id, req.authUser.id, name, color);
    res.status(201).json({ tag: { id, owner_id: req.authUser.id, name, color } });
  });
  router.post("/api/v1/files/:id/tags", requireAuth, (req, res) => {
    const fileId = String(req.params.id);
    const tagId = String(req.body?.tag_id || "");
    const file = db.prepare("SELECT id FROM files WHERE id = ? AND owner_id = ?").get(fileId, req.authUser.id);
    const tag = db.prepare("SELECT id FROM tags WHERE id = ? AND owner_id = ?").get(tagId, req.authUser.id);
    if (!file || !tag) {
      res.status(404).json({ error: "Kh\xF4ng t\xECm th\u1EA5y t\u1EC7p ho\u1EB7c nh\xE3n." });
      return;
    }
    db.prepare("INSERT OR IGNORE INTO file_tags (file_id, tag_id) VALUES (?, ?)").run(fileId, tagId);
    res.json({ ok: true });
  });
  router.delete("/api/v1/files/:id/tags/:tagId", requireAuth, (req, res) => {
    db.prepare("DELETE FROM file_tags WHERE file_id = ? AND tag_id = ?").run(req.params.id, req.params.tagId);
    res.json({ ok: true });
  });
  router.get("/api/v1/shares", requireAuth, (req, res) => {
    const baseUrl = getBaseUrl(req);
    const rows = db.prepare(
      `SELECT sl.*, f.display_name as file_name, f.mime_type, f.size_bytes, u.display_name as creator_name
         FROM share_links sl
         JOIN files f ON f.id = sl.file_id
         JOIN users u ON u.id = sl.created_by
         WHERE sl.created_by = ?
         ORDER BY sl.created_at DESC`
    ).all(req.authUser.id);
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
        mode: r.password_hash ? "password" : r.access_key_hash ? "link_key" : "none",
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
        created_at: r.created_at
      }))
    });
  });
  router.post("/api/v1/shares", requireAuth, (req, res) => {
    const {
      file_id,
      target_email,
      permission,
      password,
      expires_at,
      max_downloads,
      allow_view,
      allow_download,
      allow_edit
    } = req.body || {};
    const file = db.prepare("SELECT id, owner_id, display_name FROM files WHERE id = ? AND deleted_at IS NULL").get(String(file_id || ""));
    if (!file || file.owner_id !== req.authUser.id && req.authUser.role !== "admin") {
      res.status(404).json({ error: "Kh\xF4ng t\xECm th\u1EA5y t\u1EC7p ho\u1EB7c kh\xF4ng c\xF3 quy\u1EC1n chia s\u1EBB." });
      return;
    }
    const now = (/* @__PURE__ */ new Date()).toISOString();
    if (typeof target_email === "string" && target_email.trim()) {
      const targetUser = db.prepare("SELECT id, email, display_name FROM users WHERE email = ?").get(target_email.trim().toLowerCase());
      if (!targetUser) {
        res.status(404).json({ error: "Kh\xF4ng t\xECm th\u1EA5y ng\u01B0\u1EDDi d\xF9ng v\u1EDBi email n\xE0y tr\xEAn h\u1EC7 th\u1ED1ng." });
        return;
      }
      const perm = permission === "edit" ? "edit" : "view";
      const permId = crypto7.randomUUID();
      db.prepare(
        `INSERT INTO file_permissions (id, file_id, user_id, permission, granted_by, created_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(file_id, user_id) DO UPDATE SET permission = excluded.permission`
      ).run(permId, file.id, targetUser.id, perm, req.authUser.id, now);
      res.status(201).json({ shared_user: { ...targetUser, permission: perm } });
      return;
    }
    const shareId = crypto7.randomUUID();
    const token = randomToken(18);
    const maxDl = max_downloads ? Math.max(1, Number.parseInt(String(max_downloads), 10)) : null;
    const wantsPassword = typeof password === "string" && password.trim().length > 0;
    let pwHash = null;
    let accessKeyHash = null;
    let rawAccessKey = null;
    if (wantsPassword) {
      if (password.trim().length < 10) {
        res.status(400).json({ error: "M\u1EADt kh\u1EA9u b\u1EA3o v\u1EC7 li\xEAn k\u1EBFt ph\u1EA3i c\xF3 t\u1ED1i thi\u1EC3u 10 k\xFD t\u1EF1." });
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
      req.authUser.id,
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
        mode: wantsPassword ? "password" : "link_key",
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
        created_at: now
      }
    });
  });
  router.patch("/api/v1/shares/:id", requireAuth, (req, res) => {
    const share = db.prepare("SELECT id FROM share_links WHERE id = ? AND created_by = ?").get(req.params.id, req.authUser.id);
    if (!share) {
      res.status(404).json({ error: "Kh\xF4ng t\xECm th\u1EA5y li\xEAn k\u1EBFt chia s\u1EBB." });
      return;
    }
    const { is_active, expires_at, max_downloads } = req.body || {};
    if (typeof is_active === "boolean") {
      db.prepare("UPDATE share_links SET is_active = ? WHERE id = ?").run(is_active ? 1 : 0, req.params.id);
    }
    if (expires_at !== void 0) {
      db.prepare("UPDATE share_links SET expires_at = ? WHERE id = ?").run(expires_at || null, req.params.id);
    }
    if (max_downloads !== void 0) {
      db.prepare("UPDATE share_links SET max_downloads = ? WHERE id = ?").run(
        max_downloads ? Number(max_downloads) : null,
        req.params.id
      );
    }
    res.json({ ok: true });
  });
  router.delete("/api/v1/shares/:id", requireAuth, (req, res) => {
    const purge = req.query?.purge === "1" || req.query?.purge === "true";
    const result = purge ? db.prepare("DELETE FROM share_links WHERE id = ? AND created_by = ?").run(req.params.id, req.authUser.id) : db.prepare("UPDATE share_links SET is_active = 0 WHERE id = ? AND created_by = ?").run(req.params.id, req.authUser.id);
    if (result.changes === 0) {
      res.status(404).json({ error: "Kh\xF4ng t\xECm th\u1EA5y li\xEAn k\u1EBFt chia s\u1EBB." });
      return;
    }
    res.json({ revoked: true, purged: purge });
  });
  router.delete("/api/v1/files/:id/permissions/:permId", requireAuth, (req, res) => {
    const file = db.prepare("SELECT id, owner_id FROM files WHERE id = ? AND deleted_at IS NULL").get(req.params.id);
    if (!file || file.owner_id !== req.authUser.id && req.authUser.role !== "admin") {
      res.status(404).json({ error: "Kh\xF4ng t\xECm th\u1EA5y t\u1EC7p ho\u1EB7c kh\xF4ng c\xF3 quy\u1EC1n." });
      return;
    }
    const result = db.prepare("DELETE FROM file_permissions WHERE id = ? AND file_id = ?").run(req.params.permId, file.id);
    if (result.changes === 0) {
      res.status(404).json({ error: "Kh\xF4ng t\xECm th\u1EA5y quy\u1EC1n chia s\u1EBB n\xE0y." });
      return;
    }
    res.json({ removed: true });
  });
  router.get("/api/v1/public/share/:token", (req, res) => {
    const link = db.prepare(
      `SELECT sl.*, f.display_name, f.mime_type, f.size_bytes, f.sha256, f.current_version_id, f.deleted_at
         FROM share_links sl JOIN files f ON f.id = sl.file_id
         WHERE sl.token = ?`
    ).get(req.params.token);
    if (!link || !link.is_active || link.deleted_at) {
      res.status(404).json({ error: "Li\xEAn k\u1EBFt chia s\u1EBB kh\xF4ng t\u1ED3n t\u1EA1i ho\u1EB7c \u0111\xE3 b\u1ECB thu h\u1ED3i." });
      return;
    }
    if (link.expires_at && new Date(String(link.expires_at)).getTime() < Date.now()) {
      res.status(410).json({ error: "Li\xEAn k\u1EBFt chia s\u1EBB \u0111\xE3 h\u1EBFt h\u1EA1n." });
      return;
    }
    db.prepare("UPDATE share_links SET view_count = view_count + 1 WHERE id = ?").run(String(link.id));
    const hasPassword = Boolean(link.password_hash);
    const hasKey = Boolean(link.access_key_hash);
    const needsSecret = hasPassword || hasKey;
    const exp = Math.floor(Date.now() / 1e3) + 1800;
    const sig = !needsSecret ? signFileAccessUrl(String(link.file_id), String(link.current_version_id || "v1"), exp) : null;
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
      allow_edit: Boolean(link.allow_edit)
    });
  });
  router.post("/api/v1/public/share/:token/edit", async (req, res) => {
    const link = db.prepare(
      `SELECT sl.*, f.id as f_id, f.storage_object_id, f.mime_type, f.owner_id, f.deleted_at as f_deleted_at
         FROM share_links sl JOIN files f ON f.id = sl.file_id
         WHERE sl.token = ?`
    ).get(req.params.token);
    if (!link || !link.is_active || link.f_deleted_at) {
      res.status(404).json({ error: "Li\xEAn k\u1EBFt kh\xF4ng t\u1ED3n t\u1EA1i ho\u1EB7c \u0111\xE3 b\u1ECB thu h\u1ED3i." });
      return;
    }
    if (!link.allow_edit) {
      res.status(403).json({ error: "Li\xEAn k\u1EBFt n\xE0y kh\xF4ng cho ph\xE9p ch\u1EC9nh s\u1EEDa." });
      return;
    }
    if (link.expires_at && new Date(link.expires_at).getTime() < Date.now()) {
      res.status(410).json({ error: "Li\xEAn k\u1EBFt \u0111\xE3 h\u1EBFt h\u1EA1n." });
      return;
    }
    if (!/^text\/|^application\/(json|javascript|xml)/.test(link.mime_type)) {
      res.status(400).json({ error: "Ch\u1EC9 c\xF3 th\u1EC3 ch\u1EC9nh s\u1EEDa tr\u1EF1c ti\u1EBFp c\xE1c t\u1EC7p v\u0103n b\u1EA3n/m\xE3 ngu\u1ED3n." });
      return;
    }
    const password = typeof req.body?.password === "string" ? req.body.password : "";
    if (link.password_hash && !verifyPassword(password, link.password_hash)) {
      res.status(401).json({ error: "M\u1EADt kh\u1EA9u chia s\u1EBB kh\xF4ng \u0111\xFAng." });
      return;
    }
    if (link.access_key_hash) {
      const submittedKey = typeof req.body?.access_key === "string" ? req.body.access_key.trim() : "";
      const expectedHash = Buffer.from(link.access_key_hash, "hex");
      const submittedHash = Buffer.from(sha256Hex(submittedKey), "hex");
      const matches = expectedHash.length === submittedHash.length && crypto7.timingSafeEqual(expectedHash, submittedHash);
      if (!submittedKey || !matches) {
        res.status(401).json({ error: "Kh\xF3a truy c\u1EADp kh\xF4ng \u0111\xFAng ho\u1EB7c li\xEAn k\u1EBFt ch\u01B0a \u0111\u1EA7y \u0111\u1EE7." });
        return;
      }
    }
    const content = req.body?.content;
    if (typeof content !== "string" || content.length > 5 * 1024 * 1024) {
      res.status(400).json({ error: "N\u1ED9i dung kh\xF4ng h\u1EE3p l\u1EC7 ho\u1EB7c qu\xE1 l\u1EDBn (t\u1ED1i \u0111a 5MB)." });
      return;
    }
    await applyNewTextVersion(
      db,
      { id: link.f_id, storage_object_id: link.storage_object_id, mime_type: link.mime_type },
      content,
      link.owner_id,
      "Edited via Editor share link"
    );
    res.json({ saved: true });
  });
  router.post("/api/v1/public/share/:token/verify", (req, res) => {
    const link = db.prepare(
      `SELECT sl.*, f.current_version_id FROM share_links sl JOIN files f ON f.id = sl.file_id
         WHERE sl.token = ? AND sl.is_active = 1 AND f.deleted_at IS NULL`
    ).get(req.params.token);
    if (!link) {
      res.status(404).json({ error: "Li\xEAn k\u1EBFt kh\xF4ng t\u1ED3n t\u1EA1i." });
      return;
    }
    if (link.expires_at && new Date(String(link.expires_at)).getTime() < Date.now()) {
      res.status(410).json({ error: "Li\xEAn k\u1EBFt \u0111\xE3 h\u1EBFt h\u1EA1n." });
      return;
    }
    const password = typeof req.body?.password === "string" ? req.body.password : "";
    if (link.password_hash && !verifyPassword(password, String(link.password_hash))) {
      res.status(401).json({ error: "M\u1EADt kh\u1EA9u chia s\u1EBB kh\xF4ng \u0111\xFAng." });
      return;
    }
    if (link.access_key_hash) {
      const submittedKey = typeof req.body?.access_key === "string" ? req.body.access_key.trim() : "";
      const expectedHash = Buffer.from(String(link.access_key_hash), "hex");
      const submittedHash = Buffer.from(sha256Hex(submittedKey), "hex");
      const matches = expectedHash.length === submittedHash.length && crypto7.timingSafeEqual(expectedHash, submittedHash);
      if (!submittedKey || !matches) {
        res.status(401).json({ error: "Kh\xF3a truy c\u1EADp kh\xF4ng \u0111\xFAng ho\u1EB7c li\xEAn k\u1EBFt ch\u01B0a \u0111\u1EA7y \u0111\u1EE7." });
        return;
      }
    }
    const exp = Math.floor(Date.now() / 1e3) + 1800;
    const sig = signFileAccessUrl(String(link.file_id), String(link.current_version_id || "v1"), exp);
    const baseUrl = getBaseUrl(req);
    res.json({
      verified: true,
      content_url: link.allow_view ? `${baseUrl}/api/v1/files/${link.file_id}/content?exp=${exp}&sig=${sig}` : null,
      download_url: link.allow_download ? `${baseUrl}/api/v1/files/${link.file_id}/download?exp=${exp}&sig=${sig}` : null
    });
  });
  router.get("/api/v1/public/share/:token/download", (req, res) => {
    const link = db.prepare("SELECT * FROM share_links WHERE token = ? AND is_active = 1").get(req.params.token);
    if (!link || !link.allow_download) {
      res.status(404).json({ error: "Li\xEAn k\u1EBFt t\u1EA3i xu\u1ED1ng kh\xF4ng kh\u1EA3 d\u1EE5ng." });
      return;
    }
    if (link.expires_at && new Date(link.expires_at).getTime() < Date.now()) {
      res.status(410).json({ error: "Li\xEAn k\u1EBFt \u0111\xE3 h\u1EBFt h\u1EA1n." });
      return;
    }
    if (link.max_downloads !== null && link.download_count >= link.max_downloads) {
      res.status(403).json({ error: "Li\xEAn k\u1EBFt \u0111\xE3 \u0111\u1EA1t gi\u1EDBi h\u1EA1n l\u01B0\u1EE3t t\u1EA3i xu\u1ED1ng." });
      return;
    }
    if (link.password_hash || link.access_key_hash) {
      res.status(401).json({ error: "Li\xEAn k\u1EBFt n\xE0y y\xEAu c\u1EA7u x\xE1c th\u1EF1c tr\u01B0\u1EDBc khi t\u1EA3i." });
      return;
    }
    const f = db.prepare("SELECT size_bytes FROM files WHERE id = ?").get(link.file_id);
    db.prepare("UPDATE share_links SET download_count = download_count + 1, bytes_transferred = bytes_transferred + ? WHERE id = ?").run(
      f?.size_bytes || 0,
      link.id
    );
    req.query.share_token = req.params.token;
    void serveFileContent(req, res, link.file_id, { download: true });
  });
  router.get("/api/v1/api-keys", requireAuth, (req, res) => {
    const keys = db.prepare(
      `SELECT id, name, key_prefix, scopes, ip_allowlist, rate_limit_per_min, expires_at, last_used_at, request_count, revoked_at, created_at
         FROM api_keys WHERE owner_id = ? ORDER BY created_at DESC`
    ).all(req.authUser.id);
    res.json({ api_keys: keys });
  });
  router.post("/api/v1/api-keys", requireAuth, (req, res) => {
    const { name, scopes, ip_allowlist, rate_limit_per_min, expires_in_days } = req.body || {};
    const cleanName = typeof name === "string" && name.trim() ? name.trim().slice(0, 80) : "";
    if (!cleanName) {
      res.status(400).json({ error: "Vui l\xF2ng \u0111\u1EB7t t\xEAn cho API Key." });
      return;
    }
    const rawKey = `dc_live_${randomToken(28)}`;
    const prefix = rawKey.slice(0, 14);
    const hash = sha256Hex(rawKey);
    const id = crypto7.randomUUID();
    const now = (/* @__PURE__ */ new Date()).toISOString();
    const expiresAt = expires_in_days && Number(expires_in_days) > 0 ? new Date(Date.now() + Number(expires_in_days) * 864e5).toISOString() : null;
    const scopeStr = Array.isArray(scopes) && scopes.length > 0 ? scopes.map(String).join(",") : "files:read,files:write";
    const rateLimit = Math.min(2e3, Math.max(10, Number(rate_limit_per_min || 120)));
    db.prepare(
      `INSERT INTO api_keys (id, owner_id, name, key_prefix, key_hash, scopes, ip_allowlist, rate_limit_per_min, expires_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(id, req.authUser.id, cleanName, prefix, hash, scopeStr, typeof ip_allowlist === "string" ? ip_allowlist.trim() : "", rateLimit, expiresAt, now);
    writeAuditLog(db, {
      actorId: req.authUser.id,
      actorEmail: req.authUser.email,
      action: "api_key.create",
      resourceType: "api_key",
      resourceId: id,
      requestId: req.requestId,
      ipAddress: req.ip,
      statusCode: 201,
      detail: cleanName
    });
    res.status(201).json({
      api_key: {
        id,
        name: cleanName,
        key_prefix: prefix,
        secret_key: rawKey,
        // Displayed ONLY ONCE upon creation
        scopes: scopeStr,
        rate_limit_per_min: rateLimit,
        expires_at: expiresAt,
        created_at: now
      }
    });
  });
  router.delete("/api/v1/api-keys/:id", requireAuth, (req, res) => {
    const result = db.prepare("UPDATE api_keys SET revoked_at = ? WHERE id = ? AND owner_id = ?").run((/* @__PURE__ */ new Date()).toISOString(), req.params.id, req.authUser.id);
    if (result.changes === 0) {
      res.status(404).json({ error: "Kh\xF4ng t\xECm th\u1EA5y API Key." });
      return;
    }
    res.json({ revoked: true });
  });
  router.get("/api/v1/admin/stats", requireAdmin, (_req, res) => {
    const todayKey = (/* @__PURE__ */ new Date()).toISOString().slice(0, 10);
    const totalUsers = db.prepare("SELECT COUNT(*) as c FROM users").get().c;
    const totalFiles = db.prepare("SELECT COUNT(*) as c FROM files WHERE deleted_at IS NULL").get().c;
    const totalStorageBytes = db.prepare("SELECT COALESCE(SUM(size_bytes), 0) as s FROM files WHERE deleted_at IS NULL").get().s;
    const todayAddedBytes = db.prepare("SELECT COALESCE(SUM(upload_bytes), 0) as s FROM daily_usage WHERE date_key = ?").get(todayKey).s;
    const usageTotals = db.prepare(
      `SELECT
          COALESCE(SUM(upload_bytes), 0) as upload_bytes,
          COALESCE(SUM(download_bytes), 0) as download_bytes,
          COALESCE(SUM(upload_count), 0) as upload_count,
          COALESCE(SUM(download_count), 0) as download_count,
          COALESCE(SUM(image_views), 0) as image_views
         FROM daily_usage`
    ).get();
    const jobsRunning = db.prepare("SELECT COUNT(*) as c FROM background_jobs WHERE status IN ('queued', 'running')").get().c;
    const jobsFailed = db.prepare("SELECT COUNT(*) as c FROM background_jobs WHERE status = 'failed'").get().c;
    const recentLogs = db.prepare("SELECT latency_ms, status_code, source FROM access_logs ORDER BY created_at DESC LIMIT 1000").all();
    const latencies = recentLogs.map((r) => Number(r.latency_ms)).sort((a, b) => a - b);
    const pct = (p) => latencies.length > 0 ? latencies[Math.min(latencies.length - 1, Math.floor(p / 100 * latencies.length))] : 0;
    const http4xx = recentLogs.filter((r) => r.status_code >= 400 && r.status_code < 500).length;
    const http5xx = recentLogs.filter((r) => r.status_code >= 500).length;
    const http429 = recentLogs.filter((r) => r.status_code === 429).length;
    const dailySeries = db.prepare(
      `SELECT date_key, SUM(upload_bytes) as upload_bytes, SUM(download_bytes) as download_bytes,
                SUM(upload_count) as uploads, SUM(download_count) as downloads, SUM(image_views) as image_views
         FROM daily_usage GROUP BY date_key ORDER BY date_key ASC LIMIT 30`
    ).all();
    const hourlySeries = db.prepare(
      `SELECT substr(created_at, 1, 13) as hour_bucket, COUNT(*) as requests,
                SUM(CASE WHEN status_code >= 400 THEN 1 ELSE 0 END) as errors
         FROM access_logs GROUP BY hour_bucket ORDER BY hour_bucket DESC LIMIT 24`
    ).all().reverse();
    const topFiles = db.prepare(
      `SELECT id, display_name, mime_type, size_bytes, access_count, download_count, visibility
         FROM files WHERE deleted_at IS NULL ORDER BY access_count DESC LIMIT 8`
    ).all();
    const topApiKeys = db.prepare(
      `SELECT ak.id, ak.name, ak.key_prefix, ak.request_count, ak.last_used_at, u.email as owner_email
         FROM api_keys ak JOIN users u ON u.id = ak.owner_id ORDER BY ak.request_count DESC LIMIT 8`
    ).all();
    const allFilesMeta = db.prepare("SELECT mime_type, display_name, size_bytes FROM files WHERE deleted_at IS NULL").all();
    const catTotals = {
      image: { bytes: 0, count: 0 },
      video: { bytes: 0, count: 0 },
      audio: { bytes: 0, count: 0 },
      document: { bytes: 0, count: 0 },
      archive: { bytes: 0, count: 0 },
      other: { bytes: 0, count: 0 }
    };
    for (const f of allFilesMeta) {
      const cat = classifyFileCategory(f.mime_type, f.display_name);
      catTotals[cat].bytes += Number(f.size_bytes);
      catTotals[cat].count += 1;
    }
    const totalMem = os.totalmem();
    const freeMem = os.freemem();
    const usedMem = totalMem - freeMem;
    const loadAvg = os.loadavg();
    const cpuCount = os.cpus().length || 1;
    const cpuPct = Math.min(100, Number((loadAvg[0] / cpuCount * 100).toFixed(1)));
    const memPct = Number((usedMem / totalMem * 100).toFixed(1));
    let diskStats = null;
    try {
      const sfs = fs4.statfsSync(process.cwd());
      const totalDisk = sfs.blocks * sfs.bsize;
      const freeDisk = sfs.bavail * sfs.bsize;
      diskStats = {
        total: totalDisk,
        free: freeDisk,
        usedPct: totalDisk > 0 ? Number(((totalDisk - freeDisk) / totalDisk * 100).toFixed(1)) : 0
      };
    } catch {
      diskStats = null;
    }
    const cacheStats = streamChunkCache.stats();
    const settingsRows = db.prepare("SELECT key, value FROM system_settings").all();
    const settings = {};
    for (const r of settingsRows) {
      if (!r.key.endsWith("_encrypted")) settings[r.key] = r.value;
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
        jobs_failed: jobsFailed
      },
      traffic: {
        origin_requests: recentLogs.length,
        cdn_requests: null,
        // Explicitly null -> UI shows "Chưa có dữ liệu" when external CDN logs aren't connected
        latency_p50_ms: pct(50),
        latency_p95_ms: pct(95),
        latency_p99_ms: pct(99),
        http_4xx: http4xx,
        http_5xx: http5xx,
        http_429: http429
      },
      server: {
        cpu_percent: cpuPct,
        cpu_cores: cpuCount,
        ram_percent: memPct,
        ram_used_bytes: usedMem,
        ram_total_bytes: totalMem,
        disk: diskStats,
        uptime_seconds: Math.floor(process.uptime()),
        database_status: "connected (SQLite WAL)",
        redis_status: process.env.REDIS_URL ? "configured (Docker worker)" : "not_connected",
        queue_depth: jobsRunning
      },
      charts: {
        daily_usage: dailySeries,
        hourly_requests: hourlySeries,
        storage_by_category: Object.entries(catTotals).map(([category, val]) => ({
          category,
          bytes: val.bytes,
          count: val.count
        })),
        top_files: topFiles,
        top_api_keys: topApiKeys
      },
      settings
    });
  });
  router.get("/api/v1/admin/users", requireAdmin, (_req, res) => {
    const users = db.prepare(
      `SELECT u.id, u.email, u.display_name, u.role, u.quota_bytes, u.bandwidth_quota_bytes, u.is_active, u.created_at,
          (SELECT COUNT(*) FROM files f WHERE f.owner_id = u.id AND f.deleted_at IS NULL) as file_count,
          (SELECT COALESCE(SUM(f.size_bytes), 0) FROM files f WHERE f.owner_id = u.id AND f.deleted_at IS NULL) as used_bytes
         FROM users u ORDER BY u.created_at DESC`
    ).all();
    res.json({ users });
  });
  router.patch("/api/v1/admin/users/:id", requireAdmin, (req, res) => {
    const targetId = String(req.params.id);
    const { role, quota_bytes, bandwidth_quota_bytes, is_active } = req.body || {};
    const target = db.prepare("SELECT id, role FROM users WHERE id = ?").get(targetId);
    if (!target) {
      res.status(404).json({ error: "Kh\xF4ng t\xECm th\u1EA5y ng\u01B0\u1EDDi d\xF9ng." });
      return;
    }
    if (targetId === req.authUser.id && (is_active === false || role === "user")) {
      res.status(400).json({ error: "Kh\xF4ng th\u1EC3 t\u1EF1 h\u1EA1 quy\u1EC1n ho\u1EB7c kh\xF3a t\xE0i kho\u1EA3n qu\u1EA3n tr\u1ECB \u0111ang \u0111\u0103ng nh\u1EADp." });
      return;
    }
    const now = (/* @__PURE__ */ new Date()).toISOString();
    const finalRole = role === "admin" || role === "user" ? role : target.role;
    if (role === "admin" || role === "user") {
      db.prepare("UPDATE users SET role = ?, updated_at = ? WHERE id = ?").run(role, now, targetId);
    }
    if (finalRole === "admin") {
      db.prepare("UPDATE users SET quota_bytes = 0, updated_at = ? WHERE id = ?").run(now, targetId);
    } else if (quota_bytes !== void 0) {
      const unlimited = quota_bytes === null || quota_bytes === "unlimited" || Number(quota_bytes) === 0;
      const bytes = unlimited ? 0 : Math.round(Number(quota_bytes));
      if (!unlimited && (!Number.isFinite(bytes) || bytes < 1024 * 1024)) {
        res.status(400).json({ error: "H\u1EA1n m\u1EE9c kh\xF4ng h\u1EE3p l\u1EC7 (t\u1ED1i thi\u1EC3u 1 MiB, ho\u1EB7c ch\u1ECDn Kh\xF4ng gi\u1EDBi h\u1EA1n)." });
        return;
      }
      db.prepare("UPDATE users SET quota_bytes = ?, updated_at = ? WHERE id = ?").run(bytes, now, targetId);
    } else if (role === "user" && target.role === "admin") {
      db.prepare("UPDATE users SET quota_bytes = ?, updated_at = ? WHERE id = ?").run(defaultUserQuota(), now, targetId);
    }
    if (bandwidth_quota_bytes !== void 0 && Number.isFinite(Number(bandwidth_quota_bytes))) {
      db.prepare("UPDATE users SET bandwidth_quota_bytes = ?, updated_at = ? WHERE id = ?").run(
        Number(bandwidth_quota_bytes),
        now,
        targetId
      );
    }
    if (typeof is_active === "boolean") {
      db.prepare("UPDATE users SET is_active = ?, updated_at = ? WHERE id = ?").run(is_active ? 1 : 0, now, targetId);
    }
    writeAuditLog(db, {
      actorId: req.authUser.id,
      actorEmail: req.authUser.email,
      action: "admin.user_update",
      resourceType: "user",
      resourceId: targetId,
      requestId: req.requestId,
      ipAddress: req.ip
    });
    res.json({ ok: true });
  });
  router.get("/api/v1/admin/storage-providers", requireAdmin, (_req, res) => {
    const rows = db.prepare(
      `SELECT sp.id, sp.name, sp.provider_type, sp.is_default, sp.accept_uploads, sp.quota_bytes,
                sp.chunk_size_bytes, sp.status, sp.last_error, sp.last_latency_ms, sp.created_at, sp.updated_at,
                (SELECT COUNT(*) FROM storage_objects so WHERE so.provider_id = sp.id) as object_count,
                (SELECT COALESCE(SUM(so.size_bytes), 0) FROM storage_objects so WHERE so.provider_id = sp.id) as used_bytes
         FROM storage_providers sp ORDER BY sp.is_default DESC, sp.created_at ASC`
    ).all();
    res.json({
      providers: rows.map((r) => ({
        ...r,
        is_default: Boolean(r.is_default),
        accept_uploads: Boolean(r.accept_uploads),
        // Secrets are NEVER returned to the UI
        has_credentials: r.provider_type !== "local"
      }))
    });
  });
  router.post("/api/v1/admin/storage-providers", requireAdmin, (req, res) => {
    const { name, provider_type, endpoint, bucket, region, access_key, secret_key, quota_bytes, chunk_size_bytes } = req.body || {};
    const validTypes = ["local", "s3", "r2", "minio", "discord_webhook", "discloud_legacy"];
    if (!name || !validTypes.includes(provider_type)) {
      res.status(400).json({ error: "T\xEAn ho\u1EB7c lo\u1EA1i storage provider kh\xF4ng h\u1EE3p l\u1EC7." });
      return;
    }
    const secretConfig = {};
    if (endpoint) secretConfig.endpoint = String(endpoint).trim();
    if (bucket) secretConfig.bucket = String(bucket).trim();
    if (region) secretConfig.region = String(region).trim();
    if (access_key) secretConfig.access_key = String(access_key).trim();
    if (secret_key) secretConfig.secret_key = String(secret_key).trim();
    const id = `${provider_type}-${crypto7.randomBytes(4).toString("hex")}`;
    const now = (/* @__PURE__ */ new Date()).toISOString();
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
      actorId: req.authUser.id,
      actorEmail: req.authUser.email,
      action: "admin.storage_provider_create",
      resourceType: "storage_provider",
      resourceId: id,
      requestId: req.requestId,
      ipAddress: req.ip,
      statusCode: 201,
      detail: `${name} (${provider_type})`
    });
    res.status(201).json({ id, name, provider_type, status: "configured" });
  });
  router.patch("/api/v1/admin/storage-providers/:id", requireAdmin, (req, res) => {
    const providerId = String(req.params.id);
    const existing = db.prepare("SELECT * FROM storage_providers WHERE id = ?").get(providerId);
    if (!existing) {
      res.status(404).json({ error: "Kh\xF4ng t\xECm th\u1EA5y storage provider." });
      return;
    }
    const { is_default, accept_uploads, chunk_size_bytes, quota_bytes } = req.body || {};
    const now = (/* @__PURE__ */ new Date()).toISOString();
    if (is_default === true) {
      db.prepare("UPDATE storage_providers SET is_default = 0").run();
      db.prepare("UPDATE storage_providers SET is_default = 1, updated_at = ? WHERE id = ?").run(now, providerId);
    }
    if (typeof accept_uploads === "boolean") {
      db.prepare("UPDATE storage_providers SET accept_uploads = ?, updated_at = ? WHERE id = ?").run(
        accept_uploads ? 1 : 0,
        now,
        providerId
      );
    }
    if (chunk_size_bytes && Number(chunk_size_bytes) >= 262144) {
      db.prepare("UPDATE storage_providers SET chunk_size_bytes = ?, updated_at = ? WHERE id = ?").run(
        Number(chunk_size_bytes),
        now,
        providerId
      );
    }
    if (quota_bytes !== void 0) {
      db.prepare("UPDATE storage_providers SET quota_bytes = ?, updated_at = ? WHERE id = ?").run(
        quota_bytes ? Number(quota_bytes) : null,
        now,
        providerId
      );
    }
    res.json({ ok: true });
  });
  router.post("/api/v1/admin/storage-providers/:id/test", requireAdmin, async (req, res) => {
    const providerId = String(req.params.id);
    const provider = db.prepare("SELECT * FROM storage_providers WHERE id = ?").get(providerId);
    if (!provider) {
      res.status(404).json({ error: "Kh\xF4ng t\xECm th\u1EA5y storage provider." });
      return;
    }
    let health;
    if (provider.provider_type === "local") {
      const adapter = getStorageAdapterForProvider(db, provider.id);
      health = await adapter.getHealth();
    } else if (provider.provider_type === "discord_webhook") {
      const result = await testDiscordPoolHealth(db);
      health = result.health;
    } else if (provider.provider_type === "discloud_legacy") {
      health = {
        healthy: true,
        latencyMs: 1.2,
        message: "DisCloud Legacy metadata parser & AES-256-GCM decryptor ready",
        providerType: "discloud_legacy"
      };
    } else {
      let endpoint = "";
      try {
        const { decryptSecretString: decryptSecretString2 } = await Promise.resolve().then(() => (init_crypto(), crypto_exports));
        const cfg = JSON.parse(decryptSecretString2(provider.config_encrypted));
        endpoint = cfg.endpoint || "";
      } catch {
        endpoint = "";
      }
      if (!endpoint) {
        health = { healthy: false, latencyMs: 0, message: "Ch\u01B0a c\u1EA5u h\xECnh Endpoint URL.", providerType: provider.provider_type };
      } else {
        health = await testExternalEndpointHealth(endpoint);
      }
    }
    db.prepare("UPDATE storage_providers SET status = ?, last_error = ?, last_latency_ms = ?, updated_at = ? WHERE id = ?").run(
      health.healthy ? "healthy" : "error",
      health.healthy ? null : health.message,
      health.latencyMs,
      (/* @__PURE__ */ new Date()).toISOString(),
      provider.id
    );
    res.json({ health });
  });
  router.post("/api/v1/admin/legacy/import", requireAdmin, (req, res) => {
    const { metadata_json, password, parent_folder_id } = req.body || {};
    let parsedRaw;
    try {
      parsedRaw = typeof metadata_json === "string" ? JSON.parse(metadata_json) : metadata_json;
    } catch {
      res.status(400).json({ error: "N\u1ED9i dung metadata kh\xF4ng ph\u1EA3i \u0111\u1ECBnh d\u1EA1ng JSON h\u1EE3p l\u1EC7." });
      return;
    }
    let parsed;
    try {
      parsed = parseDisCloudLegacyMetadata(parsedRaw);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : "Metadata DisCloud kh\xF4ng h\u1EE3p l\u1EC7." });
      return;
    }
    let passwordVerified = null;
    if (typeof password === "string" && password.trim()) {
      const ok = verifyLegacyMetadataPassword(parsed, password.trim());
      if (!ok) {
        res.status(401).json({ error: "M\u1EADt kh\u1EA9u gi\u1EA3i m\xE3 kh\xF4ng kh\u1EDBp v\u1EDBi key_verifier trong metadata DisCloud." });
        return;
      }
      passwordVerified = true;
    }
    const now = (/* @__PURE__ */ new Date()).toISOString();
    let legacyProvider = db.prepare("SELECT id FROM storage_providers WHERE provider_type = 'discloud_legacy' LIMIT 1").get();
    if (!legacyProvider) {
      const pid = "discloud-legacy";
      db.prepare(
        `INSERT INTO storage_providers (id, name, provider_type, config_encrypted, is_default, accept_uploads, chunk_size_bytes, status, created_at, updated_at)
         VALUES (?, 'DisCloud Legacy Storage', 'discloud_legacy', '{}', 0, 0, ?, 'healthy', ?, ?)`
      ).run(pid, parsed.chunk_size, now, now);
      legacyProvider = { id: pid };
    }
    const storageObjectId = crypto7.randomUUID();
    const fileId = crypto7.randomUUID();
    const versionId = crypto7.randomUUID();
    const mimeType = detectMimeType(null, parsed.original_filename);
    const finalName = resolveUniqueFilename(db, req.authUser.id, parent_folder_id || null, parsed.original_filename);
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
        encryption: parsed.encryption
        // Never stores plaintext password!
      }),
      now
    );
    for (const ch of parsed.chunks) {
      db.prepare(
        `INSERT INTO file_chunks (id, storage_object_id, chunk_index, object_key, original_size, encrypted_size, checksum, external_url, metadata_json)
         VALUES (?, ?, ?, ?, ?, ?, '', ?, ?)`
      ).run(
        crypto7.randomUUID(),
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
          url_is_expired: ch.url_is_expired
        })
      );
    }
    db.prepare(
      `INSERT INTO files (id, owner_id, parent_folder_id, original_filename, display_name, mime_type, size_bytes, sha256, storage_object_id, current_version_id, visibility, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'private', 'legacy_imported', ?, ?)`
    ).run(
      fileId,
      req.authUser.id,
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
      req.authUser.id,
      `Imported from ${parsed.version} (${parsed.total_chunks} chunks)`,
      now
    );
    const expiredChunks = parsed.chunks.filter((c) => c.url_is_expired === true).length;
    writeAuditLog(db, {
      actorId: req.authUser.id,
      actorEmail: req.authUser.email,
      action: "admin.legacy_import",
      resourceType: "file",
      resourceId: fileId,
      requestId: req.requestId,
      ipAddress: req.ip,
      statusCode: 201,
      detail: `${finalName} (${parsed.version}, ${parsed.total_chunks} chunks, expired=${expiredChunks})`
    });
    res.status(201).json({
      file_id: fileId,
      filename: finalName,
      legacy_version: parsed.version,
      total_chunks: parsed.total_chunks,
      expired_chunks: expiredChunks,
      password_verified: passwordVerified,
      encryption_algorithm: parsed.encryption.algorithm,
      use_aad: parsed.encryption.use_aad
    });
  });
  router.get("/api/v1/admin/logs", requireAdmin, (req, res) => {
    const limit = Math.min(200, Math.max(10, Number(req.query.limit || 80)));
    const auditLogs = db.prepare("SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT ?").all(limit);
    const accessLogs = db.prepare("SELECT * FROM access_logs ORDER BY created_at DESC LIMIT ?").all(limit);
    const jobs2 = db.prepare("SELECT * FROM background_jobs ORDER BY created_at DESC LIMIT 30").all();
    const diagnostics = db.prepare("SELECT id, resource_id, request_id, status_code, detail, created_at FROM audit_logs WHERE action='upload.part' ORDER BY created_at DESC LIMIT ?").all(limit);
    res.json({ audit_logs: auditLogs, access_logs: accessLogs, background_jobs: jobs2, upload_diagnostics: diagnostics });
  });
  router.get("/api/v1/admin/settings", requireAdmin, (_req, res) => {
    const rows = db.prepare("SELECT key, value FROM system_settings").all();
    const map = new Map(rows.map((r) => [r.key, r.value]));
    const botToken = getConfiguredDiscordBotToken(db);
    const encPass = getConfiguredDefaultEncryptionPassword(db);
    const webhooks = toMaskedWebhooks(loadStoredDiscordWebhooks(db));
    const providers = db.prepare("SELECT id, name, provider_type, is_default, accept_uploads, status, chunk_size_bytes FROM storage_providers ORDER BY is_default DESC, created_at ASC").all();
    const defaultProvider = providers.find((p) => Boolean(p.is_default));
    res.json({
      settings: {
        // Storage, Chunking & Cache
        default_storage_provider_id: defaultProvider ? String(defaultProvider.id) : "local-default",
        default_chunk_size_bytes: Number(map.get("default_chunk_size_bytes") || 8 * 1024 * 1024),
        max_upload_size_bytes: Number(map.get("max_upload_size_bytes") || 10 * 1024 * 1024 * 1024),
        cache_max_bytes: Number(map.get("cache_max_bytes") || 64 * 1024 * 1024),
        encrypt_new_uploads_by_default: map.get("encrypt_new_uploads_by_default") === "true",
        default_encryption_password_configured: Boolean(encPass),
        // Discord Multi-Webhook Pool & Bot Token (Secrets strictly masked!)
        discord_webhooks: webhooks,
        discord_bot_token_configured: Boolean(botToken),
        discord_bot_token_masked: botToken ? maskSecretToken(botToken) : "",
        discord_auto_refresh_enabled: map.get("discord_auto_refresh_enabled") !== "false",
        discord_max_chunk_mb: Number(map.get("discord_max_chunk_mb") || 8),
        discord_rate_limit_delay_ms: Number(map.get("discord_rate_limit_delay_ms") || 350),
        shared_pool_daily_limit: Number(map.get("shared_pool_daily_limit") || 1e5),
        shared_pool_member_daily_mb: Number(map.get("shared_pool_member_daily_mb") ?? 2048),
        shared_pool_member_max_concurrency: Number(map.get("shared_pool_member_max_concurrency") || 1),
        shared_pool_member_pacing_ms: Number(map.get("shared_pool_member_pacing_ms") ?? 600),
        admin_pool_max_concurrency: Number(map.get("admin_pool_max_concurrency") || 10),
        // Network, Users & Retention
        public_base_url: map.get("public_base_url") || "",
        cdn_base_url: map.get("cdn_base_url") || "",
        cors_allowed_origins: map.get("cors_allowed_origins") || "",
        allow_public_registration: map.get("allow_public_registration") !== "false",
        default_user_quota_bytes: map.has("default_user_quota_bytes") ? Number(map.get("default_user_quota_bytes")) : 50 * 1024 * 1024 * 1024,
        trash_retention_days: Number(map.get("trash_retention_days") || 30),
        runtime_port: Number(process.env.PORT || 3e3),
        // Monitoring Alerts
        alert_cpu_threshold: Number(map.get("alert_cpu_threshold") || 85),
        alert_ram_threshold: Number(map.get("alert_ram_threshold") || 85),
        alert_error_rate_threshold: Number(map.get("alert_error_rate_threshold") || 5)
      },
      providers: providers.map((p) => ({
        ...p,
        is_default: Boolean(p.is_default),
        accept_uploads: Boolean(p.accept_uploads)
      }))
    });
  });
  router.patch("/api/v1/admin/settings", requireAdmin, (req, res) => {
    const body = req.body || {};
    const now = (/* @__PURE__ */ new Date()).toISOString();
    const stmt = db.prepare(
      "INSERT INTO system_settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at"
    );
    const updatedKeys = [];
    const savePlain = (key, val) => {
      stmt.run(key, val, now);
      updatedKeys.push(key);
    };
    if (body.trash_retention_days !== void 0) {
      const v = Math.min(365, Math.max(1, Math.round(Number(body.trash_retention_days))));
      if (Number.isFinite(v)) savePlain("trash_retention_days", String(v));
    }
    if (body.max_upload_size_bytes !== void 0) {
      const v = Math.min(100 * 1024 * 1024 * 1024, Math.max(1024 * 1024, Math.round(Number(body.max_upload_size_bytes))));
      if (Number.isFinite(v)) savePlain("max_upload_size_bytes", String(v));
    }
    if (body.default_chunk_size_bytes !== void 0) {
      const v = Math.min(24 * 1024 * 1024, Math.max(256 * 1024, Math.round(Number(body.default_chunk_size_bytes))));
      if (Number.isFinite(v)) savePlain("default_chunk_size_bytes", String(v));
    }
    if (body.cache_max_bytes !== void 0) {
      const v = Math.min(1024 * 1024 * 1024, Math.max(8 * 1024 * 1024, Math.round(Number(body.cache_max_bytes))));
      if (Number.isFinite(v)) {
        savePlain("cache_max_bytes", String(v));
        streamChunkCache.setMaxBytes(v);
      }
    }
    if (body.default_user_quota_bytes !== void 0) {
      const raw = Number(body.default_user_quota_bytes);
      const v = raw === 0 || body.default_user_quota_bytes === null ? 0 : Math.min(1024 * 1024 * 1024 * 1024 * 1024, Math.max(100 * 1024 * 1024, Math.round(raw)));
      if (Number.isFinite(v)) savePlain("default_user_quota_bytes", String(v));
    }
    if (body.discord_max_chunk_mb !== void 0) {
      const v = Math.min(24, Math.max(1, Math.round(Number(body.discord_max_chunk_mb))));
      if (Number.isFinite(v)) {
        savePlain("discord_max_chunk_mb", String(v));
        db.prepare("UPDATE storage_providers SET chunk_size_bytes = ?, updated_at = ? WHERE provider_type = 'discord_webhook'").run(
          v * 1024 * 1024,
          now
        );
      }
    }
    if (body.shared_pool_daily_limit !== void 0) {
      const v = Math.min(1e7, Math.max(100, Math.round(Number(body.shared_pool_daily_limit))));
      if (Number.isFinite(v)) savePlain("shared_pool_daily_limit", String(v));
    }
    if (body.shared_pool_member_daily_mb !== void 0) {
      const v = Math.min(1024 * 1024, Math.max(0, Math.round(Number(body.shared_pool_member_daily_mb))));
      if (Number.isFinite(v)) savePlain("shared_pool_member_daily_mb", String(v));
    }
    if (body.shared_pool_member_max_concurrency !== void 0) {
      const v = Math.min(8, Math.max(1, Math.round(Number(body.shared_pool_member_max_concurrency))));
      if (Number.isFinite(v)) savePlain("shared_pool_member_max_concurrency", String(v));
    }
    if (body.shared_pool_member_pacing_ms !== void 0) {
      const v = Math.min(1e4, Math.max(0, Math.round(Number(body.shared_pool_member_pacing_ms))));
      if (Number.isFinite(v)) savePlain("shared_pool_member_pacing_ms", String(v));
    }
    if (body.admin_pool_max_concurrency !== void 0) {
      const v = Math.min(50, Math.max(1, Math.round(Number(body.admin_pool_max_concurrency))));
      if (Number.isFinite(v)) savePlain("admin_pool_max_concurrency", String(v));
    }
    if (body.discord_rate_limit_delay_ms !== void 0) {
      const v = Math.min(5e3, Math.max(0, Math.round(Number(body.discord_rate_limit_delay_ms))));
      if (Number.isFinite(v)) savePlain("discord_rate_limit_delay_ms", String(v));
    }
    if (body.alert_cpu_threshold !== void 0) {
      const v = Math.min(100, Math.max(10, Math.round(Number(body.alert_cpu_threshold))));
      if (Number.isFinite(v)) savePlain("alert_cpu_threshold", String(v));
    }
    if (body.alert_ram_threshold !== void 0) {
      const v = Math.min(100, Math.max(10, Math.round(Number(body.alert_ram_threshold))));
      if (Number.isFinite(v)) savePlain("alert_ram_threshold", String(v));
    }
    if (body.alert_error_rate_threshold !== void 0) {
      const v = Math.min(100, Math.max(1, Math.round(Number(body.alert_error_rate_threshold))));
      if (Number.isFinite(v)) savePlain("alert_error_rate_threshold", String(v));
    }
    if (typeof body.allow_public_registration === "boolean") {
      savePlain("allow_public_registration", String(body.allow_public_registration));
    }
    if (typeof body.encrypt_new_uploads_by_default === "boolean") {
      savePlain("encrypt_new_uploads_by_default", String(body.encrypt_new_uploads_by_default));
    }
    if (typeof body.discord_auto_refresh_enabled === "boolean") {
      savePlain("discord_auto_refresh_enabled", String(body.discord_auto_refresh_enabled));
    }
    if (typeof body.public_base_url === "string") {
      savePlain("public_base_url", body.public_base_url.trim().slice(0, 250));
    }
    if (typeof body.cdn_base_url === "string") {
      savePlain("cdn_base_url", body.cdn_base_url.trim().slice(0, 250));
    }
    if (typeof body.cors_allowed_origins === "string") {
      savePlain("cors_allowed_origins", body.cors_allowed_origins.trim().slice(0, 500));
    }
    if (body.clear_discord_bot_token === true) {
      db.prepare("DELETE FROM system_settings WHERE key = 'discord_bot_token_encrypted'").run();
      updatedKeys.push("discord_bot_token(cleared)");
    } else if (typeof body.discord_bot_token === "string" && body.discord_bot_token.trim().length > 0) {
      stmt.run("discord_bot_token_encrypted", encryptSecretString(body.discord_bot_token.trim()), now);
      updatedKeys.push("discord_bot_token(updated)");
    }
    if (body.clear_default_encryption_password === true) {
      db.prepare("DELETE FROM system_settings WHERE key = 'default_encryption_password_encrypted'").run();
      updatedKeys.push("default_encryption_password(cleared)");
    } else if (typeof body.default_encryption_password === "string" && body.default_encryption_password.trim().length > 0) {
      if (body.default_encryption_password.trim().length < 6) {
        res.status(400).json({ error: "M\u1EADt kh\u1EA9u m\xE3 h\xF3a m\u1EB7c \u0111\u1ECBnh ph\u1EA3i c\xF3 \xEDt nh\u1EA5t 6 k\xFD t\u1EF1." });
        return;
      }
      stmt.run("default_encryption_password_encrypted", encryptSecretString(body.default_encryption_password.trim()), now);
      updatedKeys.push("default_encryption_password(updated)");
    }
    if (typeof body.default_storage_provider_id === "string" && body.default_storage_provider_id.trim()) {
      const targetId = body.default_storage_provider_id.trim();
      const target = db.prepare("SELECT id, provider_type FROM storage_providers WHERE id = ?").get(targetId);
      if (!target) {
        res.status(404).json({ error: "Storage provider m\u1EB7c \u0111\u1ECBnh kh\xF4ng t\u1ED3n t\u1EA1i." });
        return;
      }
      if (target.provider_type === "discord_webhook") {
        const enabledWebhooks = loadStoredDiscordWebhooks(db).filter((w) => w.enabled);
        if (enabledWebhooks.length === 0) {
          res.status(400).json({ error: "C\u1EA7n th\xEAm v\xE0 b\u1EADt \xEDt nh\u1EA5t 1 Discord Webhook tr\u01B0\u1EDBc khi \u0111\u1EB7t l\xE0m n\u01A1i l\u01B0u tr\u1EEF m\u1EB7c \u0111\u1ECBnh." });
          return;
        }
      }
      db.prepare("UPDATE storage_providers SET is_default = 0").run();
      db.prepare("UPDATE storage_providers SET is_default = 1, accept_uploads = 1, updated_at = ? WHERE id = ?").run(now, targetId);
      updatedKeys.push(`default_storage_provider(${targetId})`);
    }
    writeAuditLog(db, {
      actorId: req.authUser.id,
      actorEmail: req.authUser.email,
      action: "admin.settings_update",
      resourceType: "system_settings",
      requestId: req.requestId,
      ipAddress: req.ip,
      statusCode: 200,
      detail: updatedKeys.join(", ").slice(0, 300)
    });
    res.json({ ok: true, updated: updatedKeys });
  });
  router.post("/api/v1/admin/discord-webhooks", requireAdmin, (req, res) => {
    const raw = String(req.body?.webhooks_input || req.body?.url || "").trim();
    if (!raw) {
      res.status(400).json({ error: "Vui l\xF2ng nh\u1EADp \xEDt nh\u1EA5t m\u1ED9t Discord Webhook URL ho\u1EB7c n\u1ED9i dung file JSON danh s\xE1ch webhook." });
      return;
    }
    let parsed;
    try {
      parsed = parseDiscordWebhooksInput(raw);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : "Danh s\xE1ch Discord Webhook kh\xF4ng h\u1EE3p l\u1EC7." });
      return;
    }
    if (parsed.length === 0) {
      res.status(400).json({ error: "Kh\xF4ng t\xECm th\u1EA5y Discord Webhook URL h\u1EE3p l\u1EC7 n\xE0o trong d\u1EEF li\u1EC7u \u0111\u1EA7u v\xE0o." });
      return;
    }
    const result = addWebhooksToPool(db, parsed);
    const providerId = ensureDiscordStorageProviderRow(db);
    writeAuditLog(db, {
      actorId: req.authUser.id,
      actorEmail: req.authUser.email,
      action: "admin.discord_webhooks_add",
      resourceType: "discord_webhooks",
      resourceId: providerId,
      requestId: req.requestId,
      ipAddress: req.ip,
      statusCode: 201,
      detail: `Added ${result.added} webhook(s), total=${result.total}`
    });
    res.status(201).json({
      added: result.added,
      total: result.total,
      provider_id: providerId,
      webhooks: result.webhooks
    });
  });
  router.patch("/api/v1/admin/discord-webhooks/:id", requireAdmin, (req, res) => {
    const id = String(req.params.id);
    const list = loadStoredDiscordWebhooks(db);
    const idx = list.findIndex((w) => w.id === id);
    if (idx === -1) {
      res.status(404).json({ error: "Kh\xF4ng t\xECm th\u1EA5y Discord Webhook." });
      return;
    }
    if (typeof req.body?.enabled === "boolean") {
      list[idx].enabled = req.body.enabled;
    }
    if (typeof req.body?.label === "string" && req.body.label.trim()) {
      list[idx].label = req.body.label.trim().slice(0, 60);
    }
    list[idx].updated_at = (/* @__PURE__ */ new Date()).toISOString();
    saveStoredDiscordWebhooks(db, list);
    writeAuditLog(db, {
      actorId: req.authUser.id,
      actorEmail: req.authUser.email,
      action: "admin.discord_webhook_update",
      resourceType: "discord_webhooks",
      resourceId: id,
      requestId: req.requestId,
      ipAddress: req.ip,
      statusCode: 200,
      detail: `${list[idx].label} (enabled=${list[idx].enabled})`
    });
    res.json({ webhooks: toMaskedWebhooks(list) });
  });
  router.delete("/api/v1/admin/discord-webhooks/:id", requireAdmin, (req, res) => {
    const id = String(req.params.id);
    const list = loadStoredDiscordWebhooks(db);
    const next = list.filter((w) => w.id !== id);
    if (next.length === list.length) {
      res.status(404).json({ error: "Kh\xF4ng t\xECm th\u1EA5y Discord Webhook." });
      return;
    }
    saveStoredDiscordWebhooks(db, next);
    writeAuditLog(db, {
      actorId: req.authUser.id,
      actorEmail: req.authUser.email,
      action: "admin.discord_webhook_delete",
      resourceType: "discord_webhooks",
      resourceId: id,
      requestId: req.requestId,
      ipAddress: req.ip,
      statusCode: 200,
      detail: `Removed webhook ${id}, remaining=${next.length}`
    });
    res.json({ webhooks: toMaskedWebhooks(next) });
  });
  router.delete("/api/v1/admin/discord-webhooks", requireAdmin, (req, res) => {
    const prevCount = loadStoredDiscordWebhooks(db).length;
    saveStoredDiscordWebhooks(db, []);
    const currentDefault = db.prepare("SELECT id, provider_type FROM storage_providers WHERE is_default = 1 LIMIT 1").get();
    if (currentDefault?.provider_type === "discord_webhook") {
      const now = (/* @__PURE__ */ new Date()).toISOString();
      db.prepare("UPDATE storage_providers SET is_default = 0").run();
      db.prepare("UPDATE storage_providers SET is_default = 1, updated_at = ? WHERE id = 'local-default'").run(now);
    }
    writeAuditLog(db, {
      actorId: req.authUser.id,
      actorEmail: req.authUser.email,
      action: "admin.discord_webhooks_clear",
      resourceType: "discord_webhooks",
      requestId: req.requestId,
      ipAddress: req.ip,
      statusCode: 200,
      detail: `Cleared ${prevCount} webhook(s) from pool`
    });
    res.json({ cleared: prevCount, webhooks: [] });
  });
  router.post("/api/v1/admin/discord-webhooks/test", requireAdmin, async (req, res) => {
    const result = await testDiscordPoolHealth(db);
    const providerId = ensureDiscordStorageProviderRow(db);
    db.prepare("UPDATE storage_providers SET status = ?, last_error = ?, last_latency_ms = ?, updated_at = ? WHERE id = ?").run(
      result.health.healthy ? "healthy" : "error",
      result.health.healthy ? null : result.health.message,
      result.health.latencyMs,
      (/* @__PURE__ */ new Date()).toISOString(),
      providerId
    );
    writeAuditLog(db, {
      actorId: req.authUser.id,
      actorEmail: req.authUser.email,
      action: "admin.discord_webhooks_test",
      resourceType: "discord_webhooks",
      resourceId: providerId,
      requestId: req.requestId,
      ipAddress: req.ip,
      statusCode: 200,
      detail: result.health.message
    });
    res.json(result);
  });
  router.post("/api/v1/admin/discord-infra/verify", requireAdmin, async (req, res) => {
    const token = String(req.body?.token || "").trim();
    const guildId = req.body?.guild_id ? String(req.body.guild_id).trim() : void 0;
    const proxyUrl = req.body?.proxy_url ? String(req.body.proxy_url).trim() : void 0;
    if (!token) {
      res.status(400).json({ error: "Vui l\xF2ng nh\u1EADp Discord Authorization Token." });
      return;
    }
    const result = await verifyDiscordInfraToken(token, guildId, proxyUrl);
    if (!result.valid) {
      res.status(400).json({ error: result.error || "Token kh\xF4ng h\u1EE3p l\u1EC7.", user: result.user });
      return;
    }
    res.json(result);
  });
  router.post("/api/v1/admin/discord-infra/start", requireAdmin, (req, res) => {
    const token = String(req.body?.token || "").trim();
    const proxyUrl = req.body?.proxy_url ? String(req.body.proxy_url).trim() : void 0;
    if (!token) {
      res.status(400).json({ error: "Vui l\xF2ng nh\u1EADp Discord Authorization Token." });
      return;
    }
    const mode = req.body?.mode === "create_guilds" ? "create_guilds" : "existing_guild";
    const guildId = req.body?.guild_id ? String(req.body.guild_id).trim() : void 0;
    if (mode === "existing_guild" && !guildId) {
      res.status(400).json({ error: "Vui l\xF2ng nh\u1EADp Guild ID (Server ID) ho\u1EB7c ch\u1ECDn ch\u1EBF \u0111\u1ED9 T\u1EF1 t\u1EA1o server m\u1EDBi." });
      return;
    }
    const numServers = Number(req.body?.num_servers ?? 1);
    const channelsPerServer = Number(req.body?.channels_per_server ?? 10);
    const webhooksPerChannel = Number(req.body?.webhooks_per_channel ?? 5);
    const timeoutSec = Number(req.body?.timeout_sec ?? 3);
    const useCategory = req.body?.use_category !== false;
    const autoImportToPool = req.body?.auto_import_to_pool !== false;
    if (!Number.isFinite(channelsPerServer) || channelsPerServer < 1 || channelsPerServer > 500) {
      res.status(400).json({ error: "S\u1ED1 k\xEAnh m\u1ED7i server ph\u1EA3i t\u1EEB 1 \u0111\u1EBFn 500." });
      return;
    }
    if (!Number.isFinite(webhooksPerChannel) || webhooksPerChannel < 1 || webhooksPerChannel > 15) {
      res.status(400).json({ error: "S\u1ED1 webhook m\u1ED7i k\xEAnh ph\u1EA3i t\u1EEB 1 \u0111\u1EBFn 15." });
      return;
    }
    if (mode === "create_guilds" && (!Number.isFinite(numServers) || numServers < 1 || numServers > 10)) {
      res.status(400).json({ error: "S\u1ED1 server t\u1EA1o m\u1EDBi ph\u1EA3i t\u1EEB 1 \u0111\u1EBFn 10." });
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
          proxyUrl
        },
        (webhooks) => {
          if (!autoImportToPool || webhooks.length === 0) return 0;
          const parsed = parseDiscordWebhooksInput(webhooks.map((w) => w.url).join("\n"));
          if (parsed.length === 0) return 0;
          const added = addWebhooksToPool(db, parsed);
          ensureDiscordStorageProviderRow(db);
          return added.added;
        }
      );
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : "C\u1EA5u h\xECnh kh\xF4ng h\u1EE3p l\u1EC7." });
      return;
    }
    writeAuditLog(db, {
      actorId: req.authUser.id,
      actorEmail: req.authUser.email,
      action: "admin.discord_infra_start",
      resourceType: "discord_infra",
      resourceId: job.id,
      requestId: req.requestId,
      ipAddress: req.ip,
      statusCode: 201,
      detail: `mode=${mode}, plan=${job.plan.num_servers}x${job.plan.channels_per_server}x${job.plan.webhooks_per_channel}`
    });
    res.status(201).json({ job });
  });
  router.get("/api/v1/admin/discord-infra/jobs", requireAdmin, (_req, res) => {
    res.json({ jobs: listInfraBuildJobs() });
  });
  router.get("/api/v1/admin/discord-infra/jobs/:id", requireAdmin, (req, res) => {
    const job = getInfraBuildJob(String(req.params.id));
    if (!job) {
      res.status(404).json({ error: "Kh\xF4ng t\xECm th\u1EA5y ti\u1EBFn tr\xECnh Discord Infra Builder." });
      return;
    }
    res.json({ job });
  });
  router.post("/api/v1/admin/discord-infra/jobs/:id/cancel", requireAdmin, (req, res) => {
    const job = cancelInfraBuildJob(String(req.params.id));
    if (!job) {
      res.status(404).json({ error: "Kh\xF4ng t\xECm th\u1EA5y ti\u1EBFn tr\xECnh Discord Infra Builder." });
      return;
    }
    writeAuditLog(db, {
      actorId: req.authUser.id,
      actorEmail: req.authUser.email,
      action: "admin.discord_infra_cancel",
      resourceType: "discord_infra",
      resourceId: job.id,
      requestId: req.requestId,
      ipAddress: req.ip,
      statusCode: 200,
      detail: `Cancelled job ${job.id}`
    });
    res.json({ job });
  });
  router.get("/api/v1/admin/discord-infra/jobs/:id/export", requireAdmin, (req, res) => {
    const data = exportInfraBuildJobJson(String(req.params.id));
    if (!data) {
      res.status(404).json({ error: "Kh\xF4ng t\xECm th\u1EA5y ti\u1EBFn tr\xECnh \u0111\u1EC3 xu\u1EA5t JSON." });
      return;
    }
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="discord_infra_${String(req.params.id)}.json"`);
    res.send(JSON.stringify(data, null, 2));
  });
  router.get("/api/v1/user/storage-settings", requireAuth, (req, res) => {
    const userId = req.authUser.id;
    const webhooks = loadUserWebhooks(db, userId);
    const hasPersonal = hasActiveUserWebhooks(db, userId);
    const useSharedPool = getUserUseSharedPool(db, userId);
    const sharedPoolStats = getSharedPoolDailyStats(db);
    const fallbackProvider = db.prepare("SELECT id, name, provider_type, status FROM storage_providers WHERE accept_uploads = 1 LIMIT 1").get();
    const poolLimits = getSharedPoolMemberLimits(db);
    const memberUsedBytesToday = getMemberSharedPoolDailyBytes(db, userId);
    const isAdmin = req.authUser.role === "admin";
    res.json({
      is_admin: isAdmin,
      direct_upload_enabled: true,
      use_shared_pool: useSharedPool,
      has_personal_webhooks: hasPersonal,
      shared_pool: sharedPoolStats,
      member_pool_limits: {
        ...poolLimits,
        used_bytes_today: memberUsedBytesToday,
        remaining_bytes_today: poolLimits.member_daily_bytes > 0 ? Math.max(0, poolLimits.member_daily_bytes - memberUsedBytesToday) : null,
        unlimited: isAdmin || poolLimits.member_daily_bytes === 0
      },
      fallback_ready: Boolean(fallbackProvider),
      fallback_provider_name: fallbackProvider?.name || null,
      webhooks: toMaskedUserWebhooks(webhooks)
    });
  });
  router.patch("/api/v1/user/storage-settings", requireAuth, (req, res) => {
    const userId = req.authUser.id;
    const { use_shared_pool } = req.body || {};
    if (typeof use_shared_pool !== "boolean") {
      res.status(400).json({ error: "Gi\xE1 tr\u1ECB use_shared_pool ph\u1EA3i l\xE0 boolean." });
      return;
    }
    setUserUseSharedPool(db, userId, use_shared_pool);
    writeAuditLog(db, {
      actorId: userId,
      actorEmail: req.authUser.email,
      action: "user.storage_prefs_update",
      resourceType: "user_storage_prefs",
      resourceId: userId,
      requestId: req.requestId,
      ipAddress: req.ip,
      statusCode: 200,
      detail: `use_shared_pool=${use_shared_pool}`
    });
    res.json({
      use_shared_pool,
      has_personal_webhooks: hasActiveUserWebhooks(db, userId),
      shared_pool: getSharedPoolDailyStats(db)
    });
  });
  router.post("/api/v1/user/webhooks", requireAuth, (req, res) => {
    const userId = req.authUser.id;
    const { url, label } = req.body || {};
    if (typeof url !== "string" || !url.trim()) {
      res.status(400).json({ error: "Vui l\xF2ng nh\u1EADp URL Discord Webhook." });
      return;
    }
    try {
      const created = addUserWebhook(db, userId, url, typeof label === "string" ? label : void 0);
      const all = toMaskedUserWebhooks(loadUserWebhooks(db, userId));
      writeAuditLog(db, {
        actorId: userId,
        actorEmail: req.authUser.email,
        action: "user.webhook_add",
        resourceType: "user_webhooks",
        resourceId: created.id,
        requestId: req.requestId,
        ipAddress: req.ip,
        statusCode: 201,
        detail: `Added personal webhook ${created.label} (${created.webhook_id})`
      });
      res.status(201).json({
        webhook: created,
        webhooks: all,
        has_personal_webhooks: hasActiveUserWebhooks(db, userId)
      });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : "URL Discord Webhook kh\xF4ng h\u1EE3p l\u1EC7."
      });
    }
  });
  router.post("/api/v1/user/webhooks/:id/test", requireAuth, async (req, res) => {
    const userId = req.authUser.id;
    const id = String(req.params.id);
    const owned = loadUserWebhooks(db, userId).some((w) => w.id === id);
    if (!owned) {
      res.status(404).json({ error: "Kh\xF4ng t\xECm th\u1EA5y k\xEAnh l\u01B0u tr\u1EEF c\xE1 nh\xE2n." });
      return;
    }
    try {
      const result = await testUserWebhook(db, userId, id);
      res.json(result);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : "Ki\u1EC3m tra webhook th\u1EA5t b\u1EA1i."
      });
    }
  });
  router.delete("/api/v1/user/webhooks/:id", requireAuth, (req, res) => {
    const userId = req.authUser.id;
    const id = String(req.params.id);
    const deleted = deleteUserWebhook(db, userId, id);
    if (!deleted) {
      res.status(404).json({ error: "Kh\xF4ng t\xECm th\u1EA5y k\xEAnh l\u01B0u tr\u1EEF c\xE1 nh\xE2n." });
      return;
    }
    db.prepare("DELETE FROM user_direct_upload WHERE user_id = ? AND webhook_db_id = ?").run(userId, id);
    const all = toMaskedUserWebhooks(loadUserWebhooks(db, userId));
    writeAuditLog(db, {
      actorId: userId,
      actorEmail: req.authUser.email,
      action: "user.webhook_delete",
      resourceType: "user_webhooks",
      resourceId: id,
      requestId: req.requestId,
      ipAddress: req.ip,
      statusCode: 200,
      detail: `Deleted personal webhook ${id}`
    });
    res.json({
      deleted: true,
      webhooks: all,
      has_personal_webhooks: hasActiveUserWebhooks(db, userId)
    });
  });
  return router;
}

// server.ts
var PORT = Number(process.env.PORT || 3e3);
var isProduction = process.env.NODE_ENV === "production";
async function startServer() {
  const db = getDb();
  awardTopReferrersVip(db);
  setInterval(() => awardTopReferrersVip(db), 24 * 60 * 60 * 1e3);
  reconcileUrlImportJobsOnBoot(db);
  const app = express2();
  app.set("trust proxy", 1);
  app.use(express2.json({ limit: "10mb" }));
  app.use(createApiRouter());
  if (!isProduction) {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa"
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path6.resolve(process.cwd(), "dist");
    app.use(express2.static(distDir, { index: false }));
    app.use((req, res, next) => {
      if (req.path.startsWith("/api/") || req.path.startsWith("/files/")) {
        next();
        return;
      }
      const indexHtml = path6.join(distDir, "index.html");
      if (fs5.existsSync(indexHtml)) {
        res.sendFile(indexHtml);
      } else {
        res.status(404).send("Build output not found. Run npm run build first.");
      }
    });
  }
  const server = app.listen(PORT, "0.0.0.0", () => {
    console.log(`DisCloud server listening on http://0.0.0.0:${PORT}`);
  });
  server.requestTimeout = 3e5;
  server.headersTimeout = 6e4;
}
startServer().catch((err) => {
  console.error("Failed to start DisCloud server:", err);
  process.exit(1);
});
