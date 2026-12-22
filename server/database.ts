import Database from 'better-sqlite3';
import fs from 'fs';
import path from 'path';

const WORKSPACE_ROOT = process.cwd();

export function resolveStoragePaths() {
  const storageBase = process.env.STORAGE_PATH
    ? path.resolve(process.env.STORAGE_PATH)
    : path.resolve(WORKSPACE_ROOT, 'storage');

  const dbDir = path.join(storageBase, 'database');
  const dbPath = process.env.DB_PATH
    ? path.resolve(process.env.DB_PATH)
    : path.join(dbDir, 'partman.sqlite');

  const logDir = process.env.LOG_PATH
    ? path.resolve(process.env.LOG_PATH)
    : path.join(storageBase, 'logs');

  const backupDir = process.env.BACKUP_PATH
    ? path.resolve(process.env.BACKUP_PATH)
    : path.join(storageBase, 'backups');

  for (const dir of [storageBase, path.dirname(dbPath), logDir, backupDir]) {
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true, mode: 0o750 });
    }
  }

  return { storageBase, dbPath, logDir, backupDir };
}

let dbInstance: Database.Database | null = null;

export function getDb(): Database.Database {
  if (dbInstance) return dbInstance;

  const { dbPath } = resolveStoragePaths();
  const db = new Database(dbPath);

  // Durability & concurrency pragmas
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');
  db.pragma('synchronous = NORMAL');

  runMigrations(db);
  dbInstance = db;
  return db;
}

export function closeDb(): void {
  if (dbInstance) {
    dbInstance.close();
    dbInstance = null;
  }
}

