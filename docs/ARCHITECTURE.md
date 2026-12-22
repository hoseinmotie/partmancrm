# معماری فنی PartMan CRM V2.0

## ۱. نمای کلی معماری

PartMan CRM V2.0 بر پایه معماری **Static Compiled Frontend + Pure PHP 8.2+ REST Backend** طراحی شده است تا بدون هیچ‌گونه سرویس دائمی Node.js، روی هر هاست اشتراکی لینوکس (Apache / LiteSpeed) و نیز Windows XAMPP بدون بازنویسی کد اجرا شود.

```text
[Browser: Compiled React + Tailwind + Recharts + Local Vazirmatn]
        │
        │  HTTPS / HTTP (Same-Origin Cookie + CSRF + X-Requested-With)
        ▼
[Apache / LiteSpeed Web Server (.htaccess)]
        ├── Static Files (public/assets/*.js, *.css, *.woff2) ──► Direct Fast Delivery
        ├── Blocked Private Dirs (app/, config/, database/, storage/, scripts/, .env) ──► HTTP 403
        └── Front Controller (public/index.php)
                ├── Non-API paths ──► public/index.html (+ <meta name="app-base-path">)
                └── /api/* ─────────► PartMan\Controllers\ApiRouter (PHP 8.2+)
                                        ├── Auth (password_hash, Sessions, CSRF, RBAC)
                                        ├── RateLimiter (Persistent DB Buckets)
                                        ├── QueueService & CallService (3-Layer Idempotency)
                                        ├── ReportService (Dashboard KPIs, Period & Daily Reports)
                                        ├── BackupService (SQLite VACUUM INTO / Pure-PHP MySQL Dump / JSON v2)
                                        └── PDO Connection (SQLite WAL  OR  MySQL/MariaDB InnoDB)
```

## ۲. ساختار پوشه‌های بسته Production (`php-app/`)

| مسیر | نقش | دسترسی وب |
|---|---|---|
| `public/` | خروجی کامپایل‌شده Vite (`index.html`, `assets/`), `index.php`, `.htaccess` | مجاز (DocumentRoot ایده‌آل) |
| `index.php` و `.htaccess` (ریشه) | نقطه ورود پشتیبان برای هاست‌های اشتراکی که `public_html` قابل تغییر نیست | محافظت‌شده با مسدودسازی پوشه‌های خصوصی |
| `app/bootstrap.php` | Autoloader سبک PSR-4 بدون نیاز به Composer و بارگذاری `.env` | مسدود (403) |
| `app/Controllers/ApiRouter.php` | تمام Endpointهای REST سامانه | مسدود (403) |
| `app/Database/` | `Connection.php` (PDO دوگانه), `Migrator.php`, `Seeder.php` (۲۹ مخاطب محرمانه) | مسدود (403) |
| `app/Security/` | `Auth.php`, `RateLimiter.php`, `AuditLogger.php` | مسدود (403) |
| `app/Services/` | `QueueService.php`, `CallService.php`, `ReportService.php`, `BackupService.php` | مسدود (403) |
| `app/Support/` | `Env.php`, `Jalali.php`, `Logger.php`, `Response.php` | مسدود (403) |
| `app/Validation/Validator.php` | اعتبارسنجی سرور (نرمال‌سازی موبایل، رمز عبور، ۵ نتیجه تماس) | مسدود (403) |
| `config/app.php` | خواندن پیکربندی OS-agnostic و تشخیص خودکار `APP_BASE_PATH` | مسدود (403) |
| `database/` | فایل‌های SQL مرجع `schema.sqlite.sql` و `schema.mysql.sql` | مسدود (403) |
| `scripts/` | اسکریپت‌های CLI برای Cron و Task Scheduler (`backup.php`, `restore.php`, `health-check.php`) | مسدود (403) |
| `storage/` | فایل دیتابیس SQLite، لاگ‌های JSON چرخشی و بکاپ‌های خصوصی | مسدود (403) |

## ۳. استقرار روی دامنه اصلی، ساب‌دامین و ساب‌دایرکتوری

1. فایل `vite.config.ts` با `base: './'` بیلد می‌شود تا مسیر تمام فایل‌های CSS/JS/Font نسبی باشد.
2. فایل `public/index.php` به‌صورت خودکار مسیر نصب را از `APP_BASE_PATH` یا `SCRIPT_NAME` تشخیص داده و تگ `<meta name="app-base-path" content="/partman" />` (و `<base href="/partman/" />`) را درون `index.html` تزریق می‌کند.
3. ماژول `src/lib/api.ts` مقدار این متا را خوانده و تمام درخواست‌های `/api/*` و دانلود فایل‌ها را بدون هیچ آدرس ثابت (`localhost:3000` یا `5173`) به مسیر واقعی سرور هدایت می‌کند.

## ۴. نقش محیط توسعه (Source Package)

فایل‌های `package.json`، `vite.config.ts` و `src/` تنها برای توسعه و تولید مجدد خروجی استاتیک فرانت‌اند (`npm run build`) هستند. در محیط عملیاتی Production روی هاست اشتراکی یا Windows XAMPP هیچ نیازی به Node.js نیست.
