# مستند امنیت و سخت‌سازی PartMan CRM V2.0

## ۱. احراز هویت و مدیریت نشست (PHP Native + DB Sessions)
- **هش رمز عبور**: استفاده از `password_hash($pw, PASSWORD_DEFAULT)` و `password_verify()` بومی PHP؛ هیچ رمز عبور پیش‌فرضی در سورس یا `.env.example` وجود ندارد.
- **سیاست رمز عبور**: حداقل ۸ کاراکتر شامل حرف انگلیسی و عدد؛ تغییر یا بازنشانی رمز تمام نشست‌های قبلی کاربر را فوراً باطل می‌کند.
- **حفاظت نشست**: چرخش شناسه نشست PHP (`session_regenerate_id(true)`) در ورود، ذخیره هش `SHA-256` توکن در جدول `sessions` و تنظیم کوکی با `HttpOnly`, `SameSite=Lax` و `Secure` (در HTTPS).
- **حذف کامل ذخیره توکن در مرورگر**: هیچ توکن نشست یا کلید امنیتی در `localStorage` یا `sessionStorage` ذخیره نمی‌شود.

## ۲. کنترل سطح دسترسی (RBAC) سمت سرور
- مسیرهای مدیریتی (`/api/dashboard`, `/api/reports/daily`, `/api/exports/*`, `/api/admin/*`) علاوه بر بررسی ورود، در سمت سرور توسط `Auth::requireAdmin()` کنترل می‌شوند.
- هر تلاش دسترسی غیرمجاز کارشناس به مسیرهای مدیریتی با کد `403` رد و در جدول `audit_logs` ثبت می‌شود.

## ۳. حفاظت در برابر CSRF، Brute-Force و تزریق
- **CSRF + Origin + Header Check**: در تمام درخواست‌های تغییردهنده (`POST`, `PATCH`, `DELETE`)، هدرهای `X-CSRF-Token`، `X-Requested-With: PartMan-CRM` و تطابق `Origin` با `Host` بررسی می‌شوند.
- **ضد Brute-Force**: مسدودسازی خودکار ۵ تلاش ناموفق در ۱۵ دقیقه بر اساس ترکیب نام کاربری + IP در جدول `login_attempts`.
- **Rate Limiting پایدار**: ثبت محدودیت درخواست در جدول `rate_limits` (برخلاف حافظه موقت، در تمام Workerهای Apache/LiteSpeed و PHP-FPM عمل می‌کند).
- **ضد SQL Injection**: استفاده ۱۰۰٪ از PDO Prepared Statements با `PDO::ATTR_EMULATE_PREPARES => false`.
- **ضد CSV Formula Injection**: خنثی‌سازی سلول‌های شروع‌شده با `=`, `+`, `-`, `@`, `\t`, `\r` هنگام خروجی Excel.
- **ضد Path Traversal**: محدودسازی دانلود بکاپ با الگوهای مجاز نام فایل و `realpath()` درون پوشه `storage/backups`.

## ۴. حفاظت پوشه‌های خصوصی روی هاست اشتراکی
- تمام پوشه‌های `app/`, `config/`, `database/`, `scripts/`, `storage/` دارای فایل اختصاصی `.htaccess` با دستور `Require all denied` (و معادل Apache 2.2) هستند.
- فایل `.htaccess` ریشه دسترسی مستقیم به `.env`, `*.sqlite`, `*.sql`, `*.log`, `*.md` و پوشه‌های بک‌اند را مسدود می‌کند.
- فهرست ۲۹ مخاطب محرمانه هرگز وارد فایل‌های باندل‌شده JavaScript (`public/assets/*.js`) نمی‌شود.