export function runMigrations(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version TEXT PRIMARY KEY,
      applied_at TEXT NOT NULL
    );
  `);

  const applied = new Set(
    (db.prepare('SELECT version FROM schema_migrations').all() as Array<{ version: string }>).map(
      (r) => r.version,
    ),
  );

  const migrations: Array<{ version: string; sql: string }> = [
    {
      version: '001_initial_schema',
      sql: `
        CREATE TABLE IF NOT EXISTS users (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          full_name TEXT NOT NULL,
          username TEXT NOT NULL UNIQUE COLLATE NOCASE,
          password_hash TEXT NOT NULL,
          role TEXT NOT NULL CHECK(role IN ('admin', 'sales_agent')),
          is_active INTEGER NOT NULL DEFAULT 1,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS sessions (
          token_hash TEXT PRIMARY KEY,
          user_id INTEGER NOT NULL,
          csrf_token TEXT NOT NULL,
          ip_address TEXT,
          user_agent TEXT,
          created_at TEXT NOT NULL,
          expires_at TEXT NOT NULL,
          last_seen_at TEXT NOT NULL,
          FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
        );
        CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
        CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires_at);

        CREATE TABLE IF NOT EXISTS contacts (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          sort_order INTEGER NOT NULL,
          full_name TEXT NOT NULL,
          business_name TEXT,
          mobile TEXT NOT NULL UNIQUE,
          secondary_phone TEXT,
          specialty TEXT NOT NULL DEFAULT 'تعیین نشده',
          address TEXT,
          region TEXT,
          vehicle_specialties TEXT,
          general_notes TEXT,
          is_active INTEGER NOT NULL DEFAULT 1,
          created_by INTEGER,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          deactivated_at TEXT,
          deactivation_reason TEXT,
          FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL
        );
        CREATE INDEX IF NOT EXISTS idx_contacts_sort ON contacts(sort_order, id);
        CREATE INDEX IF NOT EXISTS idx_contacts_active ON contacts(is_active);
        CREATE INDEX IF NOT EXISTS idx_contacts_mobile ON contacts(mobile);
        CREATE INDEX IF NOT EXISTS idx_contacts_specialty ON contacts(specialty);

        CREATE TABLE IF NOT EXISTS call_logs (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          contact_id INTEGER NOT NULL,
          user_id INTEGER NOT NULL,
          call_status TEXT NOT NULL CHECK(call_status IN ('no_answer','interested','follow_up','not_interested','purchased')),
          notes TEXT,
          logged_at_utc TEXT NOT NULL,
          local_call_date TEXT NOT NULL,
          follow_up_at TEXT,
          request_id TEXT NOT NULL,
          FOREIGN KEY (contact_id) REFERENCES contacts(id) ON DELETE RESTRICT,
          FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE RESTRICT,
          UNIQUE(contact_id, local_call_date)
        );
        CREATE INDEX IF NOT EXISTS idx_call_logs_date ON call_logs(local_call_date);
        CREATE INDEX IF NOT EXISTS idx_call_logs_contact ON call_logs(contact_id, logged_at_utc DESC);
        CREATE INDEX IF NOT EXISTS idx_call_logs_user ON call_logs(user_id, local_call_date);
        CREATE INDEX IF NOT EXISTS idx_call_logs_status ON call_logs(call_status);
        CREATE INDEX IF NOT EXISTS idx_call_logs_followup ON call_logs(follow_up_at);

        CREATE TABLE IF NOT EXISTS call_log_corrections (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          call_log_id INTEGER NOT NULL,
          admin_user_id INTEGER NOT NULL,
          previous_status TEXT NOT NULL,
          corrected_status TEXT NOT NULL CHECK(corrected_status IN ('no_answer','interested','follow_up','not_interested','purchased')),
          previous_notes TEXT,
          corrected_notes TEXT,
          reason TEXT NOT NULL,
          created_at TEXT NOT NULL,
          FOREIGN KEY (call_log_id) REFERENCES call_logs(id) ON DELETE RESTRICT,
          FOREIGN KEY (admin_user_id) REFERENCES users(id) ON DELETE RESTRICT
        );
        CREATE INDEX IF NOT EXISTS idx_corrections_log ON call_log_corrections(call_log_id);

        CREATE TABLE IF NOT EXISTS contact_status_history (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          contact_id INTEGER NOT NULL,
          is_active INTEGER NOT NULL,
          reason TEXT,
          changed_by INTEGER,
          local_date TEXT NOT NULL,
          changed_at_utc TEXT NOT NULL,
          FOREIGN KEY (contact_id) REFERENCES contacts(id) ON DELETE RESTRICT,
          FOREIGN KEY (changed_by) REFERENCES users(id) ON DELETE SET NULL
        );
        CREATE INDEX IF NOT EXISTS idx_status_history_contact ON contact_status_history(contact_id, changed_at_utc);
        CREATE INDEX IF NOT EXISTS idx_status_history_date ON contact_status_history(local_date);

        CREATE TABLE IF NOT EXISTS daily_queue_snapshots (
          local_date TEXT PRIMARY KEY,
          eligible_count INTEGER NOT NULL,
          eligible_contact_ids TEXT NOT NULL,
          created_at_utc TEXT NOT NULL,
          updated_at_utc TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS idempotency_requests (
          idempotency_key TEXT PRIMARY KEY,
          user_id INTEGER NOT NULL,
          endpoint TEXT NOT NULL,
          request_hash TEXT NOT NULL,
          response_status INTEGER NOT NULL,
          response_body TEXT NOT NULL,
          created_at TEXT NOT NULL,
          FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
        );
        CREATE INDEX IF NOT EXISTS idx_idempotency_created ON idempotency_requests(created_at);

        CREATE TABLE IF NOT EXISTS audit_logs (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          created_at TEXT NOT NULL,
          actor_user_id INTEGER,
          actor_name TEXT,
          action TEXT NOT NULL,
          entity_type TEXT NOT NULL,
          entity_id TEXT,
          result TEXT NOT NULL CHECK(result IN ('success', 'failure', 'denied')),
          details TEXT,
          ip_address TEXT
        );
        CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_logs(created_at DESC);
        CREATE INDEX IF NOT EXISTS idx_audit_action ON audit_logs(action);

        CREATE TABLE IF NOT EXISTS login_attempts (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          username_key TEXT NOT NULL,
          ip_address TEXT NOT NULL,
          attempted_at TEXT NOT NULL,
          succeeded INTEGER NOT NULL DEFAULT 0
        );
        CREATE INDEX IF NOT EXISTS idx_login_attempts_lookup ON login_attempts(username_key, ip_address, attempted_at);

        CREATE TABLE IF NOT EXISTS settings (
          key TEXT PRIMARY KEY,
          value TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
      `,
    },
  ];

  const applyTx = db.transaction((migration: { version: string; sql: string }) => {
    db.exec(migration.sql);
    db.prepare('INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)').run(
      migration.version,
      new Date().toISOString(),
    );
  });

  for (const m of migrations) {
    if (!applied.has(m.version)) {
      applyTx(m);
    }
  }

  // Ensure default settings rows exist
  const now = new Date().toISOString();
  const defaultSettings: Record<string, string> = {
    app_name: 'PartMan CRM',
    store_name: 'فروشگاه پارت‌من',
    store_slogan: 'مرجع تخصصی قطعات ماشین‌های چینی',
    store_address: 'مشهد، بلوار معلم، بین معلم ۵۳ و میدان دانش، فروشگاه پارت‌من',
    store_landline: '05191551600',
    store_mobile: '09982151600',
    timezone: 'Asia/Tehran',
    session_lifetime_minutes: String(Number(process.env.SESSION_LIFETIME) || 120),
    backup_retention_days: String(Number(process.env.BACKUP_RETENTION_DAYS) || 30),
    setup_completed: 'false',
    seeded_v2: 'false',
    last_backup_at: '',
    last_backup_status: 'never',
  };

  const insertSetting = db.prepare(
    'INSERT OR IGNORE INTO settings (key, value, updated_at) VALUES (?, ?, ?)',
  );
  for (const [k, v] of Object.entries(defaultSettings)) {
    insertSetting.run(k, v, now);
  }
}

export function getSetting(db: Database.Database, key: string, fallback = ''): string {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as
    | { value: string }
    | undefined;
  return row ? row.value : fallback;
}

export function setSetting(db: Database.Database, key: string, value: string): void {
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
  ).run(key, value, now);
}
