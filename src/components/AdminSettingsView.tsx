import React, { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ShieldCheck,
  Webhook,
  KeyRound,
  HardDrive,
  Globe,
  Sliders,
  Plus,
  Trash2,
  RefreshCw,
  CheckCircle2,
  AlertTriangle,
  Upload,
  Lock,
  Save,
  Power,
  Bot,
  Search,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import { DiscordInfraBuilderPanel } from './DiscordInfraBuilderPanel';
import type { Language } from '../types/discloud';

interface MaskedWebhook {
  id: string;
  label: string;
  webhook_id: string;
  masked_url: string;
  channel_id: string | null;
  enabled: boolean;
  status: string;
  last_error: string | null;
  last_latency_ms: number | null;
  upload_count: number;
}

interface AdminSettingsResponse {
  settings: {
    default_storage_provider_id: string;
    default_chunk_size_bytes: number;
    max_upload_size_bytes: number;
    cache_max_bytes: number;
    encrypt_new_uploads_by_default: boolean;
    default_encryption_password_configured: boolean;
    discord_webhooks: MaskedWebhook[];
    discord_bot_token_configured: boolean;
    discord_bot_token_masked: string;
    discord_auto_refresh_enabled: boolean;
    discord_max_chunk_mb: number;
    discord_rate_limit_delay_ms: number;
    shared_pool_daily_limit: number;
    shared_pool_member_daily_mb: number;
    shared_pool_member_max_concurrency: number;
    shared_pool_member_pacing_ms: number;
    admin_pool_max_concurrency: number;
    public_base_url: string;
    cdn_base_url: string;
    cors_allowed_origins: string;
    allow_public_registration: boolean;
    default_user_quota_bytes: number;
    trash_retention_days: number;
    runtime_port: number;
    alert_cpu_threshold: number;
    alert_ram_threshold: number;
    alert_error_rate_threshold: number;
  };
  providers: Array<{
    id: string;
    name: string;
    provider_type: string;
    is_default: boolean;
    accept_uploads: boolean;
    status: string;
    chunk_size_bytes: number;
  }>;
}

export const AdminSettingsView: React.FC<{
  lang: Language;
  onSettingsChanged?: () => void;
}> = ({ lang, onSettingsChanged }) => {
  const isVi = lang === 'vi';
  const qc = useQueryClient();
  const jsonFileInputRef = useRef<HTMLInputElement>(null);

  const { data, isLoading, refetch } = useQuery({
    queryKey: ['admin-settings'],
    queryFn: () => apiRequest<AdminSettingsResponse>('/api/v1/admin/settings'),
  });

  // Form states initialized from backend
  const [defaultProviderId, setDefaultProviderId] = useState('local-default');
  const [defaultChunkMb, setDefaultChunkMb] = useState('8');
  const [maxUploadGb, setMaxUploadGb] = useState('10');
  const [cacheMaxMb, setCacheMaxMb] = useState('64');
  const [encryptByDefault, setEncryptByDefault] = useState(false);

  const [discordBotToken, setDiscordBotToken] = useState('');
  const [defaultEncPass, setDefaultEncPass] = useState('');
  const [discordAutoRefresh, setDiscordAutoRefresh] = useState(true);
  const [discordMaxChunkMb, setDiscordMaxChunkMb] = useState('8');
  const [discordDelayMs, setDiscordDelayMs] = useState('350');
  const [sharedPoolDailyLimit, setSharedPoolDailyLimit] = useState('100000');
  const [sharedPoolMemberDailyMb, setSharedPoolMemberDailyMb] = useState('2048');
  const [sharedPoolMemberConcurrency, setSharedPoolMemberConcurrency] = useState('1');
  const [sharedPoolMemberPacingMs, setSharedPoolMemberPacingMs] = useState('600');
  const [adminPoolConcurrency, setAdminPoolConcurrency] = useState('10');

  const [publicBaseUrl, setPublicBaseUrl] = useState('');
  const [cdnBaseUrl, setCdnBaseUrl] = useState('');
  const [corsOrigins, setCorsOrigins] = useState('');
  const [allowPublicReg, setAllowPublicReg] = useState(true);
  const [defaultUserQuotaGb, setDefaultUserQuotaGb] = useState('50');
  const [trashDays, setTrashDays] = useState('30');

  const [alertCpu, setAlertCpu] = useState('85');
  const [alertRam, setAlertRam] = useState('85');
  const [alertErr, setAlertErr] = useState('5');

  // Webhook input & feedback
  const [webhooksInput, setWebhooksInput] = useState('');
  const [webhookSearch, setWebhookSearch] = useState('');
  const [confirmClearPool, setConfirmClearPool] = useState(false);
  const [clearingPool, setClearingPool] = useState(false);
  const [saving, setSaving] = useState(false);
  const [addingWebhooks, setAddingWebhooks] = useState(false);
  const [testingPool, setTestingPool] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [botHealthMsg, setBotHealthMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!data?.settings) return;
    const s = data.settings;
    setDefaultProviderId(s.default_storage_provider_id);
    setDefaultChunkMb(String(Math.max(1, Math.round(s.default_chunk_size_bytes / (1024 * 1024)))));
    setMaxUploadGb(String(Math.max(1, Math.round(s.max_upload_size_bytes / (1024 * 1024 * 1024)))));
    setCacheMaxMb(String(Math.max(8, Math.round(s.cache_max_bytes / (1024 * 1024)))));
    setEncryptByDefault(s.encrypt_new_uploads_by_default);
    setDiscordAutoRefresh(s.discord_auto_refresh_enabled);
    setDiscordMaxChunkMb(String(s.discord_max_chunk_mb));
    setDiscordDelayMs(String(s.discord_rate_limit_delay_ms));
    setSharedPoolDailyLimit(String(s.shared_pool_daily_limit ?? 100000));
    setSharedPoolMemberDailyMb(String(s.shared_pool_member_daily_mb ?? 2048));
    setSharedPoolMemberConcurrency(String(s.shared_pool_member_max_concurrency ?? 1));
    setSharedPoolMemberPacingMs(String(s.shared_pool_member_pacing_ms ?? 600));
    setAdminPoolConcurrency(String(s.admin_pool_max_concurrency ?? 10));
    setPublicBaseUrl(s.public_base_url);
    setCdnBaseUrl(s.cdn_base_url);
    setCorsOrigins(s.cors_allowed_origins);
    setAllowPublicReg(s.allow_public_registration);
    setDefaultUserQuotaGb(s.default_user_quota_bytes > 0 ? String(Math.max(1, Math.round(s.default_user_quota_bytes / (1024 * 1024 * 1024)))) : '0');
    setTrashDays(String(s.trash_retention_days));
    setAlertCpu(String(s.alert_cpu_threshold));
    setAlertRam(String(s.alert_ram_threshold));
    setAlertErr(String(s.alert_error_rate_threshold));
  }, [data]);

  const refreshAll = async () => {
    await refetch();
    qc.invalidateQueries({ queryKey: ['admin-storage'] });
    qc.invalidateQueries({ queryKey: ['user-metrics'] });
    onSettingsChanged?.();
  };

  const handleSaveAllSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      await apiRequest('/api/v1/admin/settings', {
        method: 'PATCH',
        body: JSON.stringify({
          default_storage_provider_id: defaultProviderId,
          default_chunk_size_bytes: Math.max(1, Number(defaultChunkMb) || 8) * 1024 * 1024,
          max_upload_size_bytes: Math.max(1, Number(maxUploadGb) || 10) * 1024 * 1024 * 1024,
          cache_max_bytes: Math.max(8, Number(cacheMaxMb) || 64) * 1024 * 1024,
          encrypt_new_uploads_by_default: encryptByDefault,
          discord_bot_token: discordBotToken.trim() || undefined,
          default_encryption_password: defaultEncPass.trim() || undefined,
          discord_auto_refresh_enabled: discordAutoRefresh,
          discord_max_chunk_mb: Number(discordMaxChunkMb) || 8,
          discord_rate_limit_delay_ms: Number(discordDelayMs) || 350,
          shared_pool_daily_limit: Number(sharedPoolDailyLimit) || 100000,
          shared_pool_member_daily_mb: Math.max(0, Number(sharedPoolMemberDailyMb) || 0),
          shared_pool_member_max_concurrency: Math.min(8, Math.max(1, Number(sharedPoolMemberConcurrency) || 1)),
          shared_pool_member_pacing_ms: Math.max(0, Number(sharedPoolMemberPacingMs) || 0),
          admin_pool_max_concurrency: Math.min(50, Math.max(1, Number(adminPoolConcurrency) || 10)),
          public_base_url: publicBaseUrl,
          cdn_base_url: cdnBaseUrl,
          cors_allowed_origins: corsOrigins,
          allow_public_registration: allowPublicReg,
          default_user_quota_bytes: defaultUserQuotaGb === '0' ? 0 : Math.max(1, Number(defaultUserQuotaGb) || 50) * 1024 * 1024 * 1024,
          trash_retention_days: Number(trashDays) || 30,
          alert_cpu_threshold: Number(alertCpu) || 85,
          alert_ram_threshold: Number(alertRam) || 85,
          alert_error_rate_threshold: Number(alertErr) || 5,
        }),
      });
      setDiscordBotToken('');
      setDefaultEncPass('');
      setNotice(
        isVi
          ? 'Đã lưu toàn bộ cài đặt hệ thống (các khóa bí mật đã được mã hóa AES-256-GCM).'
          : 'All system settings saved (secrets encrypted at rest with AES-256-GCM).'
      );
      await refreshAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Save failed');
    } finally {
      setSaving(false);
    }
  };

  const handleClearSecret = async (field: 'clear_discord_bot_token' | 'clear_default_encryption_password') => {
    setError(null);
    setNotice(null);
    try {
      await apiRequest('/api/v1/admin/settings', {
        method: 'PATCH',
        body: JSON.stringify({ [field]: true }),
      });
      setNotice(
        field === 'clear_discord_bot_token'
          ? isVi
            ? 'Đã xóa Discord Bot Token khỏi cấu hình.'
            : 'Cleared Discord Bot Token.'
          : isVi
          ? 'Đã xóa mật khẩu mã hóa mặc định.'
          : 'Cleared default encryption password.'
      );
      await refreshAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Clear failed');
    }
  };

  const handleAddWebhooks = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!webhooksInput.trim()) return;
    setAddingWebhooks(true);
    setError(null);
    setNotice(null);
    try {
      const res = await apiRequest<{ added: number; total: number }>('/api/v1/admin/discord-webhooks', {
        method: 'POST',
        body: JSON.stringify({ webhooks_input: webhooksInput }),
      });
      setWebhooksInput('');
      setNotice(
        isVi
          ? `Đã thêm ${res.added} Discord Webhook mới (tổng ${res.total} webhook trong pool, URL đã mã hóa).`
          : `Added ${res.added} Discord Webhook(s) (${res.total} total, URLs encrypted at rest).`
      );
      await refreshAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to add webhooks');
    } finally {
      setAddingWebhooks(false);
    }
  };

  const handleUploadWebhookJsonFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      setWebhooksInput(text);
    } catch {
      setError(isVi ? 'Không đọc được tệp JSON webhook.' : 'Could not read webhook JSON file.');
    }
    e.target.value = '';
  };

  const handleToggleWebhook = async (id: string, enabled: boolean) => {
    setError(null);
    try {
      await apiRequest(`/api/v1/admin/discord-webhooks/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ enabled }),
      });
      await refreshAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Update failed');
    }
  };

  const handleDeleteWebhook = async (id: string) => {
    setError(null);
    try {
      await apiRequest(`/api/v1/admin/discord-webhooks/${id}`, { method: 'DELETE' });
      await refreshAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Delete failed');
    }
  };

  const handleClearAllWebhooks = async () => {
    setClearingPool(true);
    setError(null);
    setNotice(null);
    try {
      const res = await apiRequest<{ cleared: number }>('/api/v1/admin/discord-webhooks', {
        method: 'DELETE',
      });
      setConfirmClearPool(false);
      setWebhookSearch('');
      setNotice(
        isVi
          ? `Đã xóa toàn bộ ${res.cleared} Discord Webhook khỏi pool.`
          : `Cleared all ${res.cleared} Discord Webhook(s) from the pool.`
      );
      await refreshAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Clear pool failed');
    } finally {
      setClearingPool(false);
    }
  };

  const handleTestPool = async () => {
    setTestingPool(true);
    setError(null);
    setNotice(null);
    setBotHealthMsg(null);
    try {
      const res = await apiRequest<{
        health: { healthy: boolean; latencyMs: number; message: string };
        botStatus: { configured: boolean; healthy: boolean; botTag: string | null; message: string };
      }>('/api/v1/admin/discord-webhooks/test', { method: 'POST' });
      setNotice(`${res.health.message} (${res.health.latencyMs} ms)`);
      setBotHealthMsg(
        res.botStatus.botTag ? `${res.botStatus.botTag} — ${res.botStatus.message}` : res.botStatus.message
      );
      await refreshAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Test failed');
    } finally {
      setTestingPool(false);
    }
  };

  if (isLoading || !data) {
    return (
      <div className="p-6 max-w-6xl mx-auto">
        <div className="h-64 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 animate-pulse" />
      </div>
    );
  }

  const s = data.settings;
  const webhooks = s.discord_webhooks;
  const enabledCount = webhooks.filter((w) => w.enabled).length;
  const uniqueChannelCount = new Set(webhooks.map((w) => w.channel_id).filter(Boolean)).size;
  const normalizedQuery = webhookSearch.trim().toLowerCase();
  const filteredWebhooks = normalizedQuery
    ? webhooks.filter(
        (w) =>
          w.label.toLowerCase().includes(normalizedQuery) ||
          w.webhook_id.toLowerCase().includes(normalizedQuery) ||
          (w.channel_id || '').toLowerCase().includes(normalizedQuery) ||
          w.status.toLowerCase().includes(normalizedQuery)
      )
    : webhooks;

  return (
    <div className="p-4 sm:p-6 max-w-6xl mx-auto space-y-6 pb-20">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-lg font-bold text-slate-900 dark:text-white">
              {isVi ? 'Cài đặt hệ thống (Chỉ Quản trị viên)' : 'System Settings (Admin Only)'}
            </h1>
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-medium bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 border border-blue-200/80 dark:border-blue-800">
              <ShieldCheck className="w-3.5 h-3.5" />
              Admin RBAC
            </span>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            {isVi
              ? 'Quản lý toàn bộ cấu hình lưu trữ, danh sách Discord Multi-Webhook, Bot Token, mã hóa AES-256-GCM, phân mảnh và giới hạn hệ thống.'
              : 'Configure all storage backends, Discord Multi-Webhook pool, Bot Token, AES-256-GCM encryption, chunking, cache, and limits.'}
          </p>
        </div>
      </div>

      {error && (
        <div className="px-4 py-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 text-xs text-rose-700 dark:text-rose-300 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}
      {notice && (
        <div className="px-4 py-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 text-xs text-emerald-700 dark:text-emerald-300 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{notice}</span>
        </div>
      )}


      {/* Section 1: Discord Multi-Webhook Pool */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white flex items-center gap-2">
              <Webhook className="w-4 h-4 text-blue-600" />
              {isVi ? '1. Danh sách Discord Multi-Webhook (Lưu trữ phân mảnh mã hóa)' : '1. Discord Multi-Webhook Storage Pool'}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              {isVi
                ? 'Hỗ trợ dán danh sách URL (dấu phẩy/xuống dòng), JSON phẳng hoặc JSON nhiều kênh dạng { channels: [{ name, webhooks: [{ url, channel_id }] }] } (như discord_multi_infra_*.json). Tuân thủ đầy đủ giới hạn tốc độ Discord (HTTP 429 Retry-After).'
                : 'Supports comma/newline URLs, flat JSON, or multi-channel JSON { channels: [{ name, webhooks: [{ url, channel_id }] }] }. Strictly honors Discord HTTP 429 Retry-After limits.'}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <input
              ref={jsonFileInputRef}
              type="file"
              accept=".json,.txt,application/json,text/plain"
              className="hidden"
              onChange={handleUploadWebhookJsonFile}
            />
            <button
              type="button"
              onClick={() => jsonFileInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5" />
              {isVi ? 'Nạp file .json' : 'Load .json file'}
            </button>
            <button
              type="button"
              disabled={testingPool}
              onClick={handleTestPool}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-60 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${testingPool ? 'animate-spin' : ''}`} />
              {isVi ? 'Kiểm tra Webhook & Bot' : 'Test Webhooks & Bot'}
            </button>
          </div>
        </div>

        <form onSubmit={handleAddWebhooks} className="space-y-2.5">
          <textarea
            rows={3}
            value={webhooksInput}
            onChange={(e) => setWebhooksInput(e.target.value)}
            placeholder={
              isVi
                ? 'Dán Discord Webhook URL (dấu phẩy/xuống dòng) hoặc JSON: {"channels": [{"name": "task-runner", "webhooks": [{"url": "https://discord.com/api/webhooks/..."}]}]}'
                : 'Paste Discord Webhook URLs (comma/newline) or JSON: {"channels": [{"name": "...", "webhooks": [{"url": "..."}]}]}'
            }
            className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-mono text-xs text-slate-800 dark:text-slate-200 outline-none focus:border-blue-500"
          />
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <span className="text-[11px] text-slate-500 dark:text-slate-400 min-w-0 break-words">
              {isVi
                ? 'Chỉ chấp nhận URL chính thức https://discord.com/api/webhooks/{id}/{token}. URL được mã hóa và che token sau khi lưu.'
                : 'Only official https://discord.com/api/webhooks/{id}/{token} URLs accepted. Encrypted & masked after save.'}
            </span>
            <button
              type="submit"
              disabled={addingWebhooks || !webhooksInput.trim()}
              className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 sm:py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-medium cursor-pointer shrink-0 self-stretch sm:self-auto"
            >
              <Plus className="w-3.5 h-3.5" />
              {addingWebhooks
                ? isVi
                  ? 'Đang lưu...'
                  : 'Adding...'
                : isVi
                ? 'Thêm vào Pool'
                : 'Add to Pool'}
            </button>
          </div>
        </form>

        {/* Configured Webhooks List */}
        {webhooks.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-200 dark:border-slate-800 p-4 text-center text-xs text-slate-500 dark:text-slate-400">
            {isVi
              ? 'Chưa có Discord Webhook nào được cấu hình. Thêm webhook ở trên để kích hoạt lưu trữ Discord Multi-Webhook.'
              : 'No Discord Webhooks configured yet. Add webhooks above to activate Discord Multi-Webhook storage.'}
          </div>
        ) : (
          <div className="space-y-3">
            {/* Pool Summary, Search Filter & Bulk Clear */}
            <div className="flex flex-wrap items-center justify-between gap-2.5 text-xs">
              <div className="flex flex-wrap items-center gap-2 text-slate-600 dark:text-slate-300">
                <span className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 font-medium tabular-nums">
                  {isVi ? `Tổng: ${webhooks.length} webhook` : `Total: ${webhooks.length} webhooks`}
                </span>
                <span className="px-2.5 py-1 rounded-lg bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 font-medium tabular-nums">
                  {isVi ? `Đang bật: ${enabledCount}` : `Active: ${enabledCount}`}
                </span>
                {uniqueChannelCount > 0 && (
                  <span className="px-2.5 py-1 rounded-lg bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300 font-medium tabular-nums">
                    {isVi ? `${uniqueChannelCount} kênh` : `${uniqueChannelCount} channels`}
                  </span>
                )}
                {normalizedQuery && (
                  <span className="text-[11px] text-slate-500 tabular-nums">
                    {isVi
                      ? `(Hiển thị ${filteredWebhooks.length}/${webhooks.length})`
                      : `(Showing ${filteredWebhooks.length}/${webhooks.length})`}
                  </span>
                )}
              </div>

              <div className="flex items-center gap-2">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={webhookSearch}
                    onChange={(e) => setWebhookSearch(e.target.value)}
                    aria-label={isVi ? 'Lọc webhook theo tên kênh hoặc ID' : 'Filter webhooks by channel or ID'}
                    placeholder={isVi ? 'Lọc kênh, nhãn, ID...' : 'Filter channel, label, ID...'}
                    className="pl-8 pr-3 py-1.5 w-48 sm:w-56 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs outline-none focus:border-blue-500"
                  />
                </div>

                {confirmClearPool ? (
                  <div className="inline-flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={clearingPool}
                      onClick={handleClearAllWebhooks}
                      className="px-2.5 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-medium disabled:opacity-60 cursor-pointer"
                    >
                      {clearingPool ? (isVi ? 'Đang xóa...' : 'Clearing...') : isVi ? 'Xác nhận xóa tất cả' : 'Confirm clear all'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmClearPool(false)}
                      className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs cursor-pointer"
                    >
                      {isVi ? 'Hủy' : 'Cancel'}
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmClearPool(true)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-rose-200 dark:border-rose-900 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 text-xs font-medium cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    {isVi ? 'Xóa tất cả' : 'Clear all'}
                  </button>
                )}
              </div>
            </div>

            <div className="border border-slate-200 dark:border-slate-800 rounded-xl overflow-auto max-h-96">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="sticky top-0 z-10">
                  <tr className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-[11px] text-slate-500">
                    <th className="py-2.5 px-3 font-medium">{isVi ? 'Nhãn / Kênh' : 'Label / Channel'}</th>
                    <th className="py-2.5 px-3 font-medium">{isVi ? 'Webhook URL (đã che)' : 'Masked URL'}</th>
                    <th className="py-2.5 px-3 font-medium">{isVi ? 'Trạng thái' : 'Status'}</th>
                    <th className="py-2.5 px-3 font-medium">{isVi ? 'Chunks đã tải' : 'Uploads'}</th>
                    <th className="py-2.5 px-3 font-medium text-right">{isVi ? 'Thao tác' : 'Actions'}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {filteredWebhooks.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="py-6 px-3 text-center text-slate-400">
                        {isVi ? 'Không tìm thấy webhook phù hợp với bộ lọc.' : 'No webhooks match your filter.'}
                      </td>
                    </tr>
                  ) : (
                    filteredWebhooks.map((w) => (
                      <tr key={w.id} className={!w.enabled ? 'opacity-60' : ''}>
                        <td className="py-2.5 px-3">
                          <div className="font-medium text-slate-900 dark:text-white">{w.label}</div>
                          <div className="text-[11px] font-mono text-slate-400">
                            {w.channel_id ? `CH: ${w.channel_id}` : `ID: ${w.webhook_id}`}
                          </div>
                        </td>
                        <td className="py-2.5 px-3 font-mono text-[11px] text-slate-600 dark:text-slate-300">
                          {w.masked_url}
                        </td>
                        <td className="py-2.5 px-3">
                          <span
                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-medium ${
                              w.status === 'healthy'
                                ? 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300'
                                : w.status === 'error'
                                ? 'bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300'
                                : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                            }`}
                          >
                            {w.status}
                            {w.last_latency_ms !== null && ` · ${w.last_latency_ms}ms`}
                          </span>
                          {w.last_error && (
                            <div className="text-[11px] text-rose-500 mt-0.5 truncate max-w-[200px]">{w.last_error}</div>
                          )}
                        </td>
                        <td className="py-2.5 px-3 tabular-nums text-slate-600 dark:text-slate-300">
                          {w.upload_count.toLocaleString()}
                        </td>
                        <td className="py-2.5 px-3 text-right whitespace-nowrap space-x-1.5">
                          <button
                            type="button"
                            onClick={() => handleToggleWebhook(w.id, !w.enabled)}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-[11px] cursor-pointer"
                          >
                            <Power className="w-3 h-3" />
                            {w.enabled ? (isVi ? 'Tắt' : 'Disable') : isVi ? 'Bật' : 'Enable'}
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteWebhook(w.id)}
                            aria-label={`Delete webhook ${w.label}`}
                            className="inline-flex items-center p-1.5 rounded border border-rose-200 dark:border-rose-900 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </section>

      {/* Discord Infrastructure Builder (Auto-create Servers, Channels & Webhooks) */}
      <DiscordInfraBuilderPanel
        lang={lang}
        onWebhooksImported={() => {
          refetch();
          qc.invalidateQueries({ queryKey: ['admin-storage-providers'] });
          onSettingsChanged?.();
        }}
      />

      {/* Main Comprehensive System Settings Form */}
      <form onSubmit={handleSaveAllSettings} className="space-y-6">
        {/* Section 2: Discord Bot Token & Default Encryption */}
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-4">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-white flex items-center gap-2">
            <KeyRound className="w-4 h-4 text-blue-600" />
            {isVi
              ? '2. Discord Bot Token (Auto-Refresh Stream) & Mật khẩu mã hóa mặc định'
              : '2. Discord Bot Token & Default Encryption Password'}
          </h2>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
            {/* DISCORD_BOT_TOKEN */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <label className="font-medium text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
                  <Bot className="w-3.5 h-3.5 text-slate-500" />
                  DISCORD_BOT_TOKEN
                </label>
                {s.discord_bot_token_configured ? (
                  <div className="flex items-center gap-2">
                    <span className="text-[11px] text-emerald-600 dark:text-emerald-400 font-medium">
                      {isVi ? 'Đã cấu hình' : 'Configured'} ({s.discord_bot_token_masked})
                    </span>
                    <button
                      type="button"
                      onClick={() => handleClearSecret('clear_discord_bot_token')}
                      className="text-[11px] text-rose-600 hover:underline cursor-pointer"
                    >
                      {isVi ? 'Xóa' : 'Clear'}
                    </button>
                  </div>
                ) : (
                  <span className="text-[11px] text-slate-400">{isVi ? 'Chưa cấu hình' : 'Not set'}</span>
                )}
              </div>
              <input
                type="password"
                autoComplete="new-password"
                value={discordBotToken}
                onChange={(e) => setDiscordBotToken(e.target.value)}
                placeholder={
                  s.discord_bot_token_configured
                    ? isVi
                      ? 'Để trống nếu giữ nguyên Bot Token hiện tại...'
                      : 'Leave empty to keep existing Bot Token...'
                    : isVi
                    ? 'Nhập Bot Token dùng để auto-refresh URL khi stream'
                    : 'Enter Bot Token for streaming URL auto-refresh'
                }
                className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-mono text-xs outline-none focus:border-blue-500"
              />
              {botHealthMsg && (
                <div className="text-[11px] text-blue-600 dark:text-blue-400">{botHealthMsg}</div>
              )}
            </div>

            {/* DISCLOUD_PASSWORD */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <label className="font-medium text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
                  <Lock className="w-3.5 h-3.5 text-slate-500" />
                  {isVi ? 'Mật khẩu mã hóa mặc định (DISCLOUD_PASSWORD)' : 'Default Encryption Password'}
                </label>
                {s.default_encryption_password_configured ? (
                  <div className="flex items-center gap-2">
                    <span className="text-[11px] text-emerald-600 dark:text-emerald-400 font-medium">
                      {isVi ? 'Đã mã hóa & lưu' : 'Configured'}
                    </span>
                    <button
                      type="button"
                      onClick={() => handleClearSecret('clear_default_encryption_password')}
                      className="text-[11px] text-rose-600 hover:underline cursor-pointer"
                    >
                      {isVi ? 'Xóa' : 'Clear'}
                    </button>
                  </div>
                ) : (
                  <span className="text-[11px] text-slate-400">
                    {isVi ? 'Dùng khóa máy chủ mặc định' : 'Using server master key'}
                  </span>
                )}
              </div>
              <input
                type="password"
                autoComplete="new-password"
                value={defaultEncPass}
                onChange={(e) => setDefaultEncPass(e.target.value)}
                placeholder={
                  s.default_encryption_password_configured
                    ? isVi
                      ? 'Để trống nếu giữ nguyên mật khẩu hiện tại...'
                      : 'Leave empty to keep existing password...'
                    : isVi
                    ? 'Tối thiểu 6 ký tự (mã hóa PBKDF2 + AES-256-GCM)'
                    : 'Min 6 chars (PBKDF2 + AES-256-GCM)'
                }
                className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs outline-none focus:border-blue-500"
              />
            </div>

            {/* Discord chunk size & rate limit delay */}
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  {isVi ? 'Kích thước chunk Discord (MB)' : 'Discord Chunk Size (MB)'}
                </label>
                <input
                  type="number"
                  min={1}
                  max={24}
                  value={discordMaxChunkMb}
                  onChange={(e) => setDiscordMaxChunkMb(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 tabular-nums"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  {isVi ? 'Độ trễ tuân thủ rate-limit (ms)' : 'Rate-limit pacing delay (ms)'}
                </label>
                <input
                  type="number"
                  min={0}
                  max={5000}
                  step={50}
                  value={discordDelayMs}
                  onChange={(e) => setDiscordDelayMs(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 tabular-nums"
                />
              </div>
            </div>

            {/* Shared Pool Member Limits (Admin is Unlimited) */}
            <div className="md:col-span-2 rounded-xl border border-indigo-200/70 dark:border-indigo-900/60 bg-indigo-50/40 dark:bg-indigo-950/20 p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="font-semibold text-slate-900 dark:text-white text-xs">
                    {isVi
                      ? 'Hạn mức Pool mặc định cho Thành viên (Upload trực tiếp không qua Hostinger)'
                      : 'Default Shared Pool Limits for Members (Direct Upload, Bypass Hostinger)'}
                  </div>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                    {isVi
                      ? 'Admin không bị giới hạn từ PuchCloud. Thành viên dùng Pool chung bị điều tiết theo hạn mức bên dưới — kết nối Webhook riêng để bỏ giới hạn và cộng dồn băng thông.'
                      : 'Admins have no PuchCloud limits. Members on the shared pool follow these caps — connecting personal webhooks unlocks unlimited parallel upload.'}
                  </p>
                </div>
                <span className="px-2 py-0.5 rounded-full bg-emerald-100 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300 text-[10px] font-bold">
                  {isVi ? 'Admin: Không giới hạn' : 'Admin: Unlimited'}
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    {isVi ? 'Luồng song song Pool (Admin)' : 'Admin Pool Concurrency'}
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={50}
                    value={adminPoolConcurrency}
                    onChange={(e) => setAdminPoolConcurrency(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 tabular-nums"
                  />
                  <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                    {isVi
                      ? 'Admin không bị giới hạn/ngày hay điều tiết — chỉ số luồng song song này áp dụng.'
                      : "Admins skip the daily cap and pacing — only this concurrency cap applies."}
                  </p>
                </div>
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    {isVi ? 'Tổng request Pool / ngày' : 'Daily Pool Requests'}
                  </label>
                  <input
                    type="number"
                    min={100}
                    max={10000000}
                    value={sharedPoolDailyLimit}
                    onChange={(e) => setSharedPoolDailyLimit(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 tabular-nums"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    {isVi ? 'Hạn mức / thành viên / ngày (MB, 0=∞)' : 'Member Daily Cap (MB, 0=∞)'}
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={1048576}
                    step={256}
                    value={sharedPoolMemberDailyMb}
                    onChange={(e) => setSharedPoolMemberDailyMb(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 tabular-nums"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    {isVi ? 'Luồng song song Pool (Thành viên)' : 'Member Pool Concurrency'}
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={8}
                    value={sharedPoolMemberConcurrency}
                    onChange={(e) => setSharedPoolMemberConcurrency(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 tabular-nums"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    {isVi ? 'Điều tiết băng thông Pool (ms)' : 'Member Pool Pacing (ms)'}
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={10000}
                    step={100}
                    value={sharedPoolMemberPacingMs}
                    onChange={(e) => setSharedPoolMemberPacingMs(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 tabular-nums"
                  />
                </div>
              </div>
            </div>

            <div className="flex items-center pt-4">
              <label className="inline-flex items-center gap-2.5 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={discordAutoRefresh}
                  onChange={(e) => setDiscordAutoRefresh(e.target.checked)}
                  className="w-4 h-4 rounded border-slate-300 text-blue-600"
                />
                <span className="text-slate-700 dark:text-slate-300">
                  {isVi
                    ? 'Tự động làm mới (auto-refresh) URL attachment hết hạn khi stream bằng Bot Token'
                    : 'Auto-refresh expired Discord CDN URLs during streaming via Bot Token'}
                </span>
              </label>
            </div>
          </div>
        </section>

        {/* Section 3: Storage Engine, Chunking & Cache RAM */}
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-4">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-white flex items-center gap-2">
            <HardDrive className="w-4 h-4 text-blue-600" />
            {isVi ? '3. Lưu trữ mặc định, Phân mảnh & Bộ nhớ đệm Stream' : '3. Default Storage, Chunking & Stream Cache'}
          </h2>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4 text-xs">
            <div className="lg:col-span-2">
              <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                {isVi ? 'Storage Provider mặc định cho tệp tải lên mới' : 'Default Storage Provider for New Uploads'}
              </label>
              <select
                value={defaultProviderId}
                onChange={(e) => setDefaultProviderId(e.target.value)}
                className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-800 dark:text-slate-200"
              >
                {data.providers
                  .filter((p) => p.provider_type !== 'discloud_legacy')
                  .map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} ({p.provider_type}) {p.is_default ? '★' : ''}
                    </option>
                  ))}
              </select>
            </div>

            <div>
              <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                {isVi ? 'Kích thước chunk mặc định (MB)' : 'Default Chunk Size (MB)'}
              </label>
              <input
                type="number"
                min={1}
                max={24}
                value={defaultChunkMb}
                onChange={(e) => setDefaultChunkMb(e.target.value)}
                className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 tabular-nums"
              />
            </div>

            <div>
              <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                {isVi ? 'Giới hạn file tối đa (GB)' : 'Max Upload Size (GB)'}
              </label>
              <input
                type="number"
                min={1}
                max={100}
                value={maxUploadGb}
                onChange={(e) => setMaxUploadGb(e.target.value)}
                className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 tabular-nums"
              />
            </div>

            <div>
              <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                {isVi ? 'RAM Cache LRU Stream (MB)' : 'LRU Stream Cache RAM (MB)'}
              </label>
              <input
                type="number"
                min={8}
                max={1024}
                value={cacheMaxMb}
                onChange={(e) => setCacheMaxMb(e.target.value)}
                className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 tabular-nums"
              />
            </div>

            <div className="lg:col-span-3 flex items-center pt-4">
              <label className="inline-flex items-center gap-2.5 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={encryptByDefault}
                  onChange={(e) => setEncryptByDefault(e.target.checked)}
                  className="w-4 h-4 rounded border-slate-300 text-blue-600"
                />
                <span className="text-slate-700 dark:text-slate-300">
                  {isVi
                    ? 'Tự động mã hóa AES-256-GCM cho mọi tệp tải lên mới trên Local/S3 (Discord luôn tự động mã hóa)'
                    : 'Encrypt all new Local/S3 uploads with AES-256-GCM by default (Discord always encrypts)'}
                </span>
              </label>
            </div>
          </div>
        </section>

        {/* Section 4: Network, Registration, Quotas & Alerts */}
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-4">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-white flex items-center gap-2">
            <Globe className="w-4 h-4 text-blue-600" />
            {isVi ? '4. Mạng, Tên miền, Người dùng & Ngưỡng cảnh báo' : '4. Network, Users, Quotas & Alert Thresholds'}
          </h2>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
            <div>
              <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                PUBLIC_BASE_URL
              </label>
              <input
                type="text"
                value={publicBaseUrl}
                onChange={(e) => setPublicBaseUrl(e.target.value)}
                placeholder="https://drive.example.com"
                className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                CDN_BASE_URL
              </label>
              <input
                type="text"
                value={cdnBaseUrl}
                onChange={(e) => setCdnBaseUrl(e.target.value)}
                placeholder="https://cdn.example.com"
                className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                CORS_ALLOWED_ORIGINS
              </label>
              <input
                type="text"
                value={corsOrigins}
                onChange={(e) => setCorsOrigins(e.target.value)}
                placeholder="https://app.example.com"
                className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
              />
            </div>

            <div>
              <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                {isVi ? 'Quota mặc định người dùng mới (GB)' : 'Default New User Quota (GB)'}
              </label>
              <div className="flex items-center gap-2">
                <input
                  type="number"
                  min={1}
                  max={1048576}
                  disabled={defaultUserQuotaGb === '0'}
                  value={defaultUserQuotaGb === '0' ? '' : defaultUserQuotaGb}
                  placeholder={defaultUserQuotaGb === '0' ? (isVi ? 'Không giới hạn' : 'Unlimited') : ''}
                  onChange={(e) => setDefaultUserQuotaGb(e.target.value)}
                  className="flex-1 min-w-0 px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 tabular-nums disabled:opacity-60"
                />
                <label className="inline-flex items-center gap-1.5 text-xs text-slate-700 dark:text-slate-300 whitespace-nowrap cursor-pointer">
                  <input
                    type="checkbox"
                    checked={defaultUserQuotaGb === '0'}
                    onChange={(e) => setDefaultUserQuotaGb(e.target.checked ? '0' : '50')}
                    className="w-4 h-4 accent-blue-600"
                  />
                  {isVi ? 'Không giới hạn' : 'Unlimited'}
                </label>
              </div>
              <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                {isVi ? 'Quản trị viên luôn không giới hạn dung lượng.' : 'Administrators are always unlimited.'}
              </p>
            </div>
            <div>
              <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                {isVi ? 'Tự động xóa thùng rác sau (ngày)' : 'Trash Auto-Purge (days)'}
              </label>
              <input
                type="number"
                min={1}
                max={365}
                value={trashDays}
                onChange={(e) => setTrashDays(e.target.value)}
                className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 tabular-nums"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                {isVi ? 'Cổng máy chủ đang chạy (Runtime Port)' : 'Active Server Port'}
              </label>
              <input
                type="text"
                readOnly
                value={`${s.runtime_port} (Docker/Nginx: 80 / 443 / 8080)`}
                className="w-full px-3 py-2 rounded-lg bg-slate-100 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400 font-mono text-[11px]"
              />
            </div>

            <div className="md:col-span-3 pt-2 border-t border-slate-100 dark:border-slate-800 grid grid-cols-1 md:grid-cols-4 gap-4 items-end">
              <label className="inline-flex items-center gap-2.5 cursor-pointer select-none pb-2">
                <input
                  type="checkbox"
                  checked={allowPublicReg}
                  onChange={(e) => setAllowPublicReg(e.target.checked)}
                  className="w-4 h-4 rounded border-slate-300 text-blue-600"
                />
                <span className="text-slate-700 dark:text-slate-300">
                  {isVi ? 'Cho phép người dùng tự đăng ký' : 'Allow public user registration'}
                </span>
              </label>

              <div>
                <label className="block text-[11px] text-slate-500 mb-1 flex items-center gap-1">
                  <Sliders className="w-3 h-3" />
                  {isVi ? 'Cảnh báo CPU (%)' : 'CPU Alert (%)'}
                </label>
                <input
                  type="number"
                  min={10}
                  max={100}
                  value={alertCpu}
                  onChange={(e) => setAlertCpu(e.target.value)}
                  className="w-full px-3 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 tabular-nums"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">
                  {isVi ? 'Cảnh báo RAM (%)' : 'RAM Alert (%)'}
                </label>
                <input
                  type="number"
                  min={10}
                  max={100}
                  value={alertRam}
                  onChange={(e) => setAlertRam(e.target.value)}
                  className="w-full px-3 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 tabular-nums"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">
                  {isVi ? 'Cảnh báo tỷ lệ lỗi (%)' : 'Error Rate Alert (%)'}
                </label>
                <input
                  type="number"
                  min={1}
                  max={100}
                  value={alertErr}
                  onChange={(e) => setAlertErr(e.target.value)}
                  className="w-full px-3 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 tabular-nums"
                />
              </div>
            </div>
          </div>
        </section>

        {/* Save Bar */}
        <div className="flex items-center justify-end">
          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-sm font-medium shadow-xs cursor-pointer"
          >
            <Save className="w-4 h-4" />
            {saving
              ? isVi
                ? 'Đang lưu cài đặt...'
                : 'Saving settings...'
              : isVi
              ? 'Lưu tất cả cài đặt hệ thống'
              : 'Save All System Settings'}
          </button>
        </div>
      </form>
    </div>
  );
};
