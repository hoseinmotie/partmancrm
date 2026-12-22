<?php

declare(strict_types=1);

namespace PartMan\Services;

use PDO;
use PartMan\Database\Connection;
use PartMan\Security\AuditLogger;
use PartMan\Support\Jalali;

/**
 * Dual-Engine Backup & Controlled Restore Service (§42).
 * - SQLite: uses VACUUM INTO (transactionally consistent online snapshot)
 * - MySQL/MariaDB: generates transactional SQL dump purely in PHP PDO
 *   (works on Linux Shared Hosting even when mysqldump / exec() is disabled!)
 * - Always creates portable Schema v2.0.0 JSON snapshot as well
 * - Enforces path confinement and pre-restore automatic safety backup
 */
final class BackupService
{
    /**
     * @return array<string, mixed>
     */
    public static function buildJsonSnapshot(PDO $pdo, bool $includePasswordHashes = true): array
    {
        $userCols = $includePasswordHashes
            ? '`id`, `full_name`, `username`, `password_hash`, `role`, `is_active`, `created_at`, `updated_at`'
            : '`id`, `full_name`, `username`, `role`, `is_active`, `created_at`, `updated_at`';

        return [
            'schema_version' => '2.0.0',
            'app_name' => 'PartMan CRM',
            'exported_at_utc' => Jalali::nowUtcIso(),
            'timezone' => 'Asia/Tehran',
            'tables' => [
                'users' => $pdo->query("SELECT {$userCols} FROM `users` ORDER BY `id` ASC")->fetchAll(),
                'contacts' => $pdo->query('SELECT * FROM `contacts` ORDER BY `sort_order` ASC, `id` ASC')->fetchAll(),
                'call_logs' => $pdo->query('SELECT * FROM `call_logs` ORDER BY `id` ASC')->fetchAll(),
                'call_log_corrections' => $pdo->query('SELECT * FROM `call_log_corrections` ORDER BY `id` ASC')->fetchAll(),
                'contact_status_history' => $pdo->query('SELECT * FROM `contact_status_history` ORDER BY `id` ASC')->fetchAll(),
                'daily_queue_snapshots' => $pdo->query('SELECT * FROM `daily_queue_snapshots` ORDER BY `local_date` ASC')->fetchAll(),
                'settings' => $pdo->query('SELECT * FROM `settings` ORDER BY `key` ASC')->fetchAll(),
            ],
        ];
    }

    /**
     * Pure-PHP transactional SQL dump for MySQL/MariaDB (no shell_exec or mysqldump needed).
     */
    private static function dumpMysqlToFile(PDO $pdo, string $targetSqlPath): void
    {
        $tables = [
            'users',
            'contacts',
            'call_logs',
            'call_log_corrections',
            'contact_status_history',
            'daily_queue_snapshots',
            'settings',
            'schema_migrations',
        ];

        $fh = fopen($targetSqlPath, 'wb');
        if ($fh === false) {
            throw new \RuntimeException('امکان ایجاد فایل پشتیبان SQL در مسیر ذخیره‌سازی وجود ندارد.');
        }

        try {
            fwrite($fh, "-- PartMan CRM V2.0 Pure-PHP MySQL/MariaDB Backup\n");
            fwrite($fh, '-- Generated UTC: ' . Jalali::nowUtcIso() . "\n\n");
            fwrite($fh, "SET NAMES utf8mb4;\nSET FOREIGN_KEY_CHECKS=0;\n\n");

            foreach ($tables as $table) {
                $createRow = $pdo->query("SHOW CREATE TABLE `{$table}`")->fetch();
                if (is_array($createRow) && isset($createRow['Create Table'])) {
                    fwrite($fh, "DROP TABLE IF EXISTS `{$table}`;\n");
                    fwrite($fh, $createRow['Create Table'] . ";\n\n");
                }

                $rows = $pdo->query("SELECT * FROM `{$table}`")->fetchAll();
                foreach ($rows as $row) {
                    $cols = array_map(static fn(string $c): string => "`{$c}`", array_keys($row));
                    $vals = array_map(static function (mixed $v) use ($pdo): string {
                        if ($v === null) {
                            return 'NULL';
                        }
                        return $pdo->quote((string)$v);
                    }, array_values($row));
                    fwrite($fh, "INSERT INTO `{$table}` (" . implode(', ', $cols) . ') VALUES (' . implode(', ', $vals) . ");\n");
                }
                fwrite($fh, "\n");
            }

            fwrite($fh, "SET FOREIGN_KEY_CHECKS=1;\n");
        } finally {
            fclose($fh);
            @chmod($targetSqlPath, 0640);
        }
    }

