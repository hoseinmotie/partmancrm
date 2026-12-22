<?php

declare(strict_types=1);

/**
 * PartMan CRM V2.0 — Public Front Controller (PHP 8.2+)
 * Works identically on:
 * - Linux Shared Hosting (cPanel / DirectAdmin, Apache / LiteSpeed)
 * - Windows XAMPP / Apache
 * - Main domain, subdomain, and subdirectory installations
 */

/** @var array<string, mixed> $appConfig */
$appConfig = require dirname(__DIR__) . DIRECTORY_SEPARATOR . 'app' . DIRECTORY_SEPARATOR . 'bootstrap.php';

$requestUri = (string)($_SERVER['REQUEST_URI'] ?? '/');
$parsedPath = (string)(parse_url($requestUri, PHP_URL_PATH) ?: '/');
$basePath = (string)$appConfig['base_path'];

// Strip base path prefix for subdirectory deployments (e.g., /partman/api/health -> /api/health)
$routePath = $parsedPath;
if ($basePath !== '' && str_starts_with($routePath, $basePath)) {
    $routePath = substr($routePath, strlen($basePath));
    if ($routePath === '' || $routePath[0] !== '/') {
        $routePath = '/' . $routePath;
    }
}

// Strip accidental /public prefix if accessed directly on shared host
if (str_starts_with($routePath, '/public/')) {
    $routePath = substr($routePath, 7);
} elseif ($routePath === '/public') {
    $routePath = '/';
}

// Route API requests directly to PHP ApiRouter
if ($routePath === '/api' || str_starts_with($routePath, '/api/')) {
    $router = new \PartMan\Controllers\ApiRouter($appConfig);
    $router->handle((string)($_SERVER['REQUEST_METHOD'] ?? 'GET'), $routePath);
}

// Serve compiled static frontend SPA entry (public/index.html)
\PartMan\Support\Response::sendSecurityHeaders(false);

$indexPath = __DIR__ . DIRECTORY_SEPARATOR . 'index.html';
if (!is_file($indexPath) || !is_readable($indexPath)) {
    http_response_code(503);
    header('Content-Type: text/html; charset=utf-8');
    echo '<!doctype html><html lang="fa" dir="rtl"><head><meta charset="utf-8"><title>PartMan CRM</title></head>'
        . '<body style="font-family:tahoma,sans-serif;padding:2rem;background:#F4F7F8;color:#1F2937;">'
        . '<h2>فایل‌های کامپایل‌شده فرانت‌اند یافت نشد</h2>'
        . '<p>لطفاً از بسته Production استفاده کنید یا دستور <code>npm run build</code> را اجرا کرده و خروجی پوشه <code>dist</code> را در پوشه <code>public</code> قرار دهید.</p>'
        . '</body></html>';
    exit;
}

$html = (string)file_get_contents($indexPath);
$escapedBase = htmlspecialchars($basePath, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');
$metaTag = '<meta name="app-base-path" content="' . $escapedBase . '" />';

// Inject dynamic app-base-path meta tag so the React SPA knows its exact subdirectory mount
if (str_contains($html, '<meta name="app-base-path"')) {
    $html = (string)preg_replace('/<meta\s+name="app-base-path"[^>]*>/i', $metaTag, $html, 1);
} elseif (str_contains($html, '</head>')) {
    $html = str_replace('</head>', "    {$metaTag}\n  </head>", $html);
}

// When installed in a subdirectory and user opens /partman/dashboard, ensure relative ./assets/ resolves cleanly
if ($basePath !== '' && str_contains($html, '<head>')) {
    $hrefBase = rtrim($escapedBase, '/') . '/';
    if (!str_contains($html, '<base ')) {
        $html = str_replace('<head>', "<head>\n    <base href=\"{$hrefBase}\" />", $html);
    }
}

header('Content-Type: text/html; charset=utf-8');
header('Cache-Control: no-cache, must-revalidate');
echo $html;
