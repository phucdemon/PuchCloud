import React, { useEffect, useRef, useState } from 'react';
import {
  Folder,
  FileText,
  Image as ImageIcon,
  Film,
  Music,
  FileArchive,
  File as FileGeneric,
  MoreVertical,
  Star,
  Globe,
  Link2,
  Home,
  ChevronRight,
  FilePlus2,
  FolderPlus,
  ArrowUp,
  ArrowDown,
  ExternalLink,
  Download,
  Share2,
  Copy,
  Pencil,
  Files,
  History,
  Tag,
  FolderInput,
  Info,
  Trash2,
  RotateCcw,
  X,
  Lock,
  Upload,
} from 'lucide-react';
import { formatBytes, formatDateTime, formatUploadDateTime, t } from '../i18n/translations';
import { FileGridCard } from './FileGridCard';
import { MobileDriveView } from './MobileDrive';
import type { FileCategory, FileItem, FolderItem, Language, NavSection, TagItem } from '../types/discloud';

interface FileWorkspaceProps {
  lang: Language;
  section: NavSection;
  folders: FolderItem[];
  files: FileItem[];
  tags: TagItem[];
  breadcrumbs: Array<{ id: string; name: string }>;
  loading: boolean;
  viewMode: 'grid' | 'list';
  category: FileCategory;
  dateRange: string;
  selectedTagId: string;
  sortBy: string;
  sortDir: 'asc' | 'desc';
  selectedFileIds: Set<string>;
  selectedFolderIds: Set<string>;
  onCategoryChange: (cat: FileCategory) => void;
  onDateRangeChange: (val: string) => void;
  onTagFilterChange: (tagId: string) => void;
  onSortChange: (col: string) => void;
  onNavigateFolder: (folderId: string | null) => void;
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
  onOpenNewFolder: () => void;
  onOpenQuickFile: () => void;
  onOpenImportUrl: () => void;
  onTriggerFileUpload: () => void;
  onDropFilesUpload: (files: File[]) => void;
  onDropItemIntoFolder: (itemType: 'file' | 'folder', itemId: string, targetFolderId: string) => void;
  onChangeSection?: (section: NavSection) => void;
  onToggleViewMode?: () => void;
  onSortBySet?: (col: string) => void;
  onSelectionModeChange?: (on: boolean) => void;
  onOpenCreate?: () => void;
}

export function getCategoryIcon(category: FileItem['category'], className = 'w-5 h-5') {
  switch (category) {
    case 'image':
      return <ImageIcon className={`${className} text-emerald-600 dark:text-emerald-400`} />;
    case 'video':
      return <Film className={`${className} text-rose-500 dark:text-rose-400`} />;
    case 'audio':
      return <Music className={`${className} text-amber-600 dark:text-amber-400`} />;
    case 'document':
      return <FileText className={`${className} text-blue-600 dark:text-blue-400`} />;
    case 'archive':
      return <FileArchive className={`${className} text-orange-600 dark:text-orange-400`} />;
    default:
      return <FileGeneric className={`${className} text-slate-500 dark:text-slate-400`} />;
  }
}

export function getCategoryTint(category: FileItem['category']) {
  switch (category) {
    case 'image':
      return 'bg-emerald-50 dark:bg-emerald-950/40';
    case 'video':
      return 'bg-rose-50 dark:bg-rose-950/40';
    case 'audio':
      return 'bg-amber-50 dark:bg-amber-950/40';
    case 'document':
      return 'bg-blue-50 dark:bg-blue-950/40';
    case 'archive':
      return 'bg-orange-50 dark:bg-orange-950/40';
    default:
      return 'bg-slate-100 dark:bg-slate-800';
  }
}

