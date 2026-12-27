import React, { useState } from 'react';
import { ShieldCheck, Lock, Mail, User, ArrowRight, Globe, Moon, Sun } from 'lucide-react';
import { apiRequest, setAuthToken } from '../lib/api';
import { BrandLogo } from './BrandLogo';
import type { Language, UserProfile } from '../types/discloud';

interface AuthScreenProps {
  needsAdminSetup: boolean;
  allowRegistration: boolean;
  lang: Language;
  darkMode: boolean;
  onToggleLang: () => void;
  onToggleDark: () => void;
  onAuthenticated: (user: UserProfile, token: string) => void;
}

export const AuthScreen: React.FC<AuthScreenProps> = ({
  needsAdminSetup,
  allowRegistration,
  lang,
  darkMode,
  onToggleLang,
  onToggleDark,
  onAuthenticated,
}) => {
  const [mode, setMode] = useState<'setup' | 'login' | 'register'>(
    needsAdminSetup ? 'setup' : 'login'
  );
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [referralCode, setReferralCode] = useState(() => {
    try {
      return new URLSearchParams(window.location.search).get('ref')?.trim().toUpperCase() || '';
    } catch {
      return '';
    }
  });
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const isVi = lang === 'vi';

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (mode !== 'login' && password !== confirmPassword) {
      setError(isVi ? 'Mật khẩu xác nhận không khớp.' : 'Passwords do not match.');
      return;
    }
    if (password.length < 8) {
      setError(
        isVi
          ? 'Mật khẩu phải dài tối thiểu 8 ký tự.'
          : 'Password must be at least 8 characters.'
      );
      return;
    }

    setLoading(true);
    try {
      const endpoint =
        mode === 'setup'
          ? '/api/v1/auth/setup-admin'
          : mode === 'register'
          ? '/api/v1/auth/register'
          : '/api/v1/auth/login';

      const payload =
        mode === 'login'
          ? { email, password }
          : mode === 'register'
          ? { email, password, display_name: displayName, referral_code: referralCode.trim() || undefined }
          : { email, password, display_name: displayName || 'Administrator' };

      const res = await apiRequest<{ access_token: string; user: UserProfile }>(endpoint, {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      setAuthToken(res.access_token);
      onAuthenticated(res.user, res.access_token);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F8FAFC] dark:bg-slate-950 flex flex-col justify-between p-4 sm:p-8">
      <div className="flex items-center justify-between max-w-5xl w-full mx-auto">
        <BrandLogo
          size="lg"
          subtitle={isVi ? 'Lưu trữ đám mây tự quản lý' : 'Self-Hosted Cloud Drive'}
        />
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onToggleLang}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            <Globe className="w-3.5 h-3.5" />
            {isVi ? 'Tiếng Việt' : 'English'}
          </button>
          <button
            type="button"
            onClick={onToggleDark}
            aria-label={darkMode ? 'Switch to light mode' : 'Switch to dark mode'}
            className="p-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>
        </div>
      </div>

      <main className="w-full max-w-md mx-auto my-8">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-sm p-6 sm:p-8">
          <div className="mb-6">
            {mode === 'setup' ? (
              <>
                <div className="inline-flex items-center gap-1.5 text-xs font-medium text-blue-600 dark:text-blue-400 mb-2">
                  <ShieldCheck className="w-4 h-4" />
                  {isVi ? 'Khởi tạo hệ thống lần đầu' : 'First-run administrator setup'}
                </div>
                <h1 className="text-xl font-bold text-slate-900 dark:text-white">
                  {isVi ? 'Tạo tài khoản Quản trị viên' : 'Claim Administrator Account'}
                </h1>
                <p className="text-sm text-slate-500 dark:text-slate-400 mt-1.5">
                  {isVi
                    ? 'PuchCloud không dùng mật khẩu mặc định. Hãy thiết lập tài khoản admin đầu tiên để bắt đầu quản lý hệ thống lưu trữ.'
                    : 'PuchCloud does not use default credentials. Create the initial administrator account to secure your instance.'}
                </p>
              </>
            ) : mode === 'register' ? (
              <>
                <h1 className="text-xl font-bold text-slate-900 dark:text-white">
                  {isVi ? 'Đăng ký tài khoản PuchCloud' : 'Create PuchCloud Account'}
                </h1>
                <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
                  {isVi ? 'Lưu trữ, chia sẻ tệp và tạo liên kết trực tiếp.' : 'Store, stream, and share files securely.'}
                </p>
              </>
            ) : (
              <>
                <h1 className="text-xl font-bold text-slate-900 dark:text-white">
                  {isVi ? 'Đăng nhập vào PuchCloud' : 'Sign in to PuchCloud'}
                </h1>
                <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
                  {isVi ? 'Truy cập kho lưu trữ đám mây riêng của bạn.' : 'Access your self-hosted cloud storage.'}
                </p>
              </>
            )}
          </div>

          {error && (
            <div
              role="alert"
              className="mb-4 px-3.5 py-2.5 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 text-sm text-rose-700 dark:text-rose-300"
            >
              {error}
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            {mode !== 'login' && (
              <div>
                <label
                  htmlFor="auth-name"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                >
                  {isVi ? 'Tên hiển thị' : 'Display name'}
                </label>
                <div className="relative">
                  <User className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    id="auth-name"
                    type="text"
                    required
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    placeholder={isVi ? 'VD: Nguyễn Minh Anh' : 'e.g. Alex Chen'}
                    className="w-full pl-9 pr-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500"
                  />
                </div>
              </div>
            )}

            <div>
              <label
                htmlFor="auth-email"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
              >
                Email
              </label>
              <div className="relative">
                <Mail className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  id="auth-email"
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="admin@example.com"
                  className="w-full pl-9 pr-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500"
                />
              </div>
            </div>

            <div>
              <label
                htmlFor="auth-password"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
              >
                {isVi ? 'Mật khẩu (tối thiểu 8 ký tự)' : 'Password (min 8 characters)'}
              </label>
              <div className="relative">
                <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  id="auth-password"
                  type="password"
                  required
                  minLength={8}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  className="w-full pl-9 pr-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500"
                />
              </div>
            </div>

            {mode !== 'login' && (
              <div>
                <label
                  htmlFor="auth-confirm-password"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                >
                  {isVi ? 'Xác nhận mật khẩu' : 'Confirm password'}
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    id="auth-confirm-password"
                    type="password"
                    required
                    minLength={8}
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="••••••••"
                    className="w-full pl-9 pr-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500"
                  />
                </div>
              </div>
            )}

            {mode === 'register' && (
              <div>
                <label
                  htmlFor="auth-referral"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                >
                  {isVi ? 'Mã giới thiệu (tùy chọn)' : 'Referral code (optional)'}
                </label>
                <input
                  id="auth-referral"
                  type="text"
                  value={referralCode}
                  onChange={(e) => setReferralCode(e.target.value.toUpperCase())}
                  placeholder={isVi ? 'VD: AB12CD34EF' : 'e.g. AB12CD34EF'}
                  className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500"
                />
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-sm font-medium transition-colors"
            >
              {loading
                ? isVi
                  ? 'Đang xử lý...'
                  : 'Processing...'
                : mode === 'setup'
                ? isVi
                  ? 'Thiết lập Admin & Vào Drive'
                  : 'Create Admin & Enter Drive'
                : mode === 'register'
                ? isVi
                  ? 'Tạo tài khoản'
                  : 'Create Account'
                : isVi
                ? 'Đăng nhập'
                : 'Sign In'}
              <ArrowRight className="w-4 h-4" />
            </button>
          </form>

          {!needsAdminSetup && allowRegistration && (
            <div className="mt-5 pt-5 border-t border-slate-100 dark:border-slate-800 text-center text-sm text-slate-600 dark:text-slate-400">
              {mode === 'login' ? (
                <>
                  {isVi ? 'Chưa có tài khoản?' : "Don't have an account?"}{' '}
                  <button
                    type="button"
                    onClick={() => {
                      setMode('register');
                      setError(null);
                    }}
                    className="text-blue-600 dark:text-blue-400 font-medium hover:underline"
                  >
                    {isVi ? 'Đăng ký ngay' : 'Register'}
                  </button>
                </>
              ) : (
                <>
                  {isVi ? 'Đã có tài khoản?' : 'Already have an account?'}{' '}
                  <button
                    type="button"
                    onClick={() => {
                      setMode('login');
                      setError(null);
                    }}
                    className="text-blue-600 dark:text-blue-400 font-medium hover:underline"
                  >
                    {isVi ? 'Đăng nhập' : 'Sign in'}
                  </button>
                </>
              )}
            </div>
          )}
        </div>
      </main>

      <footer className="text-center text-xs text-slate-400 dark:text-slate-500">
        PuchCloud Self-Hosted Storage · AES-256-GCM · HTTP Range Streaming · REST API v1
      </footer>
    </div>
  );
};
