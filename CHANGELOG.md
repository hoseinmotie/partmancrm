# تاریخچه تغییرات (CHANGELOG) — PartMan CRM V2.0

## نسخه ۲.۰.۱ — بازطراحی کامل Backend به PHP 8.2+ (سازگار با هاست اشتراکی و Windows XAMPP)
- **انتقال کامل Backend عملیاتی به PHP 8.2+ خالص با PDO** (بدون نیاز به Node.js، Express، Bun، PM2، Docker یا Composer در محیط اجرا).
- **پشتیبانی واقعی از دو موتور پایگاه داده**:
  - **SQLite (`pdo_sqlite` WAL)** برای Windows / XAMPP و شبکه داخلی LAN (بدون نیاز به متغیرهای MySQL).
  - **MySQL / MariaDB (`pdo_mysql` InnoDB `utf8mb4`)** برای هاست اشتراکی لینوکس (cPanel / DirectAdmin) و VPS (بدون نیاز به `DB_PATH`).
- **پشتیبانی از استقرار روی دامنه اصلی، ساب‌دامین و ساب‌دایرکتوری** با `base: './'` در بیلد فرانت‌اند، تزریق پویا `<meta name="app-base-path">` در `public/index.php` و فایل‌های `.htaccess` امنیتی.
- **بکاپ Pure-PHP برای MySQL/MariaDB** (بدون وابستگی به `mysqldump` یا `exec()` روی هاست اشتراکی) به همراه `VACUUM INTO` در SQLite و Snapshot JSON نسخه `2.0.0`.
- **نصب‌کننده ۴ مرحله‌ای ارتقایافته**: انتخاب پروفایل استقرار، انتخاب SQLite یا MySQL/MariaDB و دکمه «آزمایش اتصال پایگاه داده» (`POST /api/setup/test-db`) پیش از نوشتن `.env`.
- **حذف وابستگی غیرضروری به Gemini / `@google/genai`** از پروژه و بسته‌های تحویلی.
- **تولید دو بسته آرشیو استاندارد**: `PartMan-CRM-v2.0-PRODUCTION.zip` (آماده آپلود مستقیم) و `PartMan-CRM-v2.0-SOURCE.zip` (سورس کامل توسعه).

## نسخه ۲.۰.۰ — نسخه پایه PartMan CRM
- رابط کاربری کامل فارسی RTL با تقویم شمسی (`Asia/Tehran`)، فونت محلی Vazirmatn و هویت بصری فروشگاه پارت‌من (`#075052` / `#128C78`).
- صف تماس روزانه، ثبت تماس ۳ لایه Idempotent، جلوگیری از تکراری در یک روز و محافظت نیمه‌شب (`DAY_CHANGED`).
- بانک مخاطبان با بذر خصوصی ۲۹ مخاطب اولیه، پیگیری‌ها، داشبورد مدیریتی با ۱۴ KPI و نمودارها، گزارش روزانه (مخاطبان تماس‌نگرفته)، گزارش دوره‌ای، خروجی‌های CSV/JSON با محافظت Formula Injection، مدیریت کاربران، Audit Log و بازیابی کنترل‌شده.
