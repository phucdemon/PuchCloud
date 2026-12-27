import React, { useCallback, useEffect, useRef, useState } from 'react';
import { QueryClient, QueryClientProvider, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Search,
  LayoutGrid,
  List,
  Info,
  Globe,
  Moon,
  Sun,
  Monitor,
  LogOut,
  Menu,
  Settings,
  ChevronDown,
  Shield,
  Upload,
  Plus,
  X,
} from 'lucide-react';
import { apiRequest, downloadWithAuth, loadDirectCredential, ResumableUploader, restoreSession, setAuthToken } from './lib/api';
import { t } from './i18n/translations';
import { TransferTray } from './components/TransferTray';
import { restoredTask, normalizeFileName } from './lib/transfer-progress';
import type {
  FileCategory,
  FileItem,
  FolderItem,
  Language,
  NavSection,
  TagItem,
  UploadTask,
  DownloadTask,
  SavedUpload,
  UserMetrics,
  UserProfile,
} from './types/discloud';
import { AuthScreen } from './components/AuthScreen';
import { PublicSharePage } from './components/PublicSharePage';
import { Sidebar } from './components/Sidebar';
import { MobileBottomNav, MobileCreateSheet, initials, CARD } from './components/MobileDrive';
import { FileWorkspace } from './components/FileWorkspace';
import {
  CommandPalette,
  FileInfoDrawer,
  FilePreviewModal,
  MoveItemsModal,
  NamePromptModal,
  QuickFileModal,
  ImportUrlModal,
  ImportJobsTray,
  ShareModal,
} from './components/ModalsAndDrawers';
import { ApiIntegrationsView, SettingsView, ShareLinksView } from './components/SecondaryViews';
import {
  AdminLogsView,
  AdminOverviewView,
  AdminStorageView,
  AdminUsersView,
} from './components/AdminViews';
import { AdminSettingsView } from './components/AdminSettingsView';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 10_000,
      retry: 1,
    },
  },
});

