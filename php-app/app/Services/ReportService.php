<?php

declare(strict_types=1);

namespace PartMan\Services;

use PDO;
use PartMan\Support\Jalali;
use PartMan\Validation\Validator;

/**
 * Reports, Follow-Ups, Admin Dashboard & Historical Missed Contacts Service (§26–§29).
 * All queries work identically on both SQLite and MySQL/MariaDB.
 */
final class ReportService
{
    /**
     * @param array<string, mixed> $filters
     * @return array<string, mixed>
     */
    public static function listContacts(PDO $pdo, array $filters): array
    {
        $today = Jalali::tehranDate();
        $stmt = $pdo->prepare(QueueService::contactSummarySelectSql() . ' ORDER BY c.`sort_order` ASC, c.`id` ASC');
        $stmt->execute([$today, $today, $today]);
        $items = array_map([QueueService::class, 'mapContactRow'], $stmt->fetchAll());

        $q = is_string($filters['q'] ?? null) ? mb_strtolower(trim($filters['q'])) : '';
        if ($q !== '') {
            $items = array_values(array_filter($items, static function (array $c) use ($q): bool {
                $haystacks = [
                    $c['full_name'],
                    $c['mobile'],
                    $c['secondary_phone'] ?? '',
                    $c['business_name'] ?? '',
                    $c['specialty'],
                    $c['vehicle_specialties'] ?? '',
                    $c['region'] ?? '',
                ];
                foreach ($haystacks as $h) {
                    if ($h !== '' && str_contains(mb_strtolower((string)$h), $q)) {
                        return true;
                    }
                }
                return false;
            }));
        }

        $specialty = is_string($filters['specialty'] ?? null) ? $filters['specialty'] : 'all';
        if ($specialty !== '' && $specialty !== 'all') {
            $items = array_values(array_filter($items, static fn(array $c): bool => $c['specialty'] === $specialty));
        }

        $active = is_string($filters['active'] ?? null) ? $filters['active'] : 'all';
        if ($active === 'active') {
            $items = array_values(array_filter($items, static fn(array $c): bool => $c['is_active'] === true));
        } elseif ($active === 'inactive') {
            $items = array_values(array_filter($items, static fn(array $c): bool => $c['is_active'] === false));
        }

        $lastStatus = is_string($filters['last_status'] ?? null) ? $filters['last_status'] : 'all';
        if ($lastStatus !== '' && $lastStatus !== 'all') {
            if ($lastStatus === 'never_called') {
                $items = array_values(array_filter($items, static fn(array $c): bool => $c['last_call_status'] === null));
            } else {
                $items = array_values(array_filter($items, static fn(array $c): bool => $c['last_call_status'] === $lastStatus));
            }
        }

        $todayStatus = is_string($filters['today_status'] ?? null) ? $filters['today_status'] : 'all';
        if ($todayStatus === 'pending') {
            $items = array_values(array_filter($items, static fn(array $c): bool => $c['is_active'] && $c['today_call_status'] === null));
        } elseif ($todayStatus === 'completed') {
            $items = array_values(array_filter($items, static fn(array $c): bool => $c['today_call_status'] !== null));
        }

        $followUp = is_string($filters['follow_up'] ?? null) ? $filters['follow_up'] : 'all';
        if ($followUp === 'has_followup') {
            $items = array_values(array_filter($items, static fn(array $c): bool => $c['last_call_status'] === 'follow_up' || $c['next_follow_up_at'] !== null));
        }

        $total = count($items);
        $pageSize = min(10000, max(10, (int)($filters['page_size'] ?? 50)));
        $totalPages = max(1, (int)ceil($total / $pageSize));
        $page = min($totalPages, max(1, (int)($filters['page'] ?? 1)));
        $offset = ($page - 1) * $pageSize;

        return [
            'items' => array_slice($items, $offset, $pageSize),
            'total' => $total,
            'page' => $page,
            'page_size' => $pageSize,
            'total_pages' => $totalPages,
        ];
    }

