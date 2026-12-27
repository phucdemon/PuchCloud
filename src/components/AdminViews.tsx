import React, { useEffect, useState } from 'react';
import {
  Users,
  Files,
  HardDrive,
  Activity,
  Server,
  Database,
  RefreshCw,
  Plus,
  Upload,
  CheckCircle2,
  AlertTriangle,
  ScrollText,
  Sliders,
} from 'lucide-react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
  AreaChart,
  Area,
} from 'recharts';
import { apiRequest } from '../lib/api';
import { formatBytes, formatDateTime, t } from '../i18n/translations';
import type { Language, StorageProviderItem } from '../types/discloud';

/* ─── Admin System Overview & Analytics (§16) ─── */

interface AdminStatsPayload {
  overview: {
    total_users: number;
    total_files: number;
    total_storage_bytes: number;
    today_added_bytes: number;
    total_uploads: number;
    total_downloads: number;
    total_image_views: number;
    upload_bandwidth_bytes: number;
    download_bandwidth_bytes: number;
    cache_hit_rate: number;
    cache_bytes: number;
    cache_max_bytes: number;
    jobs_running: number;
    jobs_failed: number;
  };
  traffic: {
    origin_requests: number;
    cdn_requests: number | null;
    latency_p50_ms: number;
    latency_p95_ms: number;
    latency_p99_ms: number;
    http_4xx: number;
    http_5xx: number;
    http_429: number;
  };
  server: {
    cpu_percent: number;
    cpu_cores: number;
    ram_percent: number;
    ram_used_bytes: number;
    ram_total_bytes: number;
    disk: { total: number; free: number; usedPct: number } | null;
    uptime_seconds: number;
    database_status: string;
    redis_status: string;
    queue_depth: number;
  };
  charts: {
    daily_usage: Array<{ date_key: string; upload_bytes: number; download_bytes: number; uploads: number; downloads: number }>;
    hourly_requests: Array<{ hour_bucket: string; requests: number; errors: number }>;
    storage_by_category: Array<{ category: string; bytes: number; count: number }>;
    top_files: Array<{ id: string; display_name: string; size_bytes: number; access_count: number; download_count: number }>;
    top_api_keys: Array<{ id: string; name: string; key_prefix: string; request_count: number; owner_email: string }>;
  };
  settings: Record<string, string>;
}

