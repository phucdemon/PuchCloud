import React, { useEffect, useState } from 'react';
import {
  Link2,
  Copy,
  Trash2,
  KeyRound,
  Plus,
  ExternalLink,
  Shield,
  Code2,
  Check,
  User,
  Lock,
  Server,
  Webhook,
  Activity,
  Loader2,
  AlertCircle,
  Zap,
  Gift,
  Users,
  Crown,
} from 'lucide-react';
import { apiRequest, loadDirectCredential } from '../lib/api';
import { getDirectCredential,setDirectCredential,DIRECT_CREDENTIAL_EVENT } from '../lib/direct-upload';
import {
  BLOCK_SIZE_OPTIONS_MB,
  PARALLEL_STREAM_OPTIONS,
  getDeviceTransferPrefs,
  setDeviceTransferPrefs,
  type DeviceTransferPrefs,
} from '../lib/device-prefs';
import { formatBytes, formatDateTime } from '../i18n/translations';
import { isInstallable, isInstalled, onInstallAvailabilityChange, triggerInstall } from '../lib/pwa-install';
import { Image as ImageIcon, Video, Music, FileArchive, FileQuestion, FileText, Download as DownloadIcon } from 'lucide-react';
import type { ApiKeyItem, Language, ShareLinkItem, UserProfile } from '../types/discloud';

/* ─── Share Links Management Page (§10) ─── */

