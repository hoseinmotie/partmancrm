<?php

declare(strict_types=1);

namespace PartMan\Services;

use PDO;
use PDOException;
use PartMan\Database\Connection;
use PartMan\Support\Jalali;
use PartMan\Support\Logger;

/**
 * 3-Layer Idempotent Call Recording Service (§15, §16, §18, §19).
 * Prevents double clicks, multi-tab race conditions, network retry duplicates,
 * and stale midnight submissions without losing agent notes.
 */
final class CallService
{
    /**
     * @return array{status: int, body: array<string, mixed>}
     */
    public static function recordCall(
        PDO $pdo,
        string $logDir,
        int $userId,
        string $userName,
        int $contactId,
        string $callStatus,
        ?string $notes,
        ?string $followUpAt,
        ?string $clientQueueDate,
        string $idempotencyKey,
        string $requestId
    ): array {
        $serverToday = Jalali::tehranDate();
        $payloadHash = hash('sha256', json_encode([
            'contactId' => $contactId,
            'callStatus' => $callStatus,
            'notes' => $notes,
            'followUpAt' => $followUpAt,
            'clientQueueDate' => $clientQueueDate,
        ], JSON_UNESCAPED_UNICODE) ?: '');

        // Layer 2: Check persistent idempotency_requests BEFORE touching call_logs
        $idempStmt = $pdo->prepare(
            'SELECT `request_hash`, `response_status`, `response_body`
             FROM `idempotency_requests`
             WHERE `idempotency_key` = ?'
        );
        $idempStmt->execute([$idempotencyKey]);
        $existingIdemp = $idempStmt->fetch();

        if (is_array($existingIdemp)) {
            if (!hash_equals((string)$existingIdemp['request_hash'], $payloadHash)) {
                return [
                    'status' => 409,
                    'body' => [
                        'error' => 'شناسه درخواست تکراری با محتوای متفاوت ارسال شده است.',
                        'code' => 'IDEMPOTENCY_CONFLICT',
                    ],
                ];
            }
            $decoded = json_decode((string)$existingIdemp['response_body'], true);
            if (!is_array($decoded)) {
                $decoded = ['ok' => true];
            }
            $decoded['idempotent_replay'] = true;
            return [
                'status' => (int)$existingIdemp['response_status'],
                'body' => $decoded,
            ];
        }

        // Midnight Day-Rollover Guard (§18)
        if ($clientQueueDate !== null && $clientQueueDate !== $serverToday) {
            return [
                'status' => 409,
                'body' => [
                    'error' => 'روز عملیاتی جدید آغاز شده است (ساعت ۰۰:۰۰ به وقت ایران). توضیحات شما حفظ شد؛ لطفاً صف جدید را بررسی کرده و در صورت تمایل مجدداً ثبت کنید.',
                    'code' => 'DAY_CHANGED',
                    'server_date' => $serverToday,
                    'server_jalali_date' => Jalali::formatIsoDateToJalali($serverToday),
                ],
            ];
        }

        // Layer 3: Transactional insert guarded by UNIQUE(contact_id, local_call_date)
        $pdo->beginTransaction();
        try {
            $cStmt = $pdo->prepare('SELECT `id`, `full_name`, `is_active` FROM `contacts` WHERE `id` = ?');
            $cStmt->execute([$contactId]);
            $contact = $cStmt->fetch();

            if (!is_array($contact)) {
                $pdo->rollBack();
                return [
                    'status' => 404,
                    'body' => ['error' => 'مخاطب مورد نظر یافت نشد.', 'code' => 'CONTACT_NOT_FOUND'],
                ];
            }

            if ((int)$contact['is_active'] !== 1) {
                $pdo->rollBack();
                return [
                    'status' => 400,
                    'body' => [
                        'error' => 'این مخاطب غیرفعال شده و امکان ثبت تماس روزانه برای او وجود ندارد.',
                        'code' => 'CONTACT_INACTIVE',
                    ],
                ];
            }

            $dupStmt = $pdo->prepare(
                'SELECT `id`, `call_status`, `logged_at_utc` FROM `call_logs`
                 WHERE `contact_id` = ? AND `local_call_date` = ?'
            );
            $dupStmt->execute([$contactId, $serverToday]);
            $existingToday = $dupStmt->fetch();

            if (is_array($existingToday)) {
                $pdo->rollBack();
                return [
                    'status' => 409,
                    'body' => [
                        'error' => 'نتیجه تماس این مخاطب برای امروز قبلاً ثبت شده است.',
                        'code' => 'ALREADY_CALLED_TODAY',
                        'existing_call' => $existingToday,
                    ],
                ];
            }

            $nowUtc = Jalali::nowUtcIso();
            $effectiveFollowUp = ($callStatus === 'follow_up') ? $followUpAt : null;

            $ins = $pdo->prepare(
                'INSERT INTO `call_logs` (
                    `contact_id`, `user_id`, `call_status`, `notes`,
                    `logged_at_utc`, `local_call_date`, `follow_up_at`, `request_id`
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
            );
            $ins->execute([
                $contactId,
                $userId,
                $callStatus,
                $notes,
                $nowUtc,
                $serverToday,
                $effectiveFollowUp,
                $requestId,
            ]);

            $callId = (int)$pdo->lastInsertId();
            QueueService::syncTodaySnapshot($pdo, $serverToday);

            $responseBody = [
                'ok' => true,
                'call' => [
                    'id' => $callId,
                    'contact_id' => $contactId,
                    'user_id' => $userId,
                    'user_name' => $userName,
                    'call_status' => $callStatus,
                    'notes' => $notes,
                    'logged_at_utc' => $nowUtc,
                    'local_call_date' => $serverToday,
                    'follow_up_at' => $effectiveFollowUp,
                    'request_id' => $requestId,
                ],
                'server_date' => $serverToday,
            ];

            $saveIdemp = $pdo->prepare(
                'INSERT INTO `idempotency_requests` (
                    `idempotency_key`, `user_id`, `endpoint`, `request_hash`,
                    `response_status`, `response_body`, `created_at`
                ) VALUES (?, ?, ?, ?, ?, ?, ?)'
            );
            $saveIdemp->execute([
                $idempotencyKey,
                $userId,
                'POST /api/calls',
                $payloadHash,
                201,
                json_encode($responseBody, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES) ?: '{}',
                $nowUtc,
            ]);

            $pdo->commit();

            Logger::write($logDir, 'INFO', 'call_logged', [
                'request_id' => $requestId,
                'user_id' => $userId,
                'contact_id' => $contactId,
                'endpoint' => 'POST /api/calls',
                'result' => $callStatus,
            ]);

            return ['status' => 201, 'body' => $responseBody];
        } catch (PDOException $e) {
            if ($pdo->inTransaction()) {
                $pdo->rollBack();
            }
            if (Connection::isUniqueConstraintViolation($e)) {
                return [
                    'status' => 409,
                    'body' => [
                        'error' => 'نتیجه تماس این مخاطب هم‌زمان در تب یا دستگاه دیگری ثبت شده است.',
                        'code' => 'ALREADY_CALLED_TODAY',
                    ],
                ];
            }
            throw $e;
        } catch (\Throwable $e) {
            if ($pdo->inTransaction()) {
                $pdo->rollBack();
            }
            throw $e;
        }
    }

    /**
     * @return array<int, array<string, mixed>>
     */
    public static function getContactHistory(PDO $pdo, int $contactId): array
    {
        $stmt = $pdo->prepare(
            'SELECT cl.*, u.`full_name` AS `user_name`
             FROM `call_logs` cl
             INNER JOIN `users` u ON u.`id` = cl.`user_id`
             WHERE cl.`contact_id` = ?
             ORDER BY cl.`logged_at_utc` DESC, cl.`id` DESC'
        );
        $stmt->execute([$contactId]);
        $logs = $stmt->fetchAll();

        if ($logs === []) {
            return [];
        }

        $logIds = array_map(static fn(array $r): int => (int)$r['id'], $logs);
        $placeholders = implode(',', array_fill(0, count($logIds), '?'));
        $cStmt = $pdo->prepare(
            "SELECT cc.*, u.`full_name` AS `admin_name`
             FROM `call_log_corrections` cc
             INNER JOIN `users` u ON u.`id` = cc.`admin_user_id`
             WHERE cc.`call_log_id` IN ({$placeholders})
             ORDER BY cc.`created_at` DESC"
        );
        $cStmt->execute($logIds);
        $corrByLog = [];
        foreach ($cStmt->fetchAll() as $c) {
            $cid = (int)$c['call_log_id'];
            $corrByLog[$cid][] = [
                'id' => (int)$c['id'],
                'call_log_id' => $cid,
                'admin_user_id' => (int)$c['admin_user_id'],
                'admin_name' => (string)$c['admin_name'],
                'previous_status' => (string)$c['previous_status'],
                'corrected_status' => (string)$c['corrected_status'],
                'previous_notes' => $c['previous_notes'] !== null ? (string)$c['previous_notes'] : null,
                'corrected_notes' => $c['corrected_notes'] !== null ? (string)$c['corrected_notes'] : null,
                'reason' => (string)$c['reason'],
                'created_at' => (string)$c['created_at'],
            ];
        }

        return array_map(static function (array $l) use ($corrByLog): array {
            $id = (int)$l['id'];
            return [
                'id' => $id,
                'contact_id' => (int)$l['contact_id'],
                'user_id' => (int)$l['user_id'],
                'user_name' => (string)$l['user_name'],
                'call_status' => (string)$l['call_status'],
                'notes' => $l['notes'] !== null ? (string)$l['notes'] : null,
                'logged_at_utc' => (string)$l['logged_at_utc'],
                'local_call_date' => (string)$l['local_call_date'],
                'follow_up_at' => $l['follow_up_at'] !== null ? (string)$l['follow_up_at'] : null,
                'request_id' => (string)$l['request_id'],
                'corrections' => $corrByLog[$id] ?? [],
            ];
        }, $logs);
    }
}
