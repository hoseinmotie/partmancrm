<?php

declare(strict_types=1);

namespace PartMan\Controllers;

use PDO;
use PDOException;
use PartMan\Database\Connection;
use PartMan\Database\Migrator;
use PartMan\Database\Seeder;
use PartMan\Security\AuditLogger;
use PartMan\Security\Auth;
use PartMan\Security\RateLimiter;
use PartMan\Services\BackupService;
use PartMan\Services\CallService;
use PartMan\Services\QueueService;
use PartMan\Services\ReportService;
use PartMan\Support\Env;
use PartMan\Support\Jalali;
use PartMan\Support\Logger;
use PartMan\Support\Response;
use PartMan\Validation\Validator;

/**
 * Pure PHP 8.2+ REST API Router for PartMan CRM V2.0.
 * Implements 100% of backend operational logic directly in PHP + PDO (SQLite & MySQL/MariaDB).
 */
final class ApiRouter
{
    /** @var array<string, mixed> */
    private array $config;
    private string $requestId;

    /**
     * @param array<string, mixed> $config
     */
    public function __construct(array $config)
    {
        $this->config = $config;
        $this->requestId = bin2hex(random_bytes(16));
    }

    public function handle(string $method, string $routePath): never
    {
        Response::sendSecurityHeaders(true);
        header('X-Request-Id: ' . $this->requestId);

        $upperMethod = strtoupper($method);
        $path = '/' . trim($routePath, '/');

        if ($upperMethod === 'OPTIONS') {
            http_response_code(204);
            exit;
        }

        try {
            // 1. Public Health Check (minimal response, zero internal disclosure)
            if ($upperMethod === 'GET' && $path === '/api/health') {
                $this->handlePublicHealth();
            }

            // 2. Installation Wizard Endpoints (work even before DB/.env is configured)
            if ($upperMethod === 'GET' && $path === '/api/setup/status') {
                $this->handleSetupStatus();
            }
            if ($upperMethod === 'POST' && $path === '/api/setup/test-db') {
                $this->handleSetupTestDb();
            }
            if ($upperMethod === 'POST' && $path === '/api/setup/complete') {
                $this->handleSetupComplete();
            }

            // All remaining endpoints require active database connection
            $pdo = $this->connectAndMigrate();

            // 3. Authentication
            if ($upperMethod === 'POST' && $path === '/api/auth/login') {
                $this->handleLogin($pdo);
            }
            if ($upperMethod === 'GET' && $path === '/api/auth/me') {
                $this->handleMe($pdo);
            }
            if ($upperMethod === 'POST' && $path === '/api/auth/logout') {
                $this->handleLogout($pdo);
            }

            // 4. Daily Queue & Call Logging
            if ($upperMethod === 'GET' && $path === '/api/queue/today') {
                $ctx = Auth::requireAuth($pdo, $upperMethod);
                RateLimiter::enforceBucket($pdo, 'reads', (string)$ctx['user']['id'], 120, 60);
                Response::json(QueueService::getDailyQueue($pdo));
            }
            if ($upperMethod === 'GET' && $path === '/api/queue/next') {
                $ctx = Auth::requireAuth($pdo, $upperMethod);
                RateLimiter::enforceBucket($pdo, 'reads', (string)$ctx['user']['id'], 120, 60);
                $queue = QueueService::getDailyQueue($pdo);
                Response::json([
                    'server_date' => $queue['server_date'],
                    'stats' => $queue['stats'],
                    'next_contact' => $queue['pending'][0] ?? null,
                ]);
            }
            if ($upperMethod === 'POST' && $path === '/api/calls') {
                $this->handleCreateCall($pdo);
            }
            if ($upperMethod === 'GET' && $path === '/api/calls') {
                $this->handleListCalls($pdo);
            }
            if ($upperMethod === 'POST' && preg_match('#^/api/admin/calls/(\d+)/correction$#', $path, $m) === 1) {
                $this->handleCallCorrection($pdo, (int)$m[1]);
            }

            // 5. Contacts Bank
            if ($upperMethod === 'GET' && $path === '/api/contacts') {
                $ctx = Auth::requireAuth($pdo, $upperMethod);
                RateLimiter::enforceBucket($pdo, 'reads', (string)$ctx['user']['id'], 120, 60);
                Response::json(ReportService::listContacts($pdo, $_GET));
            }
            if ($upperMethod === 'POST' && $path === '/api/contacts') {
                $this->handleCreateContact($pdo);
            }
            if ($upperMethod === 'GET' && preg_match('#^/api/contacts/(\d+)$#', $path, $m) === 1) {
                $ctx = Auth::requireAuth($pdo, $upperMethod);
                RateLimiter::enforceBucket($pdo, 'reads', (string)$ctx['user']['id'], 120, 60);
                $id = (int)$m[1];
                $contact = QueueService::getContactById($pdo, $id);
                if ($contact === null) {
                    Response::json(['error' => 'مخاطب مورد نظر یافت نشد.'], 404);
                }
                Response::json([
                    'contact' => $contact,
                    'history' => CallService::getContactHistory($pdo, $id),
                ]);
            }
            if ($upperMethod === 'GET' && preg_match('#^/api/contacts/(\d+)/history$#', $path, $m) === 1) {
                $ctx = Auth::requireAuth($pdo, $upperMethod);
                RateLimiter::enforceBucket($pdo, 'reads', (string)$ctx['user']['id'], 120, 60);
                Response::json(['history' => CallService::getContactHistory($pdo, (int)$m[1])]);
            }
            if ($upperMethod === 'PATCH' && preg_match('#^/api/contacts/(\d+)$#', $path, $m) === 1) {
                $this->handleUpdateContact($pdo, (int)$m[1]);
            }
            if ($upperMethod === 'POST' && preg_match('#^/api/admin/contacts/(\d+)/status$#', $path, $m) === 1) {
                $this->handleToggleContactStatus($pdo, (int)$m[1]);
            }

            // 6. Follow-Ups
            if ($upperMethod === 'GET' && $path === '/api/follow-ups') {
                $ctx = Auth::requireAuth($pdo, $upperMethod);
                RateLimiter::enforceBucket($pdo, 'reads', (string)$ctx['user']['id'], 120, 60);
                Response::json(ReportService::getFollowUps($pdo));
            }

            // 7. Dashboard & Reports
            if ($upperMethod === 'GET' && $path === '/api/dashboard') {
                $ctx = Auth::requireAuth($pdo, $upperMethod);
                Auth::requireAdmin($pdo, $this->logDir(), $ctx['user'], $path, $upperMethod);
                RateLimiter::enforceBucket($pdo, 'reads', (string)$ctx['user']['id'], 120, 60);
                $preset = is_string($_GET['preset'] ?? null) ? $_GET['preset'] : 'today';
                $from = is_string($_GET['from'] ?? null) ? $_GET['from'] : null;
                $to = is_string($_GET['to'] ?? null) ? $_GET['to'] : null;
                Response::json(ReportService::getDashboard($pdo, $preset, $from, $to));
            }
            if ($upperMethod === 'GET' && $path === '/api/reports/daily') {
                $ctx = Auth::requireAuth($pdo, $upperMethod);
                Auth::requireAdmin($pdo, $this->logDir(), $ctx['user'], $path, $upperMethod);
                RateLimiter::enforceBucket($pdo, 'reads', (string)$ctx['user']['id'], 120, 60);
                $dateParam = is_string($_GET['date'] ?? null) ? $_GET['date'] : Jalali::tehranDate();
                if (preg_match('/^\d{4}-\d{2}-\d{2}$/', $dateParam) !== 1) {
                    Response::json(['error' => 'فرمت تاریخ معتبر نیست (YYYY-MM-DD).'], 400);
                }
                Response::json(ReportService::getDailyHistoricalReport($pdo, $dateParam));
            }
            if ($upperMethod === 'GET' && $path === '/api/reports/period') {
                $ctx = Auth::requireAuth($pdo, $upperMethod);
                RateLimiter::enforceBucket($pdo, 'reads', (string)$ctx['user']['id'], 120, 60);
                $preset = is_string($_GET['preset'] ?? null) ? $_GET['preset'] : 'last_7_days';
                $from = is_string($_GET['from'] ?? null) ? $_GET['from'] : null;
                $to = is_string($_GET['to'] ?? null) ? $_GET['to'] : null;
                $earliestRow = $pdo->query('SELECT MIN(`local_call_date`) AS d FROM `call_logs`')->fetch();
                $earliest = is_array($earliestRow) && is_string($earliestRow['d'] ?? null) ? $earliestRow['d'] : null;
                $range = Jalali::resolveTehranDateRange($preset, $from, $to, $earliest);
                $onlyUid = $ctx['user']['role'] === 'admin' ? null : (int)$ctx['user']['id'];
                Response::json(ReportService::getPerformanceReport($pdo, $range['from'], $range['to'], $onlyUid));
            }

            // 8. Exports (Admin-only)
            if ($upperMethod === 'GET' && preg_match('#^/api/exports/([a-z-]+)$#', $path, $m) === 1) {
                $this->handleExport($pdo, $m[1]);
            }

            // 9. Admin: Users Management
            if ($upperMethod === 'GET' && $path === '/api/admin/users') {
                $ctx = Auth::requireAuth($pdo, $upperMethod);
                Auth::requireAdmin($pdo, $this->logDir(), $ctx['user'], $path, $upperMethod);
                $rows = $pdo->query(
                    'SELECT `id`, `full_name`, `username`, `role`, `is_active`, `created_at`, `updated_at`
                     FROM `users` ORDER BY `id` ASC'
                )->fetchAll();
                $users = array_map(static fn(array $u): array => [
                    'id' => (int)$u['id'],
                    'full_name' => (string)$u['full_name'],
                    'username' => (string)$u['username'],
                    'role' => (string)$u['role'],
                    'is_active' => (int)$u['is_active'] === 1,
                    'created_at' => (string)$u['created_at'],
                    'updated_at' => (string)$u['updated_at'],
                ], $rows);
                Response::json(['users' => $users]);
            }
            if ($upperMethod === 'POST' && $path === '/api/admin/users') {
                $this->handleCreateUser($pdo);
            }
            if ($upperMethod === 'PATCH' && preg_match('#^/api/admin/users/(\d+)$#', $path, $m) === 1) {
                $this->handleUpdateUser($pdo, (int)$m[1]);
            }
            if ($upperMethod === 'POST' && preg_match('#^/api/admin/users/(\d+)/reset-password$#', $path, $m) === 1) {
                $this->handleResetPassword($pdo, (int)$m[1]);
            }

            // 10. Admin: Backups, Restore, Audit Logs, Health, Settings
            if ($upperMethod === 'GET' && $path === '/api/admin/backups') {
                $ctx = Auth::requireAuth($pdo, $upperMethod);
                Auth::requireAdmin($pdo, $this->logDir(), $ctx['user'], $path, $upperMethod);
                Response::json([
                    'last_backup_at' => Connection::getSetting($pdo, 'last_backup_at', ''),
                    'last_backup_status' => Connection::getSetting($pdo, 'last_backup_status', 'never'),
                    'retention_days' => max(1, (int)Connection::getSetting($pdo, 'backup_retention_days', '30')),
                    'scheduled_cron_active' => false,
                    'backups' => BackupService::listBackups($this->backupDir()),
                ]);
            }
            if ($upperMethod === 'POST' && $path === '/api/admin/backups') {
                $ctx = Auth::requireAuth($pdo, $upperMethod);
                Auth::requireAdmin($pdo, $this->logDir(), $ctx['user'], $path, $upperMethod);
                RateLimiter::enforceBucket($pdo, 'exports', (string)$ctx['user']['id'], 12, 60);
                $res = BackupService::createBackup(
                    $pdo,
                    $this->backupDir(),
                    $this->logDir(),
                    ['id' => (int)$ctx['user']['id'], 'full_name' => (string)$ctx['user']['full_name']],
                    Auth::clientIp()
                );
                Response::json(['ok' => true, ...$res], 201);
            }
            if ($upperMethod === 'GET' && preg_match('#^/api/admin/backups/([^/]+)/download$#', $path, $m) === 1) {
                $ctx = Auth::requireAuth($pdo, $upperMethod);
                Auth::requireAdmin($pdo, $this->logDir(), $ctx['user'], $path, $upperMethod);
                $filename = rawurldecode($m[1]);
                $fullPath = BackupService::resolveSafePath($this->backupDir(), $filename);
                if ($fullPath === null) {
                    Response::json(['error' => 'فایل پشتیبان یافت نشد.'], 404);
                }
                AuditLogger::record(
                    $pdo,
                    $this->logDir(),
                    (int)$ctx['user']['id'],
                    (string)$ctx['user']['full_name'],
                    'backup_downloaded',
                    'backup',
                    $filename,
                    'success',
                    "دانلود فایل پشتیبان {$filename}",
                    Auth::clientIp()
                );
                Response::fileDownload($fullPath, $filename);
            }
            if ($upperMethod === 'POST' && $path === '/api/admin/backups/restore') {
                $ctx = Auth::requireAuth($pdo, $upperMethod);
                Auth::requireAdmin($pdo, $this->logDir(), $ctx['user'], $path, $upperMethod);
                $body = $this->readJsonBody(10 * 1024 * 1024);
                if (($body['confirm'] ?? false) !== true) {
                    Response::json(['error' => 'تأیید نهایی مدیر برای بازیابی الزامی است.'], 400);
                }
                try {
                    $res = BackupService::restoreFromJsonSnapshot(
                        $pdo,
                        $this->backupDir(),
                        $this->logDir(),
                        $body['snapshot'] ?? null,
                        ['id' => (int)$ctx['user']['id'], 'full_name' => (string)$ctx['user']['full_name']],
                        Auth::clientIp()
                    );
                    Response::json(['ok' => true, 'message' => 'بازیابی اطلاعات با موفقیت انجام شد.', ...$res]);
                } catch (\InvalidArgumentException $e) {
                    Response::json(['error' => $e->getMessage()], 400);
                }
            }
            if ($upperMethod === 'GET' && $path === '/api/admin/audit-logs') {
                $ctx = Auth::requireAuth($pdo, $upperMethod);
                Auth::requireAdmin($pdo, $this->logDir(), $ctx['user'], $path, $upperMethod);
                $limit = min(200, max(20, (int)($_GET['limit'] ?? 100)));
                $stmt = $pdo->prepare('SELECT * FROM `audit_logs` ORDER BY `id` DESC LIMIT ?');
                $stmt->bindValue(1, $limit, PDO::PARAM_INT);
                $stmt->execute();
                Response::json(['items' => $stmt->fetchAll()]);
            }
            if ($upperMethod === 'GET' && $path === '/api/admin/health') {
                $this->handleAdminHealth($pdo, $path, $upperMethod);
            }
            if ($upperMethod === 'GET' && $path === '/api/admin/settings') {
                $ctx = Auth::requireAuth($pdo, $upperMethod);
                Auth::requireAdmin($pdo, $this->logDir(), $ctx['user'], $path, $upperMethod);
                $rows = $pdo->query('SELECT `key`, `value` FROM `settings`')->fetchAll();
                $settings = [];
                foreach ($rows as $r) {
                    $settings[(string)$r['key']] = (string)$r['value'];
                }
                Response::json(['settings' => $settings]);
            }
            if ($upperMethod === 'PATCH' && $path === '/api/admin/settings') {
                $this->handleUpdateSettings($pdo, $path, $upperMethod);
            }

            Response::json(['error' => 'مسیر درخواستی یافت نشد.', 'code' => 'NOT_FOUND'], 404);
        } catch (\Throwable $e) {
            Logger::write($this->logDir(), 'ERROR', 'unhandled_api_error', [
                'request_id' => $this->requestId,
                'endpoint' => "{$upperMethod} {$path}",
                'error_code' => get_class($e),
            ]);
            Response::json([
                'error' => 'خطای داخلی سرور رخ داد. لطفاً مجدداً تلاش کنید.',
                'code' => 'INTERNAL_ERROR',
                'request_id' => $this->requestId,
            ], 500);
        }
    }

