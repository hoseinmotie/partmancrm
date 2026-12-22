import React, { useCallback, useEffect, useState } from 'react';
import { Calendar, PhoneCall, Loader2, AlertCircle, Clock, FileText } from 'lucide-react';
import { apiFetch, ApiError } from '../lib/api';
import type { FollowUpItem } from '../../shared/types';
import { formatUtcToTehranJalaliDateTime, toPersianDigits } from '../../shared/jalali';

interface FollowUpsViewProps {
  onCallContact: (contactId: number) => void;
  onOpenContactProfile: (contactId: number) => void;
}

type BucketFilter = 'all' | 'overdue' | 'today' | 'upcoming' | 'unscheduled';

export const FollowUpsView: React.FC<FollowUpsViewProps> = ({
  onCallContact,
  onOpenContactProfile,
}) => {
  const [data, setData] = useState<{
    today_date: string;
    counts: { today: number; overdue: number; upcoming: number; unscheduled: number };
    items: FollowUpItem[];
  } | null>(null);
  const [bucket, setBucket] = useState<BucketFilter>('all');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch<{
        today_date: string;
        counts: { today: number; overdue: number; upcoming: number; unscheduled: number };
        items: FollowUpItem[];
      }>('/api/follow-ups');
      setData(res);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'خطا در بارگذاری لیست پیگیری‌ها.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const filteredItems = data
    ? bucket === 'all'
      ? data.items
      : data.items.filter((i) => i.bucket === bucket)
    : [];

  return (
    <div className="space-y-4">
      <div className="bg-white border border-[#E2E8EC] rounded-2xl p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="text-lg font-bold text-[#1F2937]">مدیریت پیگیری‌ها</h1>
            <p className="text-xs text-[#5B6B76] mt-1 leading-relaxed">
              موعد پیگیری صرفاً جهت یادآوری و اولویت‌بندی است و جایگزین صف تماس روزانه نمی‌شود؛ تمام مخاطبان فعال همچنان هر روز در صف تماس ظاهر می‌شوند.
            </p>
          </div>
        </div>

        {data && (
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <button
              type="button"
              onClick={() => setBucket(bucket === 'overdue' ? 'all' : 'overdue')}
              className={`p-3.5 rounded-xl border text-right transition-colors ${
                bucket === 'overdue'
                  ? 'bg-red-50 border-red-300'
                  : 'bg-[#F8FAFB] border-[#E8EEF1] hover:bg-red-50/40'
              }`}
            >
              <div className="text-xs text-[#5B6B76]">پیگیری‌های عقب‌افتاده</div>
              <div className="text-2xl font-bold text-red-600 mt-1 tabular-nums">
                {toPersianDigits(data.counts.overdue)}
              </div>
            </button>

            <button
              type="button"
              onClick={() => setBucket(bucket === 'today' ? 'all' : 'today')}
              className={`p-3.5 rounded-xl border text-right transition-colors ${
                bucket === 'today'
                  ? 'bg-amber-50 border-amber-300'
                  : 'bg-[#F8FAFB] border-[#E8EEF1] hover:bg-amber-50/40'
              }`}
            >
              <div className="text-xs text-[#5B6B76]">پیگیری‌های امروز</div>
              <div className="text-2xl font-bold text-amber-600 mt-1 tabular-nums">
                {toPersianDigits(data.counts.today)}
              </div>
            </button>

            <button
              type="button"
              onClick={() => setBucket(bucket === 'upcoming' ? 'all' : 'upcoming')}
              className={`p-3.5 rounded-xl border text-right transition-colors ${
                bucket === 'upcoming'
                  ? 'bg-[#075052]/10 border-[#075052]/40'
                  : 'bg-[#F8FAFB] border-[#E8EEF1] hover:bg-[#075052]/5'
              }`}
            >
              <div className="text-xs text-[#5B6B76]">پیگیری‌های آینده</div>
              <div className="text-2xl font-bold text-[#075052] mt-1 tabular-nums">
                {toPersianDigits(data.counts.upcoming)}
              </div>
            </button>

            <button
              type="button"
              onClick={() => setBucket(bucket === 'unscheduled' ? 'all' : 'unscheduled')}
              className={`p-3.5 rounded-xl border text-right transition-colors ${
                bucket === 'unscheduled'
                  ? 'bg-slate-100 border-slate-300'
                  : 'bg-[#F8FAFB] border-[#E8EEF1] hover:bg-slate-50'
              }`}
            >
              <div className="text-xs text-[#5B6B76]">نیازمند پیگیری بدون تاریخ</div>
              <div className="text-2xl font-bold text-[#374151] mt-1 tabular-nums">
                {toPersianDigits(data.counts.unscheduled)}
              </div>
            </button>
          </div>
        )}
      </div>

      <div className="bg-white border border-[#E2E8EC] rounded-2xl overflow-hidden">
        {loading ? (
          <div className="p-10 flex items-center justify-center gap-2 text-sm text-[#5B6B76]">
            <Loader2 className="w-5 h-5 animate-spin text-[#075052]" />
            <span>در حال بارگذاری پیگیری‌ها...</span>
          </div>
        ) : error ? (
          <div className="p-8 text-center text-sm text-red-600 flex items-center justify-center gap-2">
            <AlertCircle className="w-4 h-4" />
            <span>{error}</span>
          </div>
        ) : filteredItems.length === 0 ? (
          <div className="p-10 text-center space-y-2">
            <Clock className="w-8 h-8 text-[#94A3B8] mx-auto" />
            <div className="text-sm font-semibold text-[#1F2937]">موردی برای نمایش وجود ندارد</div>
            <p className="text-xs text-[#5B6B76]">
              مخاطبانی که نتیجه آخرین تماس آن‌ها «نیاز به پیگیری» باشد در این بخش نمایش داده می‌شوند.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-[#EEF2F4]">
            {filteredItems.map((item) => {
              const bucketText =
                item.bucket === 'overdue'
                  ? 'عقب‌افتاده'
                  : item.bucket === 'today'
                    ? 'موعد امروز'
                    : item.bucket === 'upcoming'
                      ? 'آینده'
                      : 'بدون تاریخ مشخص';
              const bucketColor =
                item.bucket === 'overdue'
                  ? 'text-red-600'
                  : item.bucket === 'today'
                    ? 'text-amber-700'
                    : item.bucket === 'upcoming'
                      ? 'text-[#075052]'
                      : 'text-[#5B6B76]';

              return (
                <div
                  key={item.contact_id}
                  className="p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 hover:bg-[#F8FAFB] transition-colors"
                >
                  <div className="space-y-1.5 flex-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className={`font-bold ${bucketColor}`}>{bucketText}</span>
                      {item.follow_up_jalali && (
                        <>
                          <span className="text-[#CBD5E1]">·</span>
                          <span className="inline-flex items-center gap-1 font-semibold text-[#1F2937]">
                            <Calendar className="w-3.5 h-3.5 text-[#075052]" />
                            {item.follow_up_jalali}
                          </span>
                        </>
                      )}
                      <span className="text-[#CBD5E1]">·</span>
                      <span className="text-[#5B6B76]">{item.specialty}</span>
                    </div>

                    <div className="flex flex-wrap items-center gap-3">
                      <span className="text-base font-bold text-[#1F2937]">{item.full_name}</span>
                      <span className="phone-ltr text-sm font-semibold text-[#075052]">
                        {item.mobile}
                      </span>
                    </div>

                    {item.last_notes && (
                      <p className="text-xs text-[#374151] leading-relaxed">{item.last_notes}</p>
                    )}

                    <div className="text-[11px] text-[#5B6B76] tabular-nums">
                      آخرین تماس: {formatUtcToTehranJalaliDateTime(item.last_call_at_utc).full} توسط {item.user_name}
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => onCallContact(item.contact_id)}
                      className="px-3.5 py-2 rounded-xl bg-[#075052] text-white text-xs font-semibold hover:bg-[#063f41] inline-flex items-center gap-1.5"
                    >
                      <PhoneCall className="w-3.5 h-3.5" />
                      <span>تماس در صف</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onOpenContactProfile(item.contact_id)}
                      className="px-3 py-2 rounded-xl border border-[#D4DDE2] text-xs font-medium text-[#1F2937] hover:bg-white inline-flex items-center gap-1.5"
                    >
                      <FileText className="w-3.5 h-3.5" />
                      <span>پرونده</span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
