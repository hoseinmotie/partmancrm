<?php

declare(strict_types=1);

namespace PartMan\Support;

/**
 * Structured JSON logger with automatic 5MB rotation.
 * Strictly prohibits logging passwords, session tokens, mobile numbers, or conversation notes.
 */
final class Logger
{
    private const MAX_BYTES = 5242880; // 5MB

    /**
     * @param array<string, mixed> $meta
     */
    public static function write(string $logDir, string $level, string $event, array $meta = []): void
    {
        try {
            if (!is_dir($logDir)) {
                @mkdir($logDir, 0750, true);
            }
            $logFile = $logDir . DIRECTORY_SEPARATOR . 'partman-crm.log';
            if (is_file($logFile) && (@filesize($logFile) ?: 0) >= self::MAX_BYTES) {
                $stamp = gmdate('Y-m-d\TH-i-s\Z');
                @rename($logFile, $logDir . DIRECTORY_SEPARATOR . "partman-crm-{$stamp}.log");
            }

            $entry = [
                'timestamp' => Jalali::nowUtcIso(),
                'level' => $level,
                'event' => $event,
                'request_id' => $meta['request_id'] ?? null,
                'user_id' => $meta['user_id'] ?? null,
                'contact_id' => $meta['contact_id'] ?? null,
                'endpoint' => $meta['endpoint'] ?? null,
                'error_code' => $meta['error_code'] ?? null,
                'result' => $meta['result'] ?? null,
            ];

            $line = json_encode($entry, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES) . PHP_EOL;
            @file_put_contents($logFile, $line, FILE_APPEND | LOCK_EX);
            @chmod($logFile, 0640);
        } catch (\Throwable) {
            // Logging must never crash primary call operations
        }
    }
}
