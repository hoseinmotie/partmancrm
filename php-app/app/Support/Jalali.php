<?php

declare(strict_types=1);

namespace PartMan\Support;

use DateInterval;
use DateTimeImmutable;
use DateTimeZone;

/**
 * Pure offline Jalali (Shamsi) calendar & Asia/Tehran date utilities in PHP.
 * Zero external services or libraries required.
 */
final class Jalali
{
    private const MONTHS = [
        'فروردین',
        'اردیبهشت',
        'خرداد',
        'تیر',
        'مرداد',
        'شهریور',
        'مهر',
        'آبان',
        'آذر',
        'دی',
        'بهمن',
        'اسفند',
    ];

    private const WEEKDAYS = [
        'یکشنبه',
        'دوشنبه',
        'سه‌شنبه',
        'چهارشنبه',
        'پنج‌شنبه',
        'جمعه',
        'شنبه',
    ];

    private const PERSIAN_DIGITS = ['۰', '۱', '۲', '۳', '۴', '۵', '۶', '۷', '۸', '۹'];

    public static function toPersianDigits(string|int|float $value): string
    {
        return str_replace(
            ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9'],
            self::PERSIAN_DIGITS,
            (string)$value
        );
    }

    public static function tehranTz(): DateTimeZone
    {
        return new DateTimeZone('Asia/Tehran');
    }

    public static function utcTz(): DateTimeZone
    {
        return new DateTimeZone('UTC');
    }

    public static function nowUtcIso(): string
    {
        return (new DateTimeImmutable('now', self::utcTz()))->format('Y-m-d\TH:i:s.v\Z');
    }

    public static function tehranDate(?DateTimeImmutable $dt = null): string
    {
        $dt ??= new DateTimeImmutable('now', self::utcTz());
        return $dt->setTimezone(self::tehranTz())->format('Y-m-d');
    }

    public static function tehranTime(?DateTimeImmutable $dt = null): string
    {
        $dt ??= new DateTimeImmutable('now', self::utcTz());
        return $dt->setTimezone(self::tehranTz())->format('H:i');
    }

    public static function utcIsoToTehranDate(string $utcIso): string
    {
        try {
            $dt = new DateTimeImmutable($utcIso, self::utcTz());
            return $dt->setTimezone(self::tehranTz())->format('Y-m-d');
        } catch (\Throwable) {
            return self::tehranDate();
        }
    }

    /**
     * @return array{date: string, time: string, full: string}
     */
    public static function formatUtcToTehranJalaliDateTime(?string $utcIso): array
    {
        if ($utcIso === null || trim($utcIso) === '') {
            return ['date' => '—', 'time' => '—', 'full' => '—'];
        }
        try {
            $dt = new DateTimeImmutable($utcIso, self::utcTz());
            $tehran = $dt->setTimezone(self::tehranTz());
            $dateStr = self::formatIsoDateToJalali($tehran->format('Y-m-d'), true);
            $timeStr = self::toPersianDigits($tehran->format('H:i'));
            return [
                'date' => $dateStr,
                'time' => $timeStr,
                'full' => $dateStr . ' - ' . $timeStr,
            ];
        } catch (\Throwable) {
            return ['date' => '—', 'time' => '—', 'full' => '—'];
        }
    }

    /**
     * @return array{jy: int, jm: int, jd: int}
     */
    public static function gregorianToJalali(int $gy, int $gm, int $gd): array
    {
        $gdm = [0, 31, 59, 90, 120, 151, 181, 212, 243, 273, 304, 334];
        $jy = $gy <= 1600 ? 0 : 979;
        $gy2 = $gy <= 1600 ? $gy - 621 : $gy - 1600;
        $gy3 = $gm > 2 ? $gy2 + 1 : $gy2;
        $days = 365 * $gy2
            + intdiv($gy3 + 3, 4)
            - intdiv($gy3 + 99, 100)
            + intdiv($gy3 + 399, 400)
            - 80 + $gd + $gdm[$gm - 1];
        $jy += 33 * intdiv($days, 12053);
        $days %= 12053;
        $jy += 4 * intdiv($days, 1461);
        $days %= 1461;
        if ($days > 365) {
            $jy += intdiv($days - 1, 365);
            $days = ($days - 1) % 365;
        }
        if ($days < 186) {
            $jm = 1 + intdiv($days, 31);
            $jd = 1 + ($days % 31);
        } else {
            $jm = 7 + intdiv($days - 186, 30);
            $jd = 1 + (($days - 186) % 30);
        }
        return ['jy' => $jy, 'jm' => $jm, 'jd' => $jd];
    }

