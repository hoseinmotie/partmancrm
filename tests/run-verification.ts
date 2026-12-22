/**
 * Automated Verification Suite for PartMan CRM V2.0
 * Runs against an isolated temporary SQLite database in /tmp so the live app DB stays pristine.
 */
import assert from 'assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import Database from 'better-sqlite3';
import { runMigrations, getSetting, setSetting } from '../server/database.ts';
import { seedInitialContacts, INITIAL_CONTACT_COUNT } from '../server/seeder.ts';
import {
  buildUtf8BomCsv,
  checkLoginRateLimit,
  hashPassword,
  recordLoginAttempt,
  verifyPassword,
} from '../server/security.ts';
import {
  getDailyHistoricalReport,
  getDailyQueue,
  getDashboardAnalytics,
  getFollowUps,
  getPerformanceReport,
  recordCall,
} from '../server/services.ts';
import {
  normalizeIranMobile,
  validateCallLogInput,
  validateContactInput,
} from '../shared/validation.ts';
import { addDaysToIsoDate, formatIsoDateToJalali, getTehranDateString } from '../shared/jalali.ts';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'partman-test-'));
const dbFile = path.join(tmpDir, 'test.sqlite');
const db = new Database(dbFile);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

interface TestResult {
  name: string;
  passed: boolean;
  detail: string;
}

const results: TestResult[] = [];

function runTest(name: string, fn: () => void) {
  try {
    fn();
    results.push({ name, passed: true, detail: 'PASS' });
  } catch (err) {
    results.push({
      name,
      passed: false,
      detail: err instanceof Error ? err.message : String(err),
    });
  }
}

// 1. Migrations & Idempotent 29-Contact Seeder
runTest('Migrations create full schema and seed exactly 29 contacts idempotently', () => {
  runMigrations(db);
  const now = new Date().toISOString();
  const adminRes = db
    .prepare(
      `INSERT INTO users (full_name, username, password_hash, role, is_active, created_at, updated_at)
       VALUES (?, ?, ?, 'admin', 1, ?, ?)`,
    )
    .run('حسین مطیع', 'admin', hashPassword('TestAdmin123'), now, now);
  db.prepare(
    `INSERT INTO users (full_name, username, password_hash, role, is_active, created_at, updated_at)
     VALUES (?, ?, ?, 'sales_agent', 1, ?, ?)`,
  ).run('سجاد حسنی', 'sajjad', hashPassword('TestAgent123'), now, now);

  const firstSeed = seedInitialContacts(db, Number(adminRes.lastInsertRowid));
  assert.strictEqual(firstSeed.inserted, 29);
  assert.strictEqual(INITIAL_CONTACT_COUNT, 29);

  // Re-running seeder must NOT duplicate contacts
  const secondSeed = seedInitialContacts(db, Number(adminRes.lastInsertRowid));
  assert.strictEqual(secondSeed.inserted, 0);
  assert.strictEqual(secondSeed.alreadySeeded, true);

  const count = (db.prepare('SELECT COUNT(*) AS c FROM contacts').get() as { c: number }).c;
  assert.strictEqual(count, 29);

  // Verify exact order of first and last contact + preserved leading zero
  const first = db.prepare('SELECT sort_order, full_name, mobile, specialty FROM contacts WHERE sort_order = 1').get() as {
    sort_order: number;
    full_name: string;
    mobile: string;
    specialty: string;
  };
  assert.strictEqual(first.full_name, 'موحد');
  assert.strictEqual(first.mobile, '09152250574');
  assert.strictEqual(first.specialty, 'برق خودرو');

  const last = db.prepare('SELECT sort_order, full_name, mobile, specialty FROM contacts WHERE sort_order = 29').get() as {
    sort_order: number;
    full_name: string;
    mobile: string;
    specialty: string;
  };
  assert.strictEqual(last.full_name, 'خدمات خودرویی ۳');
  assert.strictEqual(last.mobile, '09158713549');
});

// 2. Password Hashing & Persistent Login Rate Limiting
runTest('scrypt password verification and 5-attempt login rate limiting', () => {
  const hash = hashPassword('PartMan2026');
  assert.strictEqual(verifyPassword('PartMan2026', hash), true);
  assert.strictEqual(verifyPassword('WrongPass1', hash), false);

  for (let i = 0; i < 5; i++) {
    recordLoginAttempt(db, 'sajjad', '127.0.0.1', false);
  }
  const rate = checkLoginRateLimit(db, 'sajjad', '127.0.0.1');
  assert.strictEqual(rate.allowed, false);
  assert.ok(rate.retryAfterSeconds > 0);
});

