# راهنمای پشتیبان‌گیری و بازیابی کنترل‌شده PartMan CRM V2.0

## ۱. انواع فایل‌های پشتیبان

در هر بار تهیه نسخه پشتیبان (از پنل مدیر یا اسکریپت CLI)، **دو فایل هم‌زمان** در پوشه خصوصی `storage/backups/` ذخیره می‌شود:
1. **بکاپ بومی پایگاه داده**:
   - در حالت **SQLite**: فایل `partman-backup-YYYY-MM-DDTHH-MM-SSZ.sqlite` تولیدشده با دستور تراکنشی **`VACUUM INTO`** (بدون نیاز به توقف سامانه).
   - در حالت **MySQL / MariaDB**: فایل `partman-backup-YYYY-MM-DDTHH-MM-SSZ.sql` تولیدشده کاملاً با **PHP PDO** (بدون نیاز به دسترسی `exec()` یا ابزار `mysqldump` که در بسیاری از هاست‌های اشتراکی غیرفعال است).
2. **اسنپ‌شات استاندارد قابل انتقال (JSON v2.0.0)**:
   - فایل `partman-snapshot-YYYY-MM-DDTHH-MM-SSZ.json` شامل تمام جداول کلیدی، قابل استفاده برای انتقال داده بین SQLite (XAMPP) و MySQL (هاست اشتراکی) یا بازیابی کنترل‌شده از داخل مرورگر.

## ۲. پشتیبان‌گیری دستی و خودکار

- **دستی از پنل مدیریت**: منوی **پشتیبان‌گیری ← تهیه بکاپ دستی فوری**.
- **خودکار در هاست اشتراکی لینوکس (cPanel / DirectAdmin Cron)**:
  ```bash
  0 2 * * * /usr/local/bin/php /home/USER/partman-crm/scripts/backup.php >> /home/USER/partman-crm/storage/logs/cron-backup.log 2>&1
  ```
- **خودکار در Windows (Task Scheduler)**:
  - Program: `C:\xampp\php\php.exe`
  - Arguments: `C:\xampp\htdocs\partman\scripts\backup.php`
  - Schedule: Daily at `02:00`
- **پاک‌سازی خودکار بکاپ‌های قدیمی**: بر اساس تنظیم `backup_retention_days` (پیش‌فرض ۳۰ روز).

## ۳. بازیابی کنترل‌شده (Controlled Restore)

### از طریق پنل مدیریت (مرورگر)
1. وارد منوی **پشتیبان‌گیری** شوید و فایل `partman-snapshot-*.json` معتبر (نسخه `2.0.0`) را انتخاب کنید.
2. تیک تأیید نهایی جایگزینی داده‌ها را بزنید و دکمه **«اجرای بازیابی کنترل‌شده»** را کلیک کنید.
3. سامانه **ابتدا به‌طور خودکار یک بکاپ ایمنی (Safety Backup)** از وضعیت فعلی ذخیره می‌کند، سپس در یک تراکنش واحد داده‌ها را جایگزین، یکپارچگی دیتابیس را بررسی و رخداد را در `audit_logs` ثبت می‌کند.

### از طریق خط فرمان (CLI)
```bash
php scripts/restore.php storage/backups/partman-snapshot-2026-01-01T02-00-00Z.json --confirm
```
