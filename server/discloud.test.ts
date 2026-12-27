import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import express from 'express';

import {
  CryptoEngine,
  hashPassword,
  verifyPassword,
  signSessionToken,
  verifySessionToken,
} from './crypto.ts';
import {
  buildZipBuffer,
  detectMimeType,
  LruChunkCache,
  parseRangeHeader,
  resolveStreamingRange,
  safeResolvePath,
  validateExternalUrl,
} from './range.ts';
import { parseDisCloudLegacyMetadata, verifyLegacyMetadataPassword } from './legacy.ts';
import {
  addWebhooksToPool,
  assertOfficialDiscordCdnUrl,
  maskDiscordWebhookUrl,
  parseDiscordWebhooksInput,
  saveStoredDiscordWebhooks,
  toMaskedWebhooks,
  validateDiscordPoolReadyForUpload,
  validateDiscordWebhookUrl,
} from './discord_storage.ts';
import { DatabaseSync } from 'node:sqlite';
import { initSchema } from './db.ts';
import { createApiRouter, reconcileUrlImportJobsOnBoot } from './api.ts';

test('CryptoEngine AES-256-GCM + AAD + PBKDF2 roundtrip and tamper detection', () => {
  const salt = crypto.randomBytes(16);
  const engine = new CryptoEngine('my-secret-pass-2026', salt, 10_000);
  const aad = Buffer.from('file123:0', 'utf8');
  const plain = Buffer.from('DisCloud chunk data verification payload');

  const enc = engine.encrypt(plain, aad);
  assert.deepEqual(engine.decrypt(enc, aad), plain);

  // Wrong AAD (chunk swap attack) must fail
  assert.throws(() => engine.decrypt(enc, Buffer.from('file123:1', 'utf8')));

  // Corrupted ciphertext byte must fail
  const tampered = Buffer.from(enc);
  tampered[tampered.length - 1] ^= 0xff;
  assert.throws(() => engine.decrypt(tampered, aad));

  // Wrong key must fail
  const wrong = new CryptoEngine('wrong-password', salt, 10_000);
  assert.notEqual(wrong.keyVerifier(), engine.keyVerifier());
  assert.throws(() => wrong.decrypt(enc, aad));
});

test('Password hashing (scrypt) and JWT session verification', () => {
  const hashed = hashPassword('AdminPass!2026');
  assert.equal(verifyPassword('AdminPass!2026', hashed), true);
  assert.equal(verifyPassword('WrongPass!2026', hashed), false);

  const token = signSessionToken({ sub: 'u1', email: 'a@b.com', role: 'admin' }, 60);
  const decoded = verifySessionToken(token);
  assert.equal(decoded?.sub, 'u1');
  assert.equal(decoded?.role, 'admin');
  assert.equal(verifySessionToken(token + 'tamper'), null);
});

test('HTTP Range parser handles 206 slices, suffix ranges, and invalid 416 ranges', () => {
  assert.deepEqual(parseRangeHeader('bytes=0-99', 1000), { start: 0, end: 99 });
  assert.deepEqual(parseRangeHeader('bytes=500-', 1000), { start: 500, end: 999 });
  assert.deepEqual(parseRangeHeader('bytes=-200', 1000), { start: 800, end: 999 });
  assert.deepEqual(parseRangeHeader('bytes=0-5000', 1000), { start: 0, end: 999 });
  assert.equal(parseRangeHeader('bytes=1000-1200', 1000), null);
  assert.equal(parseRangeHeader('bytes=300-100', 1000), null);
  assert.equal(parseRangeHeader('items=0-10', 1000), null);
});

test('LRU Chunk Cache bounds RAM and deduplicates single-flight concurrent requests', async () => {
  const cache = new LruChunkCache(1024 * 1024);
  let loads = 0;
  const loader = async () => {
    loads += 1;
    await new Promise((r) => setTimeout(r, 20));
    return Buffer.alloc(1024, 0xab);
  };
  const [a, b, c] = await Promise.all([
    cache.getOrLoad('chunk:0', loader),
    cache.getOrLoad('chunk:0', loader),
    cache.getOrLoad('chunk:0', loader),
  ]);
  assert.equal(loads, 1);
  assert.equal(a.length, 1024);
  assert.deepEqual(a, b);
  assert.deepEqual(b, c);
  assert.equal(cache.get('chunk:0')?.length, 1024);
});

test('SSRF and Path Traversal protections block unsafe targets', () => {
  assert.throws(() => validateExternalUrl('http://127.0.0.1:8080/internal'));
  assert.throws(() => validateExternalUrl('http://localhost/admin'));
  assert.throws(() => validateExternalUrl('http://169.254.169.254/latest/meta-data/'));
  assert.throws(() => validateExternalUrl('http://192.168.1.10/secret'));
  assert.throws(() => validateExternalUrl('file:///etc/passwd'));

  const ok = validateExternalUrl('https://cdn.discordapp.com/attachments/1/2/a.bin', ['cdn.discordapp.com']);
  assert.equal(ok.hostname, 'cdn.discordapp.com');

  const tmpBase = fs.mkdtempSync(path.join(os.tmpdir(), 'discloud-path-'));
  try {
    assert.throws(() => safeResolvePath(tmpBase, '..', 'etc', 'passwd'));
    const valid = safeResolvePath(tmpBase, 'obj', 'file1');
    assert.ok(valid.startsWith(tmpBase + path.sep));
  } finally {
    fs.rmSync(tmpBase, { recursive: true, force: true });
  }
});

test('MIME detection from magic bytes and ZIP archive builder', () => {
  const pngMagic = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
  assert.equal(detectMimeType(pngMagic, 'image.bin'), 'image/png');

  const zip = buildZipBuffer([
    { name: 'hello.txt', data: Buffer.from('hello discloud') },
    { name: 'sub/data.json', data: Buffer.from('{"ok":true}') },
  ]);
  assert.equal(zip.readUInt32LE(0), 0x04034b50);
  assert.ok(zip.length > 50);
});

test('DisCloud legacy v2/v3/v4.2 metadata parsing, password verification, and malformed rejection', () => {
  const salt = crypto.randomBytes(16);
  const cryptoEngine = new CryptoEngine('legacy-secret-pass', salt, 20_000);
  const validMeta = {
    version: 'discloud-4.2',
    file_id: 'deadbeef1234',
    original_filename: 'archive.mp4',
    original_size: 4096,
    original_hash_sha256: 'a'.repeat(64),
    chunk_size: 4096,
    total_chunks: 1,
    encryption: {
      algorithm: 'AES-256-GCM',
      use_aad: true,
      kdf: 'PBKDF2-SHA256',
      iterations: 20_000,
      salt: salt.toString('base64'),
      key_verifier: cryptoEngine.keyVerifier(),
    },
    chunks: [
      {
        index: 0,
        original_size: 4096,
        encrypted_size: 4124,
        attachment_url: 'https://cdn.discordapp.com/attachments/1/2/chunk.bin?ex=60000000',
      },
    ],
  };
  const parsed = parseDisCloudLegacyMetadata(validMeta);
  assert.equal(parsed.original_filename, 'archive.mp4');
  assert.equal(parsed.chunks[0].url_is_expired, true);
  assert.equal(verifyLegacyMetadataPassword(parsed, 'legacy-secret-pass'), true);
  assert.equal(verifyLegacyMetadataPassword(parsed, 'wrong-pass'), false);

  // Reject SSRF URL in legacy metadata
  assert.throws(() =>
    parseDisCloudLegacyMetadata({
      ...validMeta,
      chunks: [{ index: 0, attachment_url: 'http://127.0.0.1/evil' }],
    })
  );
  // Reject missing required fields
  assert.throws(() => parseDisCloudLegacyMetadata({ version: 'discloud-4.2' }));
});

