<?php

declare(strict_types=1);

namespace PartMan\Support;

/**
 * Lightweight .env loader and driver-aware environment validator.
 * Zero external dependencies. Works identically on Windows and Linux.
 */
final class Env
{
    /** @var array<string, string> */
    private static array $values = [];
    private static bool $loaded = false;

    public static function load(string $rootDir): void
    {
        if (self::$loaded) {
            return;
        }
        self::$loaded = true;

        $envFile = $rootDir . DIRECTORY_SEPARATOR . '.env';
        if (!is_file($envFile) || !is_readable($envFile)) {
            return;
        }

        $lines = file($envFile, FILE_IGNORE_NEW_LINES | FILE_SKIP_EMPTY_LINES);
        if (!is_array($lines)) {
            return;
        }

        foreach ($lines as $rawLine) {
            $line = trim($rawLine);
            if ($line === '' || str_starts_with($line, '#')) {
                continue;
            }
            $eqPos = strpos($line, '=');
            if ($eqPos === false) {
                continue;
            }
            $key = trim(substr($line, 0, $eqPos));
            $val = trim(substr($line, $eqPos + 1));

            if ($key === '') {
                continue;
            }

            // Strip surrounding single or double quotes
            if (
                (str_starts_with($val, '"') && str_ends_with($val, '"') && strlen($val) >= 2) ||
                (str_starts_with($val, "'") && str_ends_with($val, "'") && strlen($val) >= 2)
            ) {
                $val = substr($val, 1, -1);
            }

            self::$values[$key] = $val;
        }
    }

    public static function reload(string $rootDir): void
    {
        self::$values = [];
        self::$loaded = false;
        self::load($rootDir);
    }

    public static function get(string $key, string $default = ''): string
    {
        if (array_key_exists($key, self::$values)) {
            return self::$values[$key];
        }
        $serverVal = $_ENV[$key] ?? $_SERVER[$key] ?? getenv($key);
        if (is_string($serverVal) && $serverVal !== '') {
            return $serverVal;
        }
        return $default;
    }

    public static function getBool(string $key, bool $default = false): bool
    {
        $raw = strtolower(trim(self::get($key, $default ? 'true' : 'false')));
        return in_array($raw, ['1', 'true', 'yes', 'on'], true);
    }

    public static function getInt(string $key, int $default): int
    {
        $raw = trim(self::get($key, ''));
        if ($raw === '' || !is_numeric($raw)) {
            return $default;
        }
        return (int)$raw;
    }

    /**
     * Driver-aware environment validation (§3 & §8.6):
     * - When DB_DRIVER=sqlite, DB_HOST/DB_PORT/DB_DATABASE/DB_USERNAME/DB_PASSWORD are NOT required.
     * - When DB_DRIVER=mysql, DB_PATH is NOT required.
     *
     * @param array<string, mixed> $config
     * @return string[] List of Persian validation errors (empty if valid)
     */
    public static function validateDatabaseConfig(array $config): array
    {
        $driver = strtolower(trim((string)($config['driver'] ?? 'sqlite')));
        $errors = [];

        if (!in_array($driver, ['sqlite', 'mysql'], true)) {
            $errors[] = 'نوع پایگاه داده باید sqlite یا mysql باشد.';
            return $errors;
        }

        if ($driver === 'mysql') {
            if (trim((string)($config['host'] ?? '')) === '') {
                $errors[] = 'در حالت MySQL/MariaDB، وارد کردن آدرس سرور دیتابیس (DB_HOST) الزامی است.';
            }
            if (trim((string)($config['database'] ?? '')) === '') {
                $errors[] = 'در حالت MySQL/MariaDB، وارد کردن نام پایگاه داده (DB_DATABASE) الزامی است.';
            }
            if (trim((string)($config['username'] ?? '')) === '') {
                $errors[] = 'در حالت MySQL/MariaDB، وارد کردن نام کاربری پایگاه داده (DB_USERNAME) الزامی است.';
            }
            $port = (int)($config['port'] ?? 3306);
            if ($port < 1 || $port > 65535) {
                $errors[] = 'پورت پایگاه داده معتبر نیست.';
            }
        }

        return $errors;
    }

    /**
     * Safely writes the private .env file during Installation Wizard.
     *
     * @param array<string, string> $pairs
     */
    public static function writeEnvFile(string $rootDir, array $pairs): void
    {
        $lines = [
            '# PartMan CRM V2.0 — Generated Private Environment Configuration',
            '# Never expose this file to the public web.',
            '',
        ];

        foreach ($pairs as $key => $val) {
            $safeKey = preg_replace('/[^A-Z0-9_]/', '', strtoupper($key)) ?? '';
            if ($safeKey === '') {
                continue;
            }
            $cleanVal = str_replace(["\r", "\n"], '', $val);
            $needsQuotes = preg_match('/[\s#"\']/', $cleanVal) === 1;
            $formatted = $needsQuotes ? '"' . str_replace('"', '\"', $cleanVal) . '"' : $cleanVal;
            $lines[] = $safeKey . '=' . $formatted;
        }

        $envPath = $rootDir . DIRECTORY_SEPARATOR . '.env';
        $content = implode(PHP_EOL, $lines) . PHP_EOL;
        $written = @file_put_contents($envPath, $content, LOCK_EX);
        if ($written === false) {
            throw new \RuntimeException('امکان نوشتن فایل تنظیمات خصوصی (.env) وجود ندارد. مجوز پوشه را بررسی کنید.');
        }
        @chmod($envPath, 0640);
        self::reload($rootDir);
    }
}