    /**
     * @return array<string, mixed>
     */
    public static function getFollowUps(PDO $pdo): array
    {
        $today = Jalali::tehranDate();

        $stmt = $pdo->prepare(
            'SELECT
                c.`id` AS `contact_id`,
                c.`sort_order`,
                c.`full_name`,
                c.`business_name`,
                c.`mobile`,
                c.`specialty`,
                c.`is_active`,
                cl.`call_status` AS `last_call_status`,
                cl.`local_call_date` AS `last_call_date`,
                cl.`logged_at_utc` AS `last_call_at_utc`,
                cl.`notes` AS `last_notes`,
                cl.`follow_up_at`,
                u.`full_name` AS `user_name`
             FROM `contacts` c
             INNER JOIN `call_logs` cl ON cl.`id` = (
                SELECT cl2.`id` FROM `call_logs` cl2
                WHERE cl2.`contact_id` = c.`id`
                ORDER BY cl2.`logged_at_utc` DESC, cl2.`id` DESC
                LIMIT 1
             )
             INNER JOIN `users` u ON u.`id` = cl.`user_id`
             WHERE c.`is_active` = 1 AND cl.`call_status` = ?
             ORDER BY
                CASE
                    WHEN cl.`follow_up_at` IS NOT NULL AND cl.`follow_up_at` < ? THEN 1
                    WHEN cl.`follow_up_at` = ? THEN 2
                    WHEN cl.`follow_up_at` IS NOT NULL AND cl.`follow_up_at` > ? THEN 3
                    ELSE 4
                END,
                cl.`follow_up_at` ASC,
                c.`sort_order` ASC'
        );
        $stmt->execute(['follow_up', $today, $today, $today]);
        $rows = $stmt->fetchAll();

        $counts = ['today' => 0, 'overdue' => 0, 'upcoming' => 0, 'unscheduled' => 0];
        $items = [];

        foreach ($rows as $r) {
            $fAt = $r['follow_up_at'] !== null ? (string)$r['follow_up_at'] : null;
            $bucket = 'unscheduled';
            if ($fAt !== null && $fAt !== '') {
                if ($fAt < $today) {
                    $bucket = 'overdue';
                } elseif ($fAt === $today) {
                    $bucket = 'today';
                } else {
                    $bucket = 'upcoming';
                }
            }
            $counts[$bucket]++;

            $items[] = [
                'contact_id' => (int)$r['contact_id'],
                'sort_order' => (int)$r['sort_order'],
                'full_name' => (string)$r['full_name'],
                'business_name' => $r['business_name'] !== null ? (string)$r['business_name'] : null,
                'mobile' => (string)$r['mobile'],
                'specialty' => (string)$r['specialty'],
                'is_active' => (int)$r['is_active'] === 1,
                'follow_up_at' => $fAt,
                'follow_up_jalali' => $fAt !== null ? Jalali::formatIsoDateToJalali($fAt) : null,
                'last_call_status' => (string)$r['last_call_status'],
                'last_call_date' => (string)$r['last_call_date'],
                'last_call_at_utc' => (string)$r['last_call_at_utc'],
                'last_notes' => $r['last_notes'] !== null ? (string)$r['last_notes'] : null,
                'user_name' => (string)$r['user_name'],
                'bucket' => $bucket,
            ];
        }

        return [
            'today_date' => $today,
            'counts' => $counts,
            'items' => $items,
        ];
    }