test('End-to-end API integration: auth, resumable upload, 0-byte upload, range streaming, shares, API keys, trash/restore, and IDOR guard', async () => {
  const app = express();
  app.use(express.json({ limit: '5mb' }));
  app.use(createApiRouter());
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  assert.ok(addr && typeof addr !== 'string');
  const base = `http://127.0.0.1:${addr.port}`;

  try {
    // 1. Register user A and user B (isolated emails)
    const emailA = `usera_${Date.now()}@test.local`;
    const emailB = `userb_${Date.now()}@test.local`;

    const regA = await fetch(`${base}/api/v1/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: emailA, password: 'Password123!', display_name: 'User A' }),
    });
    assert.equal(regA.status, 201);
    const { access_token: tokenA } = (await regA.json()) as { access_token: string };

    const regB = await fetch(`${base}/api/v1/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: emailB, password: 'Password123!', display_name: 'User B' }),
    });
    assert.equal(regB.status, 201);
    const { access_token: tokenB } = (await regB.json()) as { access_token: string };

    // 2. Folder creation & self-move cycle guard
    const f1Res = await fetch(`${base}/api/v1/folders`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenA}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'ParentFolder' }),
    });
    assert.equal(f1Res.status, 201);
    const f1Id = ((await f1Res.json()) as { folder: { id: string } }).folder.id;

    const f2Res = await fetch(`${base}/api/v1/folders`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenA}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'ChildFolder', parent_folder_id: f1Id }),
    });
    assert.equal(f2Res.status, 201);
    const f2Id = ((await f2Res.json()) as { folder: { id: string } }).folder.id;

    // Moving ParentFolder into ChildFolder must be blocked (400)
    const cycleRes = await fetch(`${base}/api/v1/folders/${f1Id}`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${tokenA}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ parent_folder_id: f2Id }),
    });
    assert.equal(cycleRes.status, 400);

    // 3. Upload 0-byte file
    const zeroRes = await fetch(`${base}/api/v1/files`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenA}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ filename: 'empty.txt', content: '' }),
    });
    assert.equal(zeroRes.status, 201);
    const zeroData = (await zeroRes.json()) as { size: number; file_id: string };
    assert.equal(zeroData.size, 0);

    // 4. Resumable chunked encrypted upload (2 parts) + resume inspection + SHA-256 verification
    const part0 = Buffer.alloc(262_144, 0x41); // 256 KiB 'A'
    const part1 = Buffer.alloc(10_000, 0x42); // 10 KB 'B'
    const fullPayload = Buffer.concat([part0, part1]);
    const fullSha = crypto.createHash('sha256').update(fullPayload).digest('hex');

    const initUp = await fetch(`${base}/api/v1/uploads`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenA}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        filename: 'stream-video.mp4',
        total_size: fullPayload.length,
        chunk_size: 262_144,
        encrypt: true,
        visibility: 'private',
      }),
    });
    assert.equal(initUp.status, 201);
    const { upload_id } = (await initUp.json()) as { upload_id: string };

    // Upload part 0
    const p0Res = await fetch(`${base}/api/v1/uploads/${upload_id}/parts/0`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${tokenA}`, 'Content-Type': 'application/octet-stream' },
      body: part0,
    });
    assert.equal(p0Res.status, 200);

    // Inspect session to simulate resume after reconnect
    const inspectRes = await fetch(`${base}/api/v1/uploads/${upload_id}`, {
      headers: { Authorization: `Bearer ${tokenA}` },
    });
    const inspectData = (await inspectRes.json()) as { uploaded_parts: Array<{ part_index: number }> };
    assert.deepEqual(
      inspectData.uploaded_parts.map((p) => p.part_index),
      [0]
    );

    // Upload part 1 and complete with SHA-256 verification
    const p1Res = await fetch(`${base}/api/v1/uploads/${upload_id}/parts/1`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${tokenA}`, 'Content-Type': 'application/octet-stream' },
      body: part1,
    });
    assert.equal(p1Res.status, 200);

    const compRes = await fetch(`${base}/api/v1/uploads/${upload_id}/complete`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenA}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ sha256: fullSha }),
    });
    assert.equal(compRes.status, 201);
    const compData = (await compRes.json()) as { file_id: string; sha256: string };
    assert.equal(compData.sha256, fullSha);

    // 5. HTTP 206 Range request crossing chunk boundary + Private Cache-Control check + HTTP 416
    const rangeRes = await fetch(`${base}/api/v1/files/${compData.file_id}/content`, {
      headers: { Authorization: `Bearer ${tokenA}`, Range: 'bytes=262140-262150' },
    });
    assert.equal(rangeRes.status, 206);
    assert.equal(rangeRes.headers.get('cache-control'), 'private, no-store, max-age=0');
    const rangeBytes = Buffer.from(await rangeRes.arrayBuffer());
    assert.deepEqual(rangeBytes, fullPayload.subarray(262140, 262151));

    const badRange = await fetch(`${base}/api/v1/files/${compData.file_id}/content`, {
      headers: { Authorization: `Bearer ${tokenA}`, Range: 'bytes=9999999-10000000' },
    });
    assert.equal(badRange.status, 416);

    // 6. IDOR check: User B must NOT access User A's private file
    const idorRes = await fetch(`${base}/api/v1/files/${compData.file_id}`, {
      headers: { Authorization: `Bearer ${tokenB}` },
    });
    assert.equal(idorRes.status, 403);

    // 7. API Key creation, usage, and revocation
    const keyRes = await fetch(`${base}/api/v1/api-keys`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenA}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Test Website Key' }),
    });
    assert.equal(keyRes.status, 201);
    const { api_key } = (await keyRes.json()) as { api_key: { id: string; secret_key: string } };

    const viaKey = await fetch(`${base}/api/v1/files`, {
      headers: { 'X-API-Key': api_key.secret_key },
    });
    assert.equal(viaKey.status, 200);

    await fetch(`${base}/api/v1/api-keys/${api_key.id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${tokenA}` },
    });
    const afterRevoke = await fetch(`${base}/api/v1/files`, {
      headers: { 'X-API-Key': api_key.secret_key },
    });
    assert.equal(afterRevoke.status, 401);

    // 8. Expired share link returns 410
    const shareRes = await fetch(`${base}/api/v1/shares`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenA}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        file_id: compData.file_id,
        expires_at: new Date(Date.now() - 60_000).toISOString(),
      }),
    });
    assert.equal(shareRes.status, 201);
    const { share } = (await shareRes.json()) as { share: { token: string } };
    const pubShare = await fetch(`${base}/api/v1/public/share/${share.token}`);
    assert.equal(pubShare.status, 410);

    // 9. Soft delete (trash) and restore
    const delRes = await fetch(`${base}/api/v1/files/${compData.file_id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${tokenA}` },
    });
    assert.equal(delRes.status, 200);
    const restRes = await fetch(`${base}/api/v1/files/${compData.file_id}/restore`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenA}` },
    });
    assert.equal(restRes.status, 200);

    // 10. RBAC guard: standard user MUST get 403 on all Admin-only System Settings & Discord Webhook endpoints
    const nonAdminGet = await fetch(`${base}/api/v1/admin/settings`, {
      headers: { Authorization: `Bearer ${tokenA}` },
    });
    assert.equal(nonAdminGet.status, 403);
    const nonAdminPatch = await fetch(`${base}/api/v1/admin/settings`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${tokenA}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ trash_retention_days: 7 }),
    });
    assert.equal(nonAdminPatch.status, 403);
    const nonAdminWh = await fetch(`${base}/api/v1/admin/discord-webhooks`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenA}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        webhooks_input: 'https://discord.com/api/webhooks/123456789012345678/abcdefghijklmnopqrstuvwxyz123456',
      }),
    });
    assert.equal(nonAdminWh.status, 403);

    // Cleanup test files permanently so preview database stays clean
    await fetch(`${base}/api/v1/files/${compData.file_id}?permanent=true`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${tokenA}` },
    });
    await fetch(`${base}/api/v1/files/${zeroData.file_id}?permanent=true`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${tokenA}` },
    });
  } finally {
    server.close();
  }
});

test('Discord Multi-Webhook parser supports comma/newline/JSON formats, masks tokens, and blocks SSRF URLs', () => {
  const wh1 = 'https://discord.com/api/webhooks/123456789012345678/abcdefghijklmnopqrstuvwxyz123456';
  const wh2 = 'https://discordapp.com/api/webhooks/987654321098765432/zyxwvutsrqponmlkjihgfedcba654321';

  // Comma-separated input
  const parsedComma = parseDiscordWebhooksInput(`${wh1}, ${wh2}`);
  assert.equal(parsedComma.length, 2);
  assert.equal(parsedComma[0].webhookId, '123456789012345678');
  assert.equal(parsedComma[1].webhookId, '987654321098765432');

  // JSON object format (like discord_multi_infra_*.json)
  const parsedJson = parseDiscordWebhooksInput(
    JSON.stringify({
      webhooks: [
        { name: 'Node Alpha', url: wh1 },
        { label: 'Node Beta', webhook_url: wh2 },
      ],
    })
  );
  assert.equal(parsedJson.length, 2);
  assert.equal(parsedJson[0].label, 'Node Alpha');
  assert.equal(parsedJson[1].label, 'Node Beta');

  // Nested multi-channel JSON format (matching discord_multi_infra_*.json structure with synthetic test tokens)
  const wh3Id = '1583906167506079835';
  const wh3Tok = 'syntheticTestTokenAlpha1234567890_abcdef';
  const wh4Id = '1583906167506079836';
  const wh4Tok = 'syntheticTestTokenBeta_0987654321_ghijkl';
  const parsedNested = parseDiscordWebhooksInput(
    JSON.stringify({
      guild_id: '1583882012345678901',
      category_id: '1583906101234567890',
      channels: [
        {
          id: '1583906113353420840',
          name: 'task-runner',
          webhooks: [
            {
              id: wh3Id,
              name: 'Fast Worker',
              token: wh3Tok,
              url: `https://discord.com/api/webhooks/${wh3Id}/${wh3Tok}`,
              channel_id: '1583906113353420840',
            },
            // Duplicate webhook id should be deduplicated cleanly
            {
              id: wh3Id,
              name: 'Fast Worker Dup',
              token: wh3Tok,
              url: `https://discord.com/api/webhooks/${wh3Id}/${wh3Tok}`,
              channel_id: '1583906113353420840',
            },
          ],
        },
        {
          id: '1583906224464531951',
          name: 'media-shard-2',
          webhooks: [
            // Missing explicit `url`, must synthesize from `id` + `token` and inherit parent channel id
            {
              id: wh4Id,
              name: 'Media Worker 2',
              token: wh4Tok,
            },
          ],
        },
      ],
    })
  );
  assert.equal(parsedNested.length, 2);
  assert.equal(parsedNested[0].webhookId, wh3Id);
  assert.equal(parsedNested[0].channelId, '1583906113353420840');
  assert.equal(parsedNested[0].label, '#task-runner · Fast Worker');
  assert.equal(parsedNested[1].webhookId, wh4Id);
  assert.equal(parsedNested[1].channelId, '1583906224464531951');
  assert.equal(parsedNested[1].label, '#media-shard-2 · Media Worker 2');
  assert.equal(parsedNested[1].url, `https://discord.com/api/webhooks/${wh4Id}/${wh4Tok}`);

  // Token masking never exposes raw token
  const masked = maskDiscordWebhookUrl(wh1);
  assert.equal(masked.includes('abcdefghijklmnopqrstuvwxyz'), false);
  assert.equal(masked.endsWith('3456'), true);

  // SSRF / non-Discord URLs strictly rejected
  assert.throws(() => validateDiscordWebhookUrl('http://discord.com/api/webhooks/123456789012345678/abcdefghijklmnopqrstuvwxyz123456'));
  assert.throws(() => validateDiscordWebhookUrl('https://evil.example.com/api/webhooks/123456789012345678/abcdefghijklmnopqrstuvwxyz123456'));
  assert.throws(() => validateDiscordWebhookUrl('http://169.254.169.254/latest/meta-data/'));
  assert.throws(() => assertOfficialDiscordCdnUrl('https://evil.example.com/attachments/1/2/test.dchunk'));
  assert.equal(
    assertOfficialDiscordCdnUrl('https://cdn.discordapp.com/attachments/1/2/test.dchunk').hostname,
    'cdn.discordapp.com'
  );
});

