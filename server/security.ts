import crypto from 'crypto';
import type { NextFunction, Request, Response } from 'express';
import fs from 'fs';
import path from 'path';
import type Database from 'better-sqlite3';
import { resolveStoragePaths } from './database.ts';
import type { AuthUser } from '../shared/types.ts';

// ---------------------------------------------------------------------------
// Password Hashing (scrypt + random salt + timing-safe compare)
// ---------------------------------------------------------------------------
const SCRYPT_KEYLEN = 64;
const SCRYPT_PARAMS = { N: 16384, r: 8, p: 1 };

export function hashPassword(plain: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(plain, salt, SCRYPT_KEYLEN, SCRYPT_PARAMS).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

export function verifyPassword(plain: string, storedHash: string): boolean {
  const parts = storedHash.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, expectedHex] = parts;
  const expectedBuf = Buffer.from(expectedHex, 'hex');
  const actualBuf = crypto.scryptSync(plain, salt, expectedBuf.length, SCRYPT_PARAMS);
  if (expectedBuf.length !== actualBuf.length) return false;
  return crypto.timingSafeEqual(expectedBuf, actualBuf);
}

export function generateOpaqueToken(bytes = 32): string {
  return crypto.randomBytes(bytes).toString('hex');
}

export function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

// ---------------------------------------------------------------------------
// Structured Server Logging with Rotation & PII Redaction
// ---------------------------------------------------------------------------
export type LogLevel = 'INFO' | 'WARNING' | 'ERROR' | 'CRITICAL';

const MAX_LOG_FILE_BYTES = 5 * 1024 * 1024; // 5MB rotation threshold

export function writeStructuredLog(
  level: LogLevel,
  event: string,
  meta: {
    request_id?: string;
    user_id?: number | null;
    contact_id?: number | null;
    endpoint?: string;
    error_code?: string;
    duration_ms?: number;
    result?: string;
  } = {},
): void {
  try {
    const { logDir } = resolveStoragePaths();
    const logFile = path.join(logDir, 'partman-crm.log');

    // Simple size-based rotation
    if (fs.existsSync(logFile)) {
      const stat = fs.statSync(logFile);
      if (stat.size >= MAX_LOG_FILE_BYTES) {
        const rotated = path.join(
          logDir,
          `partman-crm-${new Date().toISOString().replace(/[:.]/g, '-')}.log`,
        );
        fs.renameSync(logFile, rotated);
      }
    }

    const entry = {
      timestamp: new Date().toISOString(),
      level,
      event,
      request_id: meta.request_id ?? null,
      user_id: meta.user_id ?? null,
      contact_id: meta.contact_id ?? null,
      endpoint: meta.endpoint ?? null,
      error_code: meta.error_code ?? null,
      duration_ms: meta.duration_ms ?? null,
      result: meta.result ?? null,
    };

    fs.appendFileSync(logFile, `${JSON.stringify(entry)}\n`, { encoding: 'utf8', mode: 0o640 });
  } catch {
    // Avoid crashing operational flow on log write failure
  }
}

