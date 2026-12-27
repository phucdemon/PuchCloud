import crypto from 'node:crypto';

const API_BASE = 'https://discord.com/api/v9';
const CHROME_VERSION = '131';
const CHROME_FULL_VERSION = '131.0.0.0';
const CLIENT_BUILD_NUMBER = 348775;

const CHANNEL_TYPE_TEXT = 0;
const CHANNEL_TYPE_CATEGORY = 4;

const CHANNEL_NAME_POOLS = [
  'logs', 'monitoring', 'alerts', 'metrics', 'health-check',
  'deploy-logs', 'ci-cd', 'build-status', 'error-tracking', 'uptime',
  'staging-logs', 'prod-logs', 'dev-logs', 'debug', 'trace',
  'data-sync', 'backups', 'archive', 'storage', 'cache',
  'data-pipeline', 'etl-jobs', 'db-logs', 'migrations', 'snapshots',
  'data-warehouse', 'replication', 'sync-status', 'batch-jobs', 'queue',
  'api-gateway', 'auth-service', 'user-service', 'payment-logs', 'notifications',
  'webhook-logs', 'cron-jobs', 'task-runner', 'scheduler', 'workers',
  'service-mesh', 'load-balancer', 'cdn-logs', 'proxy-logs', 'dns-logs',
  'audit-log', 'security-events', 'access-log', 'firewall', 'compliance',
  'incident-response', 'vulnerability-scan', 'threat-intel', 'siem', 'forensics',
  'general', 'random', 'off-topic', 'announcements', 'resources',
  'sandbox', 'testing', 'experiments', 'temp', 'scratch',
];

const WEBHOOK_NAME_POOLS = [
  'Logger', 'Monitor Bot', 'Alert Manager', 'Health Checker', 'Uptime Bot',
  'Error Reporter', 'Crash Reporter', 'Performance Monitor', 'Latency Tracker',
  'Deploy Bot', 'CI Runner', 'Build Agent', 'Release Manager', 'Config Sync',
  'Docker Agent', 'K8s Watcher', 'Terraform Bot', 'Ansible Runner',
  'Data Sync', 'Backup Agent', 'Archive Bot', 'Cache Manager', 'DB Monitor',
  'ETL Worker', 'Pipeline Runner', 'Batch Processor', 'Queue Handler',
  'Replication Agent', 'Snapshot Bot', 'Migration Runner',
  'Notifier', 'Webhook Relay', 'Event Bridge', 'Message Queue', 'PubSub Agent',
  'Stream Processor', 'Event Handler', 'Callback Handler',
  'API Monitor', 'Auth Logger', 'Session Tracker', 'Rate Limiter', 'Gateway Bot',
  'Proxy Agent', 'DNS Updater', 'SSL Monitor', 'CDN Purger',
  'GitHub Bot', 'GitLab CI', 'Jenkins Agent', 'Datadog Agent', 'Grafana Alert',
  'PagerDuty Bot', 'Sentry Reporter', 'New Relic Agent', 'Prometheus Exporter',
  'Slack Bridge', 'Teams Connector', 'Jira Sync', 'Confluence Bot',
];

const SERVER_NAME_POOLS = [
  'Nexus Labs', 'Vertex Systems', 'Quantum Core', 'Orbital Tech',
  'Prism Network', 'Atlas Platform', 'Cipher Group', 'Helix Cloud',
  'Zenith Ops', 'Flux Engineering', 'Nova Systems', 'Pulse Digital',
  'Apex Solutions', 'Vortex Labs', 'Echo Platform', 'Delta Core',
  'Onyx Network', 'Spark Infrastructure', 'Iron Cloud', 'Storm Ops',
  'Project Aurora', 'Team Horizon', 'Dev Hub Central', 'Cloud Ops HQ',
  'Build Pipeline', 'Data Forge', 'Service Mesh', 'Platform Core',
  'Infra Team', 'Backend Collective', 'DevOps Central', 'SRE Hub',
  'Release Train', 'Deploy Squad', 'Monitor Station', 'Log Vault',
  'Node Cluster Alpha', 'Storage Pool Beta', 'Compute Grid', 'Cache Layer',
  'API Gateway Hub', 'Event Stream', 'Task Queue', 'Worker Pool',
];

export type InfraBuildMode = 'existing_guild' | 'create_guilds';
export type InfraJobStatus = 'running' | 'completed' | 'cancelled' | 'checkpoint' | 'failed';

export interface InfraWebhookItem {
  id: string;
  name: string;
  token: string;
  url: string;
  channel_id: string;
}

export interface InfraChannelItem {
  id: string;
  name: string;
  webhooks: InfraWebhookItem[];
  created_at: string;
}

export interface InfraServerItem {
  guild_id: string;
  guild_name: string;
  category_id: string | null;
  category_name: string | null;
  channels: InfraChannelItem[];
}

