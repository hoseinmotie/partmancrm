<?php

declare(strict_types=1);

/**
 * PartMan CRM V2.0 — CLI Automated Backup Script
 * Usage (Linux cPanel Cron / VPS Cron):
 *   0 2 * * * /usr/local/bin/php /home/USER/partman-crm/scripts/backup.php >> /home/USER/partman-crm/storage/logs/cron-backup.log 2>&1
 * Usage (Windows Task Scheduler / XAMPP):
 *   C:\xampp\php\php.exe C:\xampp\htdocs\partman-crm\scripts\backup.php
 */

if (PHP_SAPI !== 'cli') {
    http_response_code(403);
    exit('CLI only');
}

/** @var array<string, mixed> $appConfig */
$appConfig = require dirname(__DIR__) . DIRECTORY_SEPARATOR . 'app' . DIRECTORY_SEPARATOR . 'bootstrap.php';

try {
    $pdo = \PartMan\Database\Connection::connect($appConfig);
    \PartMan\Database\Migrator::migrate($pdo);

    $result = \PartMan\Services\BackupService::createBackup(
        $pdo,
        (string)$appConfig['backup_dir'],
        (string)$appConfig['log_dir'],
        ['id' => null, 'full_name' => 'Cron Scheduler'],
        '127.0.0.1'
    );

    echo json_encode([
        'status' => 'ok',
        'timestamp_utc' => \PartMan\Support\Jalali::nowUtcIso(),
        'driver' => $appConfig['db']['driver'],
        'primary_file' => $result['primary_file']['filename'],
        'json_file' => $result['json_file']['filename'],
    ], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES) . PHP_EOL;
    exit(0);
} catch (\Throwable $e) {
    fwrite(STDERR, 'Backup failed: ' . $e->getMessage() . PHP_EOL);
    exit(1);
}
