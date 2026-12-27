import React, { useEffect, useRef, useState } from 'react';
import {
  Archive,
  ArrowDown,
  ArrowUp,
  Check,
  CheckSquare,
  ChevronRight,
  Clock,
  Copy,
  Download,
  Edit3,
  ExternalLink,
  FileCode,
  FilePlus,
  FileText,
  Film,
  Folder,
  FolderInput,
  FolderPlus,
  FolderUp,
  Grid,
  Image as ImageIcon,
  Info,
  Link2,
  List,
  Menu,
  MoreVertical,
  Music,
  Play,
  RotateCcw,
  Share2,
  Star,
  Trash2,
  UploadCloud,
  Users,
} from 'lucide-react';
import { formatBytes, t } from '../i18n/translations';
import type { FileCategory, FileItem, FolderItem, Language, NavSection } from '../types/discloud';

/*
 * Phone UI ported from the reference design (DisCloud Interactive Preview, mobile 390px).
 * Class names follow the reference one-to-one; data, actions and permissions come from the real app.
 */

export const CARD = 'bg-white border-[#E2E8F0] dark:bg-[#1E293B] dark:border-[#334155]';
export const SUBTLE = 'bg-slate-100/80 dark:bg-slate-800/70';
export const MUTED = 'text-slate-500 dark:text-slate-400';

export interface MobileDriveProps {
  lang: Language;
  section: NavSection;
  folders: FolderItem[];
  files: FileItem[];
  breadcrumbs: Array<{ id: string; name: string }>;
  loading: boolean;
  viewMode: 'grid' | 'list';
  category: FileCategory;
  dateRange: string;
  sortBy: string;
  sortDir: 'asc' | 'desc';
  selectedFileIds: Set<string>;
  selectedFolderIds: Set<string>;
  onCategoryChange: (cat: FileCategory) => void;
  onDateRangeChange: (val: string) => void;
  onSortChange: (col: string) => void;
  onNavigateFolder: (folderId: string | null) => void;
  onChangeSection?: (section: NavSection) => void;
  onToggleViewMode?: () => void;
  onSortBySet?: (col: string) => void;
  onSelectionModeChange?: (on: boolean) => void;
  onOpenCreate?: () => void;
  onSelectFile: (fileId: string, opts: { multi?: boolean; range?: boolean }) => void;
  onSelectFolder: (folderId: string, opts: { multi?: boolean }) => void;
  onSelectAll: () => void;
  onClearSelection: () => void;
  onOpenFile: (file: FileItem) => void;
  onDownloadFile: (file: FileItem) => void;
  onDownloadFolder: (folder: FolderItem) => void;
  onDownloadSelected: () => void;
  onShareFile: (file: FileItem) => void;
  onCopyText: (text: string, label: string) => void;
  onRenameItem: (type: 'file' | 'folder', id: string, currentName: string) => void;
  onCopyFile: (file: FileItem) => void;
  onOpenInfo: (file: FileItem, initialTab?: 'details' | 'versions' | 'tags') => void;
  onMoveItems: (fileIds: string[], folderIds: string[]) => void;
  onToggleStar: (type: 'file' | 'folder', id: string) => void;
  onTrashItems: (fileIds: string[], folderIds: string[], permanent?: boolean) => void;
  onRestoreItem: (type: 'file' | 'folder', id: string) => void;
  onEmptyTrash: () => void;
}

type Target = { type: 'file'; file: FileItem } | { type: 'folder'; folder: FolderItem };

/** Two-letter initials like the reference avatar ("HM"). */
export function initials(name?: string | null, email?: string | null): string {
  const words = (name || '').trim().split(/\s+/).filter(Boolean);
  if (words.length >= 2) return (words[0][0] + words[words.length - 1][0]).toUpperCase();
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return (email || '?').slice(0, 2).toUpperCase();
}

/** "Hôm nay, 14:30" / "Hôm qua" / dd/mm/yyyy — the reference's updatedAt strings. */
export function shortDate(iso: string | null | undefined, lang: Language): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((day(new Date()) - day(d)) / 86_400_000);
  const hm = d.toLocaleTimeString(lang === 'vi' ? 'vi-VN' : 'en-GB', { hour: '2-digit', minute: '2-digit' });
  if (diff === 0) return `${lang === 'vi' ? 'Hôm nay' : 'Today'}, ${hm}`;
  if (diff === 1) return lang === 'vi' ? 'Hôm qua' : 'Yesterday';
  return d.toLocaleDateString(lang === 'vi' ? 'vi-VN' : 'en-GB', { day: '2-digit', month: '2-digit', year: 'numeric' });
}

const extOf = (f: FileItem) => (f.display_name.includes('.') ? f.display_name.split('.').pop()!.toLowerCase().slice(0, 6) : '');

