import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Phone,
  Copy,
  Check,
  PhoneOff,
  Handshake,
  Clock,
  XCircle,
  ShoppingBag,
  ChevronRight,
  ChevronLeft,
  UserPlus,
  Loader2,
  AlertTriangle,
  WifiOff,
  RefreshCw,
  FileText,
  Calendar,
  Award,
} from 'lucide-react';
import { apiFetch, ApiError, copyTextResilient } from '../lib/api';
import {
  CALL_STATUS_LIST,
  CALL_STATUS_MAP,
  type AuthUser,
  type CallStatus,
  type ContactRecord,
  type DailyQueueResponse,
} from '../../shared/types';
import {
  addDaysToIsoDate,
  formatIsoDateToJalali,
  formatUtcToTehranJalaliDateTime,
  toPersianDigits,
} from '../../shared/jalali';

interface CallWorkspaceProps {
  user: AuthUser;
  onOpenAddContact: () => void;
  onOpenContactProfile: (contactId: number) => void;
  queueRefreshTrigger: number;
  selectedContactIdExternal?: number | null;
  onClearExternalSelection?: () => void;
}

type QueueFilter = 'pending' | 'completed' | 'all' | 'follow_up';

function generateIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `pm-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
}

const OUTCOME_ICONS: Record<CallStatus, React.ReactNode> = {
  no_answer: <PhoneOff className="w-5 h-5" />,
  interested: <Handshake className="w-5 h-5" />,
  follow_up: <Clock className="w-5 h-5" />,
  not_interested: <XCircle className="w-5 h-5" />,
  purchased: <ShoppingBag className="w-5 h-5" />,
};

export const CallWorkspace: React.FC<CallWorkspaceProps> = ({
  user,
  onOpenAddContact,
  onOpenContactProfile,
  queueRefreshTrigger,
  selectedContactIdExternal,
  onClearExternalSelection,
}) => {
  const [queue, setQueue] = useState<DailyQueueResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [filter, setFilter] = useState<QueueFilter>('pending');
  const [selectedContactId, setSelectedContactId] = useState<number | null>(null);

  // Active call form draft state
  const [selectedOutcome, setSelectedOutcome] = useState<CallStatus | null>(null);
  const [notes, setNotes] = useState('');
  const [followUpDate, setFollowUpDate] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [isNetworkOffline, setIsNetworkOffline] = useState(false);
  const [dayChangedNotice, setDayChangedNotice] = useState<string | null>(null);
  const [toast, setToast] = useState<{ type: 'success' | 'info'; message: string } | null>(null);
  const [copiedPhone, setCopiedPhone] = useState<string | null>(null);

  // Stable Idempotency-Key per contact submission draft (rotated only after confirmed success or switching contact)
  const idempotencyKeyRef = useRef<string>(generateIdempotencyKey());
  const toastTimerRef = useRef<number | null>(null);

  const showToast = useCallback((message: string, type: 'success' | 'info' = 'success') => {
    setToast({ message, type });
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 3200);
  }, []);

  const fetchQueue = useCallback(async (preserveSelection = true) => {
    setLoadError(null);
    try {
      const data = await apiFetch<DailyQueueResponse>('/api/queue/today');
      setIsNetworkOffline(false);
      setQueue((prev) => {
        // Detect midnight rollover passively if page remained open across 00:00 Tehran time
        if (prev && prev.server_date !== data.server_date) {
          setDayChangedNotice(
            `روز عملیاتی جدید (${data.server_jalali_weekday} ${data.server_jalali_date}) آغاز شد و صف تماس روزانه بازنشانی گردید.`,
          );
        }
        return data;
      });

      setSelectedContactId((prevId) => {
        if (!preserveSelection) {
          return data.pending[0]?.id ?? null;
        }
        if (prevId && data.all_active.some((c) => c.id === prevId)) {
          return prevId;
        }
        return data.pending[0]?.id ?? null;
      });
    } catch (err) {
      if (err instanceof ApiError && err.isNetworkError) {
        setIsNetworkOffline(true);
      }
      setLoadError(err instanceof ApiError ? err.message : 'خطا در دریافت صف تماس روزانه.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchQueue(true);
  }, [fetchQueue, queueRefreshTrigger]);

  // Periodic midnight check every 60s without clearing unsaved notes
  useEffect(() => {
    const interval = window.setInterval(() => {
      if (!submitting) {
        apiFetch<DailyQueueResponse>('/api/queue/today')
          .then((fresh) => {
            setIsNetworkOffline(false);
            setQueue((prev) => {
              if (prev && prev.server_date !== fresh.server_date) {
                setDayChangedNotice(
                  `روز عملیاتی جدید (${fresh.server_jalali_weekday} ${fresh.server_jalali_date}) آغاز شد. توضیحات ذخیره‌نشده شما حفظ شده است.`,
                );
              }
              return fresh;
            });
          })
          .catch(() => {
            // Silent background check
          });
      }
    }, 60_000);
    return () => window.clearInterval(interval);
  }, [submitting]);

  // Handle external navigation from Contacts/Follow-ups to a specific contact
  useEffect(() => {
    if (selectedContactIdExternal && queue) {
      const target = queue.all_active.find((c) => c.id === selectedContactIdExternal);
      if (target) {
        setSelectedContactId(target.id);
        setSelectedOutcome(null);
        setNotes('');
        setFollowUpDate('');
        setSubmitError(null);
        idempotencyKeyRef.current = generateIdempotencyKey();
        if (target.today_call_status) {
          setFilter('completed');
        } else {
          setFilter('pending');
        }
      }
      onClearExternalSelection?.();
    }
  }, [selectedContactIdExternal, queue, onClearExternalSelection]);

  const filteredList: ContactRecord[] = useMemo(() => {
    if (!queue) return [];
    switch (filter) {
      case 'pending':
        return queue.pending;
      case 'completed':
        return queue.completed;
      case 'follow_up':
        return queue.follow_up_needed;
      case 'all':
      default:
        return queue.all_active;
    }
  }, [queue, filter]);

  const activeContact: ContactRecord | null = useMemo(() => {
    if (!queue) return null;
    if (selectedContactId) {
      const found = queue.all_active.find((c) => c.id === selectedContactId);
      if (found) return found;
    }
    return queue.pending[0] ?? null;
  }, [queue, selectedContactId]);

  const selectContact = useCallback((contact: ContactRecord) => {
    setSelectedContactId(contact.id);
    setSelectedOutcome(null);
    setNotes('');
    setFollowUpDate('');
    setSubmitError(null);
    idempotencyKeyRef.current = generateIdempotencyKey();
  }, []);

  // Prev / Next navigation within current filtered list (never marks contact done!)
  const currentListIndex = useMemo(() => {
    if (!activeContact) return -1;
    return filteredList.findIndex((c) => c.id === activeContact.id);
  }, [filteredList, activeContact]);

  const handleNavigateRelative = (delta: -1 | 1) => {
    if (filteredList.length === 0) return;
    const baseIdx = currentListIndex === -1 ? 0 : currentListIndex;
    const nextIdx = (baseIdx + delta + filteredList.length) % filteredList.length;
    selectContact(filteredList[nextIdx]);
  };

  // Keyboard shortcuts 1..5 to select outcomes quickly (when not typing in textarea/input)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!activeContact || activeContact.today_call_status || submitting) return;
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      const idx = Number(e.key) - 1;
      if (idx >= 0 && idx < CALL_STATUS_LIST.length) {
        setSelectedOutcome(CALL_STATUS_LIST[idx].value);
        setSubmitError(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeContact, submitting]);

  const handleCopyPhone = async (phone: string) => {
    const ok = await copyTextResilient(phone);
    if (ok) {
      setCopiedPhone(phone);
      showToast(`شماره ${phone} کپی شد`, 'info');
      window.setTimeout(() => setCopiedPhone((prev) => (prev === phone ? null : prev)), 2000);
    }
  };

  const handleSubmitCall = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeContact || !selectedOutcome || submitting || !queue) return;

    setSubmitting(true);
    setSubmitError(null);

    try {
      const res = await apiFetch<{
        ok: boolean;
        queue: DailyQueueResponse;
        idempotent_replay?: boolean;
      }>('/api/calls', {
        method: 'POST',
        headers: {
          'Idempotency-Key': idempotencyKeyRef.current,
        },
        body: {
          contact_id: activeContact.id,
          call_status: selectedOutcome,
          notes: notes.trim() || null,
          follow_up_at: selectedOutcome === 'follow_up' && followUpDate ? followUpDate : null,
          client_queue_date: queue.server_date,
        },
      });

      setIsNetworkOffline(false);
      setDayChangedNotice(null);
      setQueue(res.queue);

      // Clear draft ONLY after confirmed server success (§15, §19)
      const outcomeLabel = CALL_STATUS_MAP[selectedOutcome].label;
      const contactName = activeContact.full_name;
      setSelectedOutcome(null);
      setNotes('');
      setFollowUpDate('');
      idempotencyKeyRef.current = generateIdempotencyKey();

      // Advance automatically to next pending contact
      const nextPending = res.queue.pending[0] ?? null;
      setSelectedContactId(nextPending ? nextPending.id : null);
      setFilter('pending');

      showToast(`نتیجه «${outcomeLabel}» برای ${contactName} ثبت شد.`);
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.isNetworkError) {
          setIsNetworkOffline(true);
          // Preserve notes & idempotencyKeyRef for safe retry!
          setSubmitError(
            'ارتباط با سرور قطع شد. توضیحات شما حفظ شده است؛ پس از برقراری ارتباط دوباره دکمه ثبت را بزنید (بدون ثبت تکراری).',
          );
        } else if (err.code === 'DAY_CHANGED') {
          // Midnight rollover occurred while form was open: preserve notes and notify explicitly
          setDayChangedNotice(err.message);
          setSubmitError(err.message);
          fetchQueue(true);
        } else if (err.code === 'ALREADY_CALLED_TODAY') {
          setSubmitError(err.message);
          fetchQueue(true);
        } else {
          setSubmitError(err.message);
        }
      } else {
        setSubmitError('خطای غیرمنتظره در ثبت تماس رخ داد. لطفاً مجدداً تلاش کنید.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  if (loading && !queue) {
    return (
      <div className="space-y-5 animate-pulse">
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
          {[1, 2, 3, 4].map((n) => (
            <div key={n} className="h-24 bg-white border border-[#E2E8EC] rounded-2xl" />
          ))}
        </div>
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className="lg:col-span-8 h-96 bg-white border border-[#E2E8EC] rounded-2xl" />
          <div className="lg:col-span-4 h-96 bg-white border border-[#E2E8EC] rounded-2xl" />
        </div>
      </div>
    );
  }

  if (loadError && !queue) {
    return (
      <div className="bg-white border border-[#E2E8EC] rounded-2xl p-8 text-center space-y-4">
        <WifiOff className="w-10 h-10 text-red-500 mx-auto" />
        <h2 className="text-base font-bold text-[#1F2937]">عدم دریافت اطلاعات صف تماس</h2>
        <p className="text-sm text-[#5B6B76]">{loadError}</p>
        <button
          type="button"
          onClick={() => fetchQueue(false)}
          className="px-5 py-2.5 rounded-xl bg-[#075052] text-white text-sm font-semibold hover:bg-[#063f41] inline-flex items-center gap-2"
        >
          <RefreshCw className="w-4 h-4" />
          <span>تلاش مجدد</span>
        </button>
      </div>
    );
  }

  if (!queue) return null;

  const isQueueCompleted = queue.stats.eligible_total > 0 && queue.stats.remaining_today === 0;
  const showingCelebration = isQueueCompleted && (!activeContact || filter === 'pending');

  return (
    <div className="space-y-5">
      {/* Toast feedback */}
      {toast && (
        <div
          role="status"
          className={`fixed bottom-5 left-5 z-40 px-4 py-3 rounded-xl text-sm font-medium shadow-lg flex items-center gap-2.5 ${
            toast.type === 'success'
              ? 'bg-[#075052] text-white'
              : 'bg-[#1F2937] text-white'
          }`}
        >
          <Check className="w-4 h-4 shrink-0" />
          <span>{toast.message}</span>
        </div>
      )}

      {/* Offline or Midnight Day-Rollover Alert */}
      {isNetworkOffline && (
        <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-red-800 text-sm flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <WifiOff className="w-5 h-5 shrink-0" />
            <span>اتصال با سرور برقرار نیست. هیچ تماسی تا تأیید سرور ثبت‌شده تلقی نمی‌شود.</span>
          </div>
          <button
            type="button"
            onClick={() => fetchQueue(true)}
            className="px-3 py-1.5 rounded-lg bg-white border border-red-200 text-xs font-semibold hover:bg-red-100 whitespace-nowrap shrink-0"
          >
            بررسی اتصال
          </button>
        </div>
      )}

      {dayChangedNotice && (
        <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-sm flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <AlertTriangle className="w-5 h-5 shrink-0 text-amber-600" />
            <span>{dayChangedNotice}</span>
          </div>
          <button
            type="button"
            onClick={() => setDayChangedNotice(null)}
            className="text-xs font-semibold text-amber-800 hover:underline shrink-0"
          >
            متوجه شدم
          </button>
        </div>
      )}

      {/* Daily Stats Summary Bar (§13) */}
      <div className="bg-white border border-[#E2E8EC] rounded-2xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
            <span className="font-bold text-[#1F2937]">
              {queue.server_jalali_weekday} {queue.server_jalali_date}
            </span>
            <span className="text-[#CBD5E1]" aria-hidden="true">·</span>
            <span className="text-[#5B6B76]">کارشناس: <strong className="text-[#1F2937] font-semibold">{user.full_name}</strong></span>
          </div>
          <button
            type="button"
            onClick={onOpenAddContact}
            className="px-3.5 py-2 rounded-xl bg-[#075052]/10 text-[#075052] hover:bg-[#075052]/15 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
          >
            <UserPlus className="w-4 h-4" />
            <span>افزودن مخاطب جدید</span>
          </button>
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 pt-1">
          <div className="p-3.5 rounded-xl bg-[#F8FAFB] border border-[#E8EEF1]">
            <div className="text-xs text-[#5B6B76]">کل مخاطبان صف امروز</div>
            <div className="text-2xl font-bold text-[#1F2937] mt-1 tabular-nums">
              {toPersianDigits(queue.stats.eligible_total)}{' '}
              <span className="text-xs font-normal text-[#5B6B76]">نفر</span>
            </div>
          </div>

          <div className="p-3.5 rounded-xl bg-[#F8FAFB] border border-[#E8EEF1]">
            <div className="text-xs text-[#5B6B76]">تعیین وضعیت امروز</div>
            <div className="text-2xl font-bold text-[#075052] mt-1 tabular-nums">
              {toPersianDigits(queue.stats.completed_today)}{' '}
              <span className="text-xs font-normal text-[#5B6B76]">نفر</span>
            </div>
          </div>

          <div className="p-3.5 rounded-xl bg-[#F8FAFB] border border-[#E8EEF1]">
            <div className="text-xs text-[#5B6B76]">باقی‌مانده امروز</div>
            <div className="text-2xl font-bold text-amber-600 mt-1 tabular-nums">
              {toPersianDigits(queue.stats.remaining_today)}{' '}
              <span className="text-xs font-normal text-[#5B6B76]">نفر</span>
            </div>
          </div>

          <div className="p-3.5 rounded-xl bg-[#F8FAFB] border border-[#E8EEF1]">
            <div className="text-xs text-[#5B6B76]">پیشرفت روزانه</div>
            <div className="text-2xl font-bold text-[#128C78] mt-1 tabular-nums">
              {toPersianDigits(Math.round(queue.stats.progress_percent))}٪
            </div>
          </div>
        </div>

        {/* Progress Bar */}
        <div className="space-y-1.5">
          <div className="h-2.5 w-full bg-[#E8EEF1] rounded-full overflow-hidden">
            <div
              className="h-full bg-[#128C78] rounded-full transition-all duration-300"
              style={{ width: `${Math.min(100, queue.stats.progress_percent)}%` }}
            />
          </div>
        </div>
      </div>

      {/* Main 2-Column Operational Layout: Focal Active Contact Card (8 cols) + Queue Sidebar (4 cols) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Primary Focal Column: Current Contact Card & Call Outcome Registration */}
        <div className="lg:col-span-8 space-y-4">
          {showingCelebration ? (
            <div className="bg-white border border-[#E2E8EC] rounded-2xl p-8 sm:p-10 text-center space-y-6">
              <div className="w-16 h-16 rounded-2xl bg-emerald-50 text-[#16A34A] flex items-center justify-center mx-auto">
                <Award className="w-9 h-9" />
              </div>
              <div className="space-y-2">
                <h2 className="text-xl sm:text-2xl font-bold text-[#1F2937]">
                  تبریک! تمام مخاطبان امروز پیگیری شدند.
                </h2>
                <p className="text-sm text-[#5B6B76]">
                  تمامی {toPersianDigits(queue.stats.eligible_total)} مخاطب فعال صف امروز تعیین وضعیت شدند. با آغاز روز جدید (ساعت ۰۰:۰۰ به وقت ایران) صف روزانه مجدداً آماده خواهد شد.
                </p>
              </div>

              {/* Real Graphical Daily Summary */}
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 pt-2 text-center">
                {CALL_STATUS_LIST.map((st) => (
                  <div
                    key={st.value}
                    className="p-3 rounded-xl border border-[#E2E8EC] bg-[#F8FAFB]"
                  >
                    <div className="text-xl font-bold tabular-nums" style={{ color: st.color }}>
                      {toPersianDigits(queue.stats.outcome_counts[st.value] || 0)}
                    </div>
                    <div className="text-[11px] font-medium text-[#5B6B76] mt-1">{st.shortLabel}</div>
                  </div>
                ))}
              </div>

              <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setFilter('completed')}
                  className="px-4 py-2.5 rounded-xl border border-[#D4DDE2] text-sm font-medium text-[#1F2937] hover:bg-[#F4F7F8]"
                >
                  مشاهده لیست انجام‌شده‌های امروز
                </button>
                <button
                  type="button"
                  onClick={onOpenAddContact}
                  className="px-5 py-2.5 rounded-xl bg-[#075052] text-white text-sm font-semibold hover:bg-[#063f41] inline-flex items-center gap-2"
                >
                  <UserPlus className="w-4 h-4" />
                  <span>افزودن مخاطب جدید</span>
                </button>
              </div>
            </div>
          ) : activeContact ? (
            <div className="bg-white border border-[#E2E8EC] rounded-2xl overflow-hidden">
              {/* Contact Header & Navigation */}
              <div className="px-5 sm:px-7 py-5 border-b border-[#E2E8EC] flex flex-wrap items-start justify-between gap-4">
                <div className="space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2 text-xs text-[#5B6B76]">
                    <span className="font-bold text-[#075052] tabular-nums">
                      ردیف {toPersianDigits(activeContact.sort_order)}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>{activeContact.specialty}</span>
                    {activeContact.business_name && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>{activeContact.business_name}</span>
                      </>
                    )}
                    {activeContact.region && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>{activeContact.region}</span>
                      </>
                    )}
                  </div>
                  <h2 className="text-2xl sm:text-3xl font-bold text-[#1F2937]">
                    {activeContact.full_name}
                  </h2>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleNavigateRelative(-1)}
                    disabled={filteredList.length <= 1}
                    title="مخاطب قبلی (بدون ثبت)"
                    className="p-2.5 rounded-xl border border-[#D4DDE2] text-[#374151] hover:bg-[#F4F7F8] disabled:opacity-40"
                  >
                    <ChevronRight className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleNavigateRelative(1)}
                    disabled={filteredList.length <= 1}
                    title="مخاطب بعدی (بدون ثبت)"
                    className="p-2.5 rounded-xl border border-[#D4DDE2] text-[#374151] hover:bg-[#F4F7F8] disabled:opacity-40"
                  >
                    <ChevronLeft className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => onOpenContactProfile(activeContact.id)}
                    className="px-3.5 py-2.5 rounded-xl border border-[#D4DDE2] text-xs font-semibold text-[#1F2937] hover:bg-[#F4F7F8] inline-flex items-center gap-1.5 whitespace-nowrap"
                  >
                    <FileText className="w-4 h-4 text-[#075052]" />
                    <span>پرونده و تاریخچه</span>
                  </button>
                </div>
              </div>

              {/* HUGE Phone Number Display Block (§14) */}
              <div className="px-5 sm:px-7 py-6 bg-[#F8FAFB] border-b border-[#E2E8EC] flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="space-y-1">
                  <div className="text-xs font-medium text-[#5B6B76]">شماره موبایل مخاطب</div>
                  <div
                    className="phone-ltr text-3xl sm:text-4xl font-extrabold tracking-wider text-[#075052] select-all"
                  >
                    {activeContact.mobile}
                  </div>
                  {activeContact.secondary_phone && (
                    <div className="text-xs text-[#5B6B76] flex items-center gap-2 pt-1">
                      <span>شماره دوم:</span>
                      <span className="phone-ltr font-semibold text-[#1F2937]">
                        {activeContact.secondary_phone}
                      </span>
                      <button
                        type="button"
                        onClick={() => handleCopyPhone(activeContact.secondary_phone!)}
                        className="text-[#075052] hover:underline"
                      >
                        کپی
                      </button>
                    </div>
                  )}
                </div>

                <div className="flex items-center gap-2.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => handleCopyPhone(activeContact.mobile)}
                    className="flex-1 sm:flex-none px-4 py-3 rounded-xl bg-white border border-[#D4DDE2] text-sm font-semibold text-[#1F2937] hover:bg-[#F4F7F8] inline-flex items-center justify-center gap-2 transition-colors min-h-[44px]"
                  >
                    {copiedPhone === activeContact.mobile ? (
                      <>
                        <Check className="w-4 h-4 text-[#16A34A]" />
                        <span className="text-[#16A34A]">کپی شد</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-4 h-4 text-[#075052]" />
                        <span>کپی شماره</span>
                      </>
                    )}
                  </button>

                  <a
                    href={`tel:${activeContact.mobile}`}
                    className="flex-1 sm:flex-none px-5 py-3 rounded-xl bg-[#128C78] text-white text-sm font-semibold hover:bg-[#0f7665] inline-flex items-center justify-center gap-2 transition-colors min-h-[44px]"
                  >
                    <Phone className="w-4 h-4" />
                    <span>تماس مستقیم</span>
                  </a>
                </div>
              </div>

              {/* Previous Contact History Strip (§14) */}
              <div className="px-5 sm:px-7 py-3.5 border-b border-[#E2E8EC] bg-white text-xs text-[#5B6B76] flex flex-wrap items-center gap-x-4 gap-y-1.5">
                <span>
                  تماس‌های قبلی:{' '}
                  <strong className="text-[#1F2937] tabular-nums">
                    {toPersianDigits(activeContact.total_calls)} مورد
                  </strong>
                </span>
                <span aria-hidden="true">·</span>
                <span>
                  آخرین نتیجه:{' '}
                  <strong className="text-[#1F2937]">
                    {activeContact.last_call_status
                      ? CALL_STATUS_MAP[activeContact.last_call_status].label
                      : 'هنوز تماسی ثبت نشده'}
                  </strong>
                </span>
                {activeContact.last_call_at_utc && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>
                      تاریخ آخرین تماس:{' '}
                      <strong className="text-[#1F2937] tabular-nums">
                        {formatUtcToTehranJalaliDateTime(activeContact.last_call_at_utc).full}
                      </strong>
                    </span>
                  </>
                )}
                {activeContact.next_follow_up_at && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="text-amber-700 font-semibold">
                      موعد پیگیری: {formatIsoDateToJalali(activeContact.next_follow_up_at)}
                    </span>
                  </>
                )}
              </div>

              {activeContact.last_call_notes && (
                <div className="px-5 sm:px-7 py-3 bg-[#FAFCFC] border-b border-[#E2E8EC] text-xs text-[#374151]">
                  <span className="font-semibold text-[#5B6B76]">آخرین توضیحات ثبت‌شده: </span>
                  <span>{activeContact.last_call_notes}</span>
                </div>
              )}

              {/* Call Outcome Form OR Already Called Today Notice */}
              {activeContact.today_call_status ? (
                <div className="p-6 sm:p-7 space-y-4">
                  <div className="p-4 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-sm flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <div className="font-bold">
                        نتیجه تماس امروز این مخاطب قبلاً ثبت شده است:{' '}
                        {CALL_STATUS_MAP[activeContact.today_call_status].label}
                      </div>
                      {activeContact.today_call_at_utc && (
                        <div className="text-xs text-emerald-800 mt-1 tabular-nums">
                          زمان ثبت: {formatUtcToTehranJalaliDateTime(activeContact.today_call_at_utc).full}
                        </div>
                      )}
                    </div>
                    {queue.pending.length > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          setFilter('pending');
                          selectContact(queue.pending[0]);
                        }}
                        className="px-4 py-2 rounded-xl bg-[#075052] text-white text-xs font-semibold hover:bg-[#063f41]"
                      >
                        رفتن به نفر بعدی در صف
                      </button>
                    )}
                  </div>
                </div>
              ) : (
                <form onSubmit={handleSubmitCall} className="p-5 sm:p-7 space-y-5">
                  {submitError && (
                    <div
                      role="alert"
                      className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-red-700 text-sm flex items-start gap-2.5"
                    >
                      <AlertTriangle className="w-5 h-5 shrink-0 mt-0.5" />
                      <span>{submitError}</span>
                    </div>
                  )}

                  {/* Exactly 5 Call Outcomes (§15) */}
                  <div className="space-y-2.5">
                    <div className="flex items-center justify-between">
                      <label className="text-sm font-bold text-[#1F2937]">
                        نتیجه تماس را انتخاب کنید
                      </label>
                      <span className="text-xs text-[#5B6B76] hidden sm:inline">
                        کلیدهای ۱ تا ۵ صفحه‌کلید
                      </span>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-2.5">
                      {CALL_STATUS_LIST.map((item, idx) => {
                        const isSelected = selectedOutcome === item.value;
                        return (
                          <button
                            key={item.value}
                            type="button"
                            disabled={submitting}
                            onClick={() => {
                              setSelectedOutcome(item.value);
                              setSubmitError(null);
                            }}
                            className={`p-3.5 rounded-xl border text-right flex items-center gap-3 transition-all min-h-[54px] ${
                              isSelected
                                ? `${item.activeBgClass} ring-2 ring-offset-1 ring-[#075052]/30`
                                : `${item.bgClass} ${item.borderClass} ${item.textClass} hover:brightness-95`
                            }`}
                          >
                            <span className="shrink-0">{OUTCOME_ICONS[item.value]}</span>
                            <div className="flex-1 min-w-0">
                              <div className="text-sm font-bold leading-snug truncate">
                                {item.label}
                              </div>
                            </div>
                            <span
                              className={`text-[11px] font-mono tabular-nums opacity-60 shrink-0 ${
                                isSelected ? 'text-white' : ''
                              }`}
                            >
                              {toPersianDigits(idx + 1)}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Optional Follow-Up Date Picker when "نیاز به پیگیری" is selected */}
                  {selectedOutcome === 'follow_up' && (
                    <div className="p-4 rounded-xl bg-amber-50/70 border border-amber-200 space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <label className="text-xs font-bold text-amber-900 flex items-center gap-1.5">
                          <Calendar className="w-4 h-4" />
                          <span>تعیین موعد پیگیری بعدی (اختیاری)</span>
                        </label>
                        {followUpDate && (
                          <span className="text-xs font-semibold text-[#075052]">
                            معادل شمسی: {formatIsoDateToJalali(followUpDate)}
                          </span>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        {[
                          { label: 'فردا', days: 1 },
                          { label: '۳ روز دیگر', days: 3 },
                          { label: 'هفته آینده', days: 7 },
                        ].map((preset) => {
                          const targetIso = addDaysToIsoDate(queue.server_date, preset.days);
                          return (
                            <button
                              key={preset.days}
                              type="button"
                              onClick={() => setFollowUpDate(targetIso)}
                              className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
                                followUpDate === targetIso
                                  ? 'bg-amber-600 text-white border-amber-600'
                                  : 'bg-white text-amber-900 border-amber-300 hover:bg-amber-100'
                              }`}
                            >
                              {preset.label}
                            </button>
                          );
                        })}

                        <input
                          type="date"
                          dir="ltr"
                          min={queue.server_date}
                          value={followUpDate}
                          onChange={(e) => setFollowUpDate(e.target.value)}
                          className="px-3 py-1.5 rounded-lg border border-amber-300 bg-white text-xs focus:outline-none focus:ring-2 focus:ring-amber-500"
                        />

                        {followUpDate && (
                          <button
                            type="button"
                            onClick={() => setFollowUpDate('')}
                            className="text-xs text-amber-800 hover:underline px-2"
                          >
                            پاک کردن تاریخ
                          </button>
                        )}
                      </div>
                    </div>
                  )}

                  {/* Optional Conversation Notes */}
                  <div>
                    <div className="flex items-center justify-between mb-1.5">
                      <label htmlFor="call-notes" className="text-xs font-semibold text-[#374151]">
                        توضیحات مکالمه (اختیاری)
                      </label>
                      <span className="text-[11px] text-[#5B6B76] tabular-nums">
                        {toPersianDigits(notes.length)} / ۲۰۰۰
                      </span>
                    </div>
                    <textarea
                      id="call-notes"
                      rows={3}
                      maxLength={2000}
                      disabled={submitting}
                      value={notes}
                      onChange={(e) => setNotes(e.target.value)}
                      placeholder="خلاصه صحبت، نیاز قطعه، برند خودروهای تعمیرگاه یا زمان مناسب تماس بعدی..."
                      className="w-full px-3.5 py-2.5 rounded-xl border border-[#D4DDE2] text-sm focus:outline-none focus:ring-2 focus:ring-[#075052] resize-y"
                    />
                  </div>

                  {/* Primary Submit Button (§15) */}
                  <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 pt-1">
                    <button
                      type="submit"
                      disabled={!selectedOutcome || submitting}
                      className="flex-1 py-4 px-6 rounded-xl bg-[#075052] text-white font-bold text-base hover:bg-[#063f41] transition-colors flex items-center justify-center gap-2.5 disabled:opacity-45 min-h-[52px]"
                    >
                      {submitting ? (
                        <>
                          <Loader2 className="w-5 h-5 animate-spin" />
                          <span>در حال ثبت امن در سرور...</span>
                        </>
                      ) : (
                        <>
                          <Check className="w-5 h-5" />
                          <span>ثبت نتیجه و تماس با نفر بعدی</span>
                        </>
                      )}
                    </button>
                  </div>
                </form>
              )}
            </div>
          ) : (
            <div className="bg-white border border-[#E2E8EC] rounded-2xl p-8 text-center text-sm text-[#5B6B76]">
              مخاطب فعالی برای نمایش وجود ندارد.
            </div>
          )}
        </div>

        {/* Side Column: Numbered Daily Call Queue (§20) */}
        <div className="lg:col-span-4 bg-white border border-[#E2E8EC] rounded-2xl overflow-hidden flex flex-col">
          <div className="p-4 border-b border-[#E2E8EC] space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-[#1F2937]">صف تماس روزانه</h3>
              <span className="text-xs text-[#5B6B76] tabular-nums">
                {toPersianDigits(filteredList.length)} نفر
              </span>
            </div>

            {/* 4 Segmented Filter Tabs (§20) */}
            <div className="grid grid-cols-2 gap-1.5 p-1 bg-[#F4F7F8] rounded-xl text-xs">
              {(
                [
                  { id: 'pending', label: `در انتظار (${toPersianDigits(queue.pending.length)})` },
                  { id: 'completed', label: `انجام‌شده (${toPersianDigits(queue.completed.length)})` },
                  { id: 'all', label: `همه (${toPersianDigits(queue.all_active.length)})` },
                  { id: 'follow_up', label: `نیاز به پیگیری (${toPersianDigits(queue.follow_up_needed.length)})` },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setFilter(tab.id)}
                  className={`py-2 px-2 rounded-lg font-semibold transition-colors whitespace-nowrap truncate ${
                    filter === tab.id
                      ? 'bg-white text-[#075052] shadow-xs'
                      : 'text-[#5B6B76] hover:text-[#1F2937]'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          <div className="divide-y divide-[#EEF2F4] max-h-[540px] overflow-y-auto">
            {filteredList.length === 0 ? (
              <div className="p-8 text-center text-xs text-[#5B6B76]">
                {filter === 'pending'
                  ? 'تمام مخاطبان امروز تماس گرفته شده‌اند.'
                  : 'مخاطبی در این فیلتر وجود ندارد.'}
              </div>
            ) : (
              filteredList.map((contact) => {
                const isActive = activeContact?.id === contact.id;
                const todayMeta = contact.today_call_status
                  ? CALL_STATUS_MAP[contact.today_call_status]
                  : null;
                const lastMeta = contact.last_call_status
                  ? CALL_STATUS_MAP[contact.last_call_status]
                  : null;

                return (
                  <button
                    key={contact.id}
                    type="button"
                    onClick={() => selectContact(contact)}
                    className={`w-full text-right px-4 py-3 transition-colors flex items-start gap-3 ${
                      isActive ? 'bg-[#075052]/8' : 'hover:bg-[#F8FAFB]'
                    }`}
                  >
                    <span
                      className={`w-7 h-7 rounded-lg text-xs font-bold flex items-center justify-center shrink-0 tabular-nums mt-0.5 ${
                        isActive
                          ? 'bg-[#075052] text-white'
                          : contact.today_call_status
                            ? 'bg-emerald-50 text-[#16A34A]'
                            : 'bg-[#F0F4F6] text-[#5B6B76]'
                      }`}
                    >
                      {toPersianDigits(contact.sort_order)}
                    </span>

                    <div className="flex-1 min-w-0">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-bold text-[#1F2937] truncate">
                          {contact.full_name}
                        </span>
                        <span className="phone-ltr text-xs text-[#5B6B76] shrink-0">
                          {contact.mobile}
                        </span>
                      </div>

                      <div className="flex items-center justify-between gap-2 mt-1 text-[11px] text-[#5B6B76]">
                        <span className="truncate">{contact.specialty}</span>
                        {todayMeta ? (
                          <span className="font-semibold shrink-0" style={{ color: todayMeta.color }}>
                            امروز: {todayMeta.shortLabel}
                          </span>
                        ) : lastMeta ? (
                          <span className="shrink-0">قبلی: {lastMeta.shortLabel}</span>
                        ) : (
                          <span className="shrink-0">در انتظار</span>
                        )}
                      </div>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