    // -------------------------------------------------------------------------
    // Helpers
    // -------------------------------------------------------------------------

    private function logDir(): string
    {
        return (string)$this->config['log_dir'];
    }

    private function backupDir(): string
    {
        return (string)$this->config['backup_dir'];
    }

    private function basePath(): string
    {
        return (string)$this->config['base_path'];
    }

    private function connectAndMigrate(): PDO
    {
        $pdo = Connection::connect($this->config);
        Migrator::migrate($pdo);
        return $pdo;
    }

    private function isSetupCompleted(?PDO $pdo): bool
    {
        if ($pdo === null) {
            return false;
        }
        try {
            if (Connection::getSetting($pdo, 'setup_completed', 'false') === 'true') {
                return true;
            }
            $cnt = (int)$pdo->query('SELECT COUNT(*) FROM `users`')->fetchColumn();
            return $cnt > 0;
        } catch (\Throwable) {
            return false;
        }
    }

    /**
     * @return array<string, mixed>
     */
    private function readJsonBody(int $maxBytes = 16384): array
    {
        $contentLength = (int)($_SERVER['CONTENT_LENGTH'] ?? 0);
        if ($contentLength > $maxBytes) {
            Response::json([
                'error' => 'حجم اطلاعات ارسالی بیش از حد مجاز است.',
                'code' => 'PAYLOAD_TOO_LARGE',
            ], 413);
        }

        $raw = file_get_contents('php://input');
        if ($raw === false || trim($raw) === '') {
            return [];
        }
        if (strlen($raw) > $maxBytes) {
            Response::json([
                'error' => 'حجم اطلاعات ارسالی بیش از حد مجاز است.',
                'code' => 'PAYLOAD_TOO_LARGE',
            ], 413);
        }

        $decoded = json_decode($raw, true);
        if (!is_array($decoded)) {
            Response::json([
                'error' => 'فرمت درخواست ارسالی معتبر نیست.',
                'code' => 'INVALID_JSON',
            ], 400);
        }
        return $decoded;
    }