export const ShareLinksView: React.FC<{
  lang: Language;
  onCopyText: (text: string, label: string) => void;
}> = ({ lang, onCopyText }) => {
  const isVi = lang === 'vi';
  const [shares, setShares] = useState<ShareLinkItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<'all' | 'active' | 'inactive'>('all');

  const load = () => {
    setLoading(true);
    apiRequest<{ shares: ShareLinkItem[] }>('/api/v1/shares')
      .then((res) => setShares(res.shares))
      .catch(() => {})
      .finally(() => setLoading(false));
  };

  useEffect(load, []);

  const handleRevoke = async (id: string) => {
    await apiRequest(`/api/v1/shares/${id}`, { method: 'DELETE' });
    load();
  };

  const isShareActive = (s: ShareLinkItem) => {
    const expired = Boolean(s.expires_at && new Date(s.expires_at).getTime() < Date.now());
    return s.is_active && !expired;
  };
  const visibleShares = shares.filter((s) =>
    tab === 'all' ? true : tab === 'active' ? isShareActive(s) : !isShareActive(s)
  );
  const activeCount = shares.filter(isShareActive).length;
  const inactiveCount = shares.length - activeCount;

  return (
    <div className="p-4 sm:p-6 space-y-5 max-w-6xl mx-auto">
      <div>
        <h1 className="text-lg font-bold text-slate-900 dark:text-white">
          {isVi ? 'Quản lý liên kết chia sẻ' : 'Shared Links Management'}
        </h1>
        <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
          {isVi
            ? 'Theo dõi lượt xem, lượt tải, lượng dữ liệu đã truyền và thu hồi liên kết bất kỳ lúc nào.'
            : 'Track views, downloads, bandwidth transferred, and revoke active share tokens.'}
        </p>
      </div>

      <div className="flex items-center gap-1 p-1 rounded-xl bg-slate-100 dark:bg-slate-800 w-fit">
        {(
          [
            { id: 'all' as const, label: isVi ? 'Tất cả' : 'All', count: shares.length },
            { id: 'active' as const, label: isVi ? 'Hoạt động' : 'Active', count: activeCount },
            { id: 'inactive' as const, label: isVi ? 'Không hoạt động' : 'Inactive', count: inactiveCount },
          ]
        ).map((tb) => (
          <button
            key={tb.id}
            type="button"
            onClick={() => setTab(tb.id)}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
              tab === tb.id
                ? 'bg-white dark:bg-slate-950 text-blue-600 dark:text-blue-400 shadow-xs'
                : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
            }`}
          >
            {tb.label} ({tb.count})
          </button>
        ))}
      </div>

      <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 overflow-x-auto">
        {loading ? (
          <div className="p-8 text-sm text-slate-400">{isVi ? 'Đang tải...' : 'Loading...'}</div>
        ) : visibleShares.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500 dark:text-slate-400">
            <Link2 className="w-8 h-8 mx-auto mb-2 text-slate-300 dark:text-slate-600" />
            {shares.length === 0
              ? isVi
                ? 'Bạn chưa tạo liên kết chia sẻ nào. Chuột phải vào tệp -> Chia sẻ để tạo mới.'
                : 'No share links yet. Right-click a file and choose Share to create one.'
              : isVi
              ? 'Không có liên kết nào trong mục này.'
              : 'No links in this tab.'}
          </div>
        ) : (
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950 text-slate-500">
                <th className="py-3 px-4 font-medium">{isVi ? 'Tên tệp' : 'File'}</th>
                <th className="py-3 px-3 font-medium">{isVi ? 'Người tạo' : 'Creator'}</th>
                <th className="py-3 px-3 font-medium">{isVi ? 'Ngày tạo / Hết hạn' : 'Created / Expires'}</th>
                <th className="py-3 px-3 font-medium text-right">{isVi ? 'Xem / Tải' : 'Views / DLs'}</th>
                <th className="py-3 px-3 font-medium text-right">{isVi ? 'Dữ liệu truyền' : 'Transferred'}</th>
                <th className="py-3 px-3 font-medium">{isVi ? 'Trạng thái' : 'Status'}</th>
                <th className="py-3 px-4 font-medium text-right">{isVi ? 'Hành động' : 'Actions'}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {visibleShares.map((s) => {
                const expired = Boolean(s.expires_at && new Date(s.expires_at).getTime() < Date.now());
                const active = s.is_active && !expired;
                return (
                  <tr key={s.id} className="hover:bg-slate-50/60 dark:hover:bg-slate-800/40">
                    <td className="py-3 px-4 font-medium text-slate-900 dark:text-slate-100 max-w-[220px] truncate">
                      {s.file_name}
                      {s.has_password && <Lock className="inline w-3 h-3 ml-1.5 text-amber-500" />}
                    </td>
                    <td className="py-3 px-3 text-slate-600 dark:text-slate-300">{s.creator_name}</td>
                    <td className="py-3 px-3 text-slate-500 tabular-nums">
                      <div>{formatDateTime(s.created_at, lang)}</div>
                      {s.expires_at && (
                        <div className="text-[11px] text-amber-600 dark:text-amber-400">
                          Exp: {formatDateTime(s.expires_at, lang)}
                        </div>
                      )}
                    </td>
                    <td className="py-3 px-3 text-right tabular-nums text-slate-700 dark:text-slate-200">
                      {s.view_count} / {s.download_count}
                      {s.max_downloads ? ` (max ${s.max_downloads})` : ''}
                    </td>
                    <td className="py-3 px-3 text-right tabular-nums text-slate-700 dark:text-slate-200">
                      {formatBytes(s.bytes_transferred, lang)}
                    </td>
                    <td className="py-3 px-3">
                      <span
                        className={`font-medium ${
                          active
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-rose-600 dark:text-rose-400'
                        }`}
                      >
                        {active
                          ? isVi
                            ? 'Hoạt động'
                            : 'Active'
                          : expired
                          ? isVi
                            ? 'Hết hạn'
                            : 'Expired'
                          : isVi
                          ? 'Đã thu hồi'
                          : 'Revoked'}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-right space-x-2 whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => onCopyText(s.share_url, 'Share Link')}
                        className="inline-flex items-center gap-1 text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                      >
                        <Copy className="w-3.5 h-3.5" />
                        Copy
                      </button>
                      {active && (
                        <button
                          type="button"
                          onClick={() => handleRevoke(s.id)}
                          className="inline-flex items-center gap-1 text-rose-600 dark:text-rose-400 hover:underline cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          {isVi ? 'Thu hồi' : 'Revoke'}
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
};

/* ─── API Keys & External Website Integration Page (§13) ─── */

export const ApiIntegrationsView: React.FC<{
  lang: Language;
  onCopyText: (text: string, label: string) => void;
}> = ({ lang, onCopyText }) => {
  const isVi = lang === 'vi';
  const [keys, setKeys] = useState<ApiKeyItem[]>([]);
  const [name, setName] = useState('');
  const [rateLimit, setRateLimit] = useState('120');
  const [ipAllowlist, setIpAllowlist] = useState('');
  const [expiresDays, setExpiresDays] = useState('90');
  const [newlyCreatedKey, setNewlyCreatedKey] = useState<string | null>(null);
  const [codeTab, setCodeTab] = useState<'curl' | 'js' | 'python'>('curl');
  const [error, setError] = useState<string | null>(null);

  const origin = typeof window !== 'undefined' ? window.location.origin : 'https://drive.example.com';

  const load = () => {
    apiRequest<{ api_keys: ApiKeyItem[] }>('/api/v1/api-keys')
      .then((res) => setKeys(res.api_keys))
      .catch(() => {});
  };

  useEffect(load, []);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNewlyCreatedKey(null);
    try {
      const res = await apiRequest<{ api_key: { secret_key: string } }>('/api/v1/api-keys', {
        method: 'POST',
        body: JSON.stringify({
          name,
          scopes: ['files:read', 'files:write', 'uploads:write'],
          rate_limit_per_min: Number(rateLimit) || 120,
          ip_allowlist: ipAllowlist,
          expires_in_days: expiresDays ? Number(expiresDays) : null,
        }),
      });
      setNewlyCreatedKey(res.api_key.secret_key);
      setName('');
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to create API key');
    }
  };

  const handleRevoke = async (id: string) => {
    await apiRequest(`/api/v1/api-keys/${id}`, { method: 'DELETE' });
    load();
  };

  const snippets: Record<'curl' | 'js' | 'python', string> = {
    curl: `curl -X POST "${origin}/api/v1/files" \\
  -H "X-API-Key: ${newlyCreatedKey || 'dc_live_YOUR_API_KEY'}" \\
  -H "Content-Type: application/octet-stream" \\
  -H "X-Filename: banner.webp" \\
  -H "X-Visibility: public" \\
  --data-binary "@banner.webp"`,
    js: `const fileBytes = await fs.promises.readFile("banner.webp");
const res = await fetch("${origin}/api/v1/files", {
  method: "POST",
  headers: {
    "X-API-Key": "${newlyCreatedKey || 'dc_live_YOUR_API_KEY'}",
    "Content-Type": "application/octet-stream",
    "X-Filename": "banner.webp",
    "X-Visibility": "public"
  },
  body: fileBytes
});
const data = await res.json();
console.log("Direct Image URL:", data.direct_url);`,
    python: `import requests

with open("banner.webp", "rb") as f:
    resp = requests.post(
        "${origin}/api/v1/files",
        headers={
            "X-API-Key": "${newlyCreatedKey || 'dc_live_YOUR_API_KEY'}",
            "Content-Type": "application/octet-stream",
            "X-Filename": "banner.webp",
            "X-Visibility": "public",
        },
        data=f.read(),
        timeout=60,
    )
resp.raise_for_status()
print("Direct Image URL:", resp.json()["direct_url"])`,
  };

  return (
    <div className="p-4 sm:p-6 space-y-6 max-w-6xl mx-auto">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-lg font-bold text-slate-900 dark:text-white">
            {isVi ? 'REST API v1 & Tích hợp Website' : 'REST API v1 & Integrations'}
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            {isVi
              ? 'Tạo API Key có phân quyền, giới hạn tốc độ để tự động upload ảnh, video và nhận Direct URL.'
              : 'Create scoped, rate-limited API keys to upload assets from external websites and services.'}
          </p>
        </div>
        <a
          href="/api/v1/openapi.json"
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
        >
          <ExternalLink className="w-3.5 h-3.5" />
          OpenAPI 3.1 JSON Spec
        </a>
      </div>

      {/* Create API Key Form */}
      <form
        onSubmit={handleCreate}
        className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4"
      >
        <h2 className="text-sm font-semibold text-slate-900 dark:text-white flex items-center gap-2">
          <KeyRound className="w-4 h-4 text-blue-600" />
          {isVi ? 'Tạo API Key mới' : 'Create new API Key'}
        </h2>
        {error && <div className="text-xs text-rose-600">{error}</div>}
        <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
          <div>
            <label className="block text-[11px] text-slate-500 mb-1">
              {isVi ? 'Tên API Key' : 'Key name'}
            </label>
            <input
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Blog Image Uploader"
              className="w-full px-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
            />
          </div>
          <div>
            <label className="block text-[11px] text-slate-500 mb-1">
              {isVi ? 'Giới hạn (req/phút)' : 'Rate limit (req/min)'}
            </label>
            <input
              type="number"
              min={10}
              max={2000}
              value={rateLimit}
              onChange={(e) => setRateLimit(e.target.value)}
              className="w-full px-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 tabular-nums"
            />
          </div>
          <div>
            <label className="block text-[11px] text-slate-500 mb-1">
              {isVi ? 'IP Allowlist (tùy chọn)' : 'IP Allowlist (optional)'}
            </label>
            <input
              type="text"
              value={ipAllowlist}
              onChange={(e) => setIpAllowlist(e.target.value)}
              placeholder="203.0.113.10"
              className="w-full px-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
            />
          </div>
          <div>
            <label className="block text-[11px] text-slate-500 mb-1">
              {isVi ? 'Hết hạn sau (ngày)' : 'Expires in (days)'}
            </label>
            <input
              type="number"
              min={0}
              value={expiresDays}
              onChange={(e) => setExpiresDays(e.target.value)}
              className="w-full px-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 tabular-nums"
            />
          </div>
        </div>
        <div className="flex justify-end">
          <button
            type="submit"
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            {isVi ? 'Tạo API Key' : 'Generate Key'}
          </button>
        </div>

        {newlyCreatedKey && (
          <div className="p-4 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 space-y-2">
            <div className="text-xs font-semibold text-emerald-800 dark:text-emerald-300">
              {isVi
                ? 'Sao chép API Key này ngay — vì lý do bảo mật, hệ thống sẽ không hiển thị lại khóa đầy đủ!'
                : 'Copy this API key now — for security, the full secret is only displayed once.'}
            </div>
            <div className="flex items-center gap-2">
              <code className="flex-1 px-3 py-2 rounded-lg bg-white dark:bg-slate-950 border border-emerald-200 dark:border-emerald-800 font-mono text-xs break-all">
                {newlyCreatedKey}
              </code>
              <button
                type="button"
                onClick={() => onCopyText(newlyCreatedKey, 'API Key')}
                className="px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-medium cursor-pointer"
              >
                Copy
              </button>
            </div>
          </div>
        )}
      </form>

      {/* Existing Keys Table */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-x-auto">
        <table className="w-full text-left border-collapse text-xs">
          <thead>
            <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950 text-slate-500">
              <th className="py-3 px-4 font-medium">{isVi ? 'Tên' : 'Name'}</th>
              <th className="py-3 px-3 font-medium">Prefix</th>
              <th className="py-3 px-3 font-medium">{isVi ? 'Phạm vi' : 'Scopes'}</th>
              <th className="py-3 px-3 font-medium text-right">Requests</th>
              <th className="py-3 px-3 font-medium">{isVi ? 'Dùng gần nhất' : 'Last used'}</th>
              <th className="py-3 px-3 font-medium">{isVi ? 'Trạng thái' : 'Status'}</th>
              <th className="py-3 px-4 font-medium text-right" />
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            {keys.length === 0 ? (
              <tr>
                <td colSpan={7} className="py-8 text-center text-slate-400">
                  {isVi ? 'Chưa có API Key nào.' : 'No API keys created yet.'}
                </td>
              </tr>
            ) : (
              keys.map((k) => (
                <tr key={k.id}>
                  <td className="py-3 px-4 font-medium text-slate-900 dark:text-white">{k.name}</td>
                  <td className="py-3 px-3 font-mono text-slate-600 dark:text-slate-300">{k.key_prefix}…</td>
                  <td className="py-3 px-3 text-slate-500">{k.scopes}</td>
                  <td className="py-3 px-3 text-right tabular-nums">{k.request_count}</td>
                  <td className="py-3 px-3 text-slate-500 tabular-nums">
                    {formatDateTime(k.last_used_at, lang)}
                  </td>
                  <td className="py-3 px-3">
                    <span className={k.revoked_at ? 'text-rose-600 font-medium' : 'text-emerald-600 font-medium'}>
                      {k.revoked_at ? (isVi ? 'Đã thu hồi' : 'Revoked') : isVi ? 'Hoạt động' : 'Active'}
                    </span>
                  </td>
                  <td className="py-3 px-4 text-right">
                    {!k.revoked_at && (
                      <button
                        type="button"
                        onClick={() => handleRevoke(k.id)}
                        className="text-rose-600 hover:underline cursor-pointer"
                      >
                        {isVi ? 'Thu hồi' : 'Revoke'}
                      </button>
                    )}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {/* Upload Code Examples (cURL, JavaScript, Python) */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="px-5 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white">
            <Code2 className="w-4 h-4 text-blue-600" />
            {isVi ? 'Code mẫu upload ảnh tự động qua REST API' : 'Automated Image Upload Examples'}
          </div>
          <div className="flex items-center gap-1">
            {(['curl', 'js', 'python'] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => setCodeTab(tab)}
                className={`px-3 py-1 rounded-lg text-xs font-medium cursor-pointer ${
                  codeTab === tab
                    ? 'bg-blue-600 text-white'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                }`}
              >
                {tab === 'curl' ? 'cURL' : tab === 'js' ? 'JavaScript' : 'Python'}
              </button>
            ))}
          </div>
        </div>
        <div className="relative p-4 bg-slate-950 text-slate-100 font-mono text-xs overflow-x-auto">
          <button
            type="button"
            onClick={() => onCopyText(snippets[codeTab], `${codeTab} snippet`)}
            className="absolute top-3 right-3 px-2.5 py-1 rounded-md bg-slate-800 hover:bg-slate-700 text-slate-200 text-[11px] cursor-pointer"
          >
            Copy
          </button>
          <pre className="pr-16 leading-relaxed">{snippets[codeTab]}</pre>
        </div>
      </div>
    </div>
  );
};

/* ─── User Settings Page ─── */

interface PersonalWebhookItem {
  id: string;
  label: string;
  webhook_id: string;
  masked_url: string;
  channel_id: string | null;
  enabled: boolean;
  status: string;
  last_error: string | null;
  last_latency_ms: number | null;
  bytes_stored: number;
  upload_count: number;
  created_at: string;
  updated_at: string;
}

interface UserStorageSettingsResponse {
  is_admin?: boolean;
  direct_upload_enabled?: boolean;
  use_shared_pool: boolean;
  has_personal_webhooks: boolean;
  shared_pool: {
    daily_limit: number;
    used_today: number;
    remaining_today: number;
    pct_used: number;
    reset_utc: string;
  };
  member_pool_limits?: {
    daily_requests_limit: number;
    member_daily_mb: number;
    member_daily_bytes: number;
    member_max_concurrency: number;
    member_pacing_ms: number;
    used_bytes_today: number;
    remaining_bytes_today: number | null;
    unlimited: boolean;
  };
  fallback_ready: boolean;
  fallback_provider_name: string | null;
  webhooks: PersonalWebhookItem[];
}

export const SettingsView: React.FC<{
  user: UserProfile;
  lang: Language;
  onUserUpdated: (user: UserProfile) => void;
  onStorageChanged?: () => void;
}> = ({ user, lang, onUserUpdated, onStorageChanged }) => {
  const isVi = lang === 'vi';

  // Personal Storage Infrastructure state
  const [storage, setStorage] = useState<UserStorageSettingsResponse | null>(null);
  const [storageLoading, setStorageLoading] = useState(true);

  // Per-device transfer tuning (block size + parallel streams) — saved locally
  // on this device only, capped by whatever the admin has configured.
  const [devicePrefs, setDevicePrefsState] = useState<DeviceTransferPrefs>(() => getDeviceTransferPrefs());
  const serverConcurrencyCap = storage?.is_admin
    ? 50
    : storage?.member_pool_limits?.member_max_concurrency ?? 20;
  const applyDevicePrefs = (patch: Partial<DeviceTransferPrefs>) => {
    const next = { ...devicePrefs, ...patch };
    setDevicePrefsState(next);
    setDeviceTransferPrefs(next);
  };
  const [togglingPool, setTogglingPool] = useState(false);
  const [webhookUrl, setWebhookUrl] = useState('');
  const [directActive,setDirectActive]=useState(Boolean(getDirectCredential()));
  const [directWebhookId,setDirectWebhookId]=useState<string|null>(getDirectCredential()?.id??null);
  useEffect(()=>{
    const sync=()=>{const c=getDirectCredential();setDirectActive(Boolean(c));setDirectWebhookId(c?.id??null);};
    window.addEventListener(DIRECT_CREDENTIAL_EVENT,sync);
    void loadDirectCredential().then(sync);
    return()=>window.removeEventListener(DIRECT_CREDENTIAL_EVENT,sync);
  },[]);
  const activateDirectById=async(webhookDbId:string)=>{
    setDirectBusy(true);setDirectError('');
    try{
      if(!window.isSecureContext||typeof Worker==='undefined'||!crypto.subtle)throw new Error(isVi?'Trình duyệt cần HTTPS và Web Crypto.':'HTTPS and Web Crypto required.');
      const result=await apiRequest<{webhook_db_id:string;url:string}>('/api/v1/user/direct-upload/activate',{method:'POST',body:JSON.stringify({webhook_db_id:webhookDbId})});
      setDirectCredential({id:result.webhook_db_id,url:result.url});
    }catch(e){setDirectError(e instanceof Error?e.message:'Activation failed');}finally{setDirectBusy(false);}
  };
  const deactivateDirect=async()=>{
    setDirectBusy(true);setDirectError('');
    try{await apiRequest('/api/v1/user/direct-upload/deactivate',{method:'POST',body:'{}'});setDirectCredential(null);}
    catch(e){setDirectError(e instanceof Error?e.message:'Failed');}finally{setDirectBusy(false);}
  };
  const [directBusy,setDirectBusy]=useState(false);
  const [directError,setDirectError]=useState('');

  const [webhookLabel, setWebhookLabel] = useState('');
  const [addingWebhook, setAddingWebhook] = useState(false);
  const [webhookError, setWebhookError] = useState<string | null>(null);
  const [webhookSuccess, setWebhookSuccess] = useState<string | null>(null);
  const [guideOpen, setGuideOpen] = useState(false);
  const [testingId, setTestingId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [testMessages, setTestMessages] = useState<Record<string, { ok: boolean; text: string }>>({});

  // Account Profile state
  const [displayName, setDisplayName] = useState(user.display_name);
  const [idleLogoutMinutes, setIdleLogoutMinutes] = useState(user.idle_logout_minutes || 0);
  const [leaderboard, setLeaderboard] = useState<Array<{ display_name: string; referral_count: number }>>([]);
  const [referralCopied, setReferralCopied] = useState(false);
  useEffect(() => {
    apiRequest<{ leaderboard: Array<{ display_name: string; referral_count: number }> }>('/api/v1/referrals/leaderboard')
      .then((res) => setLeaderboard(res.leaderboard || []))
      .catch(() => {});
  }, []);
  const referralLink = user.referral_code ? `${window.location.origin}/?ref=${user.referral_code}` : '';

  const [storageBreakdown, setStorageBreakdown] = useState<Array<{ category: string; bytes: number; count: number }>>([]);
  useEffect(() => {
    apiRequest<{ breakdown: Array<{ category: string; bytes: number; count: number }> }>('/api/v1/storage/breakdown')
      .then((res) => setStorageBreakdown(res.breakdown || []))
      .catch(() => {});
  }, []);
  const categoryIcon = (cat: string) => {
    switch (cat) {
      case 'image': return <ImageIcon className="w-3.5 h-3.5" />;
      case 'video': return <Video className="w-3.5 h-3.5" />;
      case 'audio': return <Music className="w-3.5 h-3.5" />;
      case 'document': return <FileText className="w-3.5 h-3.5" />;
      case 'archive': return <FileArchive className="w-3.5 h-3.5" />;
      default: return <FileQuestion className="w-3.5 h-3.5" />;
    }
  };
  const categoryLabel = (cat: string) => {
    const vi: Record<string, string> = { image: 'Hình ảnh', video: 'Video', audio: 'Âm thanh', document: 'Tài liệu', archive: 'Nén', other: 'Khác' };
    const en: Record<string, string> = { image: 'Images', video: 'Video', audio: 'Audio', document: 'Documents', archive: 'Archives', other: 'Other' };
    return (isVi ? vi : en)[cat] || cat;
  };
  const totalStorageBytes = storageBreakdown.reduce((s, c) => s + c.bytes, 0) || 1;

  const [pwaInstallable, setPwaInstallable] = useState(isInstallable());
  const [pwaInstalled, setPwaInstalled] = useState(isInstalled());
  useEffect(() => {
    return onInstallAvailabilityChange(() => {
      setPwaInstallable(isInstallable());
      setPwaInstalled(isInstalled());
    });
  }, []);
  const handleInstallClick = async () => {
    await triggerInstall();
    setPwaInstallable(isInstallable());
  };
  const copyReferralLink = () => {
    if (!referralLink) return;
    void navigator.clipboard.writeText(referralLink).then(() => {
      setReferralCopied(true);
      setTimeout(() => setReferralCopied(false), 2000);
    });
  };
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const loadStorageSettings = async () => {
    try {
      const data = await apiRequest<UserStorageSettingsResponse>('/api/v1/user/storage-settings');
      setStorage(data);
    } catch {
      // Keep graceful state
    } finally {
      setStorageLoading(false);
    }
  };

  useEffect(() => {
    void loadStorageSettings();
  }, []);

  const handleToggleSharedPool = async () => {
    if (!storage || togglingPool) return;
    setTogglingPool(true);
    setWebhookError(null);
    const nextValue = !storage.use_shared_pool;
    try {
      const res = await apiRequest<{
        use_shared_pool: boolean;
        has_personal_webhooks: boolean;
        shared_pool: UserStorageSettingsResponse['shared_pool'];
      }>('/api/v1/user/storage-settings', {
        method: 'PATCH',
        body: JSON.stringify({ use_shared_pool: nextValue }),
      });
      setStorage((prev) =>
        prev
          ? {
              ...prev,
              use_shared_pool: res.use_shared_pool,
              has_personal_webhooks: res.has_personal_webhooks,
              shared_pool: res.shared_pool,
            }
          : prev
      );
      onStorageChanged?.();
    } catch (error) {
      setWebhookError(error instanceof Error ? error.message : 'Không thể cập nhật trạng thái Pool chung.');
    } finally {
      setTogglingPool(false);
    }
  };

  const handleAddWebhook = async (e: React.FormEvent) => {
    e.preventDefault();
    setWebhookError(null);
    setWebhookSuccess(null);
    if (!webhookUrl.trim()) {
      setWebhookError(isVi ? 'Vui lòng nhập URL Discord Webhook.' : 'Please enter a Discord Webhook URL.');
      return;
    }
    setAddingWebhook(true);
    try {
      const res = await apiRequest<{
        webhook: PersonalWebhookItem;
        webhooks: PersonalWebhookItem[];
        has_personal_webhooks: boolean;
      }>('/api/v1/user/webhooks', {
        method: 'POST',
        body: JSON.stringify({
          url: webhookUrl.trim(),
          label: webhookLabel.trim() || undefined,
        }),
      });
      setStorage((prev) =>
        prev
          ? {
              ...prev,
              webhooks: res.webhooks,
              has_personal_webhooks: res.has_personal_webhooks,
            }
          : prev
      );
      setWebhookUrl('');
      setWebhookLabel('');
      setWebhookSuccess(
        isVi
          ? `Đã kết nối kênh "${res.webhook.label}" thành công.`
          : `Connected channel "${res.webhook.label}" successfully.`
      );
      onStorageChanged?.();
    } catch (error) {
      setWebhookError(
        error instanceof Error
          ? error.message
          : isVi
          ? 'URL Discord Webhook không hợp lệ.'
          : 'Invalid Discord Webhook URL.'
      );
    } finally {
      setAddingWebhook(false);
    }
  };

  const handleTestWebhook = async (id: string) => {
    setTestingId(id);
    setWebhookError(null);
    try {
      const res = await apiRequest<{
        healthy: boolean;
        latencyMs: number;
        message: string;
        webhook: PersonalWebhookItem;
      }>(`/api/v1/user/webhooks/${id}/test`, { method: 'POST' });
      setStorage((prev) =>
        prev
          ? {
              ...prev,
              webhooks: prev.webhooks.map((w) => (w.id === id ? res.webhook : w)),
            }
          : prev
      );
      setTestMessages((prev) => ({
        ...prev,
        [id]: { ok: res.healthy, text: res.message },
      }));
    } catch (error) {
      setTestMessages((prev) => ({
        ...prev,
        [id]: {
          ok: false,
          text: error instanceof Error ? error.message : isVi ? 'Kiểm tra thất bại' : 'Health check failed',
        },
      }));
    } finally {
      setTestingId(null);
    }
  };

  const handleDeleteWebhook = async (id: string) => {
    setDeletingId(id);
    setWebhookError(null);
    setWebhookSuccess(null);
    try {
      const res = await apiRequest<{
        deleted: boolean;
        webhooks: PersonalWebhookItem[];
        has_personal_webhooks: boolean;
      }>(`/api/v1/user/webhooks/${id}`, { method: 'DELETE' });
      setStorage((prev) =>
        prev
          ? {
              ...prev,
              webhooks: res.webhooks,
              has_personal_webhooks: res.has_personal_webhooks,
            }
          : prev
      );
      onStorageChanged?.();
    } catch (error) {
      setWebhookError(error instanceof Error ? error.message : 'Không thể xóa kênh lưu trữ.');
    } finally {
      setDeletingId(null);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setMsg(null);
    setErr(null);
    try {
      const res = await apiRequest<{ user: UserProfile }>('/api/v1/auth/me', {
        method: 'PATCH',
        body: JSON.stringify({
          display_name: displayName,
          idle_logout_minutes: idleLogoutMinutes,
          current_password: newPassword ? currentPassword : undefined,
          new_password: newPassword || undefined,
        }),
      });
      onUserUpdated(res.user);
      setCurrentPassword('');
      setNewPassword('');
      setMsg(isVi ? 'Đã lưu thay đổi tài khoản!' : 'Account settings updated!');
    } catch (error) {
      setErr(error instanceof Error ? error.message : 'Update failed');
    }
  };

  const useSharedPool = storage?.use_shared_pool ?? true;
  const hasPersonal = storage?.has_personal_webhooks ?? false;
  const dailyLimit = storage?.shared_pool.daily_limit ?? 100_000;
  const usedToday = storage?.shared_pool.used_today ?? 0;
  const remainingToday = storage?.shared_pool.remaining_today ?? dailyLimit;
  const pctUsed = storage?.shared_pool.pct_used ?? 0;
  const progressBarWidth = usedToday > 0 ? Math.max(2, pctUsed) : 0;

  return (
    <div className="p-4 sm:p-6 lg:p-8 space-y-6 max-w-5xl mx-auto">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
          {isVi ? 'Cài đặt' : 'Settings'}
        </h1>
        <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
          {isVi
            ? 'Quản lý ngôn ngữ hiển thị, kết nối lưu trữ, hiệu năng truyền tải và bảo mật tài khoản.'
            : 'Manage display language, storage connections, transfer performance, and account security.'}
        </p>
      </div>

      {/* Card 1: Shared Storage Infrastructure */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 rounded-2xl p-6 shadow-xs space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-start gap-3.5">
            <div className="w-11 h-11 rounded-xl bg-blue-50 dark:bg-blue-950/50 text-blue-600 dark:text-blue-400 flex items-center justify-center shrink-0">
              <Server className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-slate-900 dark:text-white">
                {isVi ? 'Hạ tầng lưu trữ chung' : 'Shared Storage Infrastructure'}
              </h2>
              <p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5">
                {useSharedPool
                  ? isVi
                    ? 'Đang bật — sử dụng hạ tầng lưu trữ được quản lý tập trung cho các tác vụ tải lên.'
                    : 'Enabled — uses centrally managed storage infrastructure for uploads.'
                  : isVi
                  ? 'Đang tắt — chỉ sử dụng kênh lưu trữ cá nhân (Webhook) của riêng bạn để tải tệp lên.'
                  : 'Disabled — only uploads through your personal Discord Webhook channels.'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              role="switch"
              aria-checked={useSharedPool}
              aria-label={isVi ? 'Bật hoặc tắt hạ tầng lưu trữ chung' : 'Toggle shared storage infrastructure'}
              disabled={storageLoading || togglingPool}
              onClick={handleToggleSharedPool}
              className={`relative inline-flex h-7 w-12 items-center rounded-full transition-colors cursor-pointer disabled:opacity-60 ${
                useSharedPool ? 'bg-blue-600' : 'bg-slate-300 dark:bg-slate-700'
              }`}
            >
              <span
                className={`inline-block h-5 w-5 transform rounded-full bg-white shadow-xs transition-transform ${
                  useSharedPool ? 'translate-x-6' : 'translate-x-1'
                }`}
              />
            </button>
            <span className="text-sm font-medium text-slate-700 dark:text-slate-200 min-w-[62px]">
              {useSharedPool ? (isVi ? 'Đang bật' : 'On') : isVi ? 'Đang tắt' : 'Off'}
            </span>
          </div>
        </div>

        {/* Daily Shared Pool Quota Inner Box */}
        <div className="rounded-xl bg-slate-50/90 dark:bg-slate-950/60 border border-slate-200/80 dark:border-slate-800 p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5 flex-wrap">
              <span className="text-sm font-semibold text-slate-900 dark:text-white">
                {isVi ? 'Hạn mức request hàng ngày của Pool chung' : 'Shared Pool Daily Request Quota'}
              </span>
              <span className="px-2.5 py-0.5 rounded-full bg-blue-100/80 dark:bg-blue-950 text-blue-700 dark:text-blue-300 text-xs font-semibold">
                PuchCloud Pool
              </span>
            </div>
            <span className="text-sm font-bold text-emerald-600 dark:text-emerald-400 tabular-nums">
              {remainingToday.toLocaleString()} {isVi ? 'còn lại' : 'left'} / {dailyLimit.toLocaleString()}
            </span>
          </div>

          <div className="h-2 w-full rounded-full bg-slate-200/80 dark:bg-slate-800 overflow-hidden">
            <div
              className="h-full rounded-full bg-blue-600 transition-all duration-300"
              style={{ width: `${progressBarWidth}%` }}
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            <span>
              {isVi ? 'Đã dùng hôm nay' : 'Used today'}: {usedToday.toLocaleString()} / {dailyLimit.toLocaleString()} ({pctUsed}%)
            </span>
            <span>{isVi ? 'Tự làm mới lúc 00:00 UTC mỗi ngày' : 'Resets daily at 00:00 UTC'}</span>
          </div>

          {hasPersonal && (
            <p className="text-xs font-medium text-emerald-600 dark:text-emerald-400 pt-0.5">
              {isVi
                ? 'Bạn đã có kênh Discord Webhook cá nhân hoạt động – lượt tải lên riêng của bạn không bị giới hạn bởi hạn mức Pool chung.'
                : 'You have active personal Discord Webhook channels — your uploads are not limited by the Shared Pool quota.'}
            </p>
          )}

          {!useSharedPool && !hasPersonal && (
            <div className="flex items-start gap-2 text-xs font-medium text-amber-700 dark:text-amber-400 bg-amber-50 dark:bg-amber-950/40 border border-amber-200/80 dark:border-amber-800/60 rounded-lg px-3 py-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>
                {isVi
                  ? 'Bạn đang tắt Hạ tầng lưu trữ chung và chưa thêm kênh Webhook cá nhân. Hãy bật lại Pool chung hoặc thêm ít nhất 1 Discord Webhook bên dưới để tiếp tục tải tệp lên.'
                  : 'Shared Pool is off and no personal Webhook is connected. Turn Shared Pool back on or add at least one personal Webhook below to upload files.'}
              </span>
            </div>
          )}

          {/* Member Daily Bandwidth / Direct-to-Discord Info */}
          <div className="pt-2 border-t border-slate-200/70 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="inline-flex items-center gap-1.5 font-semibold text-indigo-700 dark:text-indigo-300">
              <span className="w-2 h-2 rounded-full bg-emerald-500" />
              {isVi
                ? 'Upload trực tiếp lên Discord (Không qua Hostinger)'
                : 'Direct Upload to Discord (Bypasses Hostinger)'}
            </span>
            {storage?.is_admin ? (
              <span className="px-2.5 py-0.5 rounded-full bg-emerald-100 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300 font-bold text-[11px]">
                {isVi ? 'Admin: Không giới hạn băng thông & dung lượng' : 'Admin: Unlimited Bandwidth & Quota'}
              </span>
            ) : storage?.member_pool_limits ? (
              <span className="text-slate-600 dark:text-slate-300 tabular-nums">
                {storage.member_pool_limits.unlimited
                  ? isVi
                    ? `Pool chung: Không giới hạn dung lượng/ngày · ${storage.member_pool_limits.member_max_concurrency} luồng`
                    : `Shared Pool: Unlimited daily cap · ${storage.member_pool_limits.member_max_concurrency} stream(s)`
                  : isVi
                  ? `Hạn mức Pool chung hôm nay: ${formatBytes(storage.member_pool_limits.used_bytes_today, lang)} / ${formatBytes(storage.member_pool_limits.member_daily_bytes, lang)} · ${storage.member_pool_limits.member_max_concurrency} luồng`
                  : `Today's Shared Pool cap: ${formatBytes(storage.member_pool_limits.used_bytes_today, lang)} / ${formatBytes(storage.member_pool_limits.member_daily_bytes, lang)} · ${storage.member_pool_limits.member_max_concurrency} stream(s)`}
              </span>
            ) : null}
          </div>
        </div>

        {/* Permissions & Quotas Matrix */}
        <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 overflow-hidden">
          <div className="px-4 py-2.5 bg-slate-50 dark:bg-slate-950/70 border-b border-slate-200/80 dark:border-slate-800 flex items-center justify-between">
            <span className="text-xs font-bold text-slate-900 dark:text-white">
              {isVi ? 'Phân quyền và hạn mức lưu trữ' : 'Permissions & Quotas'}
            </span>
            <span className="text-[11px] font-semibold text-indigo-600 dark:text-indigo-400">
              {storage?.is_admin
                ? isVi
                  ? 'Vai trò hiện tại: Admin'
                  : 'Current role: Admin'
                : isVi
                ? 'Vai trò hiện tại: Thành viên'
                : 'Current role: Member'}
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50/60 dark:bg-slate-900/60 border-b border-slate-200/70 dark:border-slate-800 text-[11px] text-slate-500">
                  <th className="py-2 px-4 font-semibold">{isVi ? 'Tính năng' : 'Feature'}</th>
                  <th className="py-2 px-4 font-semibold text-emerald-700 dark:text-emerald-400">Admin</th>
                  <th className="py-2 px-4 font-semibold text-blue-700 dark:text-blue-400">{isVi ? 'Thành viên' : 'Member'}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-slate-700 dark:text-slate-300">
                <tr>
                  <td className="py-2 px-4 font-medium">{isVi ? 'Sử dụng Pool mặc định' : 'Use Default Pool'}</td>
                  <td className="py-2 px-4 text-emerald-600 dark:text-emerald-400 font-semibold">{isVi ? 'Có' : 'Yes'}</td>
                  <td className="py-2 px-4 text-emerald-600 dark:text-emerald-400 font-semibold">{isVi ? 'Có' : 'Yes'}</td>
                </tr>
                <tr>
                  <td className="py-2 px-4 font-medium">{isVi ? 'Upload không qua Hostinger' : 'Direct Upload (No Hostinger Relay)'}</td>
                  <td className="py-2 px-4 text-emerald-600 dark:text-emerald-400 font-semibold">{isVi ? 'Có' : 'Yes'}</td>
                  <td className="py-2 px-4 text-emerald-600 dark:text-emerald-400 font-semibold">{isVi ? 'Có' : 'Yes'}</td>
                </tr>
                <tr>
                  <td className="py-2 px-4 font-medium">{isVi ? 'Hạn mức upload Pool chung' : 'Shared Pool Upload Limit'}</td>
                  <td className="py-2 px-4 font-semibold text-emerald-600 dark:text-emerald-400">{isVi ? 'Không giới hạn từ PuchCloud' : 'Unlimited'}</td>
                  <td className="py-2 px-4">
                    {storage?.member_pool_limits && !storage.member_pool_limits.unlimited
                      ? `${formatBytes(storage.member_pool_limits.member_daily_bytes, lang)}/${isVi ? 'ngày' : 'day'} (${isVi ? 'Admin cấu hình' : 'Admin configured'})`
                      : isVi
                      ? 'Admin cấu hình'
                      : 'Admin configured'}
                  </td>
                </tr>
                <tr>
                  <td className="py-2 px-4 font-medium">{isVi ? 'Kết nối nhiều webhook riêng' : 'Connect Multiple Personal Webhooks'}</td>
                  <td className="py-2 px-4 text-emerald-600 dark:text-emerald-400 font-semibold">{isVi ? 'Có' : 'Yes'}</td>
                  <td className="py-2 px-4 text-emerald-600 dark:text-emerald-400 font-semibold">{isVi ? 'Có' : 'Yes'}</td>
                </tr>
                <tr>
                  <td className="py-2 px-4 font-medium">{isVi ? 'Tải song song qua webhook riêng' : 'Parallel Upload via Personal Webhooks'}</td>
                  <td className="py-2 px-4 text-emerald-600 dark:text-emerald-400 font-semibold">{isVi ? 'Có' : 'Yes'}</td>
                  <td className="py-2 px-4 text-emerald-600 dark:text-emerald-400 font-semibold">{isVi ? 'Có' : 'Yes'}</td>
                </tr>
                <tr>
                  <td className="py-2 px-4 font-medium">{isVi ? 'Theo dõi dung lượng và băng thông' : 'Storage & Bandwidth Tracking'}</td>
                  <td className="py-2 px-4">{isVi ? 'Toàn hệ thống' : 'System-wide'}</td>
                  <td className="py-2 px-4">{isVi ? 'Tài khoản cá nhân' : 'Personal account'}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      </section>

      {/* Card 2: Personal Storage Channels (Discord Webhooks) */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 rounded-2xl p-6 shadow-xs space-y-5">
        <div className="flex items-start gap-3.5">
          <div className="w-11 h-11 rounded-xl bg-blue-50 dark:bg-blue-950/50 text-blue-600 dark:text-blue-400 flex items-center justify-center shrink-0">
            <Webhook className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-base font-bold text-slate-900 dark:text-white">
              {isVi ? 'Kênh lưu trữ cá nhân (Webhook)' : 'Personal Storage Channels (Webhook)'}
            </h2>
            <p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5">
              {isVi
                ? 'Kết nối một hoặc nhiều kênh Webhook riêng để chủ động quản lý không gian lưu trữ và cộng dồn băng thông tải lên.'
                : 'Connect one or more personal Webhook channels to expand your storage space and aggregate upload bandwidth.'}
            </p>
          </div>
        </div>

        {/* System Fallback & Parallel Personal Webhook Status Badges */}
        <div className="flex flex-wrap items-center gap-2">
          <span
            className={`inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full text-xs font-semibold border ${
              storage?.fallback_ready !== false
                ? 'bg-emerald-50 dark:bg-emerald-950/50 border-emerald-200/80 dark:border-emerald-800/60 text-emerald-700 dark:text-emerald-300'
                : 'bg-amber-50 dark:bg-amber-950/50 border-amber-200/80 dark:border-amber-800/60 text-amber-700 dark:text-amber-300'
            }`}
          >
            <Server className="w-3.5 h-3.5" />
            {storage?.fallback_ready !== false
              ? isVi
                ? 'Pool mặc định trực tiếp: Sẵn sàng'
                : 'Direct Default Pool: Ready'
              : isVi
              ? 'Pool mặc định: Chưa sẵn sàng'
              : 'Default Pool: Unavailable'}
          </span>
          {storage && storage.webhooks.filter((w) => w.enabled).length > 0 && (
            <span className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full text-xs font-semibold border bg-indigo-50 dark:bg-indigo-950/50 border-indigo-200/80 dark:border-indigo-800/60 text-indigo-700 dark:text-indigo-300">
              <Webhook className="w-3.5 h-3.5" />
              {isVi
                ? `${storage.webhooks.filter((w) => w.enabled).length} Webhook riêng đang bật → Tối đa ${Math.min(8, Math.max(2, storage.webhooks.filter((w) => w.enabled).length * 2))} luồng tải song song trực tiếp`
                : `${storage.webhooks.filter((w) => w.enabled).length} Personal Webhook(s) active → Up to ${Math.min(8, Math.max(2, storage.webhooks.filter((w) => w.enabled).length * 2))} parallel direct streams`}
            </span>
          )}
        </div>

        <div className="rounded-xl border border-blue-200 dark:border-blue-900 bg-blue-50/60 dark:bg-slate-950/40 p-4 space-y-3">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h3 className="font-semibold text-sm text-slate-900 dark:text-white">{isVi?'Tải lên trực tiếp — thử nghiệm':'Direct upload — beta'}</h3>
              <p className="text-xs text-slate-600 dark:text-slate-400 mt-1">{isVi?'Trình duyệt mã hóa rồi gửi thẳng lên Discord bằng webhook cá nhân của bạn (4 luồng), không đi qua máy chủ PuchCloud. Lựa chọn được ghi nhớ khi tải lại trang; URL chỉ trả về cho chính bạn và không lưu trên thiết bị. Webhook Pool chung không bao giờ được gửi xuống trình duyệt.':'Your browser encrypts and sends straight to Discord through your own webhook (4 streams), bypassing the PuchCloud server. The choice is remembered across reloads; the URL is returned only to you and never stored on the device. Shared-pool webhooks are never exposed.'}</p>
            </div>
            {directActive&&<button type="button" disabled={directBusy} className="text-sm font-semibold text-blue-600 shrink-0 px-2 py-1.5 -my-1.5 disabled:opacity-50" onClick={()=>void deactivateDirect()}>{isVi?'Tắt':'Disable'}</button>}
          </div>
          {directActive?<p className="text-xs font-semibold text-emerald-600">{isVi?`Đang bật cho upload mới${storage?.webhooks.find(w=>w.id===directWebhookId)?` qua “${storage.webhooks.find(w=>w.id===directWebhookId)!.label}”`:''}. Không áp dụng cho Pool chung.`:'Enabled for new uploads. Shared pool unaffected.'}</p>:<p className="text-xs text-slate-700 dark:text-slate-300">{storage && storage.webhooks.some(w=>w.enabled)
            ? (isVi?'Chưa bật. Bấm “Dùng để tải trực tiếp” ở một webhook cá nhân bên dưới.':'Off. Click “Use for direct upload” on one of your personal webhooks below.')
            : (isVi?'Chưa bật. Thêm webhook Discord của riêng bạn ở mục bên dưới, sau đó bấm “Dùng để tải trực tiếp”.':'Off. Add your own Discord webhook below, then click “Use for direct upload”.')}</p>}
          {directError&&<p role="alert" className="text-xs text-red-600">{directError}</p>}
          <p className="text-xs text-slate-500">{isVi?'Nếu trình duyệt không gửi được tới Discord (mạng/CORS), bấm Tắt rồi tải lại tệp; upload sẽ đi qua máy chủ như cũ.':'If the browser cannot reach Discord (network/CORS), click Disable and upload again; it will go through the server as before.'}</p>
        </div>

        {/* Add Personal Webhook Form */}
        <form onSubmit={handleAddWebhook} className="space-y-3">
          <div className="grid grid-cols-1 md:grid-cols-[1fr_220px_auto] gap-3 items-end">
            <div>
              <label
                htmlFor="personal-webhook-url"
                className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
              >
                URL Discord Webhook
              </label>
              <input
                id="personal-webhook-url"
                type="url"
                required
                value={webhookUrl}
                onChange={(e) => setWebhookUrl(e.target.value)}
                placeholder="https://discord.com/api/webhooks/..."
                className="w-full px-3.5 py-2.5 text-sm rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500"
              />
            </div>

            <div>
              <label
                htmlFor="personal-webhook-label"
                className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
              >
                {isVi ? 'Nhãn (tùy chọn)' : 'Label (optional)'}
              </label>
              <input
                id="personal-webhook-label"
                type="text"
                maxLength={60}
                value={webhookLabel}
                onChange={(e) => setWebhookLabel(e.target.value)}
                placeholder={isVi ? 'Ví dụ: Kênh lưu trữ 1' : 'e.g., Storage Channel 1'}
                className="w-full px-3.5 py-2.5 text-sm rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500"
              />
            </div>

            <button
              type="submit"
              disabled={addingWebhook}
              className="inline-flex items-center justify-center gap-1.5 px-5 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-sm font-semibold shadow-xs cursor-pointer transition-colors"
            >
              {addingWebhook ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />}
              {isVi ? 'Thêm' : 'Add'}
            </button>
          </div>

          {webhookError && (
            <div className="flex items-center gap-2 text-xs font-medium text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800/60 rounded-xl px-3.5 py-2.5">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{webhookError}</span>
            </div>
          )}

          {webhookSuccess && (
            <div className="flex items-center gap-2 text-xs font-medium text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800/60 rounded-xl px-3.5 py-2.5">
              <Check className="w-4 h-4 shrink-0" />
              <span>{webhookSuccess}</span>
            </div>
          )}
        </form>

        {/* 4-Step Collapsible Guide */}
        <div className="rounded-xl bg-slate-50/90 dark:bg-slate-950/60 border border-slate-200/80 dark:border-slate-800 overflow-hidden">
          <button
            type="button"
            aria-expanded={guideOpen}
            onClick={() => setGuideOpen((prev) => !prev)}
            className="w-full px-4 py-3.5 flex items-center justify-between gap-3 text-left hover:bg-slate-100/70 dark:hover:bg-slate-900/60 transition-colors cursor-pointer"
          >
            <span className="text-sm font-semibold text-slate-800 dark:text-slate-100">
              {isVi ? 'Hướng dẫn tạo Discord Webhook trong 4 bước' : 'How to create a Discord Webhook in 4 steps'}
            </span>
            <span className="text-sm font-semibold text-blue-600 dark:text-blue-400 shrink-0">
              {guideOpen
                ? isVi
                  ? 'Ẩn hướng dẫn'
                  : 'Hide guide'
                : isVi
                ? 'Xem hướng dẫn'
                : 'View guide'}
            </span>
          </button>

          {guideOpen && (
            <ol className="px-4 pb-4 pt-1 border-t border-slate-200/70 dark:border-slate-800 space-y-2 text-xs text-slate-600 dark:text-slate-300 list-decimal list-inside">
              <li>
                {isVi
                  ? 'Mở máy chủ Discord cá nhân (hoặc tạo mới 1 máy chủ riêng miễn phí chỉ có mình bạn).'
                  : 'Open your personal Discord server (or create a free private server for yourself).'}
              </li>
              <li>
                {isVi
                  ? 'Chọn một kênh văn bản (ví dụ #puchcloud-storage) và nhấn biểu tượng bánh răng Chỉnh sửa kênh.'
                  : 'Pick a text channel (e.g., #puchcloud-storage) and click the gear icon (Edit Channel).'}
              </li>
              <li>
                {isVi
                  ? 'Vào mục Tích hợp (Integrations) → chọn Webhooks → nhấn Webhook mới (New Webhook).'
                  : 'Go to Integrations → Webhooks → click New Webhook.'}
              </li>
              <li>
                {isVi
                  ? 'Nhấn Sao chép URL Webhook (Copy Webhook URL), dán vào ô phía trên rồi bấm + Thêm. Bạn có thể thêm nhiều kênh để tăng tốc độ tải lên song song.'
                  : 'Click Copy Webhook URL, paste it above, and click + Add. Add multiple channels to parallelize uploads.'}
              </li>
            </ol>
          )}
        </div>

        {/* Connected Personal Webhooks List */}
        {storageLoading ? (
          <div className="py-4 text-xs text-slate-400">{isVi ? 'Đang tải danh sách kênh...' : 'Loading channels...'}</div>
        ) : !storage || storage.webhooks.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-200 dark:border-slate-800 px-4 py-6 text-center text-xs text-slate-500 dark:text-slate-400">
            {isVi
              ? 'Chưa có kênh lưu trữ cá nhân nào. Dán URL Discord Webhook ở trên để mở rộng không gian lưu trữ riêng và không giới hạn hạn mức Pool chung.'
              : 'No personal storage channels yet. Paste a Discord Webhook URL above to expand your own storage infrastructure.'}
          </div>
        ) : (
          <div className="space-y-3">
            {storage.webhooks.map((w) => {
              const isHealthy = w.status === 'healthy' || w.status === 'configured';
              const isRateLimited = w.status === 'rate_limited';
              const feedback = testMessages[w.id];
              return (
                <div
                  key={w.id}
                  className="rounded-xl bg-slate-50/75 dark:bg-slate-950/60 border border-slate-200/80 dark:border-slate-800 px-4 py-3.5 flex flex-wrap items-center justify-between gap-3"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex items-center gap-2.5 flex-wrap">
                      <span className="text-sm font-bold text-slate-900 dark:text-white truncate">{w.label}</span>
                      <span
                        className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold ${
                          isHealthy
                            ? 'bg-emerald-100/80 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300'
                            : isRateLimited
                            ? 'bg-amber-100/80 dark:bg-amber-950 text-amber-700 dark:text-amber-300'
                            : 'bg-rose-100/80 dark:bg-rose-950 text-rose-700 dark:text-rose-300'
                        }`}
                      >
                        {isHealthy
                          ? isVi
                            ? 'Hoạt động'
                            : 'Active'
                          : isRateLimited
                          ? isVi
                            ? 'Giới hạn tốc độ'
                            : 'Rate limited'
                          : isVi
                          ? 'Lỗi kết nối'
                          : 'Error'}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                      <span>Channel: {w.channel_id || w.webhook_id}</span>
                      <span>
                        {isVi ? 'Đã lưu' : 'Stored'}: {formatBytes(w.bytes_stored, lang)}
                      </span>
                      <span>
                        {isVi ? 'Thêm lúc' : 'Added'}: {formatDateTime(w.created_at, lang)}
                      </span>
                    </div>

                    {feedback && (
                      <div
                        className={`text-xs font-medium ${
                          feedback.ok ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'
                        }`}
                      >
                        {feedback.text}
                      </div>
                    )}
                    {!feedback && w.last_error && (
                      <div className="text-xs text-rose-600 dark:text-rose-400">{w.last_error}</div>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {w.enabled && (directWebhookId === w.id ? (
                      <span className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 text-xs font-semibold">
                        <Zap className="w-3.5 h-3.5" />
                        {isVi ? 'Đang tải trực tiếp' : 'Direct upload on'}
                      </span>
                    ) : (
                      <button
                        type="button"
                        disabled={directBusy}
                        onClick={() => void activateDirectById(w.id)}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold cursor-pointer disabled:opacity-60 transition-colors"
                      >
                        <Zap className="w-3.5 h-3.5" />
                        {isVi ? 'Dùng để tải trực tiếp' : 'Use for direct upload'}
                      </button>
                    ))}
                    <button
                      type="button"
                      disabled={testingId === w.id}
                      onClick={() => handleTestWebhook(w.id)}
                      aria-label={`${isVi ? 'Kiểm tra' : 'Test'} ${w.label}`}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer disabled:opacity-60 transition-colors"
                    >
                      {testingId === w.id ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin text-blue-600" />
                      ) : (
                        <Activity className="w-3.5 h-3.5 text-slate-500" />
                      )}
                      {isVi ? 'Kiểm tra' : 'Test'}
                    </button>

                    <button
                      type="button"
                      disabled={deletingId === w.id}
                      onClick={() => handleDeleteWebhook(w.id)}
                      aria-label={`${isVi ? 'Xóa' : 'Delete'} ${w.label}`}
                      className="p-2 rounded-xl text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer disabled:opacity-60 transition-colors"
                    >
                      {deletingId === w.id ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : (
                        <Trash2 className="w-4 h-4" />
                      )}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Card 2.5: Per-device transfer tuning */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 rounded-2xl p-6 shadow-xs space-y-4">
        <div className="flex items-start gap-3.5">
          <div className="w-11 h-11 rounded-xl bg-blue-50 dark:bg-blue-950/50 text-blue-600 dark:text-blue-400 flex items-center justify-center shrink-0">
            <Zap className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-base font-bold text-slate-900 dark:text-white">
              {isVi ? 'Tốc độ truyền tải (thiết bị này)' : 'Transfer speed (this device)'}
            </h2>
            <p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5">
              {isVi
                ? 'Lưu riêng trên trình duyệt này — máy yếu hoặc mạng yếu có thể chọn số nhỏ hơn mà không ảnh hưởng thiết bị khác.'
                : "Saved on this browser only — a weaker device or connection can pick smaller numbers without affecting your other devices."}
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              {isVi ? 'Kích thước khối (Transfer block size)' : 'Transfer block size'}
            </label>
            <select
              value={devicePrefs.blockSizeMb}
              onChange={(e) => applyDevicePrefs({ blockSizeMb: Number(e.target.value) as DeviceTransferPrefs['blockSizeMb'] })}
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
            >
              {BLOCK_SIZE_OPTIONS_MB.map((mb) => (
                <option key={mb} value={mb}>
                  {mb} MB
                </option>
              ))}
            </select>
            <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
              {isVi ? 'Khối lớn hơn = ít request hơn nhưng cần mạng ổn định.' : 'Bigger blocks = fewer requests, but need a stabler connection.'}
            </p>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              {isVi ? 'Luồng song song (Parallel streams)' : 'Parallel streams'}
            </label>
            <select
              value={devicePrefs.maxParallelStreams}
              onChange={(e) =>
                applyDevicePrefs({ maxParallelStreams: Number(e.target.value) as DeviceTransferPrefs['maxParallelStreams'] })
              }
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
            >
              {PARALLEL_STREAM_OPTIONS.map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
            <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
              {isVi
                ? `Giới hạn thực tế vẫn không vượt quá trần admin cho phép hiện tại (${serverConcurrencyCap} luồng).`
                : `Actually capped at whatever the admin currently allows (${serverConcurrencyCap} streams).`}
            </p>
          </div>
        </div>
      </section>

      {/* Card 2.6: Referral program / VIP */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 rounded-2xl p-6 shadow-xs space-y-4">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-white">
            <Gift className="w-4 h-4 text-blue-600" />
            {isVi ? 'Chương trình mời bạn' : 'Referral program'}
          </div>
          {user.is_vip && (
            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-amber-100 dark:bg-amber-900/40 text-amber-700 dark:text-amber-300 text-xs font-medium">
              <Crown className="w-3.5 h-3.5" />
              VIP{user.vip_until ? ` · ${isVi ? 'đến' : 'until'} ${formatDateTime(user.vip_until, lang)}` : ''}
            </span>
          )}
        </div>
        <p className="text-xs text-slate-500 dark:text-slate-400">
          {isVi
            ? 'Mỗi người đăng ký bằng link của bạn: bạn nhận ngay +10GB dung lượng, +100 lượt pool/ngày, +10 share link và +3 ngày VIP. Top 10 người mời nhiều nhất luôn được giữ VIP 1 năm.'
            : "Each signup through your link grants you +10GB storage, +100 pool requests/day, +10 share links and +3 VIP days. The top 10 referrers always keep a full year of VIP."}
        </p>
        <div className="flex items-center gap-2">
          <input
            readOnly
            value={referralLink}
            className="flex-1 min-w-0 px-3 py-2 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
          />
          <button
            type="button"
            onClick={copyReferralLink}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium cursor-pointer"
          >
            {referralCopied ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
            {referralCopied ? (isVi ? 'Đã chép' : 'Copied') : (isVi ? 'Sao chép' : 'Copy')}
          </button>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-center">
          <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
            <div className="text-lg font-bold text-slate-900 dark:text-white">{user.referral_count ?? 0}</div>
            <div className="text-[11px] text-slate-500">{isVi ? 'Đã mời' : 'Referrals'}</div>
          </div>
          <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
            <div className="text-lg font-bold text-slate-900 dark:text-white">{formatBytes(user.bonus_quota_bytes || 0, lang)}</div>
            <div className="text-[11px] text-slate-500">{isVi ? 'Dung lượng thưởng' : 'Bonus storage'}</div>
          </div>
          <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
            <div className="text-lg font-bold text-slate-900 dark:text-white">{user.bonus_pool_daily_requests ?? 0}</div>
            <div className="text-[11px] text-slate-500">{isVi ? 'Lượt pool/ngày' : 'Pool requests/day'}</div>
          </div>
          <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
            <div className="text-lg font-bold text-slate-900 dark:text-white">{user.bonus_share_links ?? 0}</div>
            <div className="text-[11px] text-slate-500">{isVi ? 'Share link thưởng' : 'Bonus share links'}</div>
          </div>
        </div>
        {leaderboard.length > 0 && (
          <div className="pt-2 border-t border-slate-100 dark:border-slate-800">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-300 mb-2">
              <Users className="w-3.5 h-3.5" />
              {isVi ? 'Bảng xếp hạng (Top 10)' : 'Leaderboard (Top 10)'}
            </div>
            <ol className="space-y-1">
              {leaderboard.map((row, i) => (
                <li key={i} className="flex items-center justify-between text-xs px-2 py-1 rounded-lg bg-slate-50 dark:bg-slate-950">
                  <span className="text-slate-600 dark:text-slate-300">
                    #{i + 1} {row.display_name}
                  </span>
                  <span className="font-medium text-slate-900 dark:text-white">{row.referral_count}</span>
                </li>
              ))}
            </ol>
          </div>
        )}
      </section>

      {/* Card 2.7: Storage by category */}
      {storageBreakdown.length > 0 && (
        <section className="bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 rounded-2xl p-6 shadow-xs space-y-3">
          <div className="text-sm font-bold text-slate-900 dark:text-white">
            {isVi ? 'Dung lượng theo loại tệp' : 'Storage by file type'}
          </div>
          <div className="w-full h-2.5 rounded-full overflow-hidden bg-slate-100 dark:bg-slate-800 flex">
            {storageBreakdown.map((c, i) => (
              <div
                key={c.category}
                style={{ width: `${(c.bytes / totalStorageBytes) * 100}%` }}
                className={['bg-blue-500', 'bg-emerald-500', 'bg-amber-500', 'bg-violet-500', 'bg-rose-500', 'bg-slate-400'][i % 6]}
                title={`${categoryLabel(c.category)}: ${formatBytes(c.bytes, lang)}`}
              />
            ))}
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
            {storageBreakdown.map((c) => (
              <div key={c.category} className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
                {categoryIcon(c.category)}
                <span className="flex-1">{categoryLabel(c.category)}</span>
                <span className="font-medium text-slate-900 dark:text-white">{formatBytes(c.bytes, lang)}</span>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Card 2.8: PWA install */}
      {!pwaInstalled && (
        <section className="bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 rounded-2xl p-6 shadow-xs flex items-center justify-between gap-4 flex-wrap">
          <div>
            <div className="text-sm font-bold text-slate-900 dark:text-white">
              {isVi ? 'Cài đặt PuchCloud' : 'Install PuchCloud'}
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              {isVi
                ? 'Thêm biểu tượng PuchCloud ra màn hình chính để mở nhanh như một ứng dụng.'
                : 'Add a PuchCloud icon to your home screen for quick, app-like access.'}
            </p>
          </div>
          <button
            type="button"
            disabled={!pwaInstallable}
            onClick={handleInstallClick}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-slate-900 dark:bg-blue-600 text-white text-xs font-medium disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
          >
            <DownloadIcon className="w-3.5 h-3.5" />
            {pwaInstallable
              ? (isVi ? 'Cài đặt' : 'Install')
              : (isVi ? 'Trình duyệt chưa hỗ trợ / đã cài' : 'Not available in this browser')}
          </button>
        </section>
      )}

      {/* Card 3: Account Profile & Password */}
      <form
        onSubmit={handleSave}
        className="bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 rounded-2xl p-6 shadow-xs space-y-4"
      >
        <div className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-white">
          <User className="w-4 h-4 text-blue-600" />
          {isVi ? 'Thông tin cá nhân & Bảo mật tài khoản' : 'Profile & Account Security'}
        </div>
        {err && <div className="text-xs text-rose-600">{err}</div>}
        {msg && (
          <div className="text-xs text-emerald-600 flex items-center gap-1">
            <Check className="w-3.5 h-3.5" />
            {msg}
          </div>
        )}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs text-slate-500 mb-1">Email</label>
            <input
              readOnly
              value={user.email}
              className="w-full px-3 py-2 text-sm rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-slate-500"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-500 mb-1">
              {isVi ? 'Tên hiển thị' : 'Display name'}
            </label>
            <input
              type="text"
              required
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
            />
          </div>
        </div>

        <div className="pt-4 border-t border-slate-100 dark:border-slate-800">
          <label className="block text-xs text-slate-500 mb-1">
            {isVi ? 'Tự động đăng xuất khi không hoạt động' : 'Auto sign-out when inactive'}
          </label>
          <select
            value={idleLogoutMinutes}
            onChange={(e) => setIdleLogoutMinutes(Number(e.target.value))}
            className="w-full sm:w-64 px-3 py-2 text-sm rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
          >
            <option value={0}>{isVi ? 'Tắt' : 'Off'}</option>
            <option value={5}>5 {isVi ? 'phút' : 'min'}</option>
            <option value={15}>15 {isVi ? 'phút' : 'min'}</option>
            <option value={30}>30 {isVi ? 'phút' : 'min'}</option>
            <option value={60}>60 {isVi ? 'phút' : 'min'}</option>
          </select>
          <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
            {isVi
              ? 'Áp dụng cho tài khoản này trên mọi thiết bị. Nhớ bấm Lưu thay đổi bên dưới.'
              : 'Applies to this account on every device. Remember to press Save below.'}
          </p>
        </div>

        <div className="pt-4 border-t border-slate-100 dark:border-slate-800 space-y-3">
          <div className="text-sm font-semibold text-slate-900 dark:text-white">
            {isVi ? 'Đổi mật khẩu (tùy chọn)' : 'Change Password (optional)'}
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <input
              type="password"
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              placeholder={isVi ? 'Mật khẩu hiện tại' : 'Current password'}
              className="w-full px-3 py-2 text-sm rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
            />
            <input
              type="password"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              placeholder={isVi ? 'Mật khẩu mới (tối thiểu 8 ký tự)' : 'New password (min 8 chars)'}
              className="w-full px-3 py-2 text-sm rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
            />
          </div>
        </div>

        <div className="flex justify-end">
          <button
            type="submit"
            className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold cursor-pointer"
          >
            {isVi ? 'Lưu cài đặt' : 'Save settings'}
          </button>
        </div>
      </form>

      {/* Transparent encryption model disclosure (§17) */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 rounded-2xl p-5 shadow-xs space-y-2 text-xs text-slate-600 dark:text-slate-300">
        <div className="flex items-center gap-2 font-bold text-slate-900 dark:text-white text-sm">
          <Shield className="w-4 h-4 text-blue-600" />
          {isVi ? 'Kiến trúc mã hóa & Quyền riêng tư' : 'Encryption & Privacy Architecture'}
        </div>
        <p>
          {isVi
            ? 'PuchCloud hỗ trợ mã hóa phía máy chủ (Server-Side Encryption) bằng AES-256-GCM kèm xác thực AAD cho từng phân mảnh tệp để bảo vệ dữ liệu trên ổ đĩa và hỗ trợ HTTP Range streaming.'
            : 'PuchCloud uses Server-Side AES-256-GCM encryption with per-chunk AAD authentication to protect files at rest while enabling HTTP Range streaming.'}
        </p>
        <p className="text-slate-500 dark:text-slate-400">
          {isVi
            ? 'Lưu ý minh bạch: Đây là mã hóa phía máy chủ (server quản lý khóa để giải mã và phát trực tuyến), không phải mã hóa đầu cuối (End-to-End Encryption). Tệp Private luôn được gán header Cache-Control: private, no-store.'
            : 'Transparency note: This is server-side encryption (the server holds key material for streaming), not zero-knowledge end-to-end encryption. Private files always send Cache-Control: private, no-store.'}
        </p>
      </div>
    </div>
  );
};