export interface InfraBuildRequest {
  token: string;
  mode: InfraBuildMode;
  guildId?: string;
  numServers?: number;
  channelsPerServer: number;
  webhooksPerChannel: number;
  timeoutSec: number;
  useCategory: boolean;
  autoImportToPool: boolean;
  proxyUrl?: string;
}

export interface InfraJobLog {
  ts: string;
  level: 'info' | 'success' | 'warn' | 'error';
  message: string;
}

export interface InfraBuildJobPublic {
  id: string;
  status: InfraJobStatus;
  mode: InfraBuildMode;
  tls_engine: string;
  using_proxy: boolean;
  guild_id: string | null;
  auto_import_to_pool: boolean;
  use_category: boolean;
  timeout_sec: number;
  started_at: string;
  updated_at: string;
  finished_at: string | null;
  error: string | null;
  plan: {
    num_servers: number;
    channels_per_server: number;
    webhooks_per_channel: number;
    total_channels: number;
    total_webhooks: number;
  };
  progress: {
    servers_done: number;
    channels_done: number;
    webhooks_created: number;
    webhooks_imported: number;
    requests_made: number;
    rate_limits_hit: number;
    errors: number;
    current_step: string;
  };
  logs: InfraJobLog[];
  servers_count: number;
}

interface InfraBuildJobInternal extends InfraBuildJobPublic {
  cancelled: boolean;
  servers: InfraServerItem[];
}

const jobs = new Map<string, InfraBuildJobInternal>();
const MAX_STORED_JOBS = 20;
const MAX_LOGS_PER_JOB = 200;

function pick<T>(arr: T[]): T {
  return arr[Math.floor(Math.random() * arr.length)];
}