    /**
     * @return array{gy: int, gm: int, gd: int}
     */
    public static function jalaliToGregorian(int $jy, int $jm, int $jd): array
    {
        $gy = $jy <= 979 ? 621 : 1600;
        $jy2 = $jy <= 979 ? $jy : $jy - 979;
        $days = 365 * $jy2
            + intdiv($jy2, 33) * 8
            + intdiv(($jy2 % 33) + 3, 4)
            + 78 + $jd
            + ($jm < 7 ? ($jm - 1) * 31 : ($jm - 7) * 30 + 186);
        $gy += 400 * intdiv($days, 146097);
        $days %= 146097;
        if ($days > 36524) {
            $gy += 100 * intdiv(--$days, 36524);
            $days %= 36524;
            if ($days >= 365) {
                $days++;
            }
        }
        $gy += 4 * intdiv($days, 1461);
        $days %= 1461;
        $gy += intdiv($days - 1, 365);
        if ($days > 365) {
            $days = ($days - 1) % 365;
        }
        $gd = $days + 1;
        $isLeap = (($gy % 4 === 0 && $gy % 100 !== 0) || ($gy % 400 === 0));
        $salA = [0, 31, $isLeap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
        $gm = 1;
        while ($gm <= 12 && $gd > $salA[$gm]) {
            $gd -= $salA[$gm];
            $gm++;
        }
        return ['gy' => $gy, 'gm' => $gm, 'gd' => $gd];
    }

    public static function formatIsoDateToJalali(?string $isoDate, bool $numericOnly = false): string
    {
        if ($isoDate === null || trim($isoDate) === '') {
            return '—';
        }
        if (preg_match('/^(\d{4})-(\d{2})-(\d{2})/', $isoDate, $m) !== 1) {
            return $isoDate;
        }
        $j = self::gregorianToJalali((int)$m[1], (int)$m[2], (int)$m[3]);
        if ($numericOnly) {
            return self::toPersianDigits(sprintf('%04d/%02d/%02d', $j['jy'], $j['jm'], $j['jd']));
        }
        return self::toPersianDigits($j['jd']) . ' ' . self::MONTHS[$j['jm'] - 1] . ' ' . self::toPersianDigits($j['jy']);
    }

    public static function formatIsoDateToJalaliShort(string $isoDate): string
    {
        if (preg_match('/^(\d{4})-(\d{2})-(\d{2})/', $isoDate, $m) !== 1) {
            return $isoDate;
        }
        $j = self::gregorianToJalali((int)$m[1], (int)$m[2], (int)$m[3]);
        return self::toPersianDigits($j['jd']) . ' ' . self::MONTHS[$j['jm'] - 1];
    }

    public static function persianWeekday(string $isoDate): string
    {
        if (preg_match('/^(\d{4})-(\d{2})-(\d{2})/', $isoDate, $m) !== 1) {
            return '';
        }
        $dt = new DateTimeImmutable(sprintf('%04d-%02d-%02d 12:00:00', (int)$m[1], (int)$m[2], (int)$m[3]), self::utcTz());
        return self::WEEKDAYS[(int)$dt->format('w')] ?? '';
    }

    public static function addDays(string $isoDate, int $deltaDays): string
    {
        $dt = new DateTimeImmutable($isoDate . ' 12:00:00', self::utcTz());
        if ($deltaDays >= 0) {
            return $dt->add(new DateInterval('P' . $deltaDays . 'D'))->format('Y-m-d');
        }
        return $dt->sub(new DateInterval('P' . abs($deltaDays) . 'D'))->format('Y-m-d');
    }

    /**
     * @return string[]
     */
    public static function enumerateDates(string $from, string $to, int $maxDays = 62): array
    {
        $dates = [];
        $cursor = $from;
        $guard = 0;
        while ($cursor <= $to && $guard < $maxDays) {
            $dates[] = $cursor;
            $cursor = self::addDays($cursor, 1);
            $guard++;
        }
        return $dates;
    }

    /**
     * @return array{from: string, to: string}
     */
    public static function resolveTehranDateRange(
        string $preset,
        ?string $customFrom = null,
        ?string $customTo = null,
        ?string $earliestDate = null
    ): array {
        $today = self::tehranDate();

        switch ($preset) {
            case 'today':
                return ['from' => $today, 'to' => $today];

            case 'yesterday':
                $y = self::addDays($today, -1);
                return ['from' => $y, 'to' => $y];

            case 'this_week':
                $dt = new DateTimeImmutable($today . ' 12:00:00', self::utcTz());
                $dow = (int)$dt->format('w'); // 0=Sun..6=Sat
                $daysSinceSaturday = ($dow + 1) % 7;
                return ['from' => self::addDays($today, -$daysSinceSaturday), 'to' => $today];

            case 'last_7_days':
                return ['from' => self::addDays($today, -6), 'to' => $today];

            case 'this_jalali_month':
                [$gy, $gm, $gd] = array_map('intval', explode('-', $today));
                $j = self::gregorianToJalali($gy, $gm, $gd);
                $gStart = self::jalaliToGregorian($j['jy'], $j['jm'], 1);
                return [
                    'from' => sprintf('%04d-%02d-%02d', $gStart['gy'], $gStart['gm'], $gStart['gd']),
                    'to' => $today,
                ];

            case 'last_30_days':
                return ['from' => self::addDays($today, -29), 'to' => $today];

            case 'custom':
                $vf = ($customFrom !== null && preg_match('/^\d{4}-\d{2}-\d{2}$/', $customFrom) === 1) ? $customFrom : $today;
                $vt = ($customTo !== null && preg_match('/^\d{4}-\d{2}-\d{2}$/', $customTo) === 1) ? $customTo : $today;
                return $vf <= $vt ? ['from' => $vf, 'to' => $vt] : ['from' => $vt, 'to' => $vf];

            case 'all_time':
                $start = ($earliestDate !== null && $earliestDate <= $today)
                    ? $earliestDate
                    : self::addDays($today, -29);
                return ['from' => $start, 'to' => $today];

            default:
                return ['from' => $today, 'to' => $today];
        }
    }
}
