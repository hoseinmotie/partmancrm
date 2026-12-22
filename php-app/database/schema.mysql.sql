-- PartMan CRM V2.0 — MySQL / MariaDB Reference Schema (Linux Shared Hosting / VPS)
-- Engine: InnoDB, Charset: utf8mb4, Collation: utf8mb4_unicode_ci
-- Applied automatically by PartMan\Database\Migrator

SET NAMES utf8mb4;

CREATE TABLE IF NOT EXISTS `schema_migrations` (
    `version` VARCHAR(64) NOT NULL PRIMARY KEY,
    `applied_at` VARCHAR(40) NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `users` (
    `id` INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    `full_name` VARCHAR(120) NOT NULL,
    `username` VARCHAR(40) NOT NULL,
    `password_hash` VARCHAR(255) NOT NULL,
    `role` VARCHAR(20) NOT NULL,
    `is_active` TINYINT(1) NOT NULL DEFAULT 1,
    `created_at` VARCHAR(40) NOT NULL,
    `updated_at` VARCHAR(40) NOT NULL,
    UNIQUE KEY `uq_users_username` (`username`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `sessions` (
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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `contacts` (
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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `call_logs` (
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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `call_log_corrections` (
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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `contact_status_history` (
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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `daily_queue_snapshots` (
    `local_date` CHAR(10) NOT NULL PRIMARY KEY,
    `eligible_count` INT UNSIGNED NOT NULL,
    `eligible_contact_ids` LONGTEXT NOT NULL,
    `created_at_utc` VARCHAR(40) NOT NULL,
    `updated_at_utc` VARCHAR(40) NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `idempotency_requests` (
    `idempotency_key` VARCHAR(128) NOT NULL PRIMARY KEY,
    `user_id` INT UNSIGNED NOT NULL,
    `endpoint` VARCHAR(100) NOT NULL,
    `request_hash` CHAR(64) NOT NULL,
    `response_status` SMALLINT UNSIGNED NOT NULL,
    `response_body` LONGTEXT NOT NULL,
    `created_at` VARCHAR(40) NOT NULL,
    KEY `idx_idempotency_created` (`created_at`),
    CONSTRAINT `fk_idempotency_user` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `audit_logs` (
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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `login_attempts` (
    `id` INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    `username_key` VARCHAR(64) NOT NULL,
    `ip_address` VARCHAR(64) NOT NULL,
    `attempted_at` VARCHAR(40) NOT NULL,
    `succeeded` TINYINT(1) NOT NULL DEFAULT 0,
    KEY `idx_login_attempts_lookup` (`username_key`, `ip_address`, `attempted_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `rate_limits` (
    `bucket_key` VARCHAR(128) NOT NULL PRIMARY KEY,
    `hits` INT UNSIGNED NOT NULL,
    `reset_at` INT UNSIGNED NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `settings` (
    `key` VARCHAR(64) NOT NULL PRIMARY KEY,
    `value` TEXT NOT NULL,
    `updated_at` VARCHAR(40) NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