    private function checkStorageWritable(): bool
    {
        foreach (['storage_dir', 'db_dir', 'log_dir', 'backup_dir'] as $k) {
            $dir = (string)$this->config[$k];
            if (!is_dir($dir)) {
                @mkdir($dir, 0750, true);
            }
            if (!is_dir($dir) || !is_writable($dir)) {
                return false;
            }
        }
        return true;
    }

    // -------------------------------------------------------------------------
    // Endpoint Handlers
    // -------------------------------------------------------------------------

    private function handlePublicHealth(): never
    {
        try {
            $pdo = Connection::connect($this->config);
            $ok = (int)$pdo->query('SELECT 1')->fetchColumn();
            if ($ok !== 1) {
                Response::json(['status' => 'error'], 503);
            }
            Response::json(['status' => 'ok'], 200);
        } catch (\Throwable) {
            Response::json(['status' => 'error'], 503);
        }
    }

    private function handleSetupStatus(): never
    {
        $pdo = null;
        $dbConnected = false;
        try {
            $pdo = $this->connectAndMigrate();
            $dbConnected = ((int)$pdo->query('SELECT 1')->fetchColumn()) === 1;
        } catch (\Throwable) {
            $dbConnected = false;
        }

        $completed = $this->isSetupCompleted($pdo);
        $setupKeyRequired = trim(Env::get('SETUP_KEY', '')) !== '';
        $today = Jalali::tehranDate();

        $payload = [
            'setup_completed' => $completed,
            'setup_key_required' => $setupKeyRequired,
            'runtime' => 'php',
        ];

        if (!$completed) {
            $payload['checks'] = [
                'database_connected' => $dbConnected,
                'storage_writable' => $this->checkStorageWritable(),
                'timezone' => 'Asia/Tehran',
                'today_jalali' => Jalali::formatIsoDateToJalali($today),
                'initial_contacts_count' => Seeder::initialCount(),
                'php_version' => PHP_VERSION,
                'php_supported' => PHP_VERSION_ID >= 80200,
                'pdo_sqlite' => extension_loaded('pdo_sqlite'),
                'pdo_mysql' => extension_loaded('pdo_mysql'),
                'mbstring' => extension_loaded('mbstring'),
                'openssl' => extension_loaded('openssl'),
                'https' => Response::isHttps(),
                'current_driver' => (string)$this->config['db']['driver'],
                'root_writable' => is_writable((string)$this->config['root_dir']),
            ];
        }

        Response::json($payload);
    }

    private function handleSetupTestDb(): never
    {
        // Refuse if setup already completed
        try {
            $existingPdo = Connection::connect($this->config);
            if ($this->isSetupCompleted($existingPdo)) {
                Response::json([
                    'error' => 'نصب اولیه قبلاً تکمیل شده و نصب‌کننده قفل شده است.',
                    'code' => 'SETUP_LOCKED',
                ], 403);
            }
        } catch (\Throwable) {
            // Expected when DB is not yet configured
        }

        $body = $this->readJsonBody();
        $dbCfg = $this->buildDbConfigFromInput($body);
        $errors = Env::validateDatabaseConfig($dbCfg);
        if ($errors !== []) {
            Response::json(['ok' => false, 'error' => $errors[0]], 400);
        }

        try {
            $testConfig = $this->config;
            $testConfig['db'] = $dbCfg;
            $testPdo = Connection::createPdo($testConfig);
            $testPdo->query('SELECT 1')->fetchColumn();
            $version = '';
            try {
                $version = $dbCfg['driver'] === 'mysql'
                    ? (string)$testPdo->query('SELECT VERSION()')->fetchColumn()
                    : (string)$testPdo->query('SELECT sqlite_version()')->fetchColumn();
            } catch (\Throwable) {
                $version = '';
            }
            Response::json([
                'ok' => true,
                'driver' => $dbCfg['driver'],
                'version' => $version,
                'message' => $dbCfg['driver'] === 'mysql'
                    ? 'اتصال به پایگاه داده MySQL/MariaDB با موفقیت برقرار شد.'
                    : 'اتصال به پایگاه داده SQLite و مسیر ذخیره‌سازی خصوصی با موفقیت تأیید شد.',
            ]);
        } catch (\Throwable $e) {
            Response::json([
                'ok' => false,
                'error' => 'اتصال به پایگاه داده برقرار نشد. مشخصات اتصال و مجوزهای پایگاه داده را بررسی کنید.',
            ], 400);
        }
    }

    private function handleSetupComplete(): never
    {
        try {
            $existingPdo = Connection::connect($this->config);
            if ($this->isSetupCompleted($existingPdo)) {
                Response::json([
                    'error' => 'نصب اولیه قبلاً تکمیل شده و نصب‌کننده قفل شده است.',
                    'code' => 'SETUP_LOCKED',
                ], 403);
            }
        } catch (\Throwable) {
            // Allowed before DB is initialized
        }

        $body = $this->readJsonBody();

        $requiredSetupKey = trim(Env::get('SETUP_KEY', ''));
        if ($requiredSetupKey !== '') {
            $providedKey = is_string($body['setup_key'] ?? null) ? trim($body['setup_key']) : '';
            if ($providedKey === '' || !hash_equals($requiredSetupKey, $providedKey)) {
                Response::json([
                    'error' => 'کلید راه‌اندازی (Setup Key) صحیح نیست.',
                    'code' => 'INVALID_SETUP_KEY',
                ], 403);
            }
        }

        $adminName = is_string($body['admin_full_name'] ?? null) && trim($body['admin_full_name']) !== ''
            ? mb_substr(trim($body['admin_full_name']), 0, 100)
            : 'حسین مطیع';
        $adminUsername = is_string($body['admin_username'] ?? null) && trim($body['admin_username']) !== ''
            ? strtolower(trim($body['admin_username']))
            : 'admin';
        $adminPassword = is_string($body['admin_password'] ?? null) ? $body['admin_password'] : '';

        $agentName = is_string($body['agent_full_name'] ?? null) && trim($body['agent_full_name']) !== ''
            ? mb_substr(trim($body['agent_full_name']), 0, 100)
            : 'سجاد حسنی';
        $agentUsername = is_string($body['agent_username'] ?? null) && trim($body['agent_username']) !== ''
            ? strtolower(trim($body['agent_username']))
            : 'sajjad';
        $agentPassword = is_string($body['agent_password'] ?? null) ? $body['agent_password'] : '';

        if (
            preg_match('/^[a-z0-9._-]{3,40}$/', $adminUsername) !== 1 ||
            preg_match('/^[a-z0-9._-]{3,40}$/', $agentUsername) !== 1
        ) {
            Response::json(['error' => 'نام کاربری باید بین ۳ تا ۴۰ کاراکتر انگلیسی، عدد یا نقطه باشد.'], 400);
        }
        if ($adminUsername === $agentUsername) {
            Response::json(['error' => 'نام کاربری مدیر و کارشناس نباید یکسان باشد.'], 400);
        }

        $adminPwErr = Validator::validatePasswordStrength($adminPassword);
        if ($adminPwErr !== null) {
            Response::json(['error' => "رمز عبور مدیر: {$adminPwErr}"], 400);
        }
        $agentPwErr = Validator::validatePasswordStrength($agentPassword);
        if ($agentPwErr !== null) {
            Response::json(['error' => "رمز عبور کارشناس: {$agentPwErr}"], 400);
        }

        // Database driver configuration (SQLite or MySQL/MariaDB)
        $dbCfg = isset($body['db']) && is_array($body['db'])
            ? $this->buildDbConfigFromInput($body['db'])
            : $this->config['db'];

        $dbErrors = Env::validateDatabaseConfig($dbCfg);
        if ($dbErrors !== []) {
            Response::json(['error' => $dbErrors[0]], 400);
        }

        $targetConfig = $this->config;
        $targetConfig['db'] = $dbCfg;

        try {
            $pdo = Connection::createPdo($targetConfig);
            Migrator::migrate($pdo);
        } catch (\Throwable) {
            Response::json([
                'error' => 'امکان اتصال یا ایجاد جداول در پایگاه داده انتخابی وجود ندارد. مشخصات پایگاه داده را بررسی کنید.',
            ], 400);
        }

        if ($this->isSetupCompleted($pdo)) {
            Response::json([
                'error' => 'نصب اولیه قبلاً تکمیل شده و نصب‌کننده قفل شده است.',
                'code' => 'SETUP_LOCKED',
            ], 403);
        }

        // Write private .env if root is writable and DB settings were supplied
        if (isset($body['db']) && is_array($body['db'])) {
            $envPairs = [
                'APP_ENV' => 'production',
                'APP_DEBUG' => 'false',
                'APP_TIMEZONE' => 'Asia/Tehran',
                'APP_BASE_PATH' => $this->basePath(),
                'DB_DRIVER' => (string)$dbCfg['driver'],
                'SESSION_LIFETIME' => (string)Env::getInt('SESSION_LIFETIME', 120),
                'SESSION_SECURE_COOKIE' => Response::isHttps() ? 'true' : 'false',
                'BACKUP_RETENTION_DAYS' => (string)Env::getInt('BACKUP_RETENTION_DAYS', 30),
            ];
            if ($dbCfg['driver'] === 'sqlite') {
                $envPairs['DB_PATH'] = (string)$dbCfg['path'];
            } else {
                $envPairs['DB_HOST'] = (string)$dbCfg['host'];
                $envPairs['DB_PORT'] = (string)$dbCfg['port'];
                $envPairs['DB_DATABASE'] = (string)$dbCfg['database'];
                $envPairs['DB_USERNAME'] = (string)$dbCfg['username'];
                $envPairs['DB_PASSWORD'] = (string)$dbCfg['password'];
            }
            Env::writeEnvFile((string)$this->config['root_dir'], $envPairs);
        }

        $now = Jalali::nowUtcIso();
        $adminHash = Auth::hashPassword($adminPassword);
        $agentHash = Auth::hashPassword($agentPassword);

        $pdo->beginTransaction();
        try {
            $existingUsers = (int)$pdo->query('SELECT COUNT(*) FROM `users`')->fetchColumn();
            if ($existingUsers > 0) {
                $pdo->rollBack();
                Response::json([
                    'error' => 'نصب اولیه قبلاً تکمیل شده است.',
                    'code' => 'SETUP_LOCKED',
                ], 403);
            }

            $insUser = $pdo->prepare(
                'INSERT INTO `users` (`full_name`, `username`, `password_hash`, `role`, `is_active`, `created_at`, `updated_at`)
                 VALUES (?, ?, ?, ?, 1, ?, ?)'
            );
            $insUser->execute([$adminName, $adminUsername, $adminHash, 'admin', $now, $now]);
            $adminId = (int)$pdo->lastInsertId();

            $insUser->execute([$agentName, $agentUsername, $agentHash, 'sales_agent', $now, $now]);

            $seedResult = Seeder::seedInitialContacts($pdo, $adminId);
            Connection::setSetting($pdo, 'setup_completed', 'true');
            QueueService::syncTodaySnapshot($pdo);

            $pdo->commit();
        } catch (\Throwable $e) {
            if ($pdo->inTransaction()) {
                $pdo->rollBack();
            }
            throw $e;
        }

        AuditLogger::record(
            $pdo,
            $this->logDir(),
            $adminId,
            $adminName,
            'setup_completed',
            'system',
            'installer',
            'success',
            sprintf(
                'راه‌اندازی اولیه تکمیل شد (%s). %d مخاطب اولیه ثبت و نصب‌کننده قفل شد.',
                strtoupper((string)$dbCfg['driver']),
                $seedResult['inserted']
            ),
            Auth::clientIp()
        );

        Response::json([
            'ok' => true,
            'message' => 'نصب سامانه با موفقیت تکمیل شد و نصب‌کننده قفل گردید.',
            'contacts_seeded' => $seedResult['inserted'],
            'driver' => $dbCfg['driver'],
        ], 201);
    }

