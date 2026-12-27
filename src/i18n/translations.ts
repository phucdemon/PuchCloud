import type { Language } from '../types/discloud';

export const TRANSLATIONS: Record<Language, Record<string, string>> = {
  vi: {
    brandSubtitle: 'Lưu trữ đám mây',
    uploadFile: 'Tải tệp lên',
    uploadFolder: 'Tải thư mục',
    myDrive: 'Drive của tôi',
    recent: 'Gần đây',
    starred: 'Có gắn sao',
    sharedWithMe: 'Được chia sẻ với tôi',
    shareLinks: 'Liên kết chia sẻ',
    trash: 'Thùng rác',
    apiIntegrations: 'API & tích hợp',
    settings: 'Cài đặt',
    adminSection: 'Quản trị hệ thống',
    adminOverview: 'Tổng quan hệ thống',
    adminUsers: 'Quản lý người dùng',
    adminStorage: 'Quản lý lưu trữ',
    adminSettings: 'Cài đặt hệ thống',
    adminLogs: 'Nhật ký hệ thống',
    storageUsed: 'Dung lượng đã dùng',
    monthlyBandwidth: 'Băng thông tháng này',
    fileAccesses: 'Lượt truy xuất tệp',
    storageProvider: 'Lưu trữ',
    searchPlaceholder: 'Tìm trong Drive (/)',
    all: 'Tất cả',
    image: 'Hình ảnh',
    video: 'Video',
    audio: 'Âm thanh',
    document: 'Tài liệu',
    archive: 'Tệp nén',
    other: 'Khác',
    quickFile: 'Tạo tệp nhanh',
    newFolder: 'Thư mục mới',
    sortBy: 'Sắp xếp:',
    sortName: 'Tên',
    sortType: 'Loại',
    sortSize: 'Kích thước',
    sortUpdated: 'Cập nhật',
    foldersHeading: 'THƯ MỤC',
    filesHeading: 'TỆP',
    open: 'Mở',
    openInBrowser: 'Mở trực tiếp trên trình duyệt',
    download: 'Tải xuống',
    share: 'Chia sẻ',
    copyShareLink: 'Sao chép liên kết chia sẻ',
    copyDirectUrl: 'Sao chép URL trực tiếp',
    rename: 'Đổi tên',
    makeCopy: 'Tạo bản sao',
    versionHistory: 'Lịch sử phiên bản',
    tags: 'Nhãn',
    move: 'Di chuyển',
    star: 'Gắn sao',
    unstar: 'Bỏ gắn sao',
    info: 'Thông tin',
    moveToTrash: 'Chuyển vào thùng rác',
    restore: 'Khôi phục',
    deleteForever: 'Xóa vĩnh viễn',
    emptyTrash: 'Dọn sạch thùng rác',
    selectedCount: 'Đã chọn',
    items: 'mục',
    deselect: 'Bỏ chọn',
    signOut: 'Đăng xuất',
    undefinedQuota: 'Chưa xác định',
    noData: 'Chưa có dữ liệu',
    emptyDriveTitle: 'Thư mục này đang trống',
    emptyDriveDesc: 'Kéo thả tệp hoặc thư mục từ máy tính vào đây, hoặc nhấn nút Tải tệp lên để bắt đầu mã hóa và lưu trữ.',
    emptyTrashTitle: 'Thùng rác đang trống',
    emptyTrashDesc: 'Các tệp bị xóa sẽ được lưu tạm tại đây trước khi tự động xóa vĩnh viễn.',
  },
  en: {
    brandSubtitle: 'Cloud Storage',
    uploadFile: 'Upload files',
    uploadFolder: 'Upload folder',
    myDrive: 'My Drive',
    recent: 'Recent',
    starred: 'Starred',
    sharedWithMe: 'Shared with me',
    shareLinks: 'Share links',
    trash: 'Trash',
    apiIntegrations: 'API & Integrations',
    settings: 'Settings',
    adminSection: 'Administration',
    adminOverview: 'System Overview',
    adminUsers: 'User Management',
    adminStorage: 'Storage Providers',
    adminSettings: 'System Settings',
    adminLogs: 'System Logs',
    storageUsed: 'Storage used',
    monthlyBandwidth: 'Monthly bandwidth',
    fileAccesses: 'File accesses',
    storageProvider: 'Storage',
    searchPlaceholder: 'Search in Drive (/)',
    all: 'All',
    image: 'Images',
    video: 'Video',
    audio: 'Audio',
    document: 'Documents',
    archive: 'Archives',
    other: 'Other',
    quickFile: 'New text file',
    newFolder: 'New folder',
    sortBy: 'Sort:',
    sortName: 'Name',
    sortType: 'Type',
    sortSize: 'Size',
    sortUpdated: 'Updated',
    foldersHeading: 'FOLDERS',
    filesHeading: 'FILES',
    open: 'Open',
    openInBrowser: 'Open directly in browser',
    download: 'Download',
    share: 'Share',
    copyShareLink: 'Copy share link',
    copyDirectUrl: 'Copy direct URL',
    rename: 'Rename',
    makeCopy: 'Make a copy',
    versionHistory: 'Version history',
    tags: 'Tags',
    move: 'Move',
    star: 'Star',
    unstar: 'Remove star',
    info: 'Details',
    moveToTrash: 'Move to trash',
    restore: 'Restore',
    deleteForever: 'Delete forever',
    emptyTrash: 'Empty trash',
    selectedCount: 'Selected',
    items: 'items',
    deselect: 'Clear',
    signOut: 'Sign out',
    undefinedQuota: 'Unspecified',
    noData: 'No data yet',
    emptyDriveTitle: 'This folder is empty',
    emptyDriveDesc: 'Drag and drop files or folders from your computer here, or click Upload files to start encrypting and storing.',
    emptyTrashTitle: 'Trash is empty',
    emptyTrashDesc: 'Deleted files stay here before being automatically purged.',
  },
};

