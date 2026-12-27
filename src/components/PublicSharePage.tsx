import React, { useEffect, useState } from 'react';
import { Download, Lock, KeyRound, FileText, AlertCircle, ArrowLeft, Pencil, Save, Check } from 'lucide-react';
import { formatBytes } from '../i18n/translations';
import { BrandLogo } from './BrandLogo';
import type { Language } from '../types/discloud';

interface PublicShareData {
  file_id: string;
  filename: string;
  mime_type: string;
  size_bytes: number;
  sha256: string;
  requires_password: boolean;
  requires_key: boolean;
  allow_view: boolean;
  allow_download: boolean;
  max_downloads: number | null;
  download_count: number;
  expires_at: string | null;
  content_url: string | null;
  download_url: string | null;
  allow_edit: boolean;
}

export const PublicSharePage: React.FC<{
  token: string;
  lang: Language;
  onExit: () => void;
}> = ({ token, lang, onExit }) => {
  const [data, setData] = useState<PublicShareData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [password, setPassword] = useState('');
  // The access key normally arrives already embedded in the URL fragment
  // (https://.../s/<token>#<key>) which browsers never send to any server on
  // their own — we read it client-side from location.hash so a correct link
  // unlocks automatically, same as DisCloud.cc's "link key" share links.
  const [accessKey, setAccessKey] = useState(() => window.location.hash ? decodeURIComponent(window.location.hash.slice(1)) : '');
  const [unlockedUrls, setUnlockedUrls] = useState<{ content_url: string | null; download_url: string | null } | null>(null);
  const [loading, setLoading] = useState(true);
  const [autoAttempted, setAutoAttempted] = useState(false);
  const [editing, setEditing] = useState(false);
  const [editContent, setEditContent] = useState('');
  const [editLoading, setEditLoading] = useState(false);
  const [savingEdit, setSavingEdit] = useState(false);
  const [savedOk, setSavedOk] = useState(false);

  useEffect(() => {
    setLoading(true);
    fetch(`/api/v1/public/share/${encodeURIComponent(token)}`)
      .then(async (r) => {
        const j = await r.json();
        if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`);
        setData(j as PublicShareData);
      })
      .catch((e) => setError(e instanceof Error ? e.message : 'Unable to load share link'))
      .finally(() => setLoading(false));
  }, [token]);

  const unlock = async (key?: string, pw?: string) => {
    setError(null);
    try {
      const r = await fetch(`/api/v1/public/share/${encodeURIComponent(token)}/verify`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: pw, access_key: key }),
      });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || (lang === 'vi' ? 'Khóa truy cập không đúng.' : 'Incorrect access key.'));
      setUnlockedUrls({ content_url: j.content_url, download_url: j.download_url });
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Xác thực thất bại');
      return false;
    }
  };

  // If the link already carries an access key in its fragment, try it automatically
  // once metadata loads — the whole point of putting the key in the link is that a
  // correct, complete link just works without the recipient typing anything.
  useEffect(() => {
    if (!data || autoAttempted || unlockedUrls) return;
    if (data.requires_key && accessKey) {
      setAutoAttempted(true);
      void unlock(accessKey, undefined);
    } else if (data.requires_key || data.requires_password) {
      setAutoAttempted(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data]);

  const handleUnlock = async (e: React.FormEvent) => {
    e.preventDefault();
    if (data?.requires_key) {
      await unlock(accessKey, undefined);
    } else {
      await unlock(undefined, password);
    }
  };

  const startEdit = async (url: string) => {
    setEditLoading(true);
    setError(null);
    try {
      const r = await fetch(url);
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      setEditContent(await r.text());
      setEditing(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to load content for editing');
    } finally {
      setEditLoading(false);
    }
  };

  const saveEdit = async () => {
    setSavingEdit(true);
    setError(null);
    try {
      const r = await fetch(`/api/v1/public/share/${encodeURIComponent(token)}/edit`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content: editContent, password: password || undefined, access_key: accessKey || undefined }),
      });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || 'Save failed');
      setSavedOk(true);
      setTimeout(() => setSavedOk(false), 2500);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Save failed');
    } finally {
      setSavingEdit(false);
    }
  };

  const contentUrl = unlockedUrls?.content_url ?? data?.content_url ?? null;
  const downloadUrl = unlockedUrls?.download_url ?? data?.download_url ?? null;
  const isImage = data?.mime_type.startsWith('image/');
  const isVideo = data?.mime_type.startsWith('video/');
  const isAudio = data?.mime_type.startsWith('audio/');

  return (
    <div className="min-h-screen bg-[#F8FAFC] dark:bg-slate-950 p-6 flex flex-col">
      <header className="max-w-4xl w-full mx-auto flex items-center justify-between mb-6">
        <BrandLogo size="md" />
        <button
          type="button"
          onClick={onExit}
          className="inline-flex items-center gap-1.5 text-sm text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white"
        >
          <ArrowLeft className="w-4 h-4" />
          {lang === 'vi' ? 'Về ứng dụng' : 'Back to Drive'}
        </button>
      </header>

      <main className="max-w-4xl w-full mx-auto flex-1">
        {loading ? (
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-12 text-center text-sm text-slate-500">
            {lang === 'vi' ? 'Đang tải liên kết chia sẻ...' : 'Loading shared file...'}
          </div>
        ) : error && !data ? (
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-10 text-center">
            <AlertCircle className="w-10 h-10 text-rose-500 mx-auto mb-3" />
            <h1 className="text-lg font-semibold text-slate-900 dark:text-white mb-1">{error}</h1>
          </div>
        ) : data ? (
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden shadow-sm">
            <div className="p-6 border-b border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-4">
              <div className="min-w-0">
                <h1 className="text-lg font-semibold text-slate-900 dark:text-white truncate">{data.filename}</h1>
                <div className="text-xs text-slate-500 dark:text-slate-400 mt-1 flex flex-wrap items-center gap-2 tabular-nums">
                  <span>{formatBytes(data.size_bytes, lang)}</span>
                  <span>·</span>
                  <span>{data.mime_type}</span>
                  <span>·</span>
                  <span className="font-mono">SHA-256: {data.sha256.slice(0, 14)}…</span>
                </div>
              </div>
              <div className="flex items-center gap-2">
                {data.allow_edit && contentUrl && !editing && (
                  <button
                    type="button"
                    disabled={editLoading}
                    onClick={() => startEdit(contentUrl)}
                    className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-sm font-medium hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-60"
                  >
                    <Pencil className="w-4 h-4" />
                    {lang === 'vi' ? 'Chỉnh sửa' : 'Edit'}
                  </button>
                )}
                {downloadUrl && (
                  <a
                    href={downloadUrl}
                    download={data.filename}
                    className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-sm font-medium"
                  >
                    <Download className="w-4 h-4" />
                    {lang === 'vi' ? 'Tải xuống' : 'Download'}
                  </a>
                )}
              </div>
            </div>

            {data.requires_key && !unlockedUrls ? (
              <form onSubmit={handleUnlock} className="p-8 max-w-sm mx-auto space-y-4">
                <div className="flex items-center gap-2 text-slate-800 dark:text-slate-200 font-medium text-sm">
                  <KeyRound className="w-4 h-4 text-blue-600" />
                  {lang === 'vi' ? 'Yêu cầu khóa truy cập' : 'Access key required'}
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {lang === 'vi'
                    ? 'Nhập khóa truy cập được cung cấp kèm liên kết này để xem nội dung.'
                    : 'Enter the access key provided with this link to view the content.'}
                </p>
                {error && <p className="text-xs text-rose-600">{error}</p>}
                <input
                  type="text"
                  required
                  value={accessKey}
                  onChange={(e) => setAccessKey(e.target.value)}
                  placeholder={lang === 'vi' ? 'Khóa truy cập...' : 'Access key...'}
                  className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
                <button
                  type="submit"
                  className="w-full py-2 px-4 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-sm font-medium"
                >
                  {lang === 'vi' ? 'Mở nội dung' : 'Open content'}
                </button>
              </form>
            ) : data.requires_password && !unlockedUrls ? (
              <form onSubmit={handleUnlock} className="p-8 max-w-sm mx-auto space-y-4">
                <div className="flex items-center gap-2 text-slate-800 dark:text-slate-200 font-medium text-sm">
                  <Lock className="w-4 h-4 text-blue-600" />
                  {lang === 'vi' ? 'Liên kết này được bảo vệ bằng mật khẩu' : 'Password protected share'}
                </div>
                {error && <p className="text-xs text-rose-600">{error}</p>}
                <input
                  type="password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={lang === 'vi' ? 'Nhập mật khẩu...' : 'Enter password...'}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
                <button
                  type="submit"
                  className="w-full py-2 px-4 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-sm font-medium"
                >
                  {lang === 'vi' ? 'Mở khóa tệp' : 'Unlock file'}
                </button>
              </form>
            ) : editing ? (
              <div className="p-6 space-y-3">
                {error && <p className="text-xs text-rose-600">{error}</p>}
                <textarea
                  value={editContent}
                  onChange={(e) => setEditContent(e.target.value)}
                  spellCheck={false}
                  className="w-full h-[50vh] p-3 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-800 dark:text-slate-100"
                />
                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => setEditing(false)}
                    className="px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-sm font-medium"
                  >
                    {lang === 'vi' ? 'Hủy' : 'Cancel'}
                  </button>
                  <button
                    type="button"
                    disabled={savingEdit}
                    onClick={saveEdit}
                    className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-sm font-medium disabled:opacity-60"
                  >
                    {savedOk ? <Check className="w-4 h-4" /> : <Save className="w-4 h-4" />}
                    {savedOk
                      ? (lang === 'vi' ? 'Đã lưu' : 'Saved')
                      : savingEdit
                        ? (lang === 'vi' ? 'Đang lưu...' : 'Saving...')
                        : (lang === 'vi' ? 'Lưu thay đổi' : 'Save changes')}
                  </button>
                </div>
              </div>
            ) : (
              <div className="p-6 bg-slate-50/70 dark:bg-slate-950/60 flex items-center justify-center min-h-[280px]">
                {contentUrl && isImage ? (
                  <img
                    src={contentUrl}
                    alt={data.filename}
                    referrerPolicy="no-referrer"
                    className="max-h-[70vh] rounded-lg object-contain border border-slate-200 dark:border-slate-800"
                  />
                ) : contentUrl && isVideo ? (
                  <video
                    controls
                    preload="metadata"
                    src={contentUrl}
                    className="w-full max-h-[70vh] rounded-lg bg-black"
                  />
                ) : contentUrl && isAudio ? (
                  <audio controls src={contentUrl} className="w-full max-w-lg" />
                ) : (
                  <div className="text-center py-8 text-slate-500 dark:text-slate-400">
                    <FileText className="w-12 h-12 mx-auto mb-3 text-slate-300 dark:text-slate-600" />
                    <p className="text-sm">
                      {lang === 'vi'
                        ? 'Nhấn nút Tải xuống ở góc trên để lưu tệp về máy.'
                        : 'Click Download above to save this file.'}
                    </p>
                  </div>
                )}
              </div>
            )}
          </div>
        ) : null}
      </main>
    </div>
  );
};
