<?php

declare(strict_types=1);

namespace PartMan\Security;

use DateTimeImmutable;
use PDO;
use PartMan\Database\Connection;
use PartMan\Support\Env;
use PartMan\Support\Jalali;
use PartMan\Support\Response;

/**
 * PHP Server-Side Authentication, Session Management, CSRF & RBAC.
 * - Uses native PHP password_hash(PASSWORD_DEFAULT) / password_verify()
 * - Stores SHA-256 session token hashes in database (`sessions` table)
 * - Uses HttpOnly + SameSite cookie + PHP session regeneration on login
 * - Enforces CSRF token + Origin check on all state-changing requests
 */
final class Auth
{
    public const COOKIE_NAME = 'partman_sid';

    public static function hashPassword(string $plain): string
    {
        return password_hash($plain, PASSWORD_DEFAULT);
    }

    public static function verifyPassword(string $plain, string $storedHash): bool
    {
        return password_verify($plain, $storedHash);
    }

    public static function randomToken(int $bytes = 32): string
    {
        return bin2hex(random_bytes($bytes));
    }

    public static function clientIp(): string
    {
        if (Env::getBool('TRUST_PROXY', false)) {
            $xff = (string)($_SERVER['HTTP_X_FORWARDED_FOR'] ?? '');
            if (trim($xff) !== '') {
                $parts = explode(',', $xff);
                return trim($parts[0]);
            }
        }
        return (string)($_SERVER['REMOTE_ADDR'] ?? 'unknown');
    }

    /**
     * @return array{token: ?string, via_cookie: bool}
     */
    public static function extractToken(): array
    {
        $authHeader = (string)($_SERVER['HTTP_AUTHORIZATION'] ?? $_SERVER['REDIRECT_HTTP_AUTHORIZATION'] ?? '');
        if ($authHeader === '' && function_exists('getallheaders')) {
            $all = getallheaders();
            if (is_array($all)) {
                foreach ($all as $k => $v) {
                    if (strtolower((string)$k) === 'authorization' && is_string($v)) {
                        $authHeader = $v;
                        break;
                    }
                }
            }
        }

        if (str_starts_with($authHeader, 'Bearer ')) {
            $t = trim(substr($authHeader, 7));
            if ($t !== '') {
                return ['token' => $t, 'via_cookie' => false];
            }
        }

        if (isset($_COOKIE[self::COOKIE_NAME]) && is_string($_COOKIE[self::COOKIE_NAME]) && $_COOKIE[self::COOKIE_NAME] !== '') {
            return ['token' => $_COOKIE[self::COOKIE_NAME], 'via_cookie' => true];
        }

        return ['token' => null, 'via_cookie' => false];
    }

    public static function setSessionCookie(string $rawToken, int $maxAgeSeconds, string $basePath): void
    {
        $secure = Response::isHttps() && Env::getBool('SESSION_SECURE_COOKIE', true);
        $path = $basePath !== '' ? rtrim($basePath, '/') . '/' : '/';

        setcookie(self::COOKIE_NAME, $rawToken, [
            'expires' => time() + $maxAgeSeconds,
            'path' => $path,
            'secure' => $secure,
            'httponly' => true,
            'samesite' => 'Lax',
        ]);
    }

    public static function clearSessionCookie(string $basePath): void
    {
        $secure = Response::isHttps() && Env::getBool('SESSION_SECURE_COOKIE', true);
        $path = $basePath !== '' ? rtrim($basePath, '/') . '/' : '/';

        setcookie(self::COOKIE_NAME, '', [
            'expires' => time() - 3600,
            'path' => $path,
            'secure' => $secure,
            'httponly' => true,
            'samesite' => 'Lax',
        ]);
    }

    /**
     * Creates a new authenticated session and rotates PHP session ID against session fixation.
     *
     * @param array<string, mixed> $user
     * @return array{session_token: string, csrf_token: string, expires_at: string}
     */
    public static function createSession(PDO $pdo, array $user, string $basePath): array
    {
        if (session_status() === PHP_SESSION_NONE && !headers_sent()) {
            session_start([
                'cookie_httponly' => true,
                'cookie_secure' => Response::isHttps() && Env::getBool('SESSION_SECURE_COOKIE', true),
                'cookie_samesite' => 'Lax',
                'use_strict_mode' => true,
            ]);
        }
        if (session_status() === PHP_SESSION_ACTIVE) {
            session_regenerate_id(true);
            $_SESSION['partman_uid'] = (int)$user['id'];
            $_SESSION['partman_role'] = (string)$user['role'];
        }

        $rawToken = self::randomToken(32);
        $tokenHash = hash('sha256', $rawToken);
        $csrfToken = self::randomToken(24);

        $lifetimeMin = max(15, (int)Connection::getSetting($pdo, 'session_lifetime_minutes', '120'));
        $now = new DateTimeImmutable('now', Jalali::utcTz());
        $nowIso = $now->format('Y-m-d\TH:i:s.v\Z');
        $expiresAt = $now->modify("+{$lifetimeMin} minutes")->format('Y-m-d\TH:i:s.v\Z');

        $stmt = $pdo->prepare(
            'INSERT INTO `sessions` (
                `token_hash`, `user_id`, `csrf_token`, `ip_address`,
                `user_agent`, `created_at`, `expires_at`, `last_seen_at`
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
        );
        $stmt->execute([
            $tokenHash,
            (int)$user['id'],
            $csrfToken,
            self::clientIp(),
            substr((string)($_SERVER['HTTP_USER_AGENT'] ?? ''), 0, 250),
            $nowIso,
            $expiresAt,
            $nowIso,
        ]);

        // Cleanup expired sessions
        $clean = $pdo->prepare('DELETE FROM `sessions` WHERE `expires_at` <= ?');
        $clean->execute([$nowIso]);

        self::setSessionCookie($rawToken, $lifetimeMin * 60, $basePath);

        return [
            'session_token' => $rawToken,
            'csrf_token' => $csrfToken,
            'expires_at' => $expiresAt,
        ];
    }