function iconFor(file: FileItem): { Icon: React.ComponentType<{ className?: string; strokeWidth?: number }>; color: string } {
  const ext = extOf(file);
  if (ext === 'pdf') return { Icon: FileText, color: 'text-rose-600 bg-rose-50 dark:bg-rose-500/15 dark:text-rose-400' };
  if (file.category === 'video') return { Icon: Film, color: 'text-purple-600 bg-purple-50 dark:bg-purple-500/15 dark:text-purple-400' };
  if (file.category === 'image') return { Icon: ImageIcon, color: 'text-emerald-600 bg-emerald-50 dark:bg-emerald-500/15 dark:text-emerald-400' };
  if (file.category === 'archive') return { Icon: Archive, color: 'text-amber-600 bg-amber-50 dark:bg-amber-500/15 dark:text-amber-400' };
  if (file.category === 'audio') return { Icon: Music, color: 'text-pink-600 bg-pink-50 dark:bg-pink-500/15 dark:text-pink-400' };
  if (['json', 'md', 'csv', 'txt'].includes(ext)) return { Icon: FileCode, color: 'text-sky-600 bg-sky-50 dark:bg-sky-500/15 dark:text-sky-400' };
  return { Icon: FileText, color: 'text-blue-600 bg-blue-50 dark:bg-blue-500/15 dark:text-blue-400' };
}

/** Reference FileThumbnail: grid = w-full h-24 tile, list = w-10 h-10 tile. */
export function Thumb({ item, size = 'grid' }: { item: Target; size?: 'grid' | 'list' }) {
  const [broken, setBroken] = useState(false);
  if (item.type === 'folder') {
    return size === 'grid' ? (
      <div className="w-full h-24 rounded-lg flex items-center justify-center bg-blue-50/70 dark:bg-blue-500/10">
        <Folder className="w-12 h-12 text-blue-500 fill-blue-500/20" strokeWidth={1.5} />
      </div>
    ) : (
      <div className="w-10 h-10 rounded-lg flex items-center justify-center shrink-0 bg-blue-50 dark:bg-blue-500/15">
        <Folder className="w-5 h-5 text-blue-500 fill-blue-500/20" strokeWidth={1.75} />
      </div>
    );
  }
  const file = item.file;
  const ext = extOf(file);
  if (size === 'grid' && (file.category === 'image' || file.category === 'video')) {
    const realThumb = file.category === 'image' && file.thumbnail_url && !broken;
    return (
      <div className={`relative w-full h-24 rounded-lg overflow-hidden flex items-center justify-center bg-gradient-to-br ${file.category === 'video' ? 'from-indigo-500 via-purple-500 to-pink-500' : 'from-blue-500 via-sky-500 to-indigo-500'}`}>
        {realThumb ? (
          <img src={file.thumbnail_url} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setBroken(true)} className="absolute inset-0 w-full h-full object-cover" />
        ) : (
          <svg className="absolute inset-0 w-full h-full opacity-25" viewBox="0 0 200 120" preserveAspectRatio="none" aria-hidden="true">
            <circle cx="160" cy="25" r="22" fill="white" />
            <path d="M0 95 L55 50 L105 85 L145 45 L200 95 L200 120 L0 120 Z" fill="white" />
          </svg>
        )}
        {file.category === 'video' ? (
          <div className="relative z-10 w-10 h-10 rounded-full bg-black/45 backdrop-blur-sm flex items-center justify-center text-white border border-white/30">
            <Play className="w-4 h-4 fill-white ml-0.5" />
          </div>
        ) : (
          !realThumb && <span className="relative z-10 text-[10px] font-semibold uppercase tracking-wider px-2 py-0.5 rounded bg-black/30 text-white backdrop-blur-sm">{ext}</span>
        )}
      </div>
    );
  }
  const { Icon, color } = iconFor(file);
  return size === 'grid' ? (
    <div className="w-full h-24 rounded-lg flex flex-col items-center justify-center gap-1.5 bg-slate-50 dark:bg-slate-800/80">
      <div className={`w-11 h-11 rounded-xl flex items-center justify-center ${color}`}>
        <Icon className="w-6 h-6" strokeWidth={1.75} />
      </div>
      <span className="text-[10px] font-semibold uppercase text-slate-400">{ext}</span>
    </div>
  ) : (
    <div className={`w-10 h-10 rounded-lg flex items-center justify-center shrink-0 ${color}`}>
      <Icon className="w-5 h-5" strokeWidth={1.75} />
    </div>
  );
}