    /**
     * @return array<string, mixed>
     */
    public static function getDashboard(PDO $pdo, string $preset = 'today', ?string $customFrom = null, ?string $customTo = null): array
    {
        $today = Jalali::tehranDate();
        QueueService::syncTodaySnapshot($pdo, $today);

        $earliest = $pdo->query('SELECT MIN(`local_call_date`) AS d FROM `call_logs`')->fetch();
        $earliestDate = is_array($earliest) && is_string($earliest['d'] ?? null) ? $earliest['d'] : $today;
        $range = Jalali::resolveTehranDateRange($preset, $customFrom, $customTo, $earliestDate);

        $cc = $pdo->query(
            'SELECT
                COUNT(*) AS total,
                SUM(CASE WHEN `is_active` = 1 THEN 1 ELSE 0 END) AS active,
                SUM(CASE WHEN `is_active` = 0 THEN 1 ELSE 0 END) AS inactive
             FROM `contacts`'
        )->fetch() ?: ['total' => 0, 'active' => 0, 'inactive' => 0];

        $tcStmt = $pdo->prepare(
            'SELECT COUNT(DISTINCT cl.`contact_id`) AS cnt
             FROM `call_logs` cl
             INNER JOIN `contacts` c ON c.`id` = cl.`contact_id`
             WHERE cl.`local_call_date` = ? AND c.`is_active` = 1'
        );
        $tcStmt->execute([$today]);
        $todayCompleted = (int)(($tcStmt->fetch())['cnt'] ?? 0);
        $todayEligible = (int)($cc['active'] ?? 0);
        $todayRemaining = max(0, $todayEligible - $todayCompleted);

        $pStmt = $pdo->prepare(
            "SELECT
                COUNT(*) AS total_calls,
                SUM(CASE WHEN `call_status` = 'no_answer' THEN 1 ELSE 0 END) AS no_answer,
                SUM(CASE WHEN `call_status` != 'no_answer' THEN 1 ELSE 0 END) AS answered,
                SUM(CASE WHEN `call_status` = 'interested' THEN 1 ELSE 0 END) AS interested,
                SUM(CASE WHEN `call_status` = 'follow_up' THEN 1 ELSE 0 END) AS follow_up,
                SUM(CASE WHEN `call_status` = 'not_interested' THEN 1 ELSE 0 END) AS not_interested,
                SUM(CASE WHEN `call_status` = 'purchased' THEN 1 ELSE 0 END) AS purchased
             FROM `call_logs`
             WHERE `local_call_date` BETWEEN ? AND ?"
        );
        $pStmt->execute([$range['from'], $range['to']]);
        $period = $pStmt->fetch() ?: [];

        // New contacts added in range (Tehran date)
        $newContactsByDate = [];
        $periodNewContacts = 0;
        foreach ($pdo->query('SELECT `created_at` FROM `contacts`')->fetchAll() as $row) {
            $ld = Jalali::utcIsoToTehranDate((string)$row['created_at']);
            if ($ld >= $range['from'] && $ld <= $range['to']) {
                $periodNewContacts++;
                $newContactsByDate[$ld] = ($newContactsByDate[$ld] ?? 0) + 1;
            }
        }

        $followUps = self::getFollowUps($pdo);

        // Daily trend
        $dStmt = $pdo->prepare(
            "SELECT
                `local_call_date`,
                COUNT(*) AS total_calls,
                SUM(CASE WHEN `call_status` != 'no_answer' THEN 1 ELSE 0 END) AS answered,
                SUM(CASE WHEN `call_status` = 'no_answer' THEN 1 ELSE 0 END) AS no_answer,
                SUM(CASE WHEN `call_status` = 'purchased' THEN 1 ELSE 0 END) AS purchased,
                SUM(CASE WHEN `call_status` = 'interested' THEN 1 ELSE 0 END) AS interested
             FROM `call_logs`
             WHERE `local_call_date` BETWEEN ? AND ?
             GROUP BY `local_call_date`"
        );
        $dStmt->execute([$range['from'], $range['to']]);
        $dailyMap = [];
        foreach ($dStmt->fetchAll() as $r) {
            $dailyMap[(string)$r['local_call_date']] = $r;
        }

        $sStmt = $pdo->prepare(
            'SELECT `local_date`, `eligible_count` FROM `daily_queue_snapshots` WHERE `local_date` BETWEEN ? AND ?'
        );
        $sStmt->execute([$range['from'], $range['to']]);
        $snapMap = [];
        foreach ($sStmt->fetchAll() as $s) {
            $snapMap[(string)$s['local_date']] = (int)$s['eligible_count'];
        }

        $dailyTrend = [];
        foreach (Jalali::enumerateDates($range['from'], $range['to'], 62) as $d) {
            $r = $dailyMap[$d] ?? null;
            $tot = $r ? (int)$r['total_calls'] : 0;
            $ans = $r ? (int)$r['answered'] : 0;
            $elig = $snapMap[$d] ?? ($d === $today ? $todayEligible : 0);
            $dailyTrend[] = [
                'date' => $d,
                'jalali_short' => Jalali::formatIsoDateToJalaliShort($d),
                'total_calls' => $tot,
                'answered' => $ans,
                'no_answer' => $r ? (int)$r['no_answer'] : 0,
                'purchased' => $r ? (int)$r['purchased'] : 0,
                'interested' => $r ? (int)$r['interested'] : 0,
                'eligible_count' => $elig,
                'progress_percent' => QueueService::safePercent($tot, $elig),
                'answer_rate' => QueueService::safePercent($ans, $tot),
                'new_contacts' => $newContactsByDate[$d] ?? 0,
            ];
        }

        $outcomeCounts = [
            'no_answer' => (int)($period['no_answer'] ?? 0),
            'interested' => (int)($period['interested'] ?? 0),
            'follow_up' => (int)($period['follow_up'] ?? 0),
            'not_interested' => (int)($period['not_interested'] ?? 0),
            'purchased' => (int)($period['purchased'] ?? 0),
        ];

        $outcomeDist = [];
        foreach (Validator::CALL_STATUS_META as $statusKey => $meta) {
            $outcomeDist[] = [
                'status' => $statusKey,
                'label' => $meta['label'],
                'count' => $outcomeCounts[$statusKey] ?? 0,
                'color' => $meta['color'],
            ];
        }

        $specRows = $pdo->query(
            'SELECT `specialty`, COUNT(*) AS cnt FROM `contacts` WHERE `is_active` = 1 GROUP BY `specialty` ORDER BY cnt DESC'
        )->fetchAll();
        $specialtyBreakdown = array_map(
            static fn(array $r): array => ['specialty' => (string)$r['specialty'], 'count' => (int)$r['cnt']],
            $specRows
        );

        $totalCalls = (int)($period['total_calls'] ?? 0);
        $answered = (int)($period['answered'] ?? 0);
        $interested = (int)($period['interested'] ?? 0);
        $purchased = (int)($period['purchased'] ?? 0);

        return [
            'range' => [
                'preset' => $preset,
                'from' => $range['from'],
                'to' => $range['to'],
                'from_jalali' => Jalali::formatIsoDateToJalali($range['from']),
                'to_jalali' => Jalali::formatIsoDateToJalali($range['to']),
            ],
            'today_date' => $today,
            'today_jalali' => Jalali::formatIsoDateToJalali($today),
            'kpis' => [
                'total_contacts' => (int)($cc['total'] ?? 0),
                'active_contacts' => $todayEligible,
                'inactive_contacts' => (int)($cc['inactive'] ?? 0),
                'today_eligible' => $todayEligible,
                'today_completed' => $todayCompleted,
                'today_remaining' => $todayRemaining,
                'today_progress_percent' => QueueService::safePercent($todayCompleted, $todayEligible),
                'period_total_calls' => $totalCalls,
                'period_no_answer' => (int)($period['no_answer'] ?? 0),
                'period_answered' => $answered,
                'period_interested' => $interested,
                'period_follow_up' => (int)($period['follow_up'] ?? 0),
                'period_not_interested' => (int)($period['not_interested'] ?? 0),
                'period_purchased' => $purchased,
                'period_new_contacts' => $periodNewContacts,
                'overdue_follow_ups' => $followUps['counts']['overdue'],
                'answer_rate' => QueueService::safePercent($answered, $totalCalls),
                'interest_rate' => QueueService::safePercent($interested, $answered),
                'purchase_rate' => QueueService::safePercent($purchased, $totalCalls),
            ],
            'charts' => [
                'daily_trend' => $dailyTrend,
                'outcome_distribution' => $outcomeDist,
                'specialty_breakdown' => $specialtyBreakdown,
            ],
        ];
    }