    /**
     * @param array<string, mixed> $input
     * @return array<string, mixed>
     */
    private function buildDbConfigFromInput(array $input): array
    {
        $driver = strtolower(trim((string)($input['driver'] ?? 'sqlite')));
        $rawPath = trim((string)($input['path'] ?? ''));
        $dbPath = $rawPath !== '' ? $rawPath : ((string)$this->config['db_dir'] . DIRECTORY_SEPARATOR . 'partman.sqlite');
        if (!preg_match('/^([a-zA-Z]:[\\\\\\/]|\\/)/', $dbPath)) {
            $dbPath = (string)$this->config['root_dir'] . DIRECTORY_SEPARATOR . ltrim($dbPath, '\\/');
        }

        return [
            'driver' => $driver,
            'path' => $dbPath,
            'host' => trim((string)($input['host'] ?? '127.0.0.1')),
            'port' => (int)($input['port'] ?? 3306),
            'database' => trim((string)($input['database'] ?? '')),
            'username' => trim((string)($input['username'] ?? '')),
            'password' => (string)($input['password'] ?? ''),
        ];
    }

    private function handleLogin(PDO $pdo): never
    {
        if (!$this->isSetupCompleted($pdo)) {
            Response::json([
                'error' => 'ابتدا باید مراحل نصب اولیه سامانه تکمیل شود.',
                'code' => 'SETUP_REQUIRED',
            ], 403);
        }

        $body = $this->readJsonBody();
        $username = is_string($body['username'] ?? null) ? strtolower(trim($body['username'])) : '';
        $password = is_string($body['password'] ?? null) ? $body['password'] : '';
        $ip = Auth::clientIp();

        if ($username === '' || $password === '') {
            Response::json(['error' => 'نام کاربری و رمز عبور الزامی است.'], 400);
        }

        $limit = RateLimiter::checkLogin($pdo, $username, $ip);
        if (!$limit['allowed']) {
            $mins = max(1, (int)ceil($limit['retry_after_seconds'] / 60));
            header('Retry-After: ' . $limit['retry_after_seconds']);
            AuditLogger::record(
                $pdo,
                $this->logDir(),
                null,
                $username,
                'login_rate_limited',
                'auth',
                $username,
                'denied',
                'تلاش ورود بیش از حد مجاز و مسدودسازی موقت',
                $ip
            );
            Response::json([
                'error' => "تعداد تلاش‌های ناموفق ورود بیش از حد مجاز است. لطفاً {$mins} دقیقه دیگر دوباره تلاش کنید.",
                'code' => 'LOGIN_RATE_LIMITED',
                'retry_after_seconds' => $limit['retry_after_seconds'],
            ], 429);
        }

        $stmt = $pdo->prepare(
            'SELECT `id`, `full_name`, `username`, `password_hash`, `role`, `is_active`, `created_at`, `updated_at`
             FROM `users`
             WHERE LOWER(`username`) = LOWER(?)'
        );
        $stmt->execute([$username]);
        $user = $stmt->fetch();

        $valid = is_array($user) && (int)$user['is_active'] === 1 && Auth::verifyPassword($password, (string)$user['password_hash']);
        if (!$valid) {
            RateLimiter::recordLoginAttempt($pdo, $username, $ip, false);
            AuditLogger::record(
                $pdo,
                $this->logDir(),
                is_array($user) ? (int)$user['id'] : null,
                $username,
                'login_failed',
                'auth',
                $username,
                'failure',
                'ورود ناموفق (نام کاربری یا رمز عبور نادرست یا حساب غیرفعال)',
                $ip
            );
            Response::json([
                'error' => 'نام کاربری یا رمز عبور نادرست است.',
                'code' => 'INVALID_CREDENTIALS',
            ], 401);
        }

        RateLimiter::recordLoginAttempt($pdo, $username, $ip, true);
        $session = Auth::createSession($pdo, $user, $this->basePath());

        AuditLogger::record(
            $pdo,
            $this->logDir(),
            (int)$user['id'],
            (string)$user['full_name'],
            'login_success',
            'auth',
            (int)$user['id'],
            'success',
            'ورود موفق به سامانه',
            $ip
        );

        Response::json([
            'user' => [
                'id' => (int)$user['id'],
                'full_name' => (string)$user['full_name'],
                'username' => (string)$user['username'],
                'role' => (string)$user['role'],
                'is_active' => true,
                'created_at' => (string)$user['created_at'],
                'updated_at' => (string)$user['updated_at'],
            ],
            'session_token' => $session['session_token'],
            'csrf_token' => $session['csrf_token'],
            'expires_at' => $session['expires_at'],
        ]);
    }

    private function handleMe(PDO $pdo): never
    {
        $ctx = Auth::requireAuth($pdo, 'GET');
        $today = Jalali::tehranDate();
        Response::json([
            'user' => $ctx['user'],
            'csrf_token' => $ctx['csrf_token'],
            'server_date' => $today,
            'server_jalali_date' => Jalali::formatIsoDateToJalali($today),
        ]);
    }

    private function handleLogout(PDO $pdo): never
    {
        $extracted = Auth::extractToken();
        if ($extracted['token'] !== null) {
            $tokenHash = hash('sha256', $extracted['token']);
            $stmt = $pdo->prepare(
                'SELECT s.`user_id`, u.`full_name`
                 FROM `sessions` s
                 INNER JOIN `users` u ON u.`id` = s.`user_id`
                 WHERE s.`token_hash` = ?'
            );
            $stmt->execute([$tokenHash]);
            $sess = $stmt->fetch();

            $del = $pdo->prepare('DELETE FROM `sessions` WHERE `token_hash` = ?');
            $del->execute([$tokenHash]);

            if (is_array($sess)) {
                AuditLogger::record(
                    $pdo,
                    $this->logDir(),
                    (int)$sess['user_id'],
                    (string)$sess['full_name'],
                    'logout',
                    'auth',
                    (int)$sess['user_id'],
                    'success',
                    'خروج امن از سامانه',
                    Auth::clientIp()
                );
            }
        }

        if (session_status() === PHP_SESSION_ACTIVE) {
            $_SESSION = [];
            session_destroy();
        }
        Auth::clearSessionCookie($this->basePath());
        Response::json(['ok' => true]);
    }

