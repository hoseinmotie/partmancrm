/**
 * Pure offline Jalali (Shamsi) calendar & Asia/Tehran date utility.
 * Zero external API or CDN dependencies.
 */

export const JALALI_MONTHS = [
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
] as const;

export const PERSIAN_WEEKDAYS = [
  'یکشنبه',
  'دوشنبه',
  'سه‌شنبه',
  'چهارشنبه',
  'پنج‌شنبه',
  'جمعه',
  'شنبه',
] as const;

const PERSIAN_DIGITS = ['۰', '۱', '۲', '۳', '۴', '۵', '۶', '۷', '۸', '۹'];

export function toPersianDigits(val: string | number): string {
  return String(val).replace(/[0-9]/g, (d) => PERSIAN_DIGITS[Number(d)]);
}

/**
 * Standard Gregorian to Jalali conversion (Kazimierz M. Borkowski / Jalaali-JS algorithm).
 */
export function gregorianToJalali(gy: number, gm: number, gd: number): { jy: number; jm: number; jd: number } {
  const g_d_m = [0, 31, 59, 90, 120, 151, 181, 212, 243, 273, 304, 334];
  let jy = gy <= 1600 ? 0 : 979;
  let gy2 = gy <= 1600 ? gy - 621 : gy - 1600;
  const gy3 = gm > 2 ? gy2 + 1 : gy2;
  let days =
    365 * gy2 +
    Math.floor((gy3 + 3) / 4) -
    Math.floor((gy3 + 99) / 100) +
    Math.floor((gy3 + 399) / 400) -
    80 +
    gd +
    g_d_m[gm - 1];
  jy += 33 * Math.floor(days / 12053);
  days %= 12053;
  jy += 4 * Math.floor(days / 1461);
  days %= 1461;
  if (days > 365) {
    jy += Math.floor((days - 1) / 365);
    days = (days - 1) % 365;
  }
  const jm = days < 186 ? 1 + Math.floor(days / 31) : 7 + Math.floor((days - 186) / 30);
  const jd = 1 + (days < 186 ? days % 31 : (days - 186) % 30);
  return { jy, jm, jd };
}

/**
 * Standard Jalali to Gregorian conversion.
 */
export function jalaliToGregorian(jy: number, jm: number, jd: number): { gy: number; gm: number; gd: number } {
  let gy = jy <= 979 ? 621 : 1600;
  let jy2 = jy <= 979 ? jy : jy - 979;
  let days =
    365 * jy2 +
    Math.floor(jy2 / 33) * 8 +
    Math.floor(((jy2 % 33) + 3) / 4) +
    78 +
    jd +
    (jm < 7 ? (jm - 1) * 31 : (jm - 7) * 30 + 186);
  gy += 400 * Math.floor(days / 146097);
  days %= 146097;
  if (days > 36524) {
    gy += 100 * Math.floor(--days / 36524);
    days %= 36524;
    if (days >= 365) days++;
  }
  gy += 4 * Math.floor(days / 1461);
  days %= 1461;
  gy += Math.floor((days - 1) / 365);
  if (days > 365) days = (days - 1) % 365;
  let gd = days + 1;
  const sal_a = [
    0,
    31,
    (gy % 4 === 0 && gy % 100 !== 0) || gy % 400 === 0 ? 29 : 28,
    31,
    30,
    31,
    30,
    31,
    31,
    30,
    31,
    30,
    31,
  ];
  let gm = 0;
  for (gm = 1; gm <= 12 && gd > sal_a[gm]; gm++) {
    gd -= sal_a[gm];
  }
  return { gy, gm, gd };
}

function pad2(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}

/**
 * Returns current date in Asia/Tehran as YYYY-MM-DD.
 */
export function getTehranDateString(date: Date = new Date()): string {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Tehran',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  return formatter.format(date);
}

/**
 * Returns current time in Asia/Tehran as HH:mm.
 */
export function getTehranTimeString(date: Date = new Date()): string {
  const formatter = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Tehran',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
  return formatter.format(date);
}

/**
 * Parses YYYY-MM-DD and converts to Jalali formatted string (e.g. 1405/09/10).
 */
