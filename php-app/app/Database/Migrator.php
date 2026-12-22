<?php

declare(strict_types=1);

namespace PartMan\Database;

use PDO;
use PartMan\Support\Env;
use PartMan\Support\Jalali;

/**
 * Dual-engine Schema Migrator for SQLite and MySQL/MariaDB.
 * Executes idempotently with version tracking in `schema_migrations`.
 */
final class Migrator
{
    public static function migrate(PDO $pdo): void
    {
        $driver = strtolower((string)$pdo->getAttribute(PDO::ATTR_DRIVER_NAME));
        $isMysql = ($driver === 'mysql');

        if ($isMysql) {
            $pdo->exec('
                CREATE TABLE IF NOT EXISTS `schema_migrations` (
                    `version` VARCHAR(64) PRIMARY KEY,
                    `applied_at` VARCHAR(40) NOT NULL
                ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
            ');
        } else {
            $pdo->exec('
                CREATE TABLE IF NOT EXISTS `schema_migrations` (
                    `version` TEXT PRIMARY KEY,
                    `applied_at` TEXT NOT NULL
                )
            ');
        }

        $applied = [];
        foreach ($pdo->query('SELECT `version` FROM `schema_migrations`')->fetchAll() as $row) {
            $applied[(string)$row['version']] = true;
        }

        if (!isset($applied['001_initial_schema'])) {
            $statements = $isMysql ? self::mysqlInitialStatements() : self::sqliteInitialStatements();
            foreach ($statements as $sql) {
                $pdo->exec($sql);
            }
            $stmt = $pdo->prepare('INSERT INTO `schema_migrations` (`version`, `applied_at`) VALUES (?, ?)');
            $stmt->execute(['001_initial_schema', Jalali::nowUtcIso()]);
        }

        self::ensureDefaultSettings($pdo, $isMysql);
    }

    private static function ensureDefaultSettings(PDO $pdo, bool $isMysql): void
    {
        $now = Jalali::nowUtcIso();
        $defaults = [
            'app_name' => 'PartMan CRM',
            'store_name' => 'فروشگاه پارت‌من',
            'store_slogan' => 'مرجع تخصصی قطعات ماشین‌های چینی',
            'store_address' => 'مشهد، بلوار معلم، بین معلم ۵۳ و میدان دانش، فروشگاه پارت‌من',
            'store_landline' => '05191551600',
            'store_mobile' => '09982151600',
            'timezone' => 'Asia/Tehran',
            'session_lifetime_minutes' => (string)Env::getInt('SESSION_LIFETIME', 120),
            'backup_retention_days' => (string)Env::getInt('BACKUP_RETENTION_DAYS', 30),
            'setup_completed' => 'false',
            'seeded_v2' => 'false',
            'last_backup_at' => '',
            'last_backup_status' => 'never',
        ];

        $sql = $isMysql
            ? 'INSERT IGNORE INTO `settings` (`key`, `value`, `updated_at`) VALUES (?, ?, ?)'
            : 'INSERT OR IGNORE INTO `settings` (`key`, `value`, `updated_at`) VALUES (?, ?, ?)';

        $stmt = $pdo->prepare($sql);
        foreach ($defaults as $k => $v) {
            $stmt->execute([$k, $v, $now]);
        }
    }

    /**
     * @return string[]
     */
    private static function sqliteInitialStatements(): array
    {
        return [
            "CREATE TABLE IF NOT EXISTS users (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                full_name TEXT NOT NULL,
                username TEXT NOT NULL UNIQUE COLLATE NOCASE,
                password_hash TEXT NOT NULL,
                role TEXT NOT NULL CHECK(role IN ('admin', 'sales_agent')),
                is_active INTEGER NOT NULL DEFAULT 1,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            )",
            "CREATE TABLE IF NOT EXISTS sessions (
                token_hash TEXT PRIMARY KEY,
                user_id INTEGER NOT NULL,
                csrf_token TEXT NOT NULL,
                ip_address TEXT,
                user_agent TEXT,
                created_at TEXT NOT NULL,
                expires_at TEXT NOT NULL,
                last_seen_at TEXT NOT NULL,
                FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
            )",
            "CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id)",
            "CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires_at)",
            "CREATE TABLE IF NOT EXISTS contacts (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                sort_order INTEGER NOT NULL,
                full_name TEXT NOT NULL,
                business_name TEXT,
                mobile TEXT NOT NULL UNIQUE,
                secondary_phone TEXT,
                specialty TEXT NOT NULL DEFAULT 'تعیین نشده',
                address TEXT,
                region TEXT,
                vehicle_specialties TEXT,
                general_notes TEXT,
                is_active INTEGER NOT NULL DEFAULT 1,
                created_by INTEGER,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL,
                deactivated_at TEXT,
                deactivation_reason TEXT,
                FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL
            )",
            "CREATE INDEX IF NOT EXISTS idx_contacts_sort ON contacts(sort_order, id)",
            "CREATE INDEX IF NOT EXISTS idx_contacts_active ON contacts(is_active)",
            "CREATE INDEX IF NOT EXISTS idx_contacts_specialty ON contacts(specialty)",
            "CREATE TABLE IF NOT EXISTS call_logs (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                contact_id INTEGER NOT NULL,
                user_id INTEGER NOT NULL,
                call_status TEXT NOT NULL CHECK(call_status IN ('no_answer','interested','follow_up','not_interested','purchased')),
                notes TEXT,
                logged_at_utc TEXT NOT NULL,
                local_call_date TEXT NOT NULL,
                follow_up_at TEXT,
                request_id TEXT NOT NULL,
                FOREIGN KEY (contact_id) REFERENCES contacts(id) ON DELETE RESTRICT,
                FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE RESTRICT,
                UNIQUE(contact_id, local_call_date)
            )",
            "CREATE INDEX IF NOT EXISTS idx_call_logs_date ON call_logs(local_call_date)",
            "CREATE INDEX IF NOT EXISTS idx_call_logs_contact ON call_logs(contact_id, logged_at_utc DESC)",
            "CREATE INDEX IF NOT EXISTS idx_call_logs_user ON call_logs(user_id, local_call_date)",
            "CREATE INDEX IF NOT EXISTS idx_call_logs_status ON call_logs(call_status)",
            "CREATE INDEX IF NOT EXISTS idx_call_logs_followup ON call_logs(follow_up_at)",
            "CREATE TABLE IF NOT EXISTS call_log_corrections (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                call_log_id INTEGER NOT NULL,
                admin_user_id INTEGER NOT NULL,
                previous_status TEXT NOT NULL,
                corrected_status TEXT NOT NULL CHECK(corrected_status IN ('no_answer','interested','follow_up','not_interested','purchased')),
                previous_notes TEXT,
                corrected_notes TEXT,
                reason TEXT NOT NULL,
                created_at TEXT NOT NULL,
                FOREIGN KEY (call_log_id) REFERENCES call_logs(id) ON DELETE RESTRICT,
                FOREIGN KEY (admin_user_id) REFERENCES users(id) ON DELETE RESTRICT
            )",
            "CREATE INDEX IF NOT EXISTS idx_corrections_log ON call_log_corrections(call_log_id)",
            "CREATE TABLE IF NOT EXISTS contact_status_history (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                contact_id INTEGER NOT NULL,
                is_active INTEGER NOT NULL,
                reason TEXT,
                changed_by INTEGER,
                local_date TEXT NOT NULL,
                changed_at_utc TEXT NOT NULL,
                FOREIGN KEY (contact_id) REFERENCES contacts(id) ON DELETE RESTRICT,
                FOREIGN KEY (changed_by) REFERENCES users(id) ON DELETE SET NULL
            )",
            "CREATE INDEX IF NOT EXISTS idx_status_history_contact ON contact_status_history(contact_id, changed_at_utc)",
            "CREATE INDEX IF NOT EXISTS idx_status_history_date ON contact_status_history(local_date)",
            "CREATE TABLE IF NOT EXISTS daily_queue_snapshots (
                local_date TEXT PRIMARY KEY,
                eligible_count INTEGER NOT NULL,
                eligible_contact_ids TEXT NOT NULL,
                created_at_utc TEXT NOT NULL,
                updated_at_utc TEXT NOT NULL
            )",
            "CREATE TABLE IF NOT EXISTS idempotency_requests (
                idempotency_key TEXT PRIMARY KEY,
                user_id INTEGER NOT NULL,
                endpoint TEXT NOT NULL,
                request_hash TEXT NOT NULL,
                response_status INTEGER NOT NULL,
                response_body TEXT NOT NULL,
                created_at TEXT NOT NULL,
                FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
            )",
            "CREATE INDEX IF NOT EXISTS idx_idempotency_created ON idempotency_requests(created_at)",
            "CREATE TABLE IF NOT EXISTS audit_logs (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                created_at TEXT NOT NULL,
                actor_user_id INTEGER,
                actor_name TEXT,
                action TEXT NOT NULL,
                entity_type TEXT NOT NULL,
                entity_id TEXT,
                result TEXT NOT NULL CHECK(result IN ('success', 'failure', 'denied')),
                details TEXT,
                ip_address TEXT
            )",
            "CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_logs(created_at DESC)",
            "CREATE TABLE IF NOT EXISTS login_attempts (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                username_key TEXT NOT NULL,
                ip_address TEXT NOT NULL,
                attempted_at TEXT NOT NULL,
                succeeded INTEGER NOT NULL DEFAULT 0
            )",
            "CREATE INDEX IF NOT EXISTS idx_login_attempts_lookup ON login_attempts(username_key, ip_address, attempted_at)",
            "CREATE TABLE IF NOT EXISTS rate_limits (
                bucket_key TEXT PRIMARY KEY,
                hits INTEGER NOT NULL,
                reset_at INTEGER NOT NULL
            )",
            "CREATE TABLE IF NOT EXISTS settings (
                `key` TEXT PRIMARY KEY,
                `value` TEXT NOT NULL,
                updated_at TEXT NOT NULL
            )",
        ];
    }

    /**
     * @return string[]
     */
    private static function mysqlInitialStatements(): array
    {
        return [
            "CREATE TABLE IF NOT EXISTS `users` (
                `id` INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
                `full_name` VARCHAR(120) NOT NULL,
                `username` VARCHAR(40) NOT NULL,
                `password_hash` VARCHAR(255) NOT NULL,
                `role` VARCHAR(20) NOT NULL,
                `is_active` TINYINT(1) NOT NULL DEFAULT 1,
                `created_at` VARCHAR(40) NOT NULL,
                `updated_at` VARCHAR(40) NOT NULL,
                UNIQUE KEY `uq_users_username` (`username`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",
            "CREATE TABLE IF NOT EXISTS `sessions` (
                `token_hash` CHAR(64) NOT NULL PRIMARY KEY,
                `user_id` INT UNSIGNED NOT NULL,
                `csrf_token` VARCHAR(128) NOT NULL,
                `ip_address` VARCHAR(64) NULL,
                `user_agent` VARCHAR(255) NULL,
                `created_at` VARCHAR(40) NOT NULL,
                `expires_at` VARCHAR(40) NOT NULL,
                `last_seen_at` VARCHAR(40) NOT NULL,
                KEY `idx_sessions_user` (`user_id`),
                KEY `idx_sessions_expires` (`expires_at`),
                CONSTRAINT `fk_sessions_user` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",
            "CREATE TABLE IF NOT EXISTS `contacts` (
                `id` INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
                `sort_order` INT UNSIGNED NOT NULL,
                `full_name` VARCHAR(120) NOT NULL,
                `business_name` VARCHAR(150) NULL,
                `mobile` VARCHAR(20) NOT NULL,
                `secondary_phone` VARCHAR(20) NULL,
                `specialty` VARCHAR(80) NOT NULL DEFAULT 'تعیین نشده',
                `address` VARCHAR(500) NULL,
                `region` VARCHAR(120) NULL,
                `vehicle_specialties` VARCHAR(250) NULL,
                `general_notes` TEXT NULL,
                `is_active` TINYINT(1) NOT NULL DEFAULT 1,
                `created_by` INT UNSIGNED NULL,
                `created_at` VARCHAR(40) NOT NULL,
                `updated_at` VARCHAR(40) NOT NULL,
                `deactivated_at` VARCHAR(40) NULL,
                `deactivation_reason` VARCHAR(300) NULL,
                UNIQUE KEY `uq_contacts_mobile` (`mobile`),
                KEY `idx_contacts_sort` (`sort_order`, `id`),
                KEY `idx_contacts_active` (`is_active`),
                KEY `idx_contacts_specialty` (`specialty`),
                CONSTRAINT `fk_contacts_created_by` FOREIGN KEY (`created_by`) REFERENCES `users` (`id`) ON DELETE SET NULL
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",
            "CREATE TABLE IF NOT EXISTS `call_logs` (
                `id` INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
                `contact_id` INT UNSIGNED NOT NULL,
                `user_id` INT UNSIGNED NOT NULL,
                `call_status` VARCHAR(24) NOT NULL,
                `notes` TEXT NULL,
                `logged_at_utc` VARCHAR(40) NOT NULL,
                `local_call_date` CHAR(10) NOT NULL,
                `follow_up_at` CHAR(10) NULL,
                `request_id` VARCHAR(64) NOT NULL,
                UNIQUE KEY `uq_call_logs_contact_day` (`contact_id`, `local_call_date`),
                KEY `idx_call_logs_date` (`local_call_date`),
                KEY `idx_call_logs_contact` (`contact_id`, `logged_at_utc`),
                KEY `idx_call_logs_user` (`user_id`, `local_call_date`),
                KEY `idx_call_logs_status` (`call_status`),
                KEY `idx_call_logs_followup` (`follow_up_at`),
                CONSTRAINT `fk_call_logs_contact` FOREIGN KEY (`contact_id`) REFERENCES `contacts` (`id`) ON DELETE RESTRICT,
                CONSTRAINT `fk_call_logs_user` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE RESTRICT
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",
            "CREATE TABLE IF NOT EXISTS `call_log_corrections` (
                `id` INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
                `call_log_id` INT UNSIGNED NOT NULL,
                `admin_user_id` INT UNSIGNED NOT NULL,
                `previous_status` VARCHAR(24) NOT NULL,
                `corrected_status` VARCHAR(24) NOT NULL,
                `previous_notes` TEXT NULL,
                `corrected_notes` TEXT NULL,
                `reason` VARCHAR(300) NOT NULL,
                `created_at` VARCHAR(40) NOT NULL,
                KEY `idx_corrections_log` (`call_log_id`),
                CONSTRAINT `fk_corrections_log` FOREIGN KEY (`call_log_id`) REFERENCES `call_logs` (`id`) ON DELETE RESTRICT,
                CONSTRAINT `fk_corrections_admin` FOREIGN KEY (`admin_user_id`) REFERENCES `users` (`id`) ON DELETE RESTRICT
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",
            "CREATE TABLE IF NOT EXISTS `contact_status_history` (
                `id` INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
                `contact_id` INT UNSIGNED NOT NULL,
                `is_active` TINYINT(1) NOT NULL,
                `reason` VARCHAR(300) NULL,
                `changed_by` INT UNSIGNED NULL,
                `local_date` CHAR(10) NOT NULL,
                `changed_at_utc` VARCHAR(40) NOT NULL,
                KEY `idx_status_history_contact` (`contact_id`, `changed_at_utc`),
                KEY `idx_status_history_date` (`local_date`),
                CONSTRAINT `fk_status_history_contact` FOREIGN KEY (`contact_id`) REFERENCES `contacts` (`id`) ON DELETE RESTRICT,
                CONSTRAINT `fk_status_history_user` FOREIGN KEY (`changed_by`) REFERENCES `users` (`id`) ON DELETE SET NULL
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",
            "CREATE TABLE IF NOT EXISTS `daily_queue_snapshots` (
                `local_date` CHAR(10) NOT NULL PRIMARY KEY,
                `eligible_count` INT UNSIGNED NOT NULL,
                `eligible_contact_ids` LONGTEXT NOT NULL,
                `created_at_utc` VARCHAR(40) NOT NULL,
                `updated_at_utc` VARCHAR(40) NOT NULL
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",
            "CREATE TABLE IF NOT EXISTS `idempotency_requests` (
                `idempotency_key` VARCHAR(128) NOT NULL PRIMARY KEY,
                `user_id` INT UNSIGNED NOT NULL,
                `endpoint` VARCHAR(100) NOT NULL,
                `request_hash` CHAR(64) NOT NULL,
                `response_status` SMALLINT UNSIGNED NOT NULL,
                `response_body` LONGTEXT NOT NULL,
                `created_at` VARCHAR(40) NOT NULL,
                KEY `idx_idempotency_created` (`created_at`),
                CONSTRAINT `fk_idempotency_user` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",
            "CREATE TABLE IF NOT EXISTS `audit_logs` (
                `id` INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
                `created_at` VARCHAR(40) NOT NULL,
                `actor_user_id` INT UNSIGNED NULL,
                `actor_name` VARCHAR(120) NULL,
                `action` VARCHAR(64) NOT NULL,
                `entity_type` VARCHAR(40) NOT NULL,
                `entity_id` VARCHAR(128) NULL,
                `result` VARCHAR(16) NOT NULL,
                `details` TEXT NULL,
                `ip_address` VARCHAR(64) NULL,
                KEY `idx_audit_created` (`created_at`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",
            "CREATE TABLE IF NOT EXISTS `login_attempts` (
                `id` INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
                `username_key` VARCHAR(64) NOT NULL,
                `ip_address` VARCHAR(64) NOT NULL,
                `attempted_at` VARCHAR(40) NOT NULL,
                `succeeded` TINYINT(1) NOT NULL DEFAULT 0,
                KEY `idx_login_attempts_lookup` (`username_key`, `ip_address`, `attempted_at`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",
            "CREATE TABLE IF NOT EXISTS `rate_limits` (
                `bucket_key` VARCHAR(128) NOT NULL PRIMARY KEY,
                `hits` INT UNSIGNED NOT NULL,
                `reset_at` INT UNSIGNED NOT NULL
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",
            "CREATE TABLE IF NOT EXISTS `settings` (
                `key` VARCHAR(64) NOT NULL PRIMARY KEY,
                `value` TEXT NOT NULL,
                `updated_at` VARCHAR(40) NOT NULL
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci",
        ];
    }
}
