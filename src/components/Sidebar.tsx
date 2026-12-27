import React from 'react';
import {
  Upload,
  FolderUp,
  HardDrive,
  Clock,
  Star,
  Users,
  Link2,
  Trash2,
  KeyRound,
  Settings,
  LayoutDashboard,
  UserCog,
  Database,
  Sliders,
  ScrollText,
  PanelLeftClose,
  PanelLeftOpen,
  X,
} from 'lucide-react';
import { formatBytes, t } from '../i18n/translations';
import { BrandLogo } from './BrandLogo';
import type { Language, NavSection, UserMetrics, UserProfile } from '../types/discloud';

interface SidebarProps {
  user: UserProfile;
  metrics: UserMetrics | null;
  lang: Language;
  activeSection: NavSection;
  collapsed: boolean;
  mobileOpen: boolean;
  onSelectSection: (section: NavSection) => void;
  onToggleCollapse: () => void;
  onCloseMobile: () => void;
  onTriggerFileUpload: () => void;
  onTriggerFolderUpload: () => void;
}

export const Sidebar: React.FC<SidebarProps> = ({
  user,
  metrics,
  lang,
  activeSection,
  collapsed,
  mobileOpen,
  onSelectSection,
  onToggleCollapse,
  onCloseMobile,
  onTriggerFileUpload,
  onTriggerFolderUpload,
}) => {
  const driveItems: Array<{ id: NavSection; labelKey: string; icon: React.ComponentType<{ className?: string }> }> = [
    { id: 'my_drive', labelKey: 'myDrive', icon: HardDrive },
    { id: 'recent', labelKey: 'recent', icon: Clock },
    { id: 'starred', labelKey: 'starred', icon: Star },
    { id: 'shared_with_me', labelKey: 'sharedWithMe', icon: Users },
    { id: 'share_links', labelKey: 'shareLinks', icon: Link2 },
    { id: 'trash', labelKey: 'trash', icon: Trash2 },
    { id: 'api_integrations', labelKey: 'apiIntegrations', icon: KeyRound },
    { id: 'settings', labelKey: 'settings', icon: Settings },
  ];

  const adminItems: Array<{ id: NavSection; labelKey: string; icon: React.ComponentType<{ className?: string }> }> = [
    { id: 'admin_overview', labelKey: 'adminOverview', icon: LayoutDashboard },
    { id: 'admin_users', labelKey: 'adminUsers', icon: UserCog },
    { id: 'admin_storage', labelKey: 'adminStorage', icon: Database },
    { id: 'admin_settings', labelKey: 'adminSettings', icon: Sliders },
    { id: 'admin_logs', labelKey: 'adminLogs', icon: ScrollText },
  ];

  const itemClass = (collapsed: boolean, active: boolean) =>
    `flex items-center rounded-xl text-[13.5px] font-medium transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600/50 ${
      collapsed ? 'h-10 w-10 shrink-0 justify-center p-0' : 'w-full gap-3 px-3 py-2.5 lg:py-2'
    } ${
      active
        ? 'bg-blue-600/10 text-blue-700 dark:bg-blue-500/15 dark:text-blue-300'
        : 'text-slate-700 dark:text-slate-300 hover:bg-slate-900/[0.05] dark:hover:bg-white/[0.06] hover:text-slate-900 dark:hover:text-slate-100'
    }`;

  const usedBytes = metrics?.storage_used_bytes ?? 0;
  const unlimited = user.role === 'admin' || !(user.quota_bytes > 0);
  const quotaBytes = unlimited ? 0 : user.quota_bytes;
  const quotaLabel = unlimited ? (lang === 'vi' ? 'Không giới hạn' : 'Unlimited') : formatBytes(quotaBytes, lang);
  const usedPct = quotaBytes > 0 ? Math.min(100, Math.round((usedBytes / quotaBytes) * 100)) : 0;

  const renderContent = (collapsed: boolean, isMobile: boolean) => (
    <aside
      aria-label="Sidebar Navigation"
      data-collapsed={collapsed ? 'true' : 'false'}
      className={`flex flex-col h-full border-r border-slate-900/[0.08] dark:border-white/[0.08] transition-[width] duration-200 ease-out select-none overflow-x-hidden ${
        collapsed ? 'w-[68px] bg-[#F0F2F5] dark:bg-[#10131a] py-4' : isMobile ? 'w-[290px] max-w-[86vw] bg-white dark:bg-slate-900 shadow-2xl' : 'w-[252px] bg-[#F8FAFC] dark:bg-slate-900'
      }`}
      style={isMobile ? { paddingTop: 'env(safe-area-inset-top)', paddingBottom: 'env(safe-area-inset-bottom)' } : undefined}
    >
      {/* Top Brand Lockup */}
      {collapsed ? (
        <div className="flex flex-col items-center gap-2 pb-5">
          <button
            type="button"
            onClick={() => onSelectSection('my_drive')}
            title="PuchCloud"
            aria-label="PuchCloud"
            className="inline-flex items-center justify-center rounded-xl focus-visible:ring-2 focus-visible:ring-blue-600/50 focus-visible:outline-none"
          >
            <BrandLogo iconOnly size="md" />
          </button>
          <button
            type="button"
            onClick={onToggleCollapse}
            title={lang === 'vi' ? 'Mở rộng thanh điều hướng' : 'Expand sidebar'}
            aria-label={lang === 'vi' ? 'Mở rộng thanh điều hướng' : 'Expand sidebar'}
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 transition hover:bg-slate-200/70 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-white/10 dark:hover:text-slate-100 focus-visible:ring-2 focus-visible:ring-blue-600/50 focus-visible:outline-none"
          >
            <PanelLeftOpen className="w-4 h-4" />
          </button>
        </div>
      ) : (
        <div className="flex items-center justify-between px-4 pt-4 pb-3">
          <BrandLogo subtitle={t(lang, 'brandSubtitle')} size="md" />
          {!isMobile && (
            <button
              type="button"
              onClick={onToggleCollapse}
              title={lang === 'vi' ? 'Thu gọn thanh điều hướng' : 'Collapse sidebar'}
              aria-label={lang === 'vi' ? 'Thu gọn thanh điều hướng' : 'Collapse sidebar'}
              className="inline-flex p-1.5 rounded-lg text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-100 hover:bg-slate-200/60 dark:hover:bg-slate-800 transition-colors"
            >
              <PanelLeftClose className="w-4 h-4" />
            </button>
          )}
          {isMobile && (
            <button
              type="button"
              onClick={onCloseMobile}
              aria-label="Close navigation menu"
              className="inline-flex h-10 w-10 items-center justify-center rounded-xl text-slate-500 hover:bg-slate-200/60 dark:hover:bg-slate-800"
            >
              <X className="w-5 h-5" />
            </button>
          )}
        </div>
      )}

      {isMobile && !collapsed && (
        <div className="mx-3 mb-3 px-3 py-3 border-y border-slate-100 dark:border-slate-800 flex items-center gap-3">
          <span className="w-10 h-10 rounded-full bg-gradient-to-tr from-blue-600 to-indigo-500 text-white text-sm font-bold flex items-center justify-center shrink-0">
            {(user.display_name || user.email || '?').trim().charAt(0).toUpperCase()}
          </span>
          <div className="min-w-0">
            <div className="text-sm font-semibold text-slate-900 dark:text-white truncate">{user.display_name}</div>
            <div className="text-xs text-slate-500 dark:text-slate-400 truncate">{user.email}</div>
          </div>
        </div>
      )}

      {/* Primary Upload Actions */}
      {!isMobile && (
      <div className={collapsed ? 'flex flex-col items-center gap-2 pb-5' : 'px-3 pb-3 space-y-2'}>
        <button
          type="button"
          onClick={onTriggerFileUpload}
          title={t(lang, 'uploadFile')}
          aria-label={t(lang, 'uploadFile')}
          className={`inline-flex items-center justify-center gap-2 rounded-xl bg-blue-600 hover:bg-blue-700 dark:bg-blue-500 dark:hover:bg-blue-600 text-white font-medium text-sm transition shadow-sm cursor-pointer active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600/50 ${
            collapsed ? 'h-10 w-10 p-0' : 'w-full py-2.5 px-4'
          }`}
        >
          <Upload className="w-4 h-4 shrink-0" />
          {!collapsed && <span className="whitespace-nowrap">{t(lang, 'uploadFile')}</span>}
        </button>
        <button
          type="button"
          onClick={onTriggerFolderUpload}
          title={t(lang, 'uploadFolder')}
          aria-label={t(lang, 'uploadFolder')}
          className={`inline-flex items-center justify-center gap-2 rounded-xl font-medium text-sm transition cursor-pointer active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600/50 ${
            collapsed
              ? 'h-10 w-10 p-0 bg-white dark:bg-[#13161D] hover:bg-[#F0F2F5] dark:hover:bg-[#1A1E28] text-slate-900 dark:text-slate-100 border border-slate-900/[0.08] dark:border-white/[0.08]'
              : 'w-full py-2 px-4 bg-white dark:bg-slate-800/80 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700'
          }`}
        >
          <FolderUp className="w-4 h-4 shrink-0" />
          {!collapsed && <span className="whitespace-nowrap">{t(lang, 'uploadFolder')}</span>}
        </button>
      </div>
      )}

      {/* Navigation Links */}
      <nav aria-label={lang === 'vi' ? 'Điều hướng chính' : 'Main navigation'} className={`flex-1 overflow-y-auto overscroll-contain ${collapsed ? 'no-scrollbar flex flex-col items-center gap-1 px-2' : 'px-2.5 py-1 space-y-0.5'}`}>
        {driveItems.filter((item) => !isMobile || (item.id !== 'recent' && item.id !== 'shared_with_me')).map((item) => {
          const Icon = item.icon;
          const active = activeSection === item.id;
          return (
            <React.Fragment key={item.id}>
            {isMobile && item.id === 'api_integrations' && <div className="my-2 mx-3 border-t border-slate-100 dark:border-slate-800" />}
            <button
              type="button"
              onClick={() => {
                onSelectSection(item.id);
                onCloseMobile();
              }}
              title={collapsed ? t(lang, item.labelKey) : undefined}
              aria-label={collapsed ? t(lang, item.labelKey) : undefined}
              aria-current={active ? 'page' : undefined}
              className={itemClass(collapsed, active)}
            >
              <Icon className="w-4 h-4 shrink-0" />
              {!collapsed && <span className="truncate">{t(lang, item.labelKey)}</span>}
            </button>
            </React.Fragment>
          );
        })}

        {user.role === 'admin' && (
          <div className={`pt-3 mt-3 border-t border-slate-200/70 dark:border-slate-800 ${collapsed ? 'flex w-10 flex-col items-center gap-1' : 'space-y-0.5'}`}>
            {!collapsed && (
              <div className="px-3 pb-1 text-[11px] font-semibold text-slate-400 dark:text-slate-500">
                {t(lang, 'adminSection')}
              </div>
            )}
            {adminItems.map((item) => {
              const Icon = item.icon;
              const active = activeSection === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    onSelectSection(item.id);
                    onCloseMobile();
                  }}
                  title={collapsed ? t(lang, item.labelKey) : undefined}
                  aria-label={collapsed ? t(lang, item.labelKey) : undefined}
                  aria-current={active ? 'page' : undefined}
                  className={itemClass(collapsed, active)}
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  {!collapsed && <span className="truncate">{t(lang, item.labelKey)}</span>}
                </button>
              );
            })}
          </div>
        )}
      </nav>

      {/* Compact quota card for the collapsed rail */}
      {collapsed && (
        <div
          className="mx-auto mt-3 w-11"
          data-testid="sidebar-quota-compact"
          title={`${t(lang, 'storageUsed')}: ${formatBytes(usedBytes, lang)} / ${quotaLabel}${
            metrics?.shared_pool
              ? ` · ${lang === 'vi' ? 'Pool chung hôm nay' : 'Shared pool today'}: ${metrics.shared_pool.remaining_today.toLocaleString()} / ${metrics.shared_pool.daily_limit.toLocaleString()}`
              : ''
          }`}
        >
          <button
            type="button"
            onClick={() => onSelectSection('settings')}
            aria-label={t(lang, 'storageUsed')}
            className="flex w-full flex-col items-center gap-1.5 rounded-xl border border-slate-900/[0.08] bg-white p-2 text-slate-600 transition hover:border-blue-500/40 hover:text-blue-600 dark:border-white/[0.08] dark:bg-[#13161d] dark:text-slate-300 dark:hover:border-blue-400/40 dark:hover:text-blue-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600/50"
          >
            <HardDrive className="w-4 h-4 shrink-0" />
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-white/10">
              <div
                className={`h-full rounded-full transition-all duration-300 ${
                  usedPct >= 90 ? 'bg-rose-500' : usedPct >= 75 ? 'bg-amber-500' : 'bg-blue-600 dark:bg-blue-500'
                }`}
                style={{ width: `${Math.max(usedBytes > 0 ? 2 : 0, usedPct)}%` }}
              />
            </div>
            {metrics?.shared_pool && (
              <div data-testid="sidebar-pool-quota-mini" className="h-1 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-white/10">
                <div
                  className="h-full rounded-full bg-emerald-500 transition-all duration-300"
                  style={{ width: `${Math.max(metrics.shared_pool.used_today > 0 ? 2 : 0, metrics.shared_pool.pct_used)}%` }}
                />
              </div>
            )}
          </button>
        </div>
      )}

      {isMobile && (
        <div className="p-3 shrink-0">
          <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-950/80 p-3.5 shadow-[0_1px_2px_rgba(15,23,42,0.05)]">
            <div className="text-[13px] font-medium text-slate-800 dark:text-slate-200">{t(lang, 'storageUsed')}</div>
            <div className="mt-2 w-full h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
              <div className={`h-full rounded-full ${usedPct >= 90 ? 'bg-rose-500' : usedPct >= 75 ? 'bg-amber-500' : 'bg-blue-600'}`} style={{ width: `${Math.max(usedBytes > 0 ? 3 : 0, usedPct)}%` }} />
            </div>
            <div className="mt-1.5 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
              <span className="font-semibold text-slate-800 dark:text-slate-200">{formatBytes(usedBytes, lang)}</span> / {quotaLabel}
            </div>
            {metrics?.shared_pool && (
              <div className="mt-2.5 pt-2.5 border-t border-slate-100 dark:border-slate-800 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                {lang === 'vi' ? 'Pool chung hôm nay: còn ' : 'Shared pool today: '}
                <span className="font-semibold text-emerald-600 dark:text-emerald-400">{metrics.shared_pool.remaining_today.toLocaleString()}</span>
                {' / '}{metrics.shared_pool.daily_limit.toLocaleString()}{lang === 'vi' ? '' : ' left'}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Bottom Real-Data Quota & Storage Stats Card matching reference */}
      {!collapsed && !isMobile && (
        <div className="p-3">
          <div className="rounded-xl bg-white dark:bg-slate-950/80 border border-slate-200/80 dark:border-slate-800 p-3.5 space-y-2.5 text-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="font-medium text-slate-700 dark:text-slate-300">{t(lang, 'storageUsed')}</span>
              <span className="text-slate-500 dark:text-slate-400 tabular-nums font-medium">{unlimited ? '∞' : `${usedPct}%`}</span>
            </div>
            <div className="w-full h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
              <div
                className={`h-full rounded-full transition-all ${
                  usedPct >= 90 ? 'bg-rose-500' : usedPct >= 75 ? 'bg-amber-500' : 'bg-blue-600'
                }`}
                style={{ width: `${Math.max(usedBytes > 0 ? 2 : 0, usedPct)}%` }}
              />
            </div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
              {formatBytes(usedBytes, lang)} / {quotaLabel}
            </div>

            <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-1.5 text-[11px]">
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-500 dark:text-slate-400">{t(lang, 'monthlyBandwidth')}</span>
                <span className="font-medium text-slate-700 dark:text-slate-200 tabular-nums">
                  {formatBytes(metrics?.monthly_bandwidth_bytes ?? 0, lang)}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-500 dark:text-slate-400">{t(lang, 'fileAccesses')}</span>
                <span className="font-medium text-slate-700 dark:text-slate-200 tabular-nums">
                  {(metrics?.total_file_accesses ?? 0).toLocaleString()}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-500 dark:text-slate-400">{t(lang, 'storageProvider')}</span>
                <span className="font-medium text-emerald-600 dark:text-emerald-400 truncate max-w-[125px]">
                  {metrics?.active_provider
                    ? `${metrics.active_provider.name} (${metrics.active_provider.status})`
                    : '—'}
                </span>
              </div>
            </div>

            {metrics?.shared_pool && (
              <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-1.5 text-[10.5px]">
                <div className="flex items-center justify-between gap-1.5">
                  <span className="text-slate-600 dark:text-slate-300 font-medium whitespace-nowrap">
                    {lang === 'vi' ? 'Pool chung hôm nay' : 'Shared pool today'}
                  </span>
                  <span className="font-semibold text-emerald-600 dark:text-emerald-400 tabular-nums whitespace-nowrap">
                    {metrics.shared_pool.remaining_today.toLocaleString()} {lang === 'vi' ? 'còn lại' : 'left'}
                  </span>
                </div>
                <div className="w-full h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                  <div
                    className="h-full rounded-full bg-blue-600 transition-all"
                    style={{ width: `${Math.max(metrics.shared_pool.used_today > 0 ? 2 : 0, metrics.shared_pool.pct_used)}%` }}
                  />
                </div>
                <div className="flex items-center justify-between gap-1.5 text-[10px] text-slate-500 dark:text-slate-400 tabular-nums">
                  <span className="whitespace-nowrap">
                    {metrics.shared_pool.remaining_today.toLocaleString()} / {metrics.shared_pool.daily_limit.toLocaleString()}
                  </span>
                  {(metrics.personal_webhooks_count ?? 0) > 0 && (
                    <span className="font-semibold text-emerald-600 dark:text-emerald-400 whitespace-nowrap">
                      {lang === 'vi' ? 'Webhook riêng' : 'Own Webhook'}
                    </span>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </aside>
  );

  /* Reference mobile drawer: brand row, profile card, full nav list, storage + bandwidth footer. */
  const renderMobileDrawer = () => {
    const vi = lang === 'vi';
    const words = (user.display_name || '').trim().split(/\s+/).filter(Boolean);
    const ini = words.length >= 2 ? words[0][0] + words[words.length - 1][0] : (words[0] || user.email || '?').slice(0, 2);
    const row = (item: { id: NavSection; labelKey: string; icon: React.ComponentType<{ className?: string }> }) => {
      const Icon = item.icon;
      const active = activeSection === item.id;
      return (
        <button
          key={item.id}
          type="button"
          aria-current={active ? 'page' : undefined}
          onClick={() => { onSelectSection(item.id); onCloseMobile(); }}
          className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium transition ${
            active ? 'bg-blue-50 text-blue-600 dark:bg-blue-500/15 dark:text-blue-400' : 'text-slate-700 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'
          }`}
        >
          <Icon className="w-4 h-4" />
          <span className="truncate">{t(lang, item.labelKey)}</span>
        </button>
      );
    };
    return (
      <aside
        aria-label="Sidebar Navigation"
        className="relative z-10 w-[285px] max-w-[82%] h-full flex flex-col shadow-2xl bg-white dark:bg-[#1E293B] animate-[drawerIn_.22s_cubic-bezier(.2,.8,.2,1)]"
        style={{ paddingTop: 'env(safe-area-inset-top)', paddingBottom: 'env(safe-area-inset-bottom)' }}
      >
        <div className="p-4 flex-1 overflow-y-auto overscroll-contain no-scrollbar">
          <div className="flex items-center justify-between mb-4">
            <BrandLogo subtitle={t(lang, 'brandSubtitle')} size="md" />
            <button type="button" onClick={onCloseMobile} aria-label="Close navigation menu" className="p-2 rounded-xl text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800">
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="p-3 rounded-xl mb-3 flex items-center gap-3 bg-slate-100/80 dark:bg-slate-800/70">
            <div className="w-10 h-10 rounded-full bg-gradient-to-tr from-blue-600 to-indigo-500 text-white font-semibold text-sm flex items-center justify-center shrink-0">
              {ini.toUpperCase()}
            </div>
            <div className="min-w-0">
              <p className="font-semibold text-sm truncate text-slate-800 dark:text-slate-100">{user.display_name}</p>
              <p className="text-xs truncate text-slate-500 dark:text-slate-400">{user.email}</p>
            </div>
          </div>

          <nav aria-label={vi ? 'Điều hướng chính' : 'Main navigation'} className="space-y-0.5">
            {driveItems.map(row)}
            {user.role === 'admin' && (
              <>
                <div className="px-3 pt-4 pb-1 text-[11px] font-semibold uppercase tracking-wide text-slate-400">{t(lang, 'adminSection')}</div>
                {adminItems.map(row)}
              </>
            )}
          </nav>
        </div>

        <div className="p-4 border-t border-slate-200 dark:border-slate-700 shrink-0">
          <div className="flex items-center justify-between text-xs mb-1.5">
            <span className="font-medium text-slate-700 dark:text-slate-200">{vi ? 'Dung lượng đã dùng' : 'Storage used'}</span>
            <span className="font-semibold text-blue-600 tabular-nums">
              {formatBytes(usedBytes, lang)}{unlimited ? '' : ` / ${quotaLabel}`}
            </span>
          </div>
          <div className="w-full h-1.5 rounded-full bg-slate-200 dark:bg-slate-700 overflow-hidden">
            <div
              className={`h-full rounded-full ${usedPct >= 90 ? 'bg-rose-500' : usedPct >= 75 ? 'bg-amber-500' : 'bg-blue-600'}`}
              style={{ width: `${unlimited ? (usedBytes > 0 ? 6 : 0) : Math.max(usedBytes > 0 ? 3 : 0, usedPct)}%` }}
            />
          </div>
          <div className="mt-2.5 flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
            <span className="truncate">
              {unlimited ? (vi ? 'Hạn mức: Không giới hạn' : 'Quota: Unlimited') : `${usedPct}% ${vi ? 'đã dùng' : 'used'}`}
            </span>
            {metrics?.shared_pool ? (
              <span className="font-medium text-emerald-600 dark:text-emerald-400 whitespace-nowrap">
                ● {vi ? 'Pool còn' : 'Pool'} {metrics.shared_pool.remaining_today.toLocaleString()}
              </span>
            ) : (
              <span className="font-medium text-emerald-600 dark:text-emerald-400 whitespace-nowrap">● Discord</span>
            )}
          </div>
        </div>
      </aside>
    );
  };

  return (
    <>
      <div className="hidden lg:block h-full shrink-0">{renderContent(collapsed, false)}</div>
      {mobileOpen && (
        <div className="lg:hidden fixed inset-0 z-50 flex">
          <div className="absolute inset-0 bg-black/45 backdrop-blur-[1px] animate-[fadeIn_.15s_ease-out]" onClick={onCloseMobile} aria-hidden="true" />
          {renderMobileDrawer()}
        </div>
      )}
    </>
  );
};