export const MobileDriveView: React.FC<MobileDriveProps> = (p) => {
  const vi = p.lang === 'vi';
  const [sheet, setSheet] = useState<Target | null>(null);
  const selectedCount = p.selectedFileIds.size + p.selectedFolderIds.size;
  const [selectionMode, setSelectionMode] = useState(false);
  const selecting = selectionMode || selectedCount > 0;
  const isTrash = p.section === 'trash';
  const timer = useRef<number | null>(null);
  const fired = useRef(false);
  useEffect(() => () => { if (timer.current) window.clearTimeout(timer.current); }, []);
  const { onSelectionModeChange } = p;
  useEffect(() => { onSelectionModeChange?.(selecting); }, [selecting, onSelectionModeChange]);
  useEffect(() => () => onSelectionModeChange?.(false), [onSelectionModeChange]);
  // Leaving the section (or the drive) ends selection mode, like the reference.
  useEffect(() => { setSelectionMode(false); }, [p.section]);

  const sectionTitle: Record<string, string> = {
    my_drive: t(p.lang, 'myDrive'),
    recent: t(p.lang, 'recent'),
    starred: t(p.lang, 'starred'),
    shared_with_me: t(p.lang, 'sharedWithMe'),
    trash: t(p.lang, 'trash'),
  };
  const sortLabel: Record<string, string> = { name: t(p.lang, 'sortName'), size: t(p.lang, 'sortSize'), type: t(p.lang, 'sortType'), updated_at: t(p.lang, 'sortUpdated') };
  const categories: Array<{ id: FileCategory; key: string }> = [
    { id: 'all', key: 'all' },
    { id: 'image', key: 'image' },
    { id: 'video', key: 'video' },
    { id: 'audio', key: 'audio' },
    { id: 'document', key: 'document' },
    { id: 'archive', key: 'archive' },
    { id: 'other', key: 'other' },
  ];

  const press = (onLong: () => void) => ({
    onTouchStart: () => {
      fired.current = false;
      timer.current = window.setTimeout(() => { fired.current = true; navigator.vibrate?.(12); onLong(); }, 480);
    },
    onTouchMove: () => { if (timer.current) window.clearTimeout(timer.current); },
    onTouchEnd: () => { if (timer.current) window.clearTimeout(timer.current); },
    onContextMenu: (e: React.MouseEvent) => { e.preventDefault(); if (!fired.current) onLong(); },
  });

  // Reference openFileItem: in selection mode a tap toggles, otherwise folders open and files preview.
  const open = (item: Target) => {
    if (fired.current) { fired.current = false; return; }
    if (selecting) { toggle(item); return; }
    if (isTrash) { setSheet(item); return; }
    if (item.type === 'folder') p.onNavigateFolder(item.folder.id);
    else p.onOpenFile(item.file);
  };
  const toggle = (item: Target) => {
    setSelectionMode(true);
    if (item.type === 'file') p.onSelectFile(item.file.id, { multi: true });
    else p.onSelectFolder(item.folder.id, { multi: true });
  };
  const exitSelectionMode = () => { p.onClearSelection(); setSelectionMode(false); };
  const isSel = (item: Target) => (item.type === 'file' ? p.selectedFileIds.has(item.file.id) : p.selectedFolderIds.has(item.folder.id));
  const nameOf = (item: Target) => (item.type === 'file' ? item.file.display_name : item.folder.name);
  const countLabel = (f: FolderItem) => `${f.item_count ?? 0} ${vi ? 'mục' : 'items'}`;
  const folderItems: Target[] = p.folders.map((folder) => ({ type: 'folder' as const, folder }));
  const fileItems: Target[] = p.files.map((file) => ({ type: 'file' as const, file }));
  // Sorting by type does not pin folders: descending puts them after the files, like the reference.
  const items: Target[] = p.sortBy === 'type' && p.sortDir === 'desc' ? [...fileItems, ...folderItems] : [...folderItems, ...fileItems];
  const allVisibleSelected = items.length > 0 && items.every(isSel);
  // Three-step cycle: Chọn (show checkboxes) -> Chọn tất cả -> Bỏ chọn.
  const handleSelectionCycle = () => {
    if (!selecting) { p.onClearSelection(); setSelectionMode(true); }
    else if (!allVisibleSelected) { setSelectionMode(true); p.onSelectAll(); }
    else exitSelectionMode();
  };
  const sortCycle = ['name', 'type', 'size', 'updated_at'];
  const selectedFiles = p.files.filter((f) => p.selectedFileIds.has(f.id));

  return (
    <div className="flex-1 flex flex-col min-w-0" data-testid="mobile-drive">
      <main className="flex-1 px-3.5 py-3" style={{ paddingBottom: 'calc(env(safe-area-inset-bottom) + 7rem)' }}>
        <div className="space-y-3">
          {/* Breadcrumb + Sort + View Controls */}
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1 overflow-x-auto no-scrollbar min-w-0">
              <button
                type="button"
                onClick={() => p.onNavigateFolder(null)}
                className="font-bold text-base truncate hover:text-blue-600 transition shrink-0 text-slate-800 dark:text-slate-100"
              >
                {sectionTitle[p.section] || t(p.lang, 'myDrive')}
              </button>
              {p.section === 'my_drive' &&
                p.breadcrumbs.map((b) => (
                  <React.Fragment key={b.id}>
                    <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
                    <button type="button" onClick={() => p.onNavigateFolder(b.id)} className="font-semibold text-sm truncate hover:text-blue-600 max-w-[120px] shrink-0 text-slate-800 dark:text-slate-100">
                      {b.name}
                    </button>
                  </React.Fragment>
                ))}
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              {items.length > 0 && (
                <button
                  type="button"
                  onClick={handleSelectionCycle}
                  className={`px-2.5 py-1.5 rounded-xl border text-xs font-medium flex items-center gap-1.5 transition ${
                    selecting && allVisibleSelected
                      ? 'bg-blue-600 text-white border-blue-600'
                      : selecting
                      ? `${CARD} !border-blue-500 text-blue-600`
                      : `${CARD} text-slate-700 dark:text-slate-200`
                  }`}
                >
                  <CheckSquare className="w-3.5 h-3.5 shrink-0" />
                  <span className="text-[11px]">{!selecting ? (vi ? 'Chọn' : 'Select') : !allVisibleSelected ? (vi ? 'Chọn tất cả' : 'Select all') : vi ? 'Bỏ chọn' : 'Deselect'}</span>
                </button>
              )}

              {/* Compact cycle-to-sort + reverse arrow segmented control */}
              <div className={`inline-flex items-center rounded-xl border overflow-hidden text-slate-700 dark:text-slate-200 ${CARD}`}>
                <button
                  type="button"
                  title={vi ? 'Bấm để chuyển tiêu chí sắp xếp' : 'Tap to change sort'}
                  onClick={() => { const next = sortCycle[(sortCycle.indexOf(p.sortBy) + 1) % sortCycle.length]; if (p.onSortBySet) p.onSortBySet(next); else p.onSortChange(next); }}
                  className="px-2.5 py-1.5 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800 transition whitespace-nowrap"
                >
                  {sortLabel[p.sortBy] || sortLabel.name}
                </button>
                <div className="w-px h-4 bg-slate-200 dark:bg-slate-700" />
                <button
                  type="button"
                  aria-label={vi ? 'Đảo chiều sắp xếp' : 'Reverse sort'}
                  title={p.sortDir === 'asc' ? (vi ? 'Tăng dần (Bấm để đảo chiều)' : 'Ascending') : vi ? 'Giảm dần (Bấm để đảo chiều)' : 'Descending'}
                  onClick={() => p.onSortChange(p.sortBy)}
                  className="px-2 py-1.5 text-blue-600 hover:bg-slate-100 dark:hover:bg-slate-800 transition flex items-center justify-center"
                >
                  {p.sortDir === 'asc' ? <ArrowUp className="w-3.5 h-3.5" /> : <ArrowDown className="w-3.5 h-3.5" />}
                </button>
              </div>
              <button
                type="button"
                aria-label={p.viewMode === 'grid' ? (vi ? 'Xem dạng danh sách' : 'List view') : vi ? 'Xem dạng lưới' : 'Grid view'}
                onClick={p.onToggleViewMode}
                className={`p-2 rounded-xl border text-slate-700 dark:text-slate-200 ${CARD}`}
              >
                {p.viewMode === 'grid' ? <List className="w-3.5 h-3.5" /> : <Grid className="w-3.5 h-3.5" />}
              </button>
            </div>
          </div>

          {/* Trash Banner */}
          {isTrash && items.length > 0 && (
            <div className="p-3 rounded-2xl bg-rose-500/10 border border-rose-500/20 flex items-center justify-between gap-2">
              <span className="text-xs text-rose-600 dark:text-rose-400 font-medium">{vi ? 'Tệp tự động xóa vĩnh viễn sau 30 ngày.' : 'Items are permanently deleted after 30 days.'}</span>
              <button type="button" onClick={p.onEmptyTrash} className="px-3 py-1.5 rounded-xl bg-rose-600 text-white text-xs font-semibold shrink-0">
                {t(p.lang, 'emptyTrash')}
              </button>
            </div>
          )}

          {/* Horizontal Filter Chips */}
          {!isTrash && (
            <div className="flex items-center gap-2 overflow-x-auto pb-1 no-scrollbar">
              {categories.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => p.onCategoryChange(c.id)}
                  className={`px-3.5 py-1.5 rounded-full text-xs font-medium whitespace-nowrap transition shrink-0 ${
                    p.category === c.id
                      ? 'bg-blue-600 text-white shadow-sm'
                      : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-50 dark:bg-slate-800 dark:border-transparent dark:text-slate-300 dark:hover:bg-slate-700'
                  }`}
                >
                  {t(p.lang, c.key)}
                </button>
              ))}
            </div>
          )}

          {p.loading ? (
            <div className="grid gap-3 grid-cols-2">
              {Array.from({ length: 6 }).map((_, i) => (
                <div key={i} className={`rounded-xl border p-2.5 animate-pulse ${CARD}`}>
                  <div className={`w-full h-24 rounded-lg ${SUBTLE}`} />
                  <div className={`mt-2.5 h-3 w-3/4 rounded ${SUBTLE}`} />
                  <div className={`mt-1.5 h-2.5 w-1/2 rounded ${SUBTLE}`} />
                </div>
              ))}
            </div>
          ) : items.length === 0 ? (
            /* Empty State */
            <div className="py-16 flex flex-col items-center justify-center text-center">
              <div className={`w-16 h-16 rounded-2xl flex items-center justify-center mb-3 ${SUBTLE}`}>
                <Folder className="w-8 h-8 text-slate-400" />
              </div>
              <p className="font-semibold text-sm text-slate-800 dark:text-slate-100">{isTrash ? (vi ? 'Thùng rác đang trống' : 'Trash is empty') : vi ? 'Thư mục trống' : 'This folder is empty'}</p>
              {p.section === 'my_drive' && (
                <button type="button" onClick={p.onOpenCreate} className="mt-3 px-4 py-2 rounded-xl bg-blue-600 text-white text-xs font-medium">
                  + {t(p.lang, 'uploadFile')}
                </button>
              )}
            </div>
          ) : p.viewMode === 'grid' ? (
            /* GRID VIEW */
            <div className="grid gap-3 grid-cols-2">
              {items.map((item) => {
                const sel = isSel(item);
                const id = item.type === 'file' ? item.file.id : item.folder.id;
                const starred = item.type === 'file' ? item.file.is_starred : item.folder.is_starred;
                const shared = item.type === 'file' && (item.file.visibility !== 'private' || (item.file.active_share_count ?? 0) > 0);
                return (
                  <div
                    key={id}
                    data-testid={item.type === 'file' ? 'mobile-file-card' : 'mobile-folder-card'}
                    onClick={() => open(item)}
                    {...press(() => toggle(item))}
                    className={`group relative rounded-xl border p-2.5 cursor-pointer transition-all select-none [-webkit-touch-callout:none] ${
                      sel ? 'border-blue-600 ring-2 ring-blue-600/20 bg-blue-50/50 dark:bg-blue-950/30' : `${CARD} hover:border-blue-400/60 hover:shadow-sm`
                    }`}
                  >
                    {selecting && (
                      <div
                        onClick={(e) => { e.stopPropagation(); toggle(item); }}
                        className={`absolute top-2 left-2 z-10 w-5 h-5 rounded-md flex items-center justify-center border ${sel ? 'bg-blue-600 border-blue-600 text-white' : 'bg-white/90 border-slate-300'}`}
                      >
                        {sel && <Check className="w-3.5 h-3.5" />}
                      </div>
                    )}
                    <Thumb item={item} size="grid" />
                    <div className="mt-2.5 flex items-start justify-between gap-1">
                      <div className="min-w-0 flex-1">
                        <p className="text-xs font-semibold truncate text-slate-800 dark:text-slate-100">{nameOf(item)}</p>
                        <div className={`flex items-center gap-1.5 mt-0.5 text-[11px] ${MUTED}`}>
                          <span className="truncate">{item.type === 'folder' ? countLabel(item.folder) : formatBytes(item.file.size_bytes, p.lang)}</span>
                          {starred && <Star className="w-3 h-3 text-amber-400 fill-amber-400 shrink-0" />}
                          {shared && <Link2 className="w-3 h-3 text-blue-500 shrink-0" />}
                        </div>
                      </div>
                      <button
                        type="button"
                        aria-label={`${vi ? 'Thao tác' : 'Actions'} ${nameOf(item)}`}
                        onClick={(e) => { e.stopPropagation(); setSheet(item); }}
                        className="w-8 h-8 -mr-1.5 -mt-1 rounded-lg flex items-center justify-center text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
                      >
                        <MoreVertical className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            /* LIST VIEW */
            <div className={`rounded-2xl border overflow-hidden divide-y divide-slate-100 dark:divide-slate-700/70 ${CARD}`}>
              {items.map((item) => {
                const sel = isSel(item);
                const id = item.type === 'file' ? item.file.id : item.folder.id;
                const starred = item.type === 'file' ? item.file.is_starred : item.folder.is_starred;
                const updated = item.type === 'file' ? item.file.updated_at : item.folder.updated_at;
                return (
                  <div
                    key={id}
                    onClick={() => open(item)}
                    {...press(() => toggle(item))}
                    className={`flex items-center gap-3 px-3 py-2.5 cursor-pointer transition select-none [-webkit-touch-callout:none] ${sel ? 'bg-blue-50 dark:bg-blue-950/40' : 'hover:bg-slate-50 dark:hover:bg-slate-800/60'}`}
                  >
                    {selecting && (
                    <button
                        type="button"
                        aria-label={vi ? 'Chọn' : 'Select'}
                        onClick={(e) => { e.stopPropagation(); toggle(item); }}
                        className={`w-5 h-5 rounded-md border flex items-center justify-center shrink-0 ${sel ? 'bg-blue-600 border-blue-600 text-white' : 'border-slate-300 dark:border-slate-600'}`}
                      >
                        {sel && <Check className="w-3.5 h-3.5" />}
                      </button>
                    )}
                    <Thumb item={item} size="list" />
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium truncate text-slate-800 dark:text-slate-100">{nameOf(item)}</p>
                      <p className={`text-[11px] truncate ${MUTED}`}>
                        {item.type === 'folder' ? countLabel(item.folder) : formatBytes(item.file.size_bytes, p.lang)} • {shortDate(updated, p.lang)}
                      </p>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      {starred && <Star className="w-3.5 h-3.5 text-amber-400 fill-amber-400" />}
                      <button
                        type="button"
                        aria-label={`${vi ? 'Thao tác' : 'Actions'} ${nameOf(item)}`}
                        onClick={(e) => { e.stopPropagation(); setSheet(item); }}
                        className="w-9 h-9 rounded-xl flex items-center justify-center text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-700"
                      >
                        <MoreVertical className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </main>

      {/* MULTI-SELECT CONTEXTUAL BAR */}
      {selecting && (
        <div
          className={`fixed z-30 bottom-0 left-0 right-0 px-3 py-2.5 border-t flex items-center justify-between gap-2 ${CARD}`}
          style={{ paddingBottom: 'calc(env(safe-area-inset-bottom) + 10px)' }}
        >
          <div className="flex items-center gap-1.5 min-w-0 text-slate-800 dark:text-slate-100">
            <button type="button" title={t(p.lang, 'deselect')} aria-label={t(p.lang, 'deselect')} onClick={exitSelectionMode} className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0">
              <XIcon />
            </button>
            <span className="text-xs font-bold whitespace-nowrap tabular-nums">{vi ? 'Đã chọn' : 'Selected'} {selectedCount}/{items.length}</span>
            <button
              type="button"
              onClick={() => (allVisibleSelected ? p.onClearSelection() : p.onSelectAll())}
              className="ml-0.5 px-1.5 py-1 rounded-lg text-[11px] font-semibold text-blue-600 hover:bg-blue-50 dark:hover:bg-blue-500/10 whitespace-nowrap"
            >
              {allVisibleSelected ? (vi ? 'Bỏ chọn' : 'Deselect') : vi ? 'Chọn tất cả' : 'Select all'}
            </button>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            {isTrash ? (
              <>
                <button type="button" disabled={!selectedCount} aria-label={t(p.lang, 'restore')} onClick={() => { p.selectedFileIds.forEach((id) => p.onRestoreItem('file', id)); p.selectedFolderIds.forEach((id) => p.onRestoreItem('folder', id)); exitSelectionMode(); }} className="p-2 rounded-xl bg-emerald-600 text-white disabled:opacity-40"><RotateCcw className="w-4 h-4" /></button>
                <button type="button" disabled={!selectedCount} aria-label={t(p.lang, 'deleteForever')} onClick={() => { p.onTrashItems([...p.selectedFileIds], [...p.selectedFolderIds], true); setSelectionMode(false); }} className="p-2 rounded-xl bg-rose-600 text-white disabled:opacity-40"><Trash2 className="w-4 h-4" /></button>
              </>
            ) : (
              <>
                <button type="button" disabled={!selectedCount} title={t(p.lang, 'download')} aria-label={t(p.lang, 'download')} onClick={() => { p.onDownloadSelected(); setSelectionMode(false); }} className="p-2 rounded-xl bg-blue-600 text-white disabled:opacity-40"><Download className="w-4 h-4" /></button>
                <button type="button" disabled={!selectedFiles.length} title={t(p.lang, 'share')} aria-label={t(p.lang, 'share')} onClick={() => { const f = selectedFiles[0]; if (f) p.onShareFile(f); }} className={`p-2 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 disabled:opacity-40 ${SUBTLE}`}><Share2 className="w-4 h-4" /></button>
                <button type="button" disabled={!selectedCount} title={vi ? 'Gắn sao' : 'Star'} aria-label={vi ? 'Gắn sao' : 'Star'} onClick={() => { p.selectedFileIds.forEach((id) => p.onToggleStar('file', id)); p.selectedFolderIds.forEach((id) => p.onToggleStar('folder', id)); exitSelectionMode(); }} className={`p-2 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 disabled:opacity-40 ${SUBTLE}`}><Star className="w-4 h-4" /></button>
                <button type="button" disabled={!selectedCount} title={t(p.lang, 'move')} aria-label={t(p.lang, 'move')} onClick={() => p.onMoveItems([...p.selectedFileIds], [...p.selectedFolderIds])} className={`p-2 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 disabled:opacity-40 ${SUBTLE}`}><FolderInput className="w-4 h-4" /></button>
                <button type="button" disabled={!selectedCount} title={t(p.lang, 'moveToTrash')} aria-label={t(p.lang, 'moveToTrash')} onClick={() => { p.onTrashItems([...p.selectedFileIds], [...p.selectedFolderIds]); setSelectionMode(false); }} className="p-2 rounded-xl bg-rose-600 text-white disabled:opacity-40"><Trash2 className="w-4 h-4" /></button>
              </>
            )}
          </div>
        </div>
      )}

      {sheet && <ActionSheet {...p} target={sheet} isTrash={isTrash} onClose={() => setSheet(null)} />}
    </div>
  );
};

function XIcon() {
  return (
    <svg viewBox="0 0 24 24" className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
      <path d="M18 6 6 18M6 6l12 12" />
    </svg>
  );
}

/** Reference bottom sheet shell: black/40 backdrop, rounded-t-3xl, grab handle. */
export const Sheet: React.FC<{ onClose: () => void; label: string; className?: string; children: React.ReactNode }> = ({ onClose, label, className = 'p-4 pb-6', children }) => {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center" role="dialog" aria-modal="true" aria-label={label}>
      <div className="absolute inset-0 bg-black/40 animate-[fadeIn_.15s_ease-out]" onClick={onClose} />
      <div
        className={`relative z-10 w-full rounded-t-3xl shadow-2xl border max-h-[82%] overflow-y-auto animate-[sheetUp_.22s_cubic-bezier(.2,.8,.2,1)] ${CARD} ${className}`}
        style={{ paddingBottom: 'calc(env(safe-area-inset-bottom) + 1.5rem)' }}
      >
        <div className="w-10 h-1 bg-slate-300 dark:bg-slate-600 rounded-full mx-auto mb-3" />
        {children}
      </div>
    </div>
  );
};

/** FILE ACTION BOTTOM SHEET (reference) wired to real actions. */
const ActionSheet: React.FC<MobileDriveProps & { target: Target; isTrash: boolean; onClose: () => void }> = (p) => {
  const vi = p.lang === 'vi';
  const it = p.target;
  const run = (fn: () => void) => () => { p.onClose(); fn(); };
  const row = 'w-full flex items-center gap-3 px-3 py-2 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-100';
  const quick = `p-2.5 rounded-2xl border flex flex-col items-center gap-1 text-[11px] font-medium text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 ${SUBTLE}`;
  const name = it.type === 'file' ? it.file.display_name : it.folder.name;
  const sub = it.type === 'file'
    ? `${formatBytes(it.file.size_bytes, p.lang)} • ${shortDate(it.file.updated_at, p.lang)}`
    : `${it.folder.item_count ?? 0} ${vi ? 'mục' : 'items'} • ${shortDate(it.folder.updated_at, p.lang)}`;
  const starred = it.type === 'file' ? it.file.is_starred : it.folder.is_starred;

  return (
    <Sheet onClose={p.onClose} label={name}>
      {/* Header File Info */}
      <div className="flex items-center gap-2.5 pb-3 mb-2 border-b border-slate-200 dark:border-slate-700">
        <Thumb item={it} size="list" />
        <div className="min-w-0 flex-1">
          <p className="font-semibold text-sm truncate text-slate-800 dark:text-slate-100">{name}</p>
          <p className={`text-[11px] ${MUTED}`}>{sub}</p>
        </div>
      </div>

      {/* 3 Big Quick Action Buttons */}
      {!p.isTrash && (
        <div className="grid grid-cols-3 gap-2 mb-3">
          {it.type === 'file' ? (
            <>
              <button type="button" className={quick} onClick={run(() => p.onDownloadFile(it.file))}><Download className="w-4 h-4 text-blue-600" /><span>{t(p.lang, 'download')}</span></button>
              <button type="button" className={quick} onClick={run(() => p.onShareFile(it.file))}><Share2 className="w-4 h-4 text-blue-600" /><span>{t(p.lang, 'share')}</span></button>
              <button type="button" className={quick} onClick={run(() => p.onCopyText(it.file.direct_url || it.file.signed_url, vi ? 'Đã sao chép liên kết' : 'Link copied'))}><Link2 className="w-4 h-4 text-blue-600" /><span>{vi ? 'Sao chép liên kết' : 'Copy Link'}</span></button>
            </>
          ) : (
            <>
              <button type="button" className={quick} onClick={run(() => p.onDownloadFolder(it.folder))}><Download className="w-4 h-4 text-blue-600" /><span>{t(p.lang, 'download')}</span></button>
              <button type="button" className={quick} onClick={run(() => p.onRenameItem('folder', it.folder.id, it.folder.name))}><Edit3 className="w-4 h-4 text-blue-600" /><span>{t(p.lang, 'rename')}</span></button>
              <button type="button" className={quick} onClick={run(() => p.onMoveItems([], [it.folder.id]))}><FolderInput className="w-4 h-4 text-blue-600" /><span>{t(p.lang, 'move')}</span></button>
            </>
          )}
        </div>
      )}

      {/* Action List */}
      <div className="space-y-0.5 text-sm">
        {p.isTrash ? (
          <>
            <button type="button" onClick={run(() => p.onRestoreItem(it.type, it.type === 'file' ? it.file.id : it.folder.id))} className="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800 text-emerald-600 font-medium">
              <RotateCcw className="w-4 h-4" /> {t(p.lang, 'restore')}
            </button>
            <button type="button" onClick={run(() => (it.type === 'file' ? p.onTrashItems([it.file.id], [], true) : p.onTrashItems([], [it.folder.id], true)))} className="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl hover:bg-rose-50 dark:hover:bg-rose-500/10 text-rose-600 font-medium">
              <Trash2 className="w-4 h-4" /> {t(p.lang, 'deleteForever')}
            </button>
          </>
        ) : (
          <>
            <button type="button" className={row} onClick={run(() => (it.type === 'file' ? p.onOpenFile(it.file) : p.onNavigateFolder(it.folder.id)))}>
              <ExternalLink className="w-4 h-4" /> {vi ? 'Mở / Xem trước' : 'Open / Preview'}
            </button>
            {it.type === 'file' && (
              <>
                <button type="button" className={row} onClick={run(() => p.onRenameItem('file', it.file.id, it.file.display_name))}><Edit3 className="w-4 h-4" /> {t(p.lang, 'rename')}</button>
                <button type="button" className={row} onClick={run(() => p.onCopyFile(it.file))}><Copy className="w-4 h-4" /> {vi ? 'Tạo bản sao' : 'Make a copy'}</button>
                <button type="button" className={row} onClick={run(() => p.onMoveItems([it.file.id], []))}><FolderInput className="w-4 h-4" /> {t(p.lang, 'move')}</button>
              </>
            )}
            <button type="button" className={row} onClick={run(() => p.onToggleStar(it.type, it.type === 'file' ? it.file.id : it.folder.id))}>
              <Star className={`w-4 h-4 ${starred ? 'text-amber-400 fill-amber-400' : ''}`} />
              {starred ? (vi ? 'Bỏ gắn sao' : 'Remove star') : vi ? 'Gắn sao' : 'Add to starred'}
            </button>
            {it.type === 'file' && (
              <button type="button" className={row} onClick={run(() => p.onOpenInfo(it.file, 'details'))}>
                <Info className="w-4 h-4" /> {vi ? 'Thông tin chi tiết & Lịch sử phiên bản' : 'File details & Version history'}
              </button>
            )}
            <div className="my-1 border-t border-slate-200 dark:border-slate-700" />
            <button type="button" onClick={run(() => (it.type === 'file' ? p.onTrashItems([it.file.id], []) : p.onTrashItems([], [it.folder.id])))} className="w-full flex items-center gap-3 px-3 py-2 rounded-xl hover:bg-rose-50 dark:hover:bg-rose-500/10 text-rose-600 font-medium">
              <Trash2 className="w-4 h-4" /> {t(p.lang, 'moveToTrash')}
            </button>
          </>
        )}
      </div>
    </Sheet>
  );
};

/** MOBILE BOTTOM NAVIGATION BAR (4 TABS) — Drive · Gần đây · Chia sẻ · Thêm. */
export const MobileBottomNav: React.FC<{
  lang: Language;
  activeSection: NavSection;
  onSelect: (s: NavSection) => void;
  onMore: () => void;
}> = ({ lang, activeSection, onSelect, onMore }) => {
  const vi = lang === 'vi';
  const tabs: Array<{ id: NavSection | 'more'; label: string; Icon: React.ComponentType<{ className?: string }> }> = [
    { id: 'my_drive', label: 'Drive', Icon: Folder },
    { id: 'recent', label: vi ? 'Gần đây' : 'Recent', Icon: Clock },
    { id: 'shared_with_me', label: vi ? 'Chia sẻ' : 'Share', Icon: Users },
    { id: 'more', label: vi ? 'Thêm' : 'More', Icon: Menu },
  ];
  return (
    <nav
      aria-label={vi ? 'Điều hướng nhanh' : 'Quick navigation'}
      className={`lg:hidden fixed bottom-0 left-0 right-0 z-20 border-t px-2 pt-1.5 flex items-center justify-around ${CARD}`}
      style={{ paddingBottom: 'calc(env(safe-area-inset-bottom) + 0.75rem)' }}
    >
      {tabs.map(({ id, label, Icon }) => {
        const active = id !== 'more' && activeSection === id;
        return (
          <button
            key={id}
            type="button"
            aria-current={active ? 'page' : undefined}
            onClick={() => (id === 'more' ? onMore() : onSelect(id as NavSection))}
            className={`flex flex-col items-center justify-center min-w-[64px] py-1 rounded-xl transition ${active ? 'text-blue-600' : MUTED}`}
          >
            <Icon className={`w-5 h-5 ${active ? 'stroke-[2.25]' : 'stroke-[1.75]'}`} />
            <span className="text-[10px] font-medium mt-0.5">{label}</span>
          </button>
        );
      })}
    </nav>
  );
};

/** CREATE / UPLOAD BOTTOM SHEET (reference). */
export const MobileCreateSheet: React.FC<{
  lang: Language;
  onClose: () => void;
  onUploadFile: () => void;
  onUploadFolder: () => void;
  onNewFolder: () => void;
  onQuickFile: () => void;
  onImportUrl: () => void;
}> = ({ lang, onClose, onUploadFile, onUploadFolder, onNewFolder, onQuickFile, onImportUrl }) => {
  const vi = lang === 'vi';
  const run = (fn: () => void) => () => { onClose(); fn(); };
  const tile = `p-3.5 rounded-2xl border flex flex-col items-center gap-2 font-medium text-xs text-slate-800 dark:text-slate-100 border-slate-200 dark:border-slate-700 ${SUBTLE}`;
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center" role="dialog" aria-modal="true" aria-label={vi ? 'Tạo mới & Tải lên' : 'Create & Upload'}>
      <div className="absolute inset-0 bg-black/45 animate-[fadeIn_.15s_ease-out]" onClick={onClose} />
      <div className={`relative w-full max-w-md rounded-t-3xl p-5 z-10 shadow-2xl animate-[sheetUp_.22s_cubic-bezier(.2,.8,.2,1)] ${CARD}`} style={{ paddingBottom: 'calc(env(safe-area-inset-bottom) + 1.25rem)' }}>
        <div className="w-10 h-1 bg-slate-300 dark:bg-slate-600 rounded-full mx-auto mb-4" />
        <h3 className="font-bold text-sm mb-3 text-slate-800 dark:text-slate-100">{vi ? 'Tạo mới & Tải lên' : 'Create & Upload'}</h3>
        <div className="grid grid-cols-2 gap-2.5">
          <button type="button" onClick={run(onUploadFile)} className="p-3.5 rounded-2xl bg-blue-600 text-white flex flex-col items-center gap-2 font-medium text-xs">
            <UploadCloud className="w-6 h-6" />
            <span>{t(lang, 'uploadFile')} {vi ? '(Từ máy)' : '(From device)'}</span>
          </button>
          <button type="button" onClick={run(onUploadFolder)} className={tile}>
            <FolderUp className="w-6 h-6 text-purple-500" />
            <span>{t(lang, 'uploadFolder')}</span>
          </button>
          <button type="button" onClick={run(onNewFolder)} className={tile}>
            <FolderPlus className="w-6 h-6 text-blue-500" />
            <span>{t(lang, 'newFolder')}</span>
          </button>
          <button type="button" onClick={run(onQuickFile)} className={tile}>
            <FilePlus className="w-6 h-6 text-emerald-500" />
            <span>{t(lang, 'quickFile')}</span>
          </button>
          <button type="button" onClick={run(onImportUrl)} className={tile}>
            <Link2 className="w-6 h-6 text-amber-500" />
            <span>{vi ? 'Tải từ link' : 'From link'}</span>
          </button>
        </div>
      </div>
    </div>
  );
};
