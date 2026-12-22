import React, { useState } from 'react';
import {
  CheckCircle2,
  ShieldCheck,
  Database,
  Clock,
  Users,
  AlertCircle,
  Lock,
  Loader2,
  Server,
  Plug,
} from 'lucide-react';
import { PartManLogo } from './PartManLogo';
import { apiFetch, ApiError } from '../lib/api';
import { validatePasswordStrength } from '../../shared/validation';
import { toPersianDigits } from '../../shared/jalali';

export interface SetupChecks {
  database_connected: boolean;
  storage_writable: boolean;
  timezone: string;
  today_jalali: string;
  initial_contacts_count: number;
  php_version?: string;
  php_supported?: boolean;
  pdo_sqlite?: boolean;
  pdo_mysql?: boolean;
  mbstring?: boolean;
  openssl?: boolean;
  https?: boolean;
  current_driver?: string;
  root_writable?: boolean;
}

interface SetupWizardProps {
  checks?: SetupChecks;
  setupKeyRequired: boolean;
  runtime?: string;
  onCompleted: () => void;
}

type DbDriverChoice = 'sqlite' | 'mysql';
type DeploymentTarget = 'windows_xampp' | 'windows_lan' | 'linux_shared' | 'linux_vps';

export const SetupWizard: React.FC<SetupWizardProps> = ({
  checks,
  setupKeyRequired,
  runtime,
  onCompleted,
}) => {
  const isPhpRuntime = runtime === 'php';
  const [step, setStep] = useState<1 | 2 | 3 | 4>(1);
  const [setupKey, setSetupKey] = useState('');

  // Step 2: Deployment profile & Database engine (SQLite for XAMPP/Windows, MySQL/MariaDB for Linux Shared Hosting)
  const [deploymentTarget, setDeploymentTarget] = useState<DeploymentTarget>(
    checks?.current_driver === 'mysql' ? 'linux_shared' : 'windows_xampp',
  );
  const [dbDriver, setDbDriver] = useState<DbDriverChoice>(
    checks?.current_driver === 'mysql' ? 'mysql' : 'sqlite',
  );
  const [sqlitePath, setSqlitePath] = useState('storage/database/partman.sqlite');
  const [mysqlHost, setMysqlHost] = useState('127.0.0.1');
  const [mysqlPort, setMysqlPort] = useState('3306');
  const [mysqlDatabase, setMysqlDatabase] = useState('');
  const [mysqlUsername, setMysqlUsername] = useState('');
  const [mysqlPassword, setMysqlPassword] = useState('');
  const [testingDb, setTestingDb] = useState(false);
  const [dbTestMsg, setDbTestMsg] = useState<{ ok: boolean; text: string } | null>(null);

  // Step 3: Admin & Agent Accounts
  const [adminFullName, setAdminFullName] = useState('حسین مطیع');
  const [adminUsername, setAdminUsername] = useState('admin');
  const [adminPassword, setAdminPassword] = useState('');
  const [adminConfirm, setAdminConfirm] = useState('');

  const [agentFullName, setAgentFullName] = useState('سجاد حسنی');
  const [agentUsername, setAgentUsername] = useState('sajjad');
  const [agentPassword, setAgentPassword] = useState('');
  const [agentConfirm, setAgentConfirm] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [seededCount, setSeededCount] = useState<number>(29);

  const prereqsOk = Boolean(
    checks?.storage_writable &&
      (isPhpRuntime ? checks?.php_supported !== false : checks?.database_connected),
  );

  const handleSelectDeployment = (target: DeploymentTarget) => {
    setDeploymentTarget(target);
    setDbTestMsg(null);
    if (target === 'linux_shared' || target === 'linux_vps') {
      if (isPhpRuntime && checks?.pdo_mysql !== false) {
        setDbDriver('mysql');
      }
    } else {
      setDbDriver('sqlite');
    }
  };

  const buildDbPayload = () => {
    if (dbDriver === 'sqlite') {
      return {
        driver: 'sqlite' as const,
        path: sqlitePath.trim() || 'storage/database/partman.sqlite',
      };
    }
    return {
      driver: 'mysql' as const,
      host: mysqlHost.trim() || '127.0.0.1',
      port: Number(mysqlPort) || 3306,
      database: mysqlDatabase.trim(),
      username: mysqlUsername.trim(),
      password: mysqlPassword,
    };
  };

  const handleTestDatabase = async () => {
    setTestingDb(true);
    setDbTestMsg(null);
    setError(null);
    try {
      const res = await apiFetch<{ ok: boolean; message?: string; version?: string }>('/api/setup/test-db', {
        method: 'POST',
        body: buildDbPayload(),
      });
      setDbTestMsg({
        ok: true,
        text: `${res.message || 'اتصال با موفقیت تأیید شد.'}${res.version ? ` (نسخه ${res.version})` : ''}`,
      });
    } catch (err) {
      setDbTestMsg({
        ok: false,
        text: err instanceof ApiError ? err.message : 'اتصال به پایگاه داده برقرار نشد.',
      });
    } finally {
      setTestingDb(false);
    }
  };

  const handleComplete = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const adminErr = validatePasswordStrength(adminPassword);
    if (adminErr) {
      setError(`رمز عبور مدیر: ${adminErr}`);
      return;
    }
    if (adminPassword !== adminConfirm) {
      setError('تکرار رمز عبور مدیر مطابقت ندارد.');
      return;
    }

    const agentErr = validatePasswordStrength(agentPassword);
    if (agentErr) {
      setError(`رمز عبور کارشناس: ${agentErr}`);
      return;
    }
    if (agentPassword !== agentConfirm) {
      setError('تکرار رمز عبور کارشناس مطابقت ندارد.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await apiFetch<{ ok: boolean; contacts_seeded: number }>('/api/setup/complete', {
        method: 'POST',
        body: {
          setup_key: setupKey || undefined,
          deployment_profile: deploymentTarget,
          db: isPhpRuntime ? buildDbPayload() : undefined,
          admin_full_name: adminFullName,
          admin_username: adminUsername,
          admin_password: adminPassword,
          agent_full_name: agentFullName,
          agent_username: agentUsername,
          agent_password: agentPassword,
        },
      });
      setSeededCount(res.contacts_seeded);
      setStep(4);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'خطا در تکمیل راه‌اندازی اولیه.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F4F7F8] flex flex-col items-center justify-center p-4 sm:p-6">
      <div className="w-full max-w-2xl bg-white border border-[#E2E8EC] rounded-2xl overflow-hidden">
        {/* Top Brand Header */}
        <div className="bg-[#075052] text-white px-6 py-5 flex items-center justify-between gap-4">
          <PartManLogo light />
          <div className="text-left">
            <div className="text-sm font-semibold">نصب‌کننده هوشمند سامانه</div>
            <div className="text-xs text-white/75">
              {isPhpRuntime ? 'نسخه PHP Shared Hosting / XAMPP' : 'راه‌اندازی امن نسخه ۲.۰'}
            </div>
          </div>
        </div>

        {/* Step Indicator */}
        <div className="px-5 py-3.5 bg-[#F8FAFB] border-b border-[#E2E8EC] flex items-center justify-between text-xs">
          {[
            { num: 1, label: 'پیش‌نیازها' },
            { num: 2, label: 'پایگاه داده' },
            { num: 3, label: 'کاربران' },
            { num: 4, label: 'پایان و قفل' },
          ].map((s, idx) => (
            <React.Fragment key={s.num}>
              <div
                className={`flex items-center gap-1.5 font-medium whitespace-nowrap ${
                  step >= s.num
                    ? s.num === 4
                      ? 'text-[#16A34A]'
                      : 'text-[#075052]'
                    : 'text-[#5B6B76]'
                }`}
              >
                <span
                  className={`w-6 h-6 rounded-full flex items-center justify-center text-xs tabular-nums ${
                    step >= s.num
                      ? s.num === 4
                        ? 'bg-[#16A34A] text-white'
                        : 'bg-[#075052] text-white'
                      : 'bg-[#E2E8EC] text-[#5B6B76]'
                  }`}
                >
                  {toPersianDigits(s.num)}
                </span>
                <span className="hidden sm:inline">{s.label}</span>
              </div>
              {idx < 3 && <div className="h-px flex-1 bg-[#E2E8EC] mx-2" />}
            </React.Fragment>
          ))}
        </div>

        <div className="p-6 sm:p-8">
          {/* STEP 1: ENVIRONMENT CHECKS */}
          {step === 1 && (
            <div className="space-y-6">
              <div>
                <h1 className="text-xl font-bold text-[#1F2937]">بررسی آمادگی سرور و پیش‌نیازهای نصب</h1>
                <p className="text-sm text-[#5B6B76] mt-1.5 leading-relaxed">
                  پیش از پیکربندی پایگاه داده و تعریف حساب‌های مدیر (حسین مطیع) و کارشناس فروش (سجاد حسنی)، وضعیت محیط اجرا و مجوز پوشه خصوصی بررسی می‌شود.
                </p>
              </div>

              <div className="divide-y divide-[#E2E8EC] border border-[#E2E8EC] rounded-xl bg-white">
                {isPhpRuntime && (
                  <div className="px-4 py-3.5 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3">
                      <Server className="w-5 h-5 text-[#075052]" />
                      <div>
                        <div className="text-sm font-medium text-[#1F2937]">نسخه PHP و افزونه‌های PDO</div>
                        <div className="text-xs text-[#5B6B76]" dir="ltr">
                          PHP {checks?.php_version} · PDO_SQLITE: {checks?.pdo_sqlite ? 'OK' : 'Off'} · PDO_MYSQL:{' '}
                          {checks?.pdo_mysql ? 'OK' : 'Off'}
                        </div>
                      </div>
                    </div>
                    <span
                      className={`text-xs font-semibold ${checks?.php_supported ? 'text-[#16A34A]' : 'text-[#DC2626]'}`}
                    >
                      {checks?.php_supported ? 'مورد تأیید' : 'نیازمند PHP 8.2+'}
                    </span>
                  </div>
                )}

                <div className="px-4 py-3.5 flex items-center justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <Database className="w-5 h-5 text-[#075052]" />
                    <div>
                      <div className="text-sm font-medium text-[#1F2937]">
                        پشتیبانی پایگاه داده (SQLite و MySQL/MariaDB)
                      </div>
                      <div className="text-xs text-[#5B6B76]">
                        ذخیره‌سازی دائمی؛ قابل تنظیم در مرحله بعد متناسب با XAMPP یا هاست اشتراکی
                      </div>
                    </div>
                  </div>
                  <span
                    className={`text-xs font-semibold ${
                      checks?.database_connected || checks?.pdo_sqlite || checks?.pdo_mysql
                        ? 'text-[#16A34A]'
                        : 'text-[#D97706]'
                    }`}
                  >
                    {checks?.database_connected ? 'متصل و آماده' : 'آماده پیکربندی'}
                  </span>
                </div>

                <div className="px-4 py-3.5 flex items-center justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <ShieldCheck className="w-5 h-5 text-[#075052]" />
                    <div>
                      <div className="text-sm font-medium text-[#1F2937]">مجوز نوشتن در مسیر ذخیره‌سازی و بکاپ</div>
                      <div className="text-xs text-[#5B6B76]">مسیرهای خصوصی storage/database، logs و backups</div>
                    </div>
                  </div>
                  <span
                    className={`text-xs font-semibold ${checks?.storage_writable ? 'text-[#16A34A]' : 'text-[#DC2626]'}`}
                  >
                    {checks?.storage_writable ? 'تأیید شده' : 'غیرقابل نوشتن'}
                  </span>
                </div>

                <div className="px-4 py-3.5 flex items-center justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <Clock className="w-5 h-5 text-[#075052]" />
                    <div>
                      <div className="text-sm font-medium text-[#1F2937]">منطقه زمانی و تقویم عملیاتی</div>
                      <div className="text-xs text-[#5B6B76]">بازنشانی خودکار صف روزانه در ساعت ۰۰:۰۰ به وقت ایران</div>
                    </div>
                  </div>
                  <span className="text-xs font-semibold text-[#1F2937] tabular-nums">
                    {checks?.today_jalali || 'Asia/Tehran'}
                  </span>
                </div>

                <div className="px-4 py-3.5 flex items-center justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <Users className="w-5 h-5 text-[#075052]" />
                    <div>
                      <div className="text-sm font-medium text-[#1F2937]">بذر اولیه بانک مخاطبان (Seeder خصوصی سرور)</div>
                      <div className="text-xs text-[#5B6B76]">ثبت خودکار و یک‌باره فهرست مخاطبان اولیه پارت‌من</div>
                    </div>
                  </div>
                  <span className="text-xs font-semibold text-[#075052] tabular-nums">
                    {toPersianDigits(checks?.initial_contacts_count ?? 29)} مخاطب
                  </span>
                </div>
              </div>

              <div className="flex justify-end pt-2">
                <button
                  type="button"
                  disabled={!prereqsOk}
                  onClick={() => setStep(2)}
                  className="px-6 py-3 rounded-xl bg-[#075052] text-white font-semibold text-sm hover:bg-[#063f41] transition-colors disabled:opacity-50"
                >
                  ادامه به تنظیم پایگاه داده
                </button>
              </div>
            </div>
          )}

          {/* STEP 2: DEPLOYMENT PROFILE & DUAL DATABASE CONFIG */}
          {step === 2 && (
            <div className="space-y-5">
              <div>
                <h1 className="text-xl font-bold text-[#1F2937]">انتخاب محیط استقرار و موتور پایگاه داده</h1>
                <p className="text-sm text-[#5B6B76] mt-1 leading-relaxed">
                  در Windows / XAMPP از <strong>SQLite</strong> (بدون نیاز به تنظیم MySQL) و در هاست اشتراکی لینوکس (cPanel / DirectAdmin) از <strong>MySQL / MariaDB</strong> استفاده کنید.
                </p>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
                {(
                  [
                    { id: 'windows_xampp', label: 'ویندوز / XAMPP', sub: 'SQLite خصوصی' },
                    { id: 'windows_lan', label: 'شبکه داخلی LAN', sub: 'SQLite خصوصی' },
                    { id: 'linux_shared', label: 'هاست اشتراکی لینوکس', sub: 'MySQL / MariaDB' },
                    { id: 'linux_vps', label: 'سرور لینوکس VPS', sub: 'MySQL یا SQLite' },
                  ] as const
                ).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleSelectDeployment(item.id)}
                    className={`p-3 rounded-xl border text-right transition-colors ${
                      deploymentTarget === item.id
                        ? 'border-[#075052] bg-[#075052]/5 text-[#075052]'
                        : 'border-[#E2E8EC] bg-white text-[#1F2937] hover:bg-[#F8FAFB]'
                    }`}
                  >
                    <div className="font-bold">{item.label}</div>
                    <div className="text-[11px] text-[#5B6B76] mt-0.5">{item.sub}</div>
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-2 border-b border-[#E2E8EC] pb-3">
                <span className="text-xs font-semibold text-[#5B6B76]">موتور پایگاه داده:</span>
                <button
                  type="button"
                  onClick={() => {
                    setDbDriver('sqlite');
                    setDbTestMsg(null);
                  }}
                  className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
                    dbDriver === 'sqlite'
                      ? 'bg-[#075052] text-white border-[#075052]'
                      : 'bg-white text-[#5B6B76] border-[#D4DDE2]'
                  }`}
                >
                  SQLite (فایل خصوصی)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setDbDriver('mysql');
                    setDbTestMsg(null);
                  }}
                  disabled={!isPhpRuntime}
                  title={!isPhpRuntime ? 'در محیط پیش‌نمایش از SQLite استفاده می‌شود؛ در نسخه PHP هاست اشتراکی هر دو فعال هستند.' : undefined}
                  className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold border transition-colors disabled:opacity-50 ${
                    dbDriver === 'mysql'
                      ? 'bg-[#075052] text-white border-[#075052]'
                      : 'bg-white text-[#5B6B76] border-[#D4DDE2]'
                  }`}
                >
                  MySQL / MariaDB (هاست اشتراکی)
                </button>
              </div>

              {dbDriver === 'sqlite' ? (
                <div className="space-y-3 bg-[#F8FAFB] border border-[#E2E8EC] rounded-xl p-4">
                  <div>
                    <label className="block text-xs font-medium text-[#5B6B76] mb-1.5">
                      مسیر فایل خصوصی SQLite (نسبی به ریشه پروژه یا مسیر کامل)
                    </label>
                    <input
                      type="text"
                      dir="ltr"
                      value={sqlitePath}
                      onChange={(e) => setSqlitePath(e.target.value)}
                      className="w-full px-3.5 py-2.5 rounded-lg border border-[#D4DDE2] bg-white text-sm font-mono focus:outline-none focus:ring-2 focus:ring-[#075052]"
                    />
                  </div>
                  <p className="text-xs text-[#5B6B76]">
                    در حالت SQLite هیچ نیازی به وارد کردن نام کاربری، رمز یا سرور MySQL نیست و پایگاه داده در مسیر خصوصی محافظت‌شده ذخیره می‌شود.
                  </p>
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 bg-[#F8FAFB] border border-[#E2E8EC] rounded-xl p-4">
                  <div>
                    <label className="block text-xs font-medium text-[#5B6B76] mb-1.5">میزبان (DB_HOST)</label>
                    <input
                      type="text"
                      dir="ltr"
                      value={mysqlHost}
                      onChange={(e) => setMysqlHost(e.target.value)}
                      placeholder="127.0.0.1 یا localhost"
                      className="w-full px-3.5 py-2.5 rounded-lg border border-[#D4DDE2] bg-white text-sm font-mono focus:outline-none focus:ring-2 focus:ring-[#075052]"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[#5B6B76] mb-1.5">پورت (DB_PORT)</label>
                    <input
                      type="number"
                      dir="ltr"
                      value={mysqlPort}
                      onChange={(e) => setMysqlPort(e.target.value)}
                      className="w-full px-3.5 py-2.5 rounded-lg border border-[#D4DDE2] bg-white text-sm font-mono focus:outline-none focus:ring-2 focus:ring-[#075052]"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[#5B6B76] mb-1.5">نام پایگاه داده (DB_DATABASE)</label>
                    <input
                      type="text"
                      dir="ltr"
                      value={mysqlDatabase}
                      onChange={(e) => setMysqlDatabase(e.target.value)}
                      placeholder="cpaneluser_partman"
                      className="w-full px-3.5 py-2.5 rounded-lg border border-[#D4DDE2] bg-white text-sm font-mono focus:outline-none focus:ring-2 focus:ring-[#075052]"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[#5B6B76] mb-1.5">نام کاربری (DB_USERNAME)</label>
                    <input
                      type="text"
                      dir="ltr"
                      value={mysqlUsername}
                      onChange={(e) => setMysqlUsername(e.target.value)}
                      placeholder="cpaneluser_dbuser"
                      className="w-full px-3.5 py-2.5 rounded-lg border border-[#D4DDE2] bg-white text-sm font-mono focus:outline-none focus:ring-2 focus:ring-[#075052]"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-medium text-[#5B6B76] mb-1.5">رمز عبور پایگاه داده (DB_PASSWORD)</label>
                    <input
                      type="password"
                      dir="ltr"
                      autoComplete="new-password"
                      value={mysqlPassword}
                      onChange={(e) => setMysqlPassword(e.target.value)}
                      className="w-full px-3.5 py-2.5 rounded-lg border border-[#D4DDE2] bg-white text-sm font-mono focus:outline-none focus:ring-2 focus:ring-[#075052]"
                    />
                  </div>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-3">
                <button
                  type="button"
                  disabled={testingDb}
                  onClick={handleTestDatabase}
                  className="px-4 py-2 rounded-xl border border-[#075052] text-[#075052] text-xs font-semibold hover:bg-[#075052]/5 inline-flex items-center gap-1.5 disabled:opacity-60"
                >
                  {testingDb ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plug className="w-4 h-4" />}
                  <span>آزمایش اتصال به پایگاه داده</span>
                </button>
                {dbTestMsg && (
                  <span className={`text-xs font-semibold ${dbTestMsg.ok ? 'text-[#16A34A]' : 'text-[#DC2626]'}`}>
                    {dbTestMsg.text}
                  </span>
                )}
              </div>

              <div className="flex items-center justify-between gap-3 pt-2 border-t border-[#E2E8EC]">
                <button
                  type="button"
                  onClick={() => setStep(1)}
                  className="px-4 py-2.5 rounded-xl border border-[#D4DDE2] text-sm font-medium text-[#1F2937] hover:bg-[#F4F7F8]"
                >
                  بازگشت
                </button>
                <button
                  type="button"
                  onClick={() => setStep(3)}
                  className="px-6 py-3 rounded-xl bg-[#075052] text-white font-semibold text-sm hover:bg-[#063f41] transition-colors"
                >
                  ادامه به تعریف حساب‌های کاربری
                </button>
              </div>
            </div>
          )}

          {/* STEP 3: ADMIN & SALES AGENT ACCOUNTS */}
          {step === 3 && (
            <form onSubmit={handleComplete} className="space-y-6">
              <div>
                <h1 className="text-xl font-bold text-[#1F2937]">ایجاد حساب مدیریت و کارشناس فروش</h1>
                <p className="text-sm text-[#5B6B76] mt-1 leading-relaxed">
                  هیچ رمز عبور پیش‌فرضی در سورس قرار ندارد. برای هر دو حساب رمز عبور قوی (حداقل ۸ کاراکتر شامل حرف انگلیسی و عدد) تعیین کنید.
                </p>
              </div>

              {error && (
                <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-red-700 text-sm flex items-start gap-2.5">
                  <AlertCircle className="w-5 h-5 shrink-0 mt-0.5" />
                  <span>{error}</span>
                </div>
              )}

              {setupKeyRequired && (
                <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 space-y-2">
                  <label className="block text-sm font-semibold text-amber-900">
                    کلید راه‌اندازی محیط (SETUP_KEY)
                  </label>
                  <input
                    type="password"
                    required
                    value={setupKey}
                    onChange={(e) => setSetupKey(e.target.value)}
                    dir="ltr"
                    placeholder="کلید تعریف‌شده در تنظیمات سرور را وارد کنید"
                    className="w-full px-3.5 py-2.5 rounded-lg border border-amber-300 bg-white text-sm focus:outline-none focus:ring-2 focus:ring-[#075052]"
                  />
                </div>
              )}

              {/* Admin Account */}
              <div className="space-y-3.5 pb-5 border-b border-[#E2E8EC]">
                <div className="flex items-center justify-between">
                  <h2 className="text-sm font-bold text-[#075052]">۱. حساب مدیر مجموعه (Administrator)</h2>
                  <span className="text-xs text-[#5B6B76]">دسترسی کامل مدیریتی و گزارش‌گیری</span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <div>
                    <label className="block text-xs font-medium text-[#5B6B76] mb-1.5">نام و نام خانوادگی</label>
                    <input
                      type="text"
                      required
                      value={adminFullName}
                      onChange={(e) => setAdminFullName(e.target.value)}
                      className="w-full px-3.5 py-2.5 rounded-lg border border-[#D4DDE2] text-sm focus:outline-none focus:ring-2 focus:ring-[#075052]"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[#5B6B76] mb-1.5">نام کاربری</label>
                    <input
                      type="text"
                      required
                      dir="ltr"
                      value={adminUsername}
                      onChange={(e) => setAdminUsername(e.target.value)}
                      className="w-full px-3.5 py-2.5 rounded-lg border border-[#D4DDE2] text-sm font-mono focus:outline-none focus:ring-2 focus:ring-[#075052]"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[#5B6B76] mb-1.5">رمز عبور مدیر</label>
                    <input
                      type="password"
                      required
                      dir="ltr"
                      autoComplete="new-password"
                      value={adminPassword}
                      onChange={(e) => setAdminPassword(e.target.value)}
                      placeholder="حداقل ۸ کاراکتر (حرف + عدد)"
                      className="w-full px-3.5 py-2.5 rounded-lg border border-[#D4DDE2] text-sm focus:outline-none focus:ring-2 focus:ring-[#075052]"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[#5B6B76] mb-1.5">تکرار رمز عبور مدیر</label>
                    <input
                      type="password"
                      required
                      dir="ltr"
                      autoComplete="new-password"
                      value={adminConfirm}
                      onChange={(e) => setAdminConfirm(e.target.value)}
                      className="w-full px-3.5 py-2.5 rounded-lg border border-[#D4DDE2] text-sm focus:outline-none focus:ring-2 focus:ring-[#075052]"
                    />
                  </div>
                </div>
              </div>

              {/* Sales Agent Account */}
              <div className="space-y-3.5">
                <div className="flex items-center justify-between">
                  <h2 className="text-sm font-bold text-[#128C78]">۲. حساب کارشناس فروش (Sales Agent)</h2>
                  <span className="text-xs text-[#5B6B76]">صف تماس روزانه، ثبت نتیجه و پیگیری</span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <div>
                    <label className="block text-xs font-medium text-[#5B6B76] mb-1.5">نام و نام خانوادگی</label>
                    <input
                      type="text"
                      required
                      value={agentFullName}
                      onChange={(e) => setAgentFullName(e.target.value)}
                      className="w-full px-3.5 py-2.5 rounded-lg border border-[#D4DDE2] text-sm focus:outline-none focus:ring-2 focus:ring-[#075052]"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[#5B6B76] mb-1.5">نام کاربری</label>
                    <input
                      type="text"
                      required
                      dir="ltr"
                      value={agentUsername}
                      onChange={(e) => setAgentUsername(e.target.value)}
                      className="w-full px-3.5 py-2.5 rounded-lg border border-[#D4DDE2] text-sm font-mono focus:outline-none focus:ring-2 focus:ring-[#075052]"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[#5B6B76] mb-1.5">رمز عبور کارشناس</label>
                    <input
                      type="password"
                      required
                      dir="ltr"
                      autoComplete="new-password"
                      value={agentPassword}
                      onChange={(e) => setAgentPassword(e.target.value)}
                      placeholder="حداقل ۸ کاراکتر (حرف + عدد)"
                      className="w-full px-3.5 py-2.5 rounded-lg border border-[#D4DDE2] text-sm focus:outline-none focus:ring-2 focus:ring-[#075052]"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[#5B6B76] mb-1.5">تکرار رمز عبور کارشناس</label>
                    <input
                      type="password"
                      required
                      dir="ltr"
                      autoComplete="new-password"
                      value={agentConfirm}
                      onChange={(e) => setAgentConfirm(e.target.value)}
                      className="w-full px-3.5 py-2.5 rounded-lg border border-[#D4DDE2] text-sm focus:outline-none focus:ring-2 focus:ring-[#075052]"
                    />
                  </div>
                </div>
              </div>

              <div className="flex items-center justify-between gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setStep(2)}
                  className="px-4 py-2.5 rounded-xl border border-[#D4DDE2] text-sm font-medium text-[#1F2937] hover:bg-[#F4F7F8]"
                >
                  بازگشت
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="px-6 py-3 rounded-xl bg-[#075052] text-white font-semibold text-sm hover:bg-[#063f41] transition-colors flex items-center gap-2 disabled:opacity-60"
                >
                  {submitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Lock className="w-4 h-4" />}
                  <span>تکمیل نصب، ثبت ۲۹ مخاطب و قفل نصب‌کننده</span>
                </button>
              </div>
            </form>
          )}

          {/* STEP 4: COMPLETE & LOCKED */}
          {step === 4 && (
            <div className="text-center py-6 space-y-5">
              <div className="w-16 h-16 rounded-2xl bg-emerald-50 text-[#16A34A] flex items-center justify-center mx-auto">
                <CheckCircle2 className="w-9 h-9" />
              </div>
              <div className="space-y-2">
                <h1 className="text-xl font-bold text-[#1F2937]">نصب سامانه پارت‌من با موفقیت تکمیل شد</h1>
                <p className="text-sm text-[#5B6B76] max-w-md mx-auto leading-relaxed">
                  حساب‌های <strong>{adminFullName}</strong> ({adminUsername}) و <strong>{agentFullName}</strong> ({agentUsername}) ساخته شدند، تعداد{' '}
                  <strong className="tabular-nums">{toPersianDigits(seededCount)}</strong> مخاطب اولیه در پایگاه داده ثبت گردید و نصب‌کننده به‌طور خودکار قفل شد.
                </p>
              </div>
              <button
                type="button"
                onClick={onCompleted}
                className="px-7 py-3 rounded-xl bg-[#075052] text-white font-semibold text-sm hover:bg-[#063f41] transition-colors"
              >
                انتقال به صفحه ورود سامانه
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