// ---------------------------------------------------------------------------
// Audit Log Writer (never records passwords, tokens, or full phone numbers)
// ---------------------------------------------------------------------------
export function writeAuditLog(
  db: Database.Database,
  params: {
    actorUserId: number | null;
    actorName: string | null;
    action: string;
    entityType: string;
    entityId?: string | number | null;
    result: 'success' | 'failure' | 'denied';
    details?: string | null;
    ipAddress?: string | null;
  },
): void {
  try {
    db.prepare(
      `INSERT INTO audit_logs (
        created_at, actor_user_id, actor_name, action, entity_type, entity_id, result, details, ip_address
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      new Date().toISOString(),
      params.actorUserId,
      params.actorName,
      params.action,
      params.entityType,
      params.entityId !== undefined && params.entityId !== null ? String(params.entityId) : null,
      params.result,
      params.details ?? null,
      params.ipAddress ?? null,
    );
  } catch (err) {
    writeStructuredLog('ERROR', 'audit_log_write_failed', {
      error_code: err instanceof Error ? err.name : 'AUDIT_ERR',
    });
  }
}

// ---------------------------------------------------------------------------
// Client IP Extraction (respects TRUST_PROXY only when explicitly enabled)
// ---------------------------------------------------------------------------
export function getClientIp(req: Request): string {
  if (process.env.TRUST_PROXY === 'true') {
    const xff = req.headers['x-forwarded-for'];
    if (typeof xff === 'string' && xff.trim()) {
      return xff.split(',')[0].trim();
    }
  }
  return req.socket?.remoteAddress || 'unknown';
}

// ---------------------------------------------------------------------------
// Persistent Login Rate Limiting (5 failed attempts in 15 min per user + IP)
// ---------------------------------------------------------------------------
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_MAX_FAILURES = 5;

export function checkLoginRateLimit(
  db: Database.Database,
  username: string,
  ipAddress: string,
): { allowed: boolean; retryAfterSeconds: number } {
  const cutoffIso = new Date(Date.now() - LOGIN_WINDOW_MS).toISOString();
  const normalizedUser = username.trim().toLowerCase();

  const row = db
    .prepare(
      `SELECT COUNT(*) AS cnt, MIN(attempted_at) AS oldest
       FROM login_attempts
       WHERE username_key = ? AND ip_address = ? AND succeeded = 0 AND attempted_at >= ?`,
    )
    .get(normalizedUser, ipAddress, cutoffIso) as { cnt: number; oldest: string | null };

  if (row.cnt >= LOGIN_MAX_FAILURES) {
    const oldestMs = row.oldest ? new Date(row.oldest).getTime() : Date.now();
    const retryAfterSeconds = Math.max(
      1,
      Math.ceil((oldestMs + LOGIN_WINDOW_MS - Date.now()) / 1000),
    );
    return { allowed: false, retryAfterSeconds };
  }
  return { allowed: true, retryAfterSeconds: 0 };
}

export function recordLoginAttempt(
  db: Database.Database,
  username: string,
  ipAddress: string,
  succeeded: boolean,
): void {
  const normalizedUser = username.trim().toLowerCase();
  db.prepare(
    `INSERT INTO login_attempts (username_key, ip_address, attempted_at, succeeded)
     VALUES (?, ?, ?, ?)`,
  ).run(normalizedUser, ipAddress, new Date().toISOString(), succeeded ? 1 : 0);

  if (succeeded) {
    // Clear recent failures for this username + IP upon valid login
    db.prepare(
      `DELETE FROM login_attempts WHERE username_key = ? AND ip_address = ? AND succeeded = 0`,
    ).run(normalizedUser, ipAddress);
  }
}

// ---------------------------------------------------------------------------
// In-Memory Operational Rate Limiter (Calls, Contacts, Reads, Exports)
// ---------------------------------------------------------------------------
interface BucketState {
  count: number;
  resetAt: number;
}

const rateBuckets = new Map<string, BucketState>();

export function createRateLimiter(options: {
  namespace: string;
  maxRequests: number;
  windowMs: number;
}) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    const identity = req.authUser ? `u:${req.authUser.id}` : `ip:${getClientIp(req)}`;
    const key = `${options.namespace}:${identity}`;
    const now = Date.now();
    const current = rateBuckets.get(key);

    if (!current || now >= current.resetAt) {
      rateBuckets.set(key, { count: 1, resetAt: now + options.windowMs });
      return next();
    }

    if (current.count >= options.maxRequests) {
      const retryAfter = Math.max(1, Math.ceil((current.resetAt - now) / 1000));
      res.setHeader('Retry-After', String(retryAfter));
      return res.status(429).json({
        error: 'تعداد درخواست‌های شما بیش از حد مجاز است. لطفاً چند لحظه صبر کنید و دوباره تلاش کنید.',
        code: 'RATE_LIMITED',
        retry_after_seconds: retryAfter,
      });
    }

    current.count += 1;
    return next();
  };
}

// ---------------------------------------------------------------------------
// Session Cookie Parsing & Creation
// ---------------------------------------------------------------------------
export const SESSION_COOKIE_NAME = 'partman_sid';

export function parseCookieHeader(cookieHeader?: string): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const pair of cookieHeader.split(';')) {
    const idx = pair.indexOf('=');
    if (idx === -1) continue;
    const key = pair.slice(0, idx).trim();
    const val = pair.slice(idx + 1).trim();
    if (key) {
      try {
        out[key] = decodeURIComponent(val);
      } catch {
        out[key] = val;
      }
    }
  }
  return out;
}

export function isHttpsRequest(req: Request): boolean {
  const xfProto = req.headers['x-forwarded-proto'];
  if (typeof xfProto === 'string' && xfProto.toLowerCase().includes('https')) {
    return true;
  }
  return req.secure === true;
}

export function setSessionCookie(
  req: Request,
  res: Response,
  rawToken: string,
  maxAgeSeconds: number,
): void {
  const secure = isHttpsRequest(req);
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(rawToken)}`,
    'Path=/',
    'HttpOnly',
    `Max-Age=${maxAgeSeconds}`,
  ];
  if (secure) {
    // Compatible with HTTPS iframe preview (AI Studio) and HTTPS production
    parts.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

export function clearSessionCookie(req: Request, res: Response): void {
  const secure = isHttpsRequest(req);
  const parts = [
    `${SESSION_COOKIE_NAME}=`,
    'Path=/',
    'HttpOnly',
    'Max-Age=0',
  ];
  if (secure) {
    parts.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

// ---------------------------------------------------------------------------
// Express Authenticated Request Extension & Middleware
// ---------------------------------------------------------------------------
export interface AuthenticatedRequest extends Request {
  requestId?: string;
  authUser?: AuthUser;
  sessionTokenHash?: string;
  sessionCsrfToken?: string;
  authViaCookie?: boolean;
}

export function securityHeadersMiddleware(req: Request, res: Response, next: NextFunction): void {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');

  if (req.path.startsWith('/api/')) {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    res.setHeader('Pragma', 'no-cache');
  }

  if (isHttpsRequest(req) && process.env.APP_ENV === 'production') {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }

  next();
}

export function extractSessionToken(req: Request): { token: string | null; viaCookie: boolean } {
  const authHeader = req.headers.authorization;
  if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice(7).trim();
    if (token) return { token, viaCookie: false };
  }
  const cookies = parseCookieHeader(req.headers.cookie);
  if (cookies[SESSION_COOKIE_NAME]) {
    return { token: cookies[SESSION_COOKIE_NAME], viaCookie: true };
  }
  return { token: null, viaCookie: false };
}

export function requireAuth(db: Database.Database) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    const { token, viaCookie } = extractSessionToken(req);
    if (!token) {
      return res.status(401).json({
        error: 'برای دسترسی به این بخش ابتدا وارد سامانه شوید.',
        code: 'UNAUTHORIZED',
      });
    }

    const tokenHash = sha256Hex(token);
    const nowIso = new Date().toISOString();

    const row = db
      .prepare(
        `SELECT s.token_hash, s.csrf_token, s.expires_at,
                u.id, u.full_name, u.username, u.role, u.is_active, u.created_at, u.updated_at
         FROM sessions s
         INNER JOIN users u ON u.id = s.user_id
         WHERE s.token_hash = ?`,
      )
      .get(tokenHash) as
      | {
          token_hash: string;
          csrf_token: string;
          expires_at: string;
          id: number;
          full_name: string;
          username: string;
          role: 'admin' | 'sales_agent';
          is_active: number;
          created_at: string;
          updated_at: string;
        }
      | undefined;

    if (!row || row.expires_at <= nowIso || row.is_active !== 1) {
      if (row) {
        db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);
      }
      return res.status(401).json({
        error: 'نشست کاربری شما منقضی یا غیرفعال شده است. لطفاً مجدداً وارد شوید.',
        code: 'SESSION_EXPIRED',
      });
    }

    // Verify CSRF & Origin on state-changing requests
    const isMutating = !['GET', 'HEAD', 'OPTIONS'].includes(req.method.toUpperCase());
    if (isMutating) {
      const providedCsrf = req.headers['x-csrf-token'];
      const requestedWith = req.headers['x-requested-with'];
      const origin = req.headers.origin;
      const expectedHost = (req.headers['x-forwarded-host'] || req.headers.host || '')
        .toString()
        .split(',')[0]
        .trim();

      if (origin && expectedHost) {
        try {
          const originHost = new URL(origin).host;
          if (originHost !== expectedHost) {
            return res.status(403).json({
              error: 'درخواست نامعتبر از مبدأ غیرمجاز رد شد.',
              code: 'ORIGIN_MISMATCH',
            });
          }
        } catch {
          return res.status(403).json({
            error: 'مبدأ درخواست معتبر نیست.',
            code: 'INVALID_ORIGIN',
          });
        }
      }

      if (viaCookie && requestedWith !== 'PartMan-CRM') {
        return res.status(403).json({
          error: 'هدر امنیتی درخواست ارسال نشده است.',
          code: 'MISSING_SECURITY_HEADER',
        });
      }

      if (typeof providedCsrf !== 'string' || providedCsrf !== row.csrf_token) {
        return res.status(403).json({
          error: 'توکن امنیتی (CSRF) معتبر نیست. صفحه را تازه‌سازی کنید.',
          code: 'CSRF_INVALID',
        });
      }
    }

    // Update last_seen_at opportunistically
    db.prepare('UPDATE sessions SET last_seen_at = ? WHERE token_hash = ?').run(nowIso, tokenHash);

    req.authUser = {
      id: row.id,
      full_name: row.full_name,
      username: row.username,
      role: row.role,
      is_active: row.is_active === 1,
      created_at: row.created_at,
      updated_at: row.updated_at,
    };
    req.sessionTokenHash = tokenHash;
    req.sessionCsrfToken = row.csrf_token;
    req.authViaCookie = viaCookie;

    return next();
  };
}

export function requireAdmin(db: Database.Database) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    if (!req.authUser) {
      return res.status(401).json({ error: 'احراز هویت الزامی است.', code: 'UNAUTHORIZED' });
    }
    if (req.authUser.role !== 'admin') {
      writeAuditLog(db, {
        actorUserId: req.authUser.id,
        actorName: req.authUser.full_name,
        action: 'unauthorized_admin_access',
        entityType: 'route',
        entityId: req.path,
        result: 'denied',
        details: `دسترسی غیرمجاز کارشناس به مسیر ${req.method} ${req.path}`,
        ipAddress: getClientIp(req),
      });
      return res.status(403).json({
        error: 'شما مجوز انجام این عملیات مدیریتی را ندارید.',
        code: 'FORBIDDEN',
      });
    }
    return next();
  };
}