export function t(lang: Language, key: string): string {
  return TRANSLATIONS[lang]?.[key] ?? TRANSLATIONS.vi[key] ?? key;
}

export function formatBytes(bytes: number | null | undefined, lang: Language = 'vi'): string {
  if (bytes === null || bytes === undefined || !Number.isFinite(bytes)) {
    return t(lang, 'undefinedQuota');
  }
  if (bytes === 0) return '0 B';
  const units = ['B', 'KiB', 'MiB', 'GiB', 'TiB'];
  const i = Math.min(units.length - 1, Math.floor(Math.log(Math.abs(bytes)) / Math.log(1024)));
  const val = bytes / 1024 ** i;
  const formatted = i === 0 || val >= 100 ? val.toFixed(0) : val < 10 ? val.toFixed(2) : val.toFixed(1);
  return `${formatted} ${units[i]}`;
}

export function formatSpeed(bps: number): string {
  if (!Number.isFinite(bps) || bps <= 0) return '0 KB/s';
  if (bps >= 1024 * 1024) return `${(bps / (1024 * 1024)).toFixed(2)} MB/s`;
  return `${(bps / 1024).toFixed(0)} KB/s`;
}

export function formatEta(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '--';
  if (seconds < 60) return `${Math.ceil(seconds)}s`;
  const m = Math.floor(seconds / 60);
  const s = Math.ceil(seconds % 60);
  return `${m}m ${s}s`;
}

export function formatDateTime(iso: string | null | undefined, lang: Language = 'vi'): string {
  if (!iso) return '—';
  try {
    return new Intl.DateTimeFormat(lang === 'vi' ? 'vi-VN' : 'en-US', {
      year: 'numeric',
      month: 'short',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

export function formatUploadDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return String(iso);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(date.getDate())}/${pad(date.getMonth() + 1)}/${date.getFullYear()} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

