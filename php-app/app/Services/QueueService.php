<?php

declare(strict_types=1);

namespace PartMan\Services;

use PDO;
use PartMan\Support\Jalali;

/**
 * Core Business Logic: Daily Call Queue & Contact Summary Mapper (§17, §18, §20).
 * Compatible with both SQLite and MySQL/MariaDB.
 */
final class QueueService
{
    public static function safePercent(int|float $numerator, int|float $denominator): float
    {
        if ($denominator <= 0) {
            return 0.0;
        }
        return round(($numerator / $denominator) * 100, 1);
    }

    /**
     * Keeps `daily_queue_snapshots` synced for the current Tehran operational day.
     * Ensures future contact additions never mutate historical day reports (§18, §29).
     *
     * @return int[]
     */
    public static function syncTodaySnapshot(PDO $pdo, ?string $todayDate = null): array
    {
        $date = $todayDate ?? Jalali::tehranDate();
        $now = Jalali::nowUtcIso();

        $stmt = $pdo->prepare(
            'SELECT DISTINCT t.`id`, t.`sort_order` FROM (
                SELECT `id`, `sort_order` FROM `contacts` WHERE `is_active` = 1
                UNION
                SELECT c.`id`, c.`sort_order`
                FROM `contacts` c
                INNER JOIN `call_logs` cl ON cl.`contact_id` = c.`id`
                WHERE cl.`local_call_date` = ?
            ) AS t
            ORDER BY t.`sort_order` ASC, t.`id` ASC'
        );
        $stmt->execute([$date]);
        $rows = $stmt->fetchAll();

        $ids = array_map(static fn(array $r): int => (int)$r['id'], $rows);
        $idsJson = json_encode($ids) ?: '[]';

        $check = $pdo->prepare('SELECT `local_date` FROM `daily_queue_snapshots` WHERE `local_date` = ?');
        $check->execute([$date]);
        $exists = $check->fetch();

        if (is_array($exists)) {
            $upd = $pdo->prepare(
                'UPDATE `daily_queue_snapshots`
                 SET `eligible_count` = ?, `eligible_contact_ids` = ?, `updated_at_utc` = ?
                 WHERE `local_date` = ?'
            );
            $upd->execute([count($ids), $idsJson, $now, $date]);
        } else {
            $ins = $pdo->prepare(
                'INSERT INTO `daily_queue_snapshots`
                 (`local_date`, `eligible_count`, `eligible_contact_ids`, `created_at_utc`, `updated_at_utc`)
                 VALUES (?, ?, ?, ?, ?)'
            );
            $ins->execute([$date, count($ids), $idsJson, $now, $now]);
        }

