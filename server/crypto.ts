import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const PBKDF2_ITERATIONS = 200_000;
export const SALT_SIZE = 16;
export const NONCE_SIZE = 12;
export const TAG_SIZE = 16;
export const CRYPTO_OVERHEAD = NONCE_SIZE + TAG_SIZE;

function loadOrCreateMasterSecret(): string {
  if (process.env.APP_SECRET && process.env.APP_SECRET.trim().length >= 32) {
    return process.env.APP_SECRET.trim();
  }
  if (process.env.NODE_ENV === 'production') throw new Error('Set a strong APP_SECRET (at least 32 characters) in private environment variables.');
  const dataDir = path.resolve(process.env.DISCLOUD_DATA_DIR || path.join(process.cwd(), 'data'));
  const keyFile = path.join(dataDir, '.master_key');
  try {
    if (fs.existsSync(keyFile)) {
      const existing = fs.readFileSync(keyFile, 'utf8').trim();
      if (existing.length >= 32) {
        return existing;
      }
    }
    fs.mkdirSync(dataDir, { recursive: true });
    const generated = crypto.randomBytes(32).toString('hex');
    fs.writeFileSync(keyFile, generated, { mode: 0o600 });
    return generated;
  } catch {
    return crypto.randomBytes(32).toString('hex');
  }
}

// Persistent server master key (env APP_SECRET or auto-persisted data/.master_key)
const RUNTIME_SECRET = loadOrCreateMasterSecret();
const MASTER_KEY = crypto.createHash('sha256').update(RUNTIME_SECRET).digest();

/**
 * DisCloud-compatible CryptoEngine (v2, v3, v4.2).
 * Uses PBKDF2-SHA256 + AES-256-GCM with [nonce 12B][ciphertext][tag 16B] wire format.
 * Server-side encryption is distinct from end-to-end encryption.
 */
export class CryptoEngine {
  public readonly key: Buffer;

  constructor(password: string, salt: Buffer, iterations: number = PBKDF2_ITERATIONS) {
    if (!password) {
      throw new Error('Password is required for CryptoEngine');
    }
    this.key = crypto.pbkdf2Sync(Buffer.from(password, 'utf8'), salt, iterations, 32, 'sha256');
  }

  public keyVerifier(): string {
    return crypto
      .createHmac('sha256', this.key)
      .update('discloud-v3-key-verify')
      .digest('hex')
      .slice(0, 32);
  }

  public encrypt(plaintext: Buffer, aad?: Buffer): Buffer {
    const nonce = crypto.randomBytes(NONCE_SIZE);
    const cipher = crypto.createCipheriv('aes-256-gcm', this.key, nonce);
    if (aad && aad.length > 0) {
      cipher.setAAD(aad);
    }
    const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
    const tag = cipher.getAuthTag();
    return Buffer.concat([nonce, ciphertext, tag]);
  }

  public decrypt(encryptedData: Buffer, aad?: Buffer): Buffer {
    if (encryptedData.length < CRYPTO_OVERHEAD) {
      throw new Error('Encrypted chunk is truncated or corrupted');
    }
    const nonce = encryptedData.subarray(0, NONCE_SIZE);
    const tag = encryptedData.subarray(encryptedData.length - TAG_SIZE);
    const ciphertext = encryptedData.subarray(NONCE_SIZE, encryptedData.length - TAG_SIZE);
    try {
      const decipher = crypto.createDecipheriv('aes-256-gcm', this.key, nonce);
      if (aad && aad.length > 0) {
        decipher.setAAD(aad);
      }
      decipher.setAuthTag(tag);
      return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    } catch {
      throw new Error('Decryption failed: invalid key or tampered chunk');
    }
  }
}

/**
 * Encrypts a single buffer using the server master key with AES-256-GCM and AAD.
 */
export function encryptServerBytes(plaintext: Buffer, aadText?: string): Buffer {
  const nonce = crypto.randomBytes(NONCE_SIZE);
  const cipher = crypto.createCipheriv('aes-256-gcm', MASTER_KEY, nonce);
  if (aadText) {
    cipher.setAAD(Buffer.from(aadText, 'utf8'));
  }
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([nonce, ciphertext, tag]);
}

export function decryptServerBytes(encryptedData: Buffer, aadText?: string): Buffer {
  if (encryptedData.length < CRYPTO_OVERHEAD) {
    throw new Error('Encrypted data is truncated or corrupted');
  }
  const nonce = encryptedData.subarray(0, NONCE_SIZE);
  const tag = encryptedData.subarray(encryptedData.length - TAG_SIZE);
  const ciphertext = encryptedData.subarray(NONCE_SIZE, encryptedData.length - TAG_SIZE);
  const decipher = crypto.createDecipheriv('aes-256-gcm', MASTER_KEY, nonce);
  if (aadText) {
    decipher.setAAD(Buffer.from(aadText, 'utf8'));
  }
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
}