    private function handleCreateCall(PDO $pdo): never
    {
        $ctx = Auth::requireAuth($pdo, 'POST');
        RateLimiter::enforceBucket($pdo, 'calls', (string)$ctx['user']['id'], 60, 60);

        $body = $this->readJsonBody();
        $validation = Validator::validateCallLog($body);
        if (!$validation['ok'] || !isset($validation['data'])) {
            $firstErr = array_values($validation['errors'])[0] ?? 'اطلاعات ثبت تماس معتبر نیست.';
            Response::json([
                'error' => $firstErr,
                'errors' => $validation['errors'],
                'code' => 'VALIDATION_ERROR',
            ], 400);
        }

        $rawIdemp = trim((string)($_SERVER['HTTP_IDEMPOTENCY_KEY'] ?? ''));
        $idempotencyKey = strlen($rawIdemp) >= 8 ? substr($rawIdemp, 0, 128) : 'auto-' . $this->requestId;

        $d = $validation['data'];
        $res = CallService::recordCall(
            $pdo,
            $this->logDir(),
            (int)$ctx['user']['id'],
            (string)$ctx['user']['full_name'],
            (int)$d['contact_id'],
            (string)$d['call_status'],
            $d['notes'],
            $d['follow_up_at'],
            $d['client_queue_date'],
            $idempotencyKey,
            $this->requestId
        );

        if ($res['status'] === 201) {
            $res['body']['queue'] = QueueService::getDailyQueue($pdo);
        }

        Response::json($res['body'], $res['status']);
    }

    private function handleListCalls(PDO $pdo): never
    {
        $ctx = Auth::requireAuth($pdo, 'GET');
        RateLimiter::enforceBucket($pdo, 'reads', (string)$ctx['user']['id'], 120, 60);

        $isAdmin = $ctx['user']['role'] === 'admin';
        $from = is_string($_GET['from'] ?? null) ? $_GET['from'] : '';
        $to = is_string($_GET['to'] ?? null) ? $_GET['to'] : '';
        $status = is_string($_GET['status'] ?? null) ? $_GET['status'] : 'all';
        $userIdParam = (int)($_GET['user_id'] ?? 0);
        $q = is_string($_GET['q'] ?? null) ? mb_strtolower(trim($_GET['q'])) : '';
        $limit = min(300, max(20, (int)($_GET['limit'] ?? 100)));

        $clauses = [];
        $params = [];

        if (!$isAdmin) {
            $clauses[] = 'cl.`user_id` = ?';
            $params[] = (int)$ctx['user']['id'];
        } elseif ($userIdParam > 0) {
            $clauses[] = 'cl.`user_id` = ?';
            $params[] = $userIdParam;
        }

        if ($from !== '' && preg_match('/^\d{4}-\d{2}-\d{2}$/', $from) === 1) {
            $clauses[] = 'cl.`local_call_date` >= ?';
            $params[] = $from;
        }
        if ($to !== '' && preg_match('/^\d{4}-\d{2}-\d{2}$/', $to) === 1) {
            $clauses[] = 'cl.`local_call_date` <= ?';
            $params[] = $to;
        }
        if ($status !== '' && $status !== 'all' && Validator::isValidCallStatus($status)) {
            $clauses[] = 'cl.`call_status` = ?';
            $params[] = $status;
        }

        $where = $clauses !== [] ? 'WHERE ' . implode(' AND ', $clauses) : '';
        $sql = "SELECT
                    cl.*,
                    u.`full_name` AS `user_name`,
                    c.`full_name` AS `contact_name`,
                    c.`mobile` AS `contact_mobile`,
                    c.`specialty` AS `contact_specialty`,
                    c.`sort_order` AS `contact_sort_order`
                FROM `call_logs` cl
                INNER JOIN `users` u ON u.`id` = cl.`user_id`
                INNER JOIN `contacts` c ON c.`id` = cl.`contact_id`
                {$where}
                ORDER BY cl.`logged_at_utc` DESC, cl.`id` DESC
                LIMIT {$limit}";

        $stmt = $pdo->prepare($sql);
        $stmt->execute($params);
        $rows = $stmt->fetchAll();

        if ($q !== '') {
            $rows = array_values(array_filter($rows, static function (array $r) use ($q): bool {
                return str_contains(mb_strtolower((string)($r['contact_name'] ?? '')), $q)
                    || str_contains((string)($r['contact_mobile'] ?? ''), $q)
                    || str_contains(mb_strtolower((string)($r['notes'] ?? '')), $q);
            }));
        }

        Response::json(['items' => $rows]);
    }

    private function handleCallCorrection(PDO $pdo, int $callId): never
    {
        $ctx = Auth::requireAuth($pdo, 'POST');
        Auth::requireAdmin($pdo, $this->logDir(), $ctx['user'], "/api/admin/calls/{$callId}/correction", 'POST');

        $body = $this->readJsonBody();
        $correctedStatus = $body['corrected_status'] ?? null;
        $correctedNotes = is_string($body['corrected_notes'] ?? null)
            ? mb_substr(trim($body['corrected_notes']), 0, 2000)
            : null;
        if ($correctedNotes === '') {
            $correctedNotes = null;
        }
        $reason = is_string($body['reason'] ?? null) ? trim($body['reason']) : '';

        if (!Validator::isValidCallStatus($correctedStatus)) {
            Response::json(['error' => 'نتیجه اصلاح‌شده معتبر نیست.'], 400);
        }
        if (mb_strlen($reason) < 3 || mb_strlen($reason) > 300) {
            Response::json(['error' => 'دلیل اصلاح مدیریتی الزامی است (حداقل ۳ کاراکتر).'], 400);
        }

        $stmt = $pdo->prepare('SELECT * FROM `call_logs` WHERE `id` = ?');
        $stmt->execute([$callId]);
        $existing = $stmt->fetch();
        if (!is_array($existing)) {
            Response::json(['error' => 'رکورد تماس یافت نشد.'], 404);
        }

        $now = Jalali::nowUtcIso();
        $pdo->beginTransaction();
        try {
            $ins = $pdo->prepare(
                'INSERT INTO `call_log_corrections` (
                    `call_log_id`, `admin_user_id`, `previous_status`, `corrected_status`,
                    `previous_notes`, `corrected_notes`, `reason`, `created_at`
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
            );
            $ins->execute([
                $callId,
                (int)$ctx['user']['id'],
                (string)$existing['call_status'],
                (string)$correctedStatus,
                $existing['notes'],
                $correctedNotes,
                $reason,
                $now,
            ]);

            $upd = $pdo->prepare('UPDATE `call_logs` SET `call_status` = ?, `notes` = ? WHERE `id` = ?');
            $upd->execute([(string)$correctedStatus, $correctedNotes, $callId]);
            $pdo->commit();
        } catch (\Throwable $e) {
            if ($pdo->inTransaction()) {
                $pdo->rollBack();
            }
            throw $e;
        }

        AuditLogger::record(
            $pdo,
            $this->logDir(),
            (int)$ctx['user']['id'],
            (string)$ctx['user']['full_name'],
            'call_log_corrected',
            'call_log',
            $callId,
            'success',
            "اصلاح نتیجه از {$existing['call_status']} به {$correctedStatus} — دلیل: {$reason}",
            Auth::clientIp()
        );

        Response::json(['ok' => true, 'message' => 'اصلاح مدیریتی با حفظ سابقه اصلی ثبت شد.']);
    }

