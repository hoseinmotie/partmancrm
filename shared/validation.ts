import { CALL_STATUS_LIST, type CallStatus } from './types.ts';

export const VALIDATION_LIMITS = {
  FULL_NAME_MIN: 1,
  FULL_NAME_MAX: 120,
  BUSINESS_NAME_MAX: 150,
  ADDRESS_MAX: 500,
  REGION_MAX: 120,
  VEHICLE_SPECIALTIES_MAX: 250,
  NOTES_MAX: 2000,
  SPECIALTY_MAX: 80,
  DEACTIVATION_REASON_MAX: 300,
  USERNAME_MIN: 3,
  USERNAME_MAX: 40,
  PASSWORD_MIN: 8,
  PASSWORD_MAX: 128,
} as const;

const PERSIAN_DIGITS = ['۰', '۱', '۲', '۳', '۴', '۵', '۶', '۷', '۸', '۹'];
const ARABIC_DIGITS = ['٠', '١', '٢', '٣', '٤', '٥', '٦', '٧', '٨', '٩'];

/**
 * Convert Persian and Arabic numerals to standard Latin digits 0-9.
 */
export function toLatinDigits(input: string): string {
  if (!input) return '';
  let result = input;
  for (let i = 0; i < 10; i++) {
    result = result.replaceAll(PERSIAN_DIGITS[i], String(i));
    result = result.replaceAll(ARABIC_DIGITS[i], String(i));
  }
  return result;
}

/**
 * Normalize Iranian mobile numbers:
 * - Converts Persian/Arabic digits to Latin
 * - Strips spaces, dashes, parentheses, dots
 * - Converts +989..., 00989..., 989..., 9... (10 digits) -> 09...
 */
export function normalizeIranMobile(raw: string): string {
  const latin = toLatinDigits(raw).trim();
  const cleaned = latin.replace(/[\s\-().\u200c\u200f\u202a-\u202e]/g, '');

  if (cleaned.startsWith('+98')) {
    const rest = cleaned.slice(3);
    return rest.startsWith('0') ? rest : `0${rest}`;
  }
  if (cleaned.startsWith('0098')) {
    const rest = cleaned.slice(4);
    return rest.startsWith('0') ? rest : `0${rest}`;
  }
  if (cleaned.startsWith('98') && cleaned.length === 12) {
    return `0${cleaned.slice(2)}`;
  }
  if (cleaned.startsWith('9') && cleaned.length === 10) {
    return `0${cleaned}`;
  }
  return cleaned;
}

export const IRAN_MOBILE_REGEX = /^09[0-9]{9}$/;

export function isValidIranMobile(normalized: string): boolean {
  return IRAN_MOBILE_REGEX.test(normalized);
}

export function normalizeOptionalPhone(raw?: string | null): string | null {
  if (!raw || !raw.trim()) return null;
  const latin = toLatinDigits(raw).replace(/[\s\-().\u200c\u200f]/g, '');
  if (!latin) return null;
  if (latin.startsWith('+98') || latin.startsWith('0098')) {
    return normalizeIranMobile(latin);
  }
  return latin;
}

export function isValidCallStatus(status: unknown): status is CallStatus {
  return typeof status === 'string' && CALL_STATUS_LIST.some((s) => s.value === status);
}

export interface ContactInput {
  full_name: string;
  mobile: string;
  specialty?: string;
  business_name?: string | null;
  secondary_phone?: string | null;
  address?: string | null;
  region?: string | null;
  vehicle_specialties?: string | null;
  general_notes?: string | null;
}

export interface ValidationResult<T> {
  ok: boolean;
  errors: Record<string, string>;
  data?: T;
}