test('Discord pre-upload pool validation flags undecryptable key-rotated webhooks clearly and passes valid ones', () => {
  const memDb = new DatabaseSync(':memory:');
  initSchema(memDb);

  // Empty pool must throw clear message
  assert.throws(() => validateDiscordPoolReadyForUpload(memDb), /Chưa có Discord Webhook/);

  // Simulated webhook encrypted with a different/old master key must NEVER leak raw OpenSSL error
  const now = new Date().toISOString();
  saveStoredDiscordWebhooks(memDb, [
    {
      id: 'bad-wh-1',
      label: 'Old Key Webhook',
      webhook_id: '123456789012345678',
      url_encrypted: Buffer.alloc(64, 0xaa).toString('base64'),
      channel_id: null,
      enabled: true,
      status: 'configured',
      last_error: null,
      last_latency_ms: null,
      upload_count: 0,
      created_at: now,
      updated_at: now,
    },
  ]);

  const masked = toMaskedWebhooks([
    {
      id: 'bad-wh-1',
      label: 'Old Key Webhook',
      webhook_id: '123456789012345678',
      url_encrypted: Buffer.alloc(64, 0xaa).toString('base64'),
      channel_id: null,
      enabled: true,
      status: 'configured',
      last_error: null,
      last_latency_ms: null,
      upload_count: 0,
      created_at: now,
      updated_at: now,
    },
  ]);
  assert.equal(masked[0].status, 'error');
  assert.match(masked[0].last_error || '', /nạp lại/);

  assert.throws(
    () => validateDiscordPoolReadyForUpload(memDb),
    (err: unknown) => {
      assert.ok(err instanceof Error);
      assert.equal(err.message.includes('Unsupported state'), false);
      assert.match(err.message, /Không thể giải mã/);
      return true;
    }
  );

  // Adding a fresh valid webhook with current master key passes validation
  const parsed = parseDiscordWebhooksInput(
    'https://discord.com/api/webhooks/123456789012345678/abcdefghijklmnopqrstuvwxyz123456'
  );
  addWebhooksToPool(memDb, parsed);
  assert.doesNotThrow(() => validateDiscordPoolReadyForUpload(memDb));
  memDb.close();
});