    private function handleCreateContact(PDO $pdo): never
    {
        $ctx = Auth::requireAuth($pdo, 'POST');
        RateLimiter::enforceBucket($pdo, 'contacts_write', (string)$ctx['user']['id'], 30, 60);

        $body = $this->readJsonBody();
        $validation = Validator::validateContact($body);
        if (!$validation['ok'] || !isset($validation['data'])) {
            $firstErr = array_values($validation['errors'])[0] ?? 'اطلاعات مخاطب معتبر نیست.';
            Response::json([
                'error' => $firstErr,
                'errors' => $validation['errors'],
                'code' => 'VALIDATION_ERROR',
            ], 400);
        }

        $d = $validation['data'];

        $dupStmt = $pdo->prepare(
            'SELECT `id`, `sort_order`, `full_name`, `mobile`, `specialty`, `is_active`
             FROM `contacts` WHERE `mobile` = ?'
        );
        $dupStmt->execute([$d['mobile']]);
        $dup = $dupStmt->fetch();
        if (is_array($dup)) {
            Response::json([
                'error' => 'این شماره موبایل قبلاً در بانک مخاطبان ثبت شده است.',
                'code' => 'DUPLICATE_MOBILE',
                'existing_contact' => [
                    'id' => (int)$dup['id'],
                    'sort_order' => (int)$dup['sort_order'],
                    'full_name' => (string)$dup['full_name'],
                    'mobile' => (string)$dup['mobile'],
                    'specialty' => (string)$dup['specialty'],
                    'is_active' => (int)$dup['is_active'] === 1,
                ],
            ], 409);
        }

        $now = Jalali::nowUtcIso();
        $today = Jalali::tehranDate();
        $createdId = 0;

        $pdo->beginTransaction();
        try {
            $maxOrder = (int)$pdo->query('SELECT COALESCE(MAX(`sort_order`), 0) FROM `contacts`')->fetchColumn();
            $ins = $pdo->prepare(
                'INSERT INTO `contacts` (
                    `sort_order`, `full_name`, `business_name`, `mobile`, `secondary_phone`,
                    `specialty`, `address`, `region`, `vehicle_specialties`, `general_notes`,
                    `is_active`, `created_by`, `created_at`, `updated_at`
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)'
            );
            $ins->execute([
                $maxOrder + 1,
                $d['full_name'],
                $d['business_name'],
                $d['mobile'],
                $d['secondary_phone'],
                $d['specialty'],
                $d['address'],
                $d['region'],
                $d['vehicle_specialties'],
                $d['general_notes'],
                (int)$ctx['user']['id'],
                $now,
                $now,
            ]);
            $createdId = (int)$pdo->lastInsertId();

            $hist = $pdo->prepare(
                'INSERT INTO `contact_status_history`
                 (`contact_id`, `is_active`, `reason`, `changed_by`, `local_date`, `changed_at_utc`)
                 VALUES (?, 1, ?, ?, ?, ?)'
            );
            $hist->execute([$createdId, 'افزودن مخاطب جدید', (int)$ctx['user']['id'], $today, $now]);

            QueueService::syncTodaySnapshot($pdo, $today);
            $pdo->commit();
        } catch (PDOException $e) {
            if ($pdo->inTransaction()) {
                $pdo->rollBack();
            }
            if (Connection::isUniqueConstraintViolation($e)) {
                Response::json([
                    'error' => 'این شماره موبایل قبلاً ثبت شده است.',
                    'code' => 'DUPLICATE_MOBILE',
                ], 409);
            }
            throw $e;
        }

        AuditLogger::record(
            $pdo,
            $this->logDir(),
            (int)$ctx['user']['id'],
            (string)$ctx['user']['full_name'],
            'contact_created',
            'contact',
            $createdId,
            'success',
            "افزودن مخاطب جدید: {$d['full_name']} ({$d['specialty']})",
            Auth::clientIp()
        );

