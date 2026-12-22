<?php

declare(strict_types=1);

/**
 * PartMan CRM V2.0 — CLI Controlled Restore Script (JSON v2.0.0 Snapshot)
 * Usage:
 *   php scripts/restore.php /path/to/partman-snapshot-YYYY-MM-DDTHH-MM-SSZ.json --confirm
 */

if (PHP_SAPI !== 'cli') {
    http_response_code(403);
    exit('CLI only');
}

if ($argc < 3 || !in_array('--confirm', $argv, true)) {
    fwrite(STDERR, "Usage: php scripts/restore.php <path-to-snapshot.json> --confirm\n");
    exit(1);
}

$snapshotPath = $argv[1];
if (!is_file($snapshotPath) || !is_readable($snapshotPath)) {
    fwrite(STDERR, "Error: Snapshot file not found or unreadable: {$snapshotPath}\n");
    exit(1);
}

/** @var array<string, mixed> $appConfig */
$appConfig = require dirname(__DIR__) . DIRECTORY_SEPARATOR . 'app' . DIRECTORY_SEPARATOR . 'bootstrap.php';

try {
    $raw = (string)file_get_contents($snapshotPath);
    $payload = json_decode($raw, true);

    $pdo = \PartMan\Database\Connection::connect($appConfig);
    \PartMan\Database\Migrator::migrate($pdo);

    $adminRow = $pdo->query("SELECT `id`, `full_name` FROM `users` WHERE `role` = 'admin' ORDER BY `id` ASC LIMIT 1")->fetch();
    $actor = is_array($adminRow)
        ? ['id' => (int)$adminRow['id'], 'full_name' => (string)$adminRow['full_name']]
        : ['id' => 1, 'full_name' => 'CLI Admin'];

    $result = \PartMan\Services\BackupService::restoreFromJsonSnapshot(
        $pdo,
        (string)$appConfig['backup_dir'],
        (string)$appConfig['log_dir'],
        $payload,
        $actor,
        '127.0.0.1'
    );

    echo json_encode([
        'status' => 'ok',
        'contacts_restored' => $result['contacts_restored'],
        'calls_restored' => $result['calls_restored'],
        'pre_restore_safety_backup' => $result['safety_backup'],
    ], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES) . PHP_EOL;
    exit(0);
} catch (\Throwable $e) {
    fwrite(STDERR, 'Restore failed: ' . $e->getMessage() . PHP_EOL);
    exit(1);
}
