/**
 * Per-device transfer tuning — inspired by DisCloud.cc's "chunk size + parallel
 * streams" dial. Deliberately NOT synced to the server: a phone on mobile data
 * and a desktop on fiber want different numbers, so each device remembers its
 * own choice in localStorage. The admin's own concurrency cap (returned by
 * /api/v1/user/storage-settings as member_pool_limits.member_max_concurrency,
 * or the admin's own admin_max_concurrency) is always the hard ceiling —
 * callers must clamp against it; this module only stores the user's preference.
 */

const STORAGE_KEY = 'pc_device_transfer_prefs';

export const BLOCK_SIZE_OPTIONS_MB = [1, 10, 20] as const;
export const PARALLEL_STREAM_OPTIONS = [1, 5, 10, 15, 20] as const;

export interface DeviceTransferPrefs {
  blockSizeMb: (typeof BLOCK_SIZE_OPTIONS_MB)[number];
  maxParallelStreams: (typeof PARALLEL_STREAM_OPTIONS)[number];
}

const DEFAULT_PREFS: DeviceTransferPrefs = {
  blockSizeMb: 10,
  maxParallelStreams: 10,
};

export function getDeviceTransferPrefs(): DeviceTransferPrefs {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_PREFS;
    const parsed = JSON.parse(raw) as Partial<DeviceTransferPrefs>;
    const blockSizeMb = BLOCK_SIZE_OPTIONS_MB.includes(parsed.blockSizeMb as never)
      ? (parsed.blockSizeMb as DeviceTransferPrefs['blockSizeMb'])
      : DEFAULT_PREFS.blockSizeMb;
    const maxParallelStreams = PARALLEL_STREAM_OPTIONS.includes(parsed.maxParallelStreams as never)
      ? (parsed.maxParallelStreams as DeviceTransferPrefs['maxParallelStreams'])
      : DEFAULT_PREFS.maxParallelStreams;
    return { blockSizeMb, maxParallelStreams };
  } catch {
    return DEFAULT_PREFS;
  }
}

export function setDeviceTransferPrefs(prefs: DeviceTransferPrefs): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    /* ignore (private browsing, storage full, etc.) */
  }
}

/** Chunk size in bytes for the direct-upload path, minus the AES-GCM 28-byte
 * (12-byte nonce + 16-byte auth tag) overhead per chunk that the existing
 * hardcoded 10*1024*1024-28 already accounted for. */
export function deviceBlockSizeBytes(): number {
  return getDeviceTransferPrefs().blockSizeMb * 1024 * 1024 - 28;
}

/** Clamp the device's preferred stream count down to whatever the server/admin allows. */
export function clampToServerConcurrency(serverMax: number): number {
  const wanted = getDeviceTransferPrefs().maxParallelStreams;
  return Math.max(1, Math.min(wanted, Math.max(1, serverMax)));
}
