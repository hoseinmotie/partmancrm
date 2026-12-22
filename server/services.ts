import type Database from 'better-sqlite3';
import fs from 'fs';
import path from 'path';
import {
  CALL_STATUS_LIST,
  type AgentPerformanceRow,
  type BackupEntry,
  type CallLogCorrection,
  type CallLogRecord,
  type CallStatus,
  type ContactRecord,
  type DailyQueueResponse,
  type DailyReportResponse,
  type DashboardData,
  type DateRangePreset,
  type FollowUpItem,
} from '../shared/types.ts';
import {
  enumerateIsoDates,
  formatIsoDateToJalali,
  formatIsoDateToJalaliShort,
  getPersianWeekday,
  getTehranDateString,
  getTehranTimeString,
  resolveTehranDateRange,
} from '../shared/jalali.ts';
import { getSetting, resolveStoragePaths, setSetting } from './database.ts';
import { sha256Hex, writeAuditLog, writeStructuredLog } from './security.ts';

function safePercent(numerator: number, denominator: number): number {
  if (!denominator || denominator <= 0) return 0;
  return Math.round((numerator / denominator) * 1000) / 10;
}

// ---------------------------------------------------------------------------
// Daily Queue Snapshot Maintenance (ensures historical accuracy)
// ---------------------------------------------------------------------------
export function syncTodaySnapshot(db: Database.Database, todayDate?: string): number[] {
  const date = todayDate ?? getTehranDateString();
  const now = new Date().toISOString();

  // Eligible contacts today = currently active contacts UNION contacts that already have a call log today
  const rows = db
    .prepare(
      `SELECT DISTINCT id, sort_order FROM (
         SELECT id, sort_order FROM contacts WHERE is_active = 1
         UNION
         SELECT c.id, c.sort_order FROM contacts c
         INNER JOIN call_logs cl ON cl.contact_id = c.id
         WHERE cl.local_call_date = ?
       ) ORDER BY sort_order ASC, id ASC`,
    )
    .all(date) as Array<{ id: number; sort_order: number }>;

  const ids = rows.map((r) => r.id);
  const existing = db
    .prepare('SELECT local_date FROM daily_queue_snapshots WHERE local_date = ?')
    .get(date);

  if (existing) {
    db.prepare(
      `UPDATE daily_queue_snapshots
       SET eligible_count = ?, eligible_contact_ids = ?, updated_at_utc = ?
       WHERE local_date = ?`,
    ).run(ids.length, JSON.stringify(ids), now, date);
  } else {
    db.prepare(
      `INSERT INTO daily_queue_snapshots (local_date, eligible_count, eligible_contact_ids, created_at_utc, updated_at_utc)
       VALUES (?, ?, ?, ?, ?)`,
    ).run(date, ids.length, JSON.stringify(ids), now, now);
  }

  return ids;
}

// ---------------------------------------------------------------------------
// Enriched Contact Query Helper
// ---------------------------------------------------------------------------
interface RawContactSummaryRow {
  id: number;
  sort_order: number;
  full_name: string;
  business_name: string | null;
  mobile: string;
  secondary_phone: string | null;
  specialty: string;
  address: string | null;
  region: string | null;
  vehicle_specialties: string | null;
  general_notes: string | null;
  is_active: number;
  created_by: number | null;
  created_at: string;
  updated_at: string;
  deactivated_at: string | null;
  deactivation_reason: string | null;
  total_calls: number;
  last_call_status: CallStatus | null;
  last_call_at_utc: string | null;
  last_call_date: string | null;
  last_call_notes: string | null;
  next_follow_up_at: string | null;
  today_call_status: CallStatus | null;
  today_call_at_utc: string | null;
  today_call_id: number | null;
}

function mapRawContact(row: RawContactSummaryRow): ContactRecord {
  return {
    id: row.id,
    sort_order: row.sort_order,
    full_name: row.full_name,
    business_name: row.business_name,
    mobile: row.mobile,
    secondary_phone: row.secondary_phone,
    specialty: row.specialty,
    address: row.address,
    region: row.region,
    vehicle_specialties: row.vehicle_specialties,
    general_notes: row.general_notes,
    is_active: row.is_active === 1,
    created_by: row.created_by,
    created_at: row.created_at,
    updated_at: row.updated_at,
    deactivated_at: row.deactivated_at,
    deactivation_reason: row.deactivation_reason,
    total_calls: Number(row.total_calls || 0),
    last_call_status: row.last_call_status ?? null,
    last_call_at_utc: row.last_call_at_utc ?? null,
    last_call_date: row.last_call_date ?? null,
    last_call_notes: row.last_call_notes ?? null,
    next_follow_up_at: row.next_follow_up_at ?? null,
    today_call_status: row.today_call_status ?? null,
    today_call_at_utc: row.today_call_at_utc ?? null,
    today_call_id: row.today_call_id ?? null,
  };
}

const CONTACT_SUMMARY_SELECT = `
  SELECT
    c.*,
    (SELECT COUNT(*) FROM call_logs cl WHERE cl.contact_id = c.id) AS total_calls,
    (SELECT cl.call_status FROM call_logs cl WHERE cl.contact_id = c.id ORDER BY cl.logged_at_utc DESC, cl.id DESC LIMIT 1) AS last_call_status,
    (SELECT cl.logged_at_utc FROM call_logs cl WHERE cl.contact_id = c.id ORDER BY cl.logged_at_utc DESC, cl.id DESC LIMIT 1) AS last_call_at_utc,
    (SELECT cl.local_call_date FROM call_logs cl WHERE cl.contact_id = c.id ORDER BY cl.logged_at_utc DESC, cl.id DESC LIMIT 1) AS last_call_date,
    (SELECT cl.notes FROM call_logs cl WHERE cl.contact_id = c.id ORDER BY cl.logged_at_utc DESC, cl.id DESC LIMIT 1) AS last_call_notes,
    (SELECT cl.follow_up_at FROM call_logs cl WHERE cl.contact_id = c.id AND cl.follow_up_at IS NOT NULL ORDER BY cl.logged_at_utc DESC, cl.id DESC LIMIT 1) AS next_follow_up_at,
    (SELECT cl.call_status FROM call_logs cl WHERE cl.contact_id = c.id AND cl.local_call_date = ? LIMIT 1) AS today_call_status,
    (SELECT cl.logged_at_utc FROM call_logs cl WHERE cl.contact_id = c.id AND cl.local_call_date = ? LIMIT 1) AS today_call_at_utc,
    (SELECT cl.id FROM call_logs cl WHERE cl.contact_id = c.id AND cl.local_call_date = ? LIMIT 1) AS today_call_id
  FROM contacts c
`;