    /**
     * @param array{id: ?int, full_name: string} $actor
     * @return array<string, mixed>
     */
    public static function createBackup(
        PDO $pdo,
        string $backupDir,
        string $logDir,
        array $actor,
        string $ipAddress
    ): array {
        if (!is_dir($backupDir)) {
            @mkdir($backupDir, 0750, true);
        }

        $stamp = gmdate('Y-m-d\TH-i-s\Z');
        $driver = strtolower((string)$pdo->getAttribute(PDO::ATTR_DRIVER_NAME));

        $primaryFileName = '';
        $primaryType = 'sqlite';

        if ($driver === 'sqlite') {
            $primaryFileName = "partman-backup-{$stamp}.sqlite";
            $primaryFullPath = $backupDir . DIRECTORY_SEPARATOR . $primaryFileName;
            // Transactional SQLite online backup via VACUUM INTO
            $quotedPath = str_replace("'", "''", $primaryFullPath);
            $pdo->exec("VACUUM INTO '{$quotedPath}'");
            @chmod($primaryFullPath, 0640);
            $primaryType = 'sqlite';
        } else {
            $primaryFileName = "partman-backup-{$stamp}.sql";
            $primaryFullPath = $backupDir . DIRECTORY_SEPARATOR . $primaryFileName;
            self::dumpMysqlToFile($pdo, $primaryFullPath);
            $primaryType = 'sql';
        }

        $jsonFileName = "partman-snapshot-{$stamp}.json";
        $jsonFullPath = $backupDir . DIRECTORY_SEPARATOR . $jsonFileName;
        $snapshot = self::buildJsonSnapshot($pdo, true);
        file_put_contents(
            $jsonFullPath,
            json_encode($snapshot, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_PRETTY_PRINT) ?: '{}',
            LOCK_EX
        );
        @chmod($jsonFullPath, 0640);

        $now = Jalali::nowUtcIso();
        Connection::setSetting($pdo, 'last_backup_at', $now);
        Connection::setSetting($pdo, 'last_backup_status', 'success');

        self::pruneExpired($pdo, $backupDir);

        AuditLogger::record(
            $pdo,
            $logDir,
            $actor['id'],
            $actor['full_name'],
            'backup_created',
            'backup',
            $primaryFileName,
            'success',
            "تهیه نسخه پشتیبان ({$primaryType} + JSON) با موفقیت انجام شد",
            $ipAddress
        );

        return [
            'primary_file' => [
                'filename' => $primaryFileName,
                'size_bytes' => (int)(@filesize($primaryFullPath) ?: 0),
                'created_at' => $now,
                'type' => $primaryType,
            ],
            'json_file' => [
                'filename' => $jsonFileName,
                'size_bytes' => (int)(@filesize($jsonFullPath) ?: 0),
                'created_at' => $now,
                'type' => 'json',
            ],
        ];
    }

    /**
     * @return array<int, array<string, mixed>>
     */
    public static function listBackups(string $backupDir): array
    {
        if (!is_dir($backupDir)) {
            return [];
        }
        $entries = scandir($backupDir);
        if (!is_array($entries)) {
            return [];
        }

        $out = [];
        foreach ($entries as $name) {
            if (!preg_match('/^partman-[a-zA-Z0-9._-]+\.(sqlite|sql|json)$/', $name)) {
                continue;
            }
            $full = $backupDir . DIRECTORY_SEPARATOR . $name;
            if (!is_file($full)) {
                continue;
            }
            $type = str_ends_with($name, '.json') ? 'json' : (str_ends_with($name, '.sql') ? 'sql' : 'sqlite');
            $mtime = @filemtime($full) ?: time();
            $out[] = [
                'filename' => $name,
                'size_bytes' => (int)(@filesize($full) ?: 0),
                'created_at' => gmdate('Y-m-d\TH:i:s.000\Z', $mtime),
                'type' => $type,
            ];
        }

        usort($out, static fn(array $a, array $b): int => strcmp((string)$b['created_at'], (string)$a['created_at']));
        return $out;
    }