function randInt(min: number, max: number): number {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

function randFloat(min: number, max: number): number {
  return min + Math.random() * (max - min);
}

function buildSuperProperties(): string {
  const userAgent = `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${CHROME_FULL_VERSION} Safari/537.36`;
  const props = {
    os: 'Windows',
    browser: 'Chrome',
    device: '',
    system_locale: 'en-US',
    browser_user_agent: userAgent,
    browser_version: CHROME_FULL_VERSION,
    os_version: '10',
    referrer: '',
    referring_domain: '',
    referrer_current: '',
    referring_domain_current: '',
    release_channel: 'stable',
    client_build_number: CLIENT_BUILD_NUMBER,
    client_event_source: null,
    design_id: 0,
  };
  return Buffer.from(JSON.stringify(props)).toString('base64');
}

function buildBrowserHeaders(token: string): Record<string, string> {
  return {
    Accept: '*/*',
    'Accept-Language': 'en-US,en;q=0.9',
    'Content-Type': 'application/json',
    Origin: 'https://discord.com',
    Referer: 'https://discord.com/channels/@me',
    'Sec-Ch-Ua': `"Chromium";v="${CHROME_VERSION}", "Not_A Brand";v="24", "Google Chrome";v="${CHROME_VERSION}"`,
    'Sec-Ch-Ua-Mobile': '?0',
    'Sec-Ch-Ua-Platform': '"Windows"',
    'Sec-Fetch-Dest': 'empty',
    'Sec-Fetch-Mode': 'cors',
    'Sec-Fetch-Site': 'same-origin',
    'User-Agent': `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${CHROME_FULL_VERSION} Safari/537.36`,
    'X-Discord-Locale': 'en-US',
    'X-Discord-Timezone': 'Asia/Ho_Chi_Minh',
    'X-Super-Properties': buildSuperProperties(),
    Authorization: token,
  };
}

export function validateProxyUrl(raw?: string): string | undefined {
  if (!raw || !raw.trim()) return undefined;
  const trimmed = raw.trim();
  const parsed = new URL(trimmed);
  if (!['http:', 'https:', 'socks4:', 'socks5:', 'socks5h:'].includes(parsed.protocol)) {
    throw new Error('Proxy URL phải bắt đầu bằng http://, https://, socks4:// hoặc socks5://');
  }
  return trimmed;
}

/**
 * TLS Stealth HTTP Client powered by got-scraping (Pure-JS HTTP/2 + Chrome TLS cipher suite ordering + Proxy).
 * Works on every Linux/Hostinger server with zero native binary/glibc issues.
 */
class DiscordStealthClient {
  private token: string;
  private proxyUrl: string | undefined;
  private cookies = new Map<string, string>();
  private gotScrapingFn: ((options: Record<string, unknown>) => Promise<{
    statusCode: number;
    httpVersion?: string;
    headers: Record<string, string | string[] | undefined>;
    body: string;
  }>) | null = null;
  private engineInitialized = false;
  public engineName = 'initializing';
  private warmedUp = false;
  private isCancelled: () => boolean;
  private onLog: (level: InfraJobLog['level'], msg: string) => void;
  private onStat: (key: 'requests_made' | 'rate_limits_hit' | 'errors') => void;

  constructor(
    token: string,
    proxyUrl: string | undefined,
    isCancelled: () => boolean,
    onLog: (level: InfraJobLog['level'], msg: string) => void,
    onStat: (key: 'requests_made' | 'rate_limits_hit' | 'errors') => void
  ) {
    this.token = token;
    this.proxyUrl = proxyUrl;
    this.isCancelled = isCancelled;
    this.onLog = onLog;
    this.onStat = onStat;
  }

  private async ensureEngine(): Promise<void> {
    if (this.engineInitialized) return;
    this.engineInitialized = true;
    try {
      const mod = await import('got-scraping');
      this.gotScrapingFn = mod.gotScraping as unknown as typeof this.gotScrapingFn;
      this.engineName = 'got-scraping-h2-chrome131';
    } catch (err) {
      this.gotScrapingFn = null;
      this.engineName = 'node-fetch-fallback';
      this.onLog(
        'warn',
        `Không thể nạp got-scraping (${err instanceof Error ? err.message : String(err)}), dùng fallback fetch.`
      );
    }
  }

  private getCookieHeader(): string | undefined {
    if (this.cookies.size === 0) return undefined;
    return Array.from(this.cookies.entries())
      .map(([k, v]) => `${k}=${v}`)
      .join('; ');
  }

  private captureCookiesFromRaw(setCookies: string[]): void {
    for (const raw of setCookies) {
      const firstPart = raw.split(';')[0];
      const eq = firstPart.indexOf('=');
      if (eq > 0) {
        const name = firstPart.slice(0, eq).trim();
        const val = firstPart.slice(eq + 1).trim();
        if (name && val) this.cookies.set(name, val);
      }
    }
  }

  private async doFetch(
    url: string,
    method: 'GET' | 'POST' | 'DELETE' | 'PATCH',
    headers: Record<string, string>,
    body?: string
  ): Promise<{ ok: boolean; status: number; text: () => Promise<string>; json: () => Promise<any> }> {
    await this.ensureEngine();
    const cookieHeader = this.getCookieHeader();
    const mergedHeaders = cookieHeader ? { ...headers, Cookie: cookieHeader } : headers;

    if (this.gotScrapingFn) {
      const resp = await this.gotScrapingFn({
        url,
        method,
        headers: mergedHeaders,
        body,
        http2: true,
        throwHttpErrors: false,
        followRedirect: true,
        timeout: { request: 20_000 },
        headerGeneratorOptions: {
          browsers: [{ name: 'chrome', minVersion: 130, maxVersion: 132 }],
          operatingSystems: ['windows'],
          devices: ['desktop'],
        },
        ...(this.proxyUrl ? { proxyUrl: this.proxyUrl } : {}),
      });
      const sc = resp.headers['set-cookie'];
      if (Array.isArray(sc)) this.captureCookiesFromRaw(sc);
      else if (typeof sc === 'string') this.captureCookiesFromRaw([sc]);

      const rawBody = typeof resp.body === 'string' ? resp.body : String(resp.body ?? '');
      return {
        ok: resp.statusCode >= 200 && resp.statusCode < 300,
        status: resp.statusCode,
        text: async () => rawBody,
        json: async () => JSON.parse(rawBody),
      };
    }

    const resp = await fetch(url, {
      method,
      headers: mergedHeaders,
      body,
      redirect: 'follow',
    });
    const anyHeaders = resp.headers as Headers & { getSetCookie?: () => string[] };
    const setCookies = typeof anyHeaders.getSetCookie === 'function' ? anyHeaders.getSetCookie() : [];
    this.captureCookiesFromRaw(setCookies);
    return resp;
  }

  async sleep(ms: number): Promise<boolean> {
    const end = Date.now() + Math.max(0, ms);
    while (Date.now() < end) {
      if (this.isCancelled()) return false;
      const chunk = Math.min(250, end - Date.now());
      await new Promise((r) => setTimeout(r, chunk));
    }
    return !this.isCancelled();
  }

  async warmup(): Promise<void> {
    if (this.warmedUp) return;
    await this.ensureEngine();
    this.onLog('info', `TLS Engine: ${this.engineName} — Warming up session (giả lập Chrome 131 mở Discord)...`);
    try {
      const res = await this.doFetch('https://discord.com/app', 'GET', {
        'User-Agent': `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${CHROME_FULL_VERSION} Safari/537.36`,
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.9',
      });
      // Drain body cleanly
      await res.text().catch(() => '');
      const cfNames = ['__dcfduid', '__sdcfduid', '__cfruid'].filter((k) => this.cookies.has(k));
      if (cfNames.length > 0) {
        this.onLog('info', `Đã thu thập cookies: ${cfNames.join(', ')}`);
      }
      await this.sleep(randFloat(500, 1500));

      const expRes = await this.doFetch(`${API_BASE}/experiments`, 'GET', buildBrowserHeaders(this.token));
      await expRes.text().catch(() => '');
      await this.sleep(randFloat(300, 800));
    } catch (err) {
      this.onLog('warn', `Warmup warning (non-fatal): ${err instanceof Error ? err.message : String(err)}`);
    }
    this.warmedUp = true;
  }

  async request(
    method: 'GET' | 'POST' | 'DELETE' | 'PATCH',
    endpoint: string,
    body?: Record<string, unknown>
  ): Promise<{ ok: boolean; status: number; data: any; checkpoint?: boolean; checkpointMsg?: string }> {
    const url = `${API_BASE}${endpoint}`;
    const maxRetries = 5;
    let backoffMs = 1000;

    for (let attempt = 0; attempt < maxRetries; attempt++) {
      if (this.isCancelled()) {
        return { ok: false, status: 0, data: null };
      }

      this.onStat('requests_made');
      try {
        const res = await this.doFetch(
          url,
          method,
          buildBrowserHeaders(this.token),
          body ? JSON.stringify(body) : undefined
        );

        if (res.status === 429) {
          this.onStat('rate_limits_hit');
          let retryAfter = 5.0;
          try {
            const j = (await res.json()) as { retry_after?: number };
            if (typeof j.retry_after === 'number') retryAfter = j.retry_after;
          } catch {
            // ignore
          }
          const waitSec = retryAfter + randFloat(0.5, 2.0);
          this.onLog('warn', `[429] Rate limited trên ${endpoint}, chờ ${waitSec.toFixed(1)}s (lần ${attempt + 1}/${maxRetries})...`);
          const cont = await this.sleep(waitSec * 1000);
          if (!cont) return { ok: false, status: 429, data: null };
          continue;
        }

        if (res.status >= 500) {
          this.onStat('errors');
          this.onLog('warn', `Discord server error ${res.status}, thử lại sau ${(backoffMs / 1000).toFixed(1)}s...`);
          const cont = await this.sleep(backoffMs);
          if (!cont) return { ok: false, status: res.status, data: null };
          backoffMs *= 2;
          continue;
        }

        let data: any = null;
        const text = await res.text();
        if (text) {
          try {
            data = JSON.parse(text);
          } catch {
            data = text;
          }
        }

        // HTTP 401 mid-session usually means Discord triggered checkpoint / session revoked (e.g. datacenter IP mismatch)
        if (res.status === 401) {
          return {
            ok: false,
            status: 401,
            data,
            checkpoint: true,
            checkpointMsg:
              'Discord trả về HTTP 401 (Token bị khóa tạm thời / Checkpoint). Nếu đang chạy trên IP Hostinger (datacenter), hãy điền Proxy IP dân cư VN hoặc chạy script Python trên máy cá nhân rồi nạp file JSON.',
          };
        }

        if (res.status === 403) {
          const code = typeof data === 'object' && data ? Number(data.code || 0) : 0;
          const msg = typeof data === 'object' && data ? String(data.message || '') : String(data || '');
          if (code === 40002 || msg.toLowerCase().includes('captcha') || msg.toLowerCase().includes('verify')) {
            return {
              ok: false,
              status: 403,
              data,
              checkpoint: true,
              checkpointMsg: msg || 'Discord yêu cầu xác minh Captcha / Checkpoint (code 40002).',
            };
          }
          this.onStat('errors');
          return { ok: false, status: 403, data };
        }

        return { ok: res.ok, status: res.status, data };
      } catch (err) {
        this.onStat('errors');
        this.onLog('warn', `Lỗi mạng (${err instanceof Error ? err.message : String(err)}), thử lại sau ${(backoffMs / 1000).toFixed(1)}s...`);
        const cont = await this.sleep(backoffMs);
        if (!cont) return { ok: false, status: 0, data: null };
        backoffMs *= 2;
      }
    }

    return { ok: false, status: 0, data: null };
  }
}

export async function verifyDiscordInfraToken(
  token: string,
  guildId?: string,
  proxyUrl?: string
): Promise<{
  valid: boolean;
  tls_engine: string;
  user?: { id: string; username: string; global_name?: string | null };
  guild?: { id: string; name: string; owner_id?: string };
  error?: string;
}> {
  let cleanProxy: string | undefined;
  try {
    cleanProxy = validateProxyUrl(proxyUrl);
  } catch (err) {
    return {
      valid: false,
      tls_engine: 'got-scraping-h2-chrome131',
      error: err instanceof Error ? err.message : 'Proxy URL không hợp lệ.',
    };
  }

  const client = new DiscordStealthClient(
    token.trim(),
    cleanProxy,
    () => false,
    () => {},
    () => {}
  );
  await client.warmup();
  const me = await client.request('GET', '/users/@me');
  if (!me.ok || !me.data?.id) {
    return {
      valid: false,
      tls_engine: client.engineName,
      error: `Token không hợp lệ hoặc đã hết hạn (HTTP ${me.status}). Lưu ý: dùng Authorization token, không dùng cookie trình duyệt.`,
    };
  }
  const user = {
    id: String(me.data.id),
    username: String(me.data.username || 'unknown'),
    global_name: me.data.global_name ?? null,
  };

  if (guildId && guildId.trim()) {
    const g = await client.request('GET', `/guilds/${guildId.trim()}`);
    if (!g.ok || !g.data?.id) {
      return {
        valid: false,
        tls_engine: client.engineName,
        user,
        error: `Token hợp lệ (${user.username}) nhưng không truy cập được Guild ID ${guildId.trim()} (HTTP ${g.status}).`,
      };
    }
    return {
      valid: true,
      tls_engine: client.engineName,
      user,
      guild: {
        id: String(g.data.id),
        name: String(g.data.name || ''),
        owner_id: g.data.owner_id ? String(g.data.owner_id) : undefined,
      },
    };
  }

  return { valid: true, tls_engine: client.engineName, user };
}

function toPublicJob(job: InfraBuildJobInternal): InfraBuildJobPublic {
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
    servers_count: job.servers.length,
  };
}

