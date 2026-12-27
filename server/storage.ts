import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { STORAGE_ROOT } from './db.ts';
import {
  decryptServerBytes,
  encryptServerBytes,
  signFileAccessUrl,
} from './crypto.ts';
import { LruChunkCache, safeResolvePath, validateExternalUrl } from './range.ts';

export interface StorageHealth {
  healthy: boolean;
  latencyMs: number;
  message: string;
  providerType: string;
}

export interface StorageObjectMetadata {
  objectKey: string;
  sizeBytes: number;
  checksum: string;
  encryptionMode: string;
  exists: boolean;
}

export interface StorageAdapter {
  readonly providerId: string;
  readonly providerType: string;
  upload(objectKey: string, data: Buffer, opts?: { encrypt?: boolean; aad?: string }): Promise<{ sizeBytes: number; checksum: string }>;
  download(objectKey: string, opts?: { encrypted?: boolean; aad?: string }): Promise<Buffer>;
  readRange(
    objectKey: string,
    start: number,
    end: number,
    opts?: { encrypted?: boolean; aad?: string; chunkMeta?: ChunkRecord[]; chunkSize?: number }
  ): Promise<Buffer>;
  delete(objectKey: string): Promise<void>;
  exists(objectKey: string): Promise<boolean>;
  getMetadata(objectKey: string): Promise<StorageObjectMetadata>;
  getHealth(): Promise<StorageHealth>;
  verifyIntegrity(objectKey: string, expectedSha256: string, opts?: { encrypted?: boolean; aad?: string }): Promise<boolean>;
  createSignedUrl(fileId: string, versionId: string, filename: string, ttlSeconds: number, baseUrl: string): string;
}

export interface ChunkRecord {
  chunk_index: number;
  object_key: string;
  original_size: number;
  encrypted_size: number;
  checksum: string;
  external_url?: string | null;
}

export const streamChunkCache = new LruChunkCache(
  Number(process.env.CACHE_MAX_BYTES || 64 * 1024 * 1024)
);

/**
 * Local Disk Storage Provider — works out-of-the-box with zero external accounts.
 * Never uses user-supplied filenames as object keys (UUID object keys only).
 */
export class LocalStorageAdapter implements StorageAdapter {
  public readonly providerId: string;
  public readonly providerType = 'local';
  private readonly baseDir: string;

  constructor(providerId: string, baseDir?: string) {
    this.providerId = providerId;
    this.baseDir = path.resolve(baseDir || path.join(STORAGE_ROOT, providerId));
    fs.mkdirSync(this.baseDir, { recursive: true });
  }

  private resolveKey(objectKey: string): string {
    return safeResolvePath(this.baseDir, objectKey);
  }

  public async upload(
    objectKey: string,
    data: Buffer,
    opts?: { encrypt?: boolean; aad?: string }
  ): Promise<{ sizeBytes: number; checksum: string }> {
    const targetPath = this.resolveKey(objectKey);
    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
    const checksum = crypto.createHash('sha256').update(data).digest('hex');
    const payload = opts?.encrypt ? encryptServerBytes(data, opts.aad) : data;
    const tmpPath = `${targetPath}.tmp.${crypto.randomBytes(6).toString('hex')}`;
    await fs.promises.writeFile(tmpPath, payload);
    await fs.promises.rename(tmpPath, targetPath);
    return { sizeBytes: data.length, checksum };
  }

  public async download(objectKey: string, opts?: { encrypted?: boolean; aad?: string }): Promise<Buffer> {
    const targetPath = this.resolveKey(objectKey);
    const raw = await fs.promises.readFile(targetPath);
    return opts?.encrypted ? decryptServerBytes(raw, opts.aad) : raw;
  }

