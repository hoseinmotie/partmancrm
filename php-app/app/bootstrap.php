<?php

declare(strict_types=1);

/**
 * PartMan CRM V2.0 — Zero-Dependency PHP 8.2+ Bootstrap
 * No Composer required at runtime on Linux Shared Hosting or Windows XAMPP.
 */

if (PHP_VERSION_ID < 80200) {
    if (PHP_SAPI === 'cli') {
        fwrite(STDERR, "PartMan CRM V2.0 requires PHP 8.2 or higher.\n");
        exit(1);
    }
    http_response_code(500);
    header('Content-Type: application/json; charset=utf-8');
    echo json_encode([
        'error' => 'نسخه PHP سرور کمتر از ۸.۲ است. لطفاً از پنل هاست نسخه PHP 8.2 یا بالاتر را انتخاب کنید.',
        'code' => 'PHP_VERSION_UNSUPPORTED',
    ], JSON_UNESCAPED_UNICODE);
    exit;
}

date_default_timezone_set('UTC');

$rootDir = dirname(__DIR__);

// Zero-dependency PSR-4 autoloader for PartMan\* namespace
spl_autoload_register(static function (string $class) use ($rootDir): void {
    $prefix = 'PartMan\\';
    if (!str_starts_with($class, $prefix)) {
        return;
    }
    $relative = substr($class, strlen($prefix));
    $file = $rootDir . DIRECTORY_SEPARATOR . 'app' . DIRECTORY_SEPARATOR . str_replace('\\', DIRECTORY_SEPARATOR, $relative) . '.php';
    if (is_file($file)) {
        require_once $file;
    }
});

\PartMan\Support\Env::load($rootDir);

$configBuilder = require $rootDir . DIRECTORY_SEPARATOR . 'config' . DIRECTORY_SEPARATOR . 'app.php';
/** @var array<string, mixed> $appConfig */
$appConfig = $configBuilder($rootDir);

// Ensure private storage directories exist
foreach (['storage_dir', 'db_dir', 'log_dir', 'backup_dir'] as $dirKey) {
    $dirPath = (string)$appConfig[$dirKey];
    if (!is_dir($dirPath)) {
        @mkdir($dirPath, 0750, true);
    }
}

return $appConfig;