export function listInfraBuildJobs(): InfraBuildJobPublic[] {
  return Array.from(jobs.values())
    .sort((a, b) => b.started_at.localeCompare(a.started_at))
    .map(toPublicJob);
}

export function getInfraBuildJob(jobId: string): InfraBuildJobPublic | null {
  const job = jobs.get(jobId);
  return job ? toPublicJob(job) : null;
}

export function cancelInfraBuildJob(jobId: string): InfraBuildJobPublic | null {
  const job = jobs.get(jobId);
  if (!job) return null;
  if (job.status === 'running') {
    job.cancelled = true;
    job.updated_at = new Date().toISOString();
    appendLog(job, 'warn', 'Đang dừng tiến trình theo yêu cầu Admin...');
  }
  return toPublicJob(job);
}

export function exportInfraBuildJobJson(jobId: string): Record<string, unknown> | null {
  const job = jobs.get(jobId);
  if (!job) return null;
  const totalChannels = job.servers.reduce((acc, s) => acc + s.channels.length, 0);
  const totalWebhooks = job.servers.reduce(
    (acc, s) => acc + s.channels.reduce((cAcc, ch) => cAcc + ch.webhooks.length, 0),
    0
  );
  return {
    version: 'v3-tls-stealth-web',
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
          url: w.url,
        })),
      })),
    })),
  };
}