export function getContactById(db: Database.Database, contactId: number): ContactRecord | null {
  const today = getTehranDateString();
  const row = db
    .prepare(`${CONTACT_SUMMARY_SELECT} WHERE c.id = ?`)
    .get(today, today, today, contactId) as RawContactSummaryRow | undefined;
  return row ? mapRawContact(row) : null;
}

// ---------------------------------------------------------------------------
// Daily Queue Service (Core Business Logic §17, §18, §20)
// ---------------------------------------------------------------------------
export function getDailyQueue(db: Database.Database): DailyQueueResponse {
  const now = new Date();
  const today = getTehranDateString(now);
  syncTodaySnapshot(db, today);

  const activeRows = db
    .prepare(`${CONTACT_SUMMARY_SELECT} WHERE c.is_active = 1 ORDER BY c.sort_order ASC, c.id ASC`)
    .all(today, today, today) as RawContactSummaryRow[];

  const allActive = activeRows.map(mapRawContact);
  const pending = allActive.filter((c) => !c.today_call_status);
  const completed = allActive.filter((c) => Boolean(c.today_call_status));
  const followUpNeeded = allActive.filter((c) => c.last_call_status === 'follow_up');

  // Outcome counts for today across all calls made today
  const todayStatusRows = db
    .prepare(
      `SELECT call_status, COUNT(*) AS cnt
       FROM call_logs
       WHERE local_call_date = ?
       GROUP BY call_status`,
    )
    .all(today) as Array<{ call_status: CallStatus; cnt: number }>;

  const outcomeCounts: Record<CallStatus, number> = {
    no_answer: 0,
    interested: 0,
    follow_up: 0,
    not_interested: 0,
    purchased: 0,
  };
  for (const r of todayStatusRows) {
    outcomeCounts[r.call_status] = r.cnt;
  }

  const eligibleTotal = allActive.length;
  const completedToday = completed.length;
  const remainingToday = pending.length;
  const progressPercent = safePercent(completedToday, eligibleTotal);

  return {
    server_date: today,
    server_jalali_date: formatIsoDateToJalali(today),
    server_jalali_weekday: getPersianWeekday(today),
    server_time_tehran: getTehranTimeString(now),
    stats: {
      eligible_total: eligibleTotal,
      completed_today: completedToday,
      remaining_today: remainingToday,
      progress_percent: progressPercent,
      outcome_counts: outcomeCounts,
    },
    pending,
    completed,
    all_active: allActive,
    follow_up_needed: followUpNeeded,
  };
}

