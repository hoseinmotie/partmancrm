<?php

declare(strict_types=1);

namespace PartMan\Database;

use PDO;
use PDOException;
use PartMan\Support\Env;

/**
 * Dual-engine PDO Connection factory supporting:
 * - SQLite (PDO_SQLITE) for Windows / XAMPP / local LAN
 * - MySQL / MariaDB (PDO_MYSQL) for Linux Shared Hosting (cPanel / DirectAdmin) and VPS
 */
final class Connection
{
    private static ?PDO $pdo = null;
    private static string $activeDriver = 'sqlite';

    /**
     * @param array<string, mixed> $config
     */
    public static function connect(array $config): PDO
    {
        if (self::$pdo !== null) {
            return self::$pdo;
        }

        self::$pdo = self::createPdo($config);
        self::$activeDriver = strtolower((string)($config['db']['driver'] ?? 'sqlite'));
        return self::$pdo;
    }

    public static function driver(): string
    {
        return self::$activeDriver;
    }

    public static function reset(): void
    {
        self::$pdo = null;
    }

    /**
     * Creates a fresh PDO connection (also used by Installation Wizard "Test Connection").
     *
     * @param array<string, mixed> $config
     */
    public static function createPdo(array $config): PDO
    {
        $db = $config['db'];
        $driver = strtolower(trim((string)($db['driver'] ?? 'sqlite')));

        $errors = Env::validateDatabaseConfig($db);
        if ($errors !== []) {
            throw new \RuntimeException($errors[0]);
        }

        $options = [
            PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
            PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
            PDO::ATTR_EMULATE_PREPARES => false,
        ];

        if ($driver === 'sqlite') {
            if (!extension_loaded('pdo_sqlite')) {
                throw new \RuntimeException('افزونه PDO_SQLITE در PHP فعال نیست.');
            }
            $dbPath = (string)$db['path'];
            $dir = dirname($dbPath);
            if (!is_dir($dir)) {
                @mkdir($dir, 0750, true);
            }
            $pdo = new PDO('sqlite:' . $dbPath, null, null, $options);
            $pdo->exec('PRAGMA journal_mode = WAL');
            $pdo->exec('PRAGMA foreign_keys = ON');
            $pdo->exec('PRAGMA busy_timeout = 5000');
            $pdo->exec('PRAGMA synchronous = NORMAL');
            return $pdo;
        }

        if ($driver === 'mysql') {
            if (!extension_loaded('pdo_mysql')) {
                throw new \RuntimeException('افزونه PDO_MYSQL در PHP فعال نیست.');
            }
            $host = (string)$db['host'];
            $port = (int)($db['port'] ?? 3306);
            $database = (string)$db['database'];
            $username = (string)$db['username'];
            $password = (string)($db['password'] ?? '');

            $dsn = sprintf('mysql:host=%s;port=%d;dbname=%s;charset=utf8mb4', $host, $port, $database);
            $options[PDO::MYSQL_ATTR_INIT_COMMAND] = "SET NAMES utf8mb4 COLLATE utf8mb4_unicode_ci, sql_mode='STRICT_TRANS_TABLES,ERROR_FOR_DIVISION_BY_ZERO,NO_ENGINE_SUBSTITUTION'";
            return new PDO($dsn, $username, $password, $options);
        }

        throw new PDOException('درایور پایگاه داده پشتیبانی نمی‌شود.');
    }

    public static function getSetting(PDO $pdo, string $key, string $fallback = ''): string
    {
        $stmt = $pdo->prepare('SELECT `value` FROM `settings` WHERE `key` = ?');
        $stmt->execute([$key]);
        $row = $stmt->fetch();
        return is_array($row) && isset($row['value']) ? (string)$row['value'] : $fallback;
    }

    public static function setSetting(PDO $pdo, string $key, string $value): void
    {
        $now = \PartMan\Support\Jalali::nowUtcIso();
        $driver = $pdo->getAttribute(PDO::ATTR_DRIVER_NAME);
        if ($driver === 'mysql') {
            $stmt = $pdo->prepare(
                'INSERT INTO `settings` (`key`, `value`, `updated_at`) VALUES (?, ?, ?)
                 ON DUPLICATE KEY UPDATE `value` = VALUES(`value`), `updated_at` = VALUES(`updated_at`)'
            );
            $stmt->execute([$key, $value, $now]);
        } else {
            $stmt = $pdo->prepare(
                'INSERT INTO `settings` (`key`, `value`, `updated_at`) VALUES (?, ?, ?)
                 ON CONFLICT(`key`) DO UPDATE SET `value` = excluded.`value`, `updated_at` = excluded.`updated_at`'
            );
            $stmt->execute([$key, $value, $now]);
        }
    }

    public static function isUniqueConstraintViolation(PDOException $e): bool
    {
        $sqlState = (string)($e->errorInfo[0] ?? $e->getCode());
        $driverCode = (int)($e->errorInfo[1] ?? 0);
        // SQLite: 23000 / 19; MySQL/MariaDB: 23000 / 1062
        return $sqlState === '23000' || $driverCode === 1062 || $driverCode === 19
            || str_contains($e->getMessage(), 'UNIQUE constraint failed')
            || str_contains($e->getMessage(), 'Duplicate entry');
    }
}