    /**
     * @return array<string, mixed>
     */
    public static function getPerformanceReport(PDO $pdo, string $from, string $to, ?int $onlyUserId = null): array
    {
        $today = Jalali::tehranDate();
        QueueService::syncTodaySnapshot($pdo, $today);

        if ($onlyUserId !== null) {
            $uStmt = $pdo->prepare('SELECT `id`, `full_name`, `username` FROM `users` WHERE `id` = ?');
            $uStmt->execute([$onlyUserId]);
            $users = $uStmt->fetchAll();
        } else {
            $users = $pdo->query('SELECT `id`, `full_name`, `username` FROM `users` ORDER BY `role` DESC, `id` ASC')->fetchAll();
        }

        $sStmt = $pdo->prepare(
            'SELECT `local_date`, `eligible_count` FROM `daily_queue_snapshots`
             WHERE `local_date` BETWEEN ? AND ? ORDER BY `local_date` DESC'
        );
        $sStmt->execute([$from, $to]);
        $snapshots = $sStmt->fetchAll();
        $snapMap = [];
        $totalEligibleInRange = 0;
        foreach ($snapshots as $s) {
            $c = (int)$s['eligible_count'];
            $snapMap[(string)$s['local_date']] = $c;
            $totalEligibleInRange += $c;
        }

        $createdByUser = [];
        foreach ($pdo->query('SELECT `created_by`, `created_at` FROM `contacts` WHERE `created_by` IS NOT NULL')->fetchAll() as $row) {
            $ld = Jalali::utcIsoToTehranDate((string)$row['created_at']);
            if ($ld >= $from && $ld <= $to) {
                $uid = (int)$row['created_by'];
                $createdByUser[$uid] = ($createdByUser[$uid] ?? 0) + 1;
            }
        }

        $aggStmt = $pdo->prepare(
            "SELECT
                COUNT(*) AS completed_count,
                COUNT(DISTINCT `local_call_date`) AS active_days,
                SUM(CASE WHEN `call_status` = 'no_answer' THEN 1 ELSE 0 END) AS no_answer,
                SUM(CASE WHEN `call_status` != 'no_answer' THEN 1 ELSE 0 END) AS answered,
                SUM(CASE WHEN `call_status` = 'interested' THEN 1 ELSE 0 END) AS interested,
                SUM(CASE WHEN `call_status` = 'follow_up' THEN 1 ELSE 0 END) AS follow_up,
                SUM(CASE WHEN `call_status` = 'not_interested' THEN 1 ELSE 0 END) AS not_interested,
                SUM(CASE WHEN `call_status` = 'purchased' THEN 1 ELSE 0 END) AS purchased,
                MIN(`logged_at_utc`) AS first_call_utc,
                MAX(`logged_at_utc`) AS last_call_utc
             FROM `call_logs`
             WHERE `user_id` = ? AND `local_call_date` BETWEEN ? AND ?"
        );

        $agents = [];
        foreach ($users as $u) {
            $uid = (int)$u['id'];
            $aggStmt->execute([$uid, $from, $to]);
            $agg = $aggStmt->fetch() ?: [];

            $completed = (int)($agg['completed_count'] ?? 0);
            $answered = (int)($agg['answered'] ?? 0);
            $interested = (int)($agg['interested'] ?? 0);
            $purchased = (int)($agg['purchased'] ?? 0);

            $agents[] = [
                'user_id' => $uid,
                'full_name' => (string)$u['full_name'],
                'username' => (string)$u['username'],
                'days_covered' => count($snapshots) > 0 ? count($snapshots) : (int)($agg['active_days'] ?? 0),
                'eligible_sum' => $totalEligibleInRange,
                'completed_count' => $completed,
                'remaining_count' => max(0, $totalEligibleInRange - $completed),
                'no_answer' => (int)($agg['no_answer'] ?? 0),
                'answered' => $answered,
                'interested' => $interested,
                'follow_up' => (int)($agg['follow_up'] ?? 0),
                'not_interested' => (int)($agg['not_interested'] ?? 0),
                'purchased' => $purchased,
                'new_contacts' => $createdByUser[$uid] ?? 0,
                'first_call_utc' => $agg['first_call_utc'] ?? null,
                'last_call_utc' => $agg['last_call_utc'] ?? null,
                'completion_rate' => QueueService::safePercent($completed, $totalEligibleInRange),
                'answer_rate' => QueueService::safePercent($answered, $completed),
                'interest_rate' => QueueService::safePercent($interested, $answered),
                'purchase_rate' => QueueService::safePercent($purchased, $completed),
            ];
        }

        $daySql = "SELECT
                `local_call_date`,
                COUNT(*) AS completed_count,
                SUM(CASE WHEN `call_status` = 'no_answer' THEN 1 ELSE 0 END) AS no_answer,
                SUM(CASE WHEN `call_status` != 'no_answer' THEN 1 ELSE 0 END) AS answered,
                SUM(CASE WHEN `call_status` = 'interested' THEN 1 ELSE 0 END) AS interested,
                SUM(CASE WHEN `call_status` = 'follow_up' THEN 1 ELSE 0 END) AS follow_up,
                SUM(CASE WHEN `call_status` = 'not_interested' THEN 1 ELSE 0 END) AS not_interested,
                SUM(CASE WHEN `call_status` = 'purchased' THEN 1 ELSE 0 END) AS purchased,
                MIN(`logged_at_utc`) AS first_call_utc,
                MAX(`logged_at_utc`) AS last_call_utc
             FROM `call_logs`
             WHERE `local_call_date` BETWEEN ? AND ?";
        $dayParams = [$from, $to];
        if ($onlyUserId !== null) {
            $daySql .= ' AND `user_id` = ?';
            $dayParams[] = $onlyUserId;
        }
        $daySql .= ' GROUP BY `local_call_date` ORDER BY `local_call_date` DESC';

        $dayStmt = $pdo->prepare($daySql);
        $dayStmt->execute($dayParams);
        $dayMap = [];
        foreach ($dayStmt->fetchAll() as $dr) {
            $dayMap[(string)$dr['local_call_date']] = $dr;
        }

        $allDates = array_unique(array_merge(array_keys($snapMap), array_keys($dayMap)));
        rsort($allDates);

        $dailyBreakdown = [];
        foreach ($allDates as $d) {
            $r = $dayMap[$d] ?? null;
            $completed = $r ? (int)$r['completed_count'] : 0;
            $eligible = $snapMap[$d] ?? $completed;
            $answered = $r ? (int)$r['answered'] : 0;
            $interested = $r ? (int)$r['interested'] : 0;
            $purchased = $r ? (int)$r['purchased'] : 0;

            $dailyBreakdown[] = [
                'date' => $d,
                'jalali_date' => Jalali::formatIsoDateToJalali($d),
                'eligible_count' => $eligible,
                'completed_count' => $completed,
                'remaining_count' => max(0, $eligible - $completed),
                'no_answer' => $r ? (int)$r['no_answer'] : 0,
                'answered' => $answered,
                'interested' => $interested,
                'follow_up' => $r ? (int)$r['follow_up'] : 0,
                'not_interested' => $r ? (int)$r['not_interested'] : 0,
                'purchased' => $purchased,
                'first_call_utc' => $r ? ($r['first_call_utc'] ?? null) : null,
                'last_call_utc' => $r ? ($r['last_call_utc'] ?? null) : null,
                'completion_rate' => QueueService::safePercent($completed, $eligible),
                'answer_rate' => QueueService::safePercent($answered, $completed),
                'interest_rate' => QueueService::safePercent($interested, $answered),
                'purchase_rate' => QueueService::safePercent($purchased, $completed),
            ];
        }

        return [
            'from' => $from,
            'to' => $to,
            'from_jalali' => Jalali::formatIsoDateToJalali($from),
            'to_jalali' => Jalali::formatIsoDateToJalali($to),
            'agents' => $agents,
            'daily_breakdown' => $dailyBreakdown,
        ];
    }

