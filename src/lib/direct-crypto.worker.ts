import { Sha256Stream, hex } from './sha256-stream';

self.onmessage = async (event: MessageEvent) => {
  const { reqId, type, file, key, objectKey, index } = event.data || {};
  try {
    if (type === 'hash') {
      const hash = new Sha256Stream();
      for (let pos = 0; pos < file.size; pos += 4 * 1024 * 1024) {
        hash.update(new Uint8Array(await file.slice(pos, pos + 4 * 1024 * 1024).arrayBuffer()));
      }
      self.postMessage({ reqId, sha256: hash.digest() });
      return;
    }
    const bytes = await file.arrayBuffer();
    const sha256 = hex(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)));
    const keyBytes = Uint8Array.from(atob(key), (c) => c.charCodeAt(0));
    const aes = await crypto.subtle.importKey('raw', keyBytes, { name: 'AES-GCM' }, false, ['encrypt']);
    keyBytes.fill(0);
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const encrypted = await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv, additionalData: new TextEncoder().encode(`${objectKey}:${index}`), tagLength: 128 },
      aes,
      bytes
    );
    const blob = new Blob([iv, encrypted], { type: 'application/octet-stream' });
    self.postMessage({ reqId, sha256, blob });
  } catch {
    self.postMessage({ reqId, error: 'Không thể mã hóa hoặc tính SHA-256 trong trình duyệt.' });
  }
};
