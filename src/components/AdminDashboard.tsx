import React, { useCallback, useEffect, useState } from 'react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  LineChart,
  Line,
  PieChart,
  Pie,
  Cell,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
} from 'recharts';
import { Loader2, AlertCircle, BarChart3, RefreshCw } from 'lucide-react';
import { apiFetch, ApiError } from '../lib/api';
import type { DashboardData, DateRangePreset } from '../../shared/types';
import { getTehranDateString, toPersianDigits } from '../../shared/jalali';

const PRESET_OPTIONS: Array<{ id: DateRangePreset; label: string }> = [
  { id: 'today', label: 'امروز' },
  { id: 'yesterday', label: 'دیروز' },
  { id: 'this_week', label: 'هفته جاری' },
  { id: 'last_7_days', label: '۷ روز گذشته' },
  { id: 'this_jalali_month', label: 'ماه جاری شمسی' },
  { id: 'last_30_days', label: '۳۰ روز گذشته' },
  { id: 'all_time', label: 'کل دوره' },
  { id: 'custom', label: 'بازه دلخواه' },
];

export const AdminDashboard: React.FC = () => {
  const [preset, setPreset] = useState<DateRangePreset>('last_7_days');
  const [customFrom, setCustomFrom] = useState(getTehranDateString());
  const [customTo, setCustomTo] = useState(getTehranDateString());
  const [data, setData] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadDashboard = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({ preset });
      if (preset === 'custom') {
        params.set('from', customFrom);
        params.set('to', customTo);
      }
      const res = await apiFetch<DashboardData>(`/api/dashboard?${params.toString()}`);
      setData(res);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'خطا در دریافت آمار داشبورد مدیریت.');
    } finally {
      setLoading(false);
    }
  }, [preset, customFrom, customTo]);

  useEffect(() => {
    loadDashboard();
  }, [loadDashboard]);

  const hasPeriodCalls = (data?.kpis.period_total_calls || 0) > 0;
  const nonZeroOutcomes =
    data?.charts.outcome_distribution.filter((o) => o.count > 0) || [];

  return (
    <div className="space-y-5">
      {/* Header & Period Filters (§27) */}
      <div className="bg-white border border-[#E2E8EC] rounded-2xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-lg font-bold text-[#1F2937]">داشبورد مدیریت پارت‌من</h1>
            {data && (
              <p className="text-xs text-[#5B6B76] mt-0.5">
                بازه گزارش: {data.range.from_jalali} تا {data.range.to_jalali} · امروز: {data.today_jalali}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={loadDashboard}
            disabled={loading}
            className="px-3.5 py-2 rounded-xl border border-[#D4DDE2] text-xs font-semibold text-[#1F2937] hover:bg-[#F4F7F8] inline-flex items-center gap-1.5"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>بروزرسانی</span>
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 p-1 bg-[#F4F7F8] rounded-xl">
          {PRESET_OPTIONS.map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => setPreset(opt.id)}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                preset === opt.id
                  ? 'bg-white text-[#075052] shadow-xs'
                  : 'text-[#5B6B76] hover:text-[#1F2937]'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>

        {preset === 'custom' && (
          <div className="flex flex-wrap items-center gap-3 pt-1 text-xs">
            <label className="flex items-center gap-2">
              <span className="text-[#5B6B76]">از تاریخ:</span>
              <input
                type="date"
                dir="ltr"
                value={customFrom}
                onChange={(e) => setCustomFrom(e.target.value)}
                className="px-3 py-1.5 rounded-lg border border-[#D4DDE2]"
              />
            </label>
            <label className="flex items-center gap-2">
              <span className="text-[#5B6B76]">تا تاریخ:</span>
              <input
                type="date"
                dir="ltr"
                value={customTo}
                onChange={(e) => setCustomTo(e.target.value)}
                className="px-3 py-1.5 rounded-lg border border-[#D4DDE2]"
              />
            </label>
          </div>
        )}
      </div>

      {loading && !data ? (
        <div className="bg-white border border-[#E2E8EC] rounded-2xl p-12 flex items-center justify-center gap-2 text-sm text-[#5B6B76]">
          <Loader2 className="w-5 h-5 animate-spin text-[#075052]" />
          <span>در حال محاسبه آمار واقعی از پایگاه داده...</span>
        </div>
      ) : error ? (
        <div className="bg-white border border-red-200 rounded-2xl p-8 text-center text-sm text-red-600 flex items-center justify-center gap-2">
          <AlertCircle className="w-5 h-5" />
          <span>{error}</span>
        </div>
      ) : data ? (
        <>
          {/* Live Today Progress Strip */}
          <div className="bg-white border border-[#E2E8EC] rounded-2xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-bold text-[#1F2937]">وضعیت لحظه‌ای صف تماس امروز</h2>
              <span className="text-xs font-bold text-[#128C78] tabular-nums">
                پیشرفت امروز: {toPersianDigits(data.kpis.today_progress_percent)}٪
              </span>
            </div>
            <div className="h-2.5 w-full bg-[#E8EEF1] rounded-full overflow-hidden">
              <div
                className="h-full bg-[#075052] rounded-full transition-all duration-300"
                style={{ width: `${Math.min(100, data.kpis.today_progress_percent)}%` }}
              />
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 pt-1">
              <KpiTile label="کل مخاطبان بانک" value={data.kpis.total_contacts} />
              <KpiTile label="مخاطبان فعال" value={data.kpis.active_contacts} accent="#075052" />
              <KpiTile label="مخاطبان غیرفعال" value={data.kpis.inactive_contacts} muted />
              <KpiTile label="تماس‌های ثبت‌شده امروز" value={data.kpis.today_completed} accent="#128C78" />
              <KpiTile label="باقی‌مانده امروز" value={data.kpis.today_remaining} accent="#D97706" />
              <KpiTile label="پیگیری‌های عقب‌افتاده" value={data.kpis.overdue_follow_ups} accent="#DC2626" />
            </div>
          </div>

          {/* Period Outcomes & Conversion Rates Grid (§27 — all 14 KPIs) */}
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-4 gap-3.5">
            <KpiCard
              label="کل تماس‌های بازه"
              value={toPersianDigits(data.kpis.period_total_calls)}
              sub={`نرخ پاسخگویی: ${toPersianDigits(data.kpis.answer_rate)}٪`}
            />
            <KpiCard
              label="تماس‌های دارای پاسخ"
              value={toPersianDigits(data.kpis.period_answered)}
              sub={`پاسخ نداده: ${toPersianDigits(data.kpis.period_no_answer)}`}
              accent="#075052"
            />
            <KpiCard
              label="علاقه‌مند به همکاری"
              value={toPersianDigits(data.kpis.period_interested)}
              sub={`نرخ علاقه‌مندی: ${toPersianDigits(data.kpis.interest_rate)}٪`}
              accent="#075052"
            />
            <KpiCard
              label="نیازمند پیگیری"
              value={toPersianDigits(data.kpis.period_follow_up)}
              sub={`عدم تمایل: ${toPersianDigits(data.kpis.period_not_interested)}`}
              accent="#D97706"
            />
            <KpiCard
              label="خریدهای ثبت‌شده"
              value={toPersianDigits(data.kpis.period_purchased)}
              sub={`نرخ خرید ثبت‌شده: ${toPersianDigits(data.kpis.purchase_rate)}٪`}
              accent="#16A34A"
            />
            <KpiCard
              label="پاسخ نداده‌ها"
              value={toPersianDigits(data.kpis.period_no_answer)}
              sub="خارج‌شده از صف همان روز"
            />
            <KpiCard
              label="عدم تمایل به همکاری"
              value={toPersianDigits(data.kpis.period_not_interested)}
              sub="ثبت‌شده در بازه انتخابی"
              accent="#DC2626"
            />
            <KpiCard
              label="مخاطبان جدید اضافه‌شده"
              value={toPersianDigits(data.kpis.period_new_contacts)}
              sub="ثبت‌شده در بازه انتخابی"
              accent="#128C78"
            />
          </div>

          {/* Charts Grid (§27 — Real DB data with Empty States) */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            {/* Calls & Answered Trend */}
            <div className="lg:col-span-8 bg-white border border-[#E2E8EC] rounded-2xl p-5 space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-[#1F2937]">روند تعداد تماس‌ها، پاسخ‌داده‌ها و خرید ثبت‌شده</h3>
                <span className="text-xs text-[#5B6B76]">بر اساس تاریخ محلی ایران</span>
              </div>
              {!hasPeriodCalls ? (
                <ChartEmptyState message="در این بازه زمانی هنوز تماسی ثبت نشده است." />
              ) : (
                <div className="h-64 w-full" dir="ltr">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={data.charts.daily_trend}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#EEF2F4" />
                      <XAxis dataKey="jalali_short" tick={{ fontSize: 11, fill: '#5B6B76' }} />
                      <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#5B6B76' }} />
                      <Tooltip />
                      <Bar dataKey="answered" name="دارای پاسخ" fill="#075052" radius={[4, 4, 0, 0]} />
                      <Bar dataKey="no_answer" name="پاسخ نداد" fill="#94A3B8" radius={[4, 4, 0, 0]} />
                      <Bar dataKey="purchased" name="خرید ثبت‌شده" fill="#16A34A" radius={[4, 4, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              )}
            </div>

            {/* Outcome Distribution Pie */}
            <div className="lg:col-span-4 bg-white border border-[#E2E8EC] rounded-2xl p-5 space-y-4">
              <h3 className="text-sm font-bold text-[#1F2937]">توزیع نتایج تماس</h3>
              {nonZeroOutcomes.length === 0 ? (
                <ChartEmptyState message="داده‌ای برای توزیع نتایج در این بازه وجود ندارد." />
              ) : (
                <div className="space-y-4">
                  <div className="h-48 w-full" dir="ltr">
                    <ResponsiveContainer width="100%" height="100%">
                      <PieChart>
                        <Pie
                          data={nonZeroOutcomes}
                          dataKey="count"
                          nameKey="label"
                          cx="50%"
                          cy="50%"
                          innerRadius={45}
                          outerRadius={75}
                          paddingAngle={2}
                        >
                          {nonZeroOutcomes.map((entry) => (
                            <Cell key={entry.status} fill={entry.color} />
                          ))}
                        </Pie>
                        <Tooltip />
                      </PieChart>
                    </ResponsiveContainer>
                  </div>
                  <div className="space-y-1.5 text-xs">
                    {data.charts.outcome_distribution.map((o) => (
                      <div key={o.status} className="flex items-center justify-between">
                        <span className="flex items-center gap-2 text-[#374151]">
                          <span
                            className="w-2.5 h-2.5 rounded-xs shrink-0"
                            style={{ backgroundColor: o.color }}
                          />
                          {o.label}
                        </span>
                        <span className="font-bold tabular-nums text-[#1F2937]">
                          {toPersianDigits(o.count)}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* Daily Progress & Answer Rate Trend */}
            <div className="lg:col-span-7 bg-white border border-[#E2E8EC] rounded-2xl p-5 space-y-4">
              <h3 className="text-sm font-bold text-[#1F2937]">روند پیشرفت روزانه صف و نرخ پاسخگویی (٪)</h3>
              {!hasPeriodCalls ? (
                <ChartEmptyState message="پس از ثبت تماس‌ها، نمودار پیشرفت روزانه و نرخ پاسخگویی نمایش داده می‌شود." />
              ) : (
                <div className="h-60 w-full" dir="ltr">
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={data.charts.daily_trend}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#EEF2F4" />
                      <XAxis dataKey="jalali_short" tick={{ fontSize: 11, fill: '#5B6B76' }} />
                      <YAxis domain={[0, 100]} tick={{ fontSize: 11, fill: '#5B6B76' }} />
                      <Tooltip />
                      <Line
                        type="monotone"
                        dataKey="progress_percent"
                        name="پیشرفت صف (٪)"
                        stroke="#075052"
                        strokeWidth={2.5}
                        dot={{ r: 3 }}
                      />
                      <Line
                        type="monotone"
                        dataKey="answer_rate"
                        name="نرخ پاسخگویی (٪)"
                        stroke="#128C78"
                        strokeWidth={2}
                        dot={{ r: 3 }}
                      />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              )}
            </div>

            {/* Specialty Breakdown */}
            <div className="lg:col-span-5 bg-white border border-[#E2E8EC] rounded-2xl p-5 space-y-4">
              <h3 className="text-sm font-bold text-[#1F2937]">تفکیک تخصص مخاطبان فعال</h3>
              {data.charts.specialty_breakdown.length === 0 ? (
                <ChartEmptyState message="مخاطب فعالی ثبت نشده است." />
              ) : (
                <div className="space-y-2.5 max-h-60 overflow-y-auto pl-1">
                  {data.charts.specialty_breakdown.map((item) => {
                    const pct = data.kpis.active_contacts
                      ? Math.round((item.count / data.kpis.active_contacts) * 100)
                      : 0;
                    return (
                      <div key={item.specialty} className="space-y-1">
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-medium text-[#1F2937]">{item.specialty}</span>
                          <span className="text-[#5B6B76] tabular-nums">
                            {toPersianDigits(item.count)} نفر ({toPersianDigits(pct)}٪)
                          </span>
                        </div>
                        <div className="h-2 bg-[#EEF2F4] rounded-full overflow-hidden">
                          <div
                            className="h-full bg-[#128C78] rounded-full"
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {/* Transparency Note (§28) */}
          <div className="text-xs text-[#5B6B76] bg-white border border-[#E2E8EC] rounded-xl px-4 py-3">
            نکته مدیریتی: شاخص «خرید انجام شد» نشان‌دهنده نتیجه ثبت‌شده توسط کارشناس فروش در پیگیری تلفنی است و جایگزین فاکتور حسابداری یا سند فروش قطعی فروشگاه محسوب نمی‌شود.
          </div>
        </>
      ) : null}
    </div>
  );
};

const KpiTile: React.FC<{ label: string; value: number; accent?: string; muted?: boolean }> = ({
  label,
  value,
  accent,
  muted,
}) => (
  <div className="p-3 rounded-xl bg-[#F8FAFB] border border-[#E8EEF1]">
    <div className="text-[11px] text-[#5B6B76]">{label}</div>
    <div
      className={`text-xl font-bold mt-1 tabular-nums ${muted ? 'text-[#64748B]' : 'text-[#1F2937]'}`}
      style={accent ? { color: accent } : undefined}
    >
      {toPersianDigits(value)}
    </div>
  </div>
);

const KpiCard: React.FC<{ label: string; value: string; sub: string; accent?: string }> = ({
  label,
  value,
  sub,
  accent,
}) => (
  <div className="bg-white border border-[#E2E8EC] rounded-2xl p-4 space-y-1">
    <div className="text-xs text-[#5B6B76]">{label}</div>
    <div
      className="text-2xl font-bold tabular-nums text-[#1F2937]"
      style={accent ? { color: accent } : undefined}
    >
      {value}
    </div>
    <div className="text-[11px] text-[#5B6B76] tabular-nums">{sub}</div>
  </div>
);

const ChartEmptyState: React.FC<{ message: string }> = ({ message }) => (
  <div className="h-52 rounded-xl bg-[#F8FAFB] border border-dashed border-[#D4DDE2] flex flex-col items-center justify-center text-center p-4 gap-2">
    <BarChart3 className="w-7 h-7 text-[#94A3B8]" />
    <p className="text-xs text-[#5B6B76] max-w-xs">{message}</p>
  </div>
);
