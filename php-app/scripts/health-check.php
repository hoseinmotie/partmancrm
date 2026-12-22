<?php

declare(strict_types=1);

/**
 * PartMan CRM V2.0 — CLI Health Check Script
 * Usage: php scripts/health-check.php
 */

if (PHP_SAPI !== 'cli') {
    http_response_code(403);
    exit('CLI only');
}

/** @var array<string, mixed> $appConfig */
$appConfig = require dirname(__DIR__) . DIRECTORY_SEPARATOR . 'app' . DIRECTORY_SEPARATOR . 'bootstrap.php';

try {
    $pdo = \PartMan\Database\Connection::connect($appConfig);
    $ok = (int)$pdo->query('SELECT 1')->fetchColumn() === 1;
    $driver = strtolower((string)$pdo->getAttribute(PDO::ATTR_DRIVER_NAME));
    $integrity = $driver === 'sqlite' ? (string)$pdo->query('PRAGMA integrity_check')->fetchColumn() : 'ok';

    $writable = is_writable((string)$appConfig['storage_dir'])
        && is_writable((string)$appConfig['backup_dir'])
        && is_writable((string)$appConfig['log_dir']);

    $healthy = $ok && $integrity === 'ok' && $writable;
    echo json_encode([
        'status' => $healthy ? 'healthy' : 'degraded',
        'php_version' => PHP_VERSION,
        'driver' => $driver,
        'integrity' => $integrity,
        'storage_writable' => $writable,
        'tehran_date' => \PartMan\Support\Jalali::tehranDate(),
    ], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES) . PHP_EOL;

    exit($healthy ? 0 : 1);
} catch (\Throwable $e) {
    fwrite(STDERR, json_encode(['status' => 'error', 'message' => $e->getMessage()]) . PHP_EOL);
    exit(1);
}
