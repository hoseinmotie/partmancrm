export type UserRole = 'admin' | 'sales_agent';

export type CallStatus =
  | 'no_answer'
  | 'interested'
  | 'follow_up'
  | 'not_interested'
  | 'purchased';

export interface CallStatusMeta {
  value: CallStatus;
  label: string;
  shortLabel: string;
  color: string;
  bgClass: string;
  borderClass: string;
  textClass: string;
  activeBgClass: string;
  isAnswered: boolean;
}

export const CALL_STATUS_LIST: CallStatusMeta[] = [
  {
    value: 'no_answer',
    label: 'پاسخ نداد',
    shortLabel: 'پاسخ نداد',
    color: '#64748B',
    bgClass: 'bg-slate-50',
    borderClass: 'border-slate-300',
    textClass: 'text-slate-700',
    activeBgClass: 'bg-slate-700 text-white border-slate-700',
    isAnswered: false,
  },
  {
    value: 'interested',
    label: 'علاقه‌مند به همکاری',
    shortLabel: 'علاقه‌مند',
    color: '#075052',
    bgClass: 'bg-[#075052]/5',
    borderClass: 'border-[#075052]/30',
    textClass: 'text-[#075052]',
    activeBgClass: 'bg-[#075052] text-white border-[#075052]',
    isAnswered: true,
  },
  {
    value: 'follow_up',
    label: 'نیاز به پیگیری',
    shortLabel: 'نیاز به پیگیری',
    color: '#D97706',
    bgClass: 'bg-amber-50',
    borderClass: 'border-amber-300',
    textClass: 'text-amber-800',
    activeBgClass: 'bg-amber-600 text-white border-amber-600',
    isAnswered: true,
  },
  {
    value: 'not_interested',
    label: 'عدم تمایل به همکاری',
    shortLabel: 'عدم تمایل',
    color: '#DC2626',
    bgClass: 'bg-red-50',
    borderClass: 'border-red-200',
    textClass: 'text-red-700',
    activeBgClass: 'bg-red-600 text-white border-red-600',
    isAnswered: true,
  },
  {
    value: 'purchased',
    label: 'خرید انجام شد',
    shortLabel: 'خرید انجام شد',
    color: '#16A34A',
    bgClass: 'bg-emerald-50',
    borderClass: 'border-emerald-300',
    textClass: 'text-emerald-800',
    activeBgClass: 'bg-emerald-600 text-white border-emerald-600',
    isAnswered: true,
  },
];

export const CALL_STATUS_MAP: Record<CallStatus, CallStatusMeta> = CALL_STATUS_LIST.reduce(
  (acc, item) => {
    acc[item.value] = item;
    return acc;
  },
  {} as Record<CallStatus, CallStatusMeta>,
);

export const SPECIALTIES = [
  'مکانیکی',
  'صافکاری',
  'نقاشی خودرو',
  'برق خودرو',
  'جلوبندی‌سازی',
  'جلوبندی',
  'خدمات خودرویی',
  'تعمیر گیربکس',
  'تعمیرگاه تخصصی خودروهای چینی',
  'سایر',
  'تعیین نشده',
] as const;

export const BUSINESS_INFO = {
  persianName: 'پارت‌من',
  englishName: 'PARTMAN',
  appName: 'PartMan CRM',
  version: 'V2.0',
  slogan: 'مرجع تخصصی قطعات ماشین‌های چینی',
  address: 'مشهد، بلوار معلم، بین معلم ۵۳ و میدان دانش، فروشگاه پارت‌من',
  landline: '05191551600',
  mobile: '09982151600',
  timezone: 'Asia/Tehran',
} as const;