test('Per-user personal storage infrastructure: CRUD, SSRF guard, shared pool toggle, and IDOR isolation', async () => {
  const app = express();
  app.use(express.json());
  app.use(createApiRouter());

  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  const port = (server.address() as { port: number }).port;
  const base = `http://127.0.0.1:${port}`;

  try {
    const suffix = Date.now();
    // Register two separate standard users
    const regA = await fetch(`${base}/api/v1/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: `byo_a_${suffix}@test.local`,
        password: 'Password123!',
        display_name: 'BYO User A',
      }),
    });
    assert.equal(regA.status, 201);
    const { access_token: tokenA } = (await regA.json()) as { access_token: string };

    const regB = await fetch(`${base}/api/v1/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: `byo_b_${suffix}@test.local`,
        password: 'Password123!',
        display_name: 'BYO User B',
      }),
    });
    assert.equal(regB.status, 201);
    const { access_token: tokenB } = (await regB.json()) as { access_token: string };

    // 1. Default settings for registered user
    const getInit = await fetch(`${base}/api/v1/user/storage-settings`, {
      headers: { Authorization: `Bearer ${tokenA}` },
    });
    assert.equal(getInit.status, 200);
    const initData = (await getInit.json()) as {
      use_shared_pool: boolean;
      has_personal_webhooks: boolean;
      shared_pool: { daily_limit: number; remaining_today: number };
      webhooks: unknown[];
    };
    assert.equal(initData.use_shared_pool, true);
    assert.equal(initData.has_personal_webhooks, false);
    assert.equal(initData.shared_pool.daily_limit, 100_000);
    assert.equal(initData.webhooks.length, 0);

    // 2. Reject SSRF / invalid webhook URL
    const badWh = await fetch(`${base}/api/v1/user/webhooks`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenA}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: 'http://169.254.169.254/latest/meta-data/', label: 'SSRF' }),
    });
    assert.equal(badWh.status, 400);

    // 3. Disabling shared pool with no personal webhooks blocks new upload init cleanly (400)
    const disableRes = await fetch(`${base}/api/v1/user/storage-settings`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${tokenA}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ use_shared_pool: false }),
    });
    assert.equal(disableRes.status, 200);
    const blockedUpload = await fetch(`${base}/api/v1/uploads`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenA}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ filename: 'test.txt', total_size: 128 }),
    });
    assert.equal(blockedUpload.status, 400);

    // 4. Add personal Discord Webhook for User A (token masked in response)
    const rawToken = 'SecretPersonalWebhookToken1234567890_XYZ';
    const addRes = await fetch(`${base}/api/v1/user/webhooks`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenA}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        url: `https://discord.com/api/webhooks/1583852422734807053/${rawToken}`,
        label: 'Captain Hook',
      }),
    });
    assert.equal(addRes.status, 201);
    const addData = (await addRes.json()) as {
      webhook: { id: string; label: string; masked_url: string };
      has_personal_webhooks: boolean;
    };
    assert.equal(addData.webhook.label, 'Captain Hook');
    assert.equal(addData.has_personal_webhooks, true);
    assert.equal(addData.webhook.masked_url.includes(rawToken), false);

    // 5. Upload init now succeeds even with shared pool OFF because personal webhook is active
    const allowedUpload = await fetch(`${base}/api/v1/uploads`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenA}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ filename: 'personal.txt', total_size: 128 }),
    });
    assert.equal(allowedUpload.status, 201);
    const { upload_id } = (await allowedUpload.json()) as { upload_id: string };
    await fetch(`${base}/api/v1/uploads/${upload_id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${tokenA}` },
    });

    // 6. IDOR protection: User B CANNOT delete or test User A's personal webhook
    const idorDel = await fetch(`${base}/api/v1/user/webhooks/${addData.webhook.id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${tokenB}` },
    });
    assert.equal(idorDel.status, 404);

    const idorTest = await fetch(`${base}/api/v1/user/webhooks/${addData.webhook.id}/test`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenB}` },
    });
    assert.equal(idorTest.status, 404);

    // 7. User A can delete their own webhook and re-enable shared pool
    const delOwn = await fetch(`${base}/api/v1/user/webhooks/${addData.webhook.id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${tokenA}` },
    });
    assert.equal(delOwn.status, 200);
    const delData = (await delOwn.json()) as { webhooks: unknown[]; has_personal_webhooks: boolean };
    assert.equal(delData.webhooks.length, 0);
    assert.equal(delData.has_personal_webhooks, false);
  } finally {
    server.close();
  }
});

test('Multi-server JSON format (servers[].channels[].webhooks[]) parses cleanly', () => {
  const multiServerParsed = parseDiscordWebhooksInput(
    JSON.stringify({
      version: 'puchcloud-multi',
      servers: [
        {
          guild_id: '1583882012345678901',
          channels: [
            {
              id: '1583906113353420840',
              name: 'puch-node-01',
              webhooks: [
                {
                  id: '1583906167506079835',
                  name: 'PuchCloud Node 1-1',
                  token: 'MultiServerTestToken1234567890_abcdef',
                },
              ],
            },
          ],
        },
      ],
    })
  );
  assert.equal(multiServerParsed.length, 1);
  assert.equal(multiServerParsed[0].channelId, '1583906113353420840');
  assert.equal(multiServerParsed[0].label, '#puch-node-01 · PuchCloud Node 1-1');
});

test('resolveStreamingRange caps open-ended inline video ranges on 2.5 GiB files to 1 chunk while honoring downloads & seeks', () => {
  const size25GiB = 2_684_354_560; // 2.5 GiB
  const chunk8MiB = 8 * 1024 * 1024;

  // Browser <video> initial open-ended Range: bytes=0- -> capped to chunk #0 (8 MiB), NOT 2.5 GiB
  assert.deepEqual(
    resolveStreamingRange('bytes=0-', size25GiB, { isDownload: false, chunkSize: chunk8MiB }),
    { start: 0, end: chunk8MiB - 1, statusCode: 206, isPartial: true }
  );

  // Mid-chunk start still aligns cleanly to chunk #0 boundary
  assert.deepEqual(
    resolveStreamingRange('bytes=4096-', size25GiB, { isDownload: false, chunkSize: chunk8MiB }),
    { start: 4096, end: chunk8MiB - 1, statusCode: 206, isPartial: true }
  );

  // MP4 moov atom seek near end of 2.5 GiB file
  assert.deepEqual(
    resolveStreamingRange('bytes=2680000000-', size25GiB, { isDownload: false, chunkSize: chunk8MiB }),
    { start: 2680000000, end: size25GiB - 1, statusCode: 206, isPartial: true }
  );

  // Explicit closed probe Range: bytes=0-1
  assert.deepEqual(
    resolveStreamingRange('bytes=0-1', size25GiB, { isDownload: false, chunkSize: chunk8MiB }),
    { start: 0, end: 1, statusCode: 206, isPartial: true }
  );

  // Full download with open-ended Range streams full file (chunk-by-chunk with bounded RAM)
  assert.deepEqual(
    resolveStreamingRange('bytes=0-', size25GiB, { isDownload: true, chunkSize: chunk8MiB }),
    { start: 0, end: size25GiB - 1, statusCode: 206, isPartial: true }
  );

  // Unsatisfiable range returns null -> HTTP 416
  assert.equal(
    resolveStreamingRange('bytes=9999999999-', size25GiB, { isDownload: false, chunkSize: chunk8MiB }),
    null
  );
});

test('Chunked HTTP 206 streaming serves open-ended Range window chunk-by-chunk with exact byte integrity', async () => {
  const app = express();
  app.use(express.json());
  app.use(createApiRouter());

  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  const port = (server.address() as { port: number }).port;
  const base = `http://127.0.0.1:${port}`;

  try {
    const reg = await fetch(`${base}/api/v1/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: `stream_user_${Date.now()}@test.local`,
        password: 'Password123!',
        display_name: 'Stream Tester',
      }),
    });
    assert.equal(reg.status, 201);
    const { access_token: token } = (await reg.json()) as { access_token: string };

    // Create a 600 KiB file split across 3 x 256 KiB encrypted chunks
    const totalSize = 600 * 1024;
    const chunkSize = 256 * 1024;
    const payload = crypto.randomBytes(totalSize);

    const initRes = await fetch(`${base}/api/v1/uploads`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        filename: 'big-movie.mp4',
        mime_type: 'video/mp4',
        total_size: totalSize,
        chunk_size: chunkSize,
        encrypt: true,
      }),
    });
    assert.equal(initRes.status, 201);
    const init = (await initRes.json()) as { upload_id: string; total_parts: number; chunk_size: number };
    assert.equal(init.total_parts, 3);

    for (let i = 0; i < init.total_parts; i += 1) {
      const part = payload.subarray(i * init.chunk_size, Math.min(totalSize, (i + 1) * init.chunk_size));
      const put = await fetch(`${base}/api/v1/uploads/${init.upload_id}/parts/${i}`, {
        method: 'PUT',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/octet-stream' },
        body: part,
      });
      assert.equal(put.status, 200);
    }

    const doneRes = await fetch(`${base}/api/v1/uploads/${init.upload_id}/complete`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.equal(doneRes.status, 201);
    const { file_id: fileId } = (await doneRes.json()) as { file_id: string };

    // Simulate <video> sequential open-ended Range requests starting from bytes=0-
    const collected: Buffer[] = [];
    let offset = 0;
    let requests = 0;
    while (offset < totalSize) {
      requests += 1;
      const r = await fetch(`${base}/api/v1/files/${fileId}/content`, {
        headers: { Authorization: `Bearer ${token}`, Range: `bytes=${offset}-` },
      });
      assert.equal(r.status, 206);
      const buf = Buffer.from(await r.arrayBuffer());
      const contentRange = r.headers.get('content-range');
      assert.ok(contentRange?.endsWith(`/${totalSize}`));
      // Each open-ended streaming request must be capped to <= chunkSize (256 KiB)
      assert.ok(buf.length <= chunkSize, `expected <= ${chunkSize}, got ${buf.length}`);
      collected.push(buf);
      offset += buf.length;
    }

    assert.equal(requests, 3);
    assert.deepEqual(Buffer.concat(collected), payload);

    // Full download streams all 3 chunks cleanly in a single 200 response
    const dl = await fetch(`${base}/api/v1/files/${fileId}/download`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(dl.status, 200);
    assert.deepEqual(Buffer.from(await dl.arrayBuffer()), payload);
  } finally {
    server.close();
  }
});





test('Discord uploader records stage timing and sends exact encrypted chunk, respects 429, does not retry ambiguous network failure', async () => {
  const {uploadEncryptedChunkToDiscord, DiscordUploadError}=await import('./discord_storage.ts');
  const {decryptServerBytes}=await import('./crypto.ts');
  const db=new DatabaseSync(':memory:');
  initSchema(db);
  const fake='https://discord.com/api/webhooks/123456789012345678/this-is-a-fake-test-token-1234567890';
  addWebhooksToPool(db,parseDiscordWebhooksInput(fake));
  const plain=Buffer.alloc(1024,0x4d);
  const timing={encryptMs:0,queueMs:0,discordMs:0,upstreamStatus:0,attempts:0};
  const originalFetch=globalThis.fetch;
  let count=0;
  try {
    globalThis.fetch=async (_url, init)=>{
      count++;
      const form=init?.body as FormData;
      const payload=Buffer.from(await (form.get('files[0]') as Blob).arrayBuffer());
      assert.deepEqual(decryptServerBytes(payload,'obj/test:0'),plain);
      return new Response(JSON.stringify({id:'123',channel_id:'456',attachments:[{id:'789',url:'https://cdn.discordapp.com/attachments/456/789/test.dchunk'}]}),{status:200,headers:{'Content-Type':'application/json','x-ratelimit-remaining':'4','x-ratelimit-reset-after':'1'}});
    };
    const r=await uploadEncryptedChunkToDiscord(db,'obj/test',0,plain,{timing});
    assert.equal(r.originalSize,plain.length);assert.equal(r.checksum,crypto.createHash('sha256').update(plain).digest('hex'));assert.equal(timing.attempts,1);assert.equal(timing.upstreamStatus,200);
    globalThis.fetch=async()=>{count++;return new Response(JSON.stringify({retry_after:2.5,global:true}),{status:429,headers:{'Retry-After':'2'}});};
    await assert.rejects(()=>uploadEncryptedChunkToDiscord(db,'obj/test',1,plain), (err:unknown)=>err instanceof DiscordUploadError&&err.status===429&&err.retryAfterSeconds>=3);
    const before=count;
    await assert.rejects(()=>uploadEncryptedChunkToDiscord(db,'obj/test',2,plain), (err:unknown)=>err instanceof DiscordUploadError&&err.status===429);
    assert.equal(count,before,'global limit must prevent an outbound attempt');
    db.prepare("DELETE FROM system_settings WHERE key='discord_upload_global_retry_at_ms'").run();
    globalThis.fetch=async()=>{count++;throw new Error('synthetic network failure');};
    // Use a different fake endpoint so this test is not waiting on the prior endpoint's rate window.
    const db2=new DatabaseSync(':memory:');initSchema(db2);addWebhooksToPool(db2,parseDiscordWebhooksInput('https://discord.com/api/webhooks/223456789012345678/this-is-another-fake-test-token-1234'));
    const beforeFailure=count;
    await assert.rejects(()=>uploadEncryptedChunkToDiscord(db2,'obj/fail',0,plain),(err:unknown)=>err instanceof DiscordUploadError&&err.status===502);
    assert.equal(count,beforeFailure+1);db2.close();
  }finally{globalThis.fetch=originalFetch;db.close();}
});

test('Browser incremental SHA-256 matches Node on fragmented data and 0-byte files',async()=>{
  const {Sha256Stream}=await import('../src/lib/sha256-stream.ts');
  for(const size of [0,1,55,56,63,64,65,1023,262147,4*1024*1024+59]){
    const bytes=crypto.randomBytes(size);const h=new Sha256Stream();
    for(let pos=0;pos<size;pos+=761)h.update(bytes.subarray(pos,pos+761));
    assert.equal(h.digest(),crypto.createHash('sha256').update(bytes).digest('hex'));
  }
});

test('Direct personal transport: ownership, no shared secrets, JSON-only confirmation, WebCrypto, idempotency, download and tamper detection',async()=>{
  const {decryptDirectChunk,directObjectKey}=await import('./crypto.ts');
  const {getDb}=await import('./db.ts');
  const app=express();app.use(express.json({limit:'5mb'}));app.use(createApiRouter());
  const server=http.createServer(app);await new Promise<void>(r=>server.listen(0,'127.0.0.1',r));
  const addr=server.address();assert.ok(addr&&typeof addr!=='string');
  const base=`http://127.0.0.1:${addr.port}`;
  const original=globalThis.fetch;
  const webhookId='823456789012345678',channel='823456789012345679',secret='only-synthetic-test-webhook-not-real-4242';
  const hook=`https://discord.com/api/webhooks/${webhookId}/${secret}`;
  const messages=new Map<string,{reply:any;encrypted:Buffer}>();
  let confirmations=0,cdnReads=0;
  const local=(route:string,token:string,body?:unknown,method='POST')=>original(base+route,{method,headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)})});
  async function register(label:string){
    const resp=await original(base+'/api/v1/auth/register',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:`direct_${label}_${Date.now()}@test.local`,password:'StrongPass!2026',display_name:label})});
    assert.equal(resp.status,201);return (await resp.json()).access_token as string;
  }
  try{
    const a=await register('A'),b=await register('B');
    const added=await local('/api/v1/user/webhooks',a,{url:hook,label:'Synthetic personal'});assert.equal(added.status,201);
    const addedJson=await added.json(), webhookDbId=addedJson.webhook.id;
    assert.ok(!JSON.stringify(addedJson).includes(secret));
    const activate=await local('/api/v1/user/direct-upload/activate',a,{url:hook});assert.equal(activate.status,200);assert.equal((await activate.json()).webhook_db_id,webhookDbId);
    assert.equal((await local('/api/v1/user/direct-upload/activate',b,{url:hook})).status,400);
    // Remembered across reloads: only the owner's signed-in session gets its own URL back.
    const credA=await (await local('/api/v1/user/direct-upload/credential',a,{})).json();
    assert.equal(credA.enabled,true);assert.equal(credA.webhook_db_id,webhookDbId);assert.equal(credA.url,hook);
    const credB=await (await local('/api/v1/user/direct-upload/credential',b,{})).json();
    assert.equal(credB.enabled,false);assert.ok(!JSON.stringify(credB).includes(secret));
    assert.equal((await local('/api/v1/user/direct-upload/activate',b,{webhook_db_id:webhookDbId})).status,400,'cannot claim another user\'s webhook by id');
    assert.equal((await local('/api/v1/user/direct-upload/deactivate',a,{})).status,200);
    assert.equal((await (await local('/api/v1/user/direct-upload/credential',a,{})).json()).enabled,false);
    const byId=await local('/api/v1/user/direct-upload/activate',a,{webhook_db_id:webhookDbId});assert.equal(byId.status,200);assert.equal((await byId.json()).url,hook);
    const payload=crypto.randomBytes(310000);
    const request={filename:'direct-test.bin',total_size:payload.length,chunk_size:262144,mime_type:'application/octet-stream',direct_webhook_id:webhookDbId};
    assert.equal((await local('/api/v1/uploads',b,request)).status,403);
    const db=getDb();
    // A webhook also used by the shared pool is ineligible, including for its own registrant.
    const poolBefore=db.prepare("SELECT value FROM system_settings WHERE key='discord_webhooks_json'").get() as {value:string}|undefined;
    try{
      addWebhooksToPool(db,parseDiscordWebhooksInput(hook));
      assert.equal((await local('/api/v1/uploads',a,request)).status,403);
    }finally{
      if(poolBefore)db.prepare("UPDATE system_settings SET value=? WHERE key='discord_webhooks_json'").run(poolBefore.value);
      else db.prepare("DELETE FROM system_settings WHERE key='discord_webhooks_json'").run();
    }
    const initialized=await local('/api/v1/uploads',a,request);assert.equal(initialized.status,201);
    const init=await initialized.json();assert.equal(init.transport,'direct-personal');assert.equal(init.total_parts,2);
    assert.ok(!JSON.stringify(init).includes(secret));
    const session=init.upload_id,objectKey=`obj/${session}`;
    const base64=init.direct_key,key=Buffer.from(base64,'base64');
    assert.deepEqual(key,directObjectKey(objectKey));assert.notDeepEqual(key,directObjectKey('obj/another'));
    assert.equal((await local(`/api/v1/uploads/${session}/direct-config`,b,{})).status,403);
    const state=await local(`/api/v1/uploads/${session}`,a,undefined,'GET');assert.ok(!(await state.text()).includes(base64));
    const list=await local('/api/v1/uploads',a,undefined,'GET');
    assert.equal(list.headers.get('cache-control'),'no-store');
    const listJson=await list.json();const saved=listJson.uploads.find((u:any)=>u.id===session);
    assert.equal(saved.filename,request.filename);assert.equal(saved.transport,'direct-personal');assert.deepEqual(saved.parts,[]);
    assert.ok(!JSON.stringify(listJson).includes(base64));assert.ok(!JSON.stringify(listJson).includes(secret));
    const other=await (await local('/api/v1/uploads',b,undefined,'GET')).json();
    assert.ok(!other.uploads.some((u:any)=>u.id===session));
    const mixed=await original(base+`/api/v1/uploads/${session}/parts/0`,{method:'PUT',headers:{Authorization:`Bearer ${a}`,'Content-Type':'application/octet-stream'},body:payload.subarray(0,262144)});assert.equal(mixed.status,409);
    globalThis.fetch=async(input,options)=>{
      const url=String(input);
      if(url.startsWith(hook+'/messages/')){
        confirmations++;
        const record=messages.get(url.split('/').pop()!);
        assert.equal(options?.method,undefined);
        assert.equal(options?.body,undefined,'confirmation must not send file data');
        return record?Response.json(record.reply):new Response('',{status:404});
      }
      if(url.startsWith('https://cdn.discordapp.com/attachments/')){
        cdnReads++;const record=[...messages.values()].find(r=>r.reply.attachments[0].url===url);return record?new Response(new Uint8Array(record.encrypted)):new Response('',{status:404});
      }
      return original(input,options);
    };
    for(let i=0;i<init.total_parts;i++){
      const plain=payload.subarray(i*init.chunk_size,(i+1)*init.chunk_size);
      const iv=crypto.randomBytes(12),sha=crypto.createHash('sha256').update(plain).digest('hex');
      const browserKey=await crypto.webcrypto.subtle.importKey('raw',key,'AES-GCM',false,['encrypt']);
      const browserCipher=await crypto.webcrypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:Buffer.from(`${objectKey}:${i}`),tagLength:128},browserKey,plain);
      const encrypted=Buffer.concat([iv,Buffer.from(browserCipher)]);
      assert.deepEqual(decryptDirectChunk(encrypted,objectKey,i),plain);
      const tamper=Buffer.from(encrypted);tamper[tamper.length-1]^=1;assert.throws(()=>decryptDirectChunk(tamper,objectKey,i));
      const messageId=String(823456789012345680n+BigInt(i)),attachment=String(823456789012345690n+BigInt(i));
      const filename=`pc_${session}_${i}.dchunk`,url=`https://cdn.discordapp.com/attachments/${channel}/${attachment}/${filename}`;
      const reply={id:messageId,channel_id:channel,webhook_id:webhookId,content:`pc-direct-v1:${session}:${i}:${sha}`,attachments:[{id:attachment,filename,size:encrypted.length,url}]};
      messages.set(messageId,{reply,encrypted});
      if(i===0){
        reply.attachments[0].size--;assert.equal((await local(`/api/v1/uploads/${session}/direct-parts/${i}`,a,{message_id:messageId,sha256:sha})).status,400);reply.attachments[0].size++;
      }
      const confirm=()=>local(`/api/v1/uploads/${session}/direct-parts/${i}`,a,{message_id:messageId,sha256:sha});
      const response=await confirm();assert.equal(response.status,200,await response.text());const before=confirmations;assert.equal((await confirm()).status,200);assert.equal(confirmations,before,'resume confirmation idempotent');
    }
    const restored=await (await local('/api/v1/uploads',a,undefined,'GET')).json();
    assert.deepEqual(restored.uploads.find((u:any)=>u.id===session).parts,[{part_index:0,size_bytes:262144},{part_index:1,size_bytes:payload.length-262144}]);
    assert.equal(cdnReads,0);
    const sha=crypto.createHash('sha256').update(payload).digest('hex');
    const finish=await local(`/api/v1/uploads/${session}/complete`,a,{sha256:sha});assert.equal(finish.status,201,await finish.clone().text());
    const {file_id}=await finish.json();
    assert.ok(!(await (await local('/api/v1/uploads',a,undefined,'GET')).json()).uploads.some((u:any)=>u.id===session));
    assert.equal(cdnReads,0,'no content relay on finalization');
    assert.equal((await local(`/api/v1/uploads/${session}/complete`,a,{sha256:sha})).status,404);
    const full=await original(base+`/api/v1/files/${file_id}/download`,{headers:{Authorization:`Bearer ${a}`}});assert.equal(full.status,200);
    assert.deepEqual(Buffer.from(await full.arrayBuffer()),payload);
    assert.ok(cdnReads>=2);
  }finally{globalThis.fetch=original;server.close();}
});