// 3. Phone Normalization & Validation Contract
runTest('Iranian mobile normalization (Persian/Arabic digits, +98, 0098) & validation', () => {
  assert.strictEqual(normalizeIranMobile('۰۹۱۵ ۲۲۵ ۰۵۷۴'), '09152250574');
  assert.strictEqual(normalizeIranMobile('+98 937-254-4041'), '09372544041');
  assert.strictEqual(normalizeIranMobile('00989159035643'), '09159035643');
  assert.strictEqual(normalizeIranMobile('٠٩٠٥٦٣٥١٤٤٣'), '09056351443');

  const bad = validateContactInput({ full_name: 'تست', mobile: '12345' });
  assert.strictEqual(bad.ok, false);

  const badStatus = validateCallLogInput({ contact_id: 1, call_status: 'wrong_number' });
  assert.strictEqual(badStatus.ok, false);
});

// 4. Daily Queue, 5 Outcomes, 3-Layer Idempotency & Concurrency Guard
runTest('Daily queue advances after call, idempotency replays safely, duplicate daily call blocked', () => {
  const initialQueue = getDailyQueue(db);
  assert.strictEqual(initialQueue.stats.eligible_total, 29);
  assert.strictEqual(initialQueue.stats.remaining_today, 29);
  assert.strictEqual(initialQueue.pending[0].full_name, 'موحد');

  const agent = db.prepare("SELECT id, full_name FROM users WHERE username = 'sajjad'").get() as {
    id: number;
    full_name: string;
  };
  const today = getTehranDateString();

  // First call with Idempotency-Key
  const r1 = recordCall(db, {
    userId: agent.id,
    userName: agent.full_name,
    contactId: initialQueue.pending[0].id,
    callStatus: 'interested',
    notes: 'علاقه‌مند به همکاری در قطعات ام‌وی‌ام',
    followUpAt: null,
    clientQueueDate: today,
    idempotencyKey: 'idem-key-0001',
    requestId: 'req-1',
    ipAddress: '127.0.0.1',
  });
  assert.strictEqual(r1.status, 201);

  // Replay with SAME key + SAME payload -> returns cached 201 without duplicate row
  const r2 = recordCall(db, {
    userId: agent.id,
    userName: agent.full_name,
    contactId: initialQueue.pending[0].id,
    callStatus: 'interested',
    notes: 'علاقه‌مند به همکاری در قطعات ام‌وی‌ام',
    followUpAt: null,
    clientQueueDate: today,
    idempotencyKey: 'idem-key-0001',
    requestId: 'req-2',
    ipAddress: '127.0.0.1',
  });
  assert.strictEqual(r2.status, 201);
  assert.strictEqual(r2.body.idempotent_replay, true);

  // Replay with SAME key + DIFFERENT payload -> 409 IDEMPOTENCY_CONFLICT
  const r3 = recordCall(db, {
    userId: agent.id,
    userName: agent.full_name,
    contactId: initialQueue.pending[0].id,
    callStatus: 'purchased',
    notes: 'محتوای متفاوت',
    followUpAt: null,
    clientQueueDate: today,
    idempotencyKey: 'idem-key-0001',
    requestId: 'req-3',
    ipAddress: '127.0.0.1',
  });
  assert.strictEqual(r3.status, 409);
  assert.strictEqual(r3.body.code, 'IDEMPOTENCY_CONFLICT');

  // Second tab with DIFFERENT key for same contact same day -> 409 ALREADY_CALLED_TODAY
  const r4 = recordCall(db, {
    userId: agent.id,
    userName: agent.full_name,
    contactId: initialQueue.pending[0].id,
    callStatus: 'no_answer',
    notes: null,
    followUpAt: null,
    clientQueueDate: today,
    idempotencyKey: 'idem-key-0002',
    requestId: 'req-4',
    ipAddress: '127.0.0.1',
  });
  assert.strictEqual(r4.status, 409);
  assert.strictEqual(r4.body.code, 'ALREADY_CALLED_TODAY');

  // Queue must now show 1 completed, 28 remaining, next is حسنی
  const afterQueue = getDailyQueue(db);
  assert.strictEqual(afterQueue.stats.completed_today, 1);
  assert.strictEqual(afterQueue.stats.remaining_today, 28);
  assert.strictEqual(afterQueue.pending[0].full_name, 'حسنی');
});

