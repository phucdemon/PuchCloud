// Generates small WebP thumbnails for image files so the Drive grid doesn't have to
// download full-resolution originals just to show a preview tile. Every failure path
// here returns null rather than throwing — callers must fall back to serving the
// original file bytes, so a missing/incompatible native image library (sharp) or a
// corrupt/unsupported source image never breaks previews, it just makes them heavier.

const THUMB_MAX_DIM = 480;
// Thumbnailing a huge source file costs real CPU/RAM for little benefit (the original
// request for something this big is almost certainly the user opening the full file,
// not a grid tile), so above this size we just skip generation and serve the original.
const THUMB_MAX_SOURCE_BYTES = 40 * 1024 * 1024;
const THUMB_CACHE_MAX_ENTRIES = 500;

const THUMBNAILABLE_MIME = /^image\/(jpeg|pjpeg|png|gif|webp|bmp|tiff|avif|heic|heif)$/i;

export function isThumbnailableImage(mimeType: string | null | undefined): boolean {
  return THUMBNAILABLE_MIME.test(mimeType || '');
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type SharpFactory = (input: Buffer, opts?: Record<string, unknown>) => any;
let sharpPromise: Promise<SharpFactory | null> | null = null;
function loadSharp(): Promise<SharpFactory | null> {
  if (!sharpPromise) {
    sharpPromise = import('sharp')
      .then((m) => ((m as { default?: SharpFactory }).default || (m as unknown as SharpFactory)))
      .catch(() => null);
  }
  return sharpPromise;
}

// Simple insertion-ordered Map used as an LRU: re-inserting a key on access moves it
// to the end, and eviction always removes the oldest (first) entry.
const thumbCache = new Map<string, Buffer>();

function cacheGet(key: string): Buffer | undefined {
  const hit = thumbCache.get(key);
  if (hit) {
    thumbCache.delete(key);
    thumbCache.set(key, hit);
  }
  return hit;
}

function cacheSet(key: string, buf: Buffer): void {
  thumbCache.delete(key);
  thumbCache.set(key, buf);
  while (thumbCache.size > THUMB_CACHE_MAX_ENTRIES) {
    const oldest = thumbCache.keys().next().value;
    if (oldest === undefined) break;
    thumbCache.delete(oldest);
  }
}

/** Invalidate a cached thumbnail, e.g. after a file's content changes (new version). */
export function invalidateImageThumbnailCache(cacheKey: string): void {
  thumbCache.delete(cacheKey);
}

/**
 * Returns a resized WebP thumbnail for an image, generating and caching it (in
 * memory) on first request. `readSourceBytes` is only invoked on a cache miss, so a
 * cache hit never touches storage. Returns null whenever thumbnailing isn't possible
 * or safe for this input — the caller should serve the original file instead.
 */
export async function getOrGenerateImageThumbnail(
  cacheKey: string,
  mimeType: string,
  sizeBytes: number,
  readSourceBytes: () => Promise<Buffer>
): Promise<Buffer | null> {
  if (!isThumbnailableImage(mimeType)) return null;
  if (sizeBytes <= 0 || sizeBytes > THUMB_MAX_SOURCE_BYTES) return null;

  const cached = cacheGet(cacheKey);
  if (cached) return cached;

  const sharp = await loadSharp();
  if (!sharp) return null;

  try {
    const source = await readSourceBytes();
    const webp = await sharp(source, { failOn: 'none', limitInputPixels: 268_402_689 })
      .rotate() // respect EXIF orientation before resizing
      .resize({ width: THUMB_MAX_DIM, height: THUMB_MAX_DIM, fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 72 })
      .toBuffer();
    cacheSet(cacheKey, webp);
    return webp;
  } catch {
    return null;
  }
}