export const AdminOverviewView: React.FC<{ lang: Language }> = ({ lang }) => {
  const isVi = lang === 'vi';
  const [data, setData] = useState<AdminStatsPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [cpuThresh, setCpuThresh] = useState('85');
  const [ramThresh, setRamThresh] = useState('85');
  const [trashDays, setTrashDays] = useState('30');
  const [savedNotice, setSavedNotice] = useState(false);

  const load = () => {
    setLoading(true);
    apiRequest<AdminStatsPayload>('/api/v1/admin/stats')
      .then((res) => {
        setData(res);
        setCpuThresh(res.settings.alert_cpu_threshold || '85');
        setRamThresh(res.settings.alert_ram_threshold || '85');
        setTrashDays(res.settings.trash_retention_days || '30');
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  };

  useEffect(load, []);

  const saveThresholds = async (e: React.FormEvent) => {
    e.preventDefault();
    await apiRequest('/api/v1/admin/settings', {
      method: 'PATCH',
      body: JSON.stringify({
        alert_cpu_threshold: cpuThresh,
        alert_ram_threshold: ramThresh,
        trash_retention_days: trashDays,
      }),
    });
    setSavedNotice(true);
    setTimeout(() => setSavedNotice(false), 2500);
  };

  if (loading || !data) {
    return <div className="p-6 text-sm text-slate-400">{isVi ? 'Đang tải thống kê hệ thống...' : 'Loading analytics...'}</div>;
  }

  const ov = data.overview;
  const tr = data.traffic;
  const sv = data.server;

  return (
    <div className="p-4 sm:p-6 space-y-6 max-w-7xl mx-auto">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold text-slate-900 dark:text-white">
            {isVi ? 'Tổng quan hệ thống & Giám sát máy chủ' : 'System Overview & Server Telemetry'}
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            {isVi
              ? 'Số liệu thực tế từ database SQLite, bộ nhớ đệm LRU và máy chủ ứng dụng.'
              : 'Live operational metrics from database, streaming LRU cache, and host OS.'}
          </p>
        </div>
        <button
          type="button"
          onClick={load}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium cursor-pointer"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          {isVi ? 'Làm mới' : 'Refresh'}
        </button>
      </div>

      {/* Primary KPI Grid */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        {[
          {
            label: isVi ? 'Người dùng' : 'Users',
            value: ov.total_users.toLocaleString(),
            sub: `${ov.total_files.toLocaleString()} ${isVi ? 'tệp đang lưu' : 'files'}`,
            icon: Users,
          },
          {
            label: isVi ? 'Tổng dung lượng' : 'Total Storage',
            value: formatBytes(ov.total_storage_bytes, lang),
            sub: `+${formatBytes(ov.today_added_bytes, lang)} ${isVi ? 'hôm nay' : 'today'}`,
            icon: HardDrive,
          },
          {
            label: isVi ? 'Upload / Download / Ảnh' : 'Uploads / DLs / Images',
            value: `${ov.total_uploads} / ${ov.total_downloads} / ${ov.total_image_views}`,
            sub: `BW: ${formatBytes(ov.upload_bandwidth_bytes + ov.download_bandwidth_bytes, lang)}`,
            icon: Files,
          },
          {
            label: isVi ? 'Cache Hit Rate & Jobs' : 'Cache Hit & Jobs',
            value: `${ov.cache_hit_rate}%`,
            sub: `${formatBytes(ov.cache_bytes, lang)} RAM · Jobs: ${ov.jobs_running} run / ${ov.jobs_failed} err`,
            icon: Activity,
          },
        ].map((kpi) => {
          const Icon = kpi.icon;
          return (
            <div
              key={kpi.label}
              className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-1.5"
            >
              <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
                <span>{kpi.label}</span>
                <Icon className="w-4 h-4 text-blue-600" />
              </div>
              <div className="text-xl font-bold text-slate-900 dark:text-white tabular-nums">
                {kpi.value}
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">{kpi.sub}</div>
            </div>
          );
        })}
      </div>

      {/* Charts Row */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-white mb-4">
            {isVi ? 'Request theo giờ (Origin)' : 'Hourly Origin Requests'}
          </h2>
          <div className="h-56">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={data.charts.hourly_requests}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                <XAxis dataKey="hour_bucket" tickFormatter={(v) => String(v).slice(11) + 'h'} tick={{ fontSize: 11 }} />
                <YAxis tick={{ fontSize: 11 }} />
                <Tooltip />
                <Area type="monotone" dataKey="requests" stroke="#2563EB" fill="#3B82F6" fillOpacity={0.18} />
                <Area type="monotone" dataKey="errors" stroke="#E11D48" fill="#F43F5E" fillOpacity={0.18} />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-white mb-4">
            {isVi ? 'Phân loại dung lượng theo định dạng tệp (Bytes)' : 'Storage by File Category'}
          </h2>
          <div className="h-56">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data.charts.storage_by_category}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                <XAxis dataKey="category" tick={{ fontSize: 11 }} />
                <YAxis tick={{ fontSize: 11 }} />
                <Tooltip formatter={(val) => formatBytes(Number(val || 0), lang)} />
                <Bar dataKey="bytes" fill="#2563EB" radius={[6, 6, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Server Health, Latency & Origin vs CDN */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3 text-xs">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-white flex items-center gap-2">
            <Server className="w-4 h-4 text-blue-600" />
            {isVi ? 'Tài nguyên máy chủ' : 'Host Resources'}
          </h2>
          <div className="space-y-2 tabular-nums">
            <div className="flex justify-between">
              <span className="text-slate-500">CPU ({sv.cpu_cores} cores)</span>
              <span className={`font-semibold ${sv.cpu_percent > Number(cpuThresh) ? 'text-rose-600' : 'text-slate-900 dark:text-white'}`}>
                {sv.cpu_percent}%
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-500">RAM</span>
              <span className={`font-semibold ${sv.ram_percent > Number(ramThresh) ? 'text-rose-600' : 'text-slate-900 dark:text-white'}`}>
                {sv.ram_percent}% ({formatBytes(sv.ram_used_bytes, lang)} / {formatBytes(sv.ram_total_bytes, lang)})
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-500">Disk</span>
              <span className="font-semibold text-slate-900 dark:text-white">
                {sv.disk ? `${sv.disk.usedPct}% (${formatBytes(sv.disk.free, lang)} free)` : t(lang, 'noData')}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-500">Database</span>
              <span className="text-emerald-600 dark:text-emerald-400 font-medium">{sv.database_status}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-500">Redis / Worker Queue</span>
              <span className="text-slate-700 dark:text-slate-300">
                {sv.redis_status} (depth: {sv.queue_depth})
              </span>
            </div>
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3 text-xs">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-white flex items-center gap-2">
            <Activity className="w-4 h-4 text-blue-600" />
            {isVi ? 'Độ trễ & Trạng thái HTTP' : 'Latency & HTTP Status'}
          </h2>
          <div className="space-y-2 tabular-nums">
            <div className="flex justify-between">
              <span className="text-slate-500">Origin Requests (recent)</span>
              <span className="font-semibold text-slate-900 dark:text-white">{tr.origin_requests.toLocaleString()}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-500">CDN Requests</span>
              <span className="text-slate-500 dark:text-slate-400 italic">
                {tr.cdn_requests === null ? t(lang, 'noData') : tr.cdn_requests.toLocaleString()}
              </span>
            </div>
            <div className="flex items-center justify-between gap-3">
              <span className="text-slate-500 shrink-0">Latency (p50/p95/p99)</span>
              <span className="font-mono font-semibold text-slate-900 dark:text-white text-right whitespace-nowrap">
                {tr.latency_p50_ms} / {tr.latency_p95_ms} / {tr.latency_p99_ms} ms
              </span>
            </div>
            <div className="flex items-center justify-between gap-3">
              <span className="text-slate-500 shrink-0">HTTP 4xx / 5xx / 429</span>
              <span className="font-mono text-slate-800 dark:text-slate-200 text-right">
                {tr.http_4xx} / <span className={tr.http_5xx > 0 ? 'text-rose-600 font-semibold' : ''}>{tr.http_5xx}</span> / {tr.http_429}
              </span>
            </div>
          </div>
        </div>

        <form
          onSubmit={saveThresholds}
          className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3 text-xs"
        >
          <h2 className="text-sm font-semibold text-slate-900 dark:text-white flex items-center gap-2">
            <Sliders className="w-4 h-4 text-blue-600" />
            {isVi ? 'Ngưỡng cảnh báo & Thùng rác' : 'Alert Thresholds & Retention'}
          </h2>
          <div className="grid grid-cols-3 gap-2">
            <div>
              <label className="block text-[11px] text-slate-500 mb-1">CPU %</label>
              <input
                type="number"
                value={cpuThresh}
                onChange={(e) => setCpuThresh(e.target.value)}
                className="w-full px-2 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 tabular-nums"
              />
            </div>
            <div>
              <label className="block text-[11px] text-slate-500 mb-1">RAM %</label>
              <input
                type="number"
                value={ramThresh}
                onChange={(e) => setRamThresh(e.target.value)}
                className="w-full px-2 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 tabular-nums"
              />
            </div>
            <div>
              <label className="block text-[11px] text-slate-500 mb-1">Trash (d)</label>
              <input
                type="number"
                value={trashDays}
                onChange={(e) => setTrashDays(e.target.value)}
                className="w-full px-2 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 tabular-nums"
              />
            </div>
          </div>
          <div className="flex items-center justify-between">
            {savedNotice ? (
              <span className="text-emerald-600 font-medium">{isVi ? 'Đã lưu!' : 'Saved!'}</span>
            ) : (
              <span />
            )}
            <button
              type="submit"
              className="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-medium cursor-pointer"
            >
              {isVi ? 'Lưu ngưỡng' : 'Save'}
            </button>
          </div>
        </form>
      </div>

      {/* Top Files & Top API Keys */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-white mb-3">
            {isVi ? 'Top tệp có lượt truy xuất cao nhất' : 'Top Accessed Files'}
          </h2>
          {data.charts.top_files.length === 0 ? (
            <div className="text-xs text-slate-400">{t(lang, 'noData')}</div>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
              {data.charts.top_files.map((f) => (
                <div key={f.id} className="py-2 flex items-center justify-between gap-2">
                  <span className="font-medium text-slate-800 dark:text-slate-200 truncate">{f.display_name}</span>
                  <span className="text-slate-500 tabular-nums shrink-0">
                    {f.access_count} views · {f.download_count} DLs · {formatBytes(f.size_bytes, lang)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-white mb-3">
            {isVi ? 'Top API Key hoạt động nhiều nhất' : 'Top API Keys'}
          </h2>
          {data.charts.top_api_keys.length === 0 ? (
            <div className="text-xs text-slate-400">{t(lang, 'noData')}</div>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
              {data.charts.top_api_keys.map((k) => (
                <div key={k.id} className="py-2 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-medium text-slate-800 dark:text-slate-200 truncate">{k.name}</div>
                    <div className="text-[11px] text-slate-400">{k.owner_email} · {k.key_prefix}…</div>
                  </div>
                  <span className="font-mono font-semibold text-slate-700 dark:text-slate-200 tabular-nums">
                    {k.request_count} reqs
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

/* ─── Admin Users Management ─── */

const GIB = 1024 * 1024 * 1024;
const QUOTA_PRESETS: Array<[number, string]> = [
  [1 * GIB, '1 GiB'],
  [5 * GIB, '5 GiB'],
  [10 * GIB, '10 GiB'],
  [50 * GIB, '50 GiB'],
  [100 * GIB, '100 GiB'],
  [500 * GIB, '500 GiB'],
  [1024 * GIB, '1 TiB'],
];
const quotaOptionValue = (bytes: number) => (bytes > 0 ? String(bytes) : 'unlimited');

export const AdminUsersView: React.FC<{ lang: Language }> = ({ lang }) => {
  const isVi = lang === 'vi';
  const [users, setUsers] = useState<
    Array<{
      id: string;
      email: string;
      display_name: string;
      role: 'admin' | 'user';
      quota_bytes: number;
      is_active: number;
      file_count: number;
      used_bytes: number;
      created_at: string;
    }>
  >([]);

  const load = () => {
    apiRequest<{ users: typeof users }>('/api/v1/admin/users')
      .then((res) => setUsers(res.users))
      .catch(() => {});
  };
  useEffect(load, []);

  const updateUser = async (id: string, patch: Record<string, unknown>) => {
    await apiRequest(`/api/v1/admin/users/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
    load();
  };

  return (
    <div className="p-4 sm:p-6 space-y-5 max-w-6xl mx-auto">
      <h1 className="text-lg font-bold text-slate-900 dark:text-white">
        {isVi ? 'Quản lý người dùng & Quota' : 'User Management & Quotas'}
      </h1>
      {/* Phones: one card per user */}
      <div className="sm:hidden space-y-2.5">
        {users.map((u) => {
          const unlimited = u.role === 'admin' || !(u.quota_bytes > 0);
          return (
            <div key={u.id} className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5 space-y-2.5">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-sm font-semibold text-slate-900 dark:text-white truncate">{u.display_name}</div>
                  <div className="text-xs text-slate-500 dark:text-slate-400 truncate">{u.email}</div>
                </div>
                <span className={`shrink-0 text-[10px] font-semibold uppercase px-2 py-0.5 rounded-md ${u.role === 'admin' ? 'bg-blue-50 text-blue-700 dark:bg-blue-950/50 dark:text-blue-300' : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'}`}>{u.role}</span>
              </div>
              <div className="flex items-center justify-between text-xs text-slate-600 dark:text-slate-300 tabular-nums">
                <span>{u.file_count} {isVi ? 'tệp' : 'files'} · {formatBytes(u.used_bytes, lang)} / {unlimited ? (isVi ? 'Không giới hạn' : 'Unlimited') : formatBytes(u.quota_bytes, lang)}</span>
                <span className={u.is_active ? 'text-emerald-600 font-medium' : 'text-rose-600 font-medium'}>{u.is_active ? (isVi ? 'Hoạt động' : 'Active') : isVi ? 'Đang khóa' : 'Disabled'}</span>
              </div>
              <div className="flex items-center gap-2 pt-1 border-t border-slate-100 dark:border-slate-800">
                {u.role === 'admin' ? (
                  <span className="flex-1 text-xs text-slate-500 dark:text-slate-400 pt-1.5">{isVi ? 'Admin: luôn không giới hạn' : 'Admin: always unlimited'}</span>
                ) : (
                  <label className="flex-1 flex items-center gap-2 pt-1.5 text-xs text-slate-500 dark:text-slate-400">
                    {isVi ? 'Hạn mức' : 'Quota'}
                    <select
                      aria-label={isVi ? `Hạn mức dung lượng của ${u.email}` : `Storage quota for ${u.email}`}
                      value={quotaOptionValue(u.quota_bytes)}
                      onChange={(e) => {
                        const v = e.target.value;
                        if (v === 'custom') {
                          const gb = window.prompt(isVi ? 'Nhập hạn mức (GiB):' : 'Quota in GiB:', u.quota_bytes > 0 ? String(Math.round(u.quota_bytes / GIB)) : '20');
                          const n = Number(gb);
                          if (gb !== null && Number.isFinite(n) && n > 0) void updateUser(u.id, { quota_bytes: Math.round(n * GIB) });
                          return;
                        }
                        void updateUser(u.id, { quota_bytes: v === 'unlimited' ? 0 : Number(v) });
                      }}
                      className="flex-1 min-w-0 px-2 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-700 dark:text-slate-200 cursor-pointer"
                    >
                      {!QUOTA_PRESETS.some(([b]) => String(b) === quotaOptionValue(u.quota_bytes)) && quotaOptionValue(u.quota_bytes) !== 'unlimited' && (
                        <option value={quotaOptionValue(u.quota_bytes)}>{formatBytes(u.quota_bytes, lang)}</option>
                      )}
                      {QUOTA_PRESETS.map(([b, label]) => (
                        <option key={b} value={String(b)}>{label}</option>
                      ))}
                      <option value="unlimited">{isVi ? 'Không giới hạn' : 'Unlimited'}</option>
                      <option value="custom">{isVi ? 'Tùy chỉnh…' : 'Custom…'}</option>
                    </select>
                  </label>
                )}
                <button type="button" onClick={() => updateUser(u.id, { is_active: !u.is_active })} className="mt-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200">
                  {u.is_active ? (isVi ? 'Khóa' : 'Disable') : isVi ? 'Mở khóa' : 'Enable'}
                </button>
              </div>
            </div>
          );
        })}
      </div>
      <div className="hidden sm:block bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-x-auto">
        <table className="w-full text-left border-collapse text-xs">
          <thead>
            <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950 text-slate-500">
              <th className="py-3 px-4 font-medium">{isVi ? 'Người dùng' : 'User'}</th>
              <th className="py-3 px-3 font-medium">{isVi ? 'Vai trò' : 'Role'}</th>
              <th className="py-3 px-3 font-medium text-right">{isVi ? 'Tệp' : 'Files'}</th>
              <th className="py-3 px-3 font-medium text-right">{isVi ? 'Đã dùng / Quota' : 'Used / Quota'}</th>
              <th className="py-3 px-3 font-medium">{isVi ? 'Trạng thái' : 'Status'}</th>
              <th className="py-3 px-4 font-medium text-right">{isVi ? 'Thao tác' : 'Actions'}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            {users.map((u) => (
              <tr key={u.id}>
                <td className="py-3 px-4">
                  <div className="font-medium text-slate-900 dark:text-white">{u.display_name}</div>
                  <div className="text-slate-400">{u.email}</div>
                </td>
                <td className="py-3 px-3 font-medium uppercase text-[11px]">{u.role}</td>
                <td className="py-3 px-3 text-right tabular-nums">{u.file_count}</td>
                <td className="py-3 px-3 text-right tabular-nums whitespace-nowrap">
                  {formatBytes(u.used_bytes, lang)} /{' '}
                  {u.role === 'admin' || !(u.quota_bytes > 0) ? (
                    <span className="inline-flex items-center px-1.5 py-0.5 rounded-md bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 font-semibold">
                      {isVi ? 'Không giới hạn' : 'Unlimited'}
                    </span>
                  ) : (
                    formatBytes(u.quota_bytes, lang)
                  )}
                </td>
                <td className="py-3 px-3">
                  <span className={u.is_active ? 'text-emerald-600 font-medium' : 'text-rose-600 font-medium'}>
                    {u.is_active ? (isVi ? 'Hoạt động' : 'Active') : isVi ? 'Đang khóa' : 'Disabled'}
                  </span>
                </td>
                <td className="py-3 px-4 text-right space-x-2 whitespace-nowrap">
                  {u.role === 'admin' ? (
                    <span className="text-[11px] text-slate-400" title={isVi ? 'Quản trị viên luôn không giới hạn dung lượng' : 'Administrators are always unlimited'}>
                      {isVi ? 'Admin: không giới hạn' : 'Admin: unlimited'}
                    </span>
                  ) : (
                    <select
                      aria-label={isVi ? `Hạn mức dung lượng của ${u.email}` : `Storage quota for ${u.email}`}
                      value={quotaOptionValue(u.quota_bytes)}
                      onChange={(e) => {
                        const v = e.target.value;
                        if (v === 'custom') {
                          const gb = window.prompt(isVi ? 'Nhập hạn mức (GiB):' : 'Quota in GiB:', u.quota_bytes > 0 ? String(Math.round(u.quota_bytes / GIB)) : '20');
                          const n = Number(gb);
                          if (gb !== null && Number.isFinite(n) && n > 0) void updateUser(u.id, { quota_bytes: Math.round(n * GIB) });
                          return;
                        }
                        void updateUser(u.id, { quota_bytes: v === 'unlimited' ? 0 : Number(v) });
                      }}
                      className="px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-700 dark:text-slate-200 cursor-pointer"
                    >
                      {!QUOTA_PRESETS.some(([b]) => String(b) === quotaOptionValue(u.quota_bytes)) && quotaOptionValue(u.quota_bytes) !== 'unlimited' && (
                        <option value={quotaOptionValue(u.quota_bytes)}>{formatBytes(u.quota_bytes, lang)}</option>
                      )}
                      {QUOTA_PRESETS.map(([b, label]) => (
                        <option key={b} value={String(b)}>{label}</option>
                      ))}
                      <option value="unlimited">{isVi ? 'Không giới hạn' : 'Unlimited'}</option>
                      <option value="custom">{isVi ? 'Tùy chỉnh…' : 'Custom…'}</option>
                    </select>
                  )}
                  <button
                    type="button"
                    onClick={() => updateUser(u.id, { is_active: !u.is_active })}
                    className="text-slate-600 dark:text-slate-300 hover:underline cursor-pointer"
                  >
                    {u.is_active ? (isVi ? 'Khóa' : 'Disable') : isVi ? 'Mở khóa' : 'Enable'}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
};

/* ─── Admin Storage Providers & DisCloud Legacy v2/v3/v4.2 Import (§14) ─── */

export const AdminStorageView: React.FC<{
  lang: Language;
  onLegacyImported: () => void;
}> = ({ lang, onLegacyImported }) => {
  const isVi = lang === 'vi';
  const [providers, setProviders] = useState<StorageProviderItem[]>([]);
  const [showAdd, setShowAdd] = useState(false);
  const [showLegacy, setShowLegacy] = useState(false);

  // Add Provider Form
  const [pName, setPName] = useState('');
  const [pType, setPType] = useState<'s3' | 'r2' | 'minio' | 'local'>('r2');
  const [endpoint, setEndpoint] = useState('');
  const [bucket, setBucket] = useState('');
  const [accessKey, setAccessKey] = useState('');
  const [secretKey, setSecretKey] = useState('');
  const [chunkMb, setChunkMb] = useState('8');

  // Legacy Import Form
  const [legacyJson, setLegacyJson] = useState('');
  const [legacyPassword, setLegacyPassword] = useState('');
  const [legacyResult, setLegacyResult] = useState<string | null>(null);
  const [legacyError, setLegacyError] = useState<string | null>(null);
  const [testResults, setTestResults] = useState<Record<string, string>>({});

  const load = () => {
    apiRequest<{ providers: StorageProviderItem[] }>('/api/v1/admin/storage-providers')
      .then((res) => setProviders(res.providers))
      .catch(() => {});
  };
  useEffect(load, []);

  const handleAddProvider = async (e: React.FormEvent) => {
    e.preventDefault();
    await apiRequest('/api/v1/admin/storage-providers', {
      method: 'POST',
      body: JSON.stringify({
        name: pName,
        provider_type: pType,
        endpoint,
        bucket,
        access_key: accessKey,
        secret_key: secretKey,
        chunk_size_bytes: Math.max(1, Number(chunkMb) || 8) * 1024 * 1024,
      }),
    });
    setPName('');
    setEndpoint('');
    setBucket('');
    setAccessKey('');
    setSecretKey('');
    setShowAdd(false);
    load();
  };

  const handleTest = async (id: string) => {
    setTestResults((prev) => ({ ...prev, [id]: '...' }));
    try {
      const res = await apiRequest<{ health: { healthy: boolean; latencyMs: number; message: string } }>(
        `/api/v1/admin/storage-providers/${id}/test`,
        { method: 'POST' }
      );
      setTestResults((prev) => ({
        ...prev,
        [id]: `${res.health.healthy ? 'OK' : 'ERR'} (${res.health.latencyMs}ms): ${res.health.message}`,
      }));
      load();
    } catch (e) {
      setTestResults((prev) => ({ ...prev, [id]: e instanceof Error ? e.message : 'Test failed' }));
    }
  };

  const handleImportLegacy = async (e: React.FormEvent) => {
    e.preventDefault();
    setLegacyError(null);
    setLegacyResult(null);
    try {
      const res = await apiRequest<{
        filename: string;
        legacy_version: string;
        total_chunks: number;
        expired_chunks: number;
        password_verified: boolean | null;
      }>('/api/v1/admin/legacy/import', {
        method: 'POST',
        body: JSON.stringify({
          metadata_json: legacyJson,
          password: legacyPassword || undefined,
        }),
      });
      setLegacyResult(
        isVi
          ? `Đã import thành công "${res.filename}" (${res.legacy_version}, ${res.total_chunks} chunks, ${res.expired_chunks} URL hết hạn${
              res.password_verified ? ', mật khẩu xác thực khớp' : ''
            }).`
          : `Imported "${res.filename}" (${res.legacy_version}, ${res.total_chunks} chunks, ${res.expired_chunks} expired URLs).`
      );
      setLegacyJson('');
      setLegacyPassword('');
      load();
      onLegacyImported();
    } catch (err) {
      setLegacyError(err instanceof Error ? err.message : 'Import failed');
    }
  };

  return (
    <div className="p-4 sm:p-6 space-y-6 max-w-6xl mx-auto">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold text-slate-900 dark:text-white">
            {isVi ? 'Quản lý Storage Provider & Import DisCloud Legacy' : 'Storage Providers & Legacy Importer'}
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            {isVi
              ? 'Hỗ trợ Local Storage, Amazon S3, Cloudflare R2, MinIO và đọc metadata DisCloud v2/v3/v4.2.'
              : 'Configure Local Disk, S3, Cloudflare R2, MinIO, and import DisCloud v2/v3/v4.2 metadata.'}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setShowLegacy((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium cursor-pointer"
          >
            <Upload className="w-3.5 h-3.5" />
            {isVi ? 'Import DisCloud v2/v3/v4.2' : 'Import Legacy Metadata'}
          </button>
          <button
            type="button"
            onClick={() => setShowAdd((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            {isVi ? 'Thêm Storage Provider' : 'Add Provider'}
          </button>
        </div>
      </div>

      {/* DisCloud Legacy Importer Panel */}
      {showLegacy && (
        <form
          onSubmit={handleImportLegacy}
          className="bg-white dark:bg-slate-900 border border-blue-200 dark:border-blue-900 rounded-xl p-5 space-y-3"
        >
          <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
            {isVi ? 'Import Metadata DisCloud Legacy (v2 / v3 / v4.2)' : 'Import DisCloud Legacy JSON Metadata'}
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {isVi
              ? 'Dán nội dung tệp .meta.json từ DisCloud CLI cũ. Hệ thống xác thực cấu trúc, kiểm tra chữ ký hết hạn URL, đối chiếu key_verifier (không lưu mật khẩu plaintext) và thêm vào kho lưu trữ để kiểm tra/chuyển đổi.'
              : 'Paste .meta.json from legacy DisCloud CLI. Validates schema, checks CDN expiry timestamps, verifies key_verifier without storing plaintext passwords.'}
          </p>
          {legacyError && <div className="text-xs text-rose-600">{legacyError}</div>}
          {legacyResult && <div className="text-xs text-emerald-600 font-medium">{legacyResult}</div>}
          <textarea
            rows={7}
            required
            value={legacyJson}
            onChange={(e) => setLegacyJson(e.target.value)}
            placeholder='{"version": "discloud-4.2", "file_id": "...", "original_filename": "...", "original_size": 1024, "chunk_size": 8388580, "total_chunks": 1, "encryption": {...}, "chunks": [...]}'
            className="w-full p-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 font-mono text-xs"
          />
          <div className="flex flex-wrap items-center gap-3">
            <input
              type="password"
              value={legacyPassword}
              onChange={(e) => setLegacyPassword(e.target.value)}
              placeholder={isVi ? 'Mật khẩu giải mã (tùy chọn, dùng để kiểm tra key_verifier)' : 'Decryption password (optional verification)'}
              className="flex-1 min-w-[240px] px-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
            />
            <button
              type="submit"
              className="px-4 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium cursor-pointer"
            >
              {isVi ? 'Xác thực & Import' : 'Validate & Import'}
            </button>
          </div>
        </form>
      )}

      {/* Add Storage Provider Form */}
      {showAdd && (
        <form
          onSubmit={handleAddProvider}
          className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4 text-xs"
        >
          <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
            {isVi ? 'Cấu hình Storage Provider mới' : 'Configure New Storage Provider'}
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <input
              type="text"
              required
              value={pName}
              onChange={(e) => setPName(e.target.value)}
              placeholder={isVi ? 'Tên hiển thị (VD: Cloudflare R2 SG)' : 'Display Name'}
              className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
            />
            <select
              value={pType}
              onChange={(e) => setPType(e.target.value as 's3' | 'r2' | 'minio' | 'local')}
              className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
            >
              <option value="r2">Cloudflare R2</option>
              <option value="s3">S3-Compatible Storage</option>
              <option value="minio">MinIO</option>
              <option value="local">Local Disk Volume</option>
            </select>
            <input
              type="number"
              min={1}
              max={64}
              value={chunkMb}
              onChange={(e) => setChunkMb(e.target.value)}
              placeholder="Chunk MiB (default 8)"
              className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
            />
            {pType !== 'local' && (
              <>
                <input
                  type="url"
                  required
                  value={endpoint}
                  onChange={(e) => setEndpoint(e.target.value)}
                  placeholder="https://<account>.r2.cloudflarestorage.com"
                  className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
                <input
                  type="text"
                  required
                  value={bucket}
                  onChange={(e) => setBucket(e.target.value)}
                  placeholder="Bucket name"
                  className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
                <input
                  type="text"
                  required
                  value={accessKey}
                  onChange={(e) => setAccessKey(e.target.value)}
                  placeholder="Access Key ID (encrypted at rest)"
                  className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
                <input
                  type="password"
                  required
                  value={secretKey}
                  onChange={(e) => setSecretKey(e.target.value)}
                  placeholder="Secret Access Key (never shown again)"
                  className="sm:col-span-2 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </>
            )}
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowAdd(false)}
              className="px-3.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 cursor-pointer"
            >
              {isVi ? 'Hủy' : 'Cancel'}
            </button>
            <button
              type="submit"
              className="px-4 py-1.5 rounded-lg bg-blue-600 text-white font-medium cursor-pointer"
            >
              {isVi ? 'Lưu Provider' : 'Save Provider'}
            </button>
          </div>
        </form>
      )}

      {/* Providers List */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {providers.map((p) => (
          <div
            key={p.id}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3 text-xs"
          >
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-lg bg-blue-50 dark:bg-blue-950/50 text-blue-600 flex items-center justify-center">
                  <Database className="w-4 h-4" />
                </div>
                <div>
                  <div className="text-sm font-semibold text-slate-900 dark:text-white flex items-center gap-2">
                    {p.name}
                    {p.is_default && (
                      <span className="text-[11px] font-medium text-blue-600 dark:text-blue-400">
                        · {isVi ? 'Mặc định' : 'Default'}
                      </span>
                    )}
                  </div>
                  <div className="text-slate-400 font-mono">
                    {p.provider_type} · chunk {formatBytes(p.chunk_size_bytes, lang)}
                  </div>
                </div>
              </div>
              <span
                className={`inline-flex items-center gap-1 font-medium ${
                  p.status === 'healthy'
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : p.status === 'error'
                    ? 'text-rose-600'
                    : 'text-slate-500'
                }`}
              >
                {p.status === 'healthy' ? (
                  <CheckCircle2 className="w-3.5 h-3.5" />
                ) : (
                  <AlertTriangle className="w-3.5 h-3.5" />
                )}
                {p.status}
              </span>
            </div>

            <div className="grid grid-cols-3 gap-2 pt-2 border-t border-slate-100 dark:border-slate-800 tabular-nums">
              <div>
                <div className="text-slate-400">{isVi ? 'Đã lưu' : 'Used'}</div>
                <div className="font-semibold text-slate-800 dark:text-slate-200 mt-0.5">
                  {formatBytes(p.used_bytes, lang)} ({p.object_count})
                </div>
              </div>
              <div>
                <div className="text-slate-400">Quota</div>
                <div className="font-semibold text-slate-800 dark:text-slate-200 mt-0.5">
                  {p.quota_bytes ? formatBytes(p.quota_bytes, lang) : t(lang, 'undefinedQuota')}
                </div>
              </div>
              <div>
                <div className="text-slate-400">{isVi ? 'Độ trễ' : 'Latency'}</div>
                <div className="font-semibold text-slate-800 dark:text-slate-200 mt-0.5">
                  {p.last_latency_ms !== null ? `${p.last_latency_ms} ms` : '—'}
                </div>
              </div>
            </div>

            {(p.last_error || testResults[p.id]) && (
              <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 text-[11px] font-mono text-slate-600 dark:text-slate-300">
                {testResults[p.id] || p.last_error}
              </div>
            )}

            <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
              <button
                type="button"
                onClick={() => handleTest(p.id)}
                className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 font-medium cursor-pointer"
              >
                {isVi ? 'Kiểm tra kết nối' : 'Test connection'}
              </button>
              {!p.is_default && p.provider_type !== 'discloud_legacy' && (
                <button
                  type="button"
                  onClick={async () => {
                    await apiRequest(`/api/v1/admin/storage-providers/${p.id}`, {
                      method: 'PATCH',
                      body: JSON.stringify({ is_default: true }),
                    });
                    load();
                  }}
                  className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 font-medium cursor-pointer"
                >
                  {isVi ? 'Đặt mặc định' : 'Set default'}
                </button>
              )}
              {p.provider_type !== 'discloud_legacy' && (
                <button
                  type="button"
                  onClick={async () => {
                    await apiRequest(`/api/v1/admin/storage-providers/${p.id}`, {
                      method: 'PATCH',
                      body: JSON.stringify({ accept_uploads: !p.accept_uploads }),
                    });
                    load();
                  }}
                  className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 font-medium cursor-pointer"
                >
                  {p.accept_uploads
                    ? isVi
                      ? 'Tạm ngưng upload'
                      : 'Pause uploads'
                    : isVi
                    ? 'Mở lại upload'
                    : 'Resume uploads'}
                </button>
              )}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
};

/* ─── Admin Audit & Access Logs ─── */

export const AdminLogsView: React.FC<{ lang: Language }> = ({ lang }) => {
  const isVi = lang === 'vi';
  const [tab, setTab] = useState<'audit' | 'access' | 'upload'>('audit');
  const [logs, setLogs] = useState<{
    upload_diagnostics?: Array<{id:string;resource_id:string;request_id:string;status_code:number;detail:string;created_at:string}>;
    audit_logs: Array<{
      id: string;
      actor_email: string | null;
      action: string;
      resource_type: string;
      request_id: string | null;
      status_code: number;
      detail: string;
      created_at: string;
    }>;
    access_logs: Array<{
      id: string;
      method: string;
      path: string;
      status_code: number;
      latency_ms: number;
      bytes_sent: number;
      request_id: string;
      error_reason: string | null;
      created_at: string;
    }>;
  } | null>(null);

  const load = () => {
    apiRequest<typeof logs>('/api/v1/admin/logs?limit=100')
      .then((res) => setLogs(res))
      .catch(() => {});
  };
  useEffect(load, []);

  return (
    <div className="p-4 sm:p-6 space-y-4 max-w-7xl mx-auto">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <ScrollText className="w-5 h-5 text-blue-600" />
            {isVi ? 'Nhật ký quản trị & Truy cập hệ thống' : 'Audit & Access Logs'}
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            {isVi
              ? 'Ghi nhận Request ID, HTTP status và độ trễ. Tuyệt đối không ghi mật khẩu, token hay nội dung tệp.'
              : 'Records Request ID, status code, and latency. Passwords, tokens, and payloads are never logged.'}
          </p>
        </div>
        <div className="no-scrollbar -mx-4 px-4 sm:mx-0 sm:px-0 flex items-center gap-2 overflow-x-auto max-w-[calc(100%+2rem)] sm:max-w-full [&>button]:shrink-0 [&>button]:whitespace-nowrap">
          <button
            type="button"
            onClick={() => setTab('audit')}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer ${
              tab === 'audit' ? 'bg-blue-600 text-white' : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700'
            }`}
          >
            Audit Logs
          </button>
          <button
            type="button"
            onClick={() => setTab('access')}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer ${
              tab === 'access' ? 'bg-blue-600 text-white' : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700'
            }`}
          >
            Access Logs
          </button>
          <button type="button" onClick={()=>{setTab('upload');load();}} className={`px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer ${tab==='upload'?'bg-blue-600 text-white':'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700'}`}>{isVi?'Chẩn đoán upload':'Upload diagnostics'}</button>
          <button type="button" onClick={load} className="px-3 py-1.5 rounded-lg text-xs border border-slate-200 dark:border-slate-700">{isVi?'Làm mới':'Refresh'}</button>
        </div>
      </div>

      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-x-auto">
        {tab === 'upload' ? (
          <div>
            <p className="px-4 py-3 text-xs text-slate-500">{isVi?'Thời gian tính tại Node.js, chưa bao gồm thời gian proxy trung gian nhận dữ liệu. Mỗi hàng là một lần xử lý phần upload.':'Node.js timings exclude time spent buffering at the proxy. One row per upload part attempt.'}</p>
            <table className="w-full text-left border-collapse text-xs whitespace-nowrap">
              <thead><tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-slate-500">{(isVi?['Thời gian','Phiên / phần','Dung lượng','Nhận HTTP','SHA-256','Mã hóa','Chờ','Discord','Ghi tạm','Tổng','HTTP / kết quả']:['Time','Session / part','Bytes','Receive','SHA-256','Encrypt','Queue','Discord','Staging','Total','HTTP / result']).map(x=><th key={x} className="px-3 py-2 font-medium">{x}</th>)}</tr></thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800 tabular-nums">{(logs?.upload_diagnostics||[]).map(row=>{let d:Record<string,number|string>={};try{d=JSON.parse(row.detail);}catch{};return <tr key={row.id}>
                <td className="px-3 py-2 text-slate-500">{formatDateTime(row.created_at,lang)}</td>
                <td className="px-3 py-2 font-mono">{row.resource_id?.slice(0,8)} / {Number(d.part)+1}</td>
                <td className="px-3 py-2">{formatBytes(Number(d.bytes||0),lang)}</td>
                {['receiveMs','hashMs','encryptMs','queueMs','discordMs','stageMs','totalMs'].map(k=><td key={k} className="px-3 py-2">{d[k] ?? '—'} ms</td>)}
                <td className={`px-3 py-2 ${row.status_code>=400?'text-rose-600':'text-emerald-600'}`}>{row.status_code} · {d.reason}{Number(d.upstreamStatus)>0?` (Discord ${d.upstreamStatus})`:''}</td>
              </tr>;})}</tbody>
            </table>
            {!logs?.upload_diagnostics?.length&&<p className="p-6 text-center text-sm text-slate-500">{isVi?'Chưa có dữ liệu. Tải tệp lên để bắt đầu đo.':'No data. Upload a file to collect diagnostics.'}</p>}
          </div>
        ) : tab === 'audit' ? (
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950 text-slate-500">
                <th className="py-2.5 px-4 font-medium">Timestamp</th>
                <th className="py-2.5 px-3 font-medium">Actor</th>
                <th className="py-2.5 px-3 font-medium">Action</th>
                <th className="py-2.5 px-3 font-medium">Request ID</th>
                <th className="py-2.5 px-3 font-medium">Status</th>
                <th className="py-2.5 px-4 font-medium">Detail</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-mono text-[11px]">
              {(logs?.audit_logs || []).map((row) => (
                <tr key={row.id}>
                  <td className="py-2.5 px-4 text-slate-500 whitespace-nowrap">{formatDateTime(row.created_at, lang)}</td>
                  <td className="py-2.5 px-3 font-sans">{row.actor_email || 'system'}</td>
                  <td className="py-2.5 px-3 text-blue-600 dark:text-blue-400">{row.action}</td>
                  <td className="py-2.5 px-3 text-slate-400">{row.request_id?.slice(0, 8) || '—'}</td>
                  <td className="py-2.5 px-3">{row.status_code}</td>
                  <td className="py-2.5 px-4 font-sans text-slate-600 dark:text-slate-300 truncate max-w-xs">{row.detail}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950 text-slate-500">
                <th className="py-2.5 px-4 font-medium">Timestamp</th>
                <th className="py-2.5 px-3 font-medium">Method & Path</th>
                <th className="py-2.5 px-3 font-medium">Status</th>
                <th className="py-2.5 px-3 font-medium text-right">Latency</th>
                <th className="py-2.5 px-3 font-medium">Request ID</th>
                <th className="py-2.5 px-4 font-medium">Error</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-mono text-[11px]">
              {(logs?.access_logs || []).map((row) => (
                <tr key={row.id}>
                  <td className="py-2.5 px-4 text-slate-500 whitespace-nowrap">{formatDateTime(row.created_at, lang)}</td>
                  <td className="py-2.5 px-3">{row.method} {row.path}</td>
                  <td className={`py-2.5 px-3 font-semibold ${row.status_code >= 500 ? 'text-rose-600' : row.status_code >= 400 ? 'text-amber-600' : 'text-emerald-600'}`}>
                    {row.status_code}
                  </td>
                  <td className="py-2.5 px-3 text-right tabular-nums">{row.latency_ms} ms</td>
                  <td className="py-2.5 px-3 text-slate-400">{row.request_id.slice(0, 8)}</td>
                  <td className="py-2.5 px-4 text-rose-500">{row.error_reason || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
};