// 5. Midnight Day-Rollover Protection
runTest('Midnight day-rollover guard rejects stale client_queue_date with DAY_CHANGED', () => {
  const queue = getDailyQueue(db);
  const agent = db.prepare("SELECT id, full_name FROM users WHERE username = 'sajjad'").get() as {
    id: number;
    full_name: string;
  };
  const yesterday = addDaysToIsoDate(getTehranDateString(), -1);

  const res = recordCall(db, {
    userId: agent.id,
    userName: agent.full_name,
    contactId: queue.pending[0].id,
    callStatus: 'follow_up',
    notes: 'توضیح مهم نباید حذف شود',
    followUpAt: getTehranDateString(),
    clientQueueDate: yesterday,
    idempotencyKey: 'idem-key-midnight',
    requestId: 'req-midnight',
    ipAddress: '127.0.0.1',
  });

  assert.strictEqual(res.status, 409);
  assert.strictEqual(res.body.code, 'DAY_CHANGED');
});

// 6. Reports, Follow-ups, Dashboard & CSV Formula Injection Neutralization
runTest('Dashboard KPIs, Performance formulas, Historical Missed report, and CSV safety', () => {
  const queue = getDailyQueue(db);
  const agent = db.prepare("SELECT id, full_name FROM users WHERE username = 'sajjad'").get() as {
    id: number;
    full_name: string;
  };
  const today = getTehranDateString();

  // Log a follow_up and a no_answer and a purchased call
  recordCall(db, {
    userId: agent.id,
    userName: agent.full_name,
    contactId: queue.pending[0].id,
    callStatus: 'follow_up',
    notes: 'پیگیری فردا',
    followUpAt: addDaysToIsoDate(today, 1),
    clientQueueDate: today,
    idempotencyKey: 'idem-key-0003',
    requestId: 'req-5',
    ipAddress: '127.0.0.1',
  });
  recordCall(db, {
    userId: agent.id,
    userName: agent.full_name,
    contactId: queue.pending[1].id,
    callStatus: 'no_answer',
    notes: null,
    followUpAt: null,
    clientQueueDate: today,
    idempotencyKey: 'idem-key-0004',
    requestId: 'req-6',
    ipAddress: '127.0.0.1',
  });
  recordCall(db, {
    userId: agent.id,
    userName: agent.full_name,
    contactId: queue.pending[2].id,
    callStatus: 'purchased',
    notes: 'سفارش لنت و فیلتر',
    followUpAt: null,
    clientQueueDate: today,
    idempotencyKey: 'idem-key-0005',
    requestId: 'req-7',
    ipAddress: '127.0.0.1',
  });

  const dash = getDashboardAnalytics(db, 'today');
  assert.strictEqual(dash.kpis.period_total_calls, 4);
  assert.strictEqual(dash.kpis.period_answered, 3);
  assert.strictEqual(dash.kpis.period_no_answer, 1);
  assert.strictEqual(dash.kpis.period_purchased, 1);
  assert.strictEqual(dash.kpis.answer_rate, 75); // 3/4 * 100

  const perf = getPerformanceReport(db, today, today, agent.id);
  assert.strictEqual(perf.agents[0].completed_count, 4);
  assert.strictEqual(perf.agents[0].purchase_rate, 25); // 1/4 * 100

  const fups = getFollowUps(db);
  assert.strictEqual(fups.counts.upcoming, 1);

  const hist = getDailyHistoricalReport(db, today);
  assert.strictEqual(hist.eligible_count, 29);
  assert.strictEqual(hist.completed_count, 4);
  assert.strictEqual(hist.missed_count, 25);

  // CSV UTF-8 BOM & Formula Injection protection
  const csv = buildUtf8BomCsv(['نام', 'موبایل'], [['=CMD()', '09152250574']]);
  assert.ok(csv.startsWith('\uFEFF'));
  assert.ok(csv.includes('"\'=CMD()"'));
  assert.ok(csv.includes('"09152250574"'));

  // Jalali formatter sanity
  const jalali = formatIsoDateToJalali('2026-12-01');
  assert.ok(jalali.includes('آذر'));
});

db.close();
fs.rmSync(tmpDir, { recursive: true, force: true });

let failed = 0;
for (const r of results) {
  const tag = r.passed ? 'PASS' : 'FAIL';
  console.log(`[${tag}] ${r.name}${r.passed ? '' : ` -> ${r.detail}`}`);
  if (!r.passed) failed++;
}

if (failed > 0) {
  process.exit(1);
}
console.log(`ALL ${results.length} AUTOMATED TESTS PASSED.`);
