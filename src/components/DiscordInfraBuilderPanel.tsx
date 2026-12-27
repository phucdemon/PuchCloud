import React, { useEffect, useRef, useState } from 'react';
import {
  Sparkles,
  Server,
  ShieldCheck,
  Play,
  Square,
  Download,
  CheckCircle2,
  AlertTriangle,
  Terminal,
  RefreshCw,
  FolderTree,
  Webhook,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import type { Language } from '../types/discloud';

interface InfraJobLog {
  ts: string;
  level: 'info' | 'success' | 'warn' | 'error';
  message: string;
}

interface InfraBuildJob {
  id: string;
  status: 'running' | 'completed' | 'cancelled' | 'checkpoint' | 'failed';
  mode: 'existing_guild' | 'create_guilds';
  tls_engine?: string;
  using_proxy?: boolean;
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

export const DiscordInfraBuilderPanel: React.FC<{
  lang: Language;
  onWebhooksImported?: () => void;
}> = ({ lang, onWebhooksImported }) => {
  const isVi = lang === 'vi';

  const [token, setToken] = useState('');
  const [proxyUrl, setProxyUrl] = useState('');
  const [mode, setMode] = useState<'create_guilds' | 'existing_guild'>('create_guilds');
  const [guildId, setGuildId] = useState('');
  const [numServers, setNumServers] = useState('1');
  const [channelsPerServer, setChannelsPerServer] = useState('10');
  const [webhooksPerChannel, setWebhooksPerChannel] = useState('5');
  const [timeoutSec, setTimeoutSec] = useState('3');
  const [useCategory, setUseCategory] = useState(true);
  const [autoImport, setAutoImport] = useState(true);

  const [verifying, setVerifying] = useState(false);
  const [verifyInfo, setVerifyInfo] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [activeJob, setActiveJob] = useState<InfraBuildJob | null>(null);
  const lastImportedRef = useRef(0);
  const logsEndRef = useRef<HTMLDivElement>(null);

  // Load latest job on mount
  useEffect(() => {
    apiRequest<{ jobs: InfraBuildJob[] }>('/api/v1/admin/discord-infra/jobs')
      .then((res) => {
        if (res.jobs && res.jobs.length > 0) {
          setActiveJob(res.jobs[0]);
          lastImportedRef.current = res.jobs[0].progress.webhooks_imported;
        }
      })
      .catch(() => {});
  }, []);

  // Poll active running job every 1.5s
  useEffect(() => {
    if (!activeJob || activeJob.status !== 'running') return;
    const timer = window.setInterval(async () => {
      try {
        const res = await apiRequest<{ job: InfraBuildJob }>(
          `/api/v1/admin/discord-infra/jobs/${activeJob.id}`
        );
        setActiveJob(res.job);
        if (res.job.progress.webhooks_imported > lastImportedRef.current) {
          lastImportedRef.current = res.job.progress.webhooks_imported;
          onWebhooksImported?.();
        }
        if (res.job.status !== 'running') {
          onWebhooksImported?.();
        }
      } catch {
        // ignore transient polling errors
      }
    }, 1500);
    return () => window.clearInterval(timer);
  }, [activeJob?.id, activeJob?.status, onWebhooksImported]);

  // Auto-scroll log console
  useEffect(() => {
    logsEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, [activeJob?.logs.length]);

  const totalPlannedWebhooks =
    (mode === 'create_guilds' ? Math.max(1, Number(numServers) || 1) : 1) *
    Math.max(1, Number(channelsPerServer) || 1) *
    Math.max(1, Number(webhooksPerChannel) || 1);

  const handleVerify = async () => {
    if (!token.trim()) {
      setError(isVi ? 'Vui lòng nhập Discord Authorization Token.' : 'Please enter Discord Authorization Token.');
      return;
    }
    setError(null);
    setVerifyInfo(null);
    setVerifying(true);
    try {
      const res = await apiRequest<{
        valid: boolean;
        tls_engine?: string;
        user?: { id: string; username: string };
        guild?: { id: string; name: string };
      }>('/api/v1/admin/discord-infra/verify', {
        method: 'POST',
        body: JSON.stringify({
          token: token.trim(),
          guild_id: mode === 'existing_guild' ? guildId.trim() : undefined,
          proxy_url: proxyUrl.trim() || undefined,
        }),
      });
      const userLabel = res.user ? `${res.user.username} (${res.user.id})` : 'OK';
      const guildLabel = res.guild ? ` • Server: ${res.guild.name}` : '';
      const engLabel = res.tls_engine ? ` • TLS: ${res.tls_engine}` : '';
      setVerifyInfo(
        isVi
          ? `Token hợp lệ: ${userLabel}${guildLabel}${engLabel}`
          : `Token valid: ${userLabel}${guildLabel}${engLabel}`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Verify failed');
    } finally {
      setVerifying(false);
    }
  };

  const handleStart = async () => {
    if (!token.trim()) {
      setError(isVi ? 'Vui lòng nhập Discord Authorization Token.' : 'Please enter Discord Authorization Token.');
      return;
    }
    if (mode === 'existing_guild' && !guildId.trim()) {
      setError(isVi ? 'Vui lòng nhập Guild ID (Server ID).' : 'Please enter Guild ID.');
      return;
    }
    setError(null);
    setStarting(true);
    try {
      const res = await apiRequest<{ job: InfraBuildJob }>('/api/v1/admin/discord-infra/start', {
        method: 'POST',
        body: JSON.stringify({
          token: token.trim(),
          proxy_url: proxyUrl.trim() || undefined,
          mode,
          guild_id: mode === 'existing_guild' ? guildId.trim() : undefined,
          num_servers: mode === 'create_guilds' ? Number(numServers) || 1 : 1,
          channels_per_server: Number(channelsPerServer) || 10,
          webhooks_per_channel: Number(webhooksPerChannel) || 5,
          timeout_sec: Number(timeoutSec) || 3,
          use_category: useCategory,
          auto_import_to_pool: autoImport,
        }),
      });
      lastImportedRef.current = 0;
      setActiveJob(res.job);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to start job');
    } finally {
      setStarting(false);
    }
  };

  const handleCancel = async () => {
    if (!activeJob || activeJob.status !== 'running') return;
    setCancelling(true);
    try {
      const res = await apiRequest<{ job: InfraBuildJob }>(
        `/api/v1/admin/discord-infra/jobs/${activeJob.id}/cancel`,
        { method: 'POST' }
      );
      setActiveJob(res.job);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Cancel failed');
    } finally {
      setCancelling(false);
    }
  };

  const handleExportJson = () => {
    if (!activeJob) return;
    window.open(`/api/v1/admin/discord-infra/jobs/${activeJob.id}/export`, '_blank');
  };

  const isRunning = activeJob?.status === 'running';
  const progressPct =
    activeJob && activeJob.plan.total_webhooks > 0
      ? Math.min(100, Math.round((activeJob.progress.webhooks_created / activeJob.plan.total_webhooks) * 100))
      : 0;

  return (
    <section className="rounded-3xl border border-indigo-200/80 bg-gradient-to-br from-white via-indigo-50/30 to-white p-6 shadow-sm space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="w-11 h-11 rounded-2xl bg-indigo-600 text-white flex items-center justify-center shrink-0 shadow-sm">
            <Sparkles className="w-5 h-5" />
          </div>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h3 className="text-lg font-bold text-slate-900">
                {isVi ? 'Discord Infrastructure Builder (Tự động tạo Server / Kênh / Webhook)' : 'Discord Infrastructure Builder'}
              </h3>
              <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-indigo-100 text-indigo-700">
                Chrome 131 HTTP/2 TLS
              </span>
            </div>
            <p className="text-xs text-slate-500 mt-1">
              {isVi
                ? 'Tự động tạo server, category, kênh và hàng loạt webhook với TLS JA3/JA4 + HTTP/2 giống hệt Chrome 131 (BoringSSL), delay jitter, micro-break và tự nạp ngay từng webhook vào Pool.'
                : 'Auto-create Discord servers, channels, and webhooks with genuine Chrome 131 BoringSSL TLS/HTTP2 fingerprint, jittered delays, micro-breaks, and instant Pool import.'}
            </p>
          </div>
        </div>
      </div>

      {/* Hostinger Datacenter IP Tip */}
      <div className="rounded-2xl border border-amber-200/80 bg-amber-50/70 px-4 py-3 text-xs text-amber-900 space-y-1">
        <div className="font-semibold flex items-center gap-1.5">
          <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
          {isVi ? 'Lưu ý chống Checkpoint khi chạy trên Hosting (Hostinger):' : 'Anti-Checkpoint Tip on Cloud Hosting:'}
        </div>
        <p className="text-[11px] text-amber-800 leading-relaxed">
          {isVi
            ? 'Engine đã giả lập TLS Chrome 131 + HTTP/2 giống hệt bản Python. Tuy nhiên IP máy chủ Hostinger là IP Datacenter nước ngoài nên Discord có thể hỏi Checkpoint nếu khác IP đăng nhập thường ngày. Hãy nhập Proxy IP dân cư VN (HTTP/SOCKS5) bên dưới và đặt Delay ≥ 3–5s (hoặc chạy script Python trên máy cá nhân rồi tải file JSON lên Pool ở mục trên).'
            : 'This builder uses real Chrome 131 BoringSSL TLS + HTTP/2 (matching Python tls_client). However, datacenter IPs (like Hostinger) can still trigger Discord IP-mismatch checkpoints. Supply a residential HTTP/SOCKS5 proxy below and use Delay ≥ 3–5s for best safety.'}
        </p>
      </div>

      {error && (
        <div className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-700 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {verifyInfo && (
        <div className="rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs text-emerald-700 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{verifyInfo}</span>
        </div>
      )}

      {/* Mode toggle */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <button
          type="button"
          disabled={isRunning}
          onClick={() => setMode('create_guilds')}
          className={`p-3.5 rounded-2xl border text-left transition ${
            mode === 'create_guilds'
              ? 'border-indigo-500 bg-indigo-50/70 ring-1 ring-indigo-500'
              : 'border-slate-200 bg-white hover:bg-slate-50'
          } disabled:opacity-60`}
        >
          <div className="flex items-center gap-2 font-semibold text-sm text-slate-900">
            <Server className="w-4 h-4 text-indigo-600" />
            {isVi ? 'Tự tạo Server mới (Khuyến nghị)' : 'Create New Server(s)'}
          </div>
          <p className="text-xs text-slate-500 mt-1">
            {isVi
              ? 'Tự tạo server, xóa kênh mặc định, tạo kênh + webhook ngẫu nhiên.'
              : 'Creates server(s), cleans default channels, builds channels & webhooks.'}
          </p>
        </button>

        <button
          type="button"
          disabled={isRunning}
          onClick={() => setMode('existing_guild')}
          className={`p-3.5 rounded-2xl border text-left transition ${
            mode === 'existing_guild'
              ? 'border-indigo-500 bg-indigo-50/70 ring-1 ring-indigo-500'
              : 'border-slate-200 bg-white hover:bg-slate-50'
          } disabled:opacity-60`}
        >
          <div className="flex items-center gap-2 font-semibold text-sm text-slate-900">
            <FolderTree className="w-4 h-4 text-indigo-600" />
            {isVi ? 'Dùng Server có sẵn (Guild ID)' : 'Use Existing Server (Guild ID)'}
          </div>
          <p className="text-xs text-slate-500 mt-1">
            {isVi
              ? 'Tạo thêm category, kênh và webhook vào server Discord bạn đang sở hữu.'
              : 'Adds category, channels, and webhooks to an existing Discord server.'}
          </p>
        </button>
      </div>

      {/* Form inputs */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="md:col-span-2">
          <label className="block text-xs font-semibold text-slate-700 mb-1.5">
            {isVi ? 'Discord Authorization Token (User Token từ F12 → Network)' : 'Discord Authorization Token'}
          </label>
          <div className="flex flex-col sm:flex-row gap-2">
            <input
              type="password"
              value={token}
              onChange={(e) => setToken(e.target.value)}
              disabled={isRunning}
              placeholder={isVi ? 'Dán Authorization token (KHÔNG phải cookie, KHÔNG lưu vào DB)...' : 'Paste Authorization token (never stored in DB)...'}
              className="flex-1 rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none"
            />
            <button
              type="button"
              onClick={handleVerify}
              disabled={verifying || isRunning || !token.trim()}
              className="px-4 py-2.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 flex items-center justify-center gap-1.5 disabled:opacity-50"
            >
              {verifying ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />}
              {isVi ? 'Kiểm tra Token' : 'Verify Token'}
            </button>
          </div>
          <p className="text-[11px] text-slate-400 mt-1">
            {isVi
              ? 'Token chỉ dùng tạm trong RAM cho phiên tạo hạ tầng này và không bao giờ được lưu xuống database.'
              : 'Token is kept only in memory during the build and never persisted to the database.'}
          </p>
        </div>

        <div className="md:col-span-2">
          <label className="block text-xs font-semibold text-slate-700 mb-1.5">
            {isVi ? 'Proxy IP dân cư (Tùy chọn — rất khuyến nghị khi chạy trên Hostinger)' : 'Residential Proxy URL (Optional — recommended on cloud hosting)'}
          </label>
          <input
            type="text"
            value={proxyUrl}
            onChange={(e) => setProxyUrl(e.target.value)}
            disabled={isRunning}
            placeholder="http://user:pass@ip:port  hoặc  socks5://user:pass@ip:port"
            className="w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 font-mono focus:border-indigo-500 focus:outline-none"
          />
        </div>

        {mode === 'existing_guild' ? (
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">
              Guild ID (Server ID)
            </label>
            <input
              type="text"
              value={guildId}
              onChange={(e) => setGuildId(e.target.value)}
              disabled={isRunning}
              placeholder="1583856698009981081"
              className="w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none"
            />
          </div>
        ) : (
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">
              {isVi ? 'Số Server tạo mới (1–10)' : 'Number of New Servers (1–10)'}
            </label>
            <input
              type="number"
              min={1}
              max={10}
              value={numServers}
              onChange={(e) => setNumServers(e.target.value)}
              disabled={isRunning}
              className="w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none"
            />
          </div>
        )}

        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1.5">
            {isVi ? 'Delay cơ sở giữa các API call (giây)' : 'Base Delay Between Calls (sec)'}
          </label>
          <input
            type="number"
            min={1}
            max={30}
            step={0.5}
            value={timeoutSec}
            onChange={(e) => setTimeoutSec(e.target.value)}
            disabled={isRunning}
            className="w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none"
          />
        </div>

        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1.5">
            {isVi ? 'Số kênh mỗi Server (1–500)' : 'Channels per Server (1–500)'}
          </label>
          <input
            type="number"
            min={1}
            max={500}
            value={channelsPerServer}
            onChange={(e) => setChannelsPerServer(e.target.value)}
            disabled={isRunning}
            className="w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none"
          />
        </div>

        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1.5">
            {isVi ? 'Số Webhook mỗi kênh (1–15)' : 'Webhooks per Channel (1–15)'}
          </label>
          <input
            type="number"
            min={1}
            max={15}
            value={webhooksPerChannel}
            onChange={(e) => setWebhooksPerChannel(e.target.value)}
            disabled={isRunning}
            className="w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none"
          />
        </div>
      </div>

      {/* Checkboxes + summary */}
      <div className="flex flex-wrap items-center justify-between gap-4 pt-1">
        <div className="flex flex-wrap items-center gap-5">
          <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={useCategory}
              onChange={(e) => setUseCategory(e.target.checked)}
              disabled={isRunning}
              className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
            />
            {isVi ? 'Gom kênh vào Category' : 'Group channels in Category'}
          </label>
          <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={autoImport}
              onChange={(e) => setAutoImport(e.target.checked)}
              disabled={isRunning}
              className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
            />
            {isVi ? 'Tự động nạp Webhook vào Pool ngay khi tạo' : 'Auto-import Webhooks into Pool'}
          </label>
        </div>

        <div className="flex items-center gap-2">
          <span className="text-xs text-slate-500">
            {isVi ? 'Dự kiến:' : 'Planned:'}{' '}
            <strong className="text-indigo-700">{totalPlannedWebhooks.toLocaleString()} webhooks</strong>
          </span>
          {!isRunning ? (
            <button
              type="button"
              onClick={handleStart}
              disabled={starting || !token.trim()}
              className="px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold flex items-center gap-2 shadow-sm disabled:opacity-50"
            >
              {starting ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Play className="w-4 h-4" />}
              {isVi ? 'Bắt đầu tạo hạ tầng' : 'Start Building'}
            </button>
          ) : (
            <button
              type="button"
              onClick={handleCancel}
              disabled={cancelling}
              className="px-4 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold flex items-center gap-2 shadow-sm disabled:opacity-50"
            >
              <Square className="w-3.5 h-3.5" />
              {isVi ? 'Dừng an toàn' : 'Stop Safely'}
            </button>
          )}
        </div>
      </div>

      {/* Live Job Progress & Console */}
      {activeJob && (
        <div className="rounded-2xl border border-slate-200 bg-white p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Webhook className="w-4 h-4 text-indigo-600" />
              <span className="text-xs font-bold text-slate-900">
                Job: <span className="font-mono text-slate-600">{activeJob.id}</span>
              </span>
              <span
                className={`px-2 py-0.5 rounded-full text-[11px] font-bold ${
                  activeJob.status === 'running'
                    ? 'bg-indigo-100 text-indigo-700'
                    : activeJob.status === 'completed'
                    ? 'bg-emerald-100 text-emerald-700'
                    : activeJob.status === 'checkpoint'
                    ? 'bg-amber-100 text-amber-800'
                    : activeJob.status === 'cancelled'
                    ? 'bg-slate-200 text-slate-700'
                    : 'bg-rose-100 text-rose-700'
                }`}
              >
                {activeJob.status.toUpperCase()}
              </span>
            </div>

            <button
              type="button"
              onClick={handleExportJson}
              className="px-3 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 text-xs font-semibold text-slate-700 flex items-center gap-1.5"
            >
              <Download className="w-3.5 h-3.5" />
              {isVi ? 'Tải file JSON' : 'Export JSON'}
            </button>
          </div>

          {/* Progress bar */}
          <div className="space-y-1">
            <div className="flex items-center justify-between text-xs">
              <span className="text-slate-600 truncate">{activeJob.progress.current_step}</span>
              <span className="font-bold text-indigo-700">{progressPct}%</span>
            </div>
            <div className="h-2.5 w-full rounded-full bg-slate-100 overflow-hidden">
              <div
                className={`h-full transition-all duration-300 ${
                  activeJob.status === 'failed'
                    ? 'bg-rose-500'
                    : activeJob.status === 'checkpoint'
                    ? 'bg-amber-500'
                    : activeJob.status === 'completed'
                    ? 'bg-emerald-500'
                    : 'bg-indigo-600'
                }`}
                style={{ width: `${progressPct}%` }}
              />
            </div>
          </div>

          {/* Metrics grid */}
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-center">
            <div className="rounded-xl bg-slate-50 p-2">
              <div className="text-[11px] text-slate-500">Servers</div>
              <div className="text-sm font-bold text-slate-900">
                {activeJob.progress.servers_done}/{activeJob.plan.num_servers}
              </div>
            </div>
            <div className="rounded-xl bg-slate-50 p-2">
              <div className="text-[11px] text-slate-500">{isVi ? 'Kênh' : 'Channels'}</div>
              <div className="text-sm font-bold text-slate-900">
                {activeJob.progress.channels_done}/{activeJob.plan.total_channels}
              </div>
            </div>
            <div className="rounded-xl bg-slate-50 p-2">
              <div className="text-[11px] text-slate-500">Webhooks</div>
              <div className="text-sm font-bold text-indigo-700">
                {activeJob.progress.webhooks_created}/{activeJob.plan.total_webhooks}
              </div>
            </div>
            <div className="rounded-xl bg-slate-50 p-2">
              <div className="text-[11px] text-slate-500">{isVi ? 'Đã nạp Pool' : 'Imported'}</div>
              <div className="text-sm font-bold text-emerald-700">
                {activeJob.progress.webhooks_imported}
              </div>
            </div>
            <div className="rounded-xl bg-slate-50 p-2 col-span-2 sm:col-span-1">
              <div className="text-[11px] text-slate-500">429 / Err</div>
              <div className="text-sm font-bold text-amber-700">
                {activeJob.progress.rate_limits_hit} / {activeJob.progress.errors}
              </div>
            </div>
          </div>

          {activeJob.error && (
            <div className="rounded-xl bg-amber-50 border border-amber-200 px-3 py-2 text-xs text-amber-800">
              {activeJob.error}
            </div>
          )}

          {/* Live log console */}
          <div className="rounded-xl bg-slate-950 text-slate-200 p-3 font-mono text-[11px] max-h-48 overflow-y-auto space-y-1">
            <div className="flex items-center gap-1.5 text-slate-400 pb-1 border-b border-slate-800 mb-1">
              <Terminal className="w-3.5 h-3.5" />
              <span>Live Builder Logs ({activeJob.logs.length})</span>
            </div>
            {activeJob.logs.map((log, idx) => (
              <div
                key={`${log.ts}-${idx}`}
                className={
                  log.level === 'error'
                    ? 'text-rose-400'
                    : log.level === 'warn'
                    ? 'text-amber-300'
                    : log.level === 'success'
                    ? 'text-emerald-400'
                    : 'text-slate-300'
                }
              >
                <span className="text-slate-500 mr-2">
                  [{new Date(log.ts).toLocaleTimeString()}]
                </span>
                {log.message}
              </div>
            ))}
            <div ref={logsEndRef} />
          </div>
        </div>
      )}
    </section>
  );
};