test('Transfer tray phases prioritize ongoing sends and group true chunk confirmations',async()=>{
  const {transferStage,markerBuckets,restoredTask,verifyReselectedParts}=await import('../src/lib/transfer-progress.ts');
  assert.equal(transferStage(['confirming','sending'],false),'sending');
  assert.equal(transferStage(['confirming','preparing'],false),'preparing');
  assert.equal(transferStage(['confirming'],false),'confirming');
  assert.equal(transferStage([],true),'retrying');
  const markers=markerBuckets(1000,[0,500,999],[1,2],[3],[4]);
  assert.equal(markers.length,108);assert.equal(markers.reduce((n,b)=>n+b.count,0),1000);
  assert.equal(markers.reduce((n,b)=>n+b.confirmed,0),3);
  assert.equal(markers.reduce((n,b)=>n+b.sending,0),2);
  assert.deepEqual(markerBuckets(0,[],[],[],[]),[]);
  const task=restoredTask({id:'demo',filename:'video.mp4',mime_type:'video/mp4',parent_folder_id:null,total_size:100,chunk_size:25,total_parts:4,visibility:'private',encrypt_at_rest:1,transport:'direct-personal',parts:[{part_index:2,size_bytes:25}],expires_at:new Date(Date.now()+60000).toISOString()});
  assert.equal(task.file,null);assert.equal(task.status,'needs_file');assert.equal(task.progressPct,25);assert.deepEqual(task.confirmedIndices,[2]);
  const part={part_index:1,size_bytes:3,sha256:crypto.createHash('sha256').update('def').digest('hex')};
  await verifyReselectedParts(new Blob(['abcdef']),3,[part]);
  await assert.rejects(verifyReselectedParts(new Blob(['abcxyz']),3,[part]),/khớp/);
});