function appendLog(job: InfraBuildJobInternal, level: InfraJobLog['level'], message: string): void {
  job.logs.push({
    ts: new Date().toISOString(),
    level,
    message,
  });
  if (job.logs.length > MAX_LOGS_PER_JOB) {
    job.logs.splice(0, job.logs.length - MAX_LOGS_PER_JOB);
  }
  job.updated_at = new Date().toISOString();
}

function generateServerName(): string {
  if (Math.random() < 0.7) {
    return pick(SERVER_NAME_POOLS);
  }
  const adj = pick(['Alpha', 'Beta', 'Gamma', 'Delta', 'Sigma', 'Prime', 'Neo', 'Meta', 'Hyper', 'Ultra']);
  const noun = pick(['Labs', 'Systems', 'Core', 'Hub', 'Network', 'Cloud', 'Platform', 'Ops', 'Stack', 'Grid']);
  return Math.random() > 0.6 ? `${adj} ${noun} ${randInt(1, 99)}` : `${adj} ${noun}`;
}

function generateChannelName(used: Set<string>): string {
  for (let i = 0; i < 100; i++) {
    let name: string;
    if (Math.random() < 0.7) {
      name = pick(CHANNEL_NAME_POOLS);
      if (used.has(name)) {
        const suffix = pick([
          `-${randInt(1, 99)}`,
          `-${pick(['v2', 'v3', 'prod', 'staging', 'dev'])}`,
          `-${String.fromCharCode(97 + randInt(0, 25))}${randInt(1, 9)}`,
        ]);
        name += suffix;
      }
    } else {
      const prefix = pick(['svc', 'app', 'node', 'worker', 'agent', 'relay', 'proc']);
      const suffix = pick(['log', 'data', 'sync', 'out', 'feed', 'stream', 'pipe']);
      name = `${prefix}-${suffix}-${String(randInt(1, 999)).padStart(3, '0')}`;
    }
    if (!used.has(name)) {
      used.add(name);
      return name;
    }
  }
  const fallback = `ch-${crypto.randomBytes(4).toString('hex')}`;
  used.add(fallback);
  return fallback;
}

function generateWebhookName(used: Set<string>): string {
  for (let i = 0; i < 100; i++) {
    let name: string;
    if (Math.random() < 0.7) {
      name = pick(WEBHOOK_NAME_POOLS);
      if (used.has(name)) {
        const suffix = pick([
          ` #${randInt(2, 9)}`,
          ` v${randInt(2, 5)}`,
          ` (${pick(['prod', 'staging', 'dev'])})`,
        ]);
        name += suffix;
      }
    } else {
      const adj = pick(['Auto', 'Smart', 'Fast', 'Quick', 'Live', 'Real']);
      const noun = pick(['Agent', 'Worker', 'Handler', 'Processor', 'Runner', 'Service']);
      name = `${adj} ${noun}`;
    }
    if (!used.has(name)) {
      used.add(name);
      return name;
    }
  }
  const fallback = `Hook-${crypto.randomBytes(3).toString('hex')}`;
  used.add(fallback);
  return fallback;
}