    /**
     * @return array<string, mixed>
     */
    public static function getDailyHistoricalReport(PDO $pdo, string $targetDate): array
    {
        $today = Jalali::tehranDate();
        if ($targetDate === $today) {
            QueueService::syncTodaySnapshot($pdo, $today);
        }

        $sStmt = $pdo->prepare('SELECT `eligible_count`, `eligible_contact_ids` FROM `daily_queue_snapshots` WHERE `local_date` = ?');
        $sStmt->execute([$targetDate]);
        $snap = $sStmt->fetch();

        $eligibleIds = [];
        if (is_array($snap)) {
            $decoded = json_decode((string)$snap['eligible_contact_ids'], true);
            if (is_array($decoded)) {
                $eligibleIds = array_map('intval', $decoded);
            }
        } else {
            $hStmt = $pdo->prepare(
                'SELECT h.`contact_id`
                 FROM `contact_status_history` h
                 INNER JOIN (
                    SELECT `contact_id`, MAX(`id`) AS max_id
                    FROM `contact_status_history`
                    WHERE `local_date` <= ?
                    GROUP BY `contact_id`
                 ) latest ON latest.`max_id` = h.`id`
                 WHERE h.`is_active` = 1'
            );
            $hStmt->execute([$targetDate]);
            foreach ($hStmt->fetchAll() as $hr) {
                $eligibleIds[] = (int)$hr['contact_id'];
            }
        }

        $calledStmt = $pdo->prepare(
            'SELECT
                cl.`contact_id`,
                c.`sort_order`,
                c.`full_name`,
                c.`mobile`,
                c.`specialty`,
                cl.`call_status`,
                cl.`notes`,
                cl.`logged_at_utc`,
                u.`full_name` AS `user_name`,
                cl.`follow_up_at`
             FROM `call_logs` cl
             INNER JOIN `contacts` c ON c.`id` = cl.`contact_id`
             INNER JOIN `users` u ON u.`id` = cl.`user_id`
             WHERE cl.`local_call_date` = ?
             ORDER BY cl.`logged_at_utc` ASC'
        );
        $calledStmt->execute([$targetDate]);
        $calledRows = array_map(static fn(array $r): array => [
            'contact_id' => (int)$r['contact_id'],
            'sort_order' => (int)$r['sort_order'],
            'full_name' => (string)$r['full_name'],
            'mobile' => (string)$r['mobile'],
            'specialty' => (string)$r['specialty'],
            'call_status' => (string)$r['call_status'],
            'notes' => $r['notes'] !== null ? (string)$r['notes'] : null,
            'logged_at_utc' => (string)$r['logged_at_utc'],
            'user_name' => (string)$r['user_name'],
            'follow_up_at' => $r['follow_up_at'] !== null ? (string)$r['follow_up_at'] : null,
        ], $calledStmt->fetchAll());

        $calledSet = [];
        foreach ($calledRows as $cr) {
            $calledSet[$cr['contact_id']] = true;
        }

        $missedIds = array_values(array_filter($eligibleIds, static fn(int $id): bool => !isset($calledSet[$id])));
        $missedContacts = [];

        if ($missedIds !== []) {
            $ph = implode(',', array_fill(0, count($missedIds), '?'));
            $mStmt = $pdo->prepare(
                "SELECT
                    c.`id` AS `contact_id`,
                    c.`sort_order`,
                    c.`full_name`,
                    c.`mobile`,
                    c.`specialty`,
                    c.`business_name`,
                    (SELECT cl.`call_status` FROM `call_logs` cl WHERE cl.`contact_id` = c.`id` ORDER BY cl.`logged_at_utc` DESC LIMIT 1) AS `last_call_status`,
                    (SELECT cl.`local_call_date` FROM `call_logs` cl WHERE cl.`contact_id` = c.`id` ORDER BY cl.`logged_at_utc` DESC LIMIT 1) AS `last_call_date`
                 FROM `contacts` c
                 WHERE c.`id` IN ({$ph})
                 ORDER BY c.`sort_order` ASC, c.`id` ASC"
            );
            $mStmt->execute($missedIds);
            foreach ($mStmt->fetchAll() as $mr) {
                $missedContacts[] = [
                    'contact_id' => (int)$mr['contact_id'],
                    'sort_order' => (int)$mr['sort_order'],
                    'full_name' => (string)$mr['full_name'],
                    'mobile' => (string)$mr['mobile'],
                    'specialty' => (string)$mr['specialty'],
                    'business_name' => $mr['business_name'] !== null ? (string)$mr['business_name'] : null,
                    'last_call_status' => $mr['last_call_status'] !== null ? (string)$mr['last_call_status'] : null,
                    'last_call_date' => $mr['last_call_date'] !== null ? (string)$mr['last_call_date'] : null,
                ];
            }
        }

        $newContactsCount = 0;
        foreach ($pdo->query('SELECT `created_at` FROM `contacts`')->fetchAll() as $row) {
            if (Jalali::utcIsoToTehranDate((string)$row['created_at']) === $targetDate) {
                $newContactsCount++;
            }
        }

        $eligibleCount = max(count($eligibleIds), count($calledRows));
        $completedCount = count($calledRows);

        return [
            'date' => $targetDate,
            'jalali_date' => Jalali::formatIsoDateToJalali($targetDate),
            'eligible_count' => $eligibleCount,
            'completed_count' => $completedCount,
            'missed_count' => count($missedContacts),
            'progress_percent' => QueueService::safePercent($completedCount, $eligibleCount),
            'new_contacts_count' => $newContactsCount,
            'called_contacts' => $calledRows,
            'missed_contacts' => $missedContacts,
        ];
    }
}