function DisCloudAppInner() {
  const qc = useQueryClient();

  // Check if visiting a public share link (/s/:token)
  const [publicShareToken, setPublicShareToken] = useState<string | null>(() => {
    const match = window.location.pathname.match(/^\/s\/([A-Za-z0-9_-]+)/);
    return match ? match[1] : null;
  });

  // UI Preferences
  const [lang, setLang] = useState<Language>('vi');
  // Theme preference: 'light' | 'dark' follow the user's explicit choice; 'system' follows the OS.
  const [themePref, setThemePref] = useState<'light' | 'dark' | 'system'>(() => {
    try {
      const saved = localStorage.getItem('pc_theme');
      if (saved === 'light' || saved === 'dark' || saved === 'system') return saved;
    } catch {
      /* ignore (private browsing, etc.) */
    }
    return 'system';
  });
  const [systemPrefersDark, setSystemPrefersDark] = useState(() => {
    try {
      return window.matchMedia('(prefers-color-scheme: dark)').matches;
    } catch {
      return false;
    }
  });
  useEffect(() => {
    try {
      const mq = window.matchMedia('(prefers-color-scheme: dark)');
      const onChange = (e: MediaQueryListEvent) => setSystemPrefersDark(e.matches);
      mq.addEventListener('change', onChange);
      return () => mq.removeEventListener('change', onChange);
    } catch {
      return undefined;
    }
  }, []);
  useEffect(() => {
    try {
      localStorage.setItem('pc_theme', themePref);
    } catch {
      /* ignore */
    }
  }, [themePref]);
  const darkMode = themePref === 'system' ? systemPrefersDark : themePref === 'dark';
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const [mobileSelecting, setMobileSelecting] = useState(false);
  useEffect(() => {
    if (!accountMenuOpen) return;
    const onDown = (e: PointerEvent) => {
      const el = e.target as Element | null;
      if (el && el.closest('[data-account-menu]')) return;
      setAccountMenuOpen(false);
    };
    document.addEventListener('pointerdown', onDown);
    return () => document.removeEventListener('pointerdown', onDown);
  }, [accountMenuOpen]);

  // Auth State (in-memory Bearer token — never localStorage)
  const [bootstrapLoading, setBootstrapLoading] = useState(true);
  const [needsAdminSetup, setNeedsAdminSetup] = useState(false);
  const [allowRegistration, setAllowRegistration] = useState(true);
  const [user, setUser] = useState<UserProfile | null>(null);
  const [metrics, setMetrics] = useState<UserMetrics | null>(null);

  // Drive Navigation & Filter State
  const [activeSection, setActiveSection] = useState<NavSection>('my_drive');
  const [currentFolderId, setCurrentFolderId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [category, setCategory] = useState<FileCategory>('all');
  const [dateRange, setDateRange] = useState('all');
  const [selectedTagId, setSelectedTagId] = useState('');
  // Default view: newest-uploaded/updated file first.
  const [sortBy, setSortBy] = useState('updated_at');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');

  // Selection State
  const [selectedFileIds, setSelectedFileIds] = useState<Set<string>>(new Set());
  const [selectedFolderIds, setSelectedFolderIds] = useState<Set<string>>(new Set());
  const [lastSelectedFileId, setLastSelectedFileId] = useState<string | null>(null);

  // Modals & Drawers
  const [previewFile, setPreviewFile] = useState<FileItem | null>(null);
  const [shareModalFile, setShareModalFile] = useState<FileItem | null>(null);
  const [infoDrawer, setInfoDrawer] = useState<{
    fileId: string;
    tab: 'details' | 'versions' | 'tags';
  } | null>(null);
  const [showNewFolderModal, setShowNewFolderModal] = useState(false);
  const [showQuickFileModal, setShowQuickFileModal] = useState(false);
  // `false` = closed; `true` = open with a fresh empty form; a string = reopen tracking that job id.
  const [showImportUrlModal, setShowImportUrlModal] = useState<boolean | string>(false);
  // "Upload from link" jobs run entirely on the server, so they survive page reloads and
  // navigating elsewhere — we just need to remember which job ids to keep polling for.
  const [importJobIds, setImportJobIds] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem('pc_import_jobs');
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed.filter((x) => typeof x === 'string') : [];
    } catch {
      return [];
    }
  });
  useEffect(() => {
    try { localStorage.setItem('pc_import_jobs', JSON.stringify(importJobIds)); } catch { /* storage unavailable */ }
  }, [importJobIds]);
  const addImportJob = (jobId: string) => setImportJobIds((prev) => (prev.includes(jobId) ? prev : [...prev, jobId]));
  const removeImportJob = (jobId: string) => setImportJobIds((prev) => prev.filter((id) => id !== jobId));
  const [renameTarget, setRenameTarget] = useState<{
    type: 'file' | 'folder';
    id: string;
    currentName: string;
  } | null>(null);
  const [moveTarget, setMoveTarget] = useState<{ fileIds: string[]; folderIds: string[] } | null>(null);

  // Resumable Upload Queue
  const [uploadTasks, setUploadTasks] = useState<UploadTask[]>([]);
  const [downloadTasks, setDownloadTasks] = useState<DownloadTask[]>([]);
  const downloadControllers = useRef(new Map<string,AbortController>());
  const downloadRequests = useRef(new Map<string,{url:string;filename:string;totalBytes:number|null;postBody?:unknown}>());
  const uploadersRef = useRef<Map<string, ResumableUploader>>(new Map());
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  // Toast Feedback
  const [toast, setToast] = useState<string | null>(null);
  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => {
      setToast((prev) => (prev === msg ? null : prev));
    }, 3000);
  }, []);

  // Apply Dark Mode class on <html>
  useEffect(() => {
    document.documentElement.classList.toggle('dark', darkMode);
  }, [darkMode]);

  // Light / Dark / System theme picker, reused across the mobile header,
  // the desktop toolbar, and the account dropdown.
  const renderThemeMenu = (onPicked?: () => void, variant: 'menu' | 'compact' = 'menu') => {
    const options: Array<{ id: 'light' | 'dark' | 'system'; label: string; Icon: typeof Sun }> = [
      { id: 'light', label: lang === 'vi' ? 'Sáng' : 'Light', Icon: Sun },
      { id: 'dark', label: lang === 'vi' ? 'Tối' : 'Dark', Icon: Moon },
      { id: 'system', label: lang === 'vi' ? 'Hệ thống' : 'System', Icon: Monitor },
    ];
    return (
      <div className="flex items-center gap-0.5 p-1 rounded-xl bg-slate-100 dark:bg-slate-800">
        {options.map((opt) => (
          <button
            key={opt.id}
            type="button"
            onClick={() => {
              setThemePref(opt.id);
              onPicked?.();
            }}
            aria-label={opt.label}
            title={opt.label}
            className={`flex items-center justify-center gap-1 px-2 py-1 rounded-lg text-[11px] font-medium transition-colors cursor-pointer ${
              themePref === opt.id
                ? 'bg-white dark:bg-slate-950 text-blue-600 dark:text-blue-400 shadow-xs'
                : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
            }`}
          >
            <opt.Icon className="w-3.5 h-3.5" />
            {variant === 'menu' && opt.label}
          </button>
        ))}
      </div>
    );
  };

  // Load bootstrap status
  useEffect(() => {
    const status = apiRequest<{ needs_admin_setup: boolean; allow_registration: boolean }>('/api/v1/auth/bootstrap-status')
      .then((res) => {
        setNeedsAdminSetup(res.needs_admin_setup);
        setAllowRegistration(res.allow_registration);
      })
      .catch(() => {});
    // Restore the signed-in user after a reload from the HttpOnly session cookie.
    const session = restoreSession().then((restored) => {
      if (restored?.user) setUser(restored.user);
    });
    Promise.all([status, session]).finally(() => setBootstrapLoading(false));
  }, []);

  // Fetch /auth/me metrics whenever logged in or drive updates
  const refreshMetrics = useCallback(() => {
    if (!user) return;
    apiRequest<{ user: UserProfile; metrics: UserMetrics }>('/api/v1/auth/me')
      .then((res) => {
        setUser(res.user);
        setMetrics(res.metrics);
      })
      .catch(() => {});
  }, [user]);

  useEffect(() => {
    if (user) refreshMetrics();
  }, [user?.id]);

  // Re-arm direct uploads to the user's own Discord webhook after sign-in or reload.
  useEffect(() => {
    if (user?.id) void loadDirectCredential();
  }, [user?.id]);

  // Global Keyboard Shortcuts: Ctrl+K Command Palette, Ctrl+V Paste Image Upload
  const [paletteOpen, setPaletteOpen] = useState(false);
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((o) => !o);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const isDriveView = ['my_drive', 'recent', 'starred', 'shared_with_me', 'trash'].includes(activeSection);

  // TanStack Query: Drive Files & Folders
  const driveQuery = useQuery({
    queryKey: [
      'drive',
      user?.id,
      activeSection,
      currentFolderId,
      searchQuery,
      category,
      dateRange,
      selectedTagId,
      sortBy,
      sortDir,
    ],
    enabled: Boolean(user) && isDriveView,
    queryFn: async () => {
      const params = new URLSearchParams({
        view: activeSection,
        category,
        date_range: dateRange,
        sort_by: sortBy,
        sort_dir: sortDir,
      });
      if (activeSection === 'my_drive' && currentFolderId) {
        params.set('folder_id', currentFolderId);
      }
      if (searchQuery.trim()) params.set('search', searchQuery.trim());
      if (selectedTagId) params.set('tag_id', selectedTagId);
      return apiRequest<{
        folders: FolderItem[];
        files: FileItem[];
        breadcrumbs: Array<{ id: string; name: string }>;
      }>(`/api/v1/files?${params.toString()}`);
    },
  });

  const tagsQuery = useQuery({
    queryKey: ['tags', user?.id],
    enabled: Boolean(user),
    queryFn: () => apiRequest<{ tags: TagItem[] }>('/api/v1/tags'),
  });

  const invalidateDrive = useCallback(() => {
    void qc.invalidateQueries({ queryKey: ['drive'] });
    void qc.invalidateQueries({ queryKey: ['tags'] });
    refreshMetrics();
  }, [qc, refreshMetrics]);

  // Restore only authenticated, unfinished upload sessions; never persist credentials or files.
  useEffect(() => {
    if (!user?.id) return;
    let disposed=false;
    apiRequest<{uploads:SavedUpload[]}>('/api/v1/uploads').then(({uploads})=>{
      if(disposed)return;
      setUploadTasks(prev=>[...prev,...uploads.filter(u=>!prev.some(t=>t.uploadId===u.id)).map(restoredTask)]);
    }).catch(()=>{});
    return ()=>{disposed=true;};
  },[user?.id]);

  const runUploadTask=useCallback((task:UploadTask)=>{
    if(!task.file){setUploadTasks(prev=>prev.map(t=>t.localId===task.localId?{...t,status:'needs_file'}:t));return;}
    const uploader=uploadersRef.current.get(task.localId)||new ResumableUploader();
    uploadersRef.current.set(task.localId,uploader);
    void uploader.run(task,patch=>{
      if(uploadersRef.current.get(task.localId)!==uploader)return;
      setUploadTasks(prev=>prev.map(t=>t.localId===task.localId?{...t,...patch}:t));
      if(patch.status==='completed')invalidateDrive();
    });
  },[invalidateDrive]);

  const reselectUpload=(id:string,file:File)=>{
    const task=uploadTasks.find(t=>t.localId===id);
    if(!task)return;
    if(normalizeFileName(file.name)!==normalizeFileName(task.filename)||file.size!==task.sizeBytes){
      setUploadTasks(prev=>prev.map(t=>t.localId===id?{...t,error:lang==='vi'?'Chọn đúng tên và kích thước tệp gốc.':'Select the original file name and size.'}:t));return;
    }
    const selected={...task,file,error:undefined};
    setUploadTasks(prev=>prev.map(t=>t.localId===id?selected:t));
    runUploadTask(selected);
  };

  const cancelUpload=(id:string)=>{
    const task=uploadTasks.find(t=>t.localId===id);
    if(!task)return;
    uploadersRef.current.get(id)?.abort();
    uploadersRef.current.delete(id);
    setUploadTasks(prev=>prev.map(t=>t.localId===id?{...t,status:'aborted',file:null}:t));
    if(task.uploadId)void apiRequest('/api/v1/uploads/'+task.uploadId,{method:'DELETE'}).catch(()=>showToast(lang==='vi'?'Không thể xác nhận hủy phiên tải lên.':'Could not confirm upload cancellation.'));
  };

  const runDownload=useCallback((id:string)=>{
    const req=downloadRequests.current.get(id);
    if(!req||downloadControllers.current.has(id))return;
    const ctrl=new AbortController();
    downloadControllers.current.set(id,ctrl);
    const patch=(p:Partial<DownloadTask>)=>{
      if(downloadControllers.current.get(id)===ctrl)setDownloadTasks(prev=>prev.map(t=>t.localId===id?{...t,...p}:t));
    };
    patch({status:'downloading',receivedBytes:0,totalBytes:req.totalBytes,speedBps:0,etaSeconds:0,error:undefined});
    void downloadWithAuth(req.url,req.filename,req.postBody,{signal:ctrl.signal,onProgress:p=>patch({...p,totalBytes:p.totalBytes??req.totalBytes})})
      .catch(e=>patch({status:ctrl.signal.aborted?'aborted':'error',error:ctrl.signal.aborted?undefined:e instanceof Error?e.message:'Download failed'}))
      .finally(()=>{if(downloadControllers.current.get(id)===ctrl)downloadControllers.current.delete(id);});
  },[]);

  const startDownload=useCallback((url:string,filename:string,totalBytes:number|null=null,postBody?:unknown)=>{
    const id=crypto.randomUUID();
    downloadRequests.current.set(id,{url,filename,totalBytes,postBody});
    setDownloadTasks(prev=>[{localId:id,filename,status:'queued',receivedBytes:0,totalBytes,speedBps:0,etaSeconds:0},...prev]);
    runDownload(id);
  },[runDownload]);

  // Start a resumable upload task
  const startUploadTask = useCallback(
    (file: File, targetFolderId: string | null) => {
      const localId = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const initialTask: UploadTask = {
        localId,
        uploadId: null,
        file,
        filename:file.name,
        sizeBytes:file.size,
        confirmedIndices:[],
        parentFolderId: targetFolderId,
        encrypt: false,
        visibility: 'private',
        status: 'queued',
        progressPct: 0,
        uploadedParts: 0,
        totalParts: 0,
        uploadedBytes: 0,
        speedBps: 0,
        etaSeconds: 0,
      };

      setUploadTasks(prev=>[initialTask,...prev]);
      runUploadTask(initialTask);
    },
    [runUploadTask]
  );

  // Handle folder upload preserving nested subfolders
  const handleFolderUploadFiles = useCallback(
    async (fileList: File[]) => {
      if (fileList.length === 0) return;
      const folderCache = new Map<string, string>();
      const ensureSubfolderPath = async (relDir: string): Promise<string | null> => {
        if (!relDir) return currentFolderId;
        const segments = relDir.split('/').filter(Boolean);
        let parentId = currentFolderId;
        let pathKey = '';
        for (const seg of segments) {
          pathKey = pathKey ? `${pathKey}/${seg}` : seg;
          if (folderCache.has(pathKey)) {
            parentId = folderCache.get(pathKey)!;
            continue;
          }
          try {
            const created = await apiRequest<{ folder: FolderItem }>('/api/v1/folders', {
              method: 'POST',
              body: JSON.stringify({ name: seg, parent_folder_id: parentId }),
            });
            parentId = created.folder.id;
            folderCache.set(pathKey, parentId);
          } catch {
            // If folder already exists, continue in parent
          }
        }
        return parentId;
      };

      for (const file of fileList) {
        const rel = (file as File & { webkitRelativePath?: string }).webkitRelativePath || '';
        const dirPart = rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : '';
        const targetId = await ensureSubfolderPath(dirPart);
        startUploadTask(file, targetId);
      }
      invalidateDrive();
    },
    [currentFolderId, invalidateDrive, startUploadTask]
  );

  // Clipboard image paste upload
  useEffect(() => {
    if (!user) return;
    const onPaste = (e: ClipboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;
      const items = e.clipboardData?.items;
      if (!items) return;
      for (const item of Array.from(items)) {
        if (item.kind === 'file') {
          const pastedFile = item.getAsFile();
          if (pastedFile) {
            const ext = pastedFile.type.split('/')[1] || 'png';
            const namedFile = new File(
              [pastedFile],
              `clipboard-${new Date().toISOString().replace(/[:.]/g, '-')}.${ext}`,
              { type: pastedFile.type }
            );
            startUploadTask(namedFile, activeSection === 'my_drive' ? currentFolderId : null);
            showToast(lang === 'vi' ? 'Đang tải ảnh từ clipboard...' : 'Uploading pasted image...');
          }
        }
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [user, activeSection, currentFolderId, lang, startUploadTask, showToast]);

  const handleCopyText = useCallback(
    (text: string, label: string) => {
      navigator.clipboard?.writeText(text).catch(() => {});
      showToast(lang === 'vi' ? `Đã sao chép ${label}` : `Copied ${label}`);
    },
    [lang, showToast]
  );

  const selectSection = (sec: NavSection) => {
    setActiveSection(sec);
    setSelectedFileIds(new Set());
    setSelectedFolderIds(new Set());
    if (sec !== 'my_drive') setCurrentFolderId(null);
  };
  const [createSheetOpen, setCreateSheetOpen] = useState(false);
  const [trayCollapsed, setTrayCollapsed] = useState(false);

  const handleSignOut = async () => {
    for(const uploader of uploadersRef.current.values())uploader.pause();
    uploadersRef.current.clear();
    setUploadTasks([]);
    for(const controller of downloadControllers.current.values())controller.abort();
    downloadControllers.current.clear();
    downloadRequests.current.clear();
    setDownloadTasks([]);
    await apiRequest('/api/v1/auth/logout', { method: 'POST' }).catch(() => {});
    setAuthToken(null);
    setUser(null);
    setMetrics(null);
    setAccountMenuOpen(false);
    qc.clear();
  };

  // Auto-logout after N minutes of inactivity, per the user's own account setting
  // (idle_logout_minutes: 0/5/15/30/60). Any mouse/keyboard/touch/scroll activity
  // resets the timer; it is cleared entirely while the setting is off.
  useEffect(() => {
    const minutes = user?.idle_logout_minutes || 0;
    if (!minutes) return;
    let timer: ReturnType<typeof setTimeout>;
    const reset = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        showToast(lang === 'vi' ? 'Đã tự động đăng xuất do không hoạt động.' : 'Signed out automatically due to inactivity.');
        void handleSignOut();
      }, minutes * 60_000);
    };
    const events: Array<keyof WindowEventMap> = ['mousedown', 'keydown', 'touchstart', 'scroll', 'wheel'];
    events.forEach((ev) => window.addEventListener(ev, reset, { passive: true }));
    reset();
    return () => {
      clearTimeout(timer);
      events.forEach((ev) => window.removeEventListener(ev, reset));
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.idle_logout_minutes, lang]);

  // Public share view takes priority when navigating to /s/:token
  if (publicShareToken) {
    return (
      <PublicSharePage
        token={publicShareToken}
        lang={lang}
        onExit={() => {
          window.history.pushState({}, '', '/');
          setPublicShareToken(null);
        }}
      />
    );
  }

  if (bootstrapLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#F8FAFC] dark:bg-slate-950 text-sm text-slate-500">
        DisCloud...
      </div>
    );
  }

  if (!user) {
    return (
      <AuthScreen
        needsAdminSetup={needsAdminSetup}
        allowRegistration={allowRegistration}
        lang={lang}
        darkMode={darkMode}
        onToggleLang={() => setLang((l) => (l === 'vi' ? 'en' : 'vi'))}
        onToggleDark={() => setThemePref(darkMode ? 'light' : 'dark')}
        onAuthenticated={(loggedInUser) => {
          setUser(loggedInUser);
          setNeedsAdminSetup(false);
        }}
      />
    );
  }

  const files = driveQuery.data?.files || [];
  const folders = driveQuery.data?.folders || [];
  const breadcrumbs = driveQuery.data?.breadcrumbs || [];
  const tags = tagsQuery.data?.tags || [];

  const userInitial = (user.display_name || user.email || 'U').trim().charAt(0).toUpperCase();

  return (
    <div className="h-dvh w-full overflow-hidden flex bg-[#F8FAFC] dark:bg-slate-950 max-sm:dark:bg-[#0F172A] text-slate-900 dark:text-slate-100">
      {/* Hidden native inputs for multi-file and folder uploads */}
      <input
        ref={fileInputRef}
        type="file"
        multiple
        className="hidden"
        onChange={(e) => {
          const picked = Array.from(e.target.files || []);
          for (const f of picked) {
            startUploadTask(f, activeSection === 'my_drive' ? currentFolderId : null);
          }
          e.target.value = '';
        }}
      />
      <input
        ref={folderInputRef}
        type="file"
        multiple
        {...({ webkitdirectory: '', directory: '' } as React.InputHTMLAttributes<HTMLInputElement>)}
        className="hidden"
        onChange={(e) => {
          const picked = Array.from(e.target.files || []);
          void handleFolderUploadFiles(picked);
          e.target.value = '';
        }}
      />

      {/* Left Sidebar */}
      <Sidebar
        user={user}
        metrics={metrics}
        lang={lang}
        activeSection={activeSection}
        collapsed={sidebarCollapsed}
        mobileOpen={mobileMenuOpen}
        onSelectSection={selectSection}
        onToggleCollapse={() => setSidebarCollapsed((c) => !c)}
        onCloseMobile={() => setMobileMenuOpen(false)}
        onTriggerFileUpload={() => fileInputRef.current?.click()}
        onTriggerFolderUpload={() => folderInputRef.current?.click()}
      />

      {/* Main Column */}
      <div className="flex-1 flex flex-col min-w-0 h-full overflow-hidden">
        {/* Top Header matching reference screenshot */}
        <header
          className="sm:hidden sticky top-0 z-20 px-3.5 py-2.5 border-b flex items-center gap-2.5 shrink-0 bg-[#F8FAFC]/95 border-slate-200/80 dark:bg-[#0F172A]/95 dark:border-slate-800 backdrop-blur-md"
          style={{ paddingTop: 'calc(env(safe-area-inset-top) + 0.625rem)' }}
        >
          <button
            type="button"
            onClick={() => setMobileMenuOpen(true)}
            className="w-10 h-10 rounded-full flex items-center justify-center hover:bg-slate-200/60 dark:hover:bg-slate-800 shrink-0 text-slate-800 dark:text-slate-100"
            aria-label="Open navigation menu"
          >
            <Menu className="w-5 h-5" />
          </button>
          <div className="flex-1 flex items-center gap-2 px-3.5 h-10 rounded-full border transition focus-within:ring-2 focus-within:ring-blue-500/30 focus-within:border-blue-500 bg-white border-slate-200 shadow-xs dark:bg-slate-800 dark:border-slate-700">
            <Search className="w-4 h-4 shrink-0 text-slate-500 dark:text-slate-400" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                if (!isDriveView) setActiveSection('my_drive');
              }}
              placeholder={lang === 'vi' ? 'Tìm trong Drive...' : 'Search in Drive...'}
              className="w-full bg-transparent text-sm outline-none placeholder:text-slate-400 text-slate-800 dark:text-slate-100"
            />
            {searchQuery && (
              <button type="button" aria-label={lang === 'vi' ? 'Xóa tìm kiếm' : 'Clear search'} onClick={() => setSearchQuery('')} className="p-0.5 text-slate-400 hover:text-slate-600">
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
          <div className="relative" data-account-menu>
            <button
              type="button"
              aria-label={user.display_name}
              onClick={() => setAccountMenuOpen((o) => !o)}
              className="w-9 h-9 rounded-full bg-gradient-to-tr from-blue-600 to-indigo-500 text-white font-semibold text-xs flex items-center justify-center shadow-sm ring-2 ring-white dark:ring-slate-800"
            >
              {initials(user.display_name, user.email)}
            </button>
            {accountMenuOpen && (
              <div className={`absolute right-0 mt-2 w-56 rounded-2xl border shadow-xl p-2 z-40 ${CARD}`}>
                <div className="px-3 py-2 border-b border-slate-200 dark:border-slate-700 mb-1">
                  <p className="font-semibold text-sm text-slate-800 dark:text-slate-100 truncate">{user.display_name}</p>
                  <p className="text-xs text-slate-500 dark:text-slate-400 truncate">{user.email}</p>
                </div>
                <div className="flex items-center justify-between px-3 py-2 rounded-xl text-sm text-slate-800 dark:text-slate-100">
                  <span className="flex items-center gap-2">{darkMode ? <Sun className="w-4 h-4 text-amber-400" /> : <Moon className="w-4 h-4" />}{lang === 'vi' ? 'Giao diện' : 'Theme'}</span>
                  {renderThemeMenu(() => setAccountMenuOpen(false), 'compact')}
                </div>
                <button type="button" onClick={() => { setLang((l) => (l === 'vi' ? 'en' : 'vi')); setAccountMenuOpen(false); }} className="w-full flex items-center justify-between px-3 py-2 rounded-xl text-sm text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800">
                  <span className="flex items-center gap-2"><Globe className="w-4 h-4" />{lang === 'vi' ? 'Ngôn ngữ' : 'Language'}</span>
                  <span className="text-xs font-semibold text-blue-600">{lang === 'vi' ? 'Tiếng Việt' : 'English'}</span>
                </button>
                <button type="button" onClick={() => { selectSection('settings'); setAccountMenuOpen(false); }} className="w-full flex items-center gap-2 px-3 py-2 rounded-xl text-sm text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800">
                  <Settings className="w-4 h-4" />{t(lang, 'settings')}
                </button>
                <button type="button" onClick={handleSignOut} className="w-full flex items-center gap-2 px-3 py-2 rounded-xl text-sm text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-500/10">
                  <LogOut className="w-4 h-4" />{t(lang, 'signOut')}
                </button>
              </div>
            )}
          </div>
        </header>

        <header className="max-sm:hidden h-14 px-2 sm:px-6 bg-white dark:bg-slate-950 border-b border-slate-200/80 dark:border-slate-800 flex items-center justify-between gap-2 sm:gap-3 shrink-0">
          <div className="flex items-center gap-2.5 flex-1 max-w-xl">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open navigation menu"
              className="lg:hidden inline-flex h-10 w-10 items-center justify-center rounded-xl text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <Menu className="w-5 h-5" />
            </button>

            <div className="relative flex-1">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                ref={searchInputRef}
                type="search"
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  if (!isDriveView) setActiveSection('my_drive');
                }}
                placeholder={typeof window !== 'undefined' && window.innerWidth < 640 ? t(lang, 'searchPlaceholder').replace(/\s*\(\/\)$/, '') : t(lang, 'searchPlaceholder')}
                className="w-full pl-9 pr-3 sm:pr-14 py-2 sm:py-1.5 text-sm rounded-xl max-sm:h-10 max-sm:rounded-full max-sm:bg-white max-sm:shadow-[0_1px_2px_rgba(15,23,42,0.06)] dark:max-sm:bg-slate-900 bg-slate-100/80 dark:bg-slate-900 border border-slate-200/70 dark:border-slate-800 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:bg-white dark:focus:bg-slate-900 focus:ring-2 focus:ring-blue-500/25 focus:border-blue-500"
              />
              <kbd className="hidden sm:inline-flex items-center px-1.5 py-0.5 text-[10px] font-mono text-slate-400 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded absolute right-2.5 top-1/2 -translate-y-1/2">
                Ctrl K
              </kbd>
            </div>
          </div>

          {/* Right Header Controls */}
          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            {isDriveView && (
              <>
                <div className="hidden sm:inline-flex items-center rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 p-0.5">
                  <button
                    type="button"
                    aria-label="Grid view"
                    onClick={() => setViewMode('grid')}
                    className={`p-1.5 rounded-lg transition-colors cursor-pointer ${
                      viewMode === 'grid'
                        ? 'bg-blue-50 dark:bg-blue-950 text-blue-600 dark:text-blue-400'
                        : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
                    }`}
                  >
                    <LayoutGrid className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    aria-label="List view"
                    onClick={() => setViewMode('list')}
                    className={`p-1.5 rounded-lg transition-colors cursor-pointer ${
                      viewMode === 'list'
                        ? 'bg-blue-50 dark:bg-blue-950 text-blue-600 dark:text-blue-400'
                        : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
                    }`}
                  >
                    <List className="w-4 h-4" />
                  </button>
                </div>

                <button
                  type="button"
                  aria-label="Toggle file info panel"
                  onClick={() => {
                    if (infoDrawer) {
                      setInfoDrawer(null);
                    } else {
                      const firstSelected = Array.from(selectedFileIds)[0] || files[0]?.id;
                      if (firstSelected) {
                        setInfoDrawer({ fileId: firstSelected, tab: 'details' });
                      } else {
                        showToast(lang === 'vi' ? 'Hãy chọn một tệp để xem thông tin.' : 'Select a file to inspect.');
                      }
                    }
                  }}
                  className={`hidden sm:inline-flex p-2 rounded-xl border transition-colors cursor-pointer ${
                    infoDrawer
                      ? 'bg-blue-50 dark:bg-blue-950/60 border-blue-200 dark:border-blue-800 text-blue-600'
                      : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                  }`}
                >
                  <Info className="w-4 h-4" />
                </button>
              </>
            )}

            <button
              type="button"
              onClick={() => setLang((l) => (l === 'vi' ? 'en' : 'vi'))}
              className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer whitespace-nowrap"
            >
              <Globe className="w-3.5 h-3.5 text-slate-500" />
              {lang === 'vi' ? 'Tiếng Việt' : 'English'}
            </button>

            <div className="hidden sm:flex">{renderThemeMenu(undefined, 'compact')}</div>

            {/* User Avatar & Dropdown */}
            <div className="relative" data-account-menu>
              <button
                type="button"
                onClick={() => setAccountMenuOpen((o) => !o)}
                aria-label={user.display_name}
                className="inline-flex items-center gap-2 p-0.5 sm:p-1 sm:pl-1.5 sm:pr-2.5 rounded-full max-sm:border-0 max-sm:bg-transparent border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
              >
                <span className="w-9 h-9 sm:w-7 sm:h-7 rounded-full bg-gradient-to-tr from-blue-600 to-indigo-500 text-white text-[13px] sm:text-xs font-bold flex items-center justify-center shadow-sm">
                  {userInitial}
                </span>
                <span className="hidden md:inline text-xs font-medium text-slate-800 dark:text-slate-100 max-w-[120px] truncate">
                  {user.display_name}
                </span>
                <ChevronDown className="hidden sm:block w-3.5 h-3.5 text-slate-400" />
              </button>

              {accountMenuOpen && (
                <div className="absolute right-0 mt-2 w-60 max-w-[calc(100vw-16px)] rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xl py-1.5 z-50 text-xs">
                  <div className="px-3.5 py-2 border-b border-slate-100 dark:border-slate-800">
                    <div className="font-semibold text-slate-900 dark:text-white truncate">{user.display_name}</div>
                    <div className="text-slate-500 truncate">{user.email}</div>
                    {user.role === 'admin' && (
                      <div className="mt-1 inline-flex items-center gap-1 text-[11px] font-medium text-blue-600 dark:text-blue-400">
                        <Shield className="w-3 h-3" /> Administrator
                      </div>
                    )}
                  </div>
                  <div className="sm:hidden border-b border-slate-100 dark:border-slate-800 py-1">
                    {isDriveView && (
                      <button
                        type="button"
                        onClick={() => {
                          setViewMode((v) => (v === 'grid' ? 'list' : 'grid'));
                          setAccountMenuOpen(false);
                        }}
                        className="w-full px-3.5 py-2.5 text-left flex items-center gap-2 text-[13px] hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                      >
                        {viewMode === 'grid' ? <List className="w-4 h-4 text-slate-500" /> : <LayoutGrid className="w-4 h-4 text-slate-500" />}
                        {viewMode === 'grid' ? (lang === 'vi' ? 'Xem dạng danh sách' : 'List view') : (lang === 'vi' ? 'Xem dạng lưới' : 'Grid view')}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setLang((l) => (l === 'vi' ? 'en' : 'vi'))}
                      className="w-full px-3.5 py-2.5 text-left flex items-center gap-2 text-[13px] hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                    >
                      <Globe className="w-4 h-4 text-slate-500" />
                      {lang === 'vi' ? 'English' : 'Tiếng Việt'}
                    </button>
                    <div className="w-full px-3.5 py-2.5 flex items-center justify-between text-[13px]">
                      <span className="flex items-center gap-2">
                        {darkMode ? <Sun className="w-4 h-4 text-slate-500" /> : <Moon className="w-4 h-4 text-slate-500" />}
                        {lang === 'vi' ? 'Giao diện' : 'Theme'}
                      </span>
                      {renderThemeMenu(() => setAccountMenuOpen(false), 'compact')}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setActiveSection('settings');
                      setAccountMenuOpen(false);
                    }}
                    className="w-full px-3.5 py-2 text-left flex items-center gap-2 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                  >
                    <Settings className="w-3.5 h-3.5 text-slate-500" />
                    {t(lang, 'settings')}
                  </button>
                  <button
                    type="button"
                    onClick={handleSignOut}
                    className="w-full px-3.5 py-2 text-left flex items-center gap-2 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    {t(lang, 'signOut')}
                  </button>
                </div>
              )}
            </div>
          </div>
        </header>

        {/* Main Viewport + Optional Right Info Drawer */}
        <div className="flex-1 flex min-h-0 overflow-hidden">
          <main className={`app-main flex-1 min-w-0 overflow-y-auto overflow-x-hidden flex flex-col ${isDriveView ? '' : 'max-lg:pb-[calc(env(safe-area-inset-bottom)+64px)]'}`}>
            {isDriveView ? (
              <FileWorkspace
                lang={lang}
                section={activeSection}
                folders={folders}
                files={files}
                tags={tags}
                breadcrumbs={breadcrumbs}
                loading={driveQuery.isLoading}
                viewMode={viewMode}
                category={category}
                dateRange={dateRange}
                selectedTagId={selectedTagId}
                sortBy={sortBy}
                sortDir={sortDir}
                selectedFileIds={selectedFileIds}
                selectedFolderIds={selectedFolderIds}
                onCategoryChange={setCategory}
                onDateRangeChange={setDateRange}
                onTagFilterChange={setSelectedTagId}
                onSortChange={(col) => {
                  if (sortBy === col) setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
                  else {
                    setSortBy(col);
                    setSortDir('asc');
                  }
                }}
                onNavigateFolder={(fid) => {
                  setCurrentFolderId(fid);
                  setSelectedFileIds(new Set());
                  setSelectedFolderIds(new Set());
                }}
                onSelectFile={(fileId, opts) => {
                  if (opts.range && lastSelectedFileId) {
                    const idxA = files.findIndex((f) => f.id === lastSelectedFileId);
                    const idxB = files.findIndex((f) => f.id === fileId);
                    if (idxA !== -1 && idxB !== -1) {
                      const [lo, hi] = idxA < idxB ? [idxA, idxB] : [idxB, idxA];
                      const next = new Set(selectedFileIds);
                      for (let i = lo; i <= hi; i += 1) next.add(files[i].id);
                      setSelectedFileIds(next);
                      return;
                    }
                  }
                  if (opts.multi) {
                    const next = new Set(selectedFileIds);
                    if (next.has(fileId)) next.delete(fileId);
                    else next.add(fileId);
                    setSelectedFileIds(next);
                  } else {
                    setSelectedFolderIds(new Set());
                    setSelectedFileIds(new Set([fileId]));
                  }
                  setLastSelectedFileId(fileId);
                }}
                onSelectFolder={(folderId, opts) => {
                  if (opts.multi) {
                    const next = new Set(selectedFolderIds);
                    if (next.has(folderId)) next.delete(folderId);
                    else next.add(folderId);
                    setSelectedFolderIds(next);
                  } else {
                    setSelectedFileIds(new Set());
                    setSelectedFolderIds(new Set([folderId]));
                  }
                }}
                onSelectAll={() => {
                  setSelectedFileIds(new Set(files.map((f) => f.id)));
                  setSelectedFolderIds(new Set(folders.map((d) => d.id)));
                }}
                onClearSelection={() => {
                  setSelectedFileIds(new Set());
                  setSelectedFolderIds(new Set());
                }}
                onOpenFile={(file) => setPreviewFile(file)}
                onDownloadFile={(file) => startDownload(file.download_url,file.display_name,file.size_bytes)}
                onDownloadFolder={(folder) => startDownload(`/api/v1/folders/${folder.id}/download`, `${folder.name}.zip`)}
                onDownloadSelected={() => {
                  if (selectedFileIds.size === 1 && selectedFolderIds.size === 0) {
                    const f = files.find(item => item.id === Array.from(selectedFileIds)[0]);
                    if(f){startDownload(f.download_url,f.display_name,f.size_bytes);return;}
                  }
                  startDownload('/api/v1/files/batch-download','puchcloud-selection.zip',null,{
                    file_ids:Array.from(selectedFileIds),folder_ids:Array.from(selectedFolderIds)
                  });
                }}
                onShareFile={(file) => setShareModalFile(file)}
                onCopyText={handleCopyText}
                onRenameItem={(type, id, currentName) => setRenameTarget({ type, id, currentName })}
                onCopyFile={async (file) => {
                  await apiRequest(`/api/v1/files/${file.id}/copy`, { method: 'POST' });
                  invalidateDrive();
                  showToast(lang === 'vi' ? 'Đã tạo bản sao tệp' : 'File copied');
                }}
                onOpenInfo={(file, tab = 'details') => setInfoDrawer({ fileId: file.id, tab })}
                onMoveItems={(fids, dids) => setMoveTarget({ fileIds: fids, folderIds: dids })}
                onToggleStar={async (type, id) => {
                  await apiRequest(`/api/v1/${type === 'file' ? 'files' : 'folders'}/${id}/star`, {
                    method: 'POST',
                  });
                  invalidateDrive();
                }}
                onTrashItems={async (fids, dids, permanent = false) => {
                  const q = permanent ? '?permanent=true' : '';
                  for (const fid of fids) {
                    await apiRequest(`/api/v1/files/${fid}${q}`, { method: 'DELETE' });
                  }
                  for (const did of dids) {
                    await apiRequest(`/api/v1/folders/${did}${q}`, { method: 'DELETE' });
                  }
                  setSelectedFileIds(new Set());
                  setSelectedFolderIds(new Set());
                  invalidateDrive();
                  showToast(
                    permanent
                      ? lang === 'vi'
                        ? 'Đã xóa vĩnh viễn'
                        : 'Permanently deleted'
                      : lang === 'vi'
                      ? 'Đã chuyển vào thùng rác'
                      : 'Moved to trash'
                  );
                }}
                onRestoreItem={async (type, id) => {
                  await apiRequest(`/api/v1/${type === 'file' ? 'files' : 'folders'}/${id}/restore`, {
                    method: 'POST',
                  });
                  setSelectedFileIds(new Set());
                  setSelectedFolderIds(new Set());
                  invalidateDrive();
                  showToast(lang === 'vi' ? 'Đã khôi phục mục' : 'Restored item');
                }}
                onEmptyTrash={async () => {
                  await apiRequest('/api/v1/trash/empty', { method: 'POST' });
                  setSelectedFileIds(new Set());
                  setSelectedFolderIds(new Set());
                  invalidateDrive();
                  showToast(lang === 'vi' ? 'Đã dọn sạch thùng rác' : 'Trash emptied');
                }}
                onChangeSection={selectSection}
                onToggleViewMode={() => setViewMode((v) => (v === 'grid' ? 'list' : 'grid'))}
                onOpenCreate={() => setCreateSheetOpen(true)}
                onSelectionModeChange={setMobileSelecting}
                onSortBySet={setSortBy}
                onOpenNewFolder={() => setShowNewFolderModal(true)}
                onOpenQuickFile={() => setShowQuickFileModal(true)}
                onOpenImportUrl={() => setShowImportUrlModal(true)}
                onTriggerFileUpload={() => fileInputRef.current?.click()}
                onDropFilesUpload={(dropped) => {
                  for (const f of dropped) {
                    startUploadTask(f, activeSection === 'my_drive' ? currentFolderId : null);
                  }
                }}
                onDropItemIntoFolder={async (itemType, itemId, targetFolderId) => {
                  try {
                    await apiRequest(`/api/v1/${itemType === 'file' ? 'files' : 'folders'}/${itemId}`, {
                      method: 'PATCH',
                      body: JSON.stringify({ parent_folder_id: targetFolderId }),
                    });
                    invalidateDrive();
                    showToast(lang === 'vi' ? 'Đã di chuyển vào thư mục' : 'Moved into folder');
                  } catch (e) {
                    showToast(e instanceof Error ? e.message : 'Move failed');
                  }
                }}
              />
            ) : activeSection === 'share_links' ? (
              <ShareLinksView lang={lang} onCopyText={handleCopyText} />
            ) : activeSection === 'api_integrations' ? (
              <ApiIntegrationsView lang={lang} onCopyText={handleCopyText} />
            ) : activeSection === 'settings' ? (
              <SettingsView
                user={user}
                lang={lang}
                onUserUpdated={setUser}
                onStorageChanged={invalidateDrive}
              />
            ) : activeSection === 'admin_overview' && user.role === 'admin' ? (
              <AdminOverviewView lang={lang} />
            ) : activeSection === 'admin_users' && user.role === 'admin' ? (
              <AdminUsersView lang={lang} />
            ) : activeSection === 'admin_storage' && user.role === 'admin' ? (
              <AdminStorageView lang={lang} onLegacyImported={invalidateDrive} />
            ) : activeSection === 'admin_settings' && user.role === 'admin' ? (
              <AdminSettingsView lang={lang} onSettingsChanged={invalidateDrive} />
            ) : activeSection === 'admin_logs' && user.role === 'admin' ? (
              <AdminLogsView lang={lang} />
            ) : null}
          </main>

          {/* File Details / Version History / Tags Inspector Drawer */}
          {infoDrawer && (
            <FileInfoDrawer
              fileId={infoDrawer.fileId}
              initialTab={infoDrawer.tab}
              allTags={tags}
              lang={lang}
              onClose={() => setInfoDrawer(null)}
              onChanged={invalidateDrive}
              onCopyText={handleCopyText}
              onDownload={(file) => startDownload(file.download_url, file.display_name, file.size_bytes)}
              onShare={(file) => setShareModalFile(file)}
              onRename={(file) => setRenameTarget({ type: 'file', id: file.id, currentName: file.display_name })}
              onMove={(file) => setMoveTarget({ fileIds: [file.id], folderIds: [] })}
              onToggleStar={async (file) => {
                await apiRequest(`/api/v1/files/${file.id}/star`, { method: 'POST' });
                invalidateDrive();
              }}
              onTrash={async (file) => {
                await apiRequest(`/api/v1/files/${file.id}`, { method: 'DELETE' });
                setInfoDrawer(null);
                invalidateDrive();
                showToast(lang === 'vi' ? 'Đã chuyển vào thùng rác' : 'Moved to trash');
              }}
            />
          )}
        </div>
      </div>

      {/* Modals */}
      {previewFile && (
        <FilePreviewModal
          file={previewFile}
          lang={lang}
          onClose={() => setPreviewFile(null)}
          onDownload={(f) => startDownload(f.download_url,f.display_name,f.size_bytes)}
          onCopyText={handleCopyText}
          onSaved={invalidateDrive}
          siblings={files}
          onNavigate={setPreviewFile}
        />
      )}

      {paletteOpen && (
        <CommandPalette
          lang={lang}
          files={files}
          folders={folders}
          activeSection={activeSection}
          isAdmin={user.role === 'admin'}
          viewMode={viewMode}
          themePref={themePref}
          onClose={() => setPaletteOpen(false)}
          onNavigate={selectSection}
          onOpenFile={(file) => setPreviewFile(file)}
          onOpenFolder={(folder) => {
            setActiveSection('my_drive');
            setCurrentFolderId(folder.id);
            setSelectedFileIds(new Set());
            setSelectedFolderIds(new Set());
          }}
          onSetTheme={setThemePref}
          onToggleLang={() => setLang((l) => (l === 'vi' ? 'en' : 'vi'))}
          onToggleViewMode={() => setViewMode((v) => (v === 'grid' ? 'list' : 'grid'))}
          onTriggerUpload={() => fileInputRef.current?.click()}
          onOpenNewFolder={() => setShowNewFolderModal(true)}
        />
      )}

      {shareModalFile && (
        <ShareModal
          file={shareModalFile}
          lang={lang}
          onClose={() => setShareModalFile(null)}
          onUpdated={invalidateDrive}
          onCopyText={handleCopyText}
        />
      )}

      {showQuickFileModal && (
        <QuickFileModal
          lang={lang}
          parentFolderId={currentFolderId}
          onClose={() => setShowQuickFileModal(false)}
          onCreated={invalidateDrive}
        />
      )}

      {showImportUrlModal && (
        <ImportUrlModal
          isAdmin={user.role === 'admin'}
          lang={lang}
          parentFolderId={currentFolderId}
          initialJobId={typeof showImportUrlModal === 'string' ? showImportUrlModal : null}
          onClose={() => setShowImportUrlModal(false)}
          onImported={(jobId) => { removeImportJob(jobId); invalidateDrive(); }}
          onBackground={(jobId) => addImportJob(jobId)}
          onDismiss={(jobId) => removeImportJob(jobId)}
        />
      )}

      <ImportJobsTray
        lang={lang}
        jobIds={importJobIds}
        onOpenJob={(jobId) => setShowImportUrlModal(jobId)}
        onRemoveJob={removeImportJob}
        onAnyCompleted={invalidateDrive}
      />

      {showNewFolderModal && (
        <NamePromptModal
          title={lang === 'vi' ? 'Tạo thư mục mới' : 'Create new folder'}
          initialValue=""
          submitLabel={lang === 'vi' ? 'Tạo thư mục' : 'Create'}
          lang={lang}
          onClose={() => setShowNewFolderModal(false)}
          onSubmit={async (name) => {
            await apiRequest('/api/v1/folders', {
              method: 'POST',
              body: JSON.stringify({ name, parent_folder_id: currentFolderId }),
            });
            invalidateDrive();
          }}
        />
      )}

      {renameTarget && (
        <NamePromptModal
          title={lang === 'vi' ? 'Đổi tên' : 'Rename'}
          initialValue={renameTarget.currentName}
          submitLabel={lang === 'vi' ? 'Lưu tên mới' : 'Save'}
          lang={lang}
          onClose={() => setRenameTarget(null)}
          onSubmit={async (newName) => {
            if (renameTarget.type === 'file') {
              await apiRequest(`/api/v1/files/${renameTarget.id}`, {
                method: 'PATCH',
                body: JSON.stringify({ display_name: newName }),
              });
            } else {
              await apiRequest(`/api/v1/folders/${renameTarget.id}`, {
                method: 'PATCH',
                body: JSON.stringify({ name: newName }),
              });
            }
            invalidateDrive();
          }}
        />
      )}

      {moveTarget && (
        <MoveItemsModal
          lang={lang}
          excludeFolderIds={moveTarget.folderIds}
          onClose={() => setMoveTarget(null)}
          onConfirm={async (targetFolderId) => {
            for (const fid of moveTarget.fileIds) {
              await apiRequest(`/api/v1/files/${fid}`, {
                method: 'PATCH',
                body: JSON.stringify({ parent_folder_id: targetFolderId }),
              });
            }
            for (const did of moveTarget.folderIds) {
              await apiRequest(`/api/v1/folders/${did}`, {
                method: 'PATCH',
                body: JSON.stringify({ parent_folder_id: targetFolderId }),
              });
            }
            setSelectedFileIds(new Set());
            setSelectedFolderIds(new Set());
            invalidateDrive();
          }}
        />
      )}

      {/* Phone/tablet: "+" create button, create sheet and bottom tab bar */}
      {isDriveView && activeSection !== 'trash' && selectedFileIds.size + selectedFolderIds.size === 0 && !mobileSelecting && (uploadTasks.length + downloadTasks.length === 0 || trayCollapsed) && (
        <button
          type="button"
          onClick={() => setCreateSheetOpen(true)}
          aria-label={lang === 'vi' ? 'Tạo mới hoặc tải lên' : 'Create or upload'}
          className="lg:hidden fixed right-4 z-20 w-14 h-14 rounded-2xl bg-blue-600 hover:bg-blue-700 active:scale-95 text-white shadow-lg shadow-blue-600/30 flex items-center justify-center transition"
          style={{ bottom: 'calc(env(safe-area-inset-bottom) + 76px)' }}
        >
          <Plus className="w-7 h-7" />
        </button>
      )}
      {createSheetOpen && (
        <MobileCreateSheet
          lang={lang}
          onClose={() => setCreateSheetOpen(false)}
          onUploadFile={() => fileInputRef.current?.click()}
          onUploadFolder={() => folderInputRef.current?.click()}
          onNewFolder={() => setShowNewFolderModal(true)}
          onQuickFile={() => setShowQuickFileModal(true)}
          onImportUrl={() => setShowImportUrlModal(true)}
        />
      )}
      {!(isDriveView && (selectedFileIds.size + selectedFolderIds.size > 0 || mobileSelecting)) && (
        <MobileBottomNav
          lang={lang}
          activeSection={activeSection}
          onSelect={(sec) => { selectSection(sec); if (sec === 'my_drive') setCurrentFolderId(null); }}
          onMore={() => setMobileMenuOpen(true)}
        />
      )}

      <TransferTray
        uploads={uploadTasks}
        downloads={downloadTasks}
        lang={lang}
        offsetBottom={selectedFileIds.size + selectedFolderIds.size > 0}
        onCollapsedChange={setTrayCollapsed}
        onPause={id=>uploadersRef.current.get(id)?.pause()}
        onResume={id=>{const task=uploadTasks.find(t=>t.localId===id);if(task)runUploadTask(task);}}
        onReselect={reselectUpload}
        onCancelUpload={cancelUpload}
        onCancelDownload={id=>downloadControllers.current.get(id)?.abort()}
        onRetryDownload={runDownload}
        onCancelAll={()=>{
          for(const task of uploadTasks)if(!['completed','aborted'].includes(task.status))cancelUpload(task.localId);
          for(const ctrl of downloadControllers.current.values())ctrl.abort();
          setDownloadTasks(prev=>prev.map(t=>t.status==='error'?{...t,status:'aborted'}:t));
        }}
        onClearDone={()=>{
          for(const task of uploadTasks)if(['completed','aborted'].includes(task.status))uploadersRef.current.delete(task.localId);
          for(const task of downloadTasks)if(['completed','aborted'].includes(task.status))downloadRequests.current.delete(task.localId);
          setUploadTasks(prev=>prev.filter(t=>!['completed','aborted'].includes(t.status)));
          setDownloadTasks(prev=>prev.filter(t=>!['completed','aborted'].includes(t.status)));
        }}
      />

      {/* Toast Notification */}
      {toast && (
        <div
          role="status"
          className="fixed top-16 right-6 z-50 px-4 py-2.5 rounded-xl bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-medium shadow-lg max-sm:top-14 max-sm:right-auto max-sm:left-1/2 max-sm:-translate-x-1/2 max-sm:w-[90%] max-sm:max-w-xs max-sm:px-3.5 max-sm:py-2 max-sm:bg-slate-900/95 max-sm:dark:bg-slate-900/95 max-sm:dark:text-white max-sm:border max-sm:border-slate-700 max-sm:text-center max-sm:pointer-events-none"
        >
          {toast}
        </div>
      )}
    </div>
  );
}

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <DisCloudAppInner />
    </QueryClientProvider>
  );
}
