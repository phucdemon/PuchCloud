import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  X,
  Download,
  Copy,
  Check,
  Save,
  Maximize2,
  PictureInPicture2,
  Globe,
  Lock,
  Link2,
  UserPlus,
  Trash2,
  RotateCcw,
  Pause,
  Play,
  RefreshCw,
  Folder,
  Tag,
  AlertCircle,
  CheckCircle2,
  KeyRound,
  Ban,
  Dices,
  ChevronLeft,
  ChevronRight,
  Star,
  Pencil,
  FolderInput,
  ShieldCheck,
  Share2,
  Search,
  Clock,
  Shield,
  Settings,
  Upload,
  FolderPlus,
  LayoutGrid,
  List,
  Sun,
  Moon,
  Monitor,
  CornerDownLeft,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import { formatBytes, formatDateTime, formatEta, formatSpeed } from '../i18n/translations';
import { getCategoryIcon, getCategoryTint } from './FileWorkspace';
import type {
  CreatedShareLink,
  FileItem,
  FilePermissionItem,
  FileVersionItem,
  FolderItem,
  Language,
  NavSection,
  ShareLinkItem,
  TagItem,
  UploadTask,
} from '../types/discloud';

/* Diacritic-insensitive, case-insensitive loose match — makes searching in
 * Vietnamese ("tai lieu" ~ "tài liệu") and English both feel forgiving. */
function normalizeForSearch(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/gi, 'd')
    .toLowerCase();
}

/* ─── File Preview / Video Player / Built-in Text Editor Modal ─── */

