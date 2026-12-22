import React, { useCallback, useEffect, useState } from 'react';
import {
  Download,
  FileSpreadsheet,
  FileJson,
  Calendar,
  Loader2,
  AlertCircle,
  Info,
} from 'lucide-react';
import { apiDownloadFile, apiFetch, ApiError } from '../lib/api';
import {
  CALL_STATUS_MAP,
  type AgentPerformanceRow,
  type AuthUser,
  type DailyReportResponse,
} from '../../shared/types';
import {
  formatUtcToTehranJalaliDateTime,
  getTehranDateString,
  toPersianDigits,
} from '../../shared/jalali';

interface ReportsViewProps {
  user: AuthUser;
}

type ReportTab = 'performance' | 'missed' | 'exports';

export const ReportsView: React.FC<ReportsViewProps> = ({ user }) => {
  const isAdmin = user.role === 'admin';
  const [tab, setTab] = useState<ReportTab>('performance');

  // Performance state (§28)
  const [preset, setPreset] = useState('last_7_days');
  const [customFrom, setCustomFrom] = useState(getTehranDateString());
  const [customTo, setCustomTo] = useState(getTehranDateString());
  const [perfData, setPerfData] = useState<{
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
  } | null>(null);
  const [perfLoading, setPerfLoading] = useState(false);

  // Missed contacts historical report state (§29)
  const [targetDate, setTargetDate] = useState(getTehranDateString());
  const [dailyReport, setDailyReport] = useState<DailyReportResponse | null>(null);
  const [dailyLoading, setDailyLoading] = useState(false);

  const [exportingKey, setExportingKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadPerformance = useCallback(async () => {
    setPerfLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({ preset });
      if (preset === 'custom') {
        params.set('from', customFrom);
        params.set('to', customTo);
      }
      const res = await apiFetch<typeof perfData>(`/api/reports/period?${params.toString()}`);
      setPerfData(res);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'خطا در دریافت گزارش عملکرد.');
    } finally {
      setPerfLoading(false);
    }
  }, [preset, customFrom, customTo]);

  const loadDailyMissed = useCallback(async () => {
    if (!isAdmin) return;
    setDailyLoading(true);
    setError(null);
    try {
      const res = await apiFetch<DailyReportResponse>(`/api/reports/daily?date=${targetDate}`);
      setDailyReport(res);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'خطا در دریافت گزارش روزانه.');
    } finally {
      setDailyLoading(false);
    }
  }, [isAdmin, targetDate]);

  useEffect(() => {
    if (tab === 'performance') loadPerformance();
  }, [tab, loadPerformance]);

  useEffect(() => {
    if (tab === 'missed' && isAdmin) loadDailyMissed();
  }, [tab, isAdmin, loadDailyMissed]);

  const triggerExport = async (kind: string, format: 'csv' | 'json', extraQuery = '') => {
    const key = `${kind}-${format}`;
    setExportingKey(key);
    setError(null);
    try {
      await apiDownloadFile(
        `/api/exports/${kind}?format=${format}${extraQuery}`,
        `partman-${kind}.${format}`,
      );
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'خطا در دریافت فایل خروجی.');
    } finally {
      setExportingKey(null);
    }
  };

  return (
    <div className="space-y-5">
      {/* Header & Tabs */}
      <div className="bg-white border border-[#E2E8EC] rounded-2xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-lg font-bold text-[#1F2937]">
              {isAdmin ? 'گزارش‌های عملکرد، پیگیری‌نشده‌ها و خروجی اطلاعات' : 'عملکرد من'}
            </h1>
            <p className="text-xs text-[#5B6B76] mt-0.5">
              محاسبه دقیق شاخص‌های تجمیعی بر اساس منطقه زمانی Asia/Tehran و تاریخچه واقعی پایگاه داده
            </p>
          </div>
        </div>

        {isAdmin && (
          <div className="flex flex-wrap gap-1.5 p-1 bg-[#F4F7F8] rounded-xl w-fit">
            {(
              [
                { id: 'performance', label: 'گزارش عملکرد کارشناسان' },
                { id: 'missed', label: 'مخاطبان پیگیری‌نشده (تاریخی)' },
                { id: 'exports', label: 'خروجی اطلاعات و مهاجرت' },
              ] as const
            ).map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className={`px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                  tab === t.id
                    ? 'bg-white text-[#075052] shadow-xs'
                    : 'text-[#5B6B76] hover:text-[#1F2937]'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
        )}
      </div>

      {error && (
        <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-red-700 text-sm flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* TAB 1: PERFORMANCE REPORT (§28) */}
      {tab === 'performance' && (
        <div className="space-y-4">
          <div className="bg-white border border-[#E2E8EC] rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap gap-1.5">
              {[
                { id: 'today', label: 'امروز' },
                { id: 'yesterday', label: 'دیروز' },
                { id: 'this_week', label: 'هفته جاری' },
                { id: 'last_7_days', label: '۷ روز گذشته' },
                { id: 'this_jalali_month', label: 'ماه جاری شمسی' },
                { id: 'last_30_days', label: '۳۰ روز گذشته' },
                { id: 'custom', label: 'بازه دلخواه' },
              ].map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => setPreset(p.id)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
                    preset === p.id
                      ? 'bg-[#075052] text-white border-[#075052]'
                      : 'bg-white text-[#5B6B76] border-[#E2E8EC] hover:bg-[#F4F7F8]'
                  }`}
                >
                  {p.label}
                </button>
              ))}
            </div>

            {preset === 'custom' && (
              <div className="flex items-center gap-2 text-xs">
                <input
                  type="date"
                  dir="ltr"
                  value={customFrom}
                  onChange={(e) => setCustomFrom(e.target.value)}
                  className="px-2.5 py-1.5 rounded-lg border border-[#D4DDE2]"
                />
                <span>تا</span>
                <input
                  type="date"
                  dir="ltr"
                  value={customTo}
                  onChange={(e) => setCustomTo(e.target.value)}
                  className="px-2.5 py-1.5 rounded-lg border border-[#D4DDE2]"
                />
              </div>
            )}
          </div>

          {perfLoading ? (
            <div className="bg-white border border-[#E2E8EC] rounded-2xl p-10 flex items-center justify-center gap-2 text-sm text-[#5B6B76]">
              <Loader2 className="w-5 h-5 animate-spin text-[#075052]" />
              <span>در حال محاسبه گزارش عملکرد...</span>
            </div>
          ) : perfData ? (
            <>
              {/* Agent Summary Table */}
              <div className="bg-white border border-[#E2E8EC] rounded-2xl overflow-hidden">
                <div className="px-5 py-3.5 border-b border-[#E2E8EC] flex items-center justify-between">
                  <h2 className="text-sm font-bold text-[#1F2937]">خلاصه تجمیعی عملکرد در دوره</h2>
                  <span className="text-xs text-[#5B6B76]">
                    {perfData.from_jalali} تا {perfData.to_jalali}
                  </span>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-right text-xs border-collapse">
                    <thead>
                      <tr className="bg-[#F8FAFB] border-b border-[#E2E8EC] text-[#5B6B76]">
                        <th className="py-3 px-3 font-semibold">کارشناس</th>
                        <th className="py-3 px-3 font-semibold">ثبت‌شده</th>
                        <th className="py-3 px-3 font-semibold">پاسخ نداد</th>
                        <th className="py-3 px-3 font-semibold">علاقه‌مند</th>
                        <th className="py-3 px-3 font-semibold">نیاز به پیگیری</th>
                        <th className="py-3 px-3 font-semibold">عدم تمایل</th>
                        <th className="py-3 px-3 font-semibold">خرید ثبت‌شده</th>
                        <th className="py-3 px-3 font-semibold">مخاطب جدید</th>
                        <th className="py-3 px-3 font-semibold">نرخ پاسخگویی</th>
                        <th className="py-3 px-3 font-semibold">نرخ علاقه‌مندی</th>
                        <th className="py-3 px-3 font-semibold">نرخ خرید</th>
                        <th className="py-3 px-3 font-semibold">اولین / آخرین ثبت</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#EEF2F4]">
                      {perfData.agents.map((a) => (
                        <tr key={a.user_id} className="hover:bg-[#F8FAFB]">
                          <td className="py-3 px-3 font-bold text-[#1F2937]">{a.full_name}</td>
                          <td className="py-3 px-3 font-bold text-[#075052] tabular-nums">
                            {toPersianDigits(a.completed_count)}
                          </td>
                          <td className="py-3 px-3 tabular-nums">{toPersianDigits(a.no_answer)}</td>
                          <td className="py-3 px-3 font-semibold text-[#075052] tabular-nums">
                            {toPersianDigits(a.interested)}
                          </td>
                          <td className="py-3 px-3 text-amber-700 tabular-nums">
                            {toPersianDigits(a.follow_up)}
                          </td>
                          <td className="py-3 px-3 text-red-600 tabular-nums">
                            {toPersianDigits(a.not_interested)}
                          </td>
                          <td className="py-3 px-3 font-bold text-[#16A34A] tabular-nums">
                            {toPersianDigits(a.purchased)}
                          </td>
                          <td className="py-3 px-3 tabular-nums">{toPersianDigits(a.new_contacts)}</td>
                          <td className="py-3 px-3 font-semibold tabular-nums">
                            {toPersianDigits(a.answer_rate)}٪
                          </td>
                          <td className="py-3 px-3 font-semibold tabular-nums">
                            {toPersianDigits(a.interest_rate)}٪
                          </td>
                          <td className="py-3 px-3 font-semibold tabular-nums">
                            {toPersianDigits(a.purchase_rate)}٪
                          </td>
                          <td className="py-3 px-3 text-[11px] text-[#5B6B76] tabular-nums whitespace-nowrap">
                            {a.first_call_utc
                              ? `${formatUtcToTehranJalaliDateTime(a.first_call_utc).time} تا ${formatUtcToTehranJalaliDateTime(a.last_call_utc).time}`
                              : '—'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Daily Breakdown Table */}
              <div className="bg-white border border-[#E2E8EC] rounded-2xl overflow-hidden">
                <div className="px-5 py-3.5 border-b border-[#E2E8EC]">
                  <h2 className="text-sm font-bold text-[#1F2937]">جزئیات روزبه‌روز عملکرد</h2>
                </div>
                {perfData.daily_breakdown.length === 0 ? (
                  <div className="p-8 text-center text-xs text-[#5B6B76]">
                    رکوردی در این بازه ثبت نشده است.
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-right text-xs border-collapse">
                      <thead>
                        <tr className="bg-[#F8FAFB] border-b border-[#E2E8EC] text-[#5B6B76]">
                          <th className="py-3 px-3 font-semibold">تاریخ شمسی</th>
                          <th className="py-3 px-3 font-semibold">مشمول صف</th>
                          <th className="py-3 px-3 font-semibold">تعیین وضعیت‌شده</th>
                          <th className="py-3 px-3 font-semibold">باقی‌مانده</th>
                          <th className="py-3 px-3 font-semibold">درصد تکمیل</th>
                          <th className="py-3 px-3 font-semibold">پاسخ نداد</th>
                          <th className="py-3 px-3 font-semibold">علاقه‌مند</th>
                          <th className="py-3 px-3 font-semibold">پیگیری</th>
                          <th className="py-3 px-3 font-semibold">خرید</th>
                          <th className="py-3 px-3 font-semibold">نرخ پاسخگویی</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#EEF2F4]">
                        {perfData.daily_breakdown.map((d) => (
                          <tr key={d.date} className="hover:bg-[#F8FAFB]">
                            <td className="py-2.5 px-3 font-semibold text-[#1F2937]">{d.jalali_date}</td>
                            <td className="py-2.5 px-3 tabular-nums">{toPersianDigits(d.eligible_count)}</td>
                            <td className="py-2.5 px-3 font-bold text-[#075052] tabular-nums">
                              {toPersianDigits(d.completed_count)}
                            </td>
                            <td className="py-2.5 px-3 text-amber-700 tabular-nums">
                              {toPersianDigits(d.remaining_count)}
                            </td>
                            <td className="py-2.5 px-3 font-bold tabular-nums">
                              {toPersianDigits(d.completion_rate)}٪
                            </td>
                            <td className="py-2.5 px-3 tabular-nums">{toPersianDigits(d.no_answer)}</td>
                            <td className="py-2.5 px-3 tabular-nums">{toPersianDigits(d.interested)}</td>
                            <td className="py-2.5 px-3 tabular-nums">{toPersianDigits(d.follow_up)}</td>
                            <td className="py-2.5 px-3 font-semibold text-[#16A34A] tabular-nums">
                              {toPersianDigits(d.purchased)}
                            </td>
                            <td className="py-2.5 px-3 tabular-nums">{toPersianDigits(d.answer_rate)}٪</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              {/* Mandatory Disclaimers (§28) */}
              <div className="p-4 rounded-xl bg-white border border-[#E2E8EC] text-xs text-[#5B6B76] flex items-start gap-2.5 leading-relaxed">
                <Info className="w-4 h-4 text-[#075052] shrink-0 mt-0.5" />
                <div>
                  زمان اولین و آخرین ثبت تماس صرفاً زمان ثبت نتیجه در سامانه است و معادل ساعات حضور یا کار مفید کارشناس نیست. همچنین نتیجه «خرید انجام شد» گزارش کارشناس بوده و جایگزین فاکتور حسابداری نیست. نرخ‌های چندروزه از نسبت مجموع صورت به مجموع مخرج محاسبه شده‌اند.
                </div>
              </div>
            </>
          ) : null}
        </div>
      )}

      {/* TAB 2: HISTORICAL MISSED CONTACTS (§29) */}
      {tab === 'missed' && isAdmin && (
        <div className="space-y-4">
          <div className="bg-white border border-[#E2E8EC] rounded-2xl p-4 sm:p-5 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <Calendar className="w-5 h-5 text-[#075052]" />
              <label className="text-xs font-semibold text-[#1F2937]">انتخاب تاریخ گزارش:</label>
              <input
                type="date"
                dir="ltr"
                value={targetDate}
                max={getTehranDateString()}
                onChange={(e) => setTargetDate(e.target.value)}
                className="px-3 py-1.5 rounded-xl border border-[#D4DDE2] text-sm"
              />
              {dailyReport && (
                <span className="text-xs font-bold text-[#075052]">{dailyReport.jalali_date}</span>
              )}
            </div>

            <button
              type="button"
              disabled={exportingKey === 'missed-csv'}
              onClick={() => triggerExport('missed', 'csv', `&date=${targetDate}`)}
              className="px-3.5 py-2 rounded-xl border border-[#D4DDE2] text-xs font-semibold text-[#1F2937] hover:bg-[#F4F7F8] inline-flex items-center gap-1.5"
            >
              <Download className="w-3.5 h-3.5" />
              <span>خروجی CSV پیگیری‌نشده‌ها</span>
            </button>
          </div>

          {dailyLoading ? (
            <div className="bg-white border border-[#E2E8EC] rounded-2xl p-10 flex items-center justify-center gap-2 text-sm text-[#5B6B76]">
              <Loader2 className="w-5 h-5 animate-spin text-[#075052]" />
              <span>در حال بازسازی Snapshot تاریخی...</span>
            </div>
          ) : dailyReport ? (
            <>
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
                <div className="bg-white border border-[#E2E8EC] rounded-xl p-4">
                  <div className="text-xs text-[#5B6B76]">مشمول صف آن روز</div>
                  <div className="text-xl font-bold mt-1 tabular-nums">
                    {toPersianDigits(dailyReport.eligible_count)}
                  </div>
                </div>
                <div className="bg-white border border-[#E2E8EC] rounded-xl p-4">
                  <div className="text-xs text-[#5B6B76]">تعیین وضعیت‌شده</div>
                  <div className="text-xl font-bold text-[#075052] mt-1 tabular-nums">
                    {toPersianDigits(dailyReport.completed_count)}
                  </div>
                </div>
                <div className="bg-white border border-[#E2E8EC] rounded-xl p-4">
                  <div className="text-xs text-[#5B6B76]">پیگیری‌نشده</div>
                  <div className="text-xl font-bold text-red-600 mt-1 tabular-nums">
                    {toPersianDigits(dailyReport.missed_count)}
                  </div>
                </div>
                <div className="bg-white border border-[#E2E8EC] rounded-xl p-4">
                  <div className="text-xs text-[#5B6B76]">پیشرفت آن روز</div>
                  <div className="text-xl font-bold text-[#128C78] mt-1 tabular-nums">
                    {toPersianDigits(dailyReport.progress_percent)}٪
                  </div>
                </div>
                <div className="bg-white border border-[#E2E8EC] rounded-xl p-4">
                  <div className="text-xs text-[#5B6B76]">مخاطب جدید آن روز</div>
                  <div className="text-xl font-bold mt-1 tabular-nums">
                    {toPersianDigits(dailyReport.new_contacts_count)}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
                {/* Missed Contacts List */}
                <div className="bg-white border border-[#E2E8EC] rounded-2xl overflow-hidden">
                  <div className="px-5 py-3.5 border-b border-[#E2E8EC] flex items-center justify-between">
                    <h3 className="text-sm font-bold text-red-700">
                      مخاطبان پیگیری‌نشده ({toPersianDigits(dailyReport.missed_contacts.length)})
                    </h3>
                  </div>
                  {dailyReport.missed_contacts.length === 0 ? (
                    <div className="p-8 text-center text-xs text-[#5B6B76]">
                      مخاطب پیگیری‌نشده‌ای در این تاریخ ثبت نشده است.
                    </div>
                  ) : (
                    <div className="divide-y divide-[#EEF2F4] max-h-96 overflow-y-auto">
                      {dailyReport.missed_contacts.map((m) => (
                        <div key={m.contact_id} className="px-4 py-3 flex items-center justify-between text-xs">
                          <div>
                            <div className="font-bold text-[#1F2937]">
                              {toPersianDigits(m.sort_order)}. {m.full_name}
                            </div>
                            <div className="text-[#5B6B76] mt-0.5">{m.specialty}</div>
                          </div>
                          <span className="phone-ltr font-semibold text-[#075052]">{m.mobile}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Called Contacts List */}
                <div className="bg-white border border-[#E2E8EC] rounded-2xl overflow-hidden">
                  <div className="px-5 py-3.5 border-b border-[#E2E8EC] flex items-center justify-between">
                    <h3 className="text-sm font-bold text-[#075052]">
                      مخاطبان تعیین وضعیت‌شده ({toPersianDigits(dailyReport.called_contacts.length)})
                    </h3>
                  </div>
                  {dailyReport.called_contacts.length === 0 ? (
                    <div className="p-8 text-center text-xs text-[#5B6B76]">
                      تماسی در این تاریخ ثبت نشده است.
                    </div>
                  ) : (
                    <div className="divide-y divide-[#EEF2F4] max-h-96 overflow-y-auto">
                      {dailyReport.called_contacts.map((c) => (
                        <div key={c.contact_id} className="px-4 py-3 space-y-1 text-xs">
                          <div className="flex items-center justify-between">
                            <span className="font-bold text-[#1F2937]">
                              {toPersianDigits(c.sort_order)}. {c.full_name}
                            </span>
                            <span
                              className="font-bold"
                              style={{ color: CALL_STATUS_MAP[c.call_status].color }}
                            >
                              {CALL_STATUS_MAP[c.call_status].label}
                            </span>
                          </div>
                          <div className="flex items-center justify-between text-[#5B6B76]">
                            <span>ثبت‌کننده: {c.user_name}</span>
                            <span className="tabular-nums">
                              {formatUtcToTehranJalaliDateTime(c.logged_at_utc).time}
                            </span>
                          </div>
                          {c.notes && <p className="text-[#374151] pt-0.5">{c.notes}</p>}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </>
          ) : null}
        </div>
      )}

      {/* TAB 3: EXPORTS & FUTURE MIGRATION (§31) */}
      {tab === 'exports' && isAdmin && (
        <div className="space-y-4">
          <div className="bg-white border border-[#E2E8EC] rounded-2xl p-5 space-y-4">
            <div>
              <h2 className="text-base font-bold text-[#1F2937]">خروجی اطلاعات و انتقال به سامانه جامع آینده پارت‌من</h2>
              <p className="text-xs text-[#5B6B76] mt-1 leading-relaxed">
                فایل‌های CSV با کدگذاری UTF-8 BOM، محافظت در برابر CSV Formula Injection و حفظ صفر ابتدای شماره‌ها تولید می‌شوند. فایل‌های JSON دارای Schema Version 2.0.0 بدون رمزهای عبور هستند.
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
              {[
                {
                  kind: 'contacts',
                  title: 'بانک کامل مخاطبان',
                  desc: 'شامل تمام فیلدهای پرونده، وضعیت فعال/غیرفعال و خلاصه آخرین تماس',
                },
                {
                  kind: 'calls',
                  title: 'تمام سوابق تماس‌ها',
                  desc: 'تاریخ شمسی، ساعت تهران، نام کارشناس، نتیجه تماس، موعد پیگیری و توضیحات',
                },
                {
                  kind: 'interested',
                  title: 'مخاطبان علاقه‌مند به همکاری',
                  desc: 'فهرست تعمیرکاران و صافکاران مستعد همکاری تجاری',
                },
                {
                  kind: 'purchased',
                  title: 'مخاطبان دارای نتیجه خرید',
                  desc: 'مخاطبانی که نتیجه آخرین تماس آن‌ها خرید انجام شد بوده است',
                },
                {
                  kind: 'follow-ups',
                  title: 'پیگیری‌های باز',
                  desc: 'تمام مخاطبان نیازمند پیگیری به‌همراه موعد و آخرین توضیحات',
                },
                {
                  kind: 'missed',
                  title: 'مخاطبان پیگیری‌نشده امروز',
                  desc: 'فهرست مخاطبان باقی‌مانده در صف تماس روز جاری',
                },
              ].map((item) => (
                <div
                  key={item.kind}
                  className="p-4 rounded-xl border border-[#E2E8EC] bg-[#FAFCFC] flex flex-col justify-between gap-3"
                >
                  <div>
                    <div className="text-sm font-bold text-[#1F2937]">{item.title}</div>
                    <div className="text-xs text-[#5B6B76] mt-1">{item.desc}</div>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={exportingKey === `${item.kind}-csv`}
                      onClick={() => triggerExport(item.kind, 'csv')}
                      className="px-3.5 py-2 rounded-lg bg-[#075052] text-white text-xs font-semibold hover:bg-[#063f41] inline-flex items-center gap-1.5 disabled:opacity-60"
                    >
                      <FileSpreadsheet className="w-3.5 h-3.5" />
                      <span>دانلود CSV فارسی</span>
                    </button>
                    <button
                      type="button"
                      disabled={exportingKey === `${item.kind}-json`}
                      onClick={() => triggerExport(item.kind, 'json')}
                      className="px-3.5 py-2 rounded-lg border border-[#D4DDE2] bg-white text-xs font-semibold text-[#1F2937] hover:bg-[#F4F7F8] inline-flex items-center gap-1.5 disabled:opacity-60"
                    >
                      <FileJson className="w-3.5 h-3.5" />
                      <span>دانلود JSON</span>
                    </button>
                  </div>
                </div>
              ))}
            </div>

            {/* Full Migration Bundle */}
            <div className="p-4 rounded-xl bg-[#075052]/5 border border-[#075052]/20 flex flex-wrap items-center justify-between gap-4">
              <div>
                <div className="text-sm font-bold text-[#075052]">
                  خروجی استاندارد مهاجرت (Full Relational JSON — Schema v2.0.0)
                </div>
                <div className="text-xs text-[#374151] mt-1">
                  شامل تمامی شناسه‌های یکتا، مخاطبان، سوابق تماس، اصلاحات مدیریتی، تاریخچه وضعیت و Snapshotهای روزانه (بدون هش رمزهای عبور).
                </div>
              </div>
              <button
                type="button"
                disabled={exportingKey === 'full-migration-json'}
                onClick={() => triggerExport('full-migration', 'json')}
                className="px-4 py-2.5 rounded-xl bg-[#075052] text-white text-xs font-semibold hover:bg-[#063f41] inline-flex items-center gap-2 shrink-0"
              >
                <Download className="w-4 h-4" />
                <span>دریافت بسته مهاجرت JSON</span>
              </button>
            </div>

            {/* Excel Leading-Zero Tip (§31) */}
            <div className="p-3.5 rounded-xl bg-[#F8FAFB] border border-[#E8EEF1] text-xs text-[#5B6B76] leading-relaxed">
              <strong>راهنمای باز کردن فایل CSV در Excel بدون حذف صفر اول شماره موبایل:</strong> در نرم‌افزار Excel به منوی <code>Data → From Text/CSV</code> بروید، کدگذاری <code>65001: Unicode (UTF-8)</code> را انتخاب کنید و در پنجره Transform Data نوع ستون «شماره موبایل» را روی <strong>Text</strong> قرار دهید تا صفر ابتدای شماره‌ها حفظ شود.
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