        return $ids;
    }

    public static function contactSummarySelectSql(): string
    {
        return '
            SELECT
                c.*,
                (SELECT COUNT(*) FROM `call_logs` cl WHERE cl.`contact_id` = c.`id`) AS `total_calls`,
                (SELECT cl.`call_status` FROM `call_logs` cl WHERE cl.`contact_id` = c.`id` ORDER BY cl.`logged_at_utc` DESC, cl.`id` DESC LIMIT 1) AS `last_call_status`,
                (SELECT cl.`logged_at_utc` FROM `call_logs` cl WHERE cl.`contact_id` = c.`id` ORDER BY cl.`logged_at_utc` DESC, cl.`id` DESC LIMIT 1) AS `last_call_at_utc`,
                (SELECT cl.`local_call_date` FROM `call_logs` cl WHERE cl.`contact_id` = c.`id` ORDER BY cl.`logged_at_utc` DESC, cl.`id` DESC LIMIT 1) AS `last_call_date`,
                (SELECT cl.`notes` FROM `call_logs` cl WHERE cl.`contact_id` = c.`id` ORDER BY cl.`logged_at_utc` DESC, cl.`id` DESC LIMIT 1) AS `last_call_notes`,
                (SELECT cl.`follow_up_at` FROM `call_logs` cl WHERE cl.`contact_id` = c.`id` AND cl.`follow_up_at` IS NOT NULL ORDER BY cl.`logged_at_utc` DESC, cl.`id` DESC LIMIT 1) AS `next_follow_up_at`,
                (SELECT cl.`call_status` FROM `call_logs` cl WHERE cl.`contact_id` = c.`id` AND cl.`local_call_date` = ? LIMIT 1) AS `today_call_status`,
                (SELECT cl.`logged_at_utc` FROM `call_logs` cl WHERE cl.`contact_id` = c.`id` AND cl.`local_call_date` = ? LIMIT 1) AS `today_call_at_utc`,
                (SELECT cl.`id` FROM `call_logs` cl WHERE cl.`contact_id` = c.`id` AND cl.`local_call_date` = ? LIMIT 1) AS `today_call_id`
            FROM `contacts` c
        ';
    }

    /**
     * @param array<string, mixed> $row
     * @return array<string, mixed>
     */
    public static function mapContactRow(array $row): array
    {
        return [
            'id' => (int)$row['id'],
            'sort_order' => (int)$row['sort_order'],
            'full_name' => (string)$row['full_name'],
            'business_name' => $row['business_name'] !== null ? (string)$row['business_name'] : null,
            'mobile' => (string)$row['mobile'],
            'secondary_phone' => $row['secondary_phone'] !== null ? (string)$row['secondary_phone'] : null,
            'specialty' => (string)$row['specialty'],
            'address' => $row['address'] !== null ? (string)$row['address'] : null,
            'region' => $row['region'] !== null ? (string)$row['region'] : null,
            'vehicle_specialties' => $row['vehicle_specialties'] !== null ? (string)$row['vehicle_specialties'] : null,
            'general_notes' => $row['general_notes'] !== null ? (string)$row['general_notes'] : null,
            'is_active' => (int)$row['is_active'] === 1,
            'created_by' => $row['created_by'] !== null ? (int)$row['created_by'] : null,
            'created_at' => (string)$row['created_at'],
            'updated_at' => (string)$row['updated_at'],
            'deactivated_at' => $row['deactivated_at'] !== null ? (string)$row['deactivated_at'] : null,
            'deactivation_reason' => $row['deactivation_reason'] !== null ? (string)$row['deactivation_reason'] : null,
            'total_calls' => (int)($row['total_calls'] ?? 0),
            'last_call_status' => $row['last_call_status'] !== null ? (string)$row['last_call_status'] : null,
            'last_call_at_utc' => $row['last_call_at_utc'] !== null ? (string)$row['last_call_at_utc'] : null,
            'last_call_date' => $row['last_call_date'] !== null ? (string)$row['last_call_date'] : null,
            'last_call_notes' => $row['last_call_notes'] !== null ? (string)$row['last_call_notes'] : null,
            'next_follow_up_at' => $row['next_follow_up_at'] !== null ? (string)$row['next_follow_up_at'] : null,
            'today_call_status' => $row['today_call_status'] !== null ? (string)$row['today_call_status'] : null,
            'today_call_at_utc' => $row['today_call_at_utc'] !== null ? (string)$row['today_call_at_utc'] : null,
            'today_call_id' => $row['today_call_id'] !== null ? (int)$row['today_call_id'] : null,
        ];
    }

    /**
     * @return array<string, mixed>|null
     */
    public static function getContactById(PDO $pdo, int $contactId): ?array
    {
        $today = Jalali::tehranDate();
        $stmt = $pdo->prepare(self::contactSummarySelectSql() . ' WHERE c.`id` = ?');
        $stmt->execute([$today, $today, $today, $contactId]);
        $row = $stmt->fetch();
        return is_array($row) ? self::mapContactRow($row) : null;
    }

    /**
     * @return array<string, mixed>
     */
    public static function getDailyQueue(PDO $pdo): array
    {
        $today = Jalali::tehranDate();
        self::syncTodaySnapshot($pdo, $today);

        $stmt = $pdo->prepare(
            self::contactSummarySelectSql() . ' WHERE c.`is_active` = 1 ORDER BY c.`sort_order` ASC, c.`id` ASC'
        );
        $stmt->execute([$today, $today, $today]);
        $allActive = array_map([self::class, 'mapContactRow'], $stmt->fetchAll());

        $pending = [];
        $completed = [];
        $followUpNeeded = [];

        foreach ($allActive as $c) {
            if ($c['today_call_status'] === null) {
                $pending[] = $c;
            } else {
                $completed[] = $c;
            }
            if ($c['last_call_status'] === 'follow_up') {
                $followUpNeeded[] = $c;
            }
        }

        $outcomeCounts = [
            'no_answer' => 0,
            'interested' => 0,
            'follow_up' => 0,
            'not_interested' => 0,
            'purchased' => 0,
        ];

        $cntStmt = $pdo->prepare(
            'SELECT `call_status`, COUNT(*) AS cnt FROM `call_logs` WHERE `local_call_date` = ? GROUP BY `call_status`'
        );
        $cntStmt->execute([$today]);
        foreach ($cntStmt->fetchAll() as $r) {
            $st = (string)$r['call_status'];
            if (array_key_exists($st, $outcomeCounts)) {
                $outcomeCounts[$st] = (int)$r['cnt'];
            }
        }

        $eligibleTotal = count($allActive);
        $completedToday = count($completed);
        $remainingToday = count($pending);

        return [
            'server_date' => $today,
            'server_jalali_date' => Jalali::formatIsoDateToJalali($today),
            'server_jalali_weekday' => Jalali::persianWeekday($today),
            'server_time_tehran' => Jalali::tehranTime(),
            'stats' => [
                'eligible_total' => $eligibleTotal,
                'completed_today' => $completedToday,
                'remaining_today' => $remainingToday,
                'progress_percent' => self::safePercent($completedToday, $eligibleTotal),
                'outcome_counts' => $outcomeCounts,
            ],
            'pending' => $pending,
            'completed' => $completed,
            'all_active' => $allActive,
            'follow_up_needed' => $followUpNeeded,
        ];
    }
}