export function validateContactInput(input: Partial<ContactInput>): ValidationResult<{
  full_name: string;
  mobile: string;
  specialty: string;
  business_name: string | null;
  secondary_phone: string | null;
  address: string | null;
  region: string | null;
  vehicle_specialties: string | null;
  general_notes: string | null;
}> {
  const errors: Record<string, string> = {};

  const fullName = typeof input.full_name === 'string' ? input.full_name.trim() : '';
  if (fullName.length < VALIDATION_LIMITS.FULL_NAME_MIN) {
    errors.full_name = 'نام مخاطب الزامی است.';
  } else if (fullName.length > VALIDATION_LIMITS.FULL_NAME_MAX) {
    errors.full_name = `نام مخاطب نباید بیشتر از ${VALIDATION_LIMITS.FULL_NAME_MAX} کاراکتر باشد.`;
  }

  const rawMobile = typeof input.mobile === 'string' ? input.mobile : '';
  const mobile = normalizeIranMobile(rawMobile);
  if (!mobile) {
    errors.mobile = 'شماره موبایل الزامی است.';
  } else if (!isValidIranMobile(mobile)) {
    errors.mobile = 'شماره موبایل معتبر ایران وارد کنید (مثال: 09150000000).';
  }

  const specialtyRaw = typeof input.specialty === 'string' ? input.specialty.trim() : '';
  const specialty = specialtyRaw || 'تعیین نشده';
  if (specialty.length > VALIDATION_LIMITS.SPECIALTY_MAX) {
    errors.specialty = `عنوان تخصص نباید بیشتر از ${VALIDATION_LIMITS.SPECIALTY_MAX} کاراکتر باشد.`;
  }

  const businessName =
    typeof input.business_name === 'string' && input.business_name.trim()
      ? input.business_name.trim()
      : null;
  if (businessName && businessName.length > VALIDATION_LIMITS.BUSINESS_NAME_MAX) {
    errors.business_name = `نام تعمیرگاه نباید بیشتر از ${VALIDATION_LIMITS.BUSINESS_NAME_MAX} کاراکتر باشد.`;
  }

  const secondaryPhone = normalizeOptionalPhone(input.secondary_phone);
  if (secondaryPhone && !/^[0-9]{7,15}$/.test(secondaryPhone)) {
    errors.secondary_phone = 'شماره تماس دوم معتبر نیست (۷ تا ۱۵ رقم).';
  }

  const address =
    typeof input.address === 'string' && input.address.trim() ? input.address.trim() : null;
  if (address && address.length > VALIDATION_LIMITS.ADDRESS_MAX) {
    errors.address = `آدرس نباید بیشتر از ${VALIDATION_LIMITS.ADDRESS_MAX} کاراکتر باشد.`;
  }

  const region =
    typeof input.region === 'string' && input.region.trim() ? input.region.trim() : null;
  if (region && region.length > VALIDATION_LIMITS.REGION_MAX) {
    errors.region = `منطقه فعالیت نباید بیشتر از ${VALIDATION_LIMITS.REGION_MAX} کاراکتر باشد.`;
  }

  const vehicleSpecialties =
    typeof input.vehicle_specialties === 'string' && input.vehicle_specialties.trim()
      ? input.vehicle_specialties.trim()
      : null;
  if (vehicleSpecialties && vehicleSpecialties.length > VALIDATION_LIMITS.VEHICLE_SPECIALTIES_MAX) {
    errors.vehicle_specialties = `خودروهای تخصصی نباید بیشتر از ${VALIDATION_LIMITS.VEHICLE_SPECIALTIES_MAX} کاراکتر باشد.`;
  }

  const generalNotes =
    typeof input.general_notes === 'string' && input.general_notes.trim()
      ? input.general_notes.trim()
      : null;
  if (generalNotes && generalNotes.length > VALIDATION_LIMITS.NOTES_MAX) {
    errors.general_notes = `توضیحات نباید بیشتر از ${VALIDATION_LIMITS.NOTES_MAX} کاراکتر باشد.`;
  }

  if (Object.keys(errors).length > 0) {
    return { ok: false, errors };
  }

  return {
    ok: true,
    errors: {},
    data: {
      full_name: fullName,
      mobile,
      specialty,
      business_name: businessName,
      secondary_phone: secondaryPhone,
      address,
      region,
      vehicle_specialties: vehicleSpecialties,
      general_notes: generalNotes,
    },
  };
}

export function validateCallLogInput(input: {
  contact_id?: unknown;
  call_status?: unknown;
  notes?: unknown;
  follow_up_at?: unknown;
  client_queue_date?: unknown;
}): ValidationResult<{
  contact_id: number;
  call_status: CallStatus;
  notes: string | null;
  follow_up_at: string | null;
  client_queue_date: string | null;
}> {
  const errors: Record<string, string> = {};

  const contactId = Number(input.contact_id);
  if (!Number.isInteger(contactId) || contactId <= 0) {
    errors.contact_id = 'شناسه مخاطب نامعتبر است.';
  }

  if (!isValidCallStatus(input.call_status)) {
    errors.call_status = 'لطفاً یکی از ۵ نتیجه مجاز تماس را انتخاب کنید.';
  }

  const notes =
    typeof input.notes === 'string' && input.notes.trim() ? input.notes.trim() : null;
  if (notes && notes.length > VALIDATION_LIMITS.NOTES_MAX) {
    errors.notes = `توضیحات مکالمه نباید بیشتر از ${VALIDATION_LIMITS.NOTES_MAX} کاراکتر باشد.`;
  }

  let followUpAt: string | null = null;
  if (typeof input.follow_up_at === 'string' && input.follow_up_at.trim()) {
    const cleaned = input.follow_up_at.trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(cleaned)) {
      errors.follow_up_at = 'فرمت تاریخ پیگیری نامعتبر است.';
    } else {
      followUpAt = cleaned;
    }
  }

  let clientQueueDate: string | null = null;
  if (typeof input.client_queue_date === 'string' && input.client_queue_date.trim()) {
    if (/^\d{4}-\d{2}-\d{2}$/.test(input.client_queue_date.trim())) {
      clientQueueDate = input.client_queue_date.trim();
    }
  }

  if (Object.keys(errors).length > 0) {
    return { ok: false, errors };
  }

  return {
    ok: true,
    errors: {},
    data: {
      contact_id: contactId,
      call_status: input.call_status as CallStatus,
      notes,
      follow_up_at: followUpAt,
      client_queue_date: clientQueueDate,
    },
  };
}

export function validatePasswordStrength(password: string): string | null {
  if (typeof password !== 'string' || password.length < VALIDATION_LIMITS.PASSWORD_MIN) {
    return `رمز عبور باید حداقل ${VALIDATION_LIMITS.PASSWORD_MIN} کاراکتر باشد.`;
  }
  if (password.length > VALIDATION_LIMITS.PASSWORD_MAX) {
    return `رمز عبور نباید بیشتر از ${VALIDATION_LIMITS.PASSWORD_MAX} کاراکتر باشد.`;
  }
  if (!/[A-Za-z]/.test(password) || !/[0-9]/.test(password)) {
    return 'رمز عبور باید شامل حداقل یک حرف انگلیسی و یک عدد باشد.';
  }
  return null;
}
