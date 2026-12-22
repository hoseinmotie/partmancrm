import 'dotenv/config';
import crypto from 'crypto';
import express, { type NextFunction, type Request, type Response } from 'express';
import fs from 'fs';
import path from 'path';
import { getDb, getSetting, resolveStoragePaths, setSetting } from './server/database.ts';
import { INITIAL_CONTACT_COUNT, seedInitialContacts } from './server/seeder.ts';
import {
  buildUtf8BomCsv,
  checkLoginRateLimit,
  clearSessionCookie,
  createRateLimiter,
  extractSessionToken,
  generateOpaqueToken,
  getClientIp,
  hashPassword,
  recordLoginAttempt,
  requireAdmin,
  requireAuth,
  resolveSafeBackupFilePath,
  securityHeadersMiddleware,
  setSessionCookie,
  sha256Hex,
  verifyPassword,
  writeAuditLog,
  writeStructuredLog,
  type AuthenticatedRequest,
} from './server/security.ts';
import {
  buildFullJsonSnapshot,
  createManualBackup,
  getContactById,
  getContactHistory,
  getDailyHistoricalReport,
  getDailyQueue,
  getDashboardAnalytics,
  getFollowUps,
  getPerformanceReport,
  listBackups,
  listContacts,
  recordCall,
  restoreFromJsonSnapshot,
  syncTodaySnapshot,
} from './server/services.ts';
import {
  CALL_STATUS_MAP,
  type CallStatus,
  type DateRangePreset,
  type UserRole,
} from './shared/types.ts';
import {
  formatIsoDateToJalali,
  formatUtcToTehranJalaliDateTime,
  getTehranDateString,
  resolveTehranDateRange,
} from './shared/jalali.ts';
import {
  VALIDATION_LIMITS,
  isValidCallStatus,
  validateCallLogInput,
  validateContactInput,
  validatePasswordStrength,
} from './shared/validation.ts';

const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';