export const FilePreviewModal: React.FC<{
  file: FileItem;
  lang: Language;
  onClose: () => void;
  onDownload: (file: FileItem) => void;
  onCopyText: (text: string, label: string) => void;
  onSaved: () => void;
  /** Files shown in the same list the user opened this one from (same sort/filter),
   * used to let them slide through files of the same type without closing the modal. */
  siblings?: FileItem[];
  onNavigate?: (file: FileItem) => void;
}> = ({ file, lang, onClose, onDownload, onCopyText, onSaved, siblings, onNavigate }) => {
  const isVi = lang === 'vi';

  // Only step through files of the same category (image with image, video with video, ...)
  // so "next" never jumps from a photo to an unrelated zip file.
  const sameTypeSiblings = useMemo(
    () => (siblings || []).filter((f) => f.category === file.category),
    [siblings, file.category]
  );
  const siblingIndex = sameTypeSiblings.findIndex((f) => f.id === file.id);
  const canGoPrev = siblingIndex > 0;
  const canGoNext = siblingIndex >= 0 && siblingIndex < sameTypeSiblings.length - 1;
  const goPrev = () => {
    if (canGoPrev && onNavigate) onNavigate(sameTypeSiblings[siblingIndex - 1]);
  };
  const goNext = () => {
    if (canGoNext && onNavigate) onNavigate(sameTypeSiblings[siblingIndex + 1]);
  };

  // Touch swipe (mobile): a clearly horizontal drag past a small threshold navigates;
  // anything more vertical than horizontal is left alone (could be a scroll attempt).
  const touchStartRef = useRef<{ x: number; y: number } | null>(null);
  const handleTouchStart: React.TouchEventHandler = (e) => {
    const t = e.touches[0];
    touchStartRef.current = { x: t.clientX, y: t.clientY };
  };
  const handleTouchEnd: React.TouchEventHandler = (e) => {
    const start = touchStartRef.current;
    touchStartRef.current = null;
    if (!start) return;
    const t = e.changedTouches[0];
    const dx = t.clientX - start.x;
    const dy = t.clientY - start.y;
    if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5) {
      if (dx > 0) goPrev();
      else goNext();
    }
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const typing = target && (target.tagName === 'TEXTAREA' || target.tagName === 'INPUT' || target.isContentEditable);
      if (typing) return;
      if (e.key === 'ArrowLeft') goPrev();
      else if (e.key === 'ArrowRight') goNext();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [siblingIndex, sameTypeSiblings]);
  const isImage = file.category === 'image';
  const isVideo = file.category === 'video';
  const isAudio = file.category === 'audio';
  const isTextEditable =
    file.mime_type.startsWith('text/') ||
    file.mime_type.includes('json') ||
    /\.(txt|md|json|csv|yaml|yml|xml|log)$/i.test(file.display_name);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [mediaError, setMediaError] = useState<string | null>(null);

  // Clear any stale error/saved-message banner from the previous file as soon as the
  // user slides to a new one, so it doesn't linger on screen for an unrelated file.
  useEffect(() => {
    setMediaError(null);
    setTextSavedMsg(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [file.id]);

  const [textContent, setTextContent] = useState('');
  const [loadingText, setLoadingText] = useState(isTextEditable);
  const [savingText, setSavingText] = useState(false);
  const [textSavedMsg, setTextSavedMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!isTextEditable) return;
    setLoadingText(true);
    fetch(file.stream_url)
      .then((r) => (r.ok ? r.text() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((txt) => setTextContent(txt))
      .catch((e) => setMediaError(e instanceof Error ? e.message : 'Unable to load text'))
      .finally(() => setLoadingText(false));
  }, [file.stream_url, isTextEditable]);

  const handleSaveText = async () => {
    setSavingText(true);
    setTextSavedMsg(null);
    try {
      await apiRequest(`/api/v1/files/${file.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ text_content: textContent }),
      });
      setTextSavedMsg(isVi ? 'Đã lưu phiên bản mới!' : 'Saved as new version!');
      onSaved();
    } catch (e) {
      setMediaError(e instanceof Error ? e.message : 'Save failed');
    } finally {
      setSavingText(false);
    }
  };

  const handleSpeedChange = (rate: number) => {
    setPlaybackRate(rate);
    if (videoRef.current) videoRef.current.playbackRate = rate;
  };

  const handlePiP = async () => {
    if (videoRef.current && document.pictureInPictureEnabled) {
      try {
        if (document.pictureInPictureElement) {
          await document.exitPictureInPicture();
        } else {
          await videoRef.current.requestPictureInPicture();
        }
      } catch {
        // ignore unsupported browser policy
      }
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/75 max-sm:bg-slate-950/95 backdrop-blur-xs max-sm:backdrop-blur-none flex items-stretch sm:items-center justify-center p-0 sm:p-4">
      <div className="bg-white dark:bg-slate-900 max-sm:bg-transparent max-sm:dark:bg-transparent border border-slate-200 dark:border-slate-800 max-sm:border-0 rounded-none sm:rounded-2xl shadow-2xl max-sm:shadow-none w-full max-w-5xl h-dvh sm:h-auto sm:max-h-[90vh] flex flex-col overflow-hidden max-sm:text-white">
        {/* Header */}
        <div className="px-5 py-3.5 max-sm:px-4 max-sm:py-3 max-sm:pt-[calc(env(safe-area-inset-top)+12px)] border-b border-slate-200 dark:border-slate-800 max-sm:border-slate-800 flex items-center justify-between gap-4">
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white max-sm:text-white truncate">
              {file.display_name}
            </h2>
            <p className="text-xs max-sm:text-[11px] text-slate-500 dark:text-slate-400 max-sm:text-slate-400 tabular-nums">
              {formatBytes(file.size_bytes, lang)} · {file.mime_type}
              {sameTypeSiblings.length > 1 && siblingIndex >= 0 && (
                <span className="ml-2 tabular-nums">
                  · {siblingIndex + 1}/{sameTypeSiblings.length}
                </span>
              )}
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {(isVideo || isAudio) && (
              <button
                type="button"
                onClick={() =>
                  onCopyText(file.stream_url, isVi ? 'URL phát (VLC/MPV)' : 'Stream URL')
                }
                className="max-sm:hidden inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
              >
                <Copy className="w-3.5 h-3.5" />
                {isVi ? 'Sao chép URL phát (VLC/MPV)' : 'Copy Stream URL'}
              </button>
            )}
            <button
              type="button"
              onClick={() => onDownload(file)}
              aria-label={isVi ? 'Tải xuống' : 'Download'}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 max-sm:p-2 rounded-lg max-sm:rounded-xl bg-blue-600 hover:bg-blue-700 max-sm:bg-slate-800 max-sm:hover:bg-slate-700 text-white text-xs font-medium cursor-pointer"
            >
              <Download className="w-3.5 h-3.5 max-sm:w-4 max-sm:h-4" />
              <span className="max-sm:hidden">{isVi ? 'Tải xuống' : 'Download'}</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close preview"
              className="p-1.5 max-sm:p-2 rounded-lg max-sm:rounded-xl text-slate-500 max-sm:text-white max-sm:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800 max-sm:hover:bg-slate-700 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div
          className="relative flex-1 overflow-auto p-5 max-sm:p-4 bg-slate-50 dark:bg-slate-950 max-sm:bg-transparent max-sm:dark:bg-transparent flex flex-col items-center justify-center min-h-[340px]"
          onTouchStart={handleTouchStart}
          onTouchEnd={handleTouchEnd}
        >
          {canGoPrev && (
            <button
              type="button"
              onClick={goPrev}
              aria-label={isVi ? 'Tệp trước' : 'Previous file'}
              className="hidden sm:flex items-center justify-center absolute left-2 top-1/2 -translate-y-1/2 z-10 w-9 h-9 rounded-full bg-white/90 dark:bg-slate-800/90 border border-slate-200 dark:border-slate-700 shadow-md hover:bg-white dark:hover:bg-slate-700 cursor-pointer"
            >
              <ChevronLeft className="w-5 h-5 text-slate-700 dark:text-slate-200" />
            </button>
          )}
          {canGoNext && (
            <button
              type="button"
              onClick={goNext}
              aria-label={isVi ? 'Tệp tiếp theo' : 'Next file'}
              className="hidden sm:flex items-center justify-center absolute right-2 top-1/2 -translate-y-1/2 z-10 w-9 h-9 rounded-full bg-white/90 dark:bg-slate-800/90 border border-slate-200 dark:border-slate-700 shadow-md hover:bg-white dark:hover:bg-slate-700 cursor-pointer"
            >
              <ChevronRight className="w-5 h-5 text-slate-700 dark:text-slate-200" />
            </button>
          )}
          {mediaError && (
            <div className="mb-4 px-4 py-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800 text-xs text-amber-800 dark:text-amber-300 flex flex-wrap items-center justify-between gap-2 max-w-4xl w-full">
              <div className="flex items-center gap-2 min-w-0">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{mediaError}</span>
              </div>
              {isVideo && (
                <button
                  type="button"
                  onClick={() => {
                    setMediaError(null);
                    if (videoRef.current) {
                      videoRef.current.load();
                    }
                  }}
                  className="px-2.5 py-1 rounded-lg bg-amber-100 dark:bg-amber-900/60 hover:bg-amber-200 dark:hover:bg-amber-900 text-amber-900 dark:text-amber-200 font-medium cursor-pointer shrink-0"
                >
                  {isVi ? 'Thử tải lại' : 'Retry'}
                </button>
              )}
            </div>
          )}

          {isImage ? (
            <img
              src={file.stream_url}
              alt={file.display_name}
              referrerPolicy="no-referrer"
              className="max-h-[70vh] rounded-lg object-contain border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900"
            />
          ) : isVideo ? (
            <div className="w-full max-w-4xl space-y-3">
              <video
                ref={videoRef}
                controls
                playsInline
                preload="metadata"
                src={file.stream_url}
                onLoadedMetadata={() => setMediaError(null)}
                onError={async () => {
                  const errCode = videoRef.current?.error?.code;
                  try {
                    const probe = await fetch(file.stream_url, {
                      headers: { Range: 'bytes=0-1' },
                    });
                    if (!probe.ok) {
                      const ct = probe.headers.get('content-type') || '';
                      if (ct.includes('application/json')) {
                        const data = (await probe.json().catch(() => ({}))) as { error?: string };
                        if (data.error) {
                          setMediaError(data.error);
                          return;
                        }
                      }
                      setMediaError(
                        isVi
                          ? `Không thể truyền phát video từ máy chủ (HTTP ${probe.status}). Hãy nhấn Thử tải lại hoặc mở bằng VLC/MPV.`
                          : `Unable to stream video from server (HTTP ${probe.status}). Click Retry or open in VLC/MPV.`
                      );
                      return;
                    }
                  } catch {
                    if (errCode === 2) {
                      setMediaError(
                        isVi
                          ? 'Kết nối truyền phát video bị gián đoạn. Hãy nhấn Thử tải lại.'
                          : 'Video stream network error. Please click Retry.'
                      );
                      return;
                    }
                  }
                  setMediaError(
                    isVi
                      ? 'Trình duyệt không hỗ trợ codec của video này (ví dụ H.265/HEVC hoặc âm thanh AC3). Hãy sao chép URL phát để mở trên VLC/MPV hoặc tải xuống.'
                      : 'Browser cannot decode this video codec (e.g. H.265/HEVC or AC3 audio). Copy the Stream URL for VLC/MPV or download.'
                  );
                }}
                className="w-full max-h-[62vh] rounded-xl bg-black"
              />
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 dark:text-slate-300">
                <div className="flex items-center gap-1.5">
                  <span>{isVi ? 'Tốc độ phát:' : 'Speed:'}</span>
                  {[0.5, 0.75, 1, 1.25, 1.5, 2].map((r) => (
                    <button
                      key={r}
                      type="button"
                      onClick={() => handleSpeedChange(r)}
                      className={`px-2 py-1 rounded-md border cursor-pointer tabular-nums ${
                        playbackRate === r
                          ? 'bg-blue-600 text-white border-blue-600'
                          : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700'
                      }`}
                    >
                      {r}x
                    </button>
                  ))}
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handlePiP}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 cursor-pointer"
                  >
                    <PictureInPicture2 className="w-3.5 h-3.5" />
                    PiP
                  </button>
                  <button
                    type="button"
                    onClick={() => videoRef.current?.requestFullscreen?.().catch(() => {})}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 cursor-pointer"
                  >
                    <Maximize2 className="w-3.5 h-3.5" />
                    Fullscreen
                  </button>
                </div>
              </div>
            </div>
          ) : isAudio ? (
            <div className="w-full max-w-xl bg-white dark:bg-slate-900 p-6 rounded-xl border border-slate-200 dark:border-slate-800 space-y-4">
              <div className="text-sm font-medium text-slate-800 dark:text-slate-100">{file.display_name}</div>
              <audio controls preload="metadata" src={file.stream_url} className="w-full" />
            </div>
          ) : isTextEditable ? (
            <div className="w-full h-full flex flex-col gap-3">
              <div className="flex items-center justify-between">
                <span className="text-xs text-slate-500 dark:text-slate-400">
                  {isVi
                    ? 'Trình chỉnh sửa văn bản DisCloud — lưu sẽ tạo phiên bản mới trong lịch sử.'
                    : 'DisCloud Text Editor — saving commits a new version.'}
                </span>
                <div className="flex items-center gap-2">
                  {textSavedMsg && (
                    <span className="text-xs text-emerald-600 dark:text-emerald-400 font-medium">
                      {textSavedMsg}
                    </span>
                  )}
                  <button
                    type="button"
                    disabled={savingText || loadingText}
                    onClick={handleSaveText}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-xs font-medium cursor-pointer"
                  >
                    <Save className="w-3.5 h-3.5" />
                    {savingText ? (isVi ? 'Đang lưu...' : 'Saving...') : isVi ? 'Lưu thay đổi' : 'Save changes'}
                  </button>
                </div>
              </div>
              {loadingText ? (
                <div className="h-72 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 animate-pulse" />
              ) : (
                <textarea
                  aria-label="File content editor"
                  value={textContent}
                  onChange={(e) => setTextContent(e.target.value)}
                  className="w-full h-[55vh] p-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono text-xs leading-relaxed text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500/30"
                />
              )}
            </div>
          ) : (
            <div className="text-center py-10 space-y-3">
              <p className="text-sm text-slate-600 dark:text-slate-300">
                {isVi
                  ? 'Định dạng tệp này không hỗ trợ xem trực tiếp trên trình duyệt.'
                  : 'Inline browser preview is not available for this file type.'}
              </p>
              <button
                type="button"
                onClick={() => onDownload(file)}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-sm font-medium cursor-pointer"
              >
                <Download className="w-4 h-4" />
                {isVi ? 'Tải xuống tệp' : 'Download file'}
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

/* ─── Share & Direct Image/Video Hosting Modal ─── */

export const ShareModal: React.FC<{
  file: FileItem;
  lang: Language;
  onClose: () => void;
  onUpdated: () => void;
  onCopyText: (text: string, label: string) => void;
}> = ({ file, lang, onClose, onUpdated, onCopyText }) => {
  const isVi = lang === 'vi';
  const [visibility, setVisibility] = useState<'private' | 'public' | 'link_only'>(file.visibility);
  const [allowedDomains, setAllowedDomains] = useState(file.allowed_domains || '');
  const [directUrl, setDirectUrl] = useState<string | null>(file.direct_url);
  const [savingVis, setSavingVis] = useState(false);

  const [shareEmail, setShareEmail] = useState('');
  const [sharePerm, setSharePerm] = useState<'view' | 'edit'>('view');
  const [peopleWithAccess, setPeopleWithAccess] = useState<FilePermissionItem[]>([]);

  // Share-link creation: mirrors DisCloud.cc's model — every link is protected,
  // either by a high-entropy access key kept in the URL fragment (default "Direct
  // link" tab) or by a user-chosen password ("Password protected" tab).
  const [linkTab, setLinkTab] = useState<'link_key' | 'password'>('link_key');
  const [linkPassword, setLinkPassword] = useState('');
  const [linkPasswordConfirm, setLinkPasswordConfirm] = useState('');
  const [expiryPreset, setExpiryPreset] = useState<'never' | '1h' | '24h' | '7d' | '30d' | 'custom'>('never');
  const [customExpiry, setCustomExpiry] = useState('');
  const [dlLimitEnabled, setDlLimitEnabled] = useState(false);
  const [linkMaxDl, setLinkMaxDl] = useState('10');
  const [allowView, setAllowView] = useState(true);
  const [allowDownload, setAllowDownload] = useState(true);
  const [allowEdit, setAllowEdit] = useState(false);
  const [createdShare, setCreatedShare] = useState<CreatedShareLink | null>(null);
  const [existingShares, setExistingShares] = useState<ShareLinkItem[]>([]);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const randomPassword = () => {
    const bytes = new Uint8Array(10);
    crypto.getRandomValues(bytes);
    return Array.from(bytes, (b) => b.toString(36)).join('').slice(0, 14);
  };

  const loadExistingShares = () => {
    apiRequest<{ shares: ShareLinkItem[] }>('/api/v1/shares')
      .then((res) => setExistingShares(res.shares.filter((s) => s.file_id === file.id)))
      .catch(() => {});
  };

  const loadPeopleWithAccess = () => {
    apiRequest<{ permissions: FilePermissionItem[] }>(`/api/v1/files/${file.id}`)
      .then((res) => setPeopleWithAccess(res.permissions || []))
      .catch(() => {});
  };

  useEffect(() => {
    loadExistingShares();
    loadPeopleWithAccess();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [file.id]);

  const handleRemoveAccess = async (perm: FilePermissionItem) => {
    try {
      await apiRequest(`/api/v1/files/${file.id}/permissions/${perm.id}`, { method: 'DELETE' });
      setPeopleWithAccess((list) => list.filter((p) => p.id !== perm.id));
      setStatusMsg(isVi ? `Đã gỡ quyền truy cập của ${perm.email}.` : `Removed ${perm.email}'s access.`);
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : 'Failed to remove access');
    }
  };

  const handleChangeAccessRole = async (perm: FilePermissionItem, newPerm: 'view' | 'edit') => {
    try {
      await apiRequest('/api/v1/shares', {
        method: 'POST',
        body: JSON.stringify({ file_id: file.id, target_email: perm.email, permission: newPerm }),
      });
      setPeopleWithAccess((list) => list.map((p) => (p.id === perm.id ? { ...p, permission: newPerm } : p)));
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : 'Failed to update role');
    }
  };

  const resolvedExpiryIso = (): string | undefined => {
    const now = Date.now();
    switch (expiryPreset) {
      case 'never':
        return undefined;
      case '1h':
        return new Date(now + 3_600_000).toISOString();
      case '24h':
        return new Date(now + 86_400_000).toISOString();
      case '7d':
        return new Date(now + 7 * 86_400_000).toISOString();
      case '30d':
        return new Date(now + 30 * 86_400_000).toISOString();
      case 'custom':
        return customExpiry ? new Date(customExpiry).toISOString() : undefined;
      default:
        return undefined;
    }
  };

  const saveAccessMode = async () => {
    setSavingVis(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const res = await apiRequest<{ file: FileItem }>(`/api/v1/files/${file.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ visibility, allowed_domains: allowedDomains }),
      });
      setDirectUrl(res.file.direct_url);
      setStatusMsg(
        isVi
          ? 'Đã cập nhật quyền truy cập. Lưu ý: nếu đang dùng CDN ngoài, thay đổi cache có thể mất vài phút.'
          : 'Access updated. Note: external CDN cache invalidation may take a few minutes.'
      );
      onUpdated();
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : 'Update failed');
    } finally {
      setSavingVis(false);
    }
  };

  const handleShareUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      await apiRequest('/api/v1/shares', {
        method: 'POST',
        body: JSON.stringify({ file_id: file.id, target_email: shareEmail, permission: sharePerm }),
      });
      setShareEmail('');
      setStatusMsg(isVi ? 'Đã chia sẻ tệp với người dùng!' : 'Shared with user!');
      loadPeopleWithAccess();
      onUpdated();
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : 'Share failed');
    }
  };

  const handleCreateLink = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setStatusMsg(null);
    if (linkTab === 'password') {
      if (linkPassword.trim().length < 10) {
        setErrorMsg(isVi ? 'Mật khẩu bảo vệ liên kết phải có tối thiểu 10 ký tự.' : 'Protection password must be at least 10 characters.');
        return;
      }
      if (linkPassword !== linkPasswordConfirm) {
        setErrorMsg(isVi ? 'Xác nhận mật khẩu không khớp.' : 'Password confirmation does not match.');
        return;
      }
    }
    try {
      const res = await apiRequest<{ share: CreatedShareLink }>('/api/v1/shares', {
        method: 'POST',
        body: JSON.stringify({
          file_id: file.id,
          password: linkTab === 'password' ? linkPassword.trim() : undefined,
          expires_at: resolvedExpiryIso(),
          max_downloads: dlLimitEnabled && linkMaxDl ? Number(linkMaxDl) : undefined,
          allow_view: allowView,
          allow_download: allowDownload,
          allow_edit: allowEdit,
        }),
      });
      setCreatedShare(res.share);
      setLinkPassword('');
      setLinkPasswordConfirm('');
      setStatusMsg(isVi ? 'Đã tạo liên kết chia sẻ mới!' : 'Share link created!');
      loadExistingShares();
      onUpdated();
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : 'Failed to create share link');
    }
  };

  const handleRevokeLink = async (share: ShareLinkItem) => {
    if (
      !window.confirm(
        isVi
          ? 'Thu hồi liên kết chia sẻ này? Người nhận sẽ không thể mở hoặc tải tệp qua liên kết này nữa.'
          : 'Revoke this share link? Recipients will no longer be able to open or download via this link.'
      )
    ) {
      return;
    }
    try {
      await apiRequest(`/api/v1/shares/${share.id}`, { method: 'DELETE' });
      loadExistingShares();
      setStatusMsg(isVi ? 'Đã thu hồi liên kết.' : 'Link revoked.');
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : 'Failed to revoke link');
    }
  };

  const handlePurgeLink = async (share: ShareLinkItem) => {
    if (
      !window.confirm(
        isVi ? 'Xóa vĩnh viễn mục này khỏi danh sách liên kết?' : 'Permanently remove this entry from the links list?'
      )
    ) {
      return;
    }
    try {
      await apiRequest(`/api/v1/shares/${share.id}?purge=1`, { method: 'DELETE' });
      loadExistingShares();
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : 'Failed to delete link');
    }
  };

  const embedSnippet =
    directUrl && file.category === 'image'
      ? `<img src="${directUrl}" alt="${file.display_name}" loading="lazy" />`
      : directUrl && file.category === 'video'
      ? `<video controls src="${directUrl}"></video>`
      : null;

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/60 max-sm:bg-black/50 backdrop-blur-xs max-sm:backdrop-blur-none flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div className="bg-white dark:bg-slate-900 max-sm:dark:bg-[#1E293B] border border-slate-200 dark:border-slate-800 rounded-t-3xl sm:rounded-2xl shadow-2xl w-full max-w-2xl max-h-[92dvh] sm:max-h-[90vh] flex flex-col overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-white">
              {isVi ? 'Chia sẻ & Liên kết trực tiếp' : 'Share & Direct Hosting'}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 truncate max-w-md">{file.display_name}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close share modal"
            className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 overflow-y-auto space-y-6 text-sm">
          {errorMsg && (
            <div className="px-3.5 py-2.5 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 text-xs text-rose-700 dark:text-rose-300">
              {errorMsg}
            </div>
          )}
          {statusMsg && (
            <div className="px-3.5 py-2.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 text-xs text-emerald-700 dark:text-emerald-300">
              {statusMsg}
            </div>
          )}

          {/* Visibility & Direct Link Hosting */}
          <section className="space-y-3">
            <h3 className="text-xs font-semibold text-slate-700 dark:text-slate-300">
              {isVi ? '1. Chế độ truy cập & Direct URL (Nhúng website)' : '1. Visibility & Direct Asset URL'}
            </h3>
            <div className="grid grid-cols-3 gap-2">
              {[
                { id: 'private' as const, label: 'Private', icon: Lock },
                { id: 'link_only' as const, label: isVi ? 'Chỉ người có link' : 'Link only', icon: Link2 },
                { id: 'public' as const, label: 'Public (Direct URL)', icon: Globe },
              ].map((opt) => {
                const Icon = opt.icon;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setVisibility(opt.id)}
                    className={`p-2.5 rounded-xl border text-xs font-medium flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
                      visibility === opt.id
                        ? 'bg-blue-50 dark:bg-blue-950/60 border-blue-500 text-blue-700 dark:text-blue-300'
                        : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                    {opt.label}
                  </button>
                );
              })}
            </div>

            {visibility === 'public' && (
              <div>
                <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">
                  {isVi
                    ? 'Domain allowlist chống hotlink (tùy chọn, phân tách dấu phẩy — chỉ hỗ trợ dựa trên Referer)'
                    : 'Embed domain allowlist (optional, comma-separated, Referer-based advisory)'}
                </label>
                <input
                  type="text"
                  value={allowedDomains}
                  onChange={(e) => setAllowedDomains(e.target.value)}
                  placeholder="example.com, blog.example.com"
                  className="w-full px-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
            )}

            <div className="flex justify-end">
              <button
                type="button"
                disabled={savingVis}
                onClick={saveAccessMode}
                className="px-3.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium cursor-pointer"
              >
                {savingVis ? '...' : isVi ? 'Lưu chế độ truy cập' : 'Save access mode'}
              </button>
            </div>

            {directUrl && (
              <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2.5">
                <div>
                  <div className="text-[11px] font-medium text-slate-500 mb-1">Direct File URL</div>
                  <div className="flex items-center gap-2">
                    <input
                      readOnly
                      value={directUrl}
                      className="flex-1 px-2.5 py-1.5 text-xs font-mono rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700"
                    />
                    <button
                      type="button"
                      onClick={() => onCopyText(directUrl, 'Direct URL')}
                      className="px-3 py-1.5 rounded-lg bg-slate-900 dark:bg-slate-700 text-white text-xs font-medium cursor-pointer"
                    >
                      Copy
                    </button>
                  </div>
                </div>
                {embedSnippet && (
                  <div>
                    <div className="text-[11px] font-medium text-slate-500 mb-1">HTML Embed</div>
                    <div className="flex items-center gap-2">
                      <input
                        readOnly
                        value={embedSnippet}
                        className="flex-1 px-2.5 py-1.5 text-xs font-mono rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700"
                      />
                      <button
                        type="button"
                        onClick={() => onCopyText(embedSnippet, 'HTML Embed')}
                        className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium cursor-pointer"
                      >
                        Copy
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}

            <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
              <div className="text-[11px] font-medium text-slate-500 mb-1">
                {isVi ? 'Signed URL (có thời hạn 1 giờ — an toàn cho tệp Private)' : 'Signed URL (1 hour expiry)'}
              </div>
              <div className="flex items-center gap-2">
                <input
                  readOnly
                  value={file.signed_url}
                  className="flex-1 px-2.5 py-1.5 text-xs font-mono rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700"
                />
                <button
                  type="button"
                  onClick={() => onCopyText(file.signed_url, 'Signed URL')}
                  className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium cursor-pointer"
                >
                  Copy
                </button>
              </div>
            </div>
          </section>

          {/* Share directly with user */}
          <section className="pt-4 border-t border-slate-100 dark:border-slate-800 space-y-2.5">
            <h3 className="text-xs font-semibold text-slate-700 dark:text-slate-300">
              {isVi ? '2. Chia sẻ với người dùng trên hệ thống' : '2. Share with existing user'}
            </h3>
            <form onSubmit={handleShareUser} className="flex flex-wrap gap-2">
              <input
                type="email"
                required
                value={shareEmail}
                onChange={(e) => setShareEmail(e.target.value)}
                placeholder="user@example.com"
                className="flex-1 min-w-[200px] px-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
              <select
                value={sharePerm}
                onChange={(e) => setSharePerm(e.target.value as 'view' | 'edit')}
                className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                <option value="view">{isVi ? 'Chỉ xem / tải' : 'Can view'}</option>
                <option value="edit">{isVi ? 'Chỉnh sửa' : 'Can edit'}</option>
              </select>
              <button
                type="submit"
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-slate-900 dark:bg-blue-600 text-white text-xs font-medium cursor-pointer"
              >
                <UserPlus className="w-3.5 h-3.5" />
                {isVi ? 'Chia sẻ' : 'Grant'}
              </button>
            </form>

            {peopleWithAccess.length > 0 && (
              <div className="space-y-1.5 pt-1">
                <div className="text-[11px] font-medium text-slate-500">
                  {isVi ? 'Những người có quyền truy cập' : 'People with access'}
                </div>
                {peopleWithAccess.map((p) => (
                  <div
                    key={p.id}
                    className="flex items-center gap-2 px-2.5 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="text-xs font-medium text-slate-800 dark:text-slate-200 truncate">
                        {p.display_name || p.email}
                      </div>
                      <div className="text-[10px] text-slate-500 truncate">{p.email}</div>
                    </div>
                    <select
                      value={p.permission}
                      onChange={(e) => handleChangeAccessRole(p, e.target.value as 'view' | 'edit')}
                      className="px-2 py-1 text-[11px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                    >
                      <option value="view">{isVi ? 'Chỉ xem' : 'Viewer'}</option>
                      <option value="edit">{isVi ? 'Chỉnh sửa' : 'Editor'}</option>
                    </select>
                    <button
                      type="button"
                      onClick={() => handleRemoveAccess(p)}
                      title={isVi ? 'Gỡ quyền truy cập' : 'Remove access'}
                      className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Create Share Link */}
          <section className="pt-4 border-t border-slate-100 dark:border-slate-800 space-y-3">
            <h3 className="text-xs font-semibold text-slate-700 dark:text-slate-300">
              {isVi ? '3. Tạo liên kết chia sẻ bảo mật' : '3. Create a secure share link'}
            </h3>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              {isVi
                ? 'Mỗi liên kết luôn được bảo vệ: mặc định bằng khóa truy cập ngẫu nhiên đi kèm trong link (sau dấu #, không bao giờ gửi lên server khi mở link bình thường), hoặc bằng mật khẩu do anh tự đặt.'
                : 'Every link is protected: by default with a random access key embedded after the # (never sent to the server on normal navigation), or with a password you choose.'}
            </p>

            <form onSubmit={handleCreateLink} className="space-y-3">
              {/* Tabs: Direct link (link_key) / Password protected */}
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setLinkTab('link_key')}
                  className={`px-3 py-2 rounded-xl border text-xs font-medium flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
                    linkTab === 'link_key'
                      ? 'bg-blue-50 dark:bg-blue-950/60 border-blue-500 text-blue-700 dark:text-blue-300'
                      : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                  }`}
                >
                  <Link2 className="w-3.5 h-3.5" />
                  {isVi ? 'Liên kết trực tiếp' : 'Direct link'}
                </button>
                <button
                  type="button"
                  onClick={() => setLinkTab('password')}
                  className={`px-3 py-2 rounded-xl border text-xs font-medium flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
                    linkTab === 'password'
                      ? 'bg-blue-50 dark:bg-blue-950/60 border-blue-500 text-blue-700 dark:text-blue-300'
                      : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                  }`}
                >
                  <Lock className="w-3.5 h-3.5" />
                  {isVi ? 'Có mật khẩu' : 'Password protected'}
                </button>
              </div>

              {linkTab === 'link_key' ? (
                <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-[11px] text-slate-500 dark:text-slate-400">
                  {isVi
                    ? 'Bất kỳ ai có đầy đủ liên kết mới mở được tệp. Để bảo mật thêm, anh có thể gửi link và khóa truy cập qua 2 kênh khác nhau.'
                    : 'Anyone with the full link can open this item. For extra security, you can send the link and access key separately.'}
                </div>
              ) : (
                <div className="space-y-2">
                  <div>
                    <label className="block text-[11px] text-slate-500 mb-1">
                      {isVi ? 'Mật khẩu bảo vệ (tối thiểu 10 ký tự)' : 'Protection password (min 10 characters)'}
                    </label>
                    <div className="flex gap-2">
                      <input
                        type="text"
                        value={linkPassword}
                        onChange={(e) => setLinkPassword(e.target.value)}
                        placeholder={isVi ? 'Nhập tối thiểu 10 ký tự' : 'Enter at least 10 characters'}
                        className="flex-1 px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          const p = randomPassword();
                          setLinkPassword(p);
                          setLinkPasswordConfirm(p);
                          onCopyText(p, isVi ? 'Mật khẩu' : 'Password');
                        }}
                        className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                        title={isVi ? 'Sinh mật khẩu ngẫu nhiên + copy' : 'Generate random password + copy'}
                      >
                        <Dices className="w-3.5 h-3.5" />
                        {isVi ? 'Sinh ngẫu nhiên' : 'Generate'}
                      </button>
                    </div>
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-500 mb-1">
                      {isVi ? 'Xác nhận mật khẩu' : 'Confirm protection password'}
                    </label>
                    <input
                      type="text"
                      value={linkPasswordConfirm}
                      onChange={(e) => setLinkPasswordConfirm(e.target.value)}
                      placeholder={isVi ? 'Nhập lại mật khẩu' : 'Re-enter password to confirm'}
                      className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
                    />
                  </div>
                </div>
              )}

              {/* Expiration presets */}
              <div>
                <label className="block text-[11px] text-slate-500 mb-1.5">{isVi ? 'Hết hạn liên kết' : 'Link expiration'}</label>
                <div className="grid grid-cols-3 sm:grid-cols-6 gap-1.5">
                  {(
                    [
                      ['never', isVi ? 'Không hết hạn' : 'Never expires'],
                      ['1h', isVi ? '1 giờ' : '1 hour'],
                      ['24h', isVi ? '24 giờ' : '24 hours'],
                      ['7d', isVi ? '7 ngày' : '7 days'],
                      ['30d', isVi ? '30 ngày' : '30 days'],
                      ['custom', isVi ? 'Tùy chỉnh' : 'Custom'],
                    ] as const
                  ).map(([id, label]) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => setExpiryPreset(id)}
                      className={`px-2 py-1.5 rounded-lg border text-[11px] font-medium cursor-pointer transition-colors ${
                        expiryPreset === id
                          ? 'bg-blue-50 dark:bg-blue-950/60 border-blue-500 text-blue-700 dark:text-blue-300'
                          : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                {expiryPreset === 'custom' && (
                  <input
                    type="datetime-local"
                    value={customExpiry}
                    onChange={(e) => setCustomExpiry(e.target.value)}
                    className="mt-2 w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                )}
              </div>

              {/* Download limit */}
              <div className="flex items-center justify-between gap-3">
                <label className="text-[11px] text-slate-500">{isVi ? 'Giới hạn lượt tải' : 'Download limit'}</label>
                <label className="inline-flex items-center gap-1.5 cursor-pointer text-[11px] text-slate-600 dark:text-slate-300">
                  <input type="checkbox" checked={dlLimitEnabled} onChange={(e) => setDlLimitEnabled(e.target.checked)} />
                  {isVi ? 'Bật giới hạn' : 'Enable limit'}
                </label>
              </div>
              {dlLimitEnabled && (
                <input
                  type="number"
                  min={1}
                  value={linkMaxDl}
                  onChange={(e) => setLinkMaxDl(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <div className="flex items-center gap-4 text-xs">
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input type="checkbox" checked={allowView} onChange={(e) => setAllowView(e.target.checked)} />
                    {isVi ? 'Cho phép xem' : 'Allow view'}
                  </label>
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input type="checkbox" checked={allowDownload} onChange={(e) => setAllowDownload(e.target.checked)} />
                    {isVi ? 'Cho phép tải xuống' : 'Allow download'}
                  </label>
                  <label className="inline-flex items-center gap-1.5 cursor-pointer" title={isVi ? 'Người giữ liên kết có thể tải lên/sửa nội dung tệp văn bản (không cần tài khoản)' : 'The link holder can upload/edit this text file\'s content, no account needed'}>
                    <input type="checkbox" checked={allowEdit} onChange={(e) => setAllowEdit(e.target.checked)} />
                    {isVi ? 'Cho phép chỉnh sửa (Editor)' : 'Allow edit (Editor)'}
                  </label>
                </div>
                <button
                  type="submit"
                  className="px-4 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium cursor-pointer"
                >
                  {isVi ? 'Tạo liên kết chia sẻ' : 'Create share link'}
                </button>
              </div>
            </form>

            {createdShare && (
              <div className="p-3 rounded-xl bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-800 space-y-2">
                <div className="text-[11px] font-medium text-blue-700 dark:text-blue-300">
                  {isVi ? 'Liên kết chia sẻ mới đã sẵn sàng' : 'New share link is ready'}
                </div>
                <div className="flex items-center gap-2">
                  <input
                    readOnly
                    value={createdShare.share_url}
                    className="flex-1 bg-white dark:bg-slate-900 border border-blue-200 dark:border-blue-900 rounded-lg px-2.5 py-1.5 text-xs font-mono text-blue-900 dark:text-blue-200 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => onCopyText(createdShare.share_url, 'Share Link')}
                    className="px-3 py-1.5 rounded-lg bg-blue-600 text-white text-xs font-medium cursor-pointer whitespace-nowrap"
                  >
                    {isVi ? 'Sao chép' : 'Copy'}
                  </button>
                </div>
                {createdShare.mode === 'link_key' && createdShare.access_key && (
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => onCopyText(createdShare.link_only_url, isVi ? 'Chỉ liên kết' : 'Link only')}
                      className="flex-1 px-2.5 py-1.5 rounded-lg border border-blue-200 dark:border-blue-800 text-[11px] font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <Link2 className="w-3.5 h-3.5" />
                      {isVi ? 'Chỉ sao chép liên kết' : 'Copy link only'}
                    </button>
                    <button
                      type="button"
                      onClick={() => onCopyText(createdShare.access_key!, isVi ? 'Khóa truy cập' : 'Access key')}
                      className="flex-1 px-2.5 py-1.5 rounded-lg border border-blue-200 dark:border-blue-800 text-[11px] font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <KeyRound className="w-3.5 h-3.5" />
                      {isVi ? 'Chỉ sao chép khóa' : 'Copy key only'}
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* Existing links for this file */}
            {existingShares.length > 0 && (
              <div className="space-y-2 pt-1">
                <div className="text-[11px] font-medium text-slate-500">
                  {isVi ? `Liên kết hiện có (${existingShares.length})` : `Existing links (${existingShares.length})`}
                </div>
                {existingShares.map((s) => (
                  <div
                    key={s.id}
                    className="p-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 space-y-1.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 min-w-0 text-[11px]">
                        <span className="font-mono text-slate-700 dark:text-slate-300 truncate">/s/{s.token}</span>
                        <span
                          className={`px-1.5 py-0.5 rounded-md font-medium shrink-0 ${
                            s.is_active
                              ? 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300'
                              : 'bg-slate-200 dark:bg-slate-800 text-slate-500'
                          }`}
                        >
                          {s.is_active ? (isVi ? 'Hoạt động' : 'Active') : isVi ? 'Đã thu hồi' : 'Revoked'}
                        </span>
                        <span className="px-1.5 py-0.5 rounded-md font-medium shrink-0 bg-slate-200 dark:bg-slate-800 text-slate-500 inline-flex items-center gap-1">
                          {s.has_password ? <Lock className="w-3 h-3" /> : <KeyRound className="w-3 h-3" />}
                          {s.has_password ? (isVi ? 'Mật khẩu' : 'Password') : isVi ? 'Khóa liên kết' : 'Link key'}
                        </span>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        {s.is_active && (
                          <button
                            type="button"
                            onClick={() => handleRevokeLink(s)}
                            title={isVi ? 'Thu hồi liên kết' : 'Revoke link'}
                            className="p-1.5 rounded-lg text-amber-600 hover:bg-amber-50 dark:hover:bg-amber-950/40 cursor-pointer"
                          >
                            <Ban className="w-3.5 h-3.5" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => handlePurgeLink(s)}
                          title={isVi ? 'Xóa khỏi danh sách' : 'Delete from list'}
                          className="p-1.5 rounded-lg text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 flex flex-wrap items-center gap-x-3 gap-y-0.5 tabular-nums">
                      <span>{isVi ? 'Lượt tải' : 'Downloads'}: {s.download_count}{s.max_downloads ? ` / ${s.max_downloads}` : ''}</span>
                      <span>{s.expires_at ? formatDateTime(s.expires_at, lang) : isVi ? 'Không hết hạn' : 'Never expires'}</span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
};

/* ─── File Details, Version History & Tags Drawer ─── */

export const FileInfoDrawer: React.FC<{
  fileId: string;
  initialTab: 'details' | 'versions' | 'tags';
  allTags: TagItem[];
  lang: Language;
  onClose: () => void;
  onChanged: () => void;
  onCopyText: (text: string, label: string) => void;
  onDownload?: (file: FileItem) => void;
  onShare?: (file: FileItem) => void;
  onRename?: (file: FileItem) => void;
  onMove?: (file: FileItem) => void;
  onToggleStar?: (file: FileItem) => void;
  onTrash?: (file: FileItem) => void;
}> = ({ fileId, initialTab, allTags, lang, onClose, onChanged, onCopyText, onDownload, onShare, onRename, onMove, onToggleStar, onTrash }) => {
  const isVi = lang === 'vi';
  const [tab, setTab] = useState<'details' | 'versions' | 'tags'>(initialTab);
  const [detail, setDetail] = useState<{
    file: FileItem;
    versions: FileVersionItem[];
    tags: TagItem[];
  } | null>(null);
  const [newTagName, setNewTagName] = useState('');

  const load = () => {
    apiRequest<{ file: FileItem; versions: FileVersionItem[]; tags: TagItem[] }>(`/api/v1/files/${fileId}`)
      .then((res) => setDetail(res))
      .catch(() => {});
  };

  useEffect(() => {
    setTab(initialTab);
    load();
  }, [fileId, initialTab]);

  const handleRestoreVersion = async (versionId: string) => {
    await apiRequest(`/api/v1/files/${fileId}/versions/${versionId}/restore`, { method: 'POST' });
    load();
    onChanged();
  };

  const handleAttachTag = async (tagId: string) => {
    await apiRequest(`/api/v1/files/${fileId}/tags`, {
      method: 'POST',
      body: JSON.stringify({ tag_id: tagId }),
    });
    load();
    onChanged();
  };

  const handleDetachTag = async (tagId: string) => {
    await apiRequest(`/api/v1/files/${fileId}/tags/${tagId}`, { method: 'DELETE' });
    load();
    onChanged();
  };

  const handleCreateTag = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTagName.trim()) return;
    const created = await apiRequest<{ tag: TagItem }>('/api/v1/tags', {
      method: 'POST',
      body: JSON.stringify({ name: newTagName.trim(), color: '#2563EB' }),
    });
    setNewTagName('');
    await handleAttachTag(created.tag.id);
  };

  return (
    <aside className="fixed inset-0 z-50 sm:static sm:z-auto w-full sm:w-88 shrink-0 bg-white dark:bg-slate-900 sm:border-l border-slate-200 dark:border-slate-800 flex flex-col h-dvh sm:h-full" style={{ paddingTop: 'env(safe-area-inset-top)', paddingBottom: 'env(safe-area-inset-bottom)' }}>
      <div className="px-4 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
        <h2 className="text-sm font-semibold text-slate-900 dark:text-white truncate">
          {detail?.file.display_name || '...'}
        </h2>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close details panel"
          className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {detail && (
        <div className="px-4 pt-4 pb-3 border-b border-slate-100 dark:border-slate-800 space-y-3">
          <div className={`relative w-full aspect-[16/9] rounded-xl overflow-hidden flex items-center justify-center ${getCategoryTint(detail.file.category)}`}>
            {detail.file.category === 'image' && detail.file.thumbnail_url ? (
              <img
                src={detail.file.thumbnail_url}
                alt={detail.file.display_name}
                loading="lazy"
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover"
              />
            ) : (
              getCategoryIcon(detail.file.category, 'w-10 h-10')
            )}
          </div>

          <div className="grid grid-cols-4 gap-1.5 text-[11px]">
            {[
              { key: 'download', icon: Download, label: isVi ? 'Tải' : 'Download', onClick: () => onDownload?.(detail.file) },
              { key: 'share', icon: Share2, label: isVi ? 'Chia sẻ' : 'Share', onClick: () => onShare?.(detail.file) },
              { key: 'rename', icon: Pencil, label: isVi ? 'Đổi tên' : 'Rename', onClick: () => onRename?.(detail.file) },
              { key: 'move', icon: FolderInput, label: isVi ? 'Di chuyển' : 'Move', onClick: () => onMove?.(detail.file) },
              {
                key: 'star',
                icon: Star,
                label: detail.file.is_starred ? (isVi ? 'Bỏ gắn sao' : 'Unstar') : (isVi ? 'Gắn sao' : 'Star'),
                onClick: () => onToggleStar?.(detail.file),
                active: detail.file.is_starred,
              },
              { key: 'versions', icon: RotateCcw, label: isVi ? 'Phiên bản' : 'Versions', onClick: () => setTab('versions') },
              { key: 'tags', icon: Tag, label: isVi ? 'Nhãn' : 'Tags', onClick: () => setTab('tags') },
              { key: 'trash', icon: Trash2, label: isVi ? 'Xóa' : 'Trash', onClick: () => onTrash?.(detail.file), danger: true },
            ].map((action) => (
              <button
                key={action.key}
                type="button"
                onClick={action.onClick}
                className={`flex flex-col items-center gap-1 py-2 rounded-xl border transition-colors cursor-pointer ${
                  action.danger
                    ? 'border-slate-200 dark:border-slate-800 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40'
                    : action.active
                    ? 'border-amber-200 dark:border-amber-900 bg-amber-50 dark:bg-amber-950/40 text-amber-600'
                    : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                }`}
              >
                <action.icon className={`w-4 h-4 ${action.key === 'star' && action.active ? 'fill-amber-500' : ''}`} />
                <span>{action.label}</span>
              </button>
            ))}
          </div>

          <div className="flex items-center justify-between px-0.5">
            <span className="inline-flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
              <Link2 className="w-3.5 h-3.5" />
              {detail.file.active_share_count
                ? isVi
                  ? `Đang chia sẻ (${detail.file.active_share_count} liên kết)`
                  : `Shared (${detail.file.active_share_count} link${detail.file.active_share_count > 1 ? 's' : ''})`
                : isVi
                ? 'Chưa chia sẻ'
                : 'Not shared'}
            </span>
            {detail.file.encryption_mode && (
              <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
                <ShieldCheck className="w-3.5 h-3.5" />
                {isVi ? 'Đã mã hóa' : 'Encrypted'}
              </span>
            )}
          </div>
        </div>
      )}

      <div className="px-4 pt-3 flex items-center gap-1 border-b border-slate-100 dark:border-slate-800">
        {[
          { id: 'details' as const, label: isVi ? 'Thông tin' : 'Details' },
          { id: 'versions' as const, label: isVi ? 'Phiên bản' : 'Versions' },
          { id: 'tags' as const, label: isVi ? 'Nhãn' : 'Tags' },
        ].map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setTab(item.id)}
            className={`px-3 py-2 text-xs font-medium border-b-2 transition-colors cursor-pointer ${
              tab === item.id
                ? 'border-blue-600 text-blue-600 dark:text-blue-400'
                : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      <div className="flex-1 overflow-y-auto p-4 text-xs space-y-4">
        {!detail ? (
          <div className="text-slate-400">{isVi ? 'Đang tải...' : 'Loading...'}</div>
        ) : tab === 'details' ? (
          <dl className="space-y-3">
            <div>
              <dt className="text-slate-400">File ID</dt>
              <dd className="font-mono text-slate-800 dark:text-slate-200 break-all mt-0.5">{detail.file.id}</dd>
            </div>
            <div>
              <dt className="text-slate-400">{isVi ? 'Kích thước' : 'Size'}</dt>
              <dd className="text-slate-800 dark:text-slate-200 tabular-nums mt-0.5">
                {formatBytes(detail.file.size_bytes, lang)} ({detail.file.size_bytes.toLocaleString()} B)
              </dd>
            </div>
            <div>
              <dt className="text-slate-400">MIME Type</dt>
              <dd className="text-slate-800 dark:text-slate-200 mt-0.5">{detail.file.mime_type}</dd>
            </div>
            <div>
              <dt className="text-slate-400">SHA-256</dt>
              <dd className="font-mono text-[11px] text-slate-700 dark:text-slate-300 break-all mt-0.5 flex items-start gap-1">
                <span>{detail.file.sha256 || '—'}</span>
                {detail.file.sha256 && (
                  <button
                    type="button"
                    onClick={() => onCopyText(detail.file.sha256, 'SHA-256')}
                    aria-label="Copy SHA-256"
                    className="p-1 text-slate-400 hover:text-blue-600 cursor-pointer shrink-0"
                  >
                    <Copy className="w-3 h-3" />
                  </button>
                )}
              </dd>
            </div>
            <div>
              <dt className="text-slate-400">{isVi ? 'Lưu trữ & Mã hóa' : 'Storage & Encryption'}</dt>
              <dd className="text-slate-800 dark:text-slate-200 mt-0.5">
                {detail.file.provider_name || 'Local Storage'} ·{' '}
                {detail.file.encryption_mode === 'aes-256-gcm'
                  ? 'Server-side AES-256-GCM'
                  : detail.file.encryption_mode || 'Standard'}
              </dd>
            </div>
            <div>
              <dt className="text-slate-400">{isVi ? 'Lượt truy xuất / tải' : 'Views / Downloads'}</dt>
              <dd className="text-slate-800 dark:text-slate-200 tabular-nums mt-0.5">
                {detail.file.access_count} / {detail.file.download_count}
              </dd>
            </div>
            <div>
              <dt className="text-slate-400">{isVi ? 'Cập nhật gần nhất' : 'Last modified'}</dt>
              <dd className="text-slate-800 dark:text-slate-200 tabular-nums mt-0.5">
                {formatDateTime(detail.file.updated_at, lang)}
              </dd>
            </div>
          </dl>
        ) : tab === 'versions' ? (
          <div className="space-y-2.5">
            {detail.versions.map((ver) => (
              <div
                key={ver.id}
                className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 space-y-1.5"
              >
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-slate-900 dark:text-white">
                    v{ver.version_number}
                    {ver.id === detail.file.current_version_id && (
                      <span className="ml-1.5 text-[11px] font-normal text-blue-600 dark:text-blue-400">
                        ({isVi ? 'hiện tại' : 'current'})
                      </span>
                    )}
                  </span>
                  <span className="text-slate-500 tabular-nums">{formatBytes(ver.size_bytes, lang)}</span>
                </div>
                <div className="text-slate-500 dark:text-slate-400">
                  {ver.note} · {ver.updated_by_name}
                </div>
                <div className="text-[11px] text-slate-400 tabular-nums">
                  {formatDateTime(ver.created_at, lang)}
                </div>
                <div className="font-mono text-[10px] text-slate-400 truncate">
                  SHA-256: {ver.sha256}
                </div>
                <div className="pt-1 flex items-center gap-2">
                  <a
                    href={`${detail.file.download_url}?version_id=${ver.id}`}
                    className="inline-flex items-center gap-1 text-blue-600 dark:text-blue-400 hover:underline"
                  >
                    <Download className="w-3 h-3" />
                    {isVi ? 'Tải' : 'Download'}
                  </a>
                  {ver.id !== detail.file.current_version_id && (
                    <button
                      type="button"
                      onClick={() => handleRestoreVersion(ver.id)}
                      className="inline-flex items-center gap-1 text-slate-600 dark:text-slate-300 hover:text-blue-600 cursor-pointer"
                    >
                      <RotateCcw className="w-3 h-3" />
                      {isVi ? 'Khôi phục' : 'Restore'}
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="space-y-4">
            <div>
              <div className="text-slate-500 mb-2">{isVi ? 'Nhãn đã gắn' : 'Attached tags'}</div>
              {detail.tags.length === 0 ? (
                <div className="text-slate-400">{isVi ? 'Chưa gắn nhãn nào.' : 'No tags yet.'}</div>
              ) : (
                <div className="flex flex-wrap gap-1.5">
                  {detail.tags.map((tg) => (
                    <span
                      key={tg.id}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200"
                    >
                      <Tag className="w-3 h-3 text-blue-600" />
                      {tg.name}
                      <button
                        type="button"
                        onClick={() => handleDetachTag(tg.id)}
                        aria-label={`Remove tag ${tg.name}`}
                        className="text-slate-400 hover:text-rose-500 cursor-pointer"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </span>
                  ))}
                </div>
              )}
            </div>

            {allTags.length > 0 && (
              <div>
                <div className="text-slate-500 mb-1.5">{isVi ? 'Chọn nhãn có sẵn' : 'Existing tags'}</div>
                <div className="flex flex-wrap gap-1.5">
                  {allTags
                    .filter((t) => !detail.tags.some((dt) => dt.id === t.id))
                    .map((tg) => (
                      <button
                        key={tg.id}
                        type="button"
                        onClick={() => handleAttachTag(tg.id)}
                        className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                      >
                        + {tg.name}
                      </button>
                    ))}
                </div>
              </div>
            )}

            <form onSubmit={handleCreateTag} className="flex gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
              <input
                type="text"
                value={newTagName}
                onChange={(e) => setNewTagName(e.target.value)}
                placeholder={isVi ? 'Tạo nhãn mới...' : 'New tag name...'}
                className="flex-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
              <button
                type="submit"
                className="px-3 py-1.5 rounded-lg bg-blue-600 text-white font-medium cursor-pointer"
              >
                {isVi ? 'Thêm' : 'Add'}
              </button>
            </form>
          </div>
        )}
      </div>
    </aside>
  );
};

/* ─── Command Palette (Ctrl+K): fuzzy file search + navigation + quick actions ─── */

type PaletteItem = {
  id: string;
  group: 'files' | 'nav' | 'actions';
  label: string;
  sublabel?: string;
  icon: React.ReactNode;
  onRun: () => void;
};

export const CommandPalette: React.FC<{
  lang: Language;
  files: FileItem[];
  folders: FolderItem[];
  activeSection: NavSection;
  isAdmin: boolean;
  viewMode: 'grid' | 'list';
  themePref: 'light' | 'dark' | 'system';
  onClose: () => void;
  onNavigate: (section: NavSection) => void;
  onOpenFile: (file: FileItem) => void;
  onOpenFolder: (folder: FolderItem) => void;
  onSetTheme: (pref: 'light' | 'dark' | 'system') => void;
  onToggleLang: () => void;
  onToggleViewMode: () => void;
  onTriggerUpload: () => void;
  onOpenNewFolder: () => void;
}> = ({
  lang,
  files,
  folders,
  activeSection,
  isAdmin,
  viewMode,
  themePref,
  onClose,
  onNavigate,
  onOpenFile,
  onOpenFolder,
  onSetTheme,
  onToggleLang,
  onToggleViewMode,
  onTriggerUpload,
  onOpenNewFolder,
}) => {
  const isVi = lang === 'vi';
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const navItems: PaletteItem[] = useMemo(() => {
    const base: Array<{ id: NavSection; label: string; icon: React.ReactNode }> = [
      { id: 'my_drive', label: isVi ? 'My Drive' : 'My Drive', icon: <Folder className="w-4 h-4" /> },
      { id: 'recent', label: isVi ? 'Gần đây' : 'Recent', icon: <Clock className="w-4 h-4" /> },
      { id: 'starred', label: isVi ? 'Đã gắn sao' : 'Starred', icon: <Star className="w-4 h-4" /> },
      { id: 'shared_with_me', label: isVi ? 'Chia sẻ với tôi' : 'Shared with me', icon: <UserPlus className="w-4 h-4" /> },
      { id: 'share_links', label: isVi ? 'Liên kết chia sẻ' : 'Share links', icon: <Link2 className="w-4 h-4" /> },
      { id: 'api_integrations', label: 'API & Integrations', icon: <KeyRound className="w-4 h-4" /> },
      { id: 'trash', label: isVi ? 'Thùng rác' : 'Trash', icon: <Trash2 className="w-4 h-4" /> },
      { id: 'settings', label: isVi ? 'Cài đặt' : 'Settings', icon: <Settings className="w-4 h-4" /> },
    ];
    if (isAdmin) {
      base.push(
        { id: 'admin_overview', label: isVi ? 'Quản trị · Tổng quan' : 'Admin · Overview', icon: <Shield className="w-4 h-4" /> },
        { id: 'admin_users', label: isVi ? 'Quản trị · Người dùng' : 'Admin · Users', icon: <Shield className="w-4 h-4" /> },
        { id: 'admin_storage', label: isVi ? 'Quản trị · Lưu trữ' : 'Admin · Storage', icon: <Shield className="w-4 h-4" /> },
        { id: 'admin_settings', label: isVi ? 'Quản trị · Cấu hình' : 'Admin · Settings', icon: <Shield className="w-4 h-4" /> },
        { id: 'admin_logs', label: isVi ? 'Quản trị · Nhật ký' : 'Admin · Logs', icon: <Shield className="w-4 h-4" /> }
      );
    }
    return base
      .filter((n) => n.id !== activeSection)
      .map((n) => ({
        id: `nav-${n.id}`,
        group: 'nav' as const,
        label: n.label,
        sublabel: isVi ? 'Chuyển đến' : 'Go to',
        icon: n.icon,
        onRun: () => {
          onNavigate(n.id);
          onClose();
        },
      }));
  }, [isVi, isAdmin, activeSection, onNavigate, onClose]);

  const actionItems: PaletteItem[] = useMemo(() => {
    const items: PaletteItem[] = [
      {
        id: 'action-upload',
        group: 'actions',
        label: isVi ? 'Tải tệp lên' : 'Upload file',
        icon: <Upload className="w-4 h-4" />,
        onRun: () => {
          onTriggerUpload();
          onClose();
        },
      },
      {
        id: 'action-new-folder',
        group: 'actions',
        label: isVi ? 'Tạo thư mục mới' : 'New folder',
        icon: <FolderPlus className="w-4 h-4" />,
        onRun: () => {
          onOpenNewFolder();
          onClose();
        },
      },
      {
        id: 'action-view-mode',
        group: 'actions',
        label:
          viewMode === 'grid'
            ? isVi
              ? 'Xem dạng danh sách'
              : 'Switch to list view'
            : isVi
            ? 'Xem dạng lưới'
            : 'Switch to grid view',
        icon: viewMode === 'grid' ? <List className="w-4 h-4" /> : <LayoutGrid className="w-4 h-4" />,
        onRun: () => {
          onToggleViewMode();
          onClose();
        },
      },
      {
        id: 'action-lang',
        group: 'actions',
        label: isVi ? 'Chuyển sang English' : 'Chuyển sang Tiếng Việt',
        icon: <Globe className="w-4 h-4" />,
        onRun: () => {
          onToggleLang();
          onClose();
        },
      },
    ];
    (
      [
        ['light', isVi ? 'Chuyển giao diện sáng' : 'Switch to light theme', <Sun className="w-4 h-4" key="s" />],
        ['dark', isVi ? 'Chuyển giao diện tối' : 'Switch to dark theme', <Moon className="w-4 h-4" key="m" />],
        ['system', isVi ? 'Giao diện theo hệ thống' : 'Match system theme', <Monitor className="w-4 h-4" key="o" />],
      ] as const
    ).forEach(([pref, label, icon]) => {
      if (pref === themePref) return;
      items.push({
        id: `action-theme-${pref}`,
        group: 'actions',
        label,
        icon,
        onRun: () => {
          onSetTheme(pref);
          onClose();
        },
      });
    });
    return items;
  }, [isVi, viewMode, themePref, onTriggerUpload, onOpenNewFolder, onToggleViewMode, onToggleLang, onSetTheme, onClose]);

  const fileItems: PaletteItem[] = useMemo(() => {
    const folderMatches: PaletteItem[] = folders.map((f) => ({
      id: `folder-${f.id}`,
      group: 'files' as const,
      label: f.name,
      sublabel: isVi ? 'Thư mục' : 'Folder',
      icon: <Folder className="w-4 h-4 text-amber-500" />,
      onRun: () => {
        onOpenFolder(f);
        onClose();
      },
    }));
    const fileMatches: PaletteItem[] = files.map((f) => ({
      id: `file-${f.id}`,
      group: 'files' as const,
      label: f.display_name,
      sublabel: formatBytes(f.size_bytes, lang),
      icon: getCategoryIcon(f.category, 'w-4 h-4'),
      onRun: () => {
        onOpenFile(f);
        onClose();
      },
    }));
    return [...folderMatches, ...fileMatches];
  }, [folders, files, lang, isVi, onOpenFolder, onOpenFile, onClose]);

  const results = useMemo(() => {
    const q = normalizeForSearch(query.trim());
    if (!q) {
      // Nothing typed yet: surface a short, useful default list.
      return [...fileItems.slice(0, 5), ...navItems.slice(0, 4), ...actionItems.slice(0, 3)];
    }
    const score = (label: string) => {
      const n = normalizeForSearch(label);
      if (n === q) return 0;
      if (n.startsWith(q)) return 1;
      if (n.includes(q)) return 2;
      return -1;
    };
    const all = [...fileItems, ...navItems, ...actionItems];
    return all
      .map((item) => ({ item, s: score(item.label) }))
      .filter((x) => x.s >= 0)
      .sort((a, b) => a.s - b.s)
      .slice(0, 24)
      .map((x) => x.item);
  }, [query, fileItems, navItems, actionItems]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  useEffect(() => {
    const el = listRef.current?.querySelector(`[data-idx="${activeIndex}"]`);
    el?.scrollIntoView({ block: 'nearest' });
  }, [activeIndex]);

  const groupLabel = (g: PaletteItem['group']) =>
    g === 'files' ? (isVi ? 'Tệp & thư mục' : 'Files & folders') : g === 'nav' ? (isVi ? 'Điều hướng' : 'Navigation') : isVi ? 'Hành động nhanh' : 'Quick actions';

  let runningIdx = -1;

  return (
    <div
      className="fixed inset-0 z-[60] bg-slate-950/50 flex items-start justify-center p-4 pt-[12vh]"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2.5 px-4 py-3 border-b border-slate-100 dark:border-slate-800">
          <Search className="w-4 h-4 text-slate-400 shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') {
                e.preventDefault();
                setActiveIndex((i) => Math.min(i + 1, results.length - 1));
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setActiveIndex((i) => Math.max(i - 1, 0));
              } else if (e.key === 'Enter') {
                e.preventDefault();
                results[activeIndex]?.onRun();
              } else if (e.key === 'Escape') {
                e.preventDefault();
                onClose();
              }
            }}
            placeholder={isVi ? 'Tìm tệp, điều hướng, thao tác nhanh...' : 'Search files, navigate, run quick actions...'}
            className="flex-1 bg-transparent text-sm outline-none placeholder:text-slate-400 text-slate-800 dark:text-slate-100"
          />
          <kbd className="hidden sm:inline-block px-1.5 py-0.5 rounded-md border border-slate-200 dark:border-slate-700 text-[10px] text-slate-400">
            Esc
          </kbd>
        </div>

        <div ref={listRef} className="max-h-[52vh] overflow-y-auto p-1.5">
          {results.length === 0 ? (
            <div className="px-3 py-8 text-center text-sm text-slate-400">
              {isVi ? 'Không tìm thấy kết quả' : 'No results'}
            </div>
          ) : (
            (['files', 'nav', 'actions'] as const).map((g) => {
              const groupItems = results.filter((r) => r.group === g);
              if (groupItems.length === 0) return null;
              return (
                <div key={g} className="mb-1 last:mb-0">
                  <div className="px-2.5 pt-2 pb-1 text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                    {groupLabel(g)}
                  </div>
                  {groupItems.map((item) => {
                    runningIdx += 1;
                    const idx = runningIdx;
                    const active = idx === activeIndex;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        data-idx={idx}
                        onMouseEnter={() => setActiveIndex(idx)}
                        onClick={() => item.onRun()}
                        className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-left text-sm cursor-pointer ${
                          active
                            ? 'bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300'
                            : 'text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
                        }`}
                      >
                        <span className="shrink-0 text-slate-500 dark:text-slate-400">{item.icon}</span>
                        <span className="flex-1 truncate">{item.label}</span>
                        {item.sublabel && (
                          <span className="shrink-0 text-[11px] text-slate-400">{item.sublabel}</span>
                        )}
                      </button>
                    );
                  })}
                </div>
              );
            })
          )}
        </div>

        <div className="flex items-center gap-3 px-4 py-2 border-t border-slate-100 dark:border-slate-800 text-[11px] text-slate-400">
          <span className="flex items-center gap-1">↑↓ {isVi ? 'Di chuyển' : 'Navigate'}</span>
          <span className="flex items-center gap-1">
            <CornerDownLeft className="w-3 h-3" /> {isVi ? 'Mở' : 'Open'}
          </span>
          <span className="flex items-center gap-1">Esc {isVi ? 'Đóng' : 'Close'}</span>
        </div>
      </div>
    </div>
  );
};

/* ─── Create Folder / Quick Text File / Rename / Move Modals ─── */

export const QuickFileModal: React.FC<{
  lang: Language;
  parentFolderId: string | null;
  onClose: () => void;
  onCreated: () => void;
}> = ({ lang, parentFolderId, onClose, onCreated }) => {
  const isVi = lang === 'vi';
  const [name, setName] = useState('notes');
  const [ext, setExt] = useState<'md' | 'txt' | 'json' | 'csv'>('md');
  const [content, setContent] = useState('# DisCloud Document\n\n');
  const [encrypt, setEncrypt] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const filename = name.trim().endsWith(`.${ext}`) ? name.trim() : `${name.trim()}.${ext}`;
    setSaving(true);
    try {
      await apiRequest('/api/v1/files', {
        method: 'POST',
        body: JSON.stringify({
          filename,
          content,
          parent_folder_id: parentFolderId,
          encrypt,
          visibility: 'private',
        }),
      });
      onCreated();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create file');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/60 max-sm:bg-black/50 flex items-center justify-center p-4">
      <form
        onSubmit={handleSubmit}
        className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl w-full max-w-lg max-sm:max-w-xs max-h-[88dvh] overflow-y-auto p-5 sm:p-6 space-y-4"
      >
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold text-slate-900 dark:text-white">
            {isVi ? 'Tạo tệp nhanh (TXT / MD / JSON / CSV)' : 'Create Quick File'}
          </h2>
          <button type="button" onClick={onClose} aria-label="Close" className="p-1 text-slate-400 cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>
        {error && <div className="text-xs text-rose-600">{error}</div>}
        <div className="flex gap-2">
          <input
            type="text"
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="filename"
            className="flex-1 px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
          />
          <select
            value={ext}
            onChange={(e) => setExt(e.target.value as 'md' | 'txt' | 'json' | 'csv')}
            className="px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
          >
            <option value="md">.md</option>
            <option value="txt">.txt</option>
            <option value="json">.json</option>
            <option value="csv">.csv</option>
          </select>
        </div>
        <textarea
          rows={8}
          value={content}
          onChange={(e) => setContent(e.target.value)}
          className="w-full p-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-xs"
        />
        <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300 cursor-pointer">
          <input type="checkbox" checked={encrypt} onChange={(e) => setEncrypt(e.target.checked)} />
          {isVi ? 'Mã hóa AES-256-GCM phía máy chủ khi lưu trữ' : 'Enable server-side AES-256-GCM encryption'}
        </label>
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium cursor-pointer"
          >
            {isVi ? 'Hủy' : 'Cancel'}
          </button>
          <button
            type="submit"
            disabled={saving}
            className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium cursor-pointer"
          >
            {saving ? '...' : isVi ? 'Tạo tệp' : 'Create'}
          </button>
        </div>
      </form>
    </div>
  );
};

type ImportUrlJobStatus = 'pending' | 'downloading' | 'uploading' | 'completed' | 'failed';
interface ImportUrlJob {
  job_id: string;
  status: ImportUrlJobStatus;
  display_name: string | null;
  total_size: number | null;
  received_bytes: number;
  file_id: string | null;
  error: string | null;
}

export const ImportUrlModal: React.FC<{
  isAdmin: boolean;
  lang: Language;
  parentFolderId: string | null;
  onClose: () => void;
  onImported: (jobId: string) => void;
  /** Reopen this modal tracking an already-running job (e.g. from the floating tray) instead of showing the empty form. */
  initialJobId?: string | null;
  /** User chose to keep this job running and hide the modal — the caller should start tracking it (tray, localStorage). */
  onBackground: (jobId: string) => void;
  /** User dismissed a finished (completed/failed) job — the caller should stop tracking it. */
  onDismiss: (jobId: string) => void;
}> = ({ isAdmin, lang, parentFolderId, onClose, onImported, initialJobId, onBackground, onDismiss }) => {
  const isVi = lang === 'vi';
  const [url, setUrl] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [job, setJob] = useState<ImportUrlJob | null>(() =>
    initialJobId ? { job_id: initialJobId, status: 'pending', display_name: null, total_size: null, received_bytes: 0, file_id: null, error: null } : null
  );

  // The server runs the download + upload as a background job (so a huge file can't be killed
  // by a proxy/hosting request timeout). We just poll for progress here; closing this modal does
  // not cancel the job — it keeps running on the server either way.
  useEffect(() => {
    if (!job || job.status === 'completed' || job.status === 'failed') return;
    let cancelled = false;
    const timer = setTimeout(async () => {
      try {
        const next = await apiRequest<ImportUrlJob>(`/api/v1/files/from-url/${job.job_id}`);
        if (!cancelled) setJob(next);
      } catch {
        if (!cancelled) setJob({...job}); // schedule another poll
      }
    }, 1200);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [job]);

  useEffect(() => {
    if (job?.status === 'completed') onImported(job.job_id);
  }, [job?.status]);

  const handleBackground = () => { if (job) onBackground(job.job_id); onClose(); };
  const handleDismiss = () => { if (job) onDismiss(job.job_id); onClose(); };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (loading) return;
    setError(null);
    setLoading(true);
    try {
      const started = await apiRequest<{ job_id: string }>('/api/v1/files/from-url', {
        method: 'POST',
        body: JSON.stringify({
          url:url.trim(),
          display_name: displayName.trim() || undefined,
          parent_folder_id: parentFolderId,
        }),
      });
      setJob({ job_id: started.job_id, status: 'pending', display_name: null, total_size: null, received_bytes: 0, file_id: null, error: null });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Import failed');
    } finally {
      setLoading(false);
    }
  };

  const statusLabel = (s: ImportUrlJobStatus): string => {
    if (!isVi) {
      return { pending: 'Queued…', downloading: 'Downloading…', uploading: 'Storing…', completed: 'Done', failed: 'Failed' }[s];
    }
    return { pending: 'Đang chờ...', downloading: 'Đang tải về...', uploading: 'Đang lưu trữ...', completed: 'Hoàn tất', failed: 'Thất bại' }[s];
  };
  const progressPct = job && job.total_size ? Math.min(100, Math.round((job.received_bytes / job.total_size) * 100)) : null;

  if (job && job.status === 'completed') {
    return (
      <div className="fixed inset-0 z-50 bg-slate-950/60 max-sm:bg-black/50 flex items-center justify-center p-4">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl w-full max-w-lg max-sm:max-w-xs p-5 sm:p-6 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold text-slate-900 dark:text-white">
              {isVi ? 'Đã tải xong' : 'Import complete'}
            </h2>
            <button type="button" onClick={handleDismiss} aria-label="Close" className="p-1 text-slate-400 cursor-pointer">
              <X className="w-4 h-4" />
            </button>
          </div>
          <p className="text-sm text-slate-600 dark:text-slate-300">
            {job.display_name} {job.total_size ? `(${formatBytes(job.total_size, lang)})` : ''}
          </p>
          <div className="flex justify-end pt-1">
            <button
              type="button"
              onClick={handleDismiss}
              className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium cursor-pointer"
            >
              {isVi ? 'Đóng' : 'Close'}
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (job && job.status === 'failed') {
    return (
      <div className="fixed inset-0 z-50 bg-slate-950/60 max-sm:bg-black/50 flex items-center justify-center p-4">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl w-full max-w-lg max-sm:max-w-xs p-5 sm:p-6 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold text-slate-900 dark:text-white">
              {isVi ? 'Tải lên thất bại' : 'Import failed'}
            </h2>
            <button type="button" onClick={handleDismiss} aria-label="Close" className="p-1 text-slate-400 cursor-pointer">
              <X className="w-4 h-4" />
            </button>
          </div>
          <p className="break-words text-xs leading-5 text-rose-600">{job.error || (isVi ? 'Đã xảy ra lỗi không xác định.' : 'An unknown error occurred.')}</p>
          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={handleDismiss}
              className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer"
            >
              {isVi ? 'Đóng' : 'Close'}
            </button>
            <button
              type="button"
              onClick={() => { if (job) onDismiss(job.job_id); setJob(null); setUrl(''); setDisplayName(''); }}
              className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium cursor-pointer"
            >
              {isVi ? 'Thử lại' : 'Try again'}
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (job) {
    return (
      <div className="fixed inset-0 z-50 bg-slate-950/60 max-sm:bg-black/50 flex items-center justify-center p-4">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl w-full max-w-lg max-sm:max-w-xs p-5 sm:p-6 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold text-slate-900 dark:text-white">
              {isVi ? 'Tải lên từ link download' : 'Upload from a download link'}
            </h2>
            <button type="button" onClick={handleBackground} aria-label="Close" className="p-1 text-slate-400 cursor-pointer">
              <X className="w-4 h-4" />
            </button>
          </div>
          <p className="text-sm text-slate-700 dark:text-slate-200">{statusLabel(job.status)}</p>
          <div className="w-full h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
            <div
              className={`h-full bg-blue-600 transition-all ${progressPct === null ? 'animate-pulse w-1/3' : ''}`}
              style={progressPct !== null ? { width: `${progressPct}%` } : undefined}
            />
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {progressPct !== null
              ? `${formatBytes(job.received_bytes, lang)} / ${formatBytes(job.total_size!, lang)} (${progressPct}%)`
              : formatBytes(job.received_bytes, lang)}
          </p>
          <p className="text-xs text-slate-400 dark:text-slate-500">
            {isVi
              ? 'Bạn có thể đóng cửa sổ này — việc tải về vẫn tiếp tục chạy ở máy chủ, PuchCloud không phụ thuộc vào thời gian chờ của trình duyệt.'
              : "You can close this — the import keeps running on the server regardless of how long it takes."}
          </p>
          <div className="flex justify-end pt-1">
            <button
              type="button"
              onClick={handleBackground}
              className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer"
            >
              {isVi ? 'Chạy ở nền' : 'Run in background'}
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/60 max-sm:bg-black/50 flex items-center justify-center p-4">
      <form
        onSubmit={handleSubmit}
        className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl w-full max-w-lg max-sm:max-w-xs p-5 sm:p-6 space-y-4 max-h-[90dvh] overflow-y-auto"
      >
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold text-slate-900 dark:text-white">
            {isVi ? 'Tải lên từ link download' : 'Upload from a download link'}
          </h2>
          <button type="button" onClick={onClose} aria-label="Close" className="p-1 text-slate-400 cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>
        <p className="text-xs leading-relaxed text-slate-500 dark:text-slate-400">
          {isVi ? 'Dán link tải trực tiếp còn hiệu lực của tệp mà bạn có quyền tải và lưu trữ.' : 'Paste an active direct download link for a file you are authorized to download and store.'}
        </p>
        {error && <div role="alert" className="text-xs text-rose-600">{error}</div>}
        <div className="space-y-3">
          <div>
            <label className="block text-xs text-slate-500 mb-1">URL</label>
            <input
              type="url"
              required
              autoFocus
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="https://example.com/file.zip"
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-500 mb-1">
              {isVi ? 'Tên tệp (tùy chọn, tự đoán nếu để trống)' : 'File name (optional, auto-detected if empty)'}
            </label>
            <input
              type="text"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              placeholder={isVi ? 'vd: video.mp4' : 'e.g. video.mp4'}
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500"
            />
          </div>
        </div>
        {loading && (
          <p className="text-xs text-blue-600 dark:text-blue-400">
            {isVi ? 'Đang tạo tác vụ…' : 'Creating job…'}
          </p>
        )}
        <div className="flex justify-end gap-2 pt-1">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer"
          >
            {isVi ? 'Hủy' : 'Cancel'}
          </button>
          <button
            type="submit"
            disabled={loading || !url.trim()}
            className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium cursor-pointer disabled:opacity-60"
          >
            {loading ? (isVi ? 'Đang tải...' : 'Importing...') : isVi ? 'Tải về' : 'Import'}
          </button>
        </div>
      </form>
    </div>
  );
};

// Floating tray that keeps tracking "upload from link" jobs across page reloads and section
// changes — the jobs themselves run on the server, independent of this component's lifetime;
// this just polls their status and lets the user reopen the full progress modal for one, or
// dismiss a finished one. The caller is responsible for persisting `jobIds` (e.g. localStorage)
// so the list survives an F5 / navigation.
export const ImportJobsTray: React.FC<{
  lang: Language;
  jobIds: string[];
  onOpenJob: (jobId: string) => void;
  onRemoveJob: (jobId: string) => void;
  onAnyCompleted: () => void;
}> = ({ lang, jobIds, onOpenJob, onRemoveJob, onAnyCompleted }) => {
  const isVi = lang === 'vi';
  const [jobs, setJobs] = useState<Record<string, ImportUrlJob>>({});
  const notifiedCompleted = useRef<Set<string>>(new Set());
  const idsKey = jobIds.join(',');

  useEffect(() => {
    if (jobIds.length === 0) return undefined;
    let cancelled = false;
    const poll = async () => {
      for (const id of jobIds) {
        try {
          const data = await apiRequest<ImportUrlJob>(`/api/v1/files/from-url/${id}`);
          if (cancelled) return;
          setJobs((prev) => ({ ...prev, [id]: data }));
          if (data.status === 'completed' && !notifiedCompleted.current.has(id)) {
            notifiedCompleted.current.add(id);
            onAnyCompleted();
          }
        } catch {
          // Job not found anymore (deleted, or belongs to a previous account) — stop tracking it.
          if (!cancelled) onRemoveJob(id);
        }
      }
    };
    poll();
    const timer = setInterval(poll, 2500);
    return () => { cancelled = true; clearInterval(timer); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [idsKey]);

  const visibleIds = jobIds.filter((id) => jobs[id]);
  if (visibleIds.length === 0) return null;

  return (
    <div className="fixed z-40 bottom-4 right-4 flex flex-col gap-2 items-end max-w-[min(90vw,20rem)]">
      {visibleIds.map((id) => {
        const j = jobs[id];
        const pct = j.total_size ? Math.min(100, Math.round((j.received_bytes / j.total_size) * 100)) : null;
        const done = j.status === 'completed';
        const failed = j.status === 'failed';
        return (
          <button
            key={id}
            type="button"
            onClick={() => (done || failed ? onRemoveJob(id) : onOpenJob(id))}
            className="w-full text-left bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-lg px-3 py-2.5 cursor-pointer hover:border-blue-400 dark:hover:border-blue-500"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-slate-800 dark:text-slate-100 truncate">
                {j.display_name || (isVi ? 'Đang tải từ link...' : 'Importing from link...')}
              </span>
              {!done && !failed && <span className="text-[10px] text-blue-600 dark:text-blue-400 shrink-0">{pct !== null ? `${pct}%` : '...'}</span>}
              {done && <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />}
              {failed && <span className="text-[10px] text-rose-600 shrink-0">{isVi ? 'Lỗi' : 'Error'}</span>}
            </div>
            {!done && !failed && (
              <div className="mt-1.5 w-full h-1 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                <div
                  className={`h-full bg-blue-600 ${pct === null ? 'animate-pulse w-1/3' : ''}`}
                  style={pct !== null ? { width: `${pct}%` } : undefined}
                />
              </div>
            )}
          </button>
        );
      })}
    </div>
  );
};

export const NamePromptModal: React.FC<{
  title: string;
  initialValue: string;
  submitLabel: string;
  lang: Language;
  onClose: () => void;
  onSubmit: (value: string) => Promise<void>;
}> = ({ title, initialValue, submitLabel, lang, onClose, onSubmit }) => {
  const [val, setVal] = useState(initialValue);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const handle = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!val.trim()) return;
    setBusy(true);
    setErr(null);
    try {
      await onSubmit(val.trim());
      onClose();
    } catch (error) {
      setErr(error instanceof Error ? error.message : 'Action failed');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/60 max-sm:bg-black/50 flex items-center justify-center p-4">
      <form
        onSubmit={handle}
        className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-xl w-full max-w-sm max-sm:max-w-xs max-h-[88dvh] overflow-y-auto p-5 space-y-4"
      >
        <h2 className="text-sm font-semibold text-slate-900 dark:text-white">{title}</h2>
        {err && <div className="text-xs text-rose-600">{err}</div>}
        <input
          autoFocus
          type="text"
          required
          value={val}
          onChange={(e) => setVal(e.target.value)}
          className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
        />
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium cursor-pointer"
          >
            {lang === 'vi' ? 'Hủy' : 'Cancel'}
          </button>
          <button
            type="submit"
            disabled={busy}
            className="px-4 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium cursor-pointer"
          >
            {busy ? '...' : submitLabel}
          </button>
        </div>
      </form>
    </div>
  );
};

export const MoveItemsModal: React.FC<{
  lang: Language;
  excludeFolderIds: string[];
  onClose: () => void;
  onConfirm: (targetFolderId: string | null) => Promise<void>;
}> = ({ lang, excludeFolderIds, onClose, onConfirm }) => {
  const isVi = lang === 'vi';
  const [folders, setFolders] = useState<Array<{ id: string; parent_folder_id: string | null; name: string }>>([]);
  const [selectedTarget, setSelectedTarget] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    apiRequest<{ folders: Array<{ id: string; parent_folder_id: string | null; name: string }> }>('/api/v1/folders/tree')
      .then((res) => setFolders(res.folders.filter((f) => !excludeFolderIds.includes(f.id))))
      .catch(() => {});
  }, [excludeFolderIds]);

  const handleMove = async () => {
    setError(null);
    try {
      await onConfirm(selectedTarget);
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Move failed');
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/60 max-sm:bg-black/50 flex items-center justify-center p-4">
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-xl w-full max-w-md max-sm:max-w-xs max-h-[88dvh] overflow-y-auto p-5 space-y-4">
        <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
          {isVi ? 'Chọn thư mục đích' : 'Select destination folder'}
        </h2>
        {error && <div className="text-xs text-rose-600">{error}</div>}
        <div className="max-h-64 overflow-y-auto space-y-1 border border-slate-200 dark:border-slate-800 rounded-xl p-2">
          <button
            type="button"
            onClick={() => setSelectedTarget(null)}
            className={`w-full px-3 py-2 rounded-lg text-left text-xs font-medium flex items-center gap-2 cursor-pointer ${
              selectedTarget === null
                ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400'
                : 'hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            <Folder className="w-4 h-4" />
            {isVi ? 'Drive của tôi (Thư mục gốc)' : 'My Drive (Root)'}
          </button>
          {folders.map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => setSelectedTarget(f.id)}
              className={`w-full px-3 py-2 rounded-lg text-left text-xs font-medium flex items-center gap-2 cursor-pointer ${
                selectedTarget === f.id
                  ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400'
                  : 'hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              <Folder className="w-4 h-4 text-blue-500" />
              {f.name}
            </button>
          ))}
        </div>
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium cursor-pointer"
          >
            {isVi ? 'Hủy' : 'Cancel'}
          </button>
          <button
            type="button"
            onClick={handleMove}
            className="px-4 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium cursor-pointer"
          >
            {isVi ? 'Di chuyển tới đây' : 'Move here'}
          </button>
        </div>
      </div>
    </div>
  );
};