    public static function resolveSafePath(string $backupDir, string $filename): ?string
    {
        if (preg_match('/^[a-zA-Z0-9._-]+$/', $filename) !== 1) {
            return null;
        }
        $realBase = realpath($backupDir);
        if ($realBase === false) {
            return null;
        }
        $candidate = realpath($realBase . DIRECTORY_SEPARATOR . $filename);
        if ($candidate === false || !is_file($candidate)) {
            return null;
        }
        if (!str_starts_with($candidate, $realBase . DIRECTORY_SEPARATOR)) {
            return null;
        }
        return $candidate;
    }

    public static function pruneExpired(PDO $pdo, string $backupDir): int
    {
        $days = max(1, (int)Connection::getSetting($pdo, 'backup_retention_days', '30'));
        $cutoff = time() - ($days * 86400);
        if (!is_dir($backupDir)) {
            return 0;
        }
        $removed = 0;
        foreach (scandir($backupDir) ?: [] as $name) {
            if (!preg_match('/^partman-[a-zA-Z0-9._-]+\.(sqlite|sql|json)$/', $name)) {
                continue;
            }
            $full = $backupDir . DIRECTORY_SEPARATOR . $name;
            if (is_file($full) && (@filemtime($full) ?: time()) < $cutoff) {
                if (@unlink($full)) {
                    $removed++;
                }
            }
        }
        return $removed;
    }

    /**
     * Controlled 9-step restore from JSON v2.0.0 snapshot (§42).
     * Never executes uploaded PHP or arbitrary SQL.
     *
     * @param array{id: int, full_name: string} $actor
     * @return array{contacts_restored: int, calls_restored: int, safety_backup: string}
     */
    public static function restoreFromJsonSnapshot(
        PDO $pdo,
        string $backupDir,
        string $logDir,
        mixed $payload,
        array $actor,
        string $ipAddress
    ): array {
        if (!is_array($payload) || ($payload['schema_version'] ?? '') !== '2.0.0' || !is_array($payload['tables'] ?? null)) {
            throw new \InvalidArgumentException('نسخه یا ساختار فایل بکاپ با PartMan CRM V2.0 سازگار نیست.');
        }

        $tables = $payload['tables'];
        if (!is_array($tables['contacts'] ?? null) || !is_array($tables['call_logs'] ?? null)) {
            throw new \InvalidArgumentException('جداول اصلی مخاطبان یا سوابق تماس در فایل بکاپ یافت نشد.');
        }

        // Step 4 (§42): Automatic pre-restore safety backup before touching current data
        $safety = self::createBackup($pdo, $backupDir, $logDir, $actor, $ipAddress);

        $driver = strtolower((string)$pdo->getAttribute(PDO::ATTR_DRIVER_NAME));
        $isMysql = ($driver === 'mysql');

        $pdo->beginTransaction();
        try {
            $pdo->exec($isMysql ? 'SET FOREIGN_KEY_CHECKS = 0' : 'PRAGMA foreign_keys = OFF');

            foreach (['call_log_corrections', 'call_logs', 'contact_status_history', 'daily_queue_snapshots', 'idempotency_requests', 'contacts'] as $tbl) {
                $pdo->exec("DELETE FROM `{$tbl}`");
            }

            $insContact = $pdo->prepare(
                'INSERT INTO `contacts` (
                    `id`, `sort_order`, `full_name`, `business_name`, `mobile`, `secondary_phone`,
                    `specialty`, `address`, `region`, `vehicle_specialties`, `general_notes`,
                    `is_active`, `created_by`, `created_at`, `updated_at`, `deactivated_at`, `deactivation_reason`
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
            );
            foreach ($tables['contacts'] as $c) {
                if (!is_array($c)) {
                    continue;
                }
                $insContact->execute([
                    $c['id'],
                    $c['sort_order'],
                    $c['full_name'],
                    $c['business_name'] ?? null,
                    $c['mobile'],
                    $c['secondary_phone'] ?? null,
                    $c['specialty'] ?? 'تعیین نشده',
                    $c['address'] ?? null,
                    $c['region'] ?? null,
                    $c['vehicle_specialties'] ?? null,
                    $c['general_notes'] ?? null,
                    (int)($c['is_active'] ?? 1),
                    $c['created_by'] ?? null,
                    $c['created_at'] ?? Jalali::nowUtcIso(),
                    $c['updated_at'] ?? Jalali::nowUtcIso(),
                    $c['deactivated_at'] ?? null,
                    $c['deactivation_reason'] ?? null,
                ]);
            }

            $insCall = $pdo->prepare(
                'INSERT INTO `call_logs` (
                    `id`, `contact_id`, `user_id`, `call_status`, `notes`,
                    `logged_at_utc`, `local_call_date`, `follow_up_at`, `request_id`
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
            );
            foreach ($tables['call_logs'] as $l) {
                if (!is_array($l)) {
                    continue;
                }
                $insCall->execute([
                    $l['id'],
                    $l['contact_id'],
                    $l['user_id'],
                    $l['call_status'],
                    $l['notes'] ?? null,
                    $l['logged_at_utc'],
                    $l['local_call_date'],
                    $l['follow_up_at'] ?? null,
                    $l['request_id'] ?? 'restored',
                ]);
            }

            if (is_array($tables['call_log_corrections'] ?? null)) {
                $insCorr = $pdo->prepare(
                    'INSERT INTO `call_log_corrections` (
                        `id`, `call_log_id`, `admin_user_id`, `previous_status`, `corrected_status`,
                        `previous_notes`, `corrected_notes`, `reason`, `created_at`
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
                );
                foreach ($tables['call_log_corrections'] as $r) {
                    if (!is_array($r)) {
                        continue;
                    }
                    $insCorr->execute([
                        $r['id'],
                        $r['call_log_id'],
                        $r['admin_user_id'],
                        $r['previous_status'],
                        $r['corrected_status'],
                        $r['previous_notes'] ?? null,
                        $r['corrected_notes'] ?? null,
                        $r['reason'],
                        $r['created_at'],
                    ]);
                }
            }

            if (is_array($tables['contact_status_history'] ?? null)) {
                $insHist = $pdo->prepare(
                    'INSERT INTO `contact_status_history` (
                        `id`, `contact_id`, `is_active`, `reason`, `changed_by`, `local_date`, `changed_at_utc`
                    ) VALUES (?, ?, ?, ?, ?, ?, ?)'
                );
                foreach ($tables['contact_status_history'] as $h) {
                    if (!is_array($h)) {
                        continue;
                    }
                    $insHist->execute([
                        $h['id'],
                        $h['contact_id'],
                        (int)$h['is_active'],
                        $h['reason'] ?? null,
                        $h['changed_by'] ?? null,
                        $h['local_date'],
                        $h['changed_at_utc'],
                    ]);
                }
            }

            if (is_array($tables['daily_queue_snapshots'] ?? null)) {
                $insSnap = $pdo->prepare(
                    'INSERT INTO `daily_queue_snapshots` (
                        `local_date`, `eligible_count`, `eligible_contact_ids`, `created_at_utc`, `updated_at_utc`
                    ) VALUES (?, ?, ?, ?, ?)'
                );
                foreach ($tables['daily_queue_snapshots'] as $s) {
                    if (!is_array($s)) {
                        continue;
                    }
                    $insSnap->execute([
                        $s['local_date'],
                        (int)$s['eligible_count'],
                        is_string($s['eligible_contact_ids']) ? $s['eligible_contact_ids'] : json_encode($s['eligible_contact_ids']),
                        $s['created_at_utc'],
                        $s['updated_at_utc'],
                    ]);
                }
            }