export interface AuthUser {
  id: number;
  full_name: string;
  username: string;
  role: UserRole;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface ContactRecord {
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
  is_active: boolean;
  created_by: number | null;
  created_at: string;
  updated_at: string;
  deactivated_at: string | null;
  deactivation_reason: string | null;
  // Computed summary fields from call_logs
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

export interface CallLogCorrection {
  id: number;
  call_log_id: number;
  admin_user_id: number;
  admin_name: string;
  previous_status: CallStatus;
  corrected_status: CallStatus;
  previous_notes: string | null;
  corrected_notes: string | null;
  reason: string;
  created_at: string;
}

export interface CallLogRecord {
  id: number;
  contact_id: number;
  contact_name?: string;
  contact_mobile?: string;
  contact_specialty?: string;
  contact_sort_order?: number;
  user_id: number;
  user_name: string;
  call_status: CallStatus;
  notes: string | null;
  logged_at_utc: string;
  local_call_date: string;
  follow_up_at: string | null;
  request_id: string;
  corrections?: CallLogCorrection[];
}

export interface DailyQueueResponse {
  server_date: string;
  server_jalali_date: string;
  server_jalali_weekday: string;
  server_time_tehran: string;
  stats: {
    eligible_total: number;
    completed_today: number;
    remaining_today: number;
    progress_percent: number;
    outcome_counts: Record<CallStatus, number>;
  };
  pending: ContactRecord[];
  completed: ContactRecord[];
  all_active: ContactRecord[];
  follow_up_needed: ContactRecord[];
}

export type DateRangePreset =
  | 'today'
  | 'yesterday'
  | 'this_week'
  | 'last_7_days'
  | 'this_jalali_month'
  | 'last_30_days'
  | 'custom'
  | 'all_time';

export interface DashboardData {
  range: {
    preset: DateRangePreset;
    from: string;
    to: string;
    from_jalali: string;
    to_jalali: string;
  };
  today_date: string;
  today_jalali: string;
  kpis: {
    total_contacts: number;
    active_contacts: number;
    inactive_contacts: number;
    today_eligible: number;
    today_completed: number;
    today_remaining: number;
    today_progress_percent: number;
    period_total_calls: number;
    period_no_answer: number;
    period_answered: number;
    period_interested: number;
    period_follow_up: number;
    period_not_interested: number;
    period_purchased: number;
    period_new_contacts: number;
    overdue_follow_ups: number;
    answer_rate: number;
    interest_rate: number;
    purchase_rate: number;
  };
  charts: {
    daily_trend: Array<{
      date: string;
      jalali_short: string;
      total_calls: number;
      answered: number;
      no_answer: number;
      purchased: number;
      interested: number;
      eligible_count: number;
      progress_percent: number;
      answer_rate: number;
      new_contacts: number;
    }>;
    outcome_distribution: Array<{
      status: CallStatus;
      label: string;
      count: number;
      color: string;
    }>;
    specialty_breakdown: Array<{
      specialty: string;
      count: number;
    }>;
  };
}

export interface AgentPerformanceRow {
  user_id: number;
  full_name: string;
  username: string;
  days_covered: number;
  eligible_sum: number;
  completed_count: number;
  remaining_count: number;
  no_answer: number;
  answered: number;
  interested: number;
  follow_up: number;
  not_interested: number;
  purchased: number;
  new_contacts: number;
  first_call_utc: string | null;
  last_call_utc: string | null;
  completion_rate: number;
  answer_rate: number;
  interest_rate: number;
  purchase_rate: number;
}

export interface DailyReportResponse {
  date: string;
  jalali_date: string;
  eligible_count: number;
  completed_count: number;
  missed_count: number;
  progress_percent: number;
  new_contacts_count: number;
  called_contacts: Array<{
    contact_id: number;
    sort_order: number;
    full_name: string;
    mobile: string;
    specialty: string;
    call_status: CallStatus;
    notes: string | null;
    logged_at_utc: string;
    user_name: string;
    follow_up_at: string | null;
  }>;
  missed_contacts: Array<{
    contact_id: number;
    sort_order: number;
    full_name: string;
    mobile: string;
    specialty: string;
    business_name: string | null;
    last_call_status: CallStatus | null;
    last_call_date: string | null;
  }>;
}

export interface FollowUpItem {
  contact_id: number;
  sort_order: number;
  full_name: string;
  business_name: string | null;
  mobile: string;
  specialty: string;
  is_active: boolean;
  follow_up_at: string | null;
  follow_up_jalali: string | null;
  last_call_status: CallStatus;
  last_call_date: string;
  last_call_at_utc: string;
  last_notes: string | null;
  user_name: string;
  bucket: 'today' | 'overdue' | 'upcoming' | 'unscheduled';
}

export interface AuditLogEntry {
  id: number;
  created_at: string;
  actor_user_id: number | null;
  actor_name: string | null;
  action: string;
  entity_type: string;
  entity_id: string | null;
  result: 'success' | 'failure' | 'denied';
  details: string | null;
  ip_address: string | null;
}

export interface BackupEntry {
  filename: string;
  size_bytes: number;
  created_at: string;
  type: 'sqlite' | 'json';
}