// A unique, domain-separated key per direct-upload object. Never expose MASTER_KEY or legacy password.
export function directObjectKey(objectKey: string): Buffer {
  return crypto.createHmac('sha256', MASTER_KEY).update('puchcloud-direct-v1:' + objectKey).digest();
}

export function decryptDirectChunk(encrypted: Buffer, objectKey: string, index: number): Buffer {
  if (encrypted.length < CRYPTO_OVERHEAD) throw new Error('Invalid direct chunk length');
  const decipher = crypto.createDecipheriv('aes-256-gcm', directObjectKey(objectKey), encrypted.subarray(0, NONCE_SIZE));
  decipher.setAAD(Buffer.from(`${objectKey}:${index}`, 'utf8'));
  decipher.setAuthTag(encrypted.subarray(-TAG_SIZE));
  return Buffer.concat([decipher.update(encrypted.subarray(NONCE_SIZE, -TAG_SIZE)), decipher.final()]);
}

export function encryptSecretString(plain: string): string {
  return encryptServerBytes(Buffer.from(plain, 'utf8'), 'discloud-secret').toString('base64');
}

export function decryptSecretString(encoded: string): string {
  return decryptServerBytes(Buffer.from(encoded, 'base64'), 'discloud-secret').toString('utf8');
}

/**
 * Password hashing using scrypt with 16-byte random salt and timing-safe comparison.
 */
export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64, { N: 16384, r: 8, p: 1 }).toString('hex');
  return `scrypt$${salt}$${hash}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const parts = stored.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') {
    return false;
  }
  const [, salt, expectedHex] = parts;
  const derived = crypto.scryptSync(password, salt, 64, { N: 16384, r: 8, p: 1 });
  const expected = Buffer.from(expectedHex, 'hex');
  if (derived.length !== expected.length) {
    return false;
  }
  return crypto.timingSafeEqual(derived, expected);
}

export function sha256Hex(data: Buffer | string): string {
  return crypto.createHash('sha256').update(data).digest('hex');
}

export function randomToken(bytes: number = 32): string {
  return crypto.randomBytes(bytes).toString('base64url');
}

export interface SessionPayload {
  sub: string;
  email: string;
  role: 'admin' | 'user';
  exp: number;
  iat: number;
}

export function signSessionToken(payload: Omit<SessionPayload, 'iat' | 'exp'>, ttlSeconds: number = 60 * 60 * 24 * 7): string {
  const now = Math.floor(Date.now() / 1000);
  const full: SessionPayload = {
    ...payload,
    iat: now,
    exp: now + ttlSeconds,
  };
  const headerB64 = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const bodyB64 = Buffer.from(JSON.stringify(full)).toString('base64url');
  const sig = crypto
    .createHmac('sha256', MASTER_KEY)
    .update(`${headerB64}.${bodyB64}`)
    .digest('base64url');
  return `${headerB64}.${bodyB64}.${sig}`;
}

export function verifySessionToken(token: string): SessionPayload | null {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [headerB64, bodyB64, sigB64] = parts;
  const expected = crypto
    .createHmac('sha256', MASTER_KEY)
    .update(`${headerB64}.${bodyB64}`)
    .digest();
  const actual = Buffer.from(sigB64, 'base64url');
  if (expected.length !== actual.length || !crypto.timingSafeEqual(expected, actual)) {
    return null;
  }
  try {
    const payload = JSON.parse(Buffer.from(bodyB64, 'base64url').toString('utf8')) as SessionPayload;
    if (!payload.sub || typeof payload.exp !== 'number') return null;
    if (Math.floor(Date.now() / 1000) > payload.exp) return null;
    return payload;
  } catch {
    return null;
  }
}

export function signFileAccessUrl(fileId: string, versionId: string, expiresAtEpochSec: number): string {
  const sig = crypto
    .createHmac('sha256', MASTER_KEY)
    .update(`file:${fileId}:${versionId}:${expiresAtEpochSec}`)
    .digest('base64url');
  return sig;
}

export function verifyFileAccessSignature(
  fileId: string,
  versionId: string,
  expiresAtEpochSec: number,
  sig: string
): boolean {
  if (!sig || Math.floor(Date.now() / 1000) > expiresAtEpochSec) {
    return false;
  }
  const expected = Buffer.from(signFileAccessUrl(fileId, versionId, expiresAtEpochSec), 'utf8');
  const actual = Buffer.from(sig, 'utf8');
  if (expected.length !== actual.length) return false;
  return crypto.timingSafeEqual(expected, actual);
}