// ---------------------------------------------------------------------------
// 3-Layer Idempotent Call Recording (§15, §16, §18, §19)
// ---------------------------------------------------------------------------
export function recordCall(
  db: Database.Database,
  params: {
    userId: number;
    userName: string;
    contactId: number;
    callStatus: CallStatus;
    notes: string | null;
    followUpAt: string | null;
    clientQueueDate: string | null;
    idempotencyKey: string;
    requestId: string;
    ipAddress: string;
  },
): { status: number; body: Record<string, unknown> } {
  const serverToday = getTehranDateString();
  const payloadHash = sha256Hex(
    JSON.stringify({
      contactId: params.contactId,
      callStatus: params.callStatus,
      notes: params.notes,
      followUpAt: params.followUpAt,
      clientQueueDate: params.clientQueueDate,
    }),
  );

  // Layer 2: Check existing idempotency key FIRST (handles network retries safely)
  const existingIdemp = db
    .prepare(
      `SELECT request_hash, response_status, response_body
       FROM idempotency_requests
       WHERE idempotency_key = ?`,
    )
    .get(params.idempotencyKey) as
    | { request_hash: string; response_status: number; response_body: string }
    | undefined;

  if (existingIdemp) {
    if (existingIdemp.request_hash !== payloadHash) {
      return {
        status: 409,
        body: {
          error: 'شناسه درخواست تکراری با محتوای متفاوت ارسال شده است.',
          code: 'IDEMPOTENCY_CONFLICT',
        },
      };
    }
    try {
      return {
        status: existingIdemp.response_status,
        body: { ...JSON.parse(existingIdemp.response_body), idempotent_replay: true },
      };
    } catch {
      return {
        status: existingIdemp.response_status,
        body: { ok: true, idempotent_replay: true },
      };
    }
  }

  // Midnight Day-Rollover Guard (§18)
  if (params.clientQueueDate && params.clientQueueDate !== serverToday) {
    return {
      status: 409,
      body: {
        error:
          'روز عملیاتی جدید آغاز شده است (ساعت ۰۰:۰۰ به وقت ایران). توضیحات شما حفظ شد؛ لطفاً صف جدید را بررسی کرده و در صورت تمایل مجدداً ثبت کنید.',
        code: 'DAY_CHANGED',
        server_date: serverToday,
        server_jalali_date: formatIsoDateToJalali(serverToday),
      },
    };
  }

  // Layer 3: Transactional Database Insert with UNIQUE(contact_id, local_call_date)
  const tx = db.transaction(() => {
    const contact = db
      .prepare('SELECT id, full_name, is_active FROM contacts WHERE id = ?')
      .get(params.contactId) as { id: number; full_name: string; is_active: number } | undefined;

    if (!contact) {
      return {
        status: 404,
        body: { error: 'مخاطب مورد نظر یافت نشد.', code: 'CONTACT_NOT_FOUND' },
      };
    }

    if (contact.is_active !== 1) {
      return {
        status: 400,
        body: {
          error: 'این مخاطب غیرفعال شده و امکان ثبت تماس روزانه برای او وجود ندارد.',
          code: 'CONTACT_INACTIVE',
        },
      };
    }

    const existingTodayCall = db
      .prepare(
        `SELECT id, call_status, logged_at_utc FROM call_logs
         WHERE contact_id = ? AND local_call_date = ?`,
      )
      .get(params.contactId, serverToday) as
      | { id: number; call_status: CallStatus; logged_at_utc: string }
      | undefined;

    if (existingTodayCall) {
      return {
        status: 409,
        body: {
          error: 'نتیجه تماس این مخاطب برای امروز قبلاً ثبت شده است.',
          code: 'ALREADY_CALLED_TODAY',
          existing_call: existingTodayCall,
        },
      };
    }

    const nowUtc = new Date().toISOString();
    const effectiveFollowUp = params.callStatus === 'follow_up' ? params.followUpAt : null;

    const info = db
      .prepare(
        `INSERT INTO call_logs (
           contact_id, user_id, call_status, notes, logged_at_utc, local_call_date, follow_up_at, request_id
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        params.contactId,
        params.userId,
        params.callStatus,
        params.notes,
        nowUtc,
        serverToday,
        effectiveFollowUp,
        params.requestId,
      );

    syncTodaySnapshot(db, serverToday);

    const savedCall = {
      id: Number(info.lastInsertRowid),
      contact_id: params.contactId,
      user_id: params.userId,
      user_name: params.userName,
      call_status: params.callStatus,
      notes: params.notes,
      logged_at_utc: nowUtc,
      local_call_date: serverToday,
      follow_up_at: effectiveFollowUp,
      request_id: params.requestId,
    };

    const responseBody = {
      ok: true,
      call: savedCall,
      server_date: serverToday,
    };

    db.prepare(
      `INSERT INTO idempotency_requests (
         idempotency_key, user_id, endpoint, request_hash, response_status, response_body, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      params.idempotencyKey,
      params.userId,
      'POST /api/calls',
      payloadHash,
      201,
      JSON.stringify(responseBody),
      nowUtc,
    );

    return { status: 201, body: responseBody };
  });

  try {
    const result = tx();
    if (result.status === 201) {
      writeStructuredLog('INFO', 'call_logged', {
        request_id: params.requestId,
        user_id: params.userId,
        contact_id: params.contactId,
        endpoint: 'POST /api/calls',
        result: params.callStatus,
      });
    }
    return result;
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : '';
    if (message.includes('UNIQUE constraint failed: call_logs.contact_id, call_logs.local_call_date')) {
      return {
        status: 409,
        body: {
          error: 'نتیجه تماس این مخاطب هم‌زمان در تب یا دستگاه دیگری ثبت شده است.',
          code: 'ALREADY_CALLED_TODAY',
        },
      };
    }
    throw err;
  }
}

// ---------------------------------------------------------------------------
// Contacts Search & Pagination (§30)
// ---------------------------------------------------------------------------
export function listContacts(
  db: Database.Database,
  filters: {
    q?: string;
    specialty?: string;
    active?: 'all' | 'active' | 'inactive';
    last_status?: string;
    today_status?: 'all' | 'pending' | 'completed';
    follow_up?: 'all' | 'has_followup';
    page?: number;
    pageSize?: number;
  },
): {
  items: ContactRecord[];
  total: number;
  page: number;
  page_size: number;
  total_pages: number;
} {
  const today = getTehranDateString();
  const rows = db
    .prepare(`${CONTACT_SUMMARY_SELECT} ORDER BY c.sort_order ASC, c.id ASC`)
    .all(today, today, today) as RawContactSummaryRow[];

  let items = rows.map(mapRawContact);

  if (filters.q && filters.q.trim()) {
    const needle = filters.q.trim().toLowerCase();
    items = items.filter((c) => {
      return (
        c.full_name.toLowerCase().includes(needle) ||
        c.mobile.includes(needle) ||
        (c.secondary_phone && c.secondary_phone.includes(needle)) ||
        (c.business_name && c.business_name.toLowerCase().includes(needle)) ||
        c.specialty.toLowerCase().includes(needle) ||
        (c.vehicle_specialties && c.vehicle_specialties.toLowerCase().includes(needle)) ||
        (c.region && c.region.toLowerCase().includes(needle))
      );
    });
  }

  if (filters.specialty && filters.specialty !== 'all') {
    items = items.filter((c) => c.specialty === filters.specialty);
  }

  if (filters.active === 'active') {
    items = items.filter((c) => c.is_active);
  } else if (filters.active === 'inactive') {
    items = items.filter((c) => !c.is_active);
  }

  if (filters.last_status && filters.last_status !== 'all') {
    if (filters.last_status === 'never_called') {
      items = items.filter((c) => !c.last_call_status);
    } else {
      items = items.filter((c) => c.last_call_status === filters.last_status);
    }
  }

  if (filters.today_status === 'pending') {
    items = items.filter((c) => c.is_active && !c.today_call_status);
  } else if (filters.today_status === 'completed') {
    items = items.filter((c) => Boolean(c.today_call_status));
  }

  if (filters.follow_up === 'has_followup') {
    items = items.filter((c) => c.last_call_status === 'follow_up' || Boolean(c.next_follow_up_at));
  }

  const total = items.length;
  const pageSize = Math.min(200, Math.max(10, Number(filters.pageSize) || 50));
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const page = Math.min(totalPages, Math.max(1, Number(filters.page) || 1));
  const start = (page - 1) * pageSize;

  return {
    items: items.slice(start, start + pageSize),
    total,
    page,
    page_size: pageSize,
    total_pages: totalPages,
  };
}

// ---------------------------------------------------------------------------
// Contact History Timeline with Admin Corrections (§25)
// ---------------------------------------------------------------------------
export function getContactHistory(db: Database.Database, contactId: number): CallLogRecord[] {
  const logs = db
    .prepare(
      `SELECT cl.*, u.full_name AS user_name
       FROM call_logs cl
       INNER JOIN users u ON u.id = cl.user_id
       WHERE cl.contact_id = ?
       ORDER BY cl.logged_at_utc DESC, cl.id DESC`,
    )
    .all(contactId) as Array<CallLogRecord>;

  if (logs.length === 0) return [];

  const logIds = logs.map((l) => l.id);
  const placeholders = logIds.map(() => '?').join(',');
  const corrections = db
    .prepare(
      `SELECT cc.*, u.full_name AS admin_name
       FROM call_log_corrections cc
       INNER JOIN users u ON u.id = cc.admin_user_id
       WHERE cc.call_log_id IN (${placeholders})
       ORDER BY cc.created_at DESC`,
    )
    .all(...logIds) as CallLogCorrection[];

  const corrByLog = new Map<number, CallLogCorrection[]>();
  for (const c of corrections) {
    const arr = corrByLog.get(c.call_log_id) || [];
    arr.push(c);
    corrByLog.set(c.call_log_id, arr);
  }

  return logs.map((l) => ({
    ...l,
    corrections: corrByLog.get(l.id) || [],
  }));
}

// ---------------------------------------------------------------------------
// Follow-Ups Management (§26)
// ---------------------------------------------------------------------------
export function getFollowUps(db: Database.Database): {
  today_date: string;
  counts: { today: number; overdue: number; upcoming: number; unscheduled: number };
  items: FollowUpItem[];
} {
  const today = getTehranDateString();

  // Contacts whose latest call has call_status = 'follow_up'
  const rows = db
    .prepare(
      `SELECT
         c.id AS contact_id,
         c.sort_order,
         c.full_name,
         c.business_name,
         c.mobile,
         c.specialty,
         c.is_active,
         cl.call_status AS last_call_status,
         cl.local_call_date AS last_call_date,
         cl.logged_at_utc AS last_call_at_utc,
         cl.notes AS last_notes,
         cl.follow_up_at,
         u.full_name AS user_name
       FROM contacts c
       INNER JOIN call_logs cl ON cl.id = (
         SELECT id FROM call_logs WHERE contact_id = c.id ORDER BY logged_at_utc DESC, id DESC LIMIT 1
       )
       INNER JOIN users u ON u.id = cl.user_id
       WHERE c.is_active = 1 AND cl.call_status = 'follow_up'
       ORDER BY
         CASE
           WHEN cl.follow_up_at IS NOT NULL AND cl.follow_up_at < ? THEN 1
           WHEN cl.follow_up_at = ? THEN 2
           WHEN cl.follow_up_at IS NOT NULL AND cl.follow_up_at > ? THEN 3
           ELSE 4
         END,
         cl.follow_up_at ASC,
         c.sort_order ASC`,
    )
    .all(today, today, today) as Array<{
    contact_id: number;
    sort_order: number;
    full_name: string;
    business_name: string | null;
    mobile: string;
    specialty: string;
    is_active: number;
    last_call_status: CallStatus;
    last_call_date: string;
    last_call_at_utc: string;
    last_notes: string | null;
    follow_up_at: string | null;
    user_name: string;
  }>;

  const counts = { today: 0, overdue: 0, upcoming: 0, unscheduled: 0 };

  const items: FollowUpItem[] = rows.map((r) => {
    let bucket: FollowUpItem['bucket'] = 'unscheduled';
    if (r.follow_up_at) {
      if (r.follow_up_at < today) bucket = 'overdue';
      else if (r.follow_up_at === today) bucket = 'today';
      else bucket = 'upcoming';
    }
    counts[bucket]++;
    return {
      contact_id: r.contact_id,
      sort_order: r.sort_order,
      full_name: r.full_name,
      business_name: r.business_name,
      mobile: r.mobile,
      specialty: r.specialty,
      is_active: r.is_active === 1,
      follow_up_at: r.follow_up_at,
      follow_up_jalali: r.follow_up_at ? formatIsoDateToJalali(r.follow_up_at) : null,
      last_call_status: r.last_call_status,
      last_call_date: r.last_call_date,
      last_call_at_utc: r.last_call_at_utc,
      last_notes: r.last_notes,
      user_name: r.user_name,
      bucket,
    };
  });

  return { today_date: today, counts, items };
}

// ---------------------------------------------------------------------------
// Admin Dashboard Analytics (§27)
// ---------------------------------------------------------------------------
export function getDashboardAnalytics(
  db: Database.Database,
  preset: DateRangePreset = 'today',
  customFrom?: string,
  customTo?: string,
): DashboardData {
  const today = getTehranDateString();
  syncTodaySnapshot(db, today);

  const earliestRow = db
    .prepare('SELECT MIN(local_call_date) AS d FROM call_logs')
    .get() as { d: string | null };

  const range = resolveTehranDateRange(preset, customFrom, customTo, earliestRow.d ?? today);

  const contactCounts = db
    .prepare(
      `SELECT
         COUNT(*) AS total,
         SUM(CASE WHEN is_active = 1 THEN 1 ELSE 0 END) AS active,
         SUM(CASE WHEN is_active = 0 THEN 1 ELSE 0 END) AS inactive
       FROM contacts`,
    )
    .get() as { total: number; active: number; inactive: number };

  const todayCompletedRow = db
    .prepare(
      `SELECT COUNT(DISTINCT cl.contact_id) AS cnt
       FROM call_logs cl
       INNER JOIN contacts c ON c.id = cl.contact_id
       WHERE cl.local_call_date = ? AND c.is_active = 1`,
    )
    .get(today) as { cnt: number };

  const todayEligible = contactCounts.active || 0;
  const todayCompleted = todayCompletedRow.cnt || 0;
  const todayRemaining = Math.max(0, todayEligible - todayCompleted);

  // Period call breakdown
  const periodCalls = db
    .prepare(
      `SELECT
         COUNT(*) AS total_calls,
         SUM(CASE WHEN call_status = 'no_answer' THEN 1 ELSE 0 END) AS no_answer,
         SUM(CASE WHEN call_status != 'no_answer' THEN 1 ELSE 0 END) AS answered,
         SUM(CASE WHEN call_status = 'interested' THEN 1 ELSE 0 END) AS interested,
         SUM(CASE WHEN call_status = 'follow_up' THEN 1 ELSE 0 END) AS follow_up,
         SUM(CASE WHEN call_status = 'not_interested' THEN 1 ELSE 0 END) AS not_interested,
         SUM(CASE WHEN call_status = 'purchased' THEN 1 ELSE 0 END) AS purchased
       FROM call_logs
       WHERE local_call_date BETWEEN ? AND ?`,
    )
    .get(range.from, range.to) as {
    total_calls: number;
    no_answer: number | null;
    answered: number | null;
    interested: number | null;
    follow_up: number | null;
    not_interested: number | null;
    purchased: number | null;
  };

  // New contacts added in range (using Tehran local date of created_at)
  const allContactDates = db
    .prepare('SELECT created_at FROM contacts')
    .all() as Array<{ created_at: string }>;
  const newContactsByDate = new Map<string, number>();
  let periodNewContacts = 0;
  for (const row of allContactDates) {
    const localDate = getTehranDateString(new Date(row.created_at));
    if (localDate >= range.from && localDate <= range.to) {
      periodNewContacts++;
      newContactsByDate.set(localDate, (newContactsByDate.get(localDate) || 0) + 1);
    }
  }

  // Overdue follow-ups
  const followUps = getFollowUps(db);

  // Daily trend chart data
  const dates = enumerateIsoDates(range.from, range.to, 62);
  const dailyRows = db
    .prepare(
      `SELECT
         local_call_date,
         COUNT(*) AS total_calls,
         SUM(CASE WHEN call_status != 'no_answer' THEN 1 ELSE 0 END) AS answered,
         SUM(CASE WHEN call_status = 'no_answer' THEN 1 ELSE 0 END) AS no_answer,
         SUM(CASE WHEN call_status = 'purchased' THEN 1 ELSE 0 END) AS purchased,
         SUM(CASE WHEN call_status = 'interested' THEN 1 ELSE 0 END) AS interested
       FROM call_logs
       WHERE local_call_date BETWEEN ? AND ?
       GROUP BY local_call_date`,
    )
    .all(range.from, range.to) as Array<{
    local_call_date: string;
    total_calls: number;
    answered: number;
    no_answer: number;
    purchased: number;
    interested: number;
  }>;

  const dailyMap = new Map(dailyRows.map((r) => [r.local_call_date, r]));

  const snapshotRows = db
    .prepare(
      `SELECT local_date, eligible_count FROM daily_queue_snapshots WHERE local_date BETWEEN ? AND ?`,
    )
    .all(range.from, range.to) as Array<{ local_date: string; eligible_count: number }>;
  const snapshotMap = new Map(snapshotRows.map((s) => [s.local_date, s.eligible_count]));

  const dailyTrend = dates.map((d) => {
    const row = dailyMap.get(d);
    const total = row ? row.total_calls : 0;
    const answered = row ? row.answered : 0;
    const noAnswer = row ? row.no_answer : 0;
    const purchased = row ? row.purchased : 0;
    const interested = row ? row.interested : 0;
    const eligible = snapshotMap.get(d) ?? (d === today ? todayEligible : 0);
    return {
      date: d,
      jalali_short: formatIsoDateToJalaliShort(d),
      total_calls: total,
      answered,
      no_answer: noAnswer,
      purchased,
      interested,
      eligible_count: eligible,
      progress_percent: safePercent(total, eligible),
      answer_rate: safePercent(answered, total),
      new_contacts: newContactsByDate.get(d) || 0,
    };
  });

  const outcomeCountsMap: Record<CallStatus, number> = {
    no_answer: periodCalls.no_answer || 0,
    interested: periodCalls.interested || 0,
    follow_up: periodCalls.follow_up || 0,
    not_interested: periodCalls.not_interested || 0,
    purchased: periodCalls.purchased || 0,
  };

  const outcomeDistribution = CALL_STATUS_LIST.map((meta) => ({
    status: meta.value,
    label: meta.label,
    count: outcomeCountsMap[meta.value],
    color: meta.color,
  }));

  const specialtyBreakdown = db
    .prepare(
      `SELECT specialty, COUNT(*) AS count
       FROM contacts
       WHERE is_active = 1
       GROUP BY specialty
       ORDER BY count DESC`,
    )
    .all() as Array<{ specialty: string; count: number }>;

  const totalPeriodCalls = periodCalls.total_calls || 0;
  const answeredPeriod = periodCalls.answered || 0;
  const interestedPeriod = periodCalls.interested || 0;
  const purchasedPeriod = periodCalls.purchased || 0;

  return {
    range: {
      preset,
      from: range.from,
      to: range.to,
      from_jalali: formatIsoDateToJalali(range.from),
      to_jalali: formatIsoDateToJalali(range.to),
    },
    today_date: today,
    today_jalali: formatIsoDateToJalali(today),
    kpis: {
      total_contacts: contactCounts.total || 0,
      active_contacts: contactCounts.active || 0,
      inactive_contacts: contactCounts.inactive || 0,
      today_eligible: todayEligible,
      today_completed: todayCompleted,
      today_remaining: todayRemaining,
      today_progress_percent: safePercent(todayCompleted, todayEligible),
      period_total_calls: totalPeriodCalls,
      period_no_answer: periodCalls.no_answer || 0,
      period_answered: answeredPeriod,
      period_interested: interestedPeriod,
      period_follow_up: periodCalls.follow_up || 0,
      period_not_interested: periodCalls.not_interested || 0,
      period_purchased: purchasedPeriod,
      period_new_contacts: periodNewContacts,
      overdue_follow_ups: followUps.counts.overdue,
      answer_rate: safePercent(answeredPeriod, totalPeriodCalls),
      interest_rate: safePercent(interestedPeriod, answeredPeriod),
      purchase_rate: safePercent(purchasedPeriod, totalPeriodCalls),
    },
    charts: {
      daily_trend: dailyTrend,
      outcome_distribution: outcomeDistribution,
      specialty_breakdown: specialtyBreakdown,
    },
  };
}

// ---------------------------------------------------------------------------
// Agent Performance Report (§28 — exact formulas & aggregate numerators/denominators)
// ---------------------------------------------------------------------------
export function getPerformanceReport(
  db: Database.Database,
  from: string,
  to: string,
  onlyUserId?: number,
): {
  from: string;
  to: string;
  from_jalali: string;
  to_jalali: string;
  agents: AgentPerformanceRow[];
  daily_breakdown: Array<{
    date: string;
    jalali_date: string;
    eligible_count: number;
    completed_count: number;
    remaining_count: number;
    no_answer: number;
    answered: number;
    interested: number;
    follow_up: number;
    not_interested: number;
    purchased: number;
    first_call_utc: string | null;
    last_call_utc: string | null;
    completion_rate: number;
    answer_rate: number;
    interest_rate: number;
    purchase_rate: number;
  }>;
} {
  const today = getTehranDateString();
  syncTodaySnapshot(db, today);

  const userRows = (
    onlyUserId
      ? db.prepare('SELECT id, full_name, username FROM users WHERE id = ?').all(onlyUserId)
      : db.prepare('SELECT id, full_name, username FROM users ORDER BY role DESC, id ASC').all()
  ) as Array<{ id: number; full_name: string; username: string }>;

  // Sum of eligible queue across days in range that have snapshots
  const snapshots = db
    .prepare(
      `SELECT local_date, eligible_count FROM daily_queue_snapshots WHERE local_date BETWEEN ? AND ? ORDER BY local_date DESC`,
    )
    .all(from, to) as Array<{ local_date: string; eligible_count: number }>;

  const snapshotMap = new Map(snapshots.map((s) => [s.local_date, s.eligible_count]));
  const totalEligibleInRange = snapshots.reduce((sum, s) => sum + s.eligible_count, 0);

  // Count contacts created by each user in range
  const allContactsCreated = db
    .prepare('SELECT created_by, created_at FROM contacts WHERE created_by IS NOT NULL')
    .all() as Array<{ created_by: number; created_at: string }>;

  const createdByUser = new Map<number, number>();
  for (const c of allContactsCreated) {
    const localDate = getTehranDateString(new Date(c.created_at));
    if (localDate >= from && localDate <= to) {
      createdByUser.set(c.created_by, (createdByUser.get(c.created_by) || 0) + 1);
    }
  }

  const agents: AgentPerformanceRow[] = userRows.map((u) => {
    const agg = db
      .prepare(
        `SELECT
           COUNT(*) AS completed_count,
           COUNT(DISTINCT local_call_date) AS active_days,
           SUM(CASE WHEN call_status = 'no_answer' THEN 1 ELSE 0 END) AS no_answer,
           SUM(CASE WHEN call_status != 'no_answer' THEN 1 ELSE 0 END) AS answered,
           SUM(CASE WHEN call_status = 'interested' THEN 1 ELSE 0 END) AS interested,
           SUM(CASE WHEN call_status = 'follow_up' THEN 1 ELSE 0 END) AS follow_up,
           SUM(CASE WHEN call_status = 'not_interested' THEN 1 ELSE 0 END) AS not_interested,
           SUM(CASE WHEN call_status = 'purchased' THEN 1 ELSE 0 END) AS purchased,
           MIN(logged_at_utc) AS first_call_utc,
           MAX(logged_at_utc) AS last_call_utc
         FROM call_logs
         WHERE user_id = ? AND local_call_date BETWEEN ? AND ?`,
      )
      .get(u.id, from, to) as {
      completed_count: number;
      active_days: number;
      no_answer: number | null;
      answered: number | null;
      interested: number | null;
      follow_up: number | null;
      not_interested: number | null;
      purchased: number | null;
      first_call_utc: string | null;
      last_call_utc: string | null;
    };

    const completed = agg.completed_count || 0;
    const answered = agg.answered || 0;
    const interested = agg.interested || 0;
    const purchased = agg.purchased || 0;
    const eligibleSum = totalEligibleInRange;

    return {
      user_id: u.id,
      full_name: u.full_name,
      username: u.username,
      days_covered: snapshots.length || agg.active_days || 0,
      eligible_sum: eligibleSum,
      completed_count: completed,
      remaining_count: Math.max(0, eligibleSum - completed),
      no_answer: agg.no_answer || 0,
      answered,
      interested,
      follow_up: agg.follow_up || 0,
      not_interested: agg.not_interested || 0,
      purchased,
      new_contacts: createdByUser.get(u.id) || 0,
      first_call_utc: agg.first_call_utc,
      last_call_utc: agg.last_call_utc,
      completion_rate: safePercent(completed, eligibleSum),
      answer_rate: safePercent(answered, completed),
      interest_rate: safePercent(interested, answered),
      purchase_rate: safePercent(purchased, completed),
    };
  });

  // Daily breakdown rows
  const dayParams: unknown[] = [from, to];
  const userClause = onlyUserId ? 'AND user_id = ?' : '';
  if (onlyUserId) dayParams.push(onlyUserId);

  const dayRows = db
    .prepare(
      `SELECT
         local_call_date,
         COUNT(*) AS completed_count,
         SUM(CASE WHEN call_status = 'no_answer' THEN 1 ELSE 0 END) AS no_answer,
         SUM(CASE WHEN call_status != 'no_answer' THEN 1 ELSE 0 END) AS answered,
         SUM(CASE WHEN call_status = 'interested' THEN 1 ELSE 0 END) AS interested,
         SUM(CASE WHEN call_status = 'follow_up' THEN 1 ELSE 0 END) AS follow_up,
         SUM(CASE WHEN call_status = 'not_interested' THEN 1 ELSE 0 END) AS not_interested,
         SUM(CASE WHEN call_status = 'purchased' THEN 1 ELSE 0 END) AS purchased,
         MIN(logged_at_utc) AS first_call_utc,
         MAX(logged_at_utc) AS last_call_utc
       FROM call_logs
       WHERE local_call_date BETWEEN ? AND ? ${userClause}
       GROUP BY local_call_date
       ORDER BY local_call_date DESC`,
    )
    .all(...dayParams) as Array<{
    local_call_date: string;
    completed_count: number;
    no_answer: number;
    answered: number;
    interested: number;
    follow_up: number;
    not_interested: number;
    purchased: number;
    first_call_utc: string | null;
    last_call_utc: string | null;
  }>;

  const dayMap = new Map(dayRows.map((d) => [d.local_call_date, d]));
  const allDates = Array.from(new Set([...snapshotMap.keys(), ...dayMap.keys()])).sort((a, b) =>
    b.localeCompare(a),
  );

  const dailyBreakdown = allDates.map((date) => {
    const r = dayMap.get(date);
    const eligible = snapshotMap.get(date) ?? (r ? r.completed_count : 0);
    const completed = r ? r.completed_count : 0;
    const answered = r ? r.answered : 0;
    const interested = r ? r.interested : 0;
    const purchased = r ? r.purchased : 0;

    return {
      date,
      jalali_date: formatIsoDateToJalali(date),
      eligible_count: eligible,
      completed_count: completed,
      remaining_count: Math.max(0, eligible - completed),
      no_answer: r ? r.no_answer : 0,
      answered,
      interested,
      follow_up: r ? r.follow_up : 0,
      not_interested: r ? r.not_interested : 0,
      purchased,
      first_call_utc: r ? r.first_call_utc : null,
      last_call_utc: r ? r.last_call_utc : null,
      completion_rate: safePercent(completed, eligible),
      answer_rate: safePercent(answered, completed),
      interest_rate: safePercent(interested, answered),
      purchase_rate: safePercent(purchased, completed),
    };
  });

  return {
    from,
    to,
    from_jalali: formatIsoDateToJalali(from),
    to_jalali: formatIsoDateToJalali(to),
    agents,
    daily_breakdown: dailyBreakdown,
  };
}

// ---------------------------------------------------------------------------
// Historical Daily & Missed Contacts Report (§29)
// ---------------------------------------------------------------------------
export function getDailyHistoricalReport(
  db: Database.Database,
  targetDate: string,
): DailyReportResponse {
  const today = getTehranDateString();
  if (targetDate === today) {
    syncTodaySnapshot(db, today);
  }

  const snapshot = db
    .prepare('SELECT eligible_count, eligible_contact_ids FROM daily_queue_snapshots WHERE local_date = ?')
    .get(targetDate) as { eligible_count: number; eligible_contact_ids: string } | undefined;

  let eligibleIds: number[] = [];
  if (snapshot) {
    try {
      eligibleIds = JSON.parse(snapshot.eligible_contact_ids) as number[];
    } catch {
      eligibleIds = [];
    }
  } else {
    // Reconstruct from contact_status_history for historical dates without snapshots
    const histRows = db
      .prepare(
        `SELECT h.contact_id, h.is_active
         FROM contact_status_history h
         INNER JOIN (
           SELECT contact_id, MAX(id) AS max_id
           FROM contact_status_history
           WHERE local_date <= ?
           GROUP BY contact_id
         ) latest ON latest.max_id = h.id
         WHERE h.is_active = 1`,
      )
      .all(targetDate) as Array<{ contact_id: number; is_active: number }>;
    eligibleIds = histRows.map((r) => r.contact_id);
  }

  const calledRows = db
    .prepare(
      `SELECT
         cl.contact_id,
         c.sort_order,
         c.full_name,
         c.mobile,
         c.specialty,
         cl.call_status,
         cl.notes,
         cl.logged_at_utc,
         u.full_name AS user_name,
         cl.follow_up_at
       FROM call_logs cl
       INNER JOIN contacts c ON c.id = cl.contact_id
       INNER JOIN users u ON u.id = cl.user_id
       WHERE cl.local_call_date = ?
       ORDER BY cl.logged_at_utc ASC`,
    )
    .all(targetDate) as DailyReportResponse['called_contacts'];

  const calledSet = new Set(calledRows.map((r) => r.contact_id));
  const missedIds = eligibleIds.filter((id) => !calledSet.has(id));

  let missedContacts: DailyReportResponse['missed_contacts'] = [];
  if (missedIds.length > 0) {
    const placeholders = missedIds.map(() => '?').join(',');
    missedContacts = db
      .prepare(
        `SELECT
           c.id AS contact_id,
           c.sort_order,
           c.full_name,
           c.mobile,
           c.specialty,
           c.business_name,
           (SELECT cl.call_status FROM call_logs cl WHERE cl.contact_id = c.id ORDER BY cl.logged_at_utc DESC LIMIT 1) AS last_call_status,
           (SELECT cl.local_call_date FROM call_logs cl WHERE cl.contact_id = c.id ORDER BY cl.logged_at_utc DESC LIMIT 1) AS last_call_date
         FROM contacts c
         WHERE c.id IN (${placeholders})
         ORDER BY c.sort_order ASC, c.id ASC`,
      )
      .all(...missedIds) as DailyReportResponse['missed_contacts'];
  }

  // Contacts created on targetDate (Tehran date)
  const allContactsCreated = db
    .prepare('SELECT created_at FROM contacts')
    .all() as Array<{ created_at: string }>;
  let newContactsCount = 0;
  for (const row of allContactsCreated) {
    if (getTehranDateString(new Date(row.created_at)) === targetDate) {
      newContactsCount++;
    }
  }

  const eligibleCount = Math.max(eligibleIds.length, calledRows.length);
  const completedCount = calledRows.length;

  return {
    date: targetDate,
    jalali_date: formatIsoDateToJalali(targetDate),
    eligible_count: eligibleCount,
    completed_count: completedCount,
    missed_count: missedContacts.length,
    progress_percent: safePercent(completedCount, eligibleCount),
    new_contacts_count: newContactsCount,
    called_contacts: calledRows,
    missed_contacts: missedContacts,
  };
}

// ---------------------------------------------------------------------------
// Backup & Controlled Restore Service (§42)
// ---------------------------------------------------------------------------
export function buildFullJsonSnapshot(db: Database.Database) {
  return {
    schema_version: '2.0.0',
    app_name: 'PartMan CRM',
    exported_at_utc: new Date().toISOString(),
    timezone: 'Asia/Tehran',
    tables: {
      users: db
        .prepare(
          'SELECT id, full_name, username, password_hash, role, is_active, created_at, updated_at FROM users ORDER BY id ASC',
        )
        .all(),
      contacts: db.prepare('SELECT * FROM contacts ORDER BY sort_order ASC, id ASC').all(),
      call_logs: db.prepare('SELECT * FROM call_logs ORDER BY id ASC').all(),
      call_log_corrections: db.prepare('SELECT * FROM call_log_corrections ORDER BY id ASC').all(),
      contact_status_history: db.prepare('SELECT * FROM contact_status_history ORDER BY id ASC').all(),
      daily_queue_snapshots: db.prepare('SELECT * FROM daily_queue_snapshots ORDER BY local_date ASC').all(),
      settings: db.prepare('SELECT * FROM settings ORDER BY key ASC').all(),
    },
  };
}

export async function createManualBackup(
  db: Database.Database,
  actor: { id: number; full_name: string },
  ipAddress: string,
): Promise<{ sqliteFile: BackupEntry; jsonFile: BackupEntry }> {
  const { backupDir } = resolveStoragePaths();
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const sqliteName = `partman-backup-${stamp}.sqlite`;
  const jsonName = `partman-snapshot-${stamp}.json`;

  const sqliteFullPath = path.join(backupDir, sqliteName);
  const jsonFullPath = path.join(backupDir, jsonName);

  // SQLite native online backup API (safe under WAL & active readers)
  await db.backup(sqliteFullPath);

  // Also save structured JSON snapshot for portable migration/restore
  const snapshot = buildFullJsonSnapshot(db);
  fs.writeFileSync(jsonFullPath, JSON.stringify(snapshot, null, 2), { encoding: 'utf8', mode: 0o640 });

  const now = new Date().toISOString();
  setSetting(db, 'last_backup_at', now);
  setSetting(db, 'last_backup_status', 'success');

  pruneExpiredBackups(db);

  writeAuditLog(db, {
    actorUserId: actor.id,
    actorName: actor.full_name,
    action: 'backup_created',
    entityType: 'backup',
    entityId: sqliteName,
    result: 'success',
    details: `تهیه نسخه پشتیبان SQLite و JSON با موفقیت انجام شد`,
    ipAddress,
  });

  const sqliteStat = fs.statSync(sqliteFullPath);
  const jsonStat = fs.statSync(jsonFullPath);

  return {
    sqliteFile: {
      filename: sqliteName,
      size_bytes: sqliteStat.size,
      created_at: sqliteStat.mtime.toISOString(),
      type: 'sqlite',
    },
    jsonFile: {
      filename: jsonName,
      size_bytes: jsonStat.size,
      created_at: jsonStat.mtime.toISOString(),
      type: 'json',
    },
  };
}

export function listBackups(): BackupEntry[] {
  const { backupDir } = resolveStoragePaths();
  if (!fs.existsSync(backupDir)) return [];

  const entries = fs.readdirSync(backupDir);
  const out: BackupEntry[] = [];

  for (const name of entries) {
    if (!name.endsWith('.sqlite') && !name.endsWith('.json')) continue;
    const fullPath = path.join(backupDir, name);
    const stat = fs.statSync(fullPath);
    if (!stat.isFile()) continue;
    out.push({
      filename: name,
      size_bytes: stat.size,
      created_at: stat.mtime.toISOString(),
      type: name.endsWith('.sqlite') ? 'sqlite' : 'json',
    });
  }

  return out.sort((a, b) => b.created_at.localeCompare(a.created_at));
}

export function pruneExpiredBackups(db: Database.Database): number {
  const retentionDays = Math.max(1, Number(getSetting(db, 'backup_retention_days', '30')) || 30);
  const cutoffMs = Date.now() - retentionDays * 24 * 60 * 60 * 1000;
  const { backupDir } = resolveStoragePaths();
  if (!fs.existsSync(backupDir)) return 0;

  let removed = 0;
  for (const name of fs.readdirSync(backupDir)) {
    if (!name.startsWith('partman-') || (!name.endsWith('.sqlite') && !name.endsWith('.json'))) {
      continue;
    }
    const fullPath = path.join(backupDir, name);
    const stat = fs.statSync(fullPath);
    if (stat.isFile() && stat.mtimeMs < cutoffMs) {
      fs.unlinkSync(fullPath);
      removed++;
    }
  }
  return removed;
}

export async function restoreFromJsonSnapshot(
  db: Database.Database,
  payload: unknown,
  actor: { id: number; full_name: string },
  ipAddress: string,
): Promise<{ contacts_restored: number; calls_restored: number; safety_backup: string }> {
  if (!payload || typeof payload !== 'object') {
    throw new Error('ساختار فایل بکاپ نامعتبر است.');
  }
  const obj = payload as Record<string, unknown>;
  if (obj.schema_version !== '2.0.0' || !obj.tables || typeof obj.tables !== 'object') {
    throw new Error('نسخه یا ساختار فایل بکاپ با PartMan CRM V2.0 سازگار نیست.');
  }

  const tables = obj.tables as Record<string, unknown>;
  if (!Array.isArray(tables.contacts) || !Array.isArray(tables.call_logs)) {
    throw new Error('جداول اصلی مخاطبان یا تماس‌ها در فایل بکاپ یافت نشد.');
  }

  // Step 4 (§42): Automatic pre-restore safety backup before touching current data
  const preBackup = await createManualBackup(db, actor, ipAddress);

  const tx = db.transaction(() => {
    db.pragma('foreign_keys = OFF');
    try {
      db.exec(`
        DELETE FROM call_log_corrections;
        DELETE FROM call_logs;
        DELETE FROM contact_status_history;
        DELETE FROM daily_queue_snapshots;
        DELETE FROM idempotency_requests;
        DELETE FROM contacts;
      `);

      const insertContact = db.prepare(`
        INSERT INTO contacts (
          id, sort_order, full_name, business_name, mobile, secondary_phone,
          specialty, address, region, vehicle_specialties, general_notes,
          is_active, created_by, created_at, updated_at, deactivated_at, deactivation_reason
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);

      for (const c of tables.contacts as Array<Record<string, unknown>>) {
        insertContact.run(
          c.id,
          c.sort_order,
          c.full_name,
          c.business_name ?? null,
          c.mobile,
          c.secondary_phone ?? null,
          c.specialty ?? 'تعیین نشده',
          c.address ?? null,
          c.region ?? null,
          c.vehicle_specialties ?? null,
          c.general_notes ?? null,
          c.is_active ?? 1,
          c.created_by ?? null,
          c.created_at ?? new Date().toISOString(),
          c.updated_at ?? new Date().toISOString(),
          c.deactivated_at ?? null,
          c.deactivation_reason ?? null,
        );
      }

      const insertCall = db.prepare(`
        INSERT INTO call_logs (
          id, contact_id, user_id, call_status, notes, logged_at_utc, local_call_date, follow_up_at, request_id
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);

      for (const l of tables.call_logs as Array<Record<string, unknown>>) {
        insertCall.run(
          l.id,
          l.contact_id,
          l.user_id,
          l.call_status,
          l.notes ?? null,
          l.logged_at_utc,
          l.local_call_date,
          l.follow_up_at ?? null,
          l.request_id ?? 'restored',
        );
      }

      if (Array.isArray(tables.call_log_corrections)) {
        const insertCorr = db.prepare(`
          INSERT INTO call_log_corrections (
            id, call_log_id, admin_user_id, previous_status, corrected_status,
            previous_notes, corrected_notes, reason, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        `);
        for (const r of tables.call_log_corrections as Array<Record<string, unknown>>) {
          insertCorr.run(
            r.id,
            r.call_log_id,
            r.admin_user_id,
            r.previous_status,
            r.corrected_status,
            r.previous_notes ?? null,
            r.corrected_notes ?? null,
            r.reason,
            r.created_at,
          );
        }
      }

      if (Array.isArray(tables.contact_status_history)) {
        const insertHist = db.prepare(`
          INSERT INTO contact_status_history (
            id, contact_id, is_active, reason, changed_by, local_date, changed_at_utc
          ) VALUES (?, ?, ?, ?, ?, ?, ?)
        `);
        for (const h of tables.contact_status_history as Array<Record<string, unknown>>) {
          insertHist.run(
            h.id,
            h.contact_id,
            h.is_active,
            h.reason ?? null,
            h.changed_by ?? null,
            h.local_date,
            h.changed_at_utc,
          );
        }
      }

      if (Array.isArray(tables.daily_queue_snapshots)) {
        const insertSnap = db.prepare(`
          INSERT INTO daily_queue_snapshots (
            local_date, eligible_count, eligible_contact_ids, created_at_utc, updated_at_utc
          ) VALUES (?, ?, ?, ?, ?)
        `);
        for (const s of tables.daily_queue_snapshots as Array<Record<string, unknown>>) {
          insertSnap.run(
            s.local_date,
            s.eligible_count,
            s.eligible_contact_ids,
            s.created_at_utc,
            s.updated_at_utc,
          );
        }
      }
    } finally {
      db.pragma('foreign_keys = ON');
    }
  });

  tx();

  // Verify integrity
  const integrity = db.pragma('integrity_check') as Array<{ integrity_check: string }>;
  if (!integrity[0] || integrity[0].integrity_check !== 'ok') {
    throw new Error('بررسی سلامت پایگاه داده پس از بازیابی ناموفق بود.');
  }

  writeAuditLog(db, {
    actorUserId: actor.id,
    actorName: actor.full_name,
    action: 'backup_restored',
    entityType: 'backup',
    entityId: preBackup.jsonFile.filename,
    result: 'success',
    details: `بازیابی ${(tables.contacts as unknown[]).length} مخاطب و ${(tables.call_logs as unknown[]).length} سابقه تماس انجام شد`,
    ipAddress,
  });

  return {
    contacts_restored: (tables.contacts as unknown[]).length,
    calls_restored: (tables.call_logs as unknown[]).length,
    safety_backup: preBackup.sqliteFile.filename,
  };
}
