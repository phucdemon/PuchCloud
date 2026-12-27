export type Language = 'vi' | 'en';

export type NavSection =
  | 'my_drive'
  | 'recent'
  | 'starred'
  | 'shared_with_me'
  | 'share_links'
  | 'trash'
  | 'api_integrations'
  | 'settings'
  | 'admin_overview'
  | 'admin_users'
  | 'admin_storage'
  | 'admin_settings'
  | 'admin_logs';

export type FileCategory = 'all' | 'image' | 'video' | 'audio' | 'document' | 'archive' | 'other';

export interface UserProfile {
  id: string;
  email: string;
  display_name: string;
  role: 'admin' | 'user';
  quota_bytes: number;
  bandwidth_quota_bytes: number;
  /** Minutes of inactivity before this account is auto-signed-out; 0 = off. */
  idle_logout_minutes: number;
  referral_code?: string | null;
  referral_count?: number;
  vip_until?: string | null;
  is_vip?: boolean;
  bonus_quota_bytes?: number;
  bonus_pool_daily_requests?: number;
  bonus_share_links?: number;
}

export interface UserMetrics {
  storage_used_bytes: number;
  monthly_upload_bytes: number;
  monthly_download_bytes: number;
  monthly_bandwidth_bytes: number;
  total_file_accesses: number;
  active_provider: {
    id: string;
    name: string;
    provider_type: string;
    status: string;
    quota_bytes: number | null;
  } | null;
  shared_pool?: {
    daily_limit: number;
    used_today: number;
    remaining_today: number;
    pct_used: number;
  };
  personal_webhooks_count?: number;
}

export interface TagItem {
  id: string;
  name: string;
  color: string;
}

export interface FolderItem {
  id: string;
  owner_id: string;
  owner_name?: string;
  parent_folder_id: string | null;
  name: string;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
  is_starred: boolean;
  item_count?: number;
}

export interface FileItem {
  id: string;
  owner_id: string;
  owner_name?: string;
  owner_email?: string;
  parent_folder_id: string | null;
  original_filename: string;
  display_name: string;
  mime_type: string;
  size_bytes: number;
  sha256: string;
  storage_object_id: string;
  current_version_id: string | null;
  visibility: 'private' | 'public' | 'link_only';
  status: string;
  encryption_mode?: string;
  provider_id?: string;
  provider_name?: string;
  access_count: number;
  download_count: number;
  allowed_domains?: string;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
  is_starred: boolean;
  active_share_count?: number;
  category: Exclude<FileCategory, 'all'>;
  tags: TagItem[];
  preview_url: string;
  direct_url: string | null;
  signed_url: string;
  stream_url: string;
  download_url: string;
  thumbnail_url: string;
}

export interface FileVersionItem {
  id: string;
  file_id: string;
  version_number: number;
  size_bytes: number;
  sha256: string;
  mime_type: string;
  updated_by_name: string;
  note: string;
  created_at: string;
}

export interface ShareLinkItem {
  id: string;
  file_id: string;
  file_name: string;
  mime_type: string;
  size_bytes: number;
  creator_name: string;
  token: string;
  share_url: string;
  mode: 'link_key' | 'password' | 'none';
  has_password: boolean;
  has_key: boolean;
  expires_at: string | null;
  max_downloads: number | null;
  allow_view: boolean;
  allow_download: boolean;
  allow_edit: boolean;
  view_count: number;
  download_count: number;
  bytes_transferred: number;
  is_active: boolean;
  created_at: string;
}

export interface CreatedShareLink {
  id: string;
  file_id: string;
  token: string;
  mode: 'link_key' | 'password';
  share_url: string;
  link_only_url: string;
  access_key: string | null;
  has_password: boolean;
  has_key: boolean;
  expires_at: string | null;
  max_downloads: number | null;
  allow_view: boolean;
  allow_download: boolean;
  allow_edit: boolean;
  is_active: boolean;
  created_at: string;
}

export interface FilePermissionItem {
  id: string;
  permission: 'view' | 'edit';
  created_at: string;
  user_id: string;
  email: string;
  display_name: string;
}

export interface ApiKeyItem {
  id: string;
  name: string;
  key_prefix: string;
  scopes: string;
  ip_allowlist: string;
  rate_limit_per_min: number;
  expires_at: string | null;
  last_used_at: string | null;
  request_count: number;
  revoked_at: string | null;
  created_at: string;
}

export interface StorageProviderItem {
  id: string;
  name: string;
  provider_type: 'local' | 's3' | 'r2' | 'minio' | 'discloud_legacy';
  is_default: boolean;
  accept_uploads: boolean;
  quota_bytes: number | null;
  chunk_size_bytes: number;
  status: string;
  last_error: string | null;
  last_latency_ms: number | null;
  object_count: number;
  used_bytes: number;
  has_credentials: boolean;
  created_at: string;
  updated_at: string;
}

export interface UploadTask {
  localId: string;
  uploadId: string | null;
  file: File | null;
  filename: string;
  sizeBytes: number;
  parentFolderId: string | null;
  encrypt: boolean;
  visibility: 'private' | 'public' | 'link_only';
  status: 'queued' | 'uploading' | 'paused' | 'needs_file' | 'completed' | 'error' | 'aborted';
  progressPct: number;
  uploadedParts: number;
  totalParts: number;
  uploadedBytes: number;
  sentBytes?: number;
  confirmedIndices?: number[];
  sendingIndices?: number[];
  confirmingIndices?: number[];
  preparingIndices?: number[];
  transport?: "relay"|"direct-personal"|"direct-pool";
  stage?: 'preparing' | 'sending' | 'confirming' | 'retrying' | 'verifying' | 'confirmed';
  speedBps: number;
  etaSeconds: number;
  error?: string;
}

export interface DownloadTask {
  localId: string;
  filename: string;
  status: 'queued' | 'downloading' | 'completed' | 'error' | 'aborted';
  receivedBytes: number;
  totalBytes: number | null;
  speedBps: number;
  etaSeconds: number;
  error?: string;
}
export interface SavedUpload {
  id:string;
  filename:string;
  mime_type:string;
  parent_folder_id:string|null;
  total_size:number;
  chunk_size:number;
  total_parts:number;
  visibility:UploadTask['visibility'];
  encrypt_at_rest:number;
  transport:UploadTask['transport'];
  parts:Array<{part_index:number;size_bytes:number}>;
  expires_at:string;
}