async function startServer() {
  const db = getDb();
  const app = express();

  app.disable('x-powered-by');
  if (process.env.TRUST_PROXY === 'true') {
    app.set('trust proxy', 1);
  }

  app.use(securityHeadersMiddleware);

  // Request ID & duration tracing (no sensitive payload logging)
  app.use((req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    req.requestId = crypto.randomUUID();
    res.setHeader('X-Request-Id', req.requestId);
    next();
  });

  // Strict 16KB body size limit for standard operational APIs (§36)
  const standardJsonParser = express.json({ limit: '16kb' });
  const restoreJsonParser = express.json({ limit: '10mb' });

  app.use((req: Request, res: Response, next: NextFunction) => {
    if (req.path === '/api/admin/backups/restore') {
      return restoreJsonParser(req, res, next);
    }
    return standardJsonParser(req, res, next);
  });

  // Handle body parser errors cleanly in Persian
  app.use((err: unknown, _req: Request, res: Response, next: NextFunction) => {
    if (err && typeof err === 'object' && 'type' in err) {
      const errType = (err as { type?: string }).type;
      if (errType === 'entity.too.large') {
        return res.status(413).json({
          error: 'حجم اطلاعات ارسالی بیش از حد مجاز است.',
          code: 'PAYLOAD_TOO_LARGE',
        });
      }
      if (errType === 'entity.parse.failed') {
        return res.status(400).json({
          error: 'فرمت درخواست ارسالی معتبر نیست.',
          code: 'INVALID_JSON',
        });
      }
    }
    return next(err);
  });

  // Rate limiters (§35)
  const callLimiter = createRateLimiter({ namespace: 'calls', maxRequests: 60, windowMs: 60_000 });
  const contactCreateLimiter = createRateLimiter({ namespace: 'contacts_write', maxRequests: 30, windowMs: 60_000 });
  const readLimiter = createRateLimiter({ namespace: 'reads', maxRequests: 120, windowMs: 60_000 });
  const exportLimiter = createRateLimiter({ namespace: 'exports', maxRequests: 12, windowMs: 60_000 });

  const authGuard = requireAuth(db);
  const adminGuard = requireAdmin(db);

  // =========================================================================
  // 1. PUBLIC HEALTH CHECK (§40 — Minimal response, ZERO internal disclosure)
  // =========================================================================
  app.get('/api/health', (_req: Request, res: Response) => {
    try {
      const check = db.prepare('SELECT 1 AS ok').get() as { ok: number } | undefined;
      if (!check || check.ok !== 1) {
        return res.status(503).json({ status: 'error' });
      }
      return res.status(200).json({ status: 'ok' });
    } catch {
      return res.status(503).json({ status: 'error' });
    }
  });

  // =========================================================================
  // 2. INSTALLATION WIZARD / FIRST-RUN SETUP (§10, §44)
  // =========================================================================
  function isSetupCompleted(): boolean {
    if (getSetting(db, 'setup_completed') === 'true') return true;
    const count = (db.prepare('SELECT COUNT(*) AS cnt FROM users').get() as { cnt: number }).cnt;
    return count > 0;
  }

  app.get('/api/setup/status', (_req: Request, res: Response) => {
    const completed = isSetupCompleted();
    const { storageBase, backupDir, logDir } = resolveStoragePaths();

    let storageWritable = false;
    try {
      fs.accessSync(storageBase, fs.constants.W_OK);
      fs.accessSync(backupDir, fs.constants.W_OK);
      fs.accessSync(logDir, fs.constants.W_OK);
      storageWritable = true;
    } catch {
      storageWritable = false;
    }

    const dbReady = Boolean((db.prepare('SELECT 1 AS ok').get() as { ok: number } | undefined)?.ok);
    const setupKeyRequired = Boolean(process.env.SETUP_KEY && process.env.SETUP_KEY.trim());

    return res.json({
      setup_completed: completed,
      setup_key_required: setupKeyRequired,
      runtime: 'preview',
      checks: completed
        ? undefined
        : {
            database_connected: dbReady,
            storage_writable: storageWritable,
            timezone: 'Asia/Tehran',
            today_jalali: formatIsoDateToJalali(getTehranDateString()),
            initial_contacts_count: INITIAL_CONTACT_COUNT,
            current_driver: 'sqlite',
          },
    });
  });

  app.post('/api/setup/test-db', (_req: Request, res: Response) => {
    if (isSetupCompleted()) {
      return res.status(403).json({
        error: 'نصب اولیه قبلاً تکمیل شده و نصب‌کننده قفل شده است.',
        code: 'SETUP_LOCKED',
      });
    }
    const ok = Boolean((db.prepare('SELECT 1 AS ok').get() as { ok: number } | undefined)?.ok);
    if (!ok) {
      return res.status(400).json({ ok: false, error: 'اتصال به پایگاه داده SQLite برقرار نشد.' });
    }
    return res.json({
      ok: true,
      driver: 'sqlite',
      message: 'اتصال به پایگاه داده SQLite و مسیر ذخیره‌سازی خصوصی با موفقیت تأیید شد.',
    });
  });

  app.post('/api/setup/complete', (req: AuthenticatedRequest, res: Response) => {
    if (isSetupCompleted()) {
      return res.status(403).json({
        error: 'نصب اولیه قبلاً تکمیل شده و نصب‌کننده قفل شده است.',
        code: 'SETUP_LOCKED',
      });
    }

    const requiredSetupKey = process.env.SETUP_KEY?.trim();
    if (requiredSetupKey) {
      const providedKey = typeof req.body?.setup_key === 'string' ? req.body.setup_key.trim() : '';
      if (!providedKey || providedKey !== requiredSetupKey) {
        return res.status(403).json({
          error: 'کلید راه‌اندازی (Setup Key) صحیح نیست.',
          code: 'INVALID_SETUP_KEY',
        });
      }
    }

    const adminName =
      typeof req.body?.admin_full_name === 'string' && req.body.admin_full_name.trim()
        ? req.body.admin_full_name.trim().slice(0, 100)
        : 'حسین مطیع';
    const adminUsername =
      typeof req.body?.admin_username === 'string' && req.body.admin_username.trim()
        ? req.body.admin_username.trim().toLowerCase()
        : 'admin';
    const adminPassword = typeof req.body?.admin_password === 'string' ? req.body.admin_password : '';

    const agentName =
      typeof req.body?.agent_full_name === 'string' && req.body.agent_full_name.trim()
        ? req.body.agent_full_name.trim().slice(0, 100)
        : 'سجاد حسنی';
    const agentUsername =
      typeof req.body?.agent_username === 'string' && req.body.agent_username.trim()
        ? req.body.agent_username.trim().toLowerCase()
        : 'sajjad';
    const agentPassword = typeof req.body?.agent_password === 'string' ? req.body.agent_password : '';

    if (!/^[a-z0-9._-]{3,40}$/.test(adminUsername) || !/^[a-z0-9._-]{3,40}$/.test(agentUsername)) {
      return res.status(400).json({
        error: 'نام کاربری باید بین ۳ تا ۴۰ کاراکتر انگلیسی، عدد یا نقطه باشد.',
      });
    }
    if (adminUsername === agentUsername) {
      return res.status(400).json({
        error: 'نام کاربری مدیر و کارشناس نباید یکسان باشد.',
      });
    }

    const adminPwErr = validatePasswordStrength(adminPassword);
    if (adminPwErr) {
      return res.status(400).json({ error: `رمز عبور مدیر: ${adminPwErr}` });
    }
    const agentPwErr = validatePasswordStrength(agentPassword);
    if (agentPwErr) {
      return res.status(400).json({ error: `رمز عبور کارشناس: ${agentPwErr}` });
    }

    const now = new Date().toISOString();
    const adminHash = hashPassword(adminPassword);
    const agentHash = hashPassword(agentPassword);

    let adminId = 0;

    const tx = db.transaction(() => {
      // Double-check inside transaction for atomicity
      const existingCount = (db.prepare('SELECT COUNT(*) AS cnt FROM users').get() as { cnt: number }).cnt;
      if (existingCount > 0) {
        throw new Error('SETUP_ALREADY_DONE');
      }

      const insertUser = db.prepare(
        `INSERT INTO users (full_name, username, password_hash, role, is_active, created_at, updated_at)
         VALUES (?, ?, ?, ?, 1, ?, ?)`,
      );
      const adminRes = insertUser.run(adminName, adminUsername, adminHash, 'admin', now, now);
      adminId = Number(adminRes.lastInsertRowid);
      insertUser.run(agentName, agentUsername, agentHash, 'sales_agent', now, now);

      setSetting(db, 'setup_completed', 'true');
    });

    try {
      tx();
    } catch (err: unknown) {
      if (err instanceof Error && err.message === 'SETUP_ALREADY_DONE') {
        return res.status(403).json({ error: 'نصب اولیه قبلاً انجام شده است.', code: 'SETUP_LOCKED' });
      }
      throw err;
    }

    const seedRes = seedInitialContacts(db, adminId);
    syncTodaySnapshot(db);

    writeAuditLog(db, {
      actorUserId: adminId,
      actorName: adminName,
      action: 'setup_completed',
      entityType: 'system',
      entityId: 'v2.0',
      result: 'success',
      details: `نصب اولیه تکمیل شد (${seedRes.inserted} مخاطب اولیه ثبت شد)`,
      ipAddress: getClientIp(req),
    });

    return res.status(201).json({
      ok: true,
      contacts_seeded: seedRes.inserted,
      message: 'نصب سامانه با موفقیت انجام شد و نصب‌کننده قفل گردید.',
    });
  });

  // =========================================================================
  // 3. AUTHENTICATION (§10, §34, §35)
  // =========================================================================
  app.post('/api/auth/login', (req: AuthenticatedRequest, res: Response) => {
    if (!isSetupCompleted()) {
      return res.status(409).json({
        error: 'ابتدا نصب اولیه سامانه را تکمیل کنید.',
        code: 'SETUP_REQUIRED',
      });
    }

    const username = typeof req.body?.username === 'string' ? req.body.username.trim() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const ipAddress = getClientIp(req);

    if (!username || !password) {
      return res.status(400).json({ error: 'نام کاربری و رمز عبور الزامی است.' });
    }

    // Persistent Rate Limit Check (5 attempts in 15 min)
    const rate = checkLoginRateLimit(db, username, ipAddress);
    if (!rate.allowed) {
      res.setHeader('Retry-After', String(rate.retryAfterSeconds));
      return res.status(429).json({
        error: `تعداد تلاش‌های ناموفق بیش از حد مجاز است. لطفاً ${Math.ceil(rate.retryAfterSeconds / 60)} دقیقه دیگر تلاش کنید.`,
        code: 'LOGIN_RATE_LIMITED',
        retry_after_seconds: rate.retryAfterSeconds,
      });
    }

    const user = db
      .prepare(
        `SELECT id, full_name, username, password_hash, role, is_active, created_at, updated_at
         FROM users WHERE LOWER(username) = LOWER(?)`,
      )
      .get(username) as
      | {
          id: number;
          full_name: string;
          username: string;
          password_hash: string;
          role: UserRole;
          is_active: number;
          created_at: string;
          updated_at: string;
        }
      | undefined;

    // Constant generic error message to prevent user enumeration
    const invalidMsg = 'نام کاربری یا رمز عبور نادرست است.';

    if (!user || user.is_active !== 1 || !verifyPassword(password, user.password_hash)) {
      recordLoginAttempt(db, username, ipAddress, false);
      writeAuditLog(db, {
        actorUserId: user ? user.id : null,
        actorName: user ? user.full_name : username,
        action: 'login_failed',
        entityType: 'auth',
        entityId: username.toLowerCase(),
        result: 'failure',
        details: 'تلاش ناموفق برای ورود به سامانه',
        ipAddress,
      });
      return res.status(401).json({ error: invalidMsg, code: 'INVALID_CREDENTIALS' });
    }

    recordLoginAttempt(db, username, ipAddress, true);

    // Create fresh session token (session fixation protection)
    const rawToken = generateOpaqueToken(32);
    const tokenHash = sha256Hex(rawToken);
    const csrfToken = generateOpaqueToken(24);
    const lifetimeMin = Math.max(15, Number(getSetting(db, 'session_lifetime_minutes', '120')) || 120);
    const now = new Date();
    const expiresAt = new Date(now.getTime() + lifetimeMin * 60_000).toISOString();

    db.prepare(
      `INSERT INTO sessions (token_hash, user_id, csrf_token, ip_address, user_agent, created_at, expires_at, last_seen_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      tokenHash,
      user.id,
      csrfToken,
      ipAddress,
      String(req.headers['user-agent'] || '').slice(0, 250),
      now.toISOString(),
      expiresAt,
      now.toISOString(),
    );

    // Clean up expired sessions opportunistically
    db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(now.toISOString());

    setSessionCookie(req, res, rawToken, lifetimeMin * 60);

    writeAuditLog(db, {
      actorUserId: user.id,
      actorName: user.full_name,
      action: 'login_success',
      entityType: 'auth',
      entityId: user.id,
      result: 'success',
      details: 'ورود موفق به سامانه',
      ipAddress,
    });

    return res.json({
      user: {
        id: user.id,
        full_name: user.full_name,
        username: user.username,
        role: user.role,
        is_active: true,
        created_at: user.created_at,
        updated_at: user.updated_at,
      },
      session_token: rawToken,
      csrf_token: csrfToken,
      expires_at: expiresAt,
    });
  });

  app.get('/api/auth/me', authGuard, (req: AuthenticatedRequest, res: Response) => {
    return res.json({
      user: req.authUser,
      csrf_token: req.sessionCsrfToken,
      server_date: getTehranDateString(),
      server_jalali_date: formatIsoDateToJalali(getTehranDateString()),
    });
  });

  app.post('/api/auth/logout', (req: AuthenticatedRequest, res: Response) => {
    const { token } = extractSessionToken(req);
    if (token) {
      const tokenHash = sha256Hex(token);
      const sess = db
        .prepare(
          `SELECT s.user_id, u.full_name FROM sessions s INNER JOIN users u ON u.id = s.user_id WHERE s.token_hash = ?`,
        )
        .get(tokenHash) as { user_id: number; full_name: string } | undefined;

      db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);
      if (sess) {
        writeAuditLog(db, {
          actorUserId: sess.user_id,
          actorName: sess.full_name,
          action: 'logout',
          entityType: 'auth',
          entityId: sess.user_id,
          result: 'success',
          details: 'خروج امن از سامانه',
          ipAddress: getClientIp(req),
        });
      }
    }
    clearSessionCookie(req, res);
    return res.json({ ok: true });
  });

  // =========================================================================
  // 4. DAILY CALL QUEUE & CALL LOGGING (§13–§20)
  // =========================================================================
  app.get('/api/queue/today', authGuard, readLimiter, (_req: AuthenticatedRequest, res: Response) => {
    const data = getDailyQueue(db);
    return res.json(data);
  });

  app.get('/api/queue/next', authGuard, readLimiter, (_req: AuthenticatedRequest, res: Response) => {
    const queue = getDailyQueue(db);
    return res.json({
      server_date: queue.server_date,
      stats: queue.stats,
      next_contact: queue.pending[0] ?? null,
    });
  });

  app.post('/api/calls', authGuard, callLimiter, (req: AuthenticatedRequest, res: Response) => {
    const validation = validateCallLogInput(req.body ?? {});
    if (!validation.ok || !validation.data) {
      return res.status(400).json({
        error: Object.values(validation.errors)[0] || 'اطلاعات ثبت تماس معتبر نیست.',
        errors: validation.errors,
        code: 'VALIDATION_ERROR',
      });
    }

    const idempHeader = req.headers['idempotency-key'];
    const idempotencyKey =
      typeof idempHeader === 'string' && idempHeader.trim().length >= 8
        ? idempHeader.trim().slice(0, 128)
        : `auto-${req.requestId}`;

    const result = recordCall(db, {
      userId: req.authUser!.id,
      userName: req.authUser!.full_name,
      contactId: validation.data.contact_id,
      callStatus: validation.data.call_status,
      notes: validation.data.notes,
      followUpAt: validation.data.follow_up_at,
      clientQueueDate: validation.data.client_queue_date,
      idempotencyKey,
      requestId: req.requestId || crypto.randomUUID(),
      ipAddress: getClientIp(req),
    });

    if (result.status === 201) {
      const updatedQueue = getDailyQueue(db);
      return res.status(201).json({
        ...result.body,
        queue: updatedQueue,
      });
    }

    return res.status(result.status).json(result.body);
  });

  // All Call Logs list (Admin sees all; Sales Agent sees own calls)
  app.get('/api/calls', authGuard, readLimiter, (req: AuthenticatedRequest, res: Response) => {
    const isAdmin = req.authUser!.role === 'admin';
    const from = typeof req.query.from === 'string' ? req.query.from : '';
    const to = typeof req.query.to === 'string' ? req.query.to : '';
    const status = typeof req.query.status === 'string' ? req.query.status : 'all';
    const userIdParam = typeof req.query.user_id === 'string' ? Number(req.query.user_id) : 0;
    const q = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';
    const limit = Math.min(300, Math.max(20, Number(req.query.limit) || 100));

    const clauses: string[] = [];
    const params: unknown[] = [];

    if (!isAdmin) {
      clauses.push('cl.user_id = ?');
      params.push(req.authUser!.id);
    } else if (userIdParam > 0) {
      clauses.push('cl.user_id = ?');
      params.push(userIdParam);
    }

    if (from && /^\d{4}-\d{2}-\d{2}$/.test(from)) {
      clauses.push('cl.local_call_date >= ?');
      params.push(from);
    }
    if (to && /^\d{4}-\d{2}-\d{2}$/.test(to)) {
      clauses.push('cl.local_call_date <= ?');
      params.push(to);
    }
    if (status && status !== 'all' && isValidCallStatus(status)) {
      clauses.push('cl.call_status = ?');
      params.push(status);
    }

    const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    let rows = db
      .prepare(
        `SELECT
           cl.*,
           u.full_name AS user_name,
           c.full_name AS contact_name,
           c.mobile AS contact_mobile,
           c.specialty AS contact_specialty,
           c.sort_order AS contact_sort_order
         FROM call_logs cl
         INNER JOIN users u ON u.id = cl.user_id
         INNER JOIN contacts c ON c.id = cl.contact_id
         ${where}
         ORDER BY cl.logged_at_utc DESC, cl.id DESC
         LIMIT ?`,
      )
      .all(...params, limit) as Array<Record<string, unknown>>;

    if (q) {
      rows = rows.filter((r) => {
        return (
          String(r.contact_name || '').toLowerCase().includes(q) ||
          String(r.contact_mobile || '').includes(q) ||
          String(r.notes || '').toLowerCase().includes(q)
        );
      });
    }

    return res.json({ items: rows });
  });

  // Admin-only non-destructive Call Correction Event (§25)
  app.post('/api/admin/calls/:id/correction', authGuard, adminGuard, (req: AuthenticatedRequest, res: Response) => {
    const callId = Number(req.params.id);
    if (!Number.isInteger(callId) || callId <= 0) {
      return res.status(400).json({ error: 'شناسه رکورد تماس نامعتبر است.' });
    }

    const correctedStatus = req.body?.corrected_status;
    const correctedNotes =
      typeof req.body?.corrected_notes === 'string' ? req.body.corrected_notes.trim().slice(0, VALIDATION_LIMITS.NOTES_MAX) : null;
    const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : '';

    if (!isValidCallStatus(correctedStatus)) {
      return res.status(400).json({ error: 'نتیجه اصلاح‌شده معتبر نیست.' });
    }
    if (reason.length < 3 || reason.length > 300) {
      return res.status(400).json({ error: 'دلیل اصلاح مدیریتی الزامی است (حداقل ۳ کاراکتر).' });
    }

    const existing = db.prepare('SELECT * FROM call_logs WHERE id = ?').get(callId) as
      | { id: number; contact_id: number; call_status: CallStatus; notes: string | null }
      | undefined;

    if (!existing) {
      return res.status(404).json({ error: 'رکورد تماس یافت نشد.' });
    }

    const now = new Date().toISOString();
    const tx = db.transaction(() => {
      db.prepare(
        `INSERT INTO call_log_corrections (
           call_log_id, admin_user_id, previous_status, corrected_status,
           previous_notes, corrected_notes, reason, created_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        callId,
        req.authUser!.id,
        existing.call_status,
        correctedStatus,
        existing.notes,
        correctedNotes,
        reason,
        now,
      );

      db.prepare('UPDATE call_logs SET call_status = ?, notes = ? WHERE id = ?').run(
        correctedStatus,
        correctedNotes,
        callId,
      );
    });

    tx();

    writeAuditLog(db, {
      actorUserId: req.authUser!.id,
      actorName: req.authUser!.full_name,
      action: 'call_log_corrected',
      entityType: 'call_log',
      entityId: callId,
      result: 'success',
      details: `اصلاح نتیجه از ${existing.call_status} به ${correctedStatus} — دلیل: ${reason}`,
      ipAddress: getClientIp(req),
    });

    return res.json({ ok: true, message: 'اصلاح مدیریتی با حفظ سابقه اصلی ثبت شد.' });
  });

  // =========================================================================
  // 5. CONTACTS BANK (§21, §23, §25, §30)
  // =========================================================================
  app.get('/api/contacts', authGuard, readLimiter, (req: AuthenticatedRequest, res: Response) => {
    const result = listContacts(db, {
      q: typeof req.query.q === 'string' ? req.query.q : undefined,
      specialty: typeof req.query.specialty === 'string' ? req.query.specialty : undefined,
      active:
        req.query.active === 'active' || req.query.active === 'inactive' ? req.query.active : 'all',
      last_status: typeof req.query.last_status === 'string' ? req.query.last_status : undefined,
      today_status:
        req.query.today_status === 'pending' || req.query.today_status === 'completed'
          ? req.query.today_status
          : 'all',
      follow_up: req.query.follow_up === 'has_followup' ? 'has_followup' : 'all',
      page: Number(req.query.page) || 1,
      pageSize: Number(req.query.page_size) || 50,
    });
    return res.json(result);
  });

  app.post('/api/contacts', authGuard, contactCreateLimiter, (req: AuthenticatedRequest, res: Response) => {
    const validation = validateContactInput(req.body ?? {});
    if (!validation.ok || !validation.data) {
      return res.status(400).json({
        error: Object.values(validation.errors)[0] || 'اطلاعات مخاطب معتبر نیست.',
        errors: validation.errors,
        code: 'VALIDATION_ERROR',
      });
    }

    const data = validation.data;

    // Duplicate mobile check with existing profile return (§23)
    const duplicate = db
      .prepare('SELECT id, sort_order, full_name, mobile, specialty, is_active FROM contacts WHERE mobile = ?')
      .get(data.mobile) as
      | { id: number; sort_order: number; full_name: string; mobile: string; specialty: string; is_active: number }
      | undefined;

    if (duplicate) {
      return res.status(409).json({
        error: 'این شماره موبایل قبلاً در بانک مخاطبان ثبت شده است.',
        code: 'DUPLICATE_MOBILE',
        existing_contact: {
          ...duplicate,
          is_active: duplicate.is_active === 1,
        },
      });
    }

    const now = new Date().toISOString();
    const today = getTehranDateString();
    let createdId = 0;

    const tx = db.transaction(() => {
      const maxRow = db.prepare('SELECT COALESCE(MAX(sort_order), 0) AS m FROM contacts').get() as { m: number };
      const nextOrder = maxRow.m + 1;

      const info = db
        .prepare(
          `INSERT INTO contacts (
             sort_order, full_name, business_name, mobile, secondary_phone,
             specialty, address, region, vehicle_specialties, general_notes,
             is_active, created_by, created_at, updated_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`,
        )
        .run(
          nextOrder,
          data.full_name,
          data.business_name,
          data.mobile,
          data.secondary_phone,
          data.specialty,
          data.address,
          data.region,
          data.vehicle_specialties,
          data.general_notes,
          req.authUser!.id,
          now,
          now,
        );

      createdId = Number(info.lastInsertRowid);

      db.prepare(
        `INSERT INTO contact_status_history (contact_id, is_active, reason, changed_by, local_date, changed_at_utc)
         VALUES (?, 1, 'افزودن مخاطب جدید', ?, ?, ?)`,
      ).run(createdId, req.authUser!.id, today, now);

      syncTodaySnapshot(db, today);
    });

    try {
      tx();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : '';
      if (msg.includes('UNIQUE constraint failed: contacts.mobile')) {
        return res.status(409).json({
          error: 'این شماره موبایل قبلاً ثبت شده است.',
          code: 'DUPLICATE_MOBILE',
        });
      }
      throw err;
    }

    writeAuditLog(db, {
      actorUserId: req.authUser!.id,
      actorName: req.authUser!.full_name,
      action: 'contact_created',
      entityType: 'contact',
      entityId: createdId,
      result: 'success',
      details: `افزودن مخاطب جدید: ${data.full_name} (${data.specialty})`,
      ipAddress: getClientIp(req),
    });

    const created = getContactById(db, createdId);
    return res.status(201).json({ contact: created });
  });

  app.get('/api/contacts/:id', authGuard, readLimiter, (req: AuthenticatedRequest, res: Response) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ error: 'شناسه مخاطب نامعتبر است.' });
    }
    const contact = getContactById(db, id);
    if (!contact) {
      return res.status(404).json({ error: 'مخاطب مورد نظر یافت نشد.' });
    }
    const history = getContactHistory(db, id);
    return res.json({ contact, history });
  });

  app.get('/api/contacts/:id/history', authGuard, readLimiter, (req: AuthenticatedRequest, res: Response) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ error: 'شناسه مخاطب نامعتبر است.' });
    }
    const history = getContactHistory(db, id);
    return res.json({ history });
  });

  app.patch('/api/contacts/:id', authGuard, contactCreateLimiter, (req: AuthenticatedRequest, res: Response) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ error: 'شناسه مخاطب نامعتبر است.' });
    }

    const existing = db.prepare('SELECT * FROM contacts WHERE id = ?').get(id) as
      | { id: number; full_name: string; mobile: string }
      | undefined;
    if (!existing) {
      return res.status(404).json({ error: 'مخاطب یافت نشد.' });
    }

    const validation = validateContactInput({
      full_name: req.body?.full_name ?? existing.full_name,
      mobile: req.body?.mobile ?? existing.mobile,
      specialty: req.body?.specialty,
      business_name: req.body?.business_name,
      secondary_phone: req.body?.secondary_phone,
      address: req.body?.address,
      region: req.body?.region,
      vehicle_specialties: req.body?.vehicle_specialties,
      general_notes: req.body?.general_notes,
    });

    if (!validation.ok || !validation.data) {
      return res.status(400).json({
        error: Object.values(validation.errors)[0] || 'اطلاعات ویرایش معتبر نیست.',
        errors: validation.errors,
      });
    }

    const data = validation.data;

    // Duplicate mobile check excluding self
    const conflict = db
      .prepare('SELECT id, full_name FROM contacts WHERE mobile = ? AND id != ?')
      .get(data.mobile, id) as { id: number; full_name: string } | undefined;
    if (conflict) {
      return res.status(409).json({
        error: `این شماره موبایل قبلاً برای مخاطب «${conflict.full_name}» ثبت شده است.`,
        code: 'DUPLICATE_MOBILE',
      });
    }

    const now = new Date().toISOString();
    db.prepare(
      `UPDATE contacts
       SET full_name = ?, business_name = ?, mobile = ?, secondary_phone = ?,
           specialty = ?, address = ?, region = ?, vehicle_specialties = ?,
           general_notes = ?, updated_at = ?
       WHERE id = ?`,
    ).run(
      data.full_name,
      data.business_name,
      data.mobile,
      data.secondary_phone,
      data.specialty,
      data.address,
      data.region,
      data.vehicle_specialties,
      data.general_notes,
      now,
      id,
    );

    writeAuditLog(db, {
      actorUserId: req.authUser!.id,
      actorName: req.authUser!.full_name,
      action: 'contact_updated',
      entityType: 'contact',
      entityId: id,
      result: 'success',
      details: `ویرایش اطلاعات مخاطب ${data.full_name}`,
      ipAddress: getClientIp(req),
    });

    return res.json({ contact: getContactById(db, id) });
  });

  // Admin-only activate/deactivate contact (Soft deactivation, never permanent delete)
  app.post('/api/admin/contacts/:id/status', authGuard, adminGuard, (req: AuthenticatedRequest, res: Response) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ error: 'شناسه مخاطب نامعتبر است.' });
    }

    const isActive = req.body?.is_active === true;
    const reason =
      typeof req.body?.reason === 'string'
        ? req.body.reason.trim().slice(0, VALIDATION_LIMITS.DEACTIVATION_REASON_MAX)
        : null;

    const existing = db.prepare('SELECT id, full_name, is_active FROM contacts WHERE id = ?').get(id) as
      | { id: number; full_name: string; is_active: number }
      | undefined;
    if (!existing) {
      return res.status(404).json({ error: 'مخاطب یافت نشد.' });
    }

    const now = new Date().toISOString();
    const today = getTehranDateString();

    const tx = db.transaction(() => {
      db.prepare(
        `UPDATE contacts
         SET is_active = ?, deactivated_at = ?, deactivation_reason = ?, updated_at = ?
         WHERE id = ?`,
      ).run(isActive ? 1 : 0, isActive ? null : now, isActive ? null : reason, now, id);

      db.prepare(
        `INSERT INTO contact_status_history (contact_id, is_active, reason, changed_by, local_date, changed_at_utc)
         VALUES (?, ?, ?, ?, ?, ?)`,
      ).run(id, isActive ? 1 : 0, reason, req.authUser!.id, today, now);

      syncTodaySnapshot(db, today);
    });

    tx();

    writeAuditLog(db, {
      actorUserId: req.authUser!.id,
      actorName: req.authUser!.full_name,
      action: isActive ? 'contact_activated' : 'contact_deactivated',
      entityType: 'contact',
      entityId: id,
      result: 'success',
      details: `${isActive ? 'فعال‌سازی مجدد' : 'غیرفعال‌سازی'} مخاطب ${existing.full_name}${reason ? ` — دلیل: ${reason}` : ''}`,
      ipAddress: getClientIp(req),
    });

    return res.json({ contact: getContactById(db, id) });
  });

  // =========================================================================
  // 6. FOLLOW-UPS (§26)
  // =========================================================================
  app.get('/api/follow-ups', authGuard, readLimiter, (_req: AuthenticatedRequest, res: Response) => {
    return res.json(getFollowUps(db));
  });

  // =========================================================================
  // 7. DASHBOARD & REPORTS (§27, §28, §29)
  // =========================================================================
  app.get('/api/dashboard', authGuard, adminGuard, readLimiter, (req: AuthenticatedRequest, res: Response) => {
    const preset = (typeof req.query.preset === 'string' ? req.query.preset : 'today') as DateRangePreset;
    const from = typeof req.query.from === 'string' ? req.query.from : undefined;
    const to = typeof req.query.to === 'string' ? req.query.to : undefined;
    return res.json(getDashboardAnalytics(db, preset, from, to));
  });

  app.get('/api/reports/daily', authGuard, adminGuard, readLimiter, (req: AuthenticatedRequest, res: Response) => {
    const dateParam = typeof req.query.date === 'string' ? req.query.date : getTehranDateString();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateParam)) {
      return res.status(400).json({ error: 'فرمت تاریخ معتبر نیست (YYYY-MM-DD).' });
    }
    return res.json(getDailyHistoricalReport(db, dateParam));
  });

  app.get('/api/reports/period', authGuard, readLimiter, (req: AuthenticatedRequest, res: Response) => {
    const preset = typeof req.query.preset === 'string' ? req.query.preset : 'last_7_days';
    const customFrom = typeof req.query.from === 'string' ? req.query.from : undefined;
    const customTo = typeof req.query.to === 'string' ? req.query.to : undefined;
    const earliest = (db.prepare('SELECT MIN(local_call_date) AS d FROM call_logs').get() as { d: string | null }).d;
    const range = resolveTehranDateRange(preset, customFrom, customTo, earliest ?? undefined);

    // Sales agents can only view their own performance
    const onlyUserId = req.authUser!.role === 'admin' ? undefined : req.authUser!.id;
    return res.json(getPerformanceReport(db, range.from, range.to, onlyUserId));
  });

  // =========================================================================
  // 8. EXPORTS — UTF-8 BOM CSV & VERSIONED JSON (§31)
  // =========================================================================
  app.get('/api/exports/:kind', authGuard, adminGuard, exportLimiter, (req: AuthenticatedRequest, res: Response) => {
    const kind = String(req.params.kind);
    const format = req.query.format === 'json' ? 'json' : 'csv';
    const today = getTehranDateString();
    const dateParam = typeof req.query.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.date)
      ? req.query.date
      : today;

    writeAuditLog(db, {
      actorUserId: req.authUser!.id,
      actorName: req.authUser!.full_name,
      action: 'data_exported',
      entityType: 'export',
      entityId: `${kind}.${format}`,
      result: 'success',
      details: `دریافت خروجی ${kind} با فرمت ${format.toUpperCase()}`,
      ipAddress: getClientIp(req),
    });

    if (kind === 'full-migration') {
      // Standard relational JSON without password hashes
      const full = buildFullJsonSnapshot(db);
      const safeUsers = (full.tables.users as Array<Record<string, unknown>>).map(
        ({ password_hash: _omit, ...rest }) => rest,
      );
      const safeExport = {
        ...full,
        tables: {
          ...full.tables,
          users: safeUsers,
        },
      };
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="partman-crm-migration-${today}.json"`);
      return res.send(JSON.stringify(safeExport, null, 2));
    }

    if (kind === 'contacts' || kind === 'interested' || kind === 'purchased') {
      const all = listContacts(db, { page: 1, pageSize: 10_000 }).items;
      const filtered =
        kind === 'interested'
          ? all.filter((c) => c.last_call_status === 'interested')
          : kind === 'purchased'
            ? all.filter((c) => c.last_call_status === 'purchased')
            : all;

      if (format === 'json') {
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.setHeader('Content-Disposition', `attachment; filename="partman-${kind}-${today}.json"`);
        return res.send(
          JSON.stringify(
            { schema_version: '2.0.0', exported_at_utc: new Date().toISOString(), count: filtered.length, items: filtered },
            null,
            2,
          ),
        );
      }

      const headers = [
        'شناسه',
        'ردیف',
        'نام مخاطب',
        'نام تعمیرگاه',
        'شماره موبایل',
        'شماره دوم',
        'تخصص',
        'منطقه',
        'خودروهای تخصصی',
        'آدرس',
        'وضعیت',
        'تعداد تماس',
        'آخرین نتیجه تماس',
        'تاریخ آخرین تماس',
        'موعد پیگیری',
        'توضیحات عمومی',
      ];
      const rows = filtered.map((c) => [
        c.id,
        c.sort_order,
        c.full_name,
        c.business_name ?? '',
        c.mobile,
        c.secondary_phone ?? '',
        c.specialty,
        c.region ?? '',
        c.vehicle_specialties ?? '',
        c.address ?? '',
        c.is_active ? 'فعال' : 'غیرفعال',
        c.total_calls,
        c.last_call_status ? CALL_STATUS_MAP[c.last_call_status].label : 'تماس نگرفته',
        c.last_call_date ? formatIsoDateToJalali(c.last_call_date, true) : '',
        c.next_follow_up_at ? formatIsoDateToJalali(c.next_follow_up_at, true) : '',
        c.general_notes ?? '',
      ]);

      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="partman-${kind}-${today}.csv"`);
      return res.send(buildUtf8BomCsv(headers, rows));
    }

    if (kind === 'calls') {
      const logs = db
        .prepare(
          `SELECT cl.*, c.full_name AS contact_name, c.mobile AS contact_mobile, c.specialty AS contact_specialty, u.full_name AS user_name
           FROM call_logs cl
           INNER JOIN contacts c ON c.id = cl.contact_id
           INNER JOIN users u ON u.id = cl.user_id
           ORDER BY cl.logged_at_utc DESC`,
        )
        .all() as Array<{
        id: number;
        contact_id: number;
        contact_name: string;
        contact_mobile: string;
        contact_specialty: string;
        user_name: string;
        call_status: CallStatus;
        notes: string | null;
        logged_at_utc: string;
        local_call_date: string;
        follow_up_at: string | null;
      }>;

      if (format === 'json') {
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.setHeader('Content-Disposition', `attachment; filename="partman-calls-${today}.json"`);
        return res.send(
          JSON.stringify(
            { schema_version: '2.0.0', exported_at_utc: new Date().toISOString(), count: logs.length, items: logs },
            null,
            2,
          ),
        );
      }

      const headers = [
        'شناسه تماس',
        'شناسه مخاطب',
        'نام مخاطب',
        'شماره موبایل',
        'تخصص',
        'کارشناس',
        'نتیجه تماس',
        'تاریخ شمسی',
        'ساعت ثبت (تهران)',
        'موعد پیگیری',
        'توضیحات',
      ];
      const rows = logs.map((l) => {
        const dt = formatUtcToTehranJalaliDateTime(l.logged_at_utc);
        return [
          l.id,
          l.contact_id,
          l.contact_name,
          l.contact_mobile,
          l.contact_specialty,
          l.user_name,
          CALL_STATUS_MAP[l.call_status].label,
          dt.date,
          dt.time,
          l.follow_up_at ? formatIsoDateToJalali(l.follow_up_at, true) : '',
          l.notes ?? '',
        ];
      });

      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="partman-calls-${today}.csv"`);
      return res.send(buildUtf8BomCsv(headers, rows));
    }

    if (kind === 'missed') {
      const report = getDailyHistoricalReport(db, dateParam);
      if (format === 'json') {
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.setHeader('Content-Disposition', `attachment; filename="partman-missed-${dateParam}.json"`);
        return res.send(JSON.stringify({ schema_version: '2.0.0', ...report }, null, 2));
      }
      const headers = ['ردیف', 'نام مخاطب', 'شماره موبایل', 'تخصص', 'نام تعمیرگاه', 'آخرین وضعیت قبلی'];
      const rows = report.missed_contacts.map((m) => [
        m.sort_order,
        m.full_name,
        m.mobile,
        m.specialty,
        m.business_name ?? '',
        m.last_call_status ? CALL_STATUS_MAP[m.last_call_status].label : 'بدون سابقه',
      ]);
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="partman-missed-${dateParam}.csv"`);
      return res.send(buildUtf8BomCsv(headers, rows));
    }

    if (kind === 'follow-ups') {
      const fups = getFollowUps(db);
      if (format === 'json') {
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.setHeader('Content-Disposition', `attachment; filename="partman-followups-${today}.json"`);
        return res.send(JSON.stringify({ schema_version: '2.0.0', ...fups }, null, 2));
      }
      const headers = ['ردیف', 'نام مخاطب', 'شماره موبایل', 'تخصص', 'موعد پیگیری', 'کارشناس', 'آخرین توضیحات'];
      const rows = fups.items.map((i) => [
        i.sort_order,
        i.full_name,
        i.mobile,
        i.specialty,
        i.follow_up_jalali ?? 'بدون تاریخ',
        i.user_name,
        i.last_notes ?? '',
      ]);
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="partman-followups-${today}.csv"`);
      return res.send(buildUtf8BomCsv(headers, rows));
    }

    return res.status(400).json({ error: 'نوع خروجی درخواستی معتبر نیست.' });
  });

  // =========================================================================
  // 9. ADMIN: USERS MANAGEMENT (§10)
  // =========================================================================
  app.get('/api/admin/users', authGuard, adminGuard, (_req: AuthenticatedRequest, res: Response) => {
    const users = db
      .prepare(
        `SELECT id, full_name, username, role, is_active, created_at, updated_at
         FROM users ORDER BY id ASC`,
      )
      .all() as Array<Record<string, unknown>>;
    return res.json({
      users: users.map((u) => ({ ...u, is_active: u.is_active === 1 })),
    });
  });

  app.post('/api/admin/users', authGuard, adminGuard, (req: AuthenticatedRequest, res: Response) => {
    const fullName = typeof req.body?.full_name === 'string' ? req.body.full_name.trim() : '';
    const username = typeof req.body?.username === 'string' ? req.body.username.trim().toLowerCase() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const role: UserRole = req.body?.role === 'admin' ? 'admin' : 'sales_agent';

    if (fullName.length < 2 || fullName.length > 100) {
      return res.status(400).json({ error: 'نام و نام خانوادگی معتبر وارد کنید.' });
    }
    if (!/^[a-z0-9._-]{3,40}$/.test(username)) {
      return res.status(400).json({ error: 'نام کاربری باید بین ۳ تا ۴۰ کاراکتر انگلیسی باشد.' });
    }
    const pwErr = validatePasswordStrength(password);
    if (pwErr) {
      return res.status(400).json({ error: pwErr });
    }

    const exists = db.prepare('SELECT id FROM users WHERE LOWER(username) = LOWER(?)').get(username);
    if (exists) {
      return res.status(409).json({ error: 'این نام کاربری قبلاً ثبت شده است.' });
    }

    const now = new Date().toISOString();
    const info = db
      .prepare(
        `INSERT INTO users (full_name, username, password_hash, role, is_active, created_at, updated_at)
         VALUES (?, ?, ?, ?, 1, ?, ?)`,
      )
      .run(fullName, username, hashPassword(password), role, now, now);

    const newId = Number(info.lastInsertRowid);
    writeAuditLog(db, {
      actorUserId: req.authUser!.id,
      actorName: req.authUser!.full_name,
      action: 'user_created',
      entityType: 'user',
      entityId: newId,
      result: 'success',
      details: `ایجاد حساب کاربری ${fullName} (${username}) با نقش ${role}`,
      ipAddress: getClientIp(req),
    });

    return res.status(201).json({
      user: {
        id: newId,
        full_name: fullName,
        username,
        role,
        is_active: true,
        created_at: now,
        updated_at: now,
      },
    });
  });

  app.patch('/api/admin/users/:id', authGuard, adminGuard, (req: AuthenticatedRequest, res: Response) => {
    const targetId = Number(req.params.id);
    if (!Number.isInteger(targetId) || targetId <= 0) {
      return res.status(400).json({ error: 'شناسه کاربر نامعتبر است.' });
    }

    const target = db.prepare('SELECT id, full_name, username, role, is_active FROM users WHERE id = ?').get(targetId) as
      | { id: number; full_name: string; username: string; role: UserRole; is_active: number }
      | undefined;
    if (!target) {
      return res.status(404).json({ error: 'کاربر یافت نشد.' });
    }

    const fullName =
      typeof req.body?.full_name === 'string' && req.body.full_name.trim()
        ? req.body.full_name.trim().slice(0, 100)
        : target.full_name;
    const role: UserRole =
      req.body?.role === 'admin' || req.body?.role === 'sales_agent' ? req.body.role : target.role;
    const isActive = typeof req.body?.is_active === 'boolean' ? req.body.is_active : target.is_active === 1;

    // Prevent self-lockout
    if (targetId === req.authUser!.id && (!isActive || role !== 'admin')) {
      return res.status(400).json({ error: 'نمی‌توانید حساب مدیریتی فعال خود را غیرفعال یا تنزل دهید.' });
    }

    const now = new Date().toISOString();
    db.prepare('UPDATE users SET full_name = ?, role = ?, is_active = ?, updated_at = ? WHERE id = ?').run(
      fullName,
      role,
      isActive ? 1 : 0,
      now,
      targetId,
    );

    // Revoke sessions if user deactivated
    if (!isActive) {
      db.prepare('DELETE FROM sessions WHERE user_id = ?').run(targetId);
    }

    writeAuditLog(db, {
      actorUserId: req.authUser!.id,
      actorName: req.authUser!.full_name,
      action: 'user_updated',
      entityType: 'user',
      entityId: targetId,
      result: 'success',
      details: `به‌روزرسانی کاربر ${fullName} (نقش: ${role}، وضعیت: ${isActive ? 'فعال' : 'غیرفعال'})`,
      ipAddress: getClientIp(req),
    });

    return res.json({ ok: true });
  });

  app.post('/api/admin/users/:id/reset-password', authGuard, adminGuard, (req: AuthenticatedRequest, res: Response) => {
    const targetId = Number(req.params.id);
    const newPassword = typeof req.body?.new_password === 'string' ? req.body.new_password : '';

    const pwErr = validatePasswordStrength(newPassword);
    if (pwErr) {
      return res.status(400).json({ error: pwErr });
    }

    const target = db.prepare('SELECT id, full_name FROM users WHERE id = ?').get(targetId) as
      | { id: number; full_name: string }
      | undefined;
    if (!target) {
      return res.status(404).json({ error: 'کاربر یافت نشد.' });
    }

    const now = new Date().toISOString();
    db.prepare('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?').run(
      hashPassword(newPassword),
      now,
      targetId,
    );

    // Invalidate all existing sessions of that user on password change (§34)
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(targetId);

    writeAuditLog(db, {
      actorUserId: req.authUser!.id,
      actorName: req.authUser!.full_name,
      action: 'password_reset',
      entityType: 'user',
      entityId: targetId,
      result: 'success',
      details: `بازنشانی رمز عبور کاربر ${target.full_name} و ابطال نشست‌های قبلی`,
      ipAddress: getClientIp(req),
    });

    return res.json({ ok: true, message: 'رمز عبور تغییر یافت و نشست‌های قبلی کاربر باطل شد.' });
  });

  // =========================================================================
  // 10. ADMIN: BACKUPS, RESTORE, AUDIT LOGS, HEALTH, SETTINGS (§39–§42)
  // =========================================================================
  app.get('/api/admin/backups', authGuard, adminGuard, (_req: AuthenticatedRequest, res: Response) => {
    return res.json({
      last_backup_at: getSetting(db, 'last_backup_at', ''),
      last_backup_status: getSetting(db, 'last_backup_status', 'never'),
      retention_days: Number(getSetting(db, 'backup_retention_days', '30')) || 30,
      scheduled_cron_active: false, // Honest indicator per §43
      backups: listBackups(),
    });
  });

  app.post('/api/admin/backups', authGuard, adminGuard, exportLimiter, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const result = await createManualBackup(db, req.authUser!, getClientIp(req));
      return res.status(201).json({ ok: true, ...result });
    } catch (err: unknown) {
      writeStructuredLog('ERROR', 'backup_failed', {
        user_id: req.authUser!.id,
        error_code: err instanceof Error ? err.name : 'BACKUP_ERR',
      });
      return res.status(500).json({ error: 'خطا در تهیه نسخه پشتیبان رخ داد.' });
    }
  });

  app.get('/api/admin/backups/:filename/download', authGuard, adminGuard, (req: AuthenticatedRequest, res: Response) => {
    const filename = String(req.params.filename);
    const fullPath = resolveSafeBackupFilePath(filename);
    if (!fullPath || !fs.existsSync(fullPath)) {
      return res.status(404).json({ error: 'فایل پشتیبان یافت نشد.' });
    }

    writeAuditLog(db, {
      actorUserId: req.authUser!.id,
      actorName: req.authUser!.full_name,
      action: 'backup_downloaded',
      entityType: 'backup',
      entityId: filename,
      result: 'success',
      details: `دانلود فایل پشتیبان ${filename}`,
      ipAddress: getClientIp(req),
    });

    return res.download(fullPath, filename);
  });

  // Admin-only download endpoints for packaged PHP Shared Hosting & Source ZIP releases
  const ALLOWED_RELEASES = new Set([
    'PartMan-CRM-v2.0-PRODUCTION.zip',
    'PartMan-CRM-v2.0-SOURCE.zip',
  ]);

  app.get('/api/admin/releases', authGuard, adminGuard, (_req: AuthenticatedRequest, res: Response) => {
    const releasesDir = path.resolve(process.cwd(), 'releases');
    const items: Array<{ filename: string; label: string; description: string; size_bytes: number }> = [];
    const meta: Record<string, { label: string; description: string }> = {
      'PartMan-CRM-v2.0-PRODUCTION.zip': {
        label: 'بسته آماده آپلود روی هاست اشتراکی (Production)',
        description: 'شامل فرانت‌اند کامپایل‌شده + بک‌اند کامل PHP 8.2+ PDO (SQLite و MySQL/MariaDB) + .htaccess — بدون نیاز به Node.js یا Composer',
      },
      'PartMan-CRM-v2.0-SOURCE.zip': {
        label: 'بسته کامل سورس توسعه (Source)',
        description: 'شامل سورس React/TypeScript + بک‌اند PHP 8.2+ + تست‌ها + مستندات + فایل‌های Build',
      },
    };

    for (const name of ALLOWED_RELEASES) {
      const full = path.join(releasesDir, name);
      if (fs.existsSync(full) && fs.statSync(full).isFile()) {
        items.push({
          filename: name,
          label: meta[name].label,
          description: meta[name].description,
          size_bytes: fs.statSync(full).size,
        });
      }
    }
    return res.json({ items });
  });

  app.get('/api/admin/releases/:filename', authGuard, adminGuard, (req: AuthenticatedRequest, res: Response) => {
    const filename = String(req.params.filename);
    if (!ALLOWED_RELEASES.has(filename)) {
      return res.status(404).json({ error: 'بسته درخواستی یافت نشد.' });
    }
    const releasesDir = path.resolve(process.cwd(), 'releases');
    const fullPath = path.resolve(releasesDir, filename);
    if (!fullPath.startsWith(releasesDir + path.sep) || !fs.existsSync(fullPath)) {
      return res.status(404).json({ error: 'بسته درخواستی یافت نشد.' });
    }
    writeAuditLog(db, {
      actorUserId: req.authUser!.id,
      actorName: req.authUser!.full_name,
      action: 'release_package_downloaded',
      entityType: 'release',
      entityId: filename,
      result: 'success',
      details: `دانلود بسته استقرار ${filename}`,
      ipAddress: getClientIp(req),
    });
    return res.download(fullPath, filename);
  });

  app.post('/api/admin/backups/restore', authGuard, adminGuard, async (req: AuthenticatedRequest, res: Response) => {
    if (req.body?.confirm !== true) {
      return res.status(400).json({ error: 'تأیید نهایی مدیر برای بازیابی الزامی است.' });
    }

    try {
      const result = await restoreFromJsonSnapshot(db, req.body?.snapshot, req.authUser!, getClientIp(req));
      return res.json({
        ok: true,
        message: 'بازیابی اطلاعات با موفقیت انجام شد.',
        ...result,
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'خطا در بازیابی بکاپ.';
      return res.status(400).json({ error: msg });
    }
  });

  app.get('/api/admin/audit-logs', authGuard, adminGuard, (req: AuthenticatedRequest, res: Response) => {
    const limit = Math.min(200, Math.max(20, Number(req.query.limit) || 100));
    const logs = db
      .prepare('SELECT * FROM audit_logs ORDER BY id DESC LIMIT ?')
      .all(limit);
    return res.json({ items: logs });
  });

  app.get('/api/admin/health', authGuard, adminGuard, (_req: AuthenticatedRequest, res: Response) => {
    const { storageBase, dbPath, backupDir, logDir } = resolveStoragePaths();
    const dbSize = fs.existsSync(dbPath) ? fs.statSync(dbPath).size : 0;
    const integrity = db.pragma('integrity_check') as Array<{ integrity_check: string }>;
    const migrations = db.prepare('SELECT version, applied_at FROM schema_migrations').all();
    const counts = {
      users: (db.prepare('SELECT COUNT(*) AS c FROM users').get() as { c: number }).c,
      contacts: (db.prepare('SELECT COUNT(*) AS c FROM contacts').get() as { c: number }).c,
      call_logs: (db.prepare('SELECT COUNT(*) AS c FROM call_logs').get() as { c: number }).c,
      active_sessions: (
        db.prepare('SELECT COUNT(*) AS c FROM sessions WHERE expires_at > ?').get(new Date().toISOString()) as { c: number }
      ).c,
    };

    let storageWritable = false;
    try {
      fs.accessSync(storageBase, fs.constants.W_OK);
      fs.accessSync(backupDir, fs.constants.W_OK);
      fs.accessSync(logDir, fs.constants.W_OK);
      storageWritable = true;
    } catch {
      storageWritable = false;
    }

    return res.json({
      status: integrity[0]?.integrity_check === 'ok' && storageWritable ? 'healthy' : 'degraded',
      server_time_utc: new Date().toISOString(),
      tehran_date: getTehranDateString(),
      tehran_jalali_date: formatIsoDateToJalali(getTehranDateString()),
      database: {
        engine: 'SQLite (WAL)',
        integrity: integrity[0]?.integrity_check || 'unknown',
        size_bytes: dbSize,
        migrations,
      },
      storage: {
        writable: storageWritable,
        backups_count: listBackups().length,
        last_backup_at: getSetting(db, 'last_backup_at', ''),
      },
      security: {
        setup_locked: isSetupCompleted(),
        csrf_protection: true,
        rate_limiting: true,
        idempotency_guard: true,
      },
      counts,
    });
  });

  app.get('/api/admin/settings', authGuard, adminGuard, (_req: AuthenticatedRequest, res: Response) => {
    const rows = db.prepare('SELECT key, value, updated_at FROM settings').all() as Array<{
      key: string;
      value: string;
      updated_at: string;
    }>;
    const settings: Record<string, string> = {};
    for (const r of rows) {
      settings[r.key] = r.value;
    }
    return res.json({ settings });
  });

  app.patch('/api/admin/settings', authGuard, adminGuard, (req: AuthenticatedRequest, res: Response) => {
    const allowedKeys = [
      'store_name',
      'store_slogan',
      'store_address',
      'store_landline',
      'store_mobile',
      'session_lifetime_minutes',
      'backup_retention_days',
    ];
    const updates = req.body?.settings;
    if (!updates || typeof updates !== 'object') {
      return res.status(400).json({ error: 'پارامتر تنظیمات نامعتبر است.' });
    }

    const changed: string[] = [];
    for (const key of allowedKeys) {
      if (key in updates && typeof updates[key] === 'string') {
        const val = updates[key].trim().slice(0, 300);
        if (key === 'session_lifetime_minutes') {
          const mins = Number(val);
          if (!Number.isFinite(mins) || mins < 15 || mins > 1440) continue;
        }
        if (key === 'backup_retention_days') {
          const days = Number(val);
          if (!Number.isFinite(days) || days < 1 || days > 365) continue;
        }
        setSetting(db, key, val);
        changed.push(key);
      }
    }

    writeAuditLog(db, {
      actorUserId: req.authUser!.id,
      actorName: req.authUser!.full_name,
      action: 'settings_updated',
      entityType: 'settings',
      entityId: changed.join(','),
      result: 'success',
      details: `به‌روزرسانی تنظیمات: ${changed.join('، ')}`,
      ipAddress: getClientIp(req),
    });

    return res.json({ ok: true, updated: changed });
  });

  // 404 for unknown API routes (never return stack traces or HTML)
  app.use('/api/*', (_req: Request, res: Response) => {
    return res.status(404).json({ error: 'مسیر درخواستی یافت نشد.', code: 'NOT_FOUND' });
  });

  // Global error handler (no stack traces leaked to client)
  app.use((err: unknown, req: AuthenticatedRequest, res: Response, _next: NextFunction) => {
    writeStructuredLog('ERROR', 'unhandled_api_error', {
      request_id: req.requestId,
      user_id: req.authUser?.id ?? null,
      endpoint: `${req.method} ${req.path}`,
      error_code: err instanceof Error ? err.name : 'INTERNAL_ERROR',
    });
    return res.status(500).json({
      error: 'خطای داخلی سرور رخ داد. لطفاً مجدداً تلاش کنید.',
      code: 'INTERNAL_ERROR',
      request_id: req.requestId,
    });
  });

  // =========================================================================
  // 11. FRONTEND SERVING (Vite Dev Middleware or Production Static Bundle)
  // =========================================================================
  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir, { index: false }));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    writeStructuredLog('INFO', 'server_started', { result: `listening_on_${PORT}` });
    console.log(`PartMan CRM V2.0 running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start PartMan CRM server:', err);
  process.exit(1);
});
