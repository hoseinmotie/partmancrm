<?php

declare(strict_types=1);

/**
 * Shared Hosting Root Fallback Entry Point.
 * Used when cPanel / DirectAdmin DocumentRoot is fixed to public_html (or a subdirectory)
 * and cannot be changed to the `public/` folder directly.
 */
require __DIR__ . DIRECTORY_SEPARATOR . 'public' . DIRECTORY_SEPARATOR . 'index.php';
