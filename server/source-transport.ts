import net from 'node:net';
import tls from 'node:tls';
import type { IncomingHttpHeaders } from 'node:http';
import type { Readable } from 'node:stream';
import { setTimeout as delay } from 'node:timers/promises';
import { Client } from 'undici';

export type SourceResponse = Readable & {
  headers: IncomingHttpHeaders;
  statusCode: number;
  protocolLabel: string;
  fallbackFrom: string | null;
};

export type AttemptBudget = { remaining: number; useHttp1OnOrigin?: string };
// Only a known transport condition before a response can trigger protocol fallback.
// Never retry HTTP responses, certificate errors, cancellations or load shedding.
const h1FallbackCodes = new Set([
  'NGHTTP2_HTTP_1_1_REQUIRED','NGHTTP2_PROTOCOL_ERROR',
  'NGHTTP2_REFUSED_STREAM','NGHTTP2_INTERNAL_ERROR',
]);

export function h2ResetCode(error: unknown): string | null {
  if (transportCode(error) !== 'ERR_HTTP2_STREAM_ERROR') return null;
  // Node puts the reset name in the message. Only surface known constants.
  const reason = (error as Error).message?.match(/\bNGHTTP2_[A-Z0-9_]+\b/)?.[0];
  if (!reason) return null;
  return h1FallbackCodes.has(reason) || [
    'NGHTTP2_ENHANCE_YOUR_CALM','NGHTTP2_INADEQUATE_SECURITY','NGHTTP2_CANCEL',
    'NGHTTP2_FLOW_CONTROL_ERROR','NGHTTP2_SETTINGS_TIMEOUT','NGHTTP2_STREAM_CLOSED',
    'NGHTTP2_FRAME_SIZE_ERROR','NGHTTP2_COMPRESSION_ERROR','NGHTTP2_CONNECT_ERROR'
  ].includes(reason) ? reason : null;
}

const transient = new Set(['ECONNRESET','UND_ERR_SOCKET','EPIPE','ETIMEDOUT','UND_ERR_CONNECT_TIMEOUT','UND_ERR_HEADERS_TIMEOUT']);
export function transportCode(e: unknown): string {
  const code = String((e as NodeJS.ErrnoException | null)?.code || '');
  return /^[A-Z][A-Z0-9_]{1,63}$/.test(code) ? code : 'NETWORK_ERROR';
}

// Called only after URL, redirect target and every DNS answer have passed validation.
// No cookie jar, client credentials, proxy, automatic redirects or automatic GET replays.
export async function openPinned(
  url: URL, ip: string, budget: AttemptBudget, label: string, method: 'GET' | 'HEAD' = 'GET'
): Promise<SourceResponse> {
  const hostname = url.hostname.replace(/^\[|\]$/g,'');
  const family = net.isIP(ip);
  const secure = url.protocol === 'https:';
  if (!family || (net.isIP(hostname) && ip !== hostname)) throw new Error('Địa chỉ nguồn không hợp lệ.');
  const start = performance.now();
  let fallbackFrom: string | null = null;
  for (let attempt = 1; ; attempt++) {
    let stage = 'kết nối TCP';
    let protocol = '';
    let gotHeaders = false;
    const offerH2 = secure && budget.useHttp1OnOrigin !== url.origin;
    const client = new Client(url.origin, {
      allowH2: offerH2, pipelining: 1, headersTimeout: 25_000, bodyTimeout: 60_000,
      connect(_opts, cb) {
        const options = {
          host: hostname, port: Number(url.port || (secure ? 443 : 80)), family,
          autoSelectFamily: false,
          lookup: ((_h, _opts, done) => done(null, ip, family)) as net.LookupFunction,
        };
        const socket = secure ? tls.connect({
          ...options, servername: net.isIP(hostname) ? undefined : hostname,
          rejectUnauthorized: true, ALPNProtocols: offerH2 ? ['h2', 'http/1.1'] : ['http/1.1'],
        }) : net.connect(options);
        const timer = setTimeout(() => {
          socket.destroy(Object.assign(new Error('Connection timeout'), {code:'ETIMEDOUT'}));
        },12_000);
        const fail = (error: Error) => {
          clearTimeout(timer);
          cb(error, null);
        };
        socket.setNoDelay(true);
        socket.once('error',fail);
        if (secure) socket.once('connect', () => { stage = 'bắt tay TLS'; });
        socket.once(secure ? 'secureConnect' : 'connect', () => {
          clearTimeout(timer);
          socket.off('error',fail);
          protocol = socket instanceof tls.TLSSocket && socket.alpnProtocol === 'h2' ? 'HTTP/2' : 'HTTP/1.1';
          stage = 'chờ phản hồi ' + protocol;
          cb(null, socket);
        });
      },
    });
    const dispose = () => { void client.destroy().catch(()=>{}); };
    try {
      const result = await client.request({
        path: url.pathname + url.search, method, idempotent: false,
        headers: { 'user-agent':'PuchCloud/19', accept:'*/*', 'accept-encoding':'identity' },
        onInfo: () => { gotHeaders = true; },
      });
      gotHeaders = true;
      const { body, statusCode } = result;
      // Headers can arrive before the disk writer is ready. A premature close
      // must still reach pipeline/async iteration without killing the process.
      body.on('error', () => {});
      body.once('close', dispose);
      if (body.closed) dispose();
      return Object.assign(body, {headers: result.headers as IncomingHttpHeaders, statusCode, protocolLabel:protocol, fallbackFrom});
    } catch (error) {
      dispose();
      const code = transportCode(error);
      const reason = h2ResetCode(error);
      const fallback = protocol === 'HTTP/2' && reason !== null && h1FallbackCodes.has(reason);
      if (!gotHeaders && budget.remaining > 0 && (fallback || (method === 'GET' && transient.has(code)))) {
        budget.remaining--;
        if (fallback) {
          budget.useHttp1OnOrigin = url.origin;
          fallbackFrom = reason;
        }
        await delay(500);
        continue;
      }
      const first = fallbackFrom && ('HTTP/2 · ' + fallbackFrom + ' → HTTP/1.1');
      throw new Error([label, first, stage, code, reason, 'IPv' + family, 'lần ' + attempt,
        Math.round(performance.now()-start) + ' ms'].filter(Boolean).join(' · '));
    }
  }
}
