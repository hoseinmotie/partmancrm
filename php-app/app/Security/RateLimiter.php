<?php

declare(strict_types=1);

namespace PartMan\Security;

use DateTimeImmutable;
use PDO;
use PartMan\Support\Jalali;
use PartMan\Support\Response;

/**
 * Persistent database-backed Rate Limiter for PHP Shared Hosting & Windows XAMPP.
 * - Login attempts: 5 failures in 15 minutes per username + IP
 * - Operational endpoints: persistent bucket table (works across PHP-FPM / Apache workers)
 */
final class RateLimiter
{
    private const LOGIN_WINDOW_SECONDS = 900; // 15 min
    private const LOGIN_MAX_FAILURES = 5;

    /**
     * @return array{allowed: bool, retry_after_seconds: int}
     */
    public static function checkLogin(PDO $pdo, string $username, string $ipAddress): array
    {
        $cutoff = (new DateTimeImmutable('now', Jalali::utcTz()))
            ->modify('-' . self::LOGIN_WINDOW_SECONDS . ' seconds')
            ->format('Y-m-d\TH:i:s.v\Z');

        $normUser = strtolower(trim($username));
        $stmt = $pdo->prepare(
            'SELECT COUNT(*) AS cnt, MIN(`attempted_at`) AS oldest
             FROM `login_attempts`
             WHERE `username_key` = ? AND `ip_address` = ? AND `succeeded` = 0 AND `attempted_at` >= ?'
        );
        $stmt->execute([$normUser, $ipAddress, $cutoff]);
        $row = $stmt->fetch();

        $cnt = (int)($row['cnt'] ?? 0);
        if ($cnt >= self::LOGIN_MAX_FAILURES) {
            $oldestTs = isset($row['oldest']) && is_string($row['oldest'])
                ? strtotime($row['oldest'])
                : time();
            $retryAfter = max(1, ($oldestTs + self::LOGIN_WINDOW_SECONDS) - time());
            return ['allowed' => false, 'retry_after_seconds' => $retryAfter];
        }

        return ['allowed' => true, 'retry_after_seconds' => 0];
    }

    public static function recordLoginAttempt(PDO $pdo, string $username, string $ipAddress, bool $succeeded): void
    {
        $normUser = strtolower(trim($username));
        $stmt = $pdo->prepare(
            'INSERT INTO `login_attempts` (`username_key`, `ip_address`, `attempted_at`, `succeeded`)
             VALUES (?, ?, ?, ?)'
        );
        $stmt->execute([$normUser, $ipAddress, Jalali::nowUtcIso(), $succeeded ? 1 : 0]);

        if ($succeeded) {
            $del = $pdo->prepare(
                'DELETE FROM `login_attempts` WHERE `username_key` = ? AND `ip_address` = ? AND `succeeded` = 0'
            );
            $del->execute([$normUser, $ipAddress]);
        }
    }

    public static function enforceBucket(
        PDO $pdo,
        string $namespace,
        string $identity,
        int $maxRequests,
        int $windowSeconds
    ): void {
        $bucketKey = substr($namespace . ':' . $identity, 0, 128);
        $now = time();

        $stmt = $pdo->prepare('SELECT `hits`, `reset_at` FROM `rate_limits` WHERE `bucket_key` = ?');
        $stmt->execute([$bucketKey]);
        $row = $stmt->fetch();

        if (!is_array($row) || $now >= (int)$row['reset_at']) {
            $resetAt = $now + $windowSeconds;
            $driver = strtolower((string)$pdo->getAttribute(PDO::ATTR_DRIVER_NAME));
            if ($driver === 'mysql') {
                $up = $pdo->prepare(
                    'INSERT INTO `rate_limits` (`bucket_key`, `hits`, `reset_at`) VALUES (?, 1, ?)
                     ON DUPLICATE KEY UPDATE `hits` = 1, `reset_at` = VALUES(`reset_at`)'
                );
            } else {
                $up = $pdo->prepare(
                    'INSERT INTO `rate_limits` (`bucket_key`, `hits`, `reset_at`) VALUES (?, 1, ?)
                     ON CONFLICT(`bucket_key`) DO UPDATE SET `hits` = 1, `reset_at` = excluded.`reset_at`'
                );
            }
            $up->execute([$bucketKey, $resetAt]);
            return;
        }

        $hits = (int)$row['hits'];
        if ($hits >= $maxRequests) {
            $retryAfter = max(1, (int)$row['reset_at'] - $now);
            header('Retry-After: ' . $retryAfter);
            Response::json([
                'error' => 'تعداد درخواست‌های شما بیش از حد مجاز است. لطفاً چند لحظه صبر کنید و دوباره تلاش کنید.',
                'code' => 'RATE_LIMITED',
                'retry_after_seconds' => $retryAfter,
            ], 429);
        }

        $inc = $pdo->prepare('UPDATE `rate_limits` SET `hits` = `hits` + 1 WHERE `bucket_key` = ?');
        $inc->execute([$bucketKey]);
    }
}