            $pdo->exec($isMysql ? 'SET FOREIGN_KEY_CHECKS = 1' : 'PRAGMA foreign_keys = ON');
            $pdo->commit();
        } catch (\Throwable $e) {
            if ($pdo->inTransaction()) {
                $pdo->rollBack();
            }
            $pdo->exec($isMysql ? 'SET FOREIGN_KEY_CHECKS = 1' : 'PRAGMA foreign_keys = ON');
            throw $e;
        }

        if (!$isMysql) {
            $check = $pdo->query('PRAGMA integrity_check')->fetchColumn();
            if ($check !== 'ok') {
                throw new \RuntimeException('بررسی یکپارچگی پایگاه داده پس از بازیابی ناموفق بود.');
            }
        }

        AuditLogger::record(
            $pdo,
            $logDir,
            $actor['id'],
            $actor['full_name'],
            'backup_restored',
            'backup',
            (string)$safety['primary_file']['filename'],
            'success',
            sprintf('بازیابی %d مخاطب و %d تماس انجام شد', count($tables['contacts']), count($tables['call_logs'])),
            $ipAddress
        );

        return [
            'contacts_restored' => count($tables['contacts']),
            'calls_restored' => count($tables['call_logs']),
            'safety_backup' => (string)$safety['primary_file']['filename'],
        ];
    }
}
