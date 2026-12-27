import React, { useState } from 'react';
import { MoreVertical, Play, Star } from 'lucide-react';
import { formatBytes, formatUploadDateTime } from '../i18n/translations';
import type { FileItem, Language } from '../types/discloud';

interface FileGridCardProps {
  file: FileItem;
  lang: Language;
  selected: boolean;
  isTrash: boolean;
  menuOpen: boolean;
  renderCategoryIcon: (category: FileItem['category'], className?: string) => React.ReactNode;
  getCategoryTint: (category: FileItem['category']) => string;
  onSelect: (e: React.MouseEvent) => void;
  onOpen: () => void;
  onOpenMenu: (e: React.MouseEvent) => void;
  onLongPress?: () => void;
}

export const FileGridCard: React.FC<FileGridCardProps> = ({
  file,
  lang,
  selected,
  isTrash,
  menuOpen,
  renderCategoryIcon,
  getCategoryTint,
  onSelect,
  onOpen,
  onOpenMenu,
  onLongPress,
}) => {
  const [mediaError, setMediaError] = useState(false);

  const isImage = file.category === 'image';
  const isVideo = file.category === 'video';
  const ext = file.display_name.includes('.')
    ? file.display_name.split('.').pop()?.slice(0, 6)
    : file.category;
  const uploadTimestamp = formatUploadDateTime(file.created_at || file.updated_at);

  return (
    <div
      data-testid="file-grid-card"
      draggable={!isTrash}
      onDragStart={(e) => {
        e.dataTransfer.setData(
          'application/x-discloud-item',
          JSON.stringify({ type: 'file', id: file.id })
        );
      }}
      onClick={onSelect}
      onDoubleClick={() => {
        if (!isTrash) onOpen();
      }}
      onContextMenu={(e) => {
        if (onLongPress && window.matchMedia('(hover: none) and (pointer: coarse)').matches) {
          e.preventDefault();
          onLongPress();
          return;
        }
        onOpenMenu(e);
      }}
      className={`group relative rounded-2xl border p-2 sm:p-3.5 [-webkit-touch-callout:none] transition-all duration-150 cursor-pointer flex flex-col ${
        selected
          ? 'bg-[#EFF6FF] dark:bg-blue-950/45 border-blue-400 dark:border-blue-500 shadow-xs'
          : 'bg-white dark:bg-slate-900 border-slate-200/85 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700 hover:shadow-xs'
      }`}
    >
      {/* Thumbnail / Media Preview Area */}
      <div className="relative w-full aspect-[4/3] sm:aspect-[16/10] rounded-xl overflow-hidden bg-slate-100 dark:bg-slate-800">
        {isImage && !mediaError ? (
          <img
            src={file.thumbnail_url}
            alt={file.display_name}
            loading="lazy"
            referrerPolicy="no-referrer"
            onError={() => setMediaError(true)}
            className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-[1.015]"
          />
        ) : isVideo ? (
          <div className="relative w-full h-full bg-gradient-to-br from-slate-800 to-slate-950">
            {!mediaError && file.size_bytes <= 100 * 1024 * 1024 && (
              <video
                src={`${file.stream_url}#t=0.1`}
                muted
                playsInline
                preload="metadata"
                onError={() => setMediaError(true)}
                className="w-full h-full object-cover pointer-events-none"
              />
            )}
            <button
              type="button"
              aria-label={lang === 'vi' ? `Phát video ${file.display_name}` : `Play video ${file.display_name}`}
              onClick={(e) => {
                e.stopPropagation();
                if (!isTrash) onOpen();
              }}
              className="absolute inset-0 flex items-center justify-center cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-500"
            >
              <span className="w-11 h-11 rounded-full bg-black/65 hover:bg-black/80 backdrop-blur-[2px] text-white flex items-center justify-center shadow-md transition-transform duration-150 group-hover:scale-105">
                <Play className="w-5 h-5 fill-white ml-0.5" />
              </span>
            </button>
          </div>
        ) : (
          <div className="w-full h-full bg-slate-50/95 dark:bg-slate-800/70 border border-slate-200/50 dark:border-slate-700/50 rounded-xl flex flex-col items-center justify-center gap-2">
            <div
              className={`w-12 h-12 rounded-xl ${getCategoryTint(
                file.category
              )} flex items-center justify-center`}
            >
              {renderCategoryIcon(file.category, 'w-6 h-6')}
            </div>
            <span className="text-[11px] font-mono font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500">
              {ext}
            </span>
          </div>
        )}

        {/* Hover-revealed 3-dot Options Button (top-right inside thumbnail) */}
        <button
          type="button"
          data-testid="file-card-menu-btn"
          aria-label={`Actions for file ${file.display_name}`}
          onClick={onOpenMenu}
          className={`absolute top-1.5 right-1.5 sm:top-2.5 sm:right-2.5 z-10 w-9 h-9 sm:w-8 sm:h-8 rounded-lg bg-slate-900/75 hover:bg-slate-900/95 text-white backdrop-blur-[2px] shadow-xs flex items-center justify-center transition-opacity duration-150 cursor-pointer focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400 ${
            menuOpen
              ? 'opacity-100'
              : 'opacity-0 group-hover:opacity-100 [@media(hover:none)]:opacity-100'
          }`}
        >
          <MoreVertical className="w-4 h-4" />
        </button>
      </div>

      {/* File Name, Size (left) & Upload Date-Time (right) */}
      <div className="mt-2 sm:mt-3.5 px-0.5">
        <div className="flex items-center gap-1.5 min-w-0">
          <div
            className="text-[13px] sm:text-[15px] font-semibold text-slate-900 dark:text-slate-100 truncate leading-snug"
            title={file.display_name}
          >
            {file.display_name}
          </div>
          {file.is_starred && (
            <Star className="w-3.5 h-3.5 text-amber-400 fill-amber-400 shrink-0" />
          )}
        </div>

        <div className="mt-1 sm:mt-1.5 flex flex-col min-[480px]:flex-row min-[480px]:items-center min-[480px]:justify-between gap-0.5 min-[480px]:gap-2 text-[11px] sm:text-[12px] text-slate-500 dark:text-slate-400 tabular-nums">
          <span className="font-mono whitespace-nowrap shrink-0">
            {formatBytes(file.size_bytes, lang)}
          </span>
          <span
            className="whitespace-nowrap truncate min-[480px]:text-right"
            title={uploadTimestamp}
          >
            {uploadTimestamp}
          </span>
        </div>
      </div>
    </div>
  );
};
