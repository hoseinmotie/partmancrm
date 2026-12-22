import type Database from 'better-sqlite3';
import { getTehranDateString } from '../shared/jalali.ts';
import { getSetting, setSetting } from './database.ts';

/**
 * Confidential initial 29 contacts for PartMan CRM V2.0.
 * Kept strictly server-side (never imported by client bundles).
 * Exact order and data per section 22 specification.
 */
interface SeedContact {
  sort_order: number;
  full_name: string;
  mobile: string;
  specialty: string;
}

const INITIAL_CONTACTS_V2: readonly SeedContact[] = [
  { sort_order: 1, full_name: 'موحد', mobile: '09152250574', specialty: 'برق خودرو' },
  { sort_order: 2, full_name: 'حسنی', mobile: '09372544041', specialty: 'جلوبندی' },
  { sort_order: 3, full_name: 'دباغ', mobile: '09159035643', specialty: 'مکانیکی' },
  { sort_order: 4, full_name: 'توکلی', mobile: '09151212802', specialty: 'تعیین نشده' },
  { sort_order: 5, full_name: 'مرادی', mobile: '09153203405', specialty: 'تعیین نشده' },
  { sort_order: 6, full_name: 'قرایی', mobile: '09156568001', specialty: 'تعیین نشده' },
  { sort_order: 7, full_name: 'ابرومند', mobile: '09151135275', specialty: 'تعیین نشده' },
  { sort_order: 8, full_name: 'قوتی', mobile: '09022069994', specialty: 'تعیین نشده' },
  { sort_order: 9, full_name: 'سنگین', mobile: '09302388297', specialty: 'تعیین نشده' },
  { sort_order: 10, full_name: 'حسین زاده', mobile: '09154772429', specialty: 'تعیین نشده' },
  { sort_order: 11, full_name: 'سلطانی', mobile: '09151206635', specialty: 'تعیین نشده' },
  { sort_order: 12, full_name: 'آزاد نیا', mobile: '09152711677', specialty: 'تعیین نشده' },
  { sort_order: 13, full_name: 'همتی', mobile: '09300337720', specialty: 'تعیین نشده' },
  { sort_order: 14, full_name: 'رمزی', mobile: '09155014435', specialty: 'تعیین نشده' },
  { sort_order: 15, full_name: 'دلاور', mobile: '09961447079', specialty: 'تعیین نشده' },
  { sort_order: 16, full_name: 'حسن نژاد', mobile: '09388024622', specialty: 'تعیین نشده' },
  { sort_order: 17, full_name: 'حسن زاده', mobile: '09158588706', specialty: 'نقاشی خودرو' },
  { sort_order: 18, full_name: 'صافکاری بدون نام', mobile: '09153041066', specialty: 'صافکاری' },
  { sort_order: 19, full_name: 'مجید', mobile: '09151117544', specialty: 'صافکاری' },
  { sort_order: 20, full_name: 'مقدم', mobile: '09151209871', specialty: 'صافکاری' },
  { sort_order: 21, full_name: 'خدمات خودرویی ۱', mobile: '09056351443', specialty: 'خدمات خودرویی' },
  { sort_order: 22, full_name: 'صمدی', mobile: '09154865787', specialty: 'تعیین نشده' },
  { sort_order: 23, full_name: 'خورشیدی', mobile: '09364282204', specialty: 'صافکاری' },
  { sort_order: 24, full_name: 'اناری', mobile: '09153037976', specialty: 'صافکاری' },
  { sort_order: 25, full_name: 'جلال', mobile: '09155138995', specialty: 'صافکاری' },
  { sort_order: 26, full_name: 'سید', mobile: '09159755349', specialty: 'صافکاری' },
  { sort_order: 27, full_name: 'خدمات خودرویی ۲', mobile: '09158911486', specialty: 'خدمات خودرویی' },
  { sort_order: 28, full_name: 'سجادی', mobile: '09384375811', specialty: 'صافکاری' },
  { sort_order: 29, full_name: 'خدمات خودرویی ۳', mobile: '09158713549', specialty: 'خدمات خودرویی' },
];

export const INITIAL_CONTACT_COUNT = INITIAL_CONTACTS_V2.length;

/**
 * Idempotently seeds the 29 initial contacts once during initial setup.
 * Re-running never creates duplicate records.
 */
export function seedInitialContacts(db: Database.Database, createdByUserId: number | null): {
  inserted: number;
  alreadySeeded: boolean;
} {
  if (getSetting(db, 'seeded_v2') === 'true') {
    return { inserted: 0, alreadySeeded: true };
  }

  const now = new Date().toISOString();
  const today = getTehranDateString();

  const insertContact = db.prepare(`
    INSERT OR IGNORE INTO contacts (
      sort_order, full_name, mobile, specialty, is_active, created_by, created_at, updated_at
    ) VALUES (?, ?, ?, ?, 1, ?, ?, ?)
  `);

  const insertHistory = db.prepare(`
    INSERT INTO contact_status_history (
      contact_id, is_active, reason, changed_by, local_date, changed_at_utc
    ) VALUES (?, 1, 'ثبت اولیه بانک مخاطبان', ?, ?, ?)
  `);

  let inserted = 0;

  const tx = db.transaction(() => {
    for (const c of INITIAL_CONTACTS_V2) {
      const result = insertContact.run(
        c.sort_order,
        c.full_name,
        c.mobile,
        c.specialty,
        createdByUserId,
        now,
        now,
      );
      if (result.changes > 0) {
        inserted++;
        insertHistory.run(result.lastInsertRowid, createdByUserId, today, now);
      }
    }
    setSetting(db, 'seeded_v2', 'true');
  });

  tx();
  return { inserted, alreadySeeded: false };
}
