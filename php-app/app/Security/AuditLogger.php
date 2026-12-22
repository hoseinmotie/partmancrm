<?php

declare(strict_types=1);

namespace PartMan\Security;

use PDO;
use PartMan\Support\Jalali;
use PartMan\Support\Logger;

/**
 * Append-only Audit Log writer.
 * Never records passwords, session tokens, or mobile numbers.
 */
final class AuditLogger
{
    public static function record(
        PDO $pdo,
        string $logDir,
        ?int $actorUserId,
        ?string $actorName,
        string $action,
        string $entityType,
        string|int|null $entityId,
        string $result,
        ?string $details,
        ?string $ipAddress
    ): void {
        try {
            $stmt = $pdo->prepare(
                'INSERT INTO `audit_logs` (
                    `created_at`, `actor_user_id`, `actor_name`, `action`,
                    `entity_type`, `entity_id`, `result`, `details`, `ip_address`
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
            );
            $stmt->execute([
                Jalali::nowUtcIso(),
                $actorUserId,
                $actorName,
                $action,
                $entityType,
                $entityId !== null ? (string)$entityId : null,
                $result,
                $details,
                $ipAddress,
            ]);
        } catch (\Throwable $e) {
            Logger::write($logDir, 'ERROR', 'audit_log_write_failed', [
                'error_code' => $e::class,
            ]);
        }
    }
}
