<?php

declare(strict_types=1);

/**
 * PartMan CRM V2.0 — Standalone PHP 8.2+ Automated Verification Suite
 * Run on Windows XAMPP or Linux PHP 8.2+ with:
 *   php tests/verify-php.php
 */

if (PHP_SAPI !== 'cli') {
    http_response_code(403);
    exit('CLI only');
}

$rootDir = dirname(__DIR__);
$tmpDir = sys_get_temp_dir() . DIRECTORY_SEPARATOR . 'partman-php-test-' . bin2hex(random_bytes(4));
mkdir($tmpDir . DIRECTORY_SEPARATOR . 'database', 0750, true);
mkdir($tmpDir . DIRECTORY_SEPARATOR . 'logs', 0750, true);
mkdir($tmpDir . DIRECTORY_SEPARATOR . 'backups', 0750, true);

// Bootstrap autoloader directly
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

$passed = 0;
$failed = 0;

function runCheck(string $name, callable $fn): void
{
    global $passed, $failed;
    try {
        $fn();
        $passed++;
        echo "  [PASS] {$name}\n";
    } catch (\Throwable $e) {
        $failed++;
        echo "  [FAIL] {$name}: {$e->getMessage()}\n";
    }
}

function assertTrue(bool $cond, string $msg): void
{
    if (!$cond) {
        throw new \RuntimeException($msg);
    }
}

echo "\n=== PartMan CRM V2.0 — PHP 8.2+ Verification Suite ===\n";

$testConfig = [
    'root_dir' => $rootDir,
    'base_path' => '',
    'storage_dir' => $tmpDir,
    'db_dir' => $tmpDir . DIRECTORY_SEPARATOR . 'database',
    'log_dir' => $tmpDir . DIRECTORY_SEPARATOR . 'logs',
    'backup_dir' => $tmpDir . DIRECTORY_SEPARATOR . 'backups',
    'db' => [
        'driver' => 'sqlite',
        'path' => $tmpDir . DIRECTORY_SEPARATOR . 'database' . DIRECTORY_SEPARATOR . 'test.sqlite',
        'host' => '',
        'port' => 3306,
        'database' => '',
        'username' => '',
        'password' => '',
    ],
];

$pdo = \PartMan\Database\Connection::createPdo($testConfig);

runCheck('1. Driver-aware env validation (SQLite needs no MySQL vars; MySQL needs no DB_PATH)', static function (): void {
    $sqliteErrs = \PartMan\Support\Env::validateDatabaseConfig(['driver' => 'sqlite']);
    assertTrue($sqliteErrs === [], 'SQLite should not require MySQL env vars');

    $mysqlMissing = \PartMan\Support\Env::validateDatabaseConfig(['driver' => 'mysql']);
    assertTrue(count($mysqlMissing) >= 3, 'MySQL should require host, database, username');

    $mysqlOk = \PartMan\Support\Env::validateDatabaseConfig([
        'driver' => 'mysql',
        'host' => '127.0.0.1',
        'port' => 3306,
        'database' => 'partman_crm',
        'username' => 'partman_user',
        'password' => 'secret',
    ]);
    assertTrue($mysqlOk === [], 'Valid MySQL config should not require DB_PATH');
});

runCheck('2. SQLite migrations + exact 29 confidential contacts seeder (idempotent)', static function () use ($pdo): void {
    \PartMan\Database\Migrator::migrate($pdo);
    $now = \PartMan\Support\Jalali::nowUtcIso();
    $ins = $pdo->prepare('INSERT INTO `users` (`full_name`, `username`, `password_hash`, `role`, `is_active`, `created_at`, `updated_at`) VALUES (?, ?, ?, ?, 1, ?, ?)');
    $ins->execute(['حسین مطیع', 'admin', \PartMan\Security\Auth::hashPassword('AdminPass2026'), 'admin', $now, $now]);
    $adminId = (int)$pdo->lastInsertId();
    $ins->execute(['سجاد حسنی', 'sajjad', \PartMan\Security\Auth::hashPassword('SajjadPass2026'), 'sales_agent', $now, $now]);

    $first = \PartMan\Database\Seeder::seedInitialContacts($pdo, $adminId);
    assertTrue($first['inserted'] === 29, "Expected 29 inserted contacts, got {$first['inserted']}");

    $second = \PartMan\Database\Seeder::seedInitialContacts($pdo, $adminId);
    assertTrue($second['inserted'] === 0 && $second['already_seeded'] === true, 'Seeder must be strictly idempotent');
});

