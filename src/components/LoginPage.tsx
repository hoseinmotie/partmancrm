import React, { useState } from 'react';
import { Lock, User, AlertCircle, Loader2, Eye, EyeOff, Phone, MapPin } from 'lucide-react';
import { PartManLogo } from './PartManLogo';
import { apiFetch, ApiError, setAuthTokens } from '../lib/api';
import { BUSINESS_INFO, type AuthUser } from '../../shared/types';

interface LoginPageProps {
  onLoginSuccess: (user: AuthUser) => void;
}

export const LoginPage: React.FC<LoginPageProps> = ({ onLoginSuccess }) => {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!username.trim() || !password) {
      setError('لطفاً نام کاربری و رمز عبور خود را وارد کنید.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await apiFetch<{
        user: AuthUser;
        session_token: string;
        csrf_token: string;
      }>('/api/auth/login', {
        method: 'POST',
        body: { username: username.trim(), password },
      });
      setAuthTokens(res.session_token, res.csrf_token);
      onLoginSuccess(res.user);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'ورود ناموفق بود. لطفاً مجدداً تلاش کنید.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F4F7F8] flex flex-col justify-center items-center p-4 sm:p-6">
      <div className="w-full max-w-4xl grid grid-cols-1 lg:grid-cols-12 bg-white border border-[#E2E8EC] rounded-2xl overflow-hidden">
        {/* Brand Side Panel */}
        <div className="lg:col-span-5 bg-[#075052] text-white p-7 sm:p-8 flex flex-col justify-between gap-8">
          <div className="space-y-6">
            <PartManLogo light />
            <div className="space-y-2.5">
              <h1 className="text-xl sm:text-2xl font-bold leading-snug text-balance">
                سامانه مدیریت تماس و ارتباط با همکاران خودرویی
              </h1>
              <p className="text-sm text-white/80 leading-relaxed">
                {BUSINESS_INFO.slogan} — صف تماس روزانه، پیگیری منظم تعمیرکاران و صافکاران و گزارش‌گیری لحظه‌ای فروش.
              </p>
            </div>
          </div>

          <div className="space-y-2.5 pt-5 border-t border-white/15 text-xs text-white/80">
            <div className="flex items-start gap-2">
              <MapPin className="w-4 h-4 shrink-0 mt-0.5 text-[#5EEAD4]" />
              <span>{BUSINESS_INFO.address}</span>
            </div>
            <div className="flex items-center gap-4 pt-1">
              <span className="flex items-center gap-1.5">
                <Phone className="w-3.5 h-3.5 text-[#5EEAD4]" />
                <span className="phone-ltr">{BUSINESS_INFO.landline}</span>
              </span>
              <span className="text-white/30">·</span>
              <span className="phone-ltr">{BUSINESS_INFO.mobile}</span>
            </div>
          </div>
        </div>

        {/* Login Form Side */}
        <div className="lg:col-span-7 p-7 sm:p-10 flex flex-col justify-center">
          <div className="max-w-sm w-full mx-auto space-y-6">
            <div>
              <h2 className="text-xl font-bold text-[#1F2937]">ورود به سامانه</h2>
              <p className="text-sm text-[#5B6B76] mt-1">
                نام کاربری و رمز عبور اختصاصی خود را وارد کنید.
              </p>
            </div>

            {error && (
              <div
                role="alert"
                className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-red-700 text-sm flex items-start gap-2.5"
              >
                <AlertCircle className="w-5 h-5 shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
            )}

            <form onSubmit={handleSubmit} className="space-y-4">
              <div>
                <label htmlFor="login-username" className="block text-xs font-semibold text-[#374151] mb-1.5">
                  نام کاربری
                </label>
                <div className="relative">
                  <User className="w-4 h-4 text-[#6B7280] absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    id="login-username"
                    type="text"
                    dir="ltr"
                    autoComplete="username"
                    autoFocus
                    required
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder="admin / sajjad"
                    className="w-full pr-10 pl-3.5 py-3 rounded-xl border border-[#D4DDE2] text-sm font-mono focus:outline-none focus:ring-2 focus:ring-[#075052] focus:border-[#075052] transition-colors"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="login-password" className="block text-xs font-semibold text-[#374151] mb-1.5">
                  رمز عبور
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-[#6B7280] absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    id="login-password"
                    type={showPassword ? 'text' : 'password'}
                    dir="ltr"
                    autoComplete="current-password"
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="w-full pr-10 pl-10 py-3 rounded-xl border border-[#D4DDE2] text-sm focus:outline-none focus:ring-2 focus:ring-[#075052] focus:border-[#075052] transition-colors"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    aria-label={showPassword ? 'مخفی کردن رمز عبور' : 'نمایش رمز عبور'}
                    className="absolute left-3 top-1/2 -translate-y-1/2 text-[#6B7280] hover:text-[#1F2937] p-1"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="w-full py-3.5 px-5 rounded-xl bg-[#075052] text-white font-semibold text-sm hover:bg-[#063f41] transition-colors flex items-center justify-center gap-2 disabled:opacity-60 mt-2"
              >
                {submitting ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>در حال بررسی اطلاعات...</span>
                  </>
                ) : (
                  <span>ورود به پنل کاربری</span>
                )}
              </button>
            </form>

            <div className="pt-4 border-t border-[#E2E8EC] text-xs text-[#5B6B76] flex items-center justify-between">
              <span>دسترسی اختصاصی پرسنل پارت‌من</span>
              <span className="tabular-nums">نسخه ۲.۰</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