// ---------------------------------------------------------------------------
// Safe CSV Builder (UTF-8 BOM + Formula Injection Protection)
// ---------------------------------------------------------------------------
export function sanitizeCsvCell(value: unknown): string {
  if (value === null || value === undefined) return '""';
  let str = String(value);
  // Prevent CSV formula injection (=, +, -, @, tab, CR)
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  const escaped = str.replaceAll('"', '""');
  return `"${escaped}"`;
}

export function buildUtf8BomCsv(headers: string[], rows: Array<Array<unknown>>): string {
  const headerLine = headers.map(sanitizeCsvCell).join(',');
  const dataLines = rows.map((row) => row.map(sanitizeCsvCell).join(','));
  return `\uFEFF${[headerLine, ...dataLines].join('\r\n')}\r\n`;
}

// ---------------------------------------------------------------------------
// Safe Path Confinement Helper for Backups
// ---------------------------------------------------------------------------
export function resolveSafeBackupFilePath(filename: string): string | null {
  const { backupDir } = resolveStoragePaths();
  // Strict filename allowlist
  if (!/^[a-zA-Z0-9._-]+$/.test(filename)) return null;
  const resolved = path.resolve(backupDir, filename);
  if (!resolved.startsWith(backupDir + path.sep)) return null;
  return resolved;
}
