import React, { useCallback, useEffect, useState } from 'react';
import { Search, Loader2, AlertCircle } from 'lucide-react';
import { apiFetch, ApiError } from '../lib/api';
import { CALL_STATUS_LIST, CALL_STATUS_MAP, type CallLogRecord } from '../../shared/types';
import {
  formatIsoDateToJalali,
  formatUtcToTehranJalaliDateTime,
  toPersianDigits,
} from '../../shared/jalali';

interface CallHistoryViewProps {
  onOpenContactProfile: (contactId: number) => void;
}

export const CallHistoryView: React.FC<CallHistoryViewProps> = ({ onOpenContactProfile }) => {
  const [items, setItems] = useState<CallLogRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('all');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({ status, limit: '200' });
      if (q.trim()) params.set('q', q.trim());
      if (from) params.set('from', from);
      if (to) params.set('to', to);
      const res = await apiFetch<{ items: CallLogRecord[] }>(`/api/calls?${params.toString()}`);
      setItems(res.items);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'خطا در دریافت تاریخچه تماس‌ها.');
    } finally {
      setLoading(false);
    }
  }, [q, status, from, to]);

  useEffect(() => {
    const t = window.setTimeout(load, 150);
    return () => window.clearTimeout(t);
  }, [load]);

  return (
    <div className="space-y-4">
      <div className="bg-white border border-[#E2E8EC] rounded-2xl p-4 sm:p-5 space-y-4">
        <div>
          <h1 className="text-lg font-bold text-[#1F2937]">تاریخچه کامل تماس‌ها</h1>
          <p className="text-xs text-[#5B6B76] mt-0.5 tabular-nums">
            نمایش {toPersianDigits(items.length)} رکورد ثبت‌شده (سوابق تماس قابل حذف نیستند)
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="relative">
            <Search className="w-4 h-4 text-[#6B7280] absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="جستجو در نام، موبایل یا توضیحات..."
              className="w-full pr-10 pl-3 py-2.5 rounded-xl border border-[#D4DDE2] text-sm focus:outline-none focus:ring-2 focus:ring-[#075052]"
            />
          </div>

          <select
            value={status}
            onChange={(e) => setStatus(e.target.value)}
            className="px-3 py-2.5 rounded-xl border border-[#D4DDE2] text-xs bg-white"
          >
            <option value="all">همه نتایج تماس</option>
            {CALL_STATUS_LIST.map((s) => (
              <option key={s.value} value={s.value}>
                {s.label}
              </option>
            ))}
          </select>

          <input
            type="date"
            dir="ltr"
            value={from}
            onChange={(e) => setFrom(e.target.value)}
            aria-label="از تاریخ"
            className="px-3 py-2.5 rounded-xl border border-[#D4DDE2] text-xs"
          />

          <input
            type="date"
            dir="ltr"
            value={to}
            onChange={(e) => setTo(e.target.value)}
            aria-label="تا تاریخ"
            className="px-3 py-2.5 rounded-xl border border-[#D4DDE2] text-xs"
          />
        </div>
      </div>

      <div className="bg-white border border-[#E2E8EC] rounded-2xl overflow-hidden">
        {loading ? (
          <div className="p-10 flex items-center justify-center gap-2 text-sm text-[#5B6B76]">
            <Loader2 className="w-5 h-5 animate-spin text-[#075052]" />
            <span>در حال بارگذاری تاریخچه تماس‌ها...</span>
          </div>
        ) : error ? (
          <div className="p-8 text-center text-sm text-red-600 flex items-center justify-center gap-2">
            <AlertCircle className="w-4 h-4" />
            <span>{error}</span>
          </div>
        ) : items.length === 0 ? (
          <div className="p-10 text-center text-xs text-[#5B6B76]">
            هیچ سابقه‌ای با این فیلترها یافت نشد.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-right text-xs border-collapse">
              <thead>
                <tr className="bg-[#F8FAFB] border-b border-[#E2E8EC] text-[#5B6B76]">
                  <th className="py-3 px-4 font-semibold">تاریخ و ساعت (تهران)</th>
                  <th className="py-3 px-4 font-semibold">مخاطب</th>
                  <th className="py-3 px-4 font-semibold">موبایل</th>
                  <th className="py-3 px-4 font-semibold">نتیجه تماس</th>
                  <th className="py-3 px-4 font-semibold">کارشناس</th>
                  <th className="py-3 px-4 font-semibold">موعد پیگیری</th>
                  <th className="py-3 px-4 font-semibold">توضیحات</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EEF2F4]">
                {items.map((log) => {
                  const meta = CALL_STATUS_MAP[log.call_status];
                  const dt = formatUtcToTehranJalaliDateTime(log.logged_at_utc);
                  return (
                    <tr key={log.id} className="hover:bg-[#F8FAFB]">
                      <td className="py-3 px-4 tabular-nums whitespace-nowrap text-[#374151]">
                        {dt.full}
                      </td>
                      <td className="py-3 px-4">
                        <button
                          type="button"
                          onClick={() => onOpenContactProfile(log.contact_id)}
                          className="font-bold text-[#1F2937] hover:text-[#075052] text-right"
                        >
                          {log.contact_name}
                        </button>
                      </td>
                      <td className="py-3 px-4 phone-ltr text-[#075052] font-semibold">
                        {log.contact_mobile}
                      </td>
                      <td className="py-3 px-4 font-bold whitespace-nowrap" style={{ color: meta.color }}>
                        {meta.label}
                      </td>
                      <td className="py-3 px-4 text-[#5B6B76] whitespace-nowrap">{log.user_name}</td>
                      <td className="py-3 px-4 whitespace-nowrap text-amber-700">
                        {log.follow_up_at ? formatIsoDateToJalali(log.follow_up_at, true) : '—'}
                      </td>
                      <td className="py-3 px-4 text-[#374151] max-w-xs truncate" title={log.notes || ''}>
                        {log.notes || '—'}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