runCheck('3. Mobile normalization (Persian digits, +98, 0098) & password policy', static function (): void {
    assertTrue(\PartMan\Validation\Validator::normalizeIranMobile('۰۹۱۵-۰۰۰-۱۱۱۱') === '09150001111', 'Persian digit normalization failed');
    assertTrue(\PartMan\Validation\Validator::normalizeIranMobile('+989370002222') === '09370002222', '+98 normalization failed');
    assertTrue(\PartMan\Validation\Validator::normalizeIranMobile('00989150003333') === '09150003333', '0098 normalization failed');
    assertTrue(\PartMan\Validation\Validator::validatePasswordStrength('123456') !== null, 'Weak password should fail');
    assertTrue(\PartMan\Validation\Validator::validatePasswordStrength('PartMan2026') === null, 'Strong password should pass');
});

runCheck('4. 3-Layer Idempotent Call Logging + Midnight Day-Change Guard', static function () use ($pdo, $testConfig): void {
    $queue = \PartMan\Services\QueueService::getDailyQueue($pdo);
    assertTrue($queue['stats']['eligible_total'] === 29, 'Queue should have 29 eligible contacts');
    $firstId = (int)$queue['pending'][0]['id'];
    $today = (string)$queue['server_date'];

    // Stale day must return 409 DAY_CHANGED
    $stale = \PartMan\Services\CallService::recordCall(
        $pdo, $testConfig['log_dir'], 2, 'سجاد حسنی', $firstId, 'interested', 'تست نیمه‌شب', null, '2020-01-01', 'idemp-stale-0001', 'req-1'
    );
    assertTrue($stale['status'] === 409 && ($stale['body']['code'] ?? '') === 'DAY_CHANGED', 'Expected 409 DAY_CHANGED');

    // First valid call -> 201
    $ok = \PartMan\Services\CallService::recordCall(
        $pdo, $testConfig['log_dir'], 2, 'سجاد حسنی', $firstId, 'interested', 'نیاز به لنت جلو', null, $today, 'idemp-call-0001', 'req-2'
    );
    assertTrue($ok['status'] === 201, 'Expected 201 Created');

    // Same idempotency key replay -> 201 with idempotent_replay=true
    $replay = \PartMan\Services\CallService::recordCall(
        $pdo, $testConfig['log_dir'], 2, 'سجاد حسنی', $firstId, 'interested', 'نیاز به لنت جلو', null, $today, 'idemp-call-0001', 'req-3'
    );
    assertTrue($replay['status'] === 201 && ($replay['body']['idempotent_replay'] ?? false) === true, 'Expected idempotent replay');

    // Different idempotency key same contact same day -> 409 ALREADY_CALLED_TODAY
    $dup = \PartMan\Services\CallService::recordCall(
        $pdo, $testConfig['log_dir'], 2, 'سجاد حسنی', $firstId, 'purchased', 'تلاش تکراری', null, $today, 'idemp-call-0002', 'req-4'
    );
    assertTrue($dup['status'] === 409 && ($dup['body']['code'] ?? '') === 'ALREADY_CALLED_TODAY', 'Expected 409 ALREADY_CALLED_TODAY');
});

runCheck('5. Login rate limiting (5 failures lock account+IP)', static function () use ($pdo): void {
    for ($i = 0; $i < 5; $i++) {
        \PartMan\Security\RateLimiter::recordLoginAttempt($pdo, 'admin', '10.0.0.9', false);
    }
    $check = \PartMan\Security\RateLimiter::checkLogin($pdo, 'admin', '10.0.0.9');
    assertTrue($check['allowed'] === false && $check['retry_after_seconds'] > 0, 'Expected login lockout after 5 failures');
});

runCheck('6. CSV Formula Injection protection + Backup & Restore round-trip', static function () use ($pdo, $testConfig): void {
    $safe = \PartMan\Support\Response::sanitizeCsvCell('=CMD("calc")');
    assertTrue(str_starts_with($safe, '"\'='), "CSV formula was not neutralized: {$safe}");

    $bk = \PartMan\Services\BackupService::createBackup(
        $pdo, $testConfig['backup_dir'], $testConfig['log_dir'], ['id' => 1, 'full_name' => 'حسین مطیع'], '127.0.0.1'
    );
    $jsonPath = $testConfig['backup_dir'] . DIRECTORY_SEPARATOR . $bk['json_file']['filename'];
    assertTrue(is_file($jsonPath), 'Backup JSON file not created');

    $snapshot = json_decode((string)file_get_contents($jsonPath), true);
    $res = \PartMan\Services\BackupService::restoreFromJsonSnapshot(
        $pdo, $testConfig['backup_dir'], $testConfig['log_dir'], $snapshot, ['id' => 1, 'full_name' => 'حسین مطیع'], '127.0.0.1'
    );
    assertTrue($res['contacts_restored'] === 29 && $res['calls_restored'] === 1, 'Restore counts mismatch');
});

echo "\nResults: {$passed} passed, {$failed} failed.\n";
exit($failed > 0 ? 1 : 0);