export function startInfraBuildJob(
  req: InfraBuildRequest,
  onWebhooksCreated?: (webhooks: InfraWebhookItem[]) => number
): InfraBuildJobPublic {
  const cleanProxy = validateProxyUrl(req.proxyUrl);

  if (jobs.size >= MAX_STORED_JOBS) {
    const oldest = Array.from(jobs.values())
      .filter((j) => j.status !== 'running')
      .sort((a, b) => a.started_at.localeCompare(b.started_at))[0];
    if (oldest) jobs.delete(oldest.id);
  }

  const numServers = req.mode === 'create_guilds' ? Math.min(10, Math.max(1, req.numServers || 1)) : 1;
  const channelsPerServer = Math.min(500, Math.max(1, req.channelsPerServer || 10));
  const webhooksPerChannel = Math.min(15, Math.max(1, req.webhooksPerChannel || 5));
  const timeoutSec = Math.min(30, Math.max(1, req.timeoutSec || 3));

  const now = new Date().toISOString();
  const id = `infra_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`;

  const job: InfraBuildJobInternal = {
    id,
    status: 'running',
    mode: req.mode,
    tls_engine: 'got-scraping-h2-chrome131',
    using_proxy: Boolean(cleanProxy),
    guild_id: req.mode === 'existing_guild' ? (req.guildId?.trim() || null) : null,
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
      total_webhooks: numServers * channelsPerServer * webhooksPerChannel,
    },
    progress: {
      servers_done: 0,
      channels_done: 0,
      webhooks_created: 0,
      webhooks_imported: 0,
      requests_made: 0,
      rate_limits_hit: 0,
      errors: 0,
      current_step: 'Đang khởi tạo...',
    },
    logs: [],
    servers_count: 0,
  };

  jobs.set(id, job);

  void runJob(job, req.token.trim(), cleanProxy, onWebhooksCreated);

  return toPublicJob(job);
}