export function formatIsoDateToJalali(isoDate: string | null | undefined, numericOnly = false): string {
  if (!isoDate) return '—';
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(isoDate);
  if (!match) return isoDate;
  const gy = Number(match[1]);
  const gm = Number(match[2]);
  const gd = Number(match[3]);
  const { jy, jm, jd } = gregorianToJalali(gy, gm, gd);
  if (numericOnly) {
    return toPersianDigits(`${jy}/${pad2(jm)}/${pad2(jd)}`);
  }
  return `${toPersianDigits(jd)} ${JALALI_MONTHS[jm - 1]} ${toPersianDigits(jy)}`;
}

export function formatIsoDateToJalaliShort(isoDate: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(isoDate);
  if (!match) return isoDate;
  const { jm, jd } = gregorianToJalali(Number(match[1]), Number(match[2]), Number(match[3]));
  return `${toPersianDigits(jd)} ${JALALI_MONTHS[jm - 1]}`;
}

export function getPersianWeekday(isoDate: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(isoDate);
  if (!match) return '';
  const d = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 12, 0, 0));
  return PERSIAN_WEEKDAYS[d.getUTCDay()];
}

export function formatUtcToTehranJalaliDateTime(utcIso: string | null | undefined): {
  date: string;
  time: string;
  full: string;
} {
  if (!utcIso) return { date: '—', time: '—', full: '—' };
  const dt = new Date(utcIso);
  if (Number.isNaN(dt.getTime())) return { date: '—', time: '—', full: '—' };
  const tehranDate = getTehranDateString(dt);
  const tehranTime = toPersianDigits(getTehranTimeString(dt));
  const jalali = formatIsoDateToJalali(tehranDate, true);
  return {
    date: jalali,
    time: tehranTime,
    full: `${jalali} - ${tehranTime}`,
  };
}

/**
 * Adds deltaDays to YYYY-MM-DD string safely in UTC calendar arithmetic.
 */
export function addDaysToIsoDate(isoDate: string, deltaDays: number): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays, 12, 0, 0));
  return `${dt.getUTCFullYear()}-${pad2(dt.getUTCMonth() + 1)}-${pad2(dt.getUTCDate())}`;
}

/**
 * Generates an inclusive array of YYYY-MM-DD dates from `from` to `to`.
 */
export function enumerateIsoDates(from: string, to: string, maxDays = 120): string[] {
  const dates: string[] = [];
  let cursor = from;
  let guard = 0;
  while (cursor <= to && guard < maxDays) {
    dates.push(cursor);
    cursor = addDaysToIsoDate(cursor, 1);
    guard++;
  }
  return dates;
}

/**
 * Computes Tehran-based date ranges for dashboard & performance filters.
 */
export function resolveTehranDateRange(
  preset: string,
  customFrom?: string,
  customTo?: string,
  earliestDate?: string,
): { from: string; to: string } {
  const today = getTehranDateString();

  switch (preset) {
    case 'today':
      return { from: today, to: today };
    case 'yesterday': {
      const y = addDaysToIsoDate(today, -1);
      return { from: y, to: y };
    }
    case 'this_week': {
      // Iranian week starts on Saturday (day 6 in JS getUTCDay)
      const [y, m, d] = today.split('-').map(Number);
      const dt = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
      const dow = dt.getUTCDay(); // Sun=0..Sat=6
      const daysSinceSaturday = (dow + 1) % 7;
      return { from: addDaysToIsoDate(today, -daysSinceSaturday), to: today };
    }
    case 'last_7_days':
      return { from: addDaysToIsoDate(today, -6), to: today };
    case 'this_jalali_month': {
      const [y, m, d] = today.split('-').map(Number);
      const { jy, jm } = gregorianToJalali(y, m, d);
      const startG = jalaliToGregorian(jy, jm, 1);
      return {
        from: `${startG.gy}-${pad2(startG.gm)}-${pad2(startG.gd)}`,
        to: today,
      };
    }
    case 'last_30_days':
      return { from: addDaysToIsoDate(today, -29), to: today };
    case 'custom': {
      const validFrom = customFrom && /^\d{4}-\d{2}-\d{2}$/.test(customFrom) ? customFrom : today;
      const validTo = customTo && /^\d{4}-\d{2}-\d{2}$/.test(customTo) ? customTo : today;
      return validFrom <= validTo ? { from: validFrom, to: validTo } : { from: validTo, to: validFrom };
    }
    case 'all_time':
      return { from: earliestDate && earliestDate <= today ? earliestDate : addDaysToIsoDate(today, -29), to: today };
    default:
      return { from: today, to: today };
  }
}
