import React, { useCallback, useEffect, useState } from 'react';
import {
  UserPlus,
  KeyRound,
  HardDrive,
  Download,
  Upload,
  ShieldCheck,
  Activity,
  Settings,
  Loader2,
  AlertCircle,
  CheckCircle2,
  RefreshCw,
} from 'lucide-react';
import { apiDownloadFile, apiFetch, ApiError } from '../lib/api';
import type { AuditLogEntry, AuthUser, BackupEntry, UserRole } from '../../shared/types';
import { formatUtcToTehranJalaliDateTime, toPersianDigits } from '../../shared/jalali';

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${toPersianDigits(bytes)} بایت`;
  if (bytes < 1024 * 1024) return `${toPersianDigits((bytes / 1024).toFixed(1))} کیلوبایت`;
  return `${toPersianDigits((bytes / (1024 * 1024)).toFixed(2))} مگابایت`;
}

// ===========================================================================
// 1. USERS MANAGEMENT VIEW (§10)
// ===========================================================================
export const UsersManagementView: React.FC<{ currentUser: AuthUser }> = ({ currentUser }) => {
  const [users, setUsers] = useState<AuthUser[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Create user form
  const [fullName, setFullName] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState<UserRole>('sales_agent');
  const [creating, setCreating] = useState(false);

  // Reset password modal
  const [resetTarget, setResetTarget] = useState<AuthUser | null>(null);
  const [newPassword, setNewPassword] = useState('');
  const [resetting, setResetting] = useState(false);

  const loadUsers = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch<{ users: AuthUser[] }>('/api/admin/users');
      setUsers(res.users);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'خطا در دریافت لیست کاربران.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadUsers();
  }, [loadUsers]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setCreating(true);
    try {
      await apiFetch('/api/admin/users', {
        method: 'POST',
        body: { full_name: fullName, username, password, role },
      });
      setFullName('');
      setUsername('');
      setPassword('');
      setNotice('حساب کاربری جدید با موفقیت ایجاد شد.');
      loadUsers();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'ایجاد کاربر ناموفق بود.');
    } finally {
      setCreating(false);
    }
  };

  const handleToggleActive = async (u: AuthUser) => {
    setError(null);
    setNotice(null);
    try {
      await apiFetch(`/api/admin/users/${u.id}`, {
        method: 'PATCH',
        body: { is_active: !u.is_active },
      });
      setNotice(`وضعیت حساب ${u.full_name} به‌روزرسانی شد.`);
      loadUsers();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'تغییر وضعیت کاربر ناموفق بود.');
    }
  };

  const handleResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resetTarget) return;
    setResetting(true);
    setError(null);
    try {
      const res = await apiFetch<{ message: string }>(`/api/admin/users/${resetTarget.id}/reset-password`, {
        method: 'POST',
        body: { new_password: newPassword },
      });
      setResetTarget(null);
      setNewPassword('');
      setNotice(res.message);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'بازنشانی رمز عبور ناموفق بود.');
    } finally {
      setResetting(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="bg-white border border-[#E2E8EC] rounded-2xl p-5">
        <h1 className="text-lg font-bold text-[#1F2937]">مدیریت کاربران سامانه</h1>
        <p className="text-xs text-[#5B6B76] mt-1">
          امکان افزودن کارشناس فروش جدید، غیرفعال‌سازی حساب‌ها و بازنشانی امن رمز عبور با ابطال نشست‌های قبلی.
        </p>
      </div>

      {error && (
        <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-red-700 text-sm flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}
      {notice && (
        <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-sm flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{notice}</span>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Users List */}
        <div className="lg:col-span-7 bg-white border border-[#E2E8EC] rounded-2xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-[#E2E8EC] text-sm font-bold text-[#1F2937]">
            حساب‌های کاربری ({toPersianDigits(users.length)})
          </div>
          {loading ? (
            <div className="p-8 text-center text-xs text-[#5B6B76]">در حال بارگذاری...</div>
          ) : (
            <div className="divide-y divide-[#EEF2F4]">
              {users.map((u) => (
                <div key={u.id} className="p-4 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="font-bold text-sm text-[#1F2937] flex items-center gap-2">
                      <span>{u.full_name}</span>
                      <span className="text-xs font-mono text-[#5B6B76]">({u.username})</span>
                    </div>
                    <div className="text-xs text-[#5B6B76] mt-0.5 flex items-center gap-2">
                      <span>{u.role === 'admin' ? 'مدیر مجموعه (Administrator)' : 'کارشناس فروش (Sales Agent)'}</span>
                      <span>·</span>
                      <span className={u.is_active ? 'text-[#16A34A] font-semibold' : 'text-red-600 font-semibold'}>
                        {u.is_active ? 'فعال' : 'غیرفعال'}
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setResetTarget(u);
                        setNewPassword('');
                      }}
                      className="px-3 py-1.5 rounded-lg border border-[#D4DDE2] text-xs font-semibold text-[#1F2937] hover:bg-[#F4F7F8] inline-flex items-center gap-1"
                    >
                      <KeyRound className="w-3.5 h-3.5" />
                      <span>تغییر رمز</span>
                    </button>
                    {u.id !== currentUser.id && (
                      <button
                        type="button"
                        onClick={() => handleToggleActive(u)}
                        className={`px-3 py-1.5 rounded-lg border text-xs font-semibold ${
                          u.is_active
                            ? 'border-red-200 text-red-700 hover:bg-red-50'
                            : 'border-emerald-200 text-emerald-700 hover:bg-emerald-50'
                        }`}
                      >
                        {u.is_active ? 'غیرفعال‌سازی' : 'فعال‌سازی'}
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Add User Form */}
        <form
          onSubmit={handleCreate}
          className="lg:col-span-5 bg-white border border-[#E2E8EC] rounded-2xl p-5 space-y-4 h-fit"
        >
          <div className="flex items-center gap-2 text-sm font-bold text-[#1F2937]">
            <UserPlus className="w-4 h-4 text-[#075052]" />
            <span>افزودن کاربر جدید</span>
          </div>

          <div>
            <label className="block text-xs font-semibold text-[#374151] mb-1">نام و نام خانوادگی</label>
            <input
              type="text"
              required
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-xl border border-[#D4DDE2] text-sm"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-[#374151] mb-1">نام کاربری (انگلیسی)</label>
            <input
              type="text"
              required
              dir="ltr"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-xl border border-[#D4DDE2] text-sm font-mono"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-[#374151] mb-1">رمز عبور اولیه</label>
            <input
              type="password"
              required
              dir="ltr"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="حداقل ۸ کاراکتر (حرف + عدد)"
              className="w-full px-3.5 py-2.5 rounded-xl border border-[#D4DDE2] text-sm"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-[#374151] mb-1">نقش کاربری</label>
            <select
              value={role}
              onChange={(e) => setRole(e.target.value as UserRole)}
              className="w-full px-3.5 py-2.5 rounded-xl border border-[#D4DDE2] text-sm bg-white"
            >
              <option value="sales_agent">کارشناس فروش (Sales Agent)</option>
              <option value="admin">مدیر مجموعه (Administrator)</option>
            </select>
          </div>

          <button
            type="submit"
            disabled={creating}
            className="w-full py-2.5 rounded-xl bg-[#075052] text-white text-sm font-semibold hover:bg-[#063f41] disabled:opacity-60"
          >
            {creating ? 'در حال ایجاد...' : 'ایجاد حساب کاربری'}
          </button>
        </form>
      </div>

      {/* Reset Password Modal */}
      {resetTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/45 flex items-center justify-center p-4">
          <form
            onSubmit={handleResetPassword}
            className="bg-white border border-[#E2E8EC] rounded-2xl w-full max-w-sm p-6 space-y-4"
          >
            <h3 className="text-base font-bold text-[#1F2937]">
              بازنشانی رمز عبور «{resetTarget.full_name}»
            </h3>
            <p className="text-xs text-[#5B6B76]">
              پس از تغییر رمز، تمام نشست‌های فعال قبلی این کاربر به‌طور خودکار باطل می‌شوند.
            </p>
            <input
              type="password"
              required
              dir="ltr"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              placeholder="رمز عبور جدید (حداقل ۸ کاراکتر)"
              className="w-full px-3.5 py-2.5 rounded-xl border border-[#D4DDE2] text-sm"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setResetTarget(null)}
                className="px-4 py-2 rounded-xl border border-[#D4DDE2] text-xs font-medium"
              >
                انصراف
              </button>
              <button
                type="submit"
                disabled={resetting}
                className="px-4 py-2 rounded-xl bg-[#075052] text-white text-xs font-semibold"
              >
                {resetting ? 'در حال تغییر...' : 'ثبت رمز جدید'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};

// ===========================================================================
// 2. BACKUPS & CONTROLLED RESTORE VIEW (§42)
// ===========================================================================
export const BackupsView: React.FC = () => {
  const [data, setData] = useState<{
    last_backup_at: string;
    last_backup_status: string;
    retention_days: number;
    scheduled_cron_active: boolean;
    backups: BackupEntry[];
  } | null>(null);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Controlled restore state
  const [restorePayload, setRestorePayload] = useState<Record<string, unknown> | null>(null);
  const [restoreFileName, setRestoreFileName] = useState<string>('');
  const [restoreConfirm, setRestoreConfirm] = useState(false);
  const [restoring, setRestoring] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch<typeof data>('/api/admin/backups');
      setData(res);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'خطا در دریافت لیست بکاپ‌ها.');
    } finally {
      setLoading(false);
    }
  }, []);

  const [releases, setReleases] = useState<
    Array<{ filename: string; label: string; description: string; size_bytes: number }>
  >([]);

  useEffect(() => {
    load();
    apiFetch<{
      items: Array<{ filename: string; label: string; description: string; size_bytes: number }>;
    }>('/api/admin/releases')
      .then((r) => setReleases(r.items || []))
      .catch(() => setReleases([]));
  }, [load]);

  const handleCreateBackup = async () => {
    setCreating(true);
    setError(null);
    setNotice(null);
    try {
      await apiFetch('/api/admin/backups', { method: 'POST' });
      setNotice('نسخه پشتیبان کامل (پایگاه داده + JSON Snapshot) با موفقیت تهیه شد.');
      load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'خطا در تهیه نسخه پشتیبان.');
    } finally {
      setCreating(false);
    }
  };

  const handleFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    setError(null);
    setRestorePayload(null);
    setRestoreFileName('');
    setRestoreConfirm(false);
    if (!file) return;
    if (!file.name.endsWith('.json')) {
      setError('برای بازیابی از طریق مرورگر، فایل Snapshot با فرمت JSON (نسخه ۲.۰) انتخاب کنید.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result));
        if (parsed?.schema_version !== '2.0.0') {
          setError('نسخه فایل بکاپ با PartMan CRM V2.0 سازگار نیست.');
          return;
        }
        setRestorePayload(parsed);
        setRestoreFileName(file.name);
      } catch {
        setError('فایل JSON انتخاب‌شده معتبر نیست.');
      }
    };
    reader.readAsText(file);
  };

  const handleRestore = async () => {
    if (!restorePayload || !restoreConfirm) return;
    setRestoring(true);
    setError(null);
    setNotice(null);
    try {
      const res = await apiFetch<{
        contacts_restored: number;
        calls_restored: number;
        safety_backup: string;
      }>('/api/admin/backups/restore', {
        method: 'POST',
        body: { confirm: true, snapshot: restorePayload },
      });
      setNotice(
        `بازیابی با موفقیت انجام شد (${toPersianDigits(res.contacts_restored)} مخاطب و ${toPersianDigits(res.calls_restored)} تماس). بکاپ ایمنی پیش از بازیابی: ${res.safety_backup}`,
      );
      setRestorePayload(null);
      setRestoreFileName('');
      setRestoreConfirm(false);
      load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'بازیابی بکاپ با خطا مواجه شد.');
    } finally {
      setRestoring(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="bg-white border border-[#E2E8EC] rounded-2xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-lg font-bold text-[#1F2937]">پشتیبان‌گیری و بازیابی پایگاه داده</h1>
          <p className="text-xs text-[#5B6B76] mt-1">
            تمام بکاپ‌ها در مسیر خصوصی خارج از پوشه وب نگهداری می‌شوند.
            {data?.last_backup_at
              ? ` آخرین بکاپ موفق: ${formatUtcToTehranJalaliDateTime(data.last_backup_at).full}`
              : ' هنوز نسخه پشتیبانی تهیه نشده است.'}
          </p>
        </div>

        <button
          type="button"
          disabled={creating}
          onClick={handleCreateBackup}
          className="px-4 py-2.5 rounded-xl bg-[#075052] text-white text-xs font-semibold hover:bg-[#063f41] inline-flex items-center gap-2 disabled:opacity-60"
        >
          {creating ? <Loader2 className="w-4 h-4 animate-spin" /> : <HardDrive className="w-4 h-4" />}
          <span>تهیه بکاپ دستی فوری</span>
        </button>
      </div>

      {data && !data.scheduled_cron_active && (
        <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs leading-relaxed">
          توجه: زمان‌بندی خودکار بکاپ روزانه (Windows Task Scheduler یا Linux Cron) در سطح سیستم‌عامل هنوز تنظیم نشده است؛ برای راهنمای فعال‌سازی به فایل <code>BACKUP-RESTORE.md</code> مراجعه کنید.
        </div>
      )}

      {error && (
        <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-red-700 text-sm">{error}</div>
      )}
      {notice && (
        <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-sm">
          {notice}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-7 bg-white border border-[#E2E8EC] rounded-2xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-[#E2E8EC] flex items-center justify-between text-sm font-bold">
            <span>فایل‌های پشتیبان موجود</span>
            <span className="text-xs font-normal text-[#5B6B76]">
              نگهداری: {toPersianDigits(data?.retention_days ?? 30)} روز
            </span>
          </div>
          {loading ? (
            <div className="p-8 text-center text-xs text-[#5B6B76]">در حال بررسی فایل‌ها...</div>
          ) : !data || data.backups.length === 0 ? (
            <div className="p-8 text-center text-xs text-[#5B6B76]">
              هنوز فایل پشتیبانی ذخیره نشده است. روی دکمه «تهیه بکاپ دستی فوری» کلیک کنید.
            </div>
          ) : (
            <div className="divide-y divide-[#EEF2F4]">
              {data.backups.map((b) => (
                <div key={b.filename} className="px-4 py-3 flex items-center justify-between gap-3 text-xs">
                  <div className="min-w-0">
                    <div className="font-mono font-semibold text-[#1F2937] truncate" dir="ltr">
                      {b.filename}
                    </div>
                    <div className="text-[#5B6B76] mt-0.5 tabular-nums">
                      {formatUtcToTehranJalaliDateTime(b.created_at).full} · {formatBytes(b.size_bytes)}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => apiDownloadFile(`/api/admin/backups/${b.filename}/download`, b.filename)}
                    className="px-3 py-1.5 rounded-lg border border-[#D4DDE2] text-xs font-semibold text-[#075052] hover:bg-[#F4F7F8] inline-flex items-center gap-1 shrink-0"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>دانلود</span>
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Controlled Restore Panel */}
        <div className="lg:col-span-5 bg-white border border-[#E2E8EC] rounded-2xl p-5 space-y-4 h-fit">
          <div className="flex items-center gap-2 text-sm font-bold text-[#1F2937]">
            <Upload className="w-4 h-4 text-[#075052]" />
            <span>بازیابی کنترل‌شده از Snapshot JSON</span>
          </div>
          <p className="text-xs text-[#5B6B76] leading-relaxed">
            پیش از اعمال بازیابی، سامانه به‌صورت خودکار یک نسخه پشتیبان ایمنی از وضعیت فعلی ذخیره می‌کند، سپس ساختار و نسخه فایل را بررسی کرده و پس از تأیید نهایی شما داده‌ها را بازیابی می‌نماید.
          </p>

          <input
            type="file"
            accept=".json,application/json"
            onChange={handleFileSelect}
            className="block w-full text-xs text-[#5B6B76] file:ml-3 file:py-2 file:px-3.5 file:rounded-lg file:border-0 file:text-xs file:font-semibold file:bg-[#075052]/10 file:text-[#075052] hover:file:bg-[#075052]/15"
          />

          {restorePayload && (
            <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 space-y-3 text-xs">
              <div className="font-semibold text-amber-900">
                فایل معتبر شناسایی شد: <span dir="ltr">{restoreFileName}</span>
              </div>
              <label className="flex items-start gap-2 text-amber-900 cursor-pointer">
                <input
                  type="checkbox"
                  checked={restoreConfirm}
                  onChange={(e) => setRestoreConfirm(e.target.checked)}
                  className="mt-0.5"
                />
                <span>
                  تأیید می‌کنم که داده‌های مخاطبان و سوابق تماس فعلی با اطلاعات این فایل بکاپ جایگزین شوند.
                </span>
              </label>
              <button
                type="button"
                disabled={!restoreConfirm || restoring}
                onClick={handleRestore}
                className="w-full py-2.5 rounded-xl bg-amber-600 text-white font-semibold hover:bg-amber-700 disabled:opacity-50"
              >
                {restoring ? 'در حال تهیه بکاپ ایمنی و بازیابی...' : 'اجرای بازیابی کنترل‌شده'}
              </button>
            </div>
          )}
        </div>
      </div>

      {releases.length > 0 && (
        <div className="bg-white border border-[#E2E8EC] rounded-2xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-[#E2E8EC] flex items-center justify-between">
            <div>
              <h2 className="text-sm font-bold text-[#1F2937]">بسته‌های استقرار PHP Shared Hosting و Windows XAMPP</h2>
              <p className="text-xs text-[#5B6B76] mt-0.5">
                فایل‌های آرشیو ZIP قابل آپلود مستقیم در cPanel / DirectAdmin یا استقرار روی XAMPP (دسترسی صرفاً مدیریتی)
              </p>
            </div>
          </div>
          <div className="divide-y divide-[#EEF2F4]">
            {releases.map((rel) => (
              <div key={rel.filename} className="px-5 py-3.5 flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-sm font-semibold text-[#1F2937]">{rel.label}</div>
                  <div className="text-xs text-[#5B6B76] mt-0.5">{rel.description}</div>
                  <div className="text-[11px] font-mono text-[#5B6B76] mt-1" dir="ltr">
                    {rel.filename} · {formatBytes(rel.size_bytes)}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => apiDownloadFile(`/api/admin/releases/${rel.filename}`, rel.filename)}
                  className="px-4 py-2 rounded-xl bg-[#075052] text-white text-xs font-semibold hover:bg-[#063f41] inline-flex items-center gap-1.5 shrink-0"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>دانلود ZIP</span>
                </button>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};

// ===========================================================================
// 3. AUDIT LOGS VIEW (§39)
// ===========================================================================
export const AuditLogsView: React.FC = () => {
  const [logs, setLogs] = useState<AuditLogEntry[]>([]);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch<{ items: AuditLogEntry[] }>('/api/admin/audit-logs?limit=150');
      setLogs(res.items);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  return (
    <div className="space-y-4">
      <div className="bg-white border border-[#E2E8EC] rounded-2xl p-5 flex items-center justify-between">
        <div>
          <h1 className="text-lg font-bold text-[#1F2937]">گزارش امنیتی و رخدادهای مدیریتی (Audit Log)</h1>
          <p className="text-xs text-[#5B6B76] mt-0.5">
            ثبت غیرقابل‌حذف ورودها، تغییرات کاربران، خروجی‌ها، بکاپ‌ها و اصلاحات مدیریتی بدون ثبت رمز یا توکن
          </p>
        </div>
        <button
          type="button"
          onClick={load}
          className="px-3.5 py-2 rounded-xl border border-[#D4DDE2] text-xs font-semibold inline-flex items-center gap-1.5"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          <span>تازه‌سازی</span>
        </button>
      </div>

      <div className="bg-white border border-[#E2E8EC] rounded-2xl overflow-hidden">
        {loading ? (
          <div className="p-10 text-center text-xs text-[#5B6B76]">در حال بارگذاری رخدادها...</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-right text-xs border-collapse">
              <thead>
                <tr className="bg-[#F8FAFB] border-b border-[#E2E8EC] text-[#5B6B76]">
                  <th className="py-3 px-4 font-semibold">زمان (تهران)</th>
                  <th className="py-3 px-4 font-semibold">عامل</th>
                  <th className="py-3 px-4 font-semibold">عملیات</th>
                  <th className="py-3 px-4 font-semibold">نتیجه</th>
                  <th className="py-3 px-4 font-semibold">شرح رخداد</th>
                  <th className="py-3 px-4 font-semibold">IP</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EEF2F4]">
                {logs.map((l) => (
                  <tr key={l.id} className="hover:bg-[#F8FAFB]">
                    <td className="py-2.5 px-4 tabular-nums whitespace-nowrap">
                      {formatUtcToTehranJalaliDateTime(l.created_at).full}
                    </td>
                    <td className="py-2.5 px-4 font-semibold text-[#1F2937] whitespace-nowrap">
                      {l.actor_name || 'سیستم'}
                    </td>
                    <td className="py-2.5 px-4 font-mono text-[#075052]" dir="ltr">
                      {l.action}
                    </td>
                    <td className="py-2.5 px-4 font-semibold">
                      <span
                        className={
                          l.result === 'success'
                            ? 'text-[#16A34A]'
                            : l.result === 'denied'
                              ? 'text-amber-700'
                              : 'text-red-600'
                        }
                      >
                        {l.result === 'success' ? 'موفق' : l.result === 'denied' ? 'رد دسترسی' : 'ناموفق'}
                      </span>
                    </td>
                    <td className="py-2.5 px-4 text-[#374151]">{l.details || '—'}</td>
                    <td className="py-2.5 px-4 font-mono text-[#5B6B76]" dir="ltr">
                      {l.ip_address || '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};

// ===========================================================================
// 4. ADMIN SYSTEM HEALTH VIEW (§40)
// ===========================================================================
export const SystemHealthView: React.FC = () => {
  const [health, setHealth] = useState<{
    status: string;
    tehran_jalali_date: string;
    database: { engine: string; integrity: string; size_bytes: number };
    storage: { writable: boolean; backups_count: number; last_backup_at: string };
    security: {
      setup_locked: boolean;
      csrf_protection: boolean;
      rate_limiting: boolean;
      idempotency_guard: boolean;
    };
    counts: { users: number; contacts: number; call_logs: number; active_sessions: number };
  } | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch<typeof health>('/api/admin/health');
      setHealth(res);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  return (
    <div className="space-y-4">
      <div className="bg-white border border-[#E2E8EC] rounded-2xl p-5 flex items-center justify-between">
        <div>
          <h1 className="text-lg font-bold text-[#1F2937]">وضعیت سلامت و امنیت سامانه</h1>
          <p className="text-xs text-[#5B6B76] mt-0.5">
            اطلاعات تشخیصی کامل صرفاً برای مدیر نمایش داده می‌شود؛ مسیر عمومی <code>GET /api/health</code> پاسخ حداقلی برمی‌گرداند.
          </p>
        </div>
        <button
          type="button"
          onClick={load}
          className="px-3.5 py-2 rounded-xl border border-[#D4DDE2] text-xs font-semibold inline-flex items-center gap-1.5"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          <span>بررسی مجدد</span>
        </button>
      </div>

      {loading || !health ? (
        <div className="bg-white border border-[#E2E8EC] rounded-2xl p-10 text-center text-xs text-[#5B6B76]">
          در حال بررسی سلامت زیرساخت...
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="bg-white border border-[#E2E8EC] rounded-2xl p-5 space-y-3">
            <div className="flex items-center gap-2 text-sm font-bold text-[#1F2937]">
              <Activity className="w-4 h-4 text-[#075052]" />
              <span>پایگاه داده و ذخیره‌سازی</span>
            </div>
            <div className="divide-y divide-[#EEF2F4] text-xs">
              <Row label="وضعیت کلی" value={health.status === 'healthy' ? 'سالم و عملیاتی' : 'نیاز به بررسی'} ok={health.status === 'healthy'} />
              <Row label="موتور پایگاه داده" value={health.database.engine} ok />
              <Row label="یکپارچگی (PRAGMA integrity_check)" value={health.database.integrity} ok={health.database.integrity === 'ok'} />
              <Row label="حجم فایل پایگاه داده" value={formatBytes(health.database.size_bytes)} ok />
              <Row label="مجوز نوشتن Storage / Backup" value={health.storage.writable ? 'قابل نوشتن' : 'خطا'} ok={health.storage.writable} />
              <Row label="تعداد فایل‌های بکاپ" value={`${toPersianDigits(health.storage.backups_count)} فایل`} ok />
            </div>
          </div>

          <div className="bg-white border border-[#E2E8EC] rounded-2xl p-5 space-y-3">
            <div className="flex items-center gap-2 text-sm font-bold text-[#1F2937]">
              <ShieldCheck className="w-4 h-4 text-[#075052]" />
              <span>کنترل‌های امنیتی و آمار رکوردها</span>
            </div>
            <div className="divide-y divide-[#EEF2F4] text-xs">
              <Row label="قفل بودن نصب‌کننده اولیه" value={health.security.setup_locked ? 'قفل‌شده' : 'باز'} ok={health.security.setup_locked} />
              <Row label="حفاظت CSRF و SameSite Session" value="فعال" ok={health.security.csrf_protection} />
              <Row label="محدودیت نرخ درخواست (Rate Limit)" value="فعال" ok={health.security.rate_limiting} />
              <Row label="محافظت Idempotency سه‌لایه" value="فعال" ok={health.security.idempotency_guard} />
              <Row
                label="آمار رکوردها"
                value={`${toPersianDigits(health.counts.users)} کاربر · ${toPersianDigits(health.counts.contacts)} مخاطب · ${toPersianDigits(health.counts.call_logs)} تماس`}
                ok
              />
              <Row label="نشست‌های فعال فعلی" value={`${toPersianDigits(health.counts.active_sessions)} نشست`} ok />
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

const Row: React.FC<{ label: string; value: string; ok: boolean }> = ({ label, value, ok }) => (
  <div className="py-2.5 flex items-center justify-between gap-2">
    <span className="text-[#5B6B76]">{label}</span>
    <span className={`font-semibold tabular-nums ${ok ? 'text-[#1F2937]' : 'text-red-600'}`}>
      {value}
    </span>
  </div>
);

// ===========================================================================
// 5. ADMIN SETTINGS VIEW (§9, §10)
// ===========================================================================
export const SettingsView: React.FC = () => {
  const [settings, setSettings] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    apiFetch<{ settings: Record<string, string> }>('/api/admin/settings')
      .then((res) => setSettings(res.settings))
      .finally(() => setLoading(false));
  }, []);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setNotice(null);
    setError(null);
    try {
      await apiFetch('/api/admin/settings', {
        method: 'PATCH',
        body: { settings },
      });
      setNotice('تنظیمات سامانه با موفقیت ذخیره شد.');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'ذخیره تنظیمات با خطا مواجه شد.');
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return <div className="bg-white border border-[#E2E8EC] rounded-2xl p-10 text-center text-xs text-[#5B6B76]">در حال بارگذاری تنظیمات...</div>;
  }

  return (
    <form onSubmit={handleSave} className="bg-white border border-[#E2E8EC] rounded-2xl p-6 space-y-5 max-w-2xl">
      <div className="flex items-center gap-2">
        <Settings className="w-5 h-5 text-[#075052]" />
        <h1 className="text-lg font-bold text-[#1F2937]">تنظیمات عمومی سامانه</h1>
      </div>

      {notice && (
        <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs">{notice}</div>
      )}
      {error && (
        <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-700 text-xs">{error}</div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div>
          <label className="block text-xs font-semibold text-[#374151] mb-1">نام فروشگاه</label>
          <input
            type="text"
            value={settings.store_name || ''}
            onChange={(e) => setSettings({ ...settings, store_name: e.target.value })}
            className="w-full px-3.5 py-2.5 rounded-xl border border-[#D4DDE2] text-sm"
          />
        </div>
        <div>
          <label className="block text-xs font-semibold text-[#374151] mb-1">شعار سازمانی</label>
          <input
            type="text"
            value={settings.store_slogan || ''}
            onChange={(e) => setSettings({ ...settings, store_slogan: e.target.value })}
            className="w-full px-3.5 py-2.5 rounded-xl border border-[#D4DDE2] text-sm"
          />
        </div>
        <div>
          <label className="block text-xs font-semibold text-[#374151] mb-1">تلفن ثابت فروشگاه</label>
          <input
            type="text"
            dir="ltr"
            value={settings.store_landline || ''}
            onChange={(e) => setSettings({ ...settings, store_landline: e.target.value })}
            className="w-full px-3.5 py-2.5 rounded-xl border border-[#D4DDE2] text-sm phone-ltr"
          />
        </div>
        <div>
          <label className="block text-xs font-semibold text-[#374151] mb-1">شماره موبایل فروشگاه</label>
          <input
            type="text"
            dir="ltr"
            value={settings.store_mobile || ''}
            onChange={(e) => setSettings({ ...settings, store_mobile: e.target.value })}
            className="w-full px-3.5 py-2.5 rounded-xl border border-[#D4DDE2] text-sm phone-ltr"
          />
        </div>
        <div className="sm:col-span-2">
          <label className="block text-xs font-semibold text-[#374151] mb-1">آدرس فروشگاه</label>
          <input
            type="text"
            value={settings.store_address || ''}
            onChange={(e) => setSettings({ ...settings, store_address: e.target.value })}
            className="w-full px-3.5 py-2.5 rounded-xl border border-[#D4DDE2] text-sm"
          />
        </div>
        <div>
          <label className="block text-xs font-semibold text-[#374151] mb-1">عمر نشست کاربری (دقیقه)</label>
          <input
            type="number"
            min={15}
            max={1440}
            dir="ltr"
            value={settings.session_lifetime_minutes || '120'}
            onChange={(e) => setSettings({ ...settings, session_lifetime_minutes: e.target.value })}
            className="w-full px-3.5 py-2.5 rounded-xl border border-[#D4DDE2] text-sm tabular-nums"
          />
        </div>
        <div>
          <label className="block text-xs font-semibold text-[#374151] mb-1">مدت نگهداری بکاپ‌ها (روز)</label>
          <input
            type="number"
            min={1}
            max={365}
            dir="ltr"
            value={settings.backup_retention_days || '30'}
            onChange={(e) => setSettings({ ...settings, backup_retention_days: e.target.value })}
            className="w-full px-3.5 py-2.5 rounded-xl border border-[#D4DDE2] text-sm tabular-nums"
          />
        </div>
      </div>

      <div className="pt-2">
        <button
          type="submit"
          disabled={saving}
          className="px-6 py-2.5 rounded-xl bg-[#075052] text-white text-sm font-semibold hover:bg-[#063f41] disabled:opacity-60"
        >
          {saving ? 'در حال ذخیره...' : 'ذخیره تنظیمات'}
        </button>
      </div>
    </form>
  );
};