        Response::json(['contact' => QueueService::getContactById($pdo, $createdId)], 201);
    }

    private function handleUpdateContact(PDO $pdo, int $id): never
    {
        $ctx = Auth::requireAuth($pdo, 'PATCH');
        RateLimiter::enforceBucket($pdo, 'contacts_write', (string)$ctx['user']['id'], 30, 60);

        $stmt = $pdo->prepare('SELECT * FROM `contacts` WHERE `id` = ?');
        $stmt->execute([$id]);
        $existing = $stmt->fetch();
        if (!is_array($existing)) {
            Response::json(['error' => 'مخاطب یافت نشد.'], 404);
        }

        $body = $this->readJsonBody();
        $merged = [
            'full_name' => $body['full_name'] ?? $existing['full_name'],
            'mobile' => $body['mobile'] ?? $existing['mobile'],
            'specialty' => $body['specialty'] ?? $existing['specialty'],
            'business_name' => array_key_exists('business_name', $body) ? $body['business_name'] : $existing['business_name'],
            'secondary_phone' => array_key_exists('secondary_phone', $body) ? $body['secondary_phone'] : $existing['secondary_phone'],
            'address' => array_key_exists('address', $body) ? $body['address'] : $existing['address'],
            'region' => array_key_exists('region', $body) ? $body['region'] : $existing['region'],
            'vehicle_specialties' => array_key_exists('vehicle_specialties', $body) ? $body['vehicle_specialties'] : $existing['vehicle_specialties'],
            'general_notes' => array_key_exists('general_notes', $body) ? $body['general_notes'] : $existing['general_notes'],
        ];

        $validation = Validator::validateContact($merged);
        if (!$validation['ok'] || !isset($validation['data'])) {
            $firstErr = array_values($validation['errors'])[0] ?? 'اطلاعات ویرایش معتبر نیست.';
            Response::json(['error' => $firstErr, 'errors' => $validation['errors']], 400);
        }

        $d = $validation['data'];

        $confStmt = $pdo->prepare('SELECT `id`, `full_name` FROM `contacts` WHERE `mobile` = ? AND `id` != ?');
        $confStmt->execute([$d['mobile'], $id]);
        $conflict = $confStmt->fetch();
        if (is_array($conflict)) {
            Response::json([
                'error' => "این شماره موبایل قبلاً برای مخاطب «{$conflict['full_name']}» ثبت شده است.",
                'code' => 'DUPLICATE_MOBILE',
            ], 409);
        }

        $upd = $pdo->prepare(
            'UPDATE `contacts`
             SET `full_name` = ?, `business_name` = ?, `mobile` = ?, `secondary_phone` = ?,
                 `specialty` = ?, `address` = ?, `region` = ?, `vehicle_specialties` = ?,
                 `general_notes` = ?, `updated_at` = ?
             WHERE `id` = ?'
        );
        $upd->execute([
            $d['full_name'],
            $d['business_name'],
            $d['mobile'],
            $d['secondary_phone'],
            $d['specialty'],
            $d['address'],
            $d['region'],
            $d['vehicle_specialties'],
            $d['general_notes'],
            Jalali::nowUtcIso(),
            $id,
        ]);

        AuditLogger::record(
            $pdo,
            $this->logDir(),
            (int)$ctx['user']['id'],
            (string)$ctx['user']['full_name'],
            'contact_updated',
            'contact',
            $id,
            'success',
            "ویرایش اطلاعات مخاطب {$d['full_name']}",
            Auth::clientIp()
        );

        Response::json(['contact' => QueueService::getContactById($pdo, $id)]);
    }

    private function handleToggleContactStatus(PDO $pdo, int $id): never
    {
        $ctx = Auth::requireAuth($pdo, 'POST');
        Auth::requireAdmin($pdo, $this->logDir(), $ctx['user'], "/api/admin/contacts/{$id}/status", 'POST');

        $body = $this->readJsonBody();
        $isActive = ($body['is_active'] ?? false) === true;
        $reason = is_string($body['reason'] ?? null) ? mb_substr(trim($body['reason']), 0, 300) : null;
        if ($reason === '') {
            $reason = null;
        }

        $stmt = $pdo->prepare('SELECT `id`, `full_name` FROM `contacts` WHERE `id` = ?');
        $stmt->execute([$id]);
        $existing = $stmt->fetch();
        if (!is_array($existing)) {
            Response::json(['error' => 'مخاطب یافت نشد.'], 404);
        }

        $now = Jalali::nowUtcIso();
        $today = Jalali::tehranDate();

        $pdo->beginTransaction();
        try {
            $upd = $pdo->prepare(
                'UPDATE `contacts`
                 SET `is_active` = ?, `deactivated_at` = ?, `deactivation_reason` = ?, `updated_at` = ?
                 WHERE `id` = ?'
            );
            $upd->execute([$isActive ? 1 : 0, $isActive ? null : $now, $isActive ? null : $reason, $now, $id]);

            $hist = $pdo->prepare(
                'INSERT INTO `contact_status_history`
                 (`contact_id`, `is_active`, `reason`, `changed_by`, `local_date`, `changed_at_utc`)
                 VALUES (?, ?, ?, ?, ?, ?)'
            );
            $hist->execute([$id, $isActive ? 1 : 0, $reason, (int)$ctx['user']['id'], $today, $now]);

            QueueService::syncTodaySnapshot($pdo, $today);
            $pdo->commit();
        } catch (\Throwable $e) {
            if ($pdo->inTransaction()) {
                $pdo->rollBack();
            }
            throw $e;
        }

        AuditLogger::record(
            $pdo,
            $this->logDir(),
            (int)$ctx['user']['id'],
            (string)$ctx['user']['full_name'],
            $isActive ? 'contact_activated' : 'contact_deactivated',
            'contact',
            $id,
            'success',
            ($isActive ? 'فعال‌سازی مجدد' : 'غیرفعال‌سازی') . " مخاطب {$existing['full_name']}" . ($reason ? " — دلیل: {$reason}" : ''),
            Auth::clientIp()
        );

        Response::json(['contact' => QueueService::getContactById($pdo, $id)]);
    }

    private function handleExport(PDO $pdo, string $kind): never
    {
        $ctx = Auth::requireAuth($pdo, 'GET');
        Auth::requireAdmin($pdo, $this->logDir(), $ctx['user'], "/api/exports/{$kind}", 'GET');
        RateLimiter::enforceBucket($pdo, 'exports', (string)$ctx['user']['id'], 12, 60);

        $format = ($_GET['format'] ?? 'csv') === 'json' ? 'json' : 'csv';
        $today = Jalali::tehranDate();
        $dateParam = is_string($_GET['date'] ?? null) && preg_match('/^\d{4}-\d{2}-\d{2}$/', $_GET['date']) === 1
            ? $_GET['date']
            : $today;

        AuditLogger::record(
            $pdo,
            $this->logDir(),
            (int)$ctx['user']['id'],
            (string)$ctx['user']['full_name'],
            'data_exported',
            'export',
            "{$kind}.{$format}",
            'success',
            "دریافت خروجی {$kind} با فرمت " . strtoupper($format),
            Auth::clientIp()
        );

        if ($kind === 'full-migration') {
            $snapshot = BackupService::buildJsonSnapshot($pdo, false);
            Response::jsonDownload("partman-crm-migration-{$today}.json", $snapshot);
        }

        if (in_array($kind, ['contacts', 'interested', 'purchased'], true)) {
            $all = ReportService::listContacts($pdo, ['page' => 1, 'page_size' => 10000])['items'];
            $filtered = match ($kind) {
                'interested' => array_values(array_filter($all, static fn(array $c): bool => $c['last_call_status'] === 'interested')),
                'purchased' => array_values(array_filter($all, static fn(array $c): bool => $c['last_call_status'] === 'purchased')),
                default => $all,
            };

            if ($format === 'json') {
                Response::jsonDownload("partman-{$kind}-{$today}.json", [
                    'schema_version' => '2.0.0',
                    'exported_at_utc' => Jalali::nowUtcIso(),
                    'count' => count($filtered),
                    'items' => $filtered,
                ]);
            }

            $headers = [
                'شناسه', 'ردیف', 'نام مخاطب', 'نام تعمیرگاه', 'شماره موبایل', 'شماره دوم',
                'تخصص', 'منطقه', 'خودروهای تخصصی', 'آدرس', 'وضعیت', 'تعداد تماس',
                'آخرین نتیجه تماس', 'تاریخ آخرین تماس', 'موعد پیگیری', 'توضیحات عمومی',
            ];
            $rows = array_map(static fn(array $c): array => [
                $c['id'],
                $c['sort_order'],
                $c['full_name'],
                $c['business_name'] ?? '',
                $c['mobile'],
                $c['secondary_phone'] ?? '',
                $c['specialty'],
                $c['region'] ?? '',
                $c['vehicle_specialties'] ?? '',
                $c['address'] ?? '',
                $c['is_active'] ? 'فعال' : 'غیرفعال',
                $c['total_calls'],
                $c['last_call_status'] ? (Validator::CALL_STATUS_META[$c['last_call_status']]['label'] ?? $c['last_call_status']) : 'تماس نگرفته',
                $c['last_call_date'] ? Jalali::formatIsoDateToJalali((string)$c['last_call_date'], true) : '',
                $c['next_follow_up_at'] ? Jalali::formatIsoDateToJalali((string)$c['next_follow_up_at'], true) : '',
                $c['general_notes'] ?? '',
            ], $filtered);

            Response::csvDownload("partman-{$kind}-{$today}.csv", $headers, $rows);
        }

        if ($kind === 'calls') {
            $logs = $pdo->query(
                'SELECT cl.*, c.`full_name` AS `contact_name`, c.`mobile` AS `contact_mobile`,
                        c.`specialty` AS `contact_specialty`, u.`full_name` AS `user_name`
                 FROM `call_logs` cl
                 INNER JOIN `contacts` c ON c.`id` = cl.`contact_id`
                 INNER JOIN `users` u ON u.`id` = cl.`user_id`
                 ORDER BY cl.`logged_at_utc` DESC'
            )->fetchAll();

            if ($format === 'json') {
                Response::jsonDownload("partman-calls-{$today}.json", [
                    'schema_version' => '2.0.0',
                    'exported_at_utc' => Jalali::nowUtcIso(),
                    'count' => count($logs),
                    'items' => $logs,
                ]);
            }

            $headers = [
                'شناسه تماس', 'شناسه مخاطب', 'نام مخاطب', 'شماره موبایل', 'تخصص',
                'کارشناس', 'نتیجه تماس', 'تاریخ شمسی', 'ساعت ثبت (تهران)', 'موعد پیگیری', 'توضیحات',
            ];
            $rows = array_map(static function (array $l): array {
                $dt = Jalali::utcIsoToTehranJalaliDateTime((string)$l['logged_at_utc']);
                $st = (string)$l['call_status'];
                return [
                    $l['id'],
                    $l['contact_id'],
                    $l['contact_name'],
                    $l['contact_mobile'],
                    $l['contact_specialty'],
                    $l['user_name'],
                    Validator::CALL_STATUS_META[$st]['label'] ?? $st,
                    $dt['date'],
                    $dt['time'],
                    $l['follow_up_at'] ? Jalali::formatIsoDateToJalali((string)$l['follow_up_at'], true) : '',
                    $l['notes'] ?? '',
                ];
            }, $logs);

            Response::csvDownload("partman-calls-{$today}.csv", $headers, $rows);
        }

        if ($kind === 'missed') {
            $report = ReportService::getDailyHistoricalReport($pdo, $dateParam);
            if ($format === 'json') {
                Response::jsonDownload("partman-missed-{$dateParam}.json", ['schema_version' => '2.0.0', ...$report]);
            }
            $headers = ['ردیف', 'نام مخاطب', 'شماره موبایل', 'تخصص', 'نام تعمیرگاه', 'آخرین وضعیت قبلی'];
            $rows = array_map(static fn(array $m): array => [
                $m['sort_order'],
                $m['full_name'],
                $m['mobile'],
                $m['specialty'],
                $m['business_name'] ?? '',
                $m['last_call_status'] ? (Validator::CALL_STATUS_META[$m['last_call_status']]['label'] ?? $m['last_call_status']) : 'بدون سابقه',
            ], $report['missed_contacts']);

            Response::csvDownload("partman-missed-{$dateParam}.csv", $headers, $rows);
        }

        if ($kind === 'follow-ups') {
            $fups = ReportService::getFollowUps($pdo);
            if ($format === 'json') {
                Response::jsonDownload("partman-followups-{$today}.json", ['schema_version' => '2.0.0', ...$fups]);
            }
            $headers = ['ردیف', 'نام مخاطب', 'شماره موبایل', 'تخصص', 'موعد پیگیری', 'کارشناس', 'آخرین توضیحات'];
            $rows = array_map(static fn(array $i): array => [
                $i['sort_order'],
                $i['full_name'],
                $i['mobile'],
                $i['specialty'],
                $i['follow_up_jalali'] ?? 'بدون تاریخ',
                $i['user_name'],
                $i['last_notes'] ?? '',
            ], $fups['items']);

            Response::csvDownload("partman-followups-{$today}.csv", $headers, $rows);
        }

        Response::json(['error' => 'نوع خروجی درخواستی معتبر نیست.'], 400);
    }

    private function handleCreateUser(PDO $pdo): never
    {
        $ctx = Auth::requireAuth($pdo, 'POST');
        Auth::requireAdmin($pdo, $this->logDir(), $ctx['user'], '/api/admin/users', 'POST');

        $body = $this->readJsonBody();
        $fullName = is_string($body['full_name'] ?? null) ? trim($body['full_name']) : '';
        $username = is_string($body['username'] ?? null) ? strtolower(trim($body['username'])) : '';
        $password = is_string($body['password'] ?? null) ? $body['password'] : '';
        $role = ($body['role'] ?? 'sales_agent') === 'admin' ? 'admin' : 'sales_agent';

        if (mb_strlen($fullName) < 2 || mb_strlen($fullName) > 100) {
            Response::json(['error' => 'نام و نام خانوادگی معتبر وارد کنید.'], 400);
        }
        if (preg_match('/^[a-z0-9._-]{3,40}$/', $username) !== 1) {
            Response::json(['error' => 'نام کاربری باید بین ۳ تا ۴۰ کاراکتر انگلیسی باشد.'], 400);
        }
        $pwErr = Validator::validatePasswordStrength($password);
        if ($pwErr !== null) {
            Response::json(['error' => $pwErr], 400);
        }

        $check = $pdo->prepare('SELECT `id` FROM `users` WHERE LOWER(`username`) = LOWER(?)');
        $check->execute([$username]);
        if ($check->fetch()) {
            Response::json(['error' => 'این نام کاربری قبلاً ثبت شده است.'], 409);
        }

        $now = Jalali::nowUtcIso();
        $ins = $pdo->prepare(
            'INSERT INTO `users` (`full_name`, `username`, `password_hash`, `role`, `is_active`, `created_at`, `updated_at`)
             VALUES (?, ?, ?, ?, 1, ?, ?)'
        );
        $ins->execute([$fullName, $username, Auth::hashPassword($password), $role, $now, $now]);
        $newId = (int)$pdo->lastInsertId();

        AuditLogger::record(
            $pdo,
            $this->logDir(),
            (int)$ctx['user']['id'],
            (string)$ctx['user']['full_name'],
            'user_created',
            'user',
            $newId,
            'success',
            "ایجاد حساب کاربری {$fullName} ({$username}) با نقش {$role}",
            Auth::clientIp()
        );

        Response::json([
            'user' => [
                'id' => $newId,
                'full_name' => $fullName,
                'username' => $username,
                'role' => $role,
                'is_active' => true,
                'created_at' => $now,
                'updated_at' => $now,
            ],
        ], 201);
    }

    private function handleUpdateUser(PDO $pdo, int $targetId): never
    {
        $ctx = Auth::requireAuth($pdo, 'PATCH');
        Auth::requireAdmin($pdo, $this->logDir(), $ctx['user'], "/api/admin/users/{$targetId}", 'PATCH');

        $stmt = $pdo->prepare('SELECT `id`, `full_name`, `username`, `role`, `is_active` FROM `users` WHERE `id` = ?');
        $stmt->execute([$targetId]);
        $target = $stmt->fetch();
        if (!is_array($target)) {
            Response::json(['error' => 'کاربر یافت نشد.'], 404);
        }

        $body = $this->readJsonBody();
        $fullName = is_string($body['full_name'] ?? null) && trim($body['full_name']) !== ''
            ? mb_substr(trim($body['full_name']), 0, 100)
            : (string)$target['full_name'];
        $role = in_array($body['role'] ?? null, ['admin', 'sales_agent'], true)
            ? (string)$body['role']
            : (string)$target['role'];
        $isActive = is_bool($body['is_active'] ?? null) ? $body['is_active'] : ((int)$target['is_active'] === 1);

        if ($targetId === (int)$ctx['user']['id'] && (!$isActive || $role !== 'admin')) {
            Response::json(['error' => 'نمی‌توانید حساب مدیریتی فعال خود را غیرفعال یا تنزل دهید.'], 400);
        }

        $upd = $pdo->prepare('UPDATE `users` SET `full_name` = ?, `role` = ?, `is_active` = ?, `updated_at` = ? WHERE `id` = ?');
        $upd->execute([$fullName, $role, $isActive ? 1 : 0, Jalali::nowUtcIso(), $targetId]);

        if (!$isActive) {
            $del = $pdo->prepare('DELETE FROM `sessions` WHERE `user_id` = ?');
            $del->execute([$targetId]);
        }

        AuditLogger::record(
            $pdo,
            $this->logDir(),
            (int)$ctx['user']['id'],
            (string)$ctx['user']['full_name'],
            'user_updated',
            'user',
            $targetId,
            'success',
            "به‌روزرسانی کاربر {$fullName} (نقش: {$role}، وضعیت: " . ($isActive ? 'فعال' : 'غیرفعال') . ')',
            Auth::clientIp()
        );

        Response::json(['ok' => true]);
    }

    private function handleResetPassword(PDO $pdo, int $targetId): never
    {
        $ctx = Auth::requireAuth($pdo, 'POST');
        Auth::requireAdmin($pdo, $this->logDir(), $ctx['user'], "/api/admin/users/{$targetId}/reset-password", 'POST');

        $body = $this->readJsonBody();
        $newPassword = is_string($body['new_password'] ?? null) ? $body['new_password'] : '';
        $pwErr = Validator::validatePasswordStrength($newPassword);
        if ($pwErr !== null) {
            Response::json(['error' => $pwErr], 400);
        }

        $stmt = $pdo->prepare('SELECT `id`, `full_name` FROM `users` WHERE `id` = ?');
        $stmt->execute([$targetId]);
        $target = $stmt->fetch();
        if (!is_array($target)) {
            Response::json(['error' => 'کاربر یافت نشد.'], 404);
        }

        $upd = $pdo->prepare('UPDATE `users` SET `password_hash` = ?, `updated_at` = ? WHERE `id` = ?');
        $upd->execute([Auth::hashPassword($newPassword), Jalali::nowUtcIso(), $targetId]);

        $del = $pdo->prepare('DELETE FROM `sessions` WHERE `user_id` = ?');
        $del->execute([$targetId]);

        AuditLogger::record(
            $pdo,
            $this->logDir(),
            (int)$ctx['user']['id'],
            (string)$ctx['user']['full_name'],
            'password_reset',
            'user',
            $targetId,
            'success',
            "بازنشانی رمز عبور کاربر {$target['full_name']} و ابطال نشست‌های قبلی",
            Auth::clientIp()
        );

        Response::json(['ok' => true, 'message' => 'رمز عبور تغییر یافت و نشست‌های قبلی کاربر باطل شد.']);
    }

    private function handleAdminHealth(PDO $pdo, string $path, string $method): never
    {
        $ctx = Auth::requireAuth($pdo, $method);
        Auth::requireAdmin($pdo, $this->logDir(), $ctx['user'], $path, $method);

        $driver = strtolower((string)$pdo->getAttribute(PDO::ATTR_DRIVER_NAME));
        $integrity = 'ok';
        $dbSize = 0;
        $engineLabel = 'SQLite (WAL)';

        if ($driver === 'sqlite') {
            $integrity = (string)$pdo->query('PRAGMA integrity_check')->fetchColumn();
            $dbPath = (string)$this->config['db']['path'];
            $dbSize = is_file($dbPath) ? (int)(@filesize($dbPath) ?: 0) : 0;
        } else {
            $ver = (string)$pdo->query('SELECT VERSION()')->fetchColumn();
            $engineLabel = 'MySQL / MariaDB (' . $ver . ')';
            try {
                $szStmt = $pdo->prepare(
                    'SELECT COALESCE(SUM(`data_length` + `index_length`), 0) AS sz
                     FROM `information_schema`.`TABLES`
                     WHERE `table_schema` = ?'
                );
                $szStmt->execute([(string)$this->config['db']['database']]);
                $dbSize = (int)$szStmt->fetchColumn();
            } catch (\Throwable) {
                $dbSize = 0;
            }
        }

        $migrations = $pdo->query('SELECT `version`, `applied_at` FROM `schema_migrations`')->fetchAll();
        $nowIso = Jalali::nowUtcIso();
        $sessStmt = $pdo->prepare('SELECT COUNT(*) FROM `sessions` WHERE `expires_at` > ?');
        $sessStmt->execute([$nowIso]);

        $storageWritable = $this->checkStorageWritable();
        $today = Jalali::tehranDate();

        Response::json([
            'status' => ($integrity === 'ok' && $storageWritable) ? 'healthy' : 'degraded',
            'runtime' => 'PHP ' . PHP_VERSION,
            'server_time_utc' => $nowIso,
            'tehran_date' => $today,
            'tehran_jalali_date' => Jalali::formatIsoDateToJalali($today),
            'database' => [
                'engine' => $engineLabel,
                'integrity' => $integrity,
                'size_bytes' => $dbSize,
                'migrations' => $migrations,
            ],
            'storage' => [
                'writable' => $storageWritable,
                'backups_count' => count(BackupService::listBackups($this->backupDir())),
                'last_backup_at' => Connection::getSetting($pdo, 'last_backup_at', ''),
            ],
            'security' => [
                'setup_locked' => $this->isSetupCompleted($pdo),
                'csrf_protection' => true,
                'rate_limiting' => true,
                'idempotency_guard' => true,
            ],
            'counts' => [
                'users' => (int)$pdo->query('SELECT COUNT(*) FROM `users`')->fetchColumn(),
                'contacts' => (int)$pdo->query('SELECT COUNT(*) FROM `contacts`')->fetchColumn(),
                'call_logs' => (int)$pdo->query('SELECT COUNT(*) FROM `call_logs`')->fetchColumn(),
                'active_sessions' => (int)$sessStmt->fetchColumn(),
            ],
        ]);
    }

    private function handleUpdateSettings(PDO $pdo, string $path, string $method): never
    {
        $ctx = Auth::requireAuth($pdo, $method);
        Auth::requireAdmin($pdo, $this->logDir(), $ctx['user'], $path, $method);

        $body = $this->readJsonBody();
        $updates = $body['settings'] ?? null;
        if (!is_array($updates)) {
            Response::json(['error' => 'پارامتر تنظیمات نامعتبر است.'], 400);
        }

        $allowed = [
            'store_name',
            'store_slogan',
            'store_address',
            'store_landline',
            'store_mobile',
            'session_lifetime_minutes',
            'backup_retention_days',
        ];

        $changed = [];
        foreach ($allowed as $key) {
            if (!array_key_exists($key, $updates) || !is_string($updates[$key])) {
                continue;
            }
            $val = mb_substr(trim($updates[$key]), 0, 300);
            if ($key === 'session_lifetime_minutes') {
                $mins = (int)$val;
                if ($mins < 15 || $mins > 1440) {
                    continue;
                }
                $val = (string)$mins;
            }
            if ($key === 'backup_retention_days') {
                $days = (int)$val;
                if ($days < 1 || $days > 365) {
                    continue;
                }
                $val = (string)$days;
            }
            Connection::setSetting($pdo, $key, $val);
            $changed[] = $key;
        }

        AuditLogger::record(
            $pdo,
            $this->logDir(),
            (int)$ctx['user']['id'],
            (string)$ctx['user']['full_name'],
            'settings_updated',
            'settings',
            implode(',', $changed),
            'success',
            'به‌روزرسانی تنظیمات: ' . implode('، ', $changed),
            Auth::clientIp()
        );

        Response::json(['ok' => true, 'updated' => $changed]);
    }
}