    /**
     * Authenticates current request, validates CSRF & Origin on mutating verbs.
     *
     * @return array{user: array<string, mixed>, csrf_token: string, token_hash: string}
     */
    public static function requireAuth(PDO $pdo, string $method): array
    {
        $extracted = self::extractToken();
        $token = $extracted['token'];
        $viaCookie = $extracted['via_cookie'];

        if ($token === null) {
            Response::json([
                'error' => 'برای دسترسی به این بخش ابتدا وارد سامانه شوید.',
                'code' => 'UNAUTHORIZED',
            ], 401);
        }

        $tokenHash = hash('sha256', $token);
        $nowIso = Jalali::nowUtcIso();

        $stmt = $pdo->prepare(
            'SELECT s.`token_hash`, s.`csrf_token`, s.`expires_at`,
                    u.`id`, u.`full_name`, u.`username`, u.`role`, u.`is_active`, u.`created_at`, u.`updated_at`
             FROM `sessions` s
             INNER JOIN `users` u ON u.`id` = s.`user_id`
             WHERE s.`token_hash` = ?'
        );
        $stmt->execute([$tokenHash]);
        $row = $stmt->fetch();

        if (!is_array($row) || (string)$row['expires_at'] <= $nowIso || (int)$row['is_active'] !== 1) {
            if (is_array($row)) {
                $del = $pdo->prepare('DELETE FROM `sessions` WHERE `token_hash` = ?');
                $del->execute([$tokenHash]);
            }
            Response::json([
                'error' => 'نشست کاربری شما منقضی یا غیرفعال شده است. لطفاً مجدداً وارد شوید.',
                'code' => 'SESSION_EXPIRED',
            ], 401);
        }

        $upperMethod = strtoupper($method);
        $isMutating = !in_array($upperMethod, ['GET', 'HEAD', 'OPTIONS'], true);
        if ($isMutating) {
            $origin = (string)($_SERVER['HTTP_ORIGIN'] ?? '');
            $expectedHost = (string)($_SERVER['HTTP_X_FORWARDED_HOST'] ?? $_SERVER['HTTP_HOST'] ?? '');
            if (str_contains($expectedHost, ',')) {
                $expectedHost = trim(explode(',', $expectedHost)[0]);
            }

            if ($origin !== '' && $expectedHost !== '') {
                $parsedOrigin = parse_url($origin);
                $originHost = ($parsedOrigin['host'] ?? '') . (isset($parsedOrigin['port']) ? ':' . $parsedOrigin['port'] : '');
                if (strtolower($originHost) !== strtolower($expectedHost)) {
                    Response::json([
                        'error' => 'درخواست نامعتبر از مبدأ غیرمجاز رد شد.',
                        'code' => 'ORIGIN_MISMATCH',
                    ], 403);
                }
            }

            $reqWith = (string)($_SERVER['HTTP_X_REQUESTED_WITH'] ?? '');
            if ($viaCookie && $reqWith !== 'PartMan-CRM') {
                Response::json([
                    'error' => 'هدر امنیتی درخواست ارسال نشده است.',
                    'code' => 'MISSING_SECURITY_HEADER',
                ], 403);
            }

            $providedCsrf = (string)($_SERVER['HTTP_X_CSRF_TOKEN'] ?? '');
            if ($providedCsrf === '' || !hash_equals((string)$row['csrf_token'], $providedCsrf)) {
                Response::json([
                    'error' => 'توکن امنیتی (CSRF) معتبر نیست. صفحه را تازه‌سازی کنید.',
                    'code' => 'CSRF_INVALID',
                ], 403);
            }
        }

        $upd = $pdo->prepare('UPDATE `sessions` SET `last_seen_at` = ? WHERE `token_hash` = ?');
        $upd->execute([$nowIso, $tokenHash]);

        return [
            'user' => [
                'id' => (int)$row['id'],
                'full_name' => (string)$row['full_name'],
                'username' => (string)$row['username'],
                'role' => (string)$row['role'],
                'is_active' => (int)$row['is_active'] === 1,
                'created_at' => (string)$row['created_at'],
                'updated_at' => (string)$row['updated_at'],
            ],
            'csrf_token' => (string)$row['csrf_token'],
            'token_hash' => $tokenHash,
        ];
    }

    /**
     * @param array<string, mixed> $user
     */
    public static function requireAdmin(PDO $pdo, string $logDir, array $user, string $routePath, string $method): void
    {
        if (($user['role'] ?? '') !== 'admin') {
            AuditLogger::record(
                $pdo,
                $logDir,
                (int)$user['id'],
                (string)$user['full_name'],
                'unauthorized_admin_access',
                'route',
                $routePath,
                'denied',
                "دسترسی غیرمجاز کارشناس به مسیر {$method} {$routePath}",
                self::clientIp()
            );
            Response::json([
                'error' => 'شما مجوز انجام این عملیات مدیریتی را ندارید.',
                'code' => 'FORBIDDEN',
            ], 403);
        }
    }
}