test('Browser session survives reload via HttpOnly cookie; logout, password change and deactivation revoke it', async () => {
  const app = express();
  app.use(express.json({ limit: '1mb' }));
  app.use(createApiRouter());
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  assert.ok(addr && typeof addr !== 'string');
  const base = `http://127.0.0.1:${addr.port}`;
  const cookieOf = (r: Response) => (r.headers.getSetCookie?.() ?? []).find((c) => c.startsWith('pc_session='));
  const refresh = (cookie?: string, header = true) => fetch(`${base}/api/v1/auth/refresh`, {
    method: 'POST',
    headers: { ...(cookie ? { Cookie: cookie } : {}), ...(header ? { 'X-PuchCloud-Session': '1' } : {}) },
  });
  try {
    const email = `session_${Date.now()}@test.local`;
    const reg = await fetch(`${base}/api/v1/auth/register`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: 'Password123!' }) });
    assert.equal(reg.status, 201);
    const regCookie = cookieOf(reg);
    assert.ok(regCookie, 'register sets a session cookie');
    assert.match(regCookie!, /HttpOnly/);
    assert.match(regCookie!, /SameSite=Lax/);
    // Path=/ (not just /api/v1/auth) so the browser also attaches this cookie to
    // /api/v1/files/* and /files/* requests — needed so canReadFile() can recognize
    // the owner's own <img>/<video> tag loading a Private file's signed thumbnail URL.
    assert.match(regCookie!, /Path=\//);
    const regBody = await reg.json() as { access_token: string };
    assert.ok(!JSON.stringify(regBody).includes(regCookie!.split(';')[0].split('=')[1]), 'cookie secret never appears in JSON');

    const login = await fetch(`${base}/api/v1/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: 'Password123!' }) });
    const cookie = cookieOf(login)!.split(';')[0];

    // "Reload": no Bearer token, only the cookie
    assert.equal((await refresh()).status, 401);
    assert.equal((await refresh(cookie, false)).status, 400, 'custom header required');
    const r1 = await refresh(cookie);
    assert.equal(r1.status, 200);
    const s1 = await r1.json() as { access_token: string; user: { email: string } };
    assert.equal(s1.user.email, email);
    const me = await fetch(`${base}/api/v1/auth/me`, { headers: { Authorization: `Bearer ${s1.access_token}` } });
    assert.equal(me.status, 200);

    // Password change revokes all sessions and hands this browser a new one
    const pw = await fetch(`${base}/api/v1/auth/me`, { method: 'PATCH', headers: { Authorization: `Bearer ${s1.access_token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ current_password: 'Password123!', new_password: 'Password456!' }) });
    assert.equal(pw.status, 200);
    assert.equal((await refresh(cookie)).status, 401, 'old session revoked');
    assert.equal((await refresh(regCookie!.split(';')[0])).status, 401, 'other browser revoked');
    const fresh = cookieOf(pw)!.split(';')[0];
    assert.equal((await refresh(fresh)).status, 200);

    // Logout revokes and clears the cookie
    const out = await fetch(`${base}/api/v1/auth/logout`, { method: 'POST', headers: { Cookie: fresh } });
    assert.equal(out.status, 200);
    assert.match(cookieOf(out)!, /Max-Age=0/);
    assert.equal((await refresh(fresh)).status, 401);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('Private file: a bare signed URL never works without the owner\'s session cookie (or auth); link_only keeps working bearer-style', async () => {
  const app = express();
  app.use(express.json({ limit: '1mb' }));
  app.use(createApiRouter());
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  assert.ok(addr && typeof addr !== 'string');
  const base = `http://127.0.0.1:${addr.port}`;
  const cookieOf = (r: Response) => (r.headers.getSetCookie?.() ?? []).find((c) => c.startsWith('pc_session='))?.split(';')[0];
  const register = async (label: string) => {
    const r = await fetch(`${base}/api/v1/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: `priv_${label}_${Date.now()}@test.local`, password: 'Password123!' }),
    });
    assert.equal(r.status, 201);
    const body = await r.json() as { access_token: string; user: { id: string } };
    return { token: body.access_token, id: body.user.id, cookie: cookieOf(r)! };
  };
  try {
    const owner = await register('owner');
    const stranger = await register('stranger');

    // A Private file's own signed URL
    const created = await fetch(`${base}/api/v1/files`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${owner.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ filename: 'secret-thumb.txt', content: 'shh', visibility: 'private' }),
    });
    assert.equal(created.status, 201);
    const file = await created.json() as { file_id: string; stream_url: string };
    const streamPath = new URL(file.stream_url).pathname + new URL(file.stream_url).search;

    // 1) Nobody — no cookie, no Bearer token — gets in on the signature alone.
    assert.equal((await fetch(`${base}${streamPath}`)).status, 403, 'bare signed URL must not work for a Private file');

    // 2) A signed-in stranger's own cookie doesn't help either (not the owner, no grant).
    assert.equal(
      (await fetch(`${base}${streamPath}`, { headers: { Cookie: stranger.cookie } })).status,
      403,
      "another user's session cookie must not unlock someone else's Private file"
    );

    // 3) The owner's own browser session cookie (what an <img>/<video> tag actually
    //    sends, since it cannot attach an Authorization header) does work — this is
    //    what keeps the owner's own thumbnails/previews rendering.
    assert.equal(
      (await fetch(`${base}${streamPath}`, { headers: { Cookie: owner.cookie } })).status,
      200,
      "the owner's own session cookie must unlock their own Private file"
    );

    // 4) Switching the same file to link_only restores plain bearer-style access:
    //    the whole point of that mode is "anyone who has the link can open it".
    const patched = await fetch(`${base}/api/v1/files/${file.file_id}`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${owner.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ visibility: 'link_only' }),
    });
    assert.equal(patched.status, 200);
    assert.equal(
      (await fetch(`${base}${streamPath}`)).status,
      200,
      'link_only must still allow the bare signed URL with no cookie/auth at all'
    );
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('Storage quota: unlimited option for members, administrators always unlimited, default quota setting honoured', async () => {
  const { getDb } = await import('./db.ts');
  const app = express();
  app.use(express.json({ limit: '1mb' }));
  app.use(createApiRouter());
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  assert.ok(addr && typeof addr !== 'string');
  const base = `http://127.0.0.1:${addr.port}`;
  const json = (method: string, route: string, token?: string, body?: unknown) => fetch(base + route, {
    method,
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const register = async (label: string) => {
    const r = await json('POST', '/api/v1/auth/register', undefined, { email: `quota_${label}_${Date.now()}@test.local`, password: 'Password123!' });
    assert.equal(r.status, 201);
    const b = await r.json() as { access_token: string; user: { id: string; quota_bytes: number } };
    return { token: b.access_token, id: b.user.id, quota: b.user.quota_bytes };
  };
  const startUpload = (token: string, size: number) => json('POST', '/api/v1/uploads', token, { filename: 'q.bin', total_size: size, chunk_size: 262144 });
  try {
    const db = getDb();
    const admin = await register('admin');
    db.prepare("UPDATE users SET role = 'admin', quota_bytes = 1024 WHERE id = ?").run(admin.id);
    const member = await register('member');

    // Administrators are never limited, whatever quota_bytes says.
    assert.equal((await startUpload(admin.token, 50 * 1024 * 1024)).status, 201);

    // Member with a 1 MiB quota is limited...
    assert.equal((await json('PATCH', `/api/v1/admin/users/${member.id}`, admin.token, { quota_bytes: 1024 * 1024 })).status, 200);
    assert.equal((await startUpload(member.token, 2 * 1024 * 1024)).status, 413);
    // ...until set to unlimited.
    assert.equal((await json('PATCH', `/api/v1/admin/users/${member.id}`, admin.token, { quota_bytes: 'unlimited' })).status, 200);
    assert.equal((db.prepare('SELECT quota_bytes FROM users WHERE id = ?').get(member.id) as { quota_bytes: number }).quota_bytes, 0);
    assert.equal((await startUpload(member.token, 2 * 1024 * 1024)).status, 201);
    assert.equal((await json('PATCH', `/api/v1/admin/users/${member.id}`, admin.token, { quota_bytes: 5 })).status, 400, 'tiny quota rejected');

    // Promotion forces unlimited; demotion restores the default member quota.
    assert.equal((await json('PATCH', `/api/v1/admin/users/${member.id}`, admin.token, { role: 'admin', quota_bytes: 1024 * 1024 })).status, 200);
    assert.equal((db.prepare('SELECT quota_bytes FROM users WHERE id = ?').get(member.id) as { quota_bytes: number }).quota_bytes, 0);
    assert.equal((await json('PATCH', `/api/v1/admin/users/${member.id}`, admin.token, { role: 'user' })).status, 200);
    assert.ok((db.prepare('SELECT quota_bytes FROM users WHERE id = ?').get(member.id) as { quota_bytes: number }).quota_bytes > 0);

    // Default quota "unlimited" applies to new registrations.
    assert.equal((await json('PATCH', '/api/v1/admin/settings', admin.token, { default_user_quota_bytes: 0 })).status, 200);
    const fresh = await register('fresh');
    assert.equal(fresh.quota, 0);
    assert.equal((await startUpload(fresh.token, 200 * 1024 * 1024)).status, 201);
    assert.equal((await json('PATCH', '/api/v1/admin/settings', admin.token, { default_user_quota_bytes: 10 * 1024 * 1024 * 1024 })).status, 200);
    assert.equal((await register('later')).quota, 10 * 1024 * 1024 * 1024);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('Image thumbnails: real photos are served as a small resized WebP, non-images and generation failures fall back to the original', async () => {
  const sharp = (await import('sharp')).default;
  const app = express();
  app.use(express.json({ limit: '2mb' }));
  app.use(createApiRouter());
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  assert.ok(addr && typeof addr !== 'string');
  const base = `http://127.0.0.1:${addr.port}`;
  try {
    const reg = await fetch(`${base}/api/v1/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: `thumb_${Date.now()}@test.local`, password: 'Password123!' }),
    });
    const { access_token: token } = (await reg.json()) as { access_token: string };

    // A real, reasonably large (so resizing actually shrinks it) JPEG photo.
    const original = await sharp({
      create: { width: 1200, height: 800, channels: 3, background: { r: 120, g: 160, b: 200 } },
    })
      .jpeg({ quality: 90 })
      .toBuffer();

    const created = await fetch(`${base}/api/v1/files`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        filename: 'photo.jpg',
        content_base64: original.toString('base64'),
        mime_type: 'image/jpeg',
      }),
    });
    assert.equal(created.status, 201);
    const file = (await created.json()) as { file_id: string; thumbnail_url: string };

    const thumbResp = await fetch(file.thumbnail_url, { headers: { Authorization: `Bearer ${token}` } });
    assert.equal(thumbResp.status, 200);
    assert.equal(thumbResp.headers.get('content-type'), 'image/webp');
    const thumbBuf = Buffer.from(await thumbResp.arrayBuffer());
    assert.ok(thumbBuf.subarray(0, 4).toString('ascii') === 'RIFF', 'thumbnail is a real WebP container');
    assert.ok(thumbBuf.length < original.length, 'resized WebP thumbnail is smaller than the full photo');
    const meta = await sharp(thumbBuf).metadata();
    assert.ok((meta.width || 0) <= 480 && (meta.height || 0) <= 480, 'thumbnail is resized down to the grid tile size');

    // A second request hits the in-memory cache — same bytes, no regeneration needed.
    const thumbResp2 = await fetch(file.thumbnail_url, { headers: { Authorization: `Bearer ${token}` } });
    const thumbBuf2 = Buffer.from(await thumbResp2.arrayBuffer());
    assert.deepEqual(thumbBuf2, thumbBuf);

    // A non-image file's "thumbnail" route still falls back to serving the original bytes.
    const textFile = await fetch(`${base}/api/v1/files`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ filename: 'notes.txt', content: 'hello thumbnail fallback' }),
    });
    const textFileBody = (await textFile.json()) as { thumbnail_url: string };
    const textThumbResp = await fetch(textFileBody.thumbnail_url, { headers: { Authorization: `Bearer ${token}` } });
    assert.equal(textThumbResp.status, 200);
    assert.equal(await textThumbResp.text(), 'hello thumbnail fallback');
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('Upload from URL: SSRF guard blocks internal/loopback targets before any fetch', async () => {
  const app = express();
  app.use(express.json());
  app.use(createApiRouter());
  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const port = (server.address() as { port: number }).port;
  const base = `http://127.0.0.1:${port}`;
  const prevPort = process.env.PORT;
  process.env.PORT = String(port);

  try {
    const suffix = Date.now();
    const reg = await fetch(`${base}/api/v1/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: `urlimp_ssrf_${suffix}@test.local`, password: 'Password123!', display_name: 'URL Import SSRF' }),
    });
    assert.equal(reg.status, 201);
    const { access_token: token } = (await reg.json()) as { access_token: string };

    for (const badUrl of [
      'http://127.0.0.1:8080/internal',
      'http://localhost/admin',
      'http://169.254.169.254/latest/meta-data/',
      'http://192.168.1.10/secret',
      'ftp://example.com/file.bin',
    ]) {
      const res = await fetch(`${base}/api/v1/files/from-url`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: badUrl }),
      });
      assert.equal(res.status, 400, `expected ${badUrl} to be rejected`);
    }
  } finally {
    if (prevPort === undefined) delete process.env.PORT;
    else process.env.PORT = prevPort;
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('Upload from URL: downloads a remote file, stores it via the normal upload pipeline, and the bytes round-trip exactly', async () => {
  const app = express();
  app.use(express.json());
  app.use(createApiRouter());
  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const port = (server.address() as { port: number }).port;
  const base = `http://127.0.0.1:${port}`;

  // A plain HTTP server standing in for an arbitrary "direct download link" host.
  const remoteBytes = crypto.randomBytes(500_000); // 500 KB, large enough to span multiple chunks
  const remoteServer = http.createServer((req, res) => {
    if (req.url === '/x/download') {
      res.writeHead(200, {
        'Content-Type': 'application/octet-stream',
        'Content-Length': String(remoteBytes.length),
        'Content-Disposition': 'attachment; filename="movie-clip.bin"',
      });
      res.end(remoteBytes);
      return;
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise<void>((resolve) => remoteServer.listen(0, '127.0.0.1', resolve));
  const remotePort = (remoteServer.address() as { port: number }).port;

  const prevPort = process.env.PORT;
  const prevAllowLoopback = process.env.DISCLOUD_TEST_ALLOW_LOOPBACK_FETCH;
  process.env.PORT = String(port);
  // Test-only escape hatch (see fetchExternalUrlForImport in api.ts): lets this one test point
  // the importer at a local mock server. Never settable via the HTTP API or any request input.
  process.env.DISCLOUD_TEST_ALLOW_LOOPBACK_FETCH = '1';

  try {
    const suffix = Date.now();
    const reg = await fetch(`${base}/api/v1/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: `urlimp_ok_${suffix}@test.local`, password: 'Password123!', display_name: 'URL Import OK' }),
    });
    assert.equal(reg.status, 201);
    const { access_token: token } = (await reg.json()) as { access_token: string };

    // The endpoint enqueues a background job and responds immediately (202), regardless of
    // how long the actual download + relay-upload takes — this is what keeps a large import
    // from ever being bound by an HTTP request timeout (proxy, hosting provider, browser).
    const importRes = await fetch(`${base}/api/v1/files/from-url`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: `http://127.0.0.1:${remotePort}/x/download` }),
    });
    const importBodyText = await importRes.text();
    assert.equal(importRes.status, 202, importBodyText);
    const { job_id: jobId } = JSON.parse(importBodyText) as { job_id: string };
    assert.ok(jobId);

    // Poll the job until it finishes (bounded so a real regression fails the test instead of hanging).
    let job: { status: string; file_id: string | null; display_name: string | null; total_size: number | null; error: string | null } | null = null;
    for (let attempt = 0; attempt < 100; attempt += 1) {
      const pollRes = await fetch(`${base}/api/v1/files/from-url/${jobId}`, { headers: { Authorization: `Bearer ${token}` } });
      assert.equal(pollRes.status, 200);
      job = (await pollRes.json()) as typeof job;
      if (job!.status === 'completed' || job!.status === 'failed') break;
      await new Promise((r) => setTimeout(r, 50));
    }
    assert.equal(job!.status, 'completed', job!.error ?? '(job never completed)');
    // Filename is picked up from the remote server's Content-Disposition header.
    assert.equal(job!.display_name, 'movie-clip.bin');
    assert.equal(job!.total_size, remoteBytes.length);
    assert.ok(job!.file_id);

    // The file is a normal stored file afterwards: download it back and verify byte-for-byte.
    const dl = await fetch(`${base}/api/v1/files/${job!.file_id}/download`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(dl.status, 200);
    const dlBuf = Buffer.from(await dl.arrayBuffer());
    assert.deepEqual(dlBuf, remoteBytes);

    // IDOR guard: a different user must not be able to poll this job's status.
    const regOther = await fetch(`${base}/api/v1/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: `urlimp_other_${suffix}@test.local`, password: 'Password123!', display_name: 'URL Import Other' }),
    });
    const { access_token: otherToken } = (await regOther.json()) as { access_token: string };
    const pollAsOther = await fetch(`${base}/api/v1/files/from-url/${jobId}`, { headers: { Authorization: `Bearer ${otherToken}` } });
    assert.equal(pollAsOther.status, 404);
  } finally {
    if (prevPort === undefined) delete process.env.PORT;
    else process.env.PORT = prevPort;
    if (prevAllowLoopback === undefined) delete process.env.DISCLOUD_TEST_ALLOW_LOOPBACK_FETCH;
    else process.env.DISCLOUD_TEST_ALLOW_LOOPBACK_FETCH = prevAllowLoopback;
    await new Promise<void>((resolve) => remoteServer.close(() => resolve()));
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('Upload from URL: a job left mid-flight by a server restart is reconciled to failed on next boot', async () => {
  const { getDb } = await import('./db.ts');
  const db = getDb();

  const app = express();
  app.use(express.json());
  app.use(createApiRouter());
  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const port = (server.address() as { port: number }).port;
  const base = `http://127.0.0.1:${port}`;

  try {
    const suffix = Date.now();
    const reg = await fetch(`${base}/api/v1/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: `urlimp_reconcile_${suffix}@test.local`, password: 'Password123!', display_name: 'URL Import Reconcile' }),
    });
    assert.equal(reg.status, 201);
    const { access_token: token } = (await reg.json()) as { access_token: string };
    const me = await fetch(`${base}/api/v1/auth/me`, { headers: { Authorization: `Bearer ${token}` } });
    const { user: { id: userId } } = (await me.json()) as { user: { id: string } };

    // Simulate a job that was still "downloading" when the process was killed (e.g. a redeploy),
    // never reaching a terminal status and with a stale updated_at — the real scenario the
    // 10-minute staleness check exists for, which reconcileUrlImportJobsOnBoot should catch at
    // once instead of making the client wait out the staleness window.
    const jobId = crypto.randomUUID();
    const longAgo = new Date(Date.now() - 60_000).toISOString();
    db.prepare(
      `INSERT INTO url_import_jobs (id, owner_id, url, display_name, parent_folder_id, status, total_size, received_bytes, created_at, updated_at)
       VALUES (?, ?, 'https://example.invalid/f.bin', 'stuck-file.bin', NULL, 'downloading', 1000000, 400000, ?, ?)`
    ).run(jobId, userId, longAgo, longAgo);

    reconcileUrlImportJobsOnBoot(db);

    const pollRes = await fetch(`${base}/api/v1/files/from-url/${jobId}`, { headers: { Authorization: `Bearer ${token}` } });
    assert.equal(pollRes.status, 200);
    const job = (await pollRes.json()) as { status: string; error: string | null };
    assert.equal(job.status, 'failed');
    assert.ok(job.error && job.error.length > 0);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
