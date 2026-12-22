# مستند پایگاه داده PartMan CRM V2.0 (SQLite و MySQL/MariaDB)

## ۱. پشتیبانی دوگانه واقعی (PDO)

تمام Migrationها، ایندکس‌ها، کلیدهای خارجی، محدودیت‌های یکتا و Queryها برای هر دو موتور به‌صورت مستقل و استاندارد پیاده‌سازی شده‌اند:

| ویژگی | حالت SQLite (XAMPP / Windows / Linux) | حالت MySQL / MariaDB (هاست اشتراکی / VPS) |
|---|---|---|
| درایور PHP | `pdo_sqlite` | `pdo_mysql` |
| موتور و کدگذاری | `PRAGMA journal_mode = WAL`, `foreign_keys = ON`, `busy_timeout = 5000` | `InnoDB`, `utf8mb4_unicode_ci`, `STRICT_TRANS_TABLES` |
| متغیرهای اجباری `.env` | `DB_DRIVER=sqlite` و اختیاری `DB_PATH` (متغیرهای MySQL اجباری نیستند) | `DB_DRIVER=mysql`, `DB_HOST`, `DB_PORT`, `DB_DATABASE`, `DB_USERNAME`, `DB_PASSWORD` (`DB_PATH` اجباری نیست) |
| فایل مرجع DDL | `database/schema.sqlite.sql` | `database/schema.mysql.sql` |
| روش بکاپ بومی | `VACUUM INTO` (بکاپ آنلاین تراکنشی) | Pure-PHP SQL Dump تراکنشی (بدون نیاز به `mysqldump` یا `exec()`) |

## ۲. جداول اصلی پایگاه داده (۱۲ جدول)

1. **`users`**: کاربران سیستم (`admin` و `sales_agent`) با هش امن `password_hash()`.
2. **`sessions`**: نشست‌های فعال با ذخیره هش `SHA-256` توکن و توکن CSRF اختصاصی هر نشست.
3. **`contacts`**: بانک مخاطبان با `UNIQUE(mobile)`، ترتیب ردیف (`sort_order`)، وضعیت فعال/غیرفعال نرم (`is_active`) و عدم حذف فیزیکی.
4. **`call_logs`**: ثبت تماس‌ها با محدودیت سخت پایگاه داده **`UNIQUE(contact_id, local_call_date)`** برای جلوگیری قطعی از ثبت تماس تکراری در یک روز عملیاتی (`Asia/Tehran`).
5. **`call_log_corrections`**: تاریخچه اصلاحات مدیریتی غیرمخرب روی تماس‌ها (حفظ وضعیت قبلی، وضعیت جدید، دلیل و مدیر اصلاح‌کننده).
6. **`contact_status_history`**: تاریخچه فعال/غیرفعال شدن مخاطبان برای بازسازی دقیق صف روزهای گذشته.
7. **`daily_queue_snapshots`**: اسنپ‌شات روزانه لیست مخاطبان واجد شرایط هر روز (به‌طوری‌که افزودن مخاطب جدید در آینده هرگز گزارش روزهای قبل را خراب نکند).
8. **`idempotency_requests`**: ذخیره کلید Idempotency و پاسخ ثبت‌شده برای خنثی‌سازی کامل کلیک مضاعف و Retry شبکه.
9. **`audit_logs`**: گزارش رخدادهای امنیتی و مدیریتی (Append-Only).
10. **`login_attempts`**: ثبت تلاش‌های ورود برای قفل موقت ضد Brute-Force (۵ خطا در ۱۵ دقیقه).
11. **`rate_limits`**: سطل‌های محدودیت نرخ عملیاتی در دیتابیس (سازگار با PHP-FPM / Apache Multi-Worker).
12. **`settings`** و **`schema_migrations`**: تنظیمات سامانه و نسخه‌بندی Migrationها.

## ۳. قوانین بذر اولیه (۲۹ مخاطب پارت‌من)

- فهرست دقیق ۲۹ مخاطب محرمانه صرفاً در فایل سمت سرور `app/Database/Seeder.php` نگهداری می‌شود و در هیچ فایل JavaScript عمومی وجود ندارد.
- اجرا به‌صورت Idempotent (`INSERT OR IGNORE` در SQLite و `INSERT IGNORE` در MySQL) همراه با کلید کنترلی `seeded_v2 = true` انجام می‌شود.
