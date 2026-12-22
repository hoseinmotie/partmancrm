<?php

declare(strict_types=1);

namespace PartMan\Support;

/**
 * HTTP Response helper for JSON, UTF-8 BOM CSV (with Formula Injection protection),
 * authenticated downloads, and security headers.
 */
final class Response
{
    public static function sendSecurityHeaders(bool $isApi = true): void
    {
        header('X-Content-Type-Options: nosniff');
        header('Referrer-Policy: strict-origin-when-cross-origin');
        header('Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=()');
        header('X-Robots-Tag: noindex, nofollow');

        if ($isApi) {
            header('Cache-Control: no-store, no-cache, must-revalidate, private');
            header('Pragma: no-cache');
        }

        if (self::isHttps() && Env::get('APP_ENV', 'production') === 'production') {
            header('Strict-Transport-Security: max-age=31536000; includeSubDomains');
        }
    }

    public static function isHttps(): bool
    {
        if (!empty($_SERVER['HTTPS']) && strtolower((string)$_SERVER['HTTPS']) !== 'off') {
            return true;
        }
        $xfProto = strtolower((string)($_SERVER['HTTP_X_FORWARDED_PROTO'] ?? ''));
        if (str_contains($xfProto, 'https')) {
            return true;
        }
        return ((int)($_SERVER['SERVER_PORT'] ?? 0)) === 443;
    }

    /**
     * @param array<string, mixed> $payload
     */
    public static function json(array $payload, int $status = 200): never
    {
        http_response_code($status);
        header('Content-Type: application/json; charset=utf-8');
        echo json_encode($payload, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
        exit;
    }

    public static function sanitizeCsvCell(mixed $value): string
    {
        if ($value === null) {
            return '""';
        }
        $str = (string)$value;
        // Neutralize Excel/Calc CSV Formula Injection (=, +, -, @, tab, CR)
        if ($str !== '' && preg_match('/^[=+\-@\t\r]/', $str) === 1) {
            $str = "'" . $str;
        }
        return '"' . str_replace('"', '""', $str) . '"';
    }

    /**
     * @param string[] $headers
     * @param array<int, array<int, mixed>> $rows
     */
    public static function csvDownload(string $filename, array $headers, array $rows): never
    {
        $safeName = preg_replace('/[^a-zA-Z0-9._-]/', '_', $filename) ?: 'export.csv';
        http_response_code(200);
        header('Content-Type: text/csv; charset=utf-8');
        header('Content-Disposition: attachment; filename="' . $safeName . '"');

        $out = "\xEF\xBB\xBF"; // UTF-8 BOM for Persian Excel compatibility
        $out .= implode(',', array_map([self::class, 'sanitizeCsvCell'], $headers)) . "\r\n";
        foreach ($rows as $row) {
            $out .= implode(',', array_map([self::class, 'sanitizeCsvCell'], $row)) . "\r\n";
        }
        echo $out;
        exit;
    }

    public static function jsonDownload(string $filename, array $payload): never
    {
        $safeName = preg_replace('/[^a-zA-Z0-9._-]/', '_', $filename) ?: 'export.json';
        http_response_code(200);
        header('Content-Type: application/json; charset=utf-8');
        header('Content-Disposition: attachment; filename="' . $safeName . '"');
        echo json_encode($payload, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_PRETTY_PRINT);
        exit;
    }

    public static function fileDownload(string $fullPath, string $downloadName): never
    {
        $safeName = preg_replace('/[^a-zA-Z0-9._-]/', '_', $downloadName) ?: 'download.bin';
        http_response_code(200);
        header('Content-Type: application/octet-stream');
        header('Content-Disposition: attachment; filename="' . $safeName . '"');
        header('Content-Length: ' . (string)filesize($fullPath));
        readfile($fullPath);
        exit;
    }
}