async function runJob(
  job: InfraBuildJobInternal,
  token: string,
  proxyUrl: string | undefined,
  onWebhooksCreated?: (webhooks: InfraWebhookItem[]) => number
): Promise<void> {
  const client = new DiscordStealthClient(
    token,
    proxyUrl,
    () => job.cancelled,
    (level, msg) => appendLog(job, level, msg),
    (statKey) => {
      job.progress[statKey] += 1;
      job.updated_at = new Date().toISOString();
    }
  );
  job.tls_engine = client.engineName;

  const smartDelay = async (multiplier = 1.0): Promise<boolean> => {
    const base = job.timeout_sec * multiplier;
    const jitter = base * 0.3;
    const delaySec = Math.max(0.5, base + randFloat(-jitter, jitter));
    return client.sleep(delaySec * 1000);
  };

  const handleCheckpoint = (msg?: string): void => {
    job.status = 'checkpoint';
    job.error = msg || 'Discord yêu cầu Captcha / Checkpoint. Đã dừng an toàn và giữ lại các webhook đã tạo.';
    job.progress.current_step = 'Tạm dừng do Checkpoint';
    job.finished_at = new Date().toISOString();
    appendLog(job, 'error', `CHECKPOINT DETECTED: ${job.error}`);
  };

  try {
    if (proxyUrl) {
      appendLog(job, 'info', 'Đang kết nối qua Proxy tùy chỉnh (ẩn thông tin xác thực).');
    }
    job.progress.current_step = 'Warmup & xác thực token...';
    await client.warmup();
    job.tls_engine = client.engineName;
    if (job.cancelled) throw new Error('CANCELLED');

    const me = await client.request('GET', '/users/@me');
    if (me.checkpoint) {
      handleCheckpoint(me.checkpointMsg);
      return;
    }
    if (!me.ok || !me.data?.id) {
      throw new Error(`Token không hợp lệ (HTTP ${me.status}). Hãy dùng Authorization token từ DevTools Network.`);
    }
    appendLog(job, 'success', `Đã đăng nhập: ${me.data.username} (ID: ${me.data.id})`);
    if (!(await smartDelay(1.0))) throw new Error('CANCELLED');

    const { num_servers, channels_per_server, webhooks_per_channel } = job.plan;

    for (let s = 0; s < num_servers; s++) {
      if (job.cancelled) throw new Error('CANCELLED');

      let guildId = job.guild_id || '';
      let guildName = '';

      if (job.mode === 'create_guilds') {
        job.progress.current_step = `Đang tạo server ${s + 1}/${num_servers}...`;
        const serverName = generateServerName();
        appendLog(job, 'info', `[Server ${s + 1}/${num_servers}] Đang tạo server "${serverName}"...`);
        const gRes = await client.request('POST', '/guilds', {
          name: serverName,
          icon: null,
          channels: [],
          guild_template_code: '2TffvPucqHkN',
        });
        if (gRes.checkpoint) {
          handleCheckpoint(gRes.checkpointMsg);
          return;
        }
        if (!gRes.ok || !gRes.data?.id) {
          appendLog(job, 'error', `Không thể tạo server "${serverName}" (HTTP ${gRes.status}). Bỏ qua server này.`);
          if (!(await smartDelay(5.0))) throw new Error('CANCELLED');
          continue;
        }
        guildId = String(gRes.data.id);
        guildName = String(gRes.data.name || serverName);
        appendLog(job, 'success', `Đã tạo server "${guildName}" (ID: ${guildId})`);
        // Match discord_infra_builder.py: 3.0x delay after guild creation
        if (!(await smartDelay(3.0))) throw new Error('CANCELLED');

        // Cleanup default text channels
        const listRes = await client.request('GET', `/guilds/${guildId}/channels`);
        if (listRes.checkpoint) {
          handleCheckpoint(listRes.checkpointMsg);
          return;
        }
        if (listRes.ok && Array.isArray(listRes.data)) {
          for (const ch of listRes.data) {
            if (job.cancelled) throw new Error('CANCELLED');
            if (ch.type === CHANNEL_TYPE_TEXT) {
              const delRes = await client.request('DELETE', `/channels/${ch.id}`);
              if (delRes.checkpoint) {
                handleCheckpoint(delRes.checkpointMsg);
                return;
              }
              if (delRes.ok) {
                appendLog(job, 'info', `Đã xóa kênh mặc định #${ch.name}`);
              }
              if (!(await smartDelay(0.5))) throw new Error('CANCELLED');
            }
          }
        }
        // Match discord_infra_builder.py: 1.5x delay after cleanup
        if (!(await smartDelay(1.5))) throw new Error('CANCELLED');
      } else {
        job.progress.current_step = `Đang kiểm tra server ${guildId}...`;
        const gRes = await client.request('GET', `/guilds/${guildId}`);
        if (gRes.checkpoint) {
          handleCheckpoint(gRes.checkpointMsg);
          return;
        }
        if (!gRes.ok || !gRes.data?.id) {
          throw new Error(`Không truy cập được Guild ID ${guildId} (HTTP ${gRes.status}).`);
        }
        guildName = String(gRes.data.name || guildId);
        appendLog(job, 'success', `Kết nối server: ${guildName} (${guildId})`);
        if (!(await smartDelay(1.0))) throw new Error('CANCELLED');
      }

      const serverEntry: InfraServerItem = {
        guild_id: guildId,
        guild_name: guildName,
        category_id: null,
        category_name: null,
        channels: [],
      };
      job.servers.push(serverEntry);
      job.servers_count = job.servers.length;

      // Optional category
      if (job.use_category) {
        let catName = pick([
          'Infrastructure', 'Services', 'Backend', 'System',
          'Operations', 'Platform', 'Core', 'Internal', 'Monitoring', 'DevOps',
        ]);
        if (Math.random() > 0.5) {
          catName += ` ${pick(['Logs', 'Data', 'Ops', 'Hub'])}`;
        }
        job.progress.current_step = `Tạo category "${catName}"...`;
        const catRes = await client.request('POST', `/guilds/${guildId}/channels`, {
          name: catName,
          type: CHANNEL_TYPE_CATEGORY,
        });
        if (catRes.checkpoint) {
          handleCheckpoint(catRes.checkpointMsg);
          return;
        }
        if (catRes.ok && catRes.data?.id) {
          serverEntry.category_id = String(catRes.data.id);
          serverEntry.category_name = String(catRes.data.name || catName);
          appendLog(job, 'success', `Đã tạo category "${serverEntry.category_name}"`);
        } else {
          appendLog(job, 'warn', `Không tạo được category (HTTP ${catRes.status}), sẽ tạo kênh ở root.`);
        }
        // Match discord_infra_builder.py: 1.5x delay after category
        if (!(await smartDelay(1.5))) throw new Error('CANCELLED');
      }

      const usedChannelNames = new Set<string>();

      for (let c = 0; c < channels_per_server; c++) {
        if (job.cancelled) throw new Error('CANCELLED');
        const chNum = c + 1;
        // Exact ramp-up curve from discord_infra_builder.py
        const delayMult = chNum <= 3 ? 2.0 : chNum <= 10 ? 1.5 : 1.0;

        const chName = generateChannelName(usedChannelNames);
        job.progress.current_step = `[Server ${s + 1}/${num_servers}] Tạo kênh ${chNum}/${channels_per_server} (#${chName})...`;

        const payload: Record<string, unknown> = {
          name: chName,
          type: CHANNEL_TYPE_TEXT,
        };
        if (serverEntry.category_id) {
          payload.parent_id = serverEntry.category_id;
        }

        const chRes = await client.request('POST', `/guilds/${guildId}/channels`, payload);
        if (chRes.checkpoint) {
          handleCheckpoint(chRes.checkpointMsg);
          return;
        }
        if (!chRes.ok || !chRes.data?.id) {
          appendLog(job, 'error', `Lỗi tạo kênh #${chName} (HTTP ${chRes.status}), bỏ qua.`);
          if (!(await smartDelay(delayMult * 2.0))) throw new Error('CANCELLED');
          continue;
        }

        const channelId = String(chRes.data.id);
        const channelItem: InfraChannelItem = {
          id: channelId,
          name: String(chRes.data.name || chName),
          webhooks: [],
          created_at: new Date().toISOString(),
        };
        serverEntry.channels.push(channelItem);
        job.progress.channels_done += 1;
        appendLog(job, 'info', `Đã tạo kênh #${channelItem.name} (${channelId})`);

        // Match discord_infra_builder.py: delay_mult * 1.2 before creating webhooks
        if (!(await smartDelay(delayMult * 1.2))) throw new Error('CANCELLED');

        const usedWebhookNames = new Set<string>();
        let channelCreatedCount = 0;

        for (let w = 0; w < webhooks_per_channel; w++) {
          if (job.cancelled) throw new Error('CANCELLED');
          const whName = generateWebhookName(usedWebhookNames);
          job.progress.current_step = `#${channelItem.name}: tạo webhook ${w + 1}/${webhooks_per_channel}...`;

          const whRes = await client.request('POST', `/channels/${channelId}/webhooks`, {
            name: whName,
          });
          if (whRes.checkpoint) {
            handleCheckpoint(whRes.checkpointMsg);
            return;
          }
          if (whRes.ok && whRes.data?.id && whRes.data?.token) {
            const whItem: InfraWebhookItem = {
              id: String(whRes.data.id),
              name: String(whRes.data.name || whName),
              token: String(whRes.data.token),
              url: `https://discord.com/api/webhooks/${whRes.data.id}/${whRes.data.token}`,
              channel_id: channelId,
            };
            channelItem.webhooks.push(whItem);
            channelCreatedCount += 1;
            job.progress.webhooks_created += 1;

            // Flush immediately to pool so no webhook is ever lost on cancel/checkpoint
            if (job.auto_import_to_pool && onWebhooksCreated) {
              const added = onWebhooksCreated([whItem]);
              job.progress.webhooks_imported += added;
            }
          } else {
            appendLog(job, 'warn', `Lỗi tạo webhook "${whName}" trên #${channelItem.name} (HTTP ${whRes.status})`);
          }

          if (w < webhooks_per_channel - 1) {
            if (!(await smartDelay(delayMult * 0.6))) throw new Error('CANCELLED');
          }
        }

        appendLog(
          job,
          'success',
          `#${channelItem.name}: hoàn tất ${channelCreatedCount} webhook${job.auto_import_to_pool ? ' (đã nạp Pool)' : ''}`
        );

        // Micro-break every 5 channels (match discord_infra_builder.py: 5-15s)
        if (chNum % 5 === 0 && c < channels_per_server - 1) {
          const breakSec = randFloat(5, 15);
          job.progress.current_step = `Nghỉ ngắn ${breakSec.toFixed(0)}s chống rate-limit...`;
          appendLog(job, 'info', `Micro-break ${breakSec.toFixed(1)}s sau ${chNum} kênh`);
          if (!(await client.sleep(breakSec * 1000))) throw new Error('CANCELLED');
        } else if (c < channels_per_server - 1) {
          if (!(await smartDelay(delayMult))) throw new Error('CANCELLED');
        }
      }

      job.progress.servers_done += 1;

      if (s < num_servers - 1) {
        const interBreak = randFloat(10, 25);
        job.progress.current_step = `Nghỉ ${interBreak.toFixed(0)}s trước khi tạo server tiếp theo...`;
        appendLog(job, 'info', `Inter-server break: ${interBreak.toFixed(1)}s`);
        if (!(await client.sleep(interBreak * 1000))) throw new Error('CANCELLED');
      }
    }

    job.status = 'completed';
    job.progress.current_step = 'Hoàn tất!';
    job.finished_at = new Date().toISOString();
    appendLog(
      job,
      'success',
      `HOÀN TẤT: ${job.progress.servers_done} server, ${job.progress.channels_done} kênh, ${job.progress.webhooks_created} webhook (đã nạp ${job.progress.webhooks_imported} vào Pool).`
    );
  } catch (err) {
    if (job.cancelled || (err instanceof Error && err.message === 'CANCELLED')) {
      job.status = 'cancelled';
      job.progress.current_step = 'Đã dừng bởi Admin';
      job.finished_at = new Date().toISOString();
      appendLog(
        job,
        'warn',
        `Đã dừng tiến trình. Đã tạo ${job.progress.webhooks_created} webhook (đã nạp ${job.progress.webhooks_imported} vào Pool).`
      );
    } else {
      job.status = 'failed';
      job.error = err instanceof Error ? err.message : String(err);
      job.progress.current_step = 'Lỗi';
      job.finished_at = new Date().toISOString();
      appendLog(job, 'error', `Lỗi: ${job.error}`);
    }
  }
}
