# راهنمای استقرار PartMan CRM V2.0 (هاست اشتراکی لینوکس، XAMPP و VPS)

---

## سناریو ۱: استقرار روی هاست اشتراکی لینوکس (cPanel / DirectAdmin — Apache یا LiteSpeed)

**بدون نیاز به SSH، بدون نیاز به Node.js، بدون نیاز به Composer.**

### گام ۱ — ساخت پایگاه داده MySQL / MariaDB
1. وارد cPanel یا DirectAdmin شوید و بخش **MySQL Databases** را باز کنید.
2. یک پایگاه داده جدید بسازید (مثلاً `cpaneluser_partman`).
3. یک کاربر دیتابیس با رمز عبور قوی بسازید و آن را با دسترسی **ALL PRIVILEGES** به پایگاه داده متصل کنید.

### گام ۲ — بررسی نسخه PHP
1. در پنل هاست وارد **Select PHP Version / MultiPHP Manager** شوید.
2. نسخه **PHP 8.2** یا بالاتر (8.3 / 8.4) را انتخاب کنید.
3. از فعال بودن افزونه‌های زیر اطمینان حاصل کنید:
   - `pdo` و `pdo_mysql` (و در صورت تمایل به استفاده از SQLite: `pdo_sqlite`)
   - `mbstring`، `openssl`، `json`، `session`

### گام ۳ — آپلود و استخراج بسته Production
1. وارد **File Manager** شوید.
   - برای دامنه اصلی: وارد `public_html/` شوید.
   - برای ساب‌دامین (توصیه‌شده، مثلاً `crm.partman.ir`): وارد پوشه ساب‌دامین شوید.
   - برای ساب‌دایرکتوری (مثلاً `partman.ir/partman`): پوشه `public_html/partman/` را بسازید.
2. فایل **`PartMan-CRM-v2.0-PRODUCTION.zip`** را آپلود و **Extract** کنید.
3. بررسی کنید فایل‌های مخفی (Dotfiles مثل `.htaccess`) نمایش داده و استخراج شده باشند (در cPanel گزینه *Show Hidden Files* را فعال کنید).

### گام ۴ — تنظیم DocumentRoot (در صورت امکان)
- **حالت ایده‌آل (ساب‌دامین یا Addon Domain)**: مسیر DocumentRoot ساب‌دامین را روی پوشه `public` تنظیم کنید (مثلاً `/home/USER/crm.partman.ir/public`).
- **حالت هاست اشتراکی استاندارد (`public_html` غیرقابل تغییر)**: هیچ تغییری لازم نیست! فایل‌های `index.php` و `.htaccess` موجود در ریشه، دسترسی مستقیم وب به پوشه‌های خصوصی (`app/`, `config/`, `database/`, `scripts/`, `storage/`, `.env`) را با خطای `403 Forbidden` مسدود و درخواست‌های سامانه را امن به `public/` هدایت می‌کنند.

### گام ۵ — تنظیم مجوزها (Permissions)
- پوشه‌های `storage/`، `storage/database/`، `storage/logs/`، `storage/backups/`: مجوز `750` (یا در برخی هاست‌های suPHP برابر `755`).
- فایل `.env` پس از ایجاد خودکار توسط نصب‌کننده: مجوز `640` (یا `600`).

### گام ۶ — اجرای نصب‌کننده هوشمند (Installation Wizard)
1. آدرس سامانه را در مرورگر باز کنید (ترجیحاً با `https://`).
2. در مرحله ۱ پیش‌نیازهای PHP و مجوز نوشتن را بررسی کنید.
3. در مرحله ۲ گزینه **هاست اشتراکی لینوکس (MySQL / MariaDB)** را انتخاب و اطلاعات دیتابیس مرحله ۱ را وارد کنید؛ سپس دکمه **«آزمایش اتصال به پایگاه داده»** را بزنید.
4. در مرحله ۳ رمزهای عبور قوی برای **حسین مطیع (`admin`)** و **سجاد حسنی (`sajjad`)** تعیین کنید.
5. پس از تکمیل، جداول MySQL ساخته شده، ۲۹ مخاطب اولیه پارت‌من ثبت شده، فایل `.env` ذخیره و نصب‌کننده برای همیشه قفل می‌شود.

### گام ۷ — تنظیم بکاپ خودکار روزانه (cPanel Cron Jobs)
در بخش **Cron Jobs** پنل هاست، یک کار زمان‌بندی‌شده روزانه (مثلاً ساعت ۰۲:۰۰ بامداد) اضافه کنید:
```bash
0 2 * * * /usr/local/bin/php /home/USER/path-to-crm/scripts/backup.php >> /home/USER/path-to-crm/storage/logs/cron-backup.log 2>&1
```

### گام ۸ — آزمون امنیتی پس از استقرار
- باز کردن `https://your-domain/.env` باید کد **403** یا **404** برگرداند.
- باز کردن `https://your-domain/storage/database/partman.sqlite` باید کد **403** برگرداند.
- باز کردن `https://your-domain/api/health` باید فقط `{"status":"ok"}` برگرداند.

---

## سناریو ۲: نصب روی Windows با XAMPP (بدون نیاز به MySQL)

1. **XAMPP با PHP 8.2 یا بالاتر** را نصب کنید.
2. در فایل `C:\xampp\php\php.ini` مطمئن شوید خط‌های زیر از حالت کامنت خارج (بدون `;`) باشند:
   ```ini
   extension=pdo_sqlite
   extension=sqlite3
   extension=mbstring
   extension=openssl
   ```
3. فایل **`PartMan-CRM-v2.0-PRODUCTION.zip`** را در مسیر `C:\xampp\htdocs\partman` استخراج کنید.
4. در **XAMPP Control Panel** فقط سرویس **Apache** را Start کنید (نیازی به روشن کردن MySQL نیست).
5. مرورگر را روی `http://localhost/partman` باز کنید.
6. در نصب‌کننده هوشمند گزینه **ویندوز / XAMPP (SQLite)** را انتخاب کنید — هیچ فیلد MySQL اجباری نیست!
7. برای دسترسی از گوشی یا سیستم دیگر در **شبکه داخلی LAN**:
   - در Windows Firewall پورت `80` را فقط برای شبکه خصوصی (Private Network) باز کنید.
   - از IP داخلی کامپیوتر میزبان استفاده کنید (مثلاً `http://192.168.1.20/partman`).

---

## سناریو ۳: پیکربندی Nginx (برای سرور VPS لینوکس)

در صورت استفاده از Nginx + PHP-FPM به‌جای Apache، بلوک امنیتی زیر را در Server Block اضافه کنید:

```nginx
root /var/www/partman-crm/public;
index index.php;

location ~ /\. {
    deny all;
}

location / {
    try_files $uri $uri/ /index.php?$query_string;
}

location ~ \.php$ {
    include fastcgi_params;
    fastcgi_pass unix:/run/php/php8.2-fpm.sock;
    fastcgi_param SCRIPT_FILENAME $realpath_root$fastcgi_script_name;
}
```