  /**
   * Streams only the requested byte range chunk-by-chunk with bounded RAM and AbortSignal support.
   */
  public async streamRange(
    objectKey: string,
    start: number,
    end: number,
    onChunk: (slice: Buffer) => Promise<void> | void,
    opts?: { encrypted?: boolean; aad?: string; chunkMeta?: ChunkRecord[]; chunkSize?: number; signal?: AbortSignal }
  ): Promise<number> {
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
          const raw = await fs.promises.readFile(this.resolveKey(chunk.object_key));
          return opts.encrypted ? decryptServerBytes(raw, `${objectKey}:${idx}`) : raw;
        });
        if (opts.signal?.aborted) break;

        // Background prefetch next chunk within bounded LRU cache
        const nextChunk = chunkMap.get(idx + 1);
        if (nextChunk) {
          const nextKey = `${this.providerId}:${objectKey}:c${idx + 1}`;
          void streamChunkCache.getOrLoad(nextKey, async () => {
            const rawNext = await fs.promises.readFile(this.resolveKey(nextChunk.object_key));
            return opts.encrypted ? decryptServerBytes(rawNext, `${objectKey}:${idx + 1}`) : rawNext;
          }).catch(() => {});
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
        const raw = await fs.promises.readFile(targetPath);
        return decryptServerBytes(raw, opts.aad);
      });
      const slice = plain.subarray(start, end + 1);
      await onChunk(slice);
      return slice.length;
    }

    // Stream unencrypted file directly from disk in 256 KiB chunks (supports >2 GiB files safely)
    const rs = fs.createReadStream(targetPath, { start, end, highWaterMark: 256 * 1024 });
    const onAbort = () => rs.destroy();
    opts?.signal?.addEventListener('abort', onAbort, { once: true });
    try {
      for await (const rawChunk of rs) {
        if (opts?.signal?.aborted) break;
        const bufChunk = Buffer.isBuffer(rawChunk) ? rawChunk : Buffer.from(rawChunk);
        await onChunk(bufChunk);
        totalSent += bufChunk.length;
      }
    } finally {
      opts?.signal?.removeEventListener('abort', onAbort);
    }
    return totalSent;
  }

  /**
   * Reads a byte range into a single Buffer (for small ranges and ZIP building).
   */
  public async readRange(
    objectKey: string,
    start: number,
    end: number,
    opts?: { encrypted?: boolean; aad?: string; chunkMeta?: ChunkRecord[]; chunkSize?: number }
  ): Promise<Buffer> {
    const slices: Buffer[] = [];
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

  public async delete(objectKey: string): Promise<void> {
    const targetPath = this.resolveKey(objectKey);
    streamChunkCache.deletePrefix(`${this.providerId}:${objectKey}`);
    try {
      await fs.promises.unlink(targetPath);
    } catch (err: unknown) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
        throw err;
      }
    }
  }

  public async exists(objectKey: string): Promise<boolean> {
    try {
      await fs.promises.access(this.resolveKey(objectKey));
      return true;
    } catch {
      return false;
    }
  }

  public async getMetadata(objectKey: string): Promise<StorageObjectMetadata> {
    const targetPath = this.resolveKey(objectKey);
    try {
      const stat = await fs.promises.stat(targetPath);
      const buf = await fs.promises.readFile(targetPath);
      return {
        objectKey,
        sizeBytes: stat.size,
        checksum: crypto.createHash('sha256').update(buf).digest('hex'),
        encryptionMode: 'none',
        exists: true,
      };
    } catch {
      return {
        objectKey,
        sizeBytes: 0,
        checksum: '',
        encryptionMode: 'none',
        exists: false,
      };
    }
  }

  public async getHealth(): Promise<StorageHealth> {
    const t0 = performance.now();
    try {
      await fs.promises.mkdir(this.baseDir, { recursive: true });
      const probe = path.join(this.baseDir, `.health_${crypto.randomBytes(4).toString('hex')}`);
      await fs.promises.writeFile(probe, 'ok');
      await fs.promises.unlink(probe);
      return {
        healthy: true,
        latencyMs: Number((performance.now() - t0).toFixed(2)),
        message: 'Local storage read/write OK',
        providerType: this.providerType,
      };
    } catch (err: unknown) {
      return {
        healthy: false,
        latencyMs: Number((performance.now() - t0).toFixed(2)),
        message: err instanceof Error ? err.message : 'Local storage inaccessible',
        providerType: this.providerType,
      };
    }
  }

  public async verifyIntegrity(
    objectKey: string,
    expectedSha256: string,
    opts?: { encrypted?: boolean; aad?: string }
  ): Promise<boolean> {
    const data = await this.download(objectKey, opts);
    const actual = crypto.createHash('sha256').update(data).digest('hex');
    return actual === expectedSha256;
  }

  public createSignedUrl(
    fileId: string,
    versionId: string,
    filename: string,
    ttlSeconds: number,
    baseUrl: string
  ): string {
    const exp = Math.floor(Date.now() / 1000) + ttlSeconds;
    const sig = signFileAccessUrl(fileId, versionId, exp);
    const encodedName = encodeURIComponent(filename);
    return `${baseUrl.replace(/\/$/, '')}/files/${fileId}/${versionId}/${encodedName}?exp=${exp}&sig=${sig}`;
  }
}

export function getStorageAdapterForProvider(db: DatabaseSync, providerId: string): LocalStorageAdapter {
  const row = db
    .prepare('SELECT id, provider_type FROM storage_providers WHERE id = ?')
    .get(providerId) as { id: string; provider_type: string } | undefined;
  const resolvedId = row?.id || 'local-default';
  return new LocalStorageAdapter(resolvedId);
}

export async function testExternalEndpointHealth(endpoint: string): Promise<StorageHealth> {
  const t0 = performance.now();
  try {
    const parsed = validateExternalUrl(endpoint);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    try {
      const resp = await fetch(parsed.toString(), { method: 'HEAD', signal: controller.signal });
      return {
        healthy: resp.status < 500,
        latencyMs: Number((performance.now() - t0).toFixed(2)),
        message: `HTTP ${resp.status} reachable`,
        providerType: 's3',
      };
    } finally {
      clearTimeout(timer);
    }
  } catch (err: unknown) {
    return {
      healthy: false,
      latencyMs: Number((performance.now() - t0).toFixed(2)),
      message: err instanceof Error ? err.message : 'Endpoint unreachable',
      providerType: 's3',
    };
  }
}