export const FileWorkspace: React.FC<FileWorkspaceProps> = (props) => {
  const {
  lang,
  section,
  folders,
  files,
  tags,
  breadcrumbs,
  loading,
  viewMode,
  category,
  dateRange,
  selectedTagId,
  sortBy,
  sortDir,
  selectedFileIds,
  selectedFolderIds,
  onCategoryChange,
  onDateRangeChange,
  onTagFilterChange,
  onSortChange,
  onNavigateFolder,
  onSelectFile,
  onSelectFolder,
  onSelectAll,
  onClearSelection,
  onOpenFile,
  onDownloadFile,
  onDownloadFolder,
  onDownloadSelected,
  onShareFile,
  onCopyText,
  onRenameItem,
  onCopyFile,
  onOpenInfo,
  onMoveItems,
  onToggleStar,
  onTrashItems,
  onRestoreItem,
  onEmptyTrash,
  onOpenNewFolder,
  onOpenQuickFile,
  onOpenImportUrl,
  onTriggerFileUpload,
  onDropFilesUpload,
  onDropItemIntoFolder,
  } = props;
  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
    type: 'file' | 'folder';
    file?: FileItem;
    folder?: FolderItem;
  } | null>(null);
  const [dragOverWorkspace, setDragOverWorkspace] = useState(false);
  const [dragOverFolderId, setDragOverFolderId] = useState<string | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const close = (e: MouseEvent) => {
      if (menuRef.current && menuRef.current.contains(e.target as Node)) return;
      setContextMenu(null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setContextMenu(null);
    };
    window.addEventListener('mousedown', close);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', close);
      window.removeEventListener('keydown', onKey);
    };
  }, []);

  const openContextMenu = (
    e: React.MouseEvent,
    type: 'file' | 'folder',
    item: FileItem | FolderItem
  ) => {
    e.preventDefault();
    e.stopPropagation();
    const menuWidth = 244;
    const menuHeight = type === 'file' ? 540 : 260;
    const x = Math.min(e.clientX, window.innerWidth - menuWidth - 12);
    const y = Math.min(e.clientY, window.innerHeight - menuHeight - 16);
    setContextMenu({
      x: Math.max(8, x),
      y: Math.max(12, y),
      type,
      file: type === 'file' ? (item as FileItem) : undefined,
      folder: type === 'folder' ? (item as FolderItem) : undefined,
    });
  };

  const categories: Array<{ id: FileCategory; labelKey: string }> = [
    { id: 'all', labelKey: 'all' },
    { id: 'image', labelKey: 'image' },
    { id: 'video', labelKey: 'video' },
    { id: 'audio', labelKey: 'audio' },
    { id: 'document', labelKey: 'document' },
    { id: 'archive', labelKey: 'archive' },
    { id: 'other', labelKey: 'other' },
  ];

  const sortOptions = [
    { id: 'name', labelKey: 'sortName' },
    { id: 'type', labelKey: 'sortType' },
    { id: 'size', labelKey: 'sortSize' },
    { id: 'updated_at', labelKey: 'sortUpdated' },
  ];

  const totalSelected = selectedFileIds.size + selectedFolderIds.size;
  // On phones a tap opens, a long-press selects; desktop keeps click-to-select / double-click-to-open.
  const [isPhone, setIsPhone] = useState(() => typeof window !== 'undefined' && window.matchMedia('(max-width: 639px)').matches);
  useEffect(() => {
    const mq = window.matchMedia('(max-width: 639px)');
    const onChange = () => setIsPhone(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);
  const isTouch = () => typeof window !== 'undefined' && window.matchMedia('(hover: none) and (pointer: coarse)').matches;
  const isTrash = section === 'trash';

  const sectionTitleMap: Record<string, string> = {
    my_drive: t(lang, 'myDrive'),
    recent: t(lang, 'recent'),
    starred: t(lang, 'starred'),
    shared_with_me: t(lang, 'sharedWithMe'),
    trash: t(lang, 'trash'),
  };

  if (isPhone) {
    return <MobileDriveView {...props} />;
  }

  return (
    <div
      className={`flex-1 flex flex-col lg:min-h-0 relative ${
        dragOverWorkspace ? 'ring-2 ring-inset ring-blue-500 bg-blue-50/30 dark:bg-blue-950/20' : ''
      }`}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('Files')) {
          e.preventDefault();
          setDragOverWorkspace(true);
        }
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setDragOverWorkspace(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setDragOverWorkspace(false);
        if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
          onDropFilesUpload(Array.from(e.dataTransfer.files));
        }
      }}
    >
      {/* Horizontal Category & Advanced Filters Bar */}
      <div className="px-4 sm:px-6 pt-3 pb-2 border-b border-slate-200/70 dark:border-slate-800/80 bg-white dark:bg-slate-950">
        <div className="flex sm:flex-wrap items-center justify-between gap-2">
          <div className="no-scrollbar flex-1 -mx-4 px-4 sm:mx-0 sm:px-0 flex items-center gap-1.5 overflow-x-auto pb-1 min-w-0 max-w-full">
            {categories.map((cat) => {
              const active = category === cat.id;
              return (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => onCategoryChange(cat.id)}
                  className={`px-3.5 py-1.5 rounded-full text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    active
                      ? 'bg-blue-600 text-white shadow-xs'
                      : 'bg-slate-100/90 dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800 border border-slate-200/70 dark:border-slate-800'
                  }`}
                >
                  {t(lang, cat.labelKey)}
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-2 shrink-0 pb-1 sm:pb-0">
            <select
              aria-label="Filter by date"
              value={dateRange}
              onChange={(e) => onDateRangeChange(e.target.value)}
              className="max-w-[136px] sm:max-w-none text-xs pl-2 pr-1 sm:px-2.5 py-1 sm:py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300"
            >
              <option value="all">{lang === 'vi' ? 'Mọi thời gian' : 'Any time'}</option>
              <option value="today">{lang === 'vi' ? 'Hôm nay' : 'Today'}</option>
              <option value="7d">{lang === 'vi' ? '7 ngày qua' : 'Last 7 days'}</option>
              <option value="30d">{lang === 'vi' ? '30 ngày qua' : 'Last 30 days'}</option>
            </select>

            {tags.length > 0 && (
              <select
                aria-label="Filter by tag"
                value={selectedTagId}
                onChange={(e) => onTagFilterChange(e.target.value)}
                className="text-xs px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300"
              >
                <option value="">{lang === 'vi' ? 'Tất cả nhãn' : 'All tags'}</option>
                {tags.map((tg) => (
                  <option key={tg.id} value={tg.id}>
                    {tg.name}
                  </option>
                ))}
              </select>
            )}
          </div>
        </div>
      </div>

      {/* Breadcrumb, Quick Actions & Sort Toolbar */}
      <div className="px-4 sm:px-6 py-3 flex items-center justify-between gap-2 sm:gap-3 sm:flex-wrap">
        {/* Breadcrumb */}
        <nav aria-label="Breadcrumb" className="no-scrollbar flex items-center gap-1 text-sm min-w-0 overflow-x-auto">
          <button
            type="button"
            onClick={() => onNavigateFolder(null)}
            className="inline-flex shrink-0 items-center gap-1.5 px-3 py-2 sm:py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 text-slate-800 dark:text-slate-100 font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer"
          >
            <Home className="w-3.5 h-3.5 text-slate-500" />
            <span className="whitespace-nowrap">{sectionTitleMap[section] || t(lang, 'myDrive')}</span>
          </button>

          {section === 'my_drive' &&
            breadcrumbs.map((crumb) => (
              <React.Fragment key={crumb.id}>
                <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
                <button
                  type="button"
                  onClick={() => onNavigateFolder(crumb.id)}
                  className="px-2.5 py-1 rounded-lg text-slate-700 dark:text-slate-200 font-medium hover:bg-slate-200/60 dark:hover:bg-slate-800 truncate max-w-[180px] cursor-pointer"
                >
                  {crumb.name}
                </button>
              </React.Fragment>
            ))}
        </nav>

        {/* Right Actions & Sort */}
        <div className="flex items-center gap-2 shrink-0">
          {section === 'my_drive' && (
            <>
              <button
                type="button"
                onClick={onOpenQuickFile}
                title={t(lang, 'quickFile')}
                aria-label={t(lang, 'quickFile')}
                className="inline-flex items-center justify-center gap-1.5 h-10 w-10 sm:h-auto sm:w-auto sm:px-3 sm:py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer whitespace-nowrap"
              >
                <FilePlus2 className="w-4 h-4 sm:w-3.5 sm:h-3.5 text-slate-500" />
                <span className="hidden sm:inline">{t(lang, 'quickFile')}</span>
              </button>
              <button
                type="button"
                onClick={onOpenNewFolder}
                title={t(lang, 'newFolder')}
                aria-label={t(lang, 'newFolder')}
                className="inline-flex items-center justify-center gap-1.5 h-10 w-10 sm:h-auto sm:w-auto sm:px-3 sm:py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer whitespace-nowrap"
              >
                <FolderPlus className="w-4 h-4 sm:w-3.5 sm:h-3.5 text-slate-500" />
                <span className="hidden sm:inline">{t(lang, 'newFolder')}</span>
              </button>
              <button
                type="button"
                onClick={onOpenImportUrl}
                title={lang === 'vi' ? 'Tải từ link download' : 'Upload from link'}
                aria-label={lang === 'vi' ? 'Tải từ link download' : 'Upload from link'}
                className="inline-flex items-center justify-center gap-1.5 h-10 w-10 sm:h-auto sm:w-auto sm:px-3 sm:py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer whitespace-nowrap"
              >
                <Link2 className="w-4 h-4 sm:w-3.5 sm:h-3.5 text-slate-500" />
                <span className="hidden sm:inline">{lang === 'vi' ? 'Tải từ link' : 'From link'}</span>
              </button>
            </>
          )}

          {isTrash && (files.length > 0 || folders.length > 0) && (
            <button
              type="button"
              onClick={onEmptyTrash}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-medium transition-colors cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              {t(lang, 'emptyTrash')}
            </button>
          )}
        </div>
      </div>

      {/* Sort Row (hidden when folder is empty to match clean full-canvas empty state) */}
      {(loading || folders.length > 0 || files.length > 0) && (
        <div className="px-4 sm:px-6 pb-3 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2 text-slate-500 dark:text-slate-400">
            {(files.length > 0 || folders.length > 0) && (
              <button
                type="button"
                onClick={totalSelected > 0 ? onClearSelection : onSelectAll}
                className="text-blue-600 dark:text-blue-400 hover:underline font-medium cursor-pointer whitespace-nowrap"
              >
                {totalSelected > 0
                  ? t(lang, 'deselect')
                  : lang === 'vi'
                  ? 'Chọn tất cả'
                  : 'Select all'}
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-slate-500 dark:text-slate-400 mr-0.5 whitespace-nowrap">{t(lang, 'sortBy')}</span>
            {sortOptions.map((opt) => {
              const active = sortBy === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => onSortChange(opt.id)}
                  className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg font-medium transition-colors cursor-pointer whitespace-nowrap ${
                    active
                      ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400 border border-blue-200/80 dark:border-blue-800'
                      : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border border-slate-200/70 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800'
                  }`}
                >
                  {t(lang, opt.labelKey)}
                  {active &&
                    (sortDir === 'asc' ? (
                      <ArrowUp className="w-3 h-3" />
                    ) : (
                      <ArrowDown className="w-3 h-3" />
                    ))}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Scrollable File & Folder Content Area */}
      <div
        className={`flex-1 lg:overflow-y-auto px-4 sm:px-6 ${
          !loading && folders.length === 0 && files.length === 0 ? 'pb-6 flex flex-col' : 'pb-24'
        }`}
      >
        {loading ? (
          <div className="grid grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3 sm:gap-4">
            {Array.from({ length: 8 }).map((_, idx) => (
              <div
                key={idx}
                className="h-60 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/70 dark:border-slate-800 animate-pulse p-3.5"
              />
            ))}
          </div>
        ) : folders.length === 0 && files.length === 0 ? (
          <div
            data-testid="empty-folder-dropzone"
            className="flex-1 min-h-[420px] w-full rounded-2xl border border-dashed border-slate-200/95 dark:border-slate-800 bg-white dark:bg-slate-900/70 flex flex-col items-center justify-center px-6 py-12 text-center transition-colors"
          >
            <div className="w-12 h-12 rounded-xl bg-slate-100/95 dark:bg-slate-800 text-slate-500 dark:text-slate-400 flex items-center justify-center mb-4">
              {isTrash ? <Trash2 className="w-6 h-6 stroke-[1.75]" /> : <Folder className="w-6 h-6 stroke-[1.75]" />}
            </div>
            <h2 className="text-[15px] font-semibold text-slate-900 dark:text-white tracking-[-0.01em]">
              {isTrash ? t(lang, 'emptyTrashTitle') : t(lang, 'emptyDriveTitle')}
            </h2>
            <p className="text-[13px] text-slate-500 dark:text-slate-400 mt-1.5 max-w-md leading-relaxed">
              {isTrash ? t(lang, 'emptyTrashDesc') : t(lang, 'emptyDriveDesc')}
            </p>
            {!isTrash && (
              <button
                type="button"
                onClick={onTriggerFileUpload}
                className="mt-5 inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-[13px] font-medium shadow-xs transition-colors cursor-pointer"
              >
                <Upload className="w-4 h-4" />
                {t(lang, 'uploadFile')}
              </button>
            )}
          </div>
        ) : viewMode === 'grid' ? (
          <div className="space-y-6">
            {/* Folders Grid */}
            {folders.length > 0 && (
              <section>
                <h2 className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 tracking-wide mb-2.5">
                  {t(lang, 'foldersHeading')} ({folders.length})
                </h2>
                <div className="grid grid-cols-1 min-[480px]:grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-2.5 sm:gap-3.5">
                  {folders.map((folder) => {
                    const selected = selectedFolderIds.has(folder.id);
                    const isDropTarget = dragOverFolderId === folder.id;
                    return (
                      <div
                        key={folder.id}
                        draggable={!isTrash}
                        onDragStart={(e) => {
                          e.dataTransfer.setData('application/x-discloud-item', JSON.stringify({ type: 'folder', id: folder.id }));
                        }}
                        onDragOver={(e) => {
                          if (!isTrash && e.dataTransfer.types.includes('application/x-discloud-item')) {
                            e.preventDefault();
                            setDragOverFolderId(folder.id);
                          }
                        }}
                        onDragLeave={() => setDragOverFolderId(null)}
                        onDrop={(e) => {
                          e.preventDefault();
                          e.stopPropagation();
                          setDragOverFolderId(null);
                          const raw = e.dataTransfer.getData('application/x-discloud-item');
                          if (raw) {
                            const parsed = JSON.parse(raw) as { type: 'file' | 'folder'; id: string };
                            if (parsed.id !== folder.id) {
                              onDropItemIntoFolder(parsed.type, parsed.id, folder.id);
                            }
                          }
                        }}
                        onClick={(e) => {
                          if (isTouch() && totalSelected === 0 && !isTrash) { onNavigateFolder(folder.id); return; }
                          onSelectFolder(folder.id, { multi: e.ctrlKey || e.metaKey || isTouch() });
                        }}
                        onDoubleClick={() => !isTrash && onNavigateFolder(folder.id)}
                        onContextMenu={(e) => {
                          if (isTouch()) { e.preventDefault(); onSelectFolder(folder.id, { multi: true }); return; }
                          openContextMenu(e, 'folder', folder);
                        }}
                        className={`group rounded-xl p-3 sm:p-3.5 border transition-all cursor-pointer flex items-center justify-between gap-2 ${
                          isDropTarget
                            ? 'bg-blue-50 dark:bg-blue-950/60 border-blue-500 ring-2 ring-blue-400/40'
                            : selected
                            ? 'bg-[#EFF6FF] dark:bg-blue-950/50 border-blue-400 dark:border-blue-500'
                            : 'bg-white dark:bg-slate-900 border-slate-200/80 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                        }`}
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <div className="w-10 h-10 rounded-lg bg-blue-50 dark:bg-blue-950/50 text-blue-600 dark:text-blue-400 flex items-center justify-center shrink-0">
                            <Folder className="w-5 h-5" />
                          </div>
                          <div className="min-w-0">
                            <div className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                              {folder.name}
                            </div>
                            <div className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                              {formatDateTime(folder.updated_at, lang)}
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center gap-1 shrink-0">
                          {folder.is_starred && (
                            <Star className="w-3.5 h-3.5 text-amber-400 fill-amber-400" />
                          )}
                          <button
                            type="button"
                            aria-label={`Actions for folder ${folder.name}`}
                            onClick={(e) => openContextMenu(e, 'folder', folder)}
                            className={`p-2 -m-0.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-opacity duration-150 cursor-pointer focus-visible:opacity-100 ${
                              contextMenu?.folder?.id === folder.id
                                ? 'opacity-100'
                                : 'opacity-0 group-hover:opacity-100 [@media(hover:none)]:opacity-100'
                            }`}
                          >
                            <MoreVertical className="w-4 h-4" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>
            )}

            {/* Files Grid */}
            {files.length > 0 && (
              <section>
                <h2 className="text-xs font-semibold text-slate-500 dark:text-slate-400 tracking-wide mb-3">
                  {t(lang, 'filesHeading')} ({files.length})
                </h2>
                <div className="grid grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3 sm:gap-4">
                  {files.map((file) => (
                    <FileGridCard
                      key={file.id}
                      file={file}
                      lang={lang}
                      selected={selectedFileIds.has(file.id)}
                      isTrash={isTrash}
                      menuOpen={contextMenu?.type === 'file' && contextMenu.file?.id === file.id}
                      renderCategoryIcon={getCategoryIcon}
                      getCategoryTint={getCategoryTint}
                      onSelect={(e) => {
                        if (isTouch() && totalSelected === 0 && !isTrash) { onOpenFile(file); return; }
                        onSelectFile(file.id, {
                          multi: e.ctrlKey || e.metaKey || isTouch(),
                          range: e.shiftKey,
                        });
                      }}
                      onOpen={() => onOpenFile(file)}
                      onOpenMenu={(e) => openContextMenu(e, 'file', file)}
                      onLongPress={() => onSelectFile(file.id, { multi: true, range: false })}
                    />
                  ))}
                </div>
              </section>
            )}
          </div>
        ) : (
          /* List View Table */
          <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200/80 dark:border-slate-800 overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-slate-200/80 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400 bg-slate-50/60 dark:bg-slate-900">
                  <th className="py-2.5 pl-4 pr-2 w-10">
                    <input
                      type="checkbox"
                      aria-label="Select all items"
                      checked={
                        folders.length + files.length > 0 &&
                        totalSelected === folders.length + files.length
                      }
                      onChange={() => (totalSelected > 0 ? onClearSelection() : onSelectAll())}
                      className="rounded border-slate-300 dark:border-slate-700"
                    />
                  </th>
                  <th className="py-2.5 px-3 font-medium">{t(lang, 'sortName')}</th>
                  <th className="py-2.5 px-3 font-medium">{t(lang, 'sortType')}</th>
                  <th className="py-2.5 px-3 font-medium text-right">{t(lang, 'sortSize')}</th>
                  <th className="py-2.5 px-3 font-medium hidden md:table-cell">
                    {lang === 'vi' ? 'Chủ sở hữu' : 'Owner'}
                  </th>
                  <th className="py-2.5 px-3 font-medium hidden sm:table-cell">
                    {t(lang, 'sortUpdated')}
                  </th>
                  <th className="py-2.5 px-3 font-medium hidden lg:table-cell">
                    {lang === 'vi' ? 'Chia sẻ' : 'Access'}
                  </th>
                  <th className="py-2.5 pl-2 pr-4 w-12 text-right" />
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                {folders.map((folder) => {
                  const selected = selectedFolderIds.has(folder.id);
                  return (
                    <tr
                      key={`f-${folder.id}`}
                      onClick={(e) => onSelectFolder(folder.id, { multi: e.ctrlKey || e.metaKey })}
                      onDoubleClick={() => !isTrash && onNavigateFolder(folder.id)}
                      onContextMenu={(e) => openContextMenu(e, 'folder', folder)}
                      className={`cursor-pointer transition-colors ${
                        selected
                          ? 'bg-blue-50/70 dark:bg-blue-950/40'
                          : 'hover:bg-slate-50 dark:hover:bg-slate-800/50'
                      }`}
                    >
                      <td className="py-2.5 pl-4 pr-2">
                        <input
                          type="checkbox"
                          aria-label={`Select folder ${folder.name}`}
                          checked={selected}
                          onChange={() => onSelectFolder(folder.id, { multi: true })}
                          onClick={(e) => e.stopPropagation()}
                          className="rounded border-slate-300 dark:border-slate-700"
                        />
                      </td>
                      <td className="py-2.5 px-3">
                        <div className="flex items-center gap-2.5 font-medium text-slate-900 dark:text-slate-100">
                          <Folder className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
                          <span className="truncate max-w-[280px]">{folder.name}</span>
                          {folder.is_starred && (
                            <Star className="w-3.5 h-3.5 text-amber-400 fill-amber-400 shrink-0" />
                          )}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 text-xs text-slate-500 dark:text-slate-400">
                        {lang === 'vi' ? 'Thư mục' : 'Folder'}
                      </td>
                      <td className="py-2.5 px-3 text-xs text-slate-500 dark:text-slate-400 text-right tabular-nums">
                        —
                      </td>
                      <td className="py-2.5 px-3 text-xs text-slate-600 dark:text-slate-300 hidden md:table-cell">
                        {folder.owner_name || '—'}
                      </td>
                      <td className="py-2.5 px-3 text-xs text-slate-500 dark:text-slate-400 hidden sm:table-cell tabular-nums">
                        {formatDateTime(folder.updated_at, lang)}
                      </td>
                      <td className="py-2.5 px-3 text-xs text-slate-500 dark:text-slate-400 hidden lg:table-cell">
                        Private
                      </td>
                      <td className="py-2.5 pl-2 pr-4 text-right">
                        <button
                          type="button"
                          aria-label={`Actions for folder ${folder.name}`}
                          onClick={(e) => openContextMenu(e, 'folder', folder)}
                          className="p-1 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                        >
                          <MoreVertical className="w-4 h-4" />
                        </button>
                      </td>
                    </tr>
                  );
                })}
                {files.map((file) => {
                  const selected = selectedFileIds.has(file.id);
                  return (
                    <tr
                      key={file.id}
                      onClick={(e) =>
                        onSelectFile(file.id, { multi: e.ctrlKey || e.metaKey, range: e.shiftKey })
                      }
                      onDoubleClick={() => !isTrash && onOpenFile(file)}
                      onContextMenu={(e) => openContextMenu(e, 'file', file)}
                      className={`group cursor-pointer transition-colors ${
                        selected
                          ? 'bg-blue-50/70 dark:bg-blue-950/40'
                          : 'hover:bg-slate-50 dark:hover:bg-slate-800/50'
                      }`}
                    >
                      <td className="py-2.5 pl-4 pr-2">
                        <input
                          type="checkbox"
                          aria-label={`Select file ${file.display_name}`}
                          checked={selected}
                          onChange={() => onSelectFile(file.id, { multi: true })}
                          onClick={(e) => e.stopPropagation()}
                          className="rounded border-slate-300 dark:border-slate-700"
                        />
                      </td>
                      <td className="py-2.5 px-3">
                        <div className="flex items-center gap-2.5 font-medium text-slate-900 dark:text-slate-100">
                          {getCategoryIcon(file.category, 'w-4 h-4 shrink-0')}
                          <span className="truncate max-w-[280px]">{file.display_name}</span>
                          {file.is_starred && (
                            <Star className="w-3.5 h-3.5 text-amber-400 fill-amber-400 shrink-0" />
                          )}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 text-xs text-slate-500 dark:text-slate-400 truncate max-w-[160px]">
                        {file.mime_type}
                      </td>
                      <td className="py-2.5 px-3 text-xs font-mono text-slate-700 dark:text-slate-300 text-right tabular-nums">
                        {formatBytes(file.size_bytes, lang)}
                      </td>
                      <td className="py-2.5 px-3 text-xs text-slate-600 dark:text-slate-300 hidden md:table-cell">
                        {file.owner_name || '—'}
                      </td>
                      <td className="py-2.5 px-3 text-xs text-slate-500 dark:text-slate-400 hidden sm:table-cell tabular-nums whitespace-nowrap">
                        {formatUploadDateTime(file.created_at || file.updated_at)}
                      </td>
                      <td className="py-2.5 px-3 text-xs text-slate-600 dark:text-slate-300 hidden lg:table-cell">
                        {file.visibility === 'public'
                          ? 'Public'
                          : file.visibility === 'link_only'
                          ? lang === 'vi'
                            ? 'Có link'
                            : 'Link only'
                          : 'Private'}
                      </td>
                      <td className="py-2.5 pl-2 pr-4 text-right">
                        <button
                          type="button"
                          aria-label={`Actions for file ${file.display_name}`}
                          onClick={(e) => openContextMenu(e, 'file', file)}
                          className={`p-1 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-opacity duration-150 cursor-pointer focus-visible:opacity-100 ${
                            contextMenu?.type === 'file' && contextMenu.file?.id === file.id
                              ? 'opacity-100'
                              : 'opacity-0 group-hover:opacity-100 [@media(hover:none)]:opacity-100'
                          }`}
                        >
                          <MoreVertical className="w-4 h-4" />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Right-Click Context Menu matching reference */}
      {contextMenu && isPhone && (
        <div className="fixed inset-0 z-40 bg-slate-950/40" aria-hidden="true" onClick={() => setContextMenu(null)} />
      )}
      {contextMenu && (
        <div
          ref={menuRef}
          role="menu"
          style={isPhone ? { paddingBottom: 'calc(env(safe-area-inset-bottom) + 8px)' } : { left: contextMenu.x, top: contextMenu.y }}
          className={`fixed z-50 overflow-y-auto bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xl py-1.5 text-slate-700 dark:text-slate-200 ${
            isPhone
              ? 'inset-x-0 bottom-0 w-full max-h-[78dvh] rounded-t-2xl text-[15px] [&_[role=menuitem]]:py-3 [&_[role=menuitem]]:px-5'
              : 'w-60 max-h-[calc(100vh-24px)] rounded-xl text-[13px]'
          }`}
        >
          {isPhone && (
            <div className="px-5 pt-2 pb-3 border-b border-slate-100 dark:border-slate-800">
              <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-slate-300 dark:bg-slate-700" />
              <div className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                {contextMenu.file?.display_name || contextMenu.folder?.name}
              </div>
            </div>
          )}
          {isTrash ? (
            <>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  const id = contextMenu.file?.id || contextMenu.folder!.id;
                  onRestoreItem(contextMenu.type, id);
                  setContextMenu(null);
                }}
                className="w-full px-3.5 py-2 flex items-center gap-2.5 hover:bg-slate-100 dark:hover:bg-slate-800 text-left cursor-pointer"
              >
                <RotateCcw className="w-4 h-4 text-blue-600" />
                {t(lang, 'restore')}
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  if (contextMenu.file) onTrashItems([contextMenu.file.id], [], true);
                  else if (contextMenu.folder) onTrashItems([], [contextMenu.folder.id], true);
                  setContextMenu(null);
                }}
                className="w-full px-3.5 py-2 flex items-center gap-2.5 hover:bg-rose-50 dark:hover:bg-rose-950/40 text-rose-600 dark:text-rose-400 text-left cursor-pointer"
              >
                <Trash2 className="w-4 h-4" />
                {t(lang, 'deleteForever')}
              </button>
            </>
          ) : contextMenu.type === 'file' && contextMenu.file ? (
            <>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  onOpenFile(contextMenu.file!);
                  setContextMenu(null);
                }}
                className="w-full px-3.5 py-2 flex items-center gap-2.5 hover:bg-slate-100 dark:hover:bg-slate-800 text-left cursor-pointer"
              >
                <ExternalLink className="w-4 h-4 text-slate-500" />
                {t(lang, 'open')}
              </button>
              <a
                role="menuitem"
                href={contextMenu.file.direct_url || contextMenu.file.signed_url}
                target="_blank"
                rel="noreferrer"
                onClick={() => setContextMenu(null)}
                className="w-full px-3.5 py-2 flex items-center gap-2.5 hover:bg-slate-100 dark:hover:bg-slate-800 text-left"
              >
                <Globe className="w-4 h-4 text-slate-500" />
                {t(lang, 'openInBrowser')}
              </a>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  onDownloadFile(contextMenu.file!);
                  setContextMenu(null);
                }}
                className="w-full px-3.5 py-2 flex items-center gap-2.5 hover:bg-slate-100 dark:hover:bg-slate-800 text-left cursor-pointer"
              >
                <Download className="w-4 h-4 text-slate-500" />
                {t(lang, 'download')}
              </button>

              <div className="my-1 border-t border-slate-100 dark:border-slate-800" />

              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  onShareFile(contextMenu.file!);
                  setContextMenu(null);
                }}
                className="w-full px-3.5 py-2 flex items-center gap-2.5 hover:bg-slate-100 dark:hover:bg-slate-800 text-left cursor-pointer"
              >
                <Share2 className="w-4 h-4 text-slate-500" />
                {t(lang, 'share')}
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  onCopyText(contextMenu.file!.signed_url, t(lang, 'copyShareLink'));
                  setContextMenu(null);
                }}
                className="w-full px-3.5 py-2 flex items-center gap-2.5 hover:bg-slate-100 dark:hover:bg-slate-800 text-left cursor-pointer"
              >
                <Link2 className="w-4 h-4 text-slate-500" />
                {t(lang, 'copyShareLink')}
              </button>
              {contextMenu.file.direct_url && (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    onCopyText(contextMenu.file!.direct_url!, t(lang, 'copyDirectUrl'));
                    setContextMenu(null);
                  }}
                  className="w-full px-3.5 py-2 flex items-center gap-2.5 hover:bg-slate-100 dark:hover:bg-slate-800 text-left cursor-pointer"
                >
                  <Copy className="w-4 h-4 text-slate-500" />
                  {t(lang, 'copyDirectUrl')}
                </button>
              )}

              <div className="my-1 border-t border-slate-100 dark:border-slate-800" />

              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  onRenameItem('file', contextMenu.file!.id, contextMenu.file!.display_name);
                  setContextMenu(null);
                }}
                className="w-full px-3.5 py-2 flex items-center gap-2.5 hover:bg-slate-100 dark:hover:bg-slate-800 text-left cursor-pointer"
              >
                <Pencil className="w-4 h-4 text-slate-500" />
                {t(lang, 'rename')}
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  onCopyFile(contextMenu.file!);
                  setContextMenu(null);
                }}
                className="w-full px-3.5 py-2 flex items-center gap-2.5 hover:bg-slate-100 dark:hover:bg-slate-800 text-left cursor-pointer"
              >
                <Files className="w-4 h-4 text-slate-500" />
                {t(lang, 'makeCopy')}
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  onOpenInfo(contextMenu.file!, 'versions');
                  setContextMenu(null);
                }}
                className="w-full px-3.5 py-2 flex items-center gap-2.5 hover:bg-slate-100 dark:hover:bg-slate-800 text-left cursor-pointer"
              >
                <History className="w-4 h-4 text-slate-500" />
                {t(lang, 'versionHistory')}
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  onOpenInfo(contextMenu.file!, 'tags');
                  setContextMenu(null);
                }}
                className="w-full px-3.5 py-2 flex items-center gap-2.5 hover:bg-slate-100 dark:hover:bg-slate-800 text-left cursor-pointer"
              >
                <Tag className="w-4 h-4 text-slate-500" />
                {t(lang, 'tags')}
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  onMoveItems([contextMenu.file!.id], []);
                  setContextMenu(null);
                }}
                className="w-full px-3.5 py-2 flex items-center gap-2.5 hover:bg-slate-100 dark:hover:bg-slate-800 text-left cursor-pointer"
              >
                <FolderInput className="w-4 h-4 text-slate-500" />
                {t(lang, 'move')}
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  onToggleStar('file', contextMenu.file!.id);
                  setContextMenu(null);
                }}
                className="w-full px-3.5 py-2 flex items-center gap-2.5 hover:bg-slate-100 dark:hover:bg-slate-800 text-left cursor-pointer"
              >
                <Star className={`w-4 h-4 ${contextMenu.file.is_starred ? 'text-amber-400 fill-amber-400' : 'text-slate-500'}`} />
                {contextMenu.file.is_starred ? t(lang, 'unstar') : t(lang, 'star')}
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  onOpenInfo(contextMenu.file!, 'details');
                  setContextMenu(null);
                }}
                className="w-full px-3.5 py-2 flex items-center gap-2.5 hover:bg-slate-100 dark:hover:bg-slate-800 text-left cursor-pointer"
              >
                <Info className="w-4 h-4 text-slate-500" />
                {t(lang, 'info')}
              </button>

              <div className="my-1 border-t border-slate-100 dark:border-slate-800" />

              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  onTrashItems([contextMenu.file!.id], []);
                  setContextMenu(null);
                }}
                className="w-full px-3.5 py-2 flex items-center gap-2.5 hover:bg-rose-50 dark:hover:bg-rose-950/40 text-rose-600 dark:text-rose-400 text-left cursor-pointer"
              >
                <Trash2 className="w-4 h-4" />
                {t(lang, 'moveToTrash')}
              </button>
            </>
          ) : contextMenu.folder ? (
            <>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  onNavigateFolder(contextMenu.folder!.id);
                  setContextMenu(null);
                }}
                className="w-full px-3.5 py-2 flex items-center gap-2.5 hover:bg-slate-100 dark:hover:bg-slate-800 text-left cursor-pointer"
              >
                <Folder className="w-4 h-4 text-slate-500" />
                {t(lang, 'open')}
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  onDownloadFolder(contextMenu.folder!);
                  setContextMenu(null);
                }}
                className="w-full px-3.5 py-2 flex items-center gap-2.5 hover:bg-slate-100 dark:hover:bg-slate-800 text-left cursor-pointer"
              >
                <Download className="w-4 h-4 text-slate-500" />
                {t(lang, 'download')} (.zip)
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  onRenameItem('folder', contextMenu.folder!.id, contextMenu.folder!.name);
                  setContextMenu(null);
                }}
                className="w-full px-3.5 py-2 flex items-center gap-2.5 hover:bg-slate-100 dark:hover:bg-slate-800 text-left cursor-pointer"
              >
                <Pencil className="w-4 h-4 text-slate-500" />
                {t(lang, 'rename')}
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  onMoveItems([], [contextMenu.folder!.id]);
                  setContextMenu(null);
                }}
                className="w-full px-3.5 py-2 flex items-center gap-2.5 hover:bg-slate-100 dark:hover:bg-slate-800 text-left cursor-pointer"
              >
                <FolderInput className="w-4 h-4 text-slate-500" />
                {t(lang, 'move')}
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  onToggleStar('folder', contextMenu.folder!.id);
                  setContextMenu(null);
                }}
                className="w-full px-3.5 py-2 flex items-center gap-2.5 hover:bg-slate-100 dark:hover:bg-slate-800 text-left cursor-pointer"
              >
                <Star className={`w-4 h-4 ${contextMenu.folder.is_starred ? 'text-amber-400 fill-amber-400' : 'text-slate-500'}`} />
                {contextMenu.folder.is_starred ? t(lang, 'unstar') : t(lang, 'star')}
              </button>
              <div className="my-1 border-t border-slate-100 dark:border-slate-800" />
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  onTrashItems([], [contextMenu.folder!.id]);
                  setContextMenu(null);
                }}
                className="w-full px-3.5 py-2 flex items-center gap-2.5 hover:bg-rose-50 dark:hover:bg-rose-950/40 text-rose-600 dark:text-rose-400 text-left cursor-pointer"
              >
                <Trash2 className="w-4 h-4" />
                {t(lang, 'moveToTrash')}
              </button>
            </>
          ) : null}
        </div>
      )}

      {/* Floating Bottom Selection Action Bar matching reference screenshot */}
      {totalSelected > 0 && (
        <div className="fixed left-1/2 -translate-x-1/2 z-40 max-w-[calc(100vw-16px)] overflow-x-auto no-scrollbar" style={{ bottom: 'calc(env(safe-area-inset-bottom) + 16px)' }}>
          <div className="inline-flex items-center gap-2 px-4 py-2.5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-xl text-xs sm:text-sm">
            <button
              type="button"
              onClick={onClearSelection}
              aria-label="Clear selection"
              className="p-1 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
            <span className="font-semibold text-slate-900 dark:text-white whitespace-nowrap tabular-nums">
              {t(lang, 'selectedCount')} {totalSelected} {t(lang, 'items')}
            </span>
            <button
              type="button"
              onClick={onClearSelection}
              className="text-xs text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 px-1.5 whitespace-nowrap cursor-pointer"
            >
              {t(lang, 'deselect')}
            </button>

            <div className="h-5 w-px bg-slate-200 dark:bg-slate-700 mx-1" />

            {!isTrash ? (
              <>
                <button
                  type="button"
                  onClick={onDownloadSelected}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-medium text-xs whitespace-nowrap cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  {t(lang, 'download')}
                </button>
                {selectedFileIds.size === 1 && selectedFolderIds.size === 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      const fid = Array.from(selectedFileIds)[0];
                      const target = files.find((f) => f.id === fid);
                      if (target) onShareFile(target);
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200/70 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 font-medium text-xs whitespace-nowrap cursor-pointer"
                  >
                    <Share2 className="w-3.5 h-3.5" />
                    {t(lang, 'share')}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    for (const fid of selectedFileIds) onToggleStar('file', fid);
                    for (const did of selectedFolderIds) onToggleStar('folder', did);
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200/70 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 font-medium text-xs whitespace-nowrap cursor-pointer"
                >
                  <Star className="w-3.5 h-3.5" />
                  {t(lang, 'star')}
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onMoveItems(Array.from(selectedFileIds), Array.from(selectedFolderIds))
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200/70 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 font-medium text-xs whitespace-nowrap cursor-pointer"
                >
                  <FolderInput className="w-3.5 h-3.5" />
                  {t(lang, 'move')}
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onTrashItems(Array.from(selectedFileIds), Array.from(selectedFolderIds), false)
                  }
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-medium text-xs whitespace-nowrap cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  {t(lang, 'moveToTrash')}
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => {
                    for (const fid of selectedFileIds) onRestoreItem('file', fid);
                    for (const did of selectedFolderIds) onRestoreItem('folder', did);
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-medium text-xs whitespace-nowrap cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  {t(lang, 'restore')}
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onTrashItems(Array.from(selectedFileIds), Array.from(selectedFolderIds), true)
                  }
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-medium text-xs whitespace-nowrap cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  {t(lang, 'deleteForever')}
                </button>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
