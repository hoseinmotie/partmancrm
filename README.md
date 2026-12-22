# PartMan CRM V2.0 — سامانه مدیریت تماس و مشتریان فروشگاه پارت‌من

**فروشگاه پارت‌من (PARTMAN)** — مرجع تخصصی قطعات ماشین‌های چینی  
آدرس: مشهد، بلوار معلم، بین معلم ۵۳ و میدان دانش، فروشگاه پارت‌من  
تلفن ثابت: `05191551600` | موبایل فروشگاه: `09982151600`

---

## معماری عملیاتی (سازگار با هاست اشتراکی لینوکس و Windows XAMPP)

- **Backend عملیاتی Production**: **PHP 8.2+** خالص با **PDO** (بدون هیچ وابستگی به Node.js، Express، Bun، PM2، Docker یا Composer در محیط اجرا)
- **پایگاه داده دوگانه واقعی**:
  - **SQLite (`pdo_sqlite` WAL)** — مناسب Windows / XAMPP و شبکه داخلی LAN (بدون نیاز به MySQL)
  - **MySQL / MariaDB (`pdo_mysql` InnoDB `utf8mb4`)** — مناسب هاست اشتراکی لینوکس (cPanel / DirectAdmin) و سرور VPS
- **Frontend**: **React + TypeScript + Tailwind CSS + Recharts + فونت محلی Vazirmatn** که به فایل‌های استاتیک HTML/CSS/JS کامپایل شده و مستقیماً توسط Apache یا LiteSpeed سرو می‌شود (بدون CDN خارجی و بدون اجرای Node.js روی هاست).
- **مسیر استقرار انعطاف‌پذیر**: پشتیبانی از **دامنه اصلی**، **ساب‌دامین** (مثل `crm.partman.ir`) و **ساب‌دایرکتوری** (مثل `partman.ir/partman`) با تزریق پویا `APP_BASE_PATH` و فایل‌های `.htaccess`.
- **بدون وابستگی به Gemini / AI**: این CRM هیچ ماژول هوش مصنوعی یا درخواست به Gemini API ندارد.

---

## دو بسته تحویلی آماده

1. **`releases/PartMan-CRM-v2.0-PRODUCTION.zip`** (آماده آپلود مستقیم روی هاست اشتراکی یا XAMPP):
   - شامل فرانت‌اند کامپایل‌شده (`public/`), تمام کد PHP 8.2+ (`app/`, `config/`, `database/`, `scripts/`), فایل‌های `.htaccess` امنیتی، نصب‌کننده هوشمند، بذر خصوصی ۲۹ مخاطب، `.env.example` و مستندات.
   - بدون نیاز به `npm install`، `npm run build`، Node.js یا Composer روی هاست.
2. **`releases/PartMan-CRM-v2.0-SOURCE.zip`** (کد منبع کامل برای توسعه و بیلد مجدد):
   - شامل سورس کامل `src/` (React/TypeScript), `shared/`, `php-app/`, `tests/`, `docs/`, `vite.config.ts`, `package.json`, `tsconfig.json` بدون `node_modules`، بدون `.env` و بدون فایل دیتابیس زنده.

---

## نصب سریع روی هاست اشتراکی لینوکس (cPanel / DirectAdmin)

1. فایل `PartMan-CRM-v2.0-PRODUCTION.zip` را در File Manager هاست آپلود و استخراج (Extract) کنید.
2. از بخش **Select PHP Version** نسخه **PHP 8.2** یا بالاتر را انتخاب و فعال بودن `pdo_mysql` (یا `pdo_sqlite`)، `mbstring` و `openssl` را تأیید کنید.
3. از بخش **MySQL Databases** یک دیتابیس و کاربر با دسترسی کامل بسازید.
4. مرورگر را روی آدرس سایت یا ساب‌دامین/ساب‌دایرکتوری باز کنید تا **نصب‌کننده هوشمند (Setup Wizard)** اجرا شود.
5. مشخصات MySQL را وارد کرده، دکمه **«آزمایش اتصال»** را بزنید، رمزهای قوی برای مدیر (**حسین مطیع / `admin`**) و کارشناس فروش (**سجاد حسنی / `sajjad`**) تعیین کنید.
6. پس از اتمام، فایل `.env` به‌صورت خودکار ایجاد، جداول ساخته، ۲۹ مخاطب اولیه ثبت و نصب‌کننده به‌طور دائمی قفل می‌شود.

> راهنمای گام‌به‌گام عیب‌یابی، نصب روی Windows XAMPP، تنظیم ساب‌دایرکتوری و Cron Job در فایل [`docs/DEPLOYMENT.md`](./docs/DEPLOYMENT.md) موجود است.

---

## فهرست مستندات

- [`docs/ARCHITECTURE.md`](./docs/ARCHITECTURE.md) — معماری واقعی PHP 8.2+ PDO و Static Frontend
- [`docs/DEPLOYMENT.md`](./docs/DEPLOYMENT.md) — راهنمای نصب روی cPanel/DirectAdmin، Windows XAMPP، ساب‌دایرکتوری و VPS
- [`docs/DATABASE.md`](./docs/DATABASE.md) — ساختار جداول SQLite و MySQL/MariaDB و قوانین یکتایی
- [`docs/SECURITY.md`](./docs/SECURITY.md) — احراز هویت، CSRF، Rate Limit، حفاظت ۲۹ مخاطب و `.htaccess`
- [`docs/BACKUP-RESTORE.md`](./docs/BACKUP-RESTORE.md) — بکاپ خودکار، بکاپ Pure-PHP MySQL و بازیابی کنترل‌شده
- [`docs/USER-GUIDE.md`](./docs/USER-GUIDE.md) — راهنمای کارشناس فروش (سجاد حسنی)
- [`docs/ADMIN-GUIDE.md`](./docs/ADMIN-GUIDE.md) — راهنمای مدیر مجموعه (حسین مطیع)
- [`docs/TEST-REPORT.md`](./docs/TEST-REPORT.md) — گزارش شفاف تست‌های اجراشده و موارد نیازمند محیط PHP 8.2+
- [`CHANGELOG.md`](./CHANGELOG.md) و [`LICENSES.md`](./LICENSES.md)
