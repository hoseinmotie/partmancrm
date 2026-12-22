<?php

declare(strict_types=1);

use PartMan\Support\Env;

/**
 * Application Configuration Builder (OS-agnostic, zero hardcoded paths).
 * Supports both Windows/XAMPP (SQLite) and Linux Shared Hosting (MySQL/MariaDB or SQLite).
 */
return static function (string $rootDir): array {
    $storageDir = Env::get('STORAGE_DIR', '');
    if ($storageDir === '') {
        $storageDir = $rootDir . DIRECTORY_SEPARATOR . 'storage';
    } elseif (!preg_match('/^([a-zA-Z]:[\\\\\\/]|\\/)/', $storageDir)) {
        $storageDir = $rootDir . DIRECTORY_SEPARATOR . ltrim($storageDir, '\\/');
    }

    $dbDir = $storageDir . DIRECTORY_SEPARATOR . 'database';
    $logDir = $storageDir . DIRECTORY_SEPARATOR . 'logs';
    $backupDir = $storageDir . DIRECTORY_SEPARATOR . 'backups';

    $driver = strtolower(trim(Env::get('DB_DRIVER', 'sqlite')));
    if (!in_array($driver, ['sqlite', 'mysql'], true)) {
        $driver = 'sqlite';
    }

    $dbPath = Env::get('DB_PATH', '');
    if ($dbPath === '') {
        $dbPath = $dbDir . DIRECTORY_SEPARATOR . 'partman.sqlite';
    } elseif (!preg_match('/^([a-zA-Z]:[\\\\\\/]|\\/)/', $dbPath)) {
        $dbPath = $rootDir . DIRECTORY_SEPARATOR . ltrim($dbPath, '\\/');
    }

    // Auto-detect base path when APP_BASE_PATH is empty (supports root domain, subdomain, and subdirectory)
    $configuredBasePath = trim(Env::get('APP_BASE_PATH', ''));
    if ($configuredBasePath === '' && isset($_SERVER['SCRIPT_NAME'])) {
        $scriptDir = str_replace('\\', '/', dirname((string)$_SERVER['SCRIPT_NAME']));
        $scriptDir = rtrim($scriptDir, '/');
        if ($scriptDir === '/' || $scriptDir === '.') {
            $scriptDir = '';
        }
        // If running via public/index.php under a subdirectory like /partman/public/index.php
        if (str_ends_with($scriptDir, '/public')) {
            $scriptDir = substr($scriptDir, 0, -7);
        }
        $configuredBasePath = $scriptDir;
    }
    if ($configuredBasePath !== '') {
        $configuredBasePath = '/' . trim($configuredBasePath, '/');
    }

    return [
        'app_name' => Env::get('APP_NAME', 'PartMan CRM'),
        'app_env' => Env::get('APP_ENV', 'production'),
        'app_debug' => Env::getBool('APP_DEBUG', false),
        'timezone' => Env::get('APP_TIMEZONE', 'Asia/Tehran'),
        'root_dir' => $rootDir,
        'base_path' => $configuredBasePath,
        'storage_dir' => $storageDir,
        'db_dir' => $dbDir,
        'log_dir' => $logDir,
        'backup_dir' => $backupDir,
        'db' => [
            'driver' => $driver,
            'path' => $dbPath,
            'host' => Env::get('DB_HOST', '127.0.0.1'),
            'port' => Env::getInt('DB_PORT', 3306),
            'database' => Env::get('DB_DATABASE', ''),
            'username' => Env::get('DB_USERNAME', ''),
            'password' => Env::get('DB_PASSWORD', ''),
        ],
    ];
};
