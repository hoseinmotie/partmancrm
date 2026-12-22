import React, { useCallback, useEffect, useState } from 'react';
import {
  Search,
  UserPlus,
  Phone,
  Copy,
  Check,
  Edit3,
  Power,
  X,
  Clock,
  Loader2,
  ChevronRight,
  ChevronLeft,
  AlertCircle,
  ShieldAlert,
  PhoneCall,
} from 'lucide-react';
import { apiFetch, ApiError, copyTextResilient } from '../lib/api';
import {
  CALL_STATUS_LIST,
  CALL_STATUS_MAP,
  SPECIALTIES,
  type AuthUser,
  type CallLogRecord,
  type CallStatus,
  type ContactRecord,
} from '../../shared/types';
import {
  formatIsoDateToJalali,
  formatUtcToTehranJalaliDateTime,
  toPersianDigits,
} from '../../shared/jalali';

interface ContactsViewProps {
  user: AuthUser;
  onOpenAddContact: () => void;
  onCallContact: (contactId: number) => void;
  refreshTrigger: number;
  initialSelectedContactId?: number | null;
  onClearInitialContact?: () => void;
}

export const ContactsView: React.FC<ContactsViewProps> = ({
  user,
  onOpenAddContact,
  onCallContact,
  refreshTrigger,
  initialSelectedContactId,
  onClearInitialContact,
}) => {
  const isAdmin = user.role === 'admin';

  const [q, setQ] = useState('');
  const [specialty, setSpecialty] = useState('all');
  const [activeFilter, setActiveFilter] = useState<'all' | 'active' | 'inactive'>('all');
  const [lastStatus, setLastStatus] = useState('all');
  const [todayStatus, setTodayStatus] = useState<'all' | 'pending' | 'completed'>('all');
  const [page, setPage] = useState(1);

  const [contacts, setContacts] = useState<ContactRecord[]>([]);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Contact Detail Modal State
  const [detailId, setDetailId] = useState<number | null>(null);
  const [detailContact, setDetailContact] = useState<ContactRecord | null>(null);
  const [detailHistory, setDetailHistory] = useState<CallLogRecord[]>([]);
  const [detailLoading, setDetailLoading] = useState(false);

  // Edit Contact state
  const [isEditing, setIsEditing] = useState(false);
  const [editForm, setEditForm] = useState<Record<string, string>>({});
  const [editSaving, setEditSaving] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);

  // Deactivate/Activate reason modal state (Admin only)
  const [statusModalOpen, setStatusModalOpen] = useState(false);
  const [statusReason, setStatusReason] = useState('');
  const [statusSaving, setStatusSaving] = useState(false);

  // Admin Call Correction modal state (§25)
  const [correctingCall, setCorrectingCall] = useState<CallLogRecord | null>(null);
  const [correctionStatus, setCorrectionStatus] = useState<CallStatus>('interested');
  const [correctionNotes, setCorrectionNotes] = useState('');
  const [correctionReason, setCorrectionReason] = useState('');
  const [correctionSaving, setCorrectionSaving] = useState(false);
  const [correctionError, setCorrectionError] = useState<string | null>(null);

  const [copiedId, setCopiedId] = useState<number | null>(null);

  const fetchContacts = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({
        page: String(page),
        page_size: '30',
        active: activeFilter,
        specialty,
        last_status: lastStatus,
        today_status: todayStatus,
      });
      if (q.trim()) params.set('q', q.trim());

      const res = await apiFetch<{
        items: ContactRecord[];
        total: number;
        total_pages: number;
      }>(`/api/contacts?${params.toString()}`);

      setContacts(res.items);
      setTotal(res.total);
      setTotalPages(res.total_pages);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'خطا در بارگذاری بانک مخاطبان.');
    } finally {
      setLoading(false);
    }
  }, [q, specialty, activeFilter, lastStatus, todayStatus, page]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      fetchContacts();
    }, 150);
    return () => window.clearTimeout(timer);
  }, [fetchContacts, refreshTrigger]);

  const loadContactDetail = useCallback(async (id: number) => {
    setDetailId(id);
    setDetailLoading(true);
    setIsEditing(false);
    setEditError(null);
    try {
      const res = await apiFetch<{ contact: ContactRecord; history: CallLogRecord[] }>(
        `/api/contacts/${id}`,
      );
      setDetailContact(res.contact);
      setDetailHistory(res.history);
    } catch {
      setDetailContact(null);
      setDetailHistory([]);
    } finally {
      setDetailLoading(false);
    }
  }, []);

  useEffect(() => {
    if (initialSelectedContactId) {
      loadContactDetail(initialSelectedContactId);
      onClearInitialContact?.();
    }
  }, [initialSelectedContactId, loadContactDetail, onClearInitialContact]);

  const startEdit = () => {
    if (!detailContact) return;
    setEditForm({
      full_name: detailContact.full_name,
      mobile: detailContact.mobile,
      specialty: detailContact.specialty,
      business_name: detailContact.business_name || '',
      secondary_phone: detailContact.secondary_phone || '',
      region: detailContact.region || '',
      vehicle_specialties: detailContact.vehicle_specialties || '',
      address: detailContact.address || '',
      general_notes: detailContact.general_notes || '',
    });
    setEditError(null);
    setIsEditing(true);
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!detailContact) return;
    setEditSaving(true);
    setEditError(null);
    try {
      const res = await apiFetch<{ contact: ContactRecord }>(`/api/contacts/${detailContact.id}`, {
        method: 'PATCH',
        body: editForm,
      });
      setDetailContact(res.contact);
      setIsEditing(false);
      fetchContacts();
    } catch (err) {
      setEditError(err instanceof ApiError ? err.message : 'خطا در ذخیره ویرایش.');
    } finally {
      setEditSaving(false);
    }
  };

  const handleToggleActive = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!detailContact) return;
    setStatusSaving(true);
    try {
      const nextActive = !detailContact.is_active;
      const res = await apiFetch<{ contact: ContactRecord }>(
        `/api/admin/contacts/${detailContact.id}/status`,
        {
          method: 'POST',
          body: { is_active: nextActive, reason: statusReason.trim() || null },
        },
      );
      setDetailContact(res.contact);
      setStatusModalOpen(false);
      setStatusReason('');
      fetchContacts();
    } catch {
      // handled gracefully
    } finally {
      setStatusSaving(false);
    }
  };

  const handleSaveCorrection = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!correctingCall || !detailContact) return;
    setCorrectionSaving(true);
    setCorrectionError(null);
    try {
      await apiFetch(`/api/admin/calls/${correctingCall.id}/correction`, {
        method: 'POST',
        body: {
          corrected_status: correctionStatus,
          corrected_notes: correctionNotes,
          reason: correctionReason,
        },
      });
      setCorrectingCall(null);
      setCorrectionReason('');
      loadContactDetail(detailContact.id);
      fetchContacts();
    } catch (err) {
      setCorrectionError(err instanceof ApiError ? err.message : 'خطا در ثبت اصلاح مدیریتی.');
    } finally {
      setCorrectionSaving(false);
    }
  };

  const handleCopy = async (contact: ContactRecord) => {
    const ok = await copyTextResilient(contact.mobile);
    if (ok) {
      setCopiedId(contact.id);
      window.setTimeout(() => setCopiedId((prev) => (prev === contact.id ? null : prev)), 1800);
    }
  };

  return (
    <div className="space-y-4">
      {/* Header & Search Filters (§30) */}
      <div className="bg-white border border-[#E2E8EC] rounded-2xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-lg font-bold text-[#1F2937]">بانک اطلاعات مخاطبان</h1>
            <p className="text-xs text-[#5B6B76] mt-0.5 tabular-nums">
              مجموع نتایج: {toPersianDigits(total)} مخاطب
            </p>
          </div>
          <button
            type="button"
            onClick={onOpenAddContact}
            className="px-4 py-2.5 rounded-xl bg-[#075052] text-white text-xs font-semibold hover:bg-[#063f41] inline-flex items-center gap-2 whitespace-nowrap"
          >
            <UserPlus className="w-4 h-4" />
            <span>افزودن مخاطب جدید</span>
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
          <div className="sm:col-span-2 lg:col-span-2 relative">
            <Search className="w-4 h-4 text-[#6B7280] absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={q}
              onChange={(e) => {
                setQ(e.target.value);
                setPage(1);
              }}
              placeholder="جستجو با نام، موبایل، تعمیرگاه، تخصص یا خودرو..."
              className="w-full pr-10 pl-3.5 py-2.5 rounded-xl border border-[#D4DDE2] text-sm focus:outline-none focus:ring-2 focus:ring-[#075052]"
            />
          </div>

          <select
            value={specialty}
            onChange={(e) => {
              setSpecialty(e.target.value);
              setPage(1);
            }}
            className="px-3 py-2.5 rounded-xl border border-[#D4DDE2] text-xs bg-white focus:outline-none focus:ring-2 focus:ring-[#075052]"
          >
            <option value="all">همه تخصص‌ها</option>
            {SPECIALTIES.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>

          <select
            value={lastStatus}
            onChange={(e) => {
              setLastStatus(e.target.value);
              setPage(1);
            }}
            className="px-3 py-2.5 rounded-xl border border-[#D4DDE2] text-xs bg-white focus:outline-none focus:ring-2 focus:ring-[#075052]"
          >
            <option value="all">همه نتایج تماس</option>
            <option value="never_called">بدون تماس قبلی</option>
            {CALL_STATUS_LIST.map((s) => (
              <option key={s.value} value={s.value}>
                {s.label}
              </option>
            ))}
          </select>

          <div className="flex gap-2">
            <select
              value={todayStatus}
              onChange={(e) => {
                setTodayStatus(e.target.value as 'all' | 'pending' | 'completed');
                setPage(1);
              }}
              className="flex-1 px-2.5 py-2.5 rounded-xl border border-[#D4DDE2] text-xs bg-white focus:outline-none focus:ring-2 focus:ring-[#075052]"
            >
              <option value="all">صف امروز: همه</option>
              <option value="pending">در انتظار امروز</option>
              <option value="completed">انجام‌شده امروز</option>
            </select>

            <select
              value={activeFilter}
              onChange={(e) => {
                setActiveFilter(e.target.value as 'all' | 'active' | 'inactive');
                setPage(1);
              }}
              className="flex-1 px-2.5 py-2.5 rounded-xl border border-[#D4DDE2] text-xs bg-white focus:outline-none focus:ring-2 focus:ring-[#075052]"
            >
              <option value="all">وضعیت: همه</option>
              <option value="active">فقط فعال</option>
              <option value="inactive">فقط غیرفعال</option>
            </select>
          </div>
        </div>
      </div>

      {/* Contacts Table */}
      <div className="bg-white border border-[#E2E8EC] rounded-2xl overflow-hidden">
        {error ? (
          <div className="p-8 text-center text-sm text-red-600">{error}</div>
        ) : loading ? (
          <div className="p-10 flex items-center justify-center gap-2 text-sm text-[#5B6B76]">
            <Loader2 className="w-5 h-5 animate-spin text-[#075052]" />
            <span>در حال بارگذاری...</span>
          </div>
        ) : contacts.length === 0 ? (
          <div className="p-10 text-center text-sm text-[#5B6B76]">
            هیچ مخاطبی با این فیلترها یافت نشد.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-right text-sm border-collapse">
              <thead>
                <tr className="bg-[#F8FAFB] border-b border-[#E2E8EC] text-xs text-[#5B6B76]">
                  <th className="py-3 px-4 font-semibold w-14">ردیف</th>
                  <th className="py-3 px-4 font-semibold">نام مخاطب / تعمیرگاه</th>
                  <th className="py-3 px-4 font-semibold">تخصص</th>
                  <th className="py-3 px-4 font-semibold">شماره موبایل</th>
                  <th className="py-3 px-4 font-semibold">وضعیت امروز</th>
                  <th className="py-3 px-4 font-semibold">آخرین نتیجه</th>
                  <th className="py-3 px-4 font-semibold">تماس‌ها</th>
                  <th className="py-3 px-4 font-semibold text-left">عملیات</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EEF2F4]">
                {contacts.map((c) => {
                  const lastMeta = c.last_call_status ? CALL_STATUS_MAP[c.last_call_status] : null;
                  const todayMeta = c.today_call_status ? CALL_STATUS_MAP[c.today_call_status] : null;
                  return (
                    <tr
                      key={c.id}
                      className={`hover:bg-[#F8FAFB] transition-colors ${!c.is_active ? 'opacity-60 bg-slate-50/60' : ''}`}
                    >
                      <td className="py-3 px-4 font-semibold text-[#5B6B76] tabular-nums">
                        {toPersianDigits(c.sort_order)}
                      </td>
                      <td className="py-3 px-4">
                        <button
                          type="button"
                          onClick={() => loadContactDetail(c.id)}
                          className="font-bold text-[#1F2937] hover:text-[#075052] text-right block"
                        >
                          {c.full_name}
                          {!c.is_active && (
                            <span className="text-[11px] font-medium text-red-600 mr-2">(غیرفعال)</span>
                          )}
                        </button>
                        {c.business_name && (
                          <div className="text-xs text-[#5B6B76]">{c.business_name}</div>
                        )}
                      </td>
                      <td className="py-3 px-4 text-xs text-[#374151]">{c.specialty}</td>
                      <td className="py-3 px-4">
                        <div className="flex items-center gap-2">
                          <span className="phone-ltr font-semibold text-[#075052]">{c.mobile}</span>
                          <button
                            type="button"
                            onClick={() => handleCopy(c)}
                            title="کپی شماره"
                            className="p-1 text-[#5B6B76] hover:text-[#075052]"
                          >
                            {copiedId === c.id ? (
                              <Check className="w-3.5 h-3.5 text-[#16A34A]" />
                            ) : (
                              <Copy className="w-3.5 h-3.5" />
                            )}
                          </button>
                        </div>
                      </td>
                      <td className="py-3 px-4 text-xs">
                        {!c.is_active ? (
                          <span className="text-[#5B6B76]">خارج از صف</span>
                        ) : todayMeta ? (
                          <span className="font-semibold" style={{ color: todayMeta.color }}>
                            {todayMeta.shortLabel}
                          </span>
                        ) : (
                          <span className="text-amber-700 font-medium">در انتظار تماس</span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-xs">
                        {lastMeta ? (
                          <div>
                            <div className="font-semibold" style={{ color: lastMeta.color }}>
                              {lastMeta.label}
                            </div>
                            {c.last_call_date && (
                              <div className="text-[11px] text-[#5B6B76] tabular-nums">
                                {formatIsoDateToJalali(c.last_call_date, true)}
                              </div>
                            )}
                          </div>
                        ) : (
                          <span className="text-[#5B6B76]">—</span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-xs font-semibold tabular-nums text-[#374151]">
                        {toPersianDigits(c.total_calls)}
                      </td>
                      <td className="py-3 px-4 text-left whitespace-nowrap">
                        <div className="inline-flex items-center gap-2">
                          {c.is_active && (
                            <button
                              type="button"
                              onClick={() => onCallContact(c.id)}
                              className="px-2.5 py-1.5 rounded-lg bg-[#075052]/10 text-[#075052] hover:bg-[#075052]/15 text-xs font-semibold inline-flex items-center gap-1"
                            >
                              <PhoneCall className="w-3.5 h-3.5" />
                              <span>تماس</span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => loadContactDetail(c.id)}
                            className="px-2.5 py-1.5 rounded-lg border border-[#D4DDE2] text-xs font-medium text-[#1F2937] hover:bg-[#F4F7F8]"
                          >
                            پرونده
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {/* Pagination */}
        {totalPages > 1 && (
          <div className="px-4 py-3 border-t border-[#E2E8EC] flex items-center justify-between text-xs text-[#5B6B76]">
            <span className="tabular-nums">
              صفحه {toPersianDigits(page)} از {toPersianDigits(totalPages)}
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="p-1.5 rounded-lg border border-[#D4DDE2] disabled:opacity-40 hover:bg-[#F4F7F8]"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
              <button
                type="button"
                disabled={page >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                className="p-1.5 rounded-lg border border-[#D4DDE2] disabled:opacity-40 hover:bg-[#F4F7F8]"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Contact Profile & Timeline Drawer (§25) */}
      {detailId !== null && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/45 flex justify-end"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white w-full max-w-2xl h-full overflow-y-auto flex flex-col border-r border-[#E2E8EC]">
            <div className="px-6 py-4 border-b border-[#E2E8EC] flex items-center justify-between sticky top-0 bg-white z-10">
              <h2 className="text-base font-bold text-[#1F2937]">پرونده مخاطب و تاریخچه تماس‌ها</h2>
              <button
                type="button"
                onClick={() => setDetailId(null)}
                className="p-1.5 rounded-lg text-[#5B6B76] hover:bg-[#F4F7F8]"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {detailLoading ? (
              <div className="p-12 flex items-center justify-center gap-2 text-sm text-[#5B6B76]">
                <Loader2 className="w-5 h-5 animate-spin text-[#075052]" />
                <span>در حال دریافت پرونده...</span>
              </div>
            ) : !detailContact ? (
              <div className="p-10 text-center text-sm text-red-600">پرونده مخاطب یافت نشد.</div>
            ) : (
              <div className="p-6 space-y-6">
                {/* Contact Summary Header */}
                <div className="space-y-4 pb-5 border-b border-[#E2E8EC]">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <div className="text-xs text-[#5B6B76] flex items-center gap-2">
                        <span className="font-bold text-[#075052] tabular-nums">
                          ردیف {toPersianDigits(detailContact.sort_order)}
                        </span>
                        <span>·</span>
                        <span>{detailContact.specialty}</span>
                        <span>·</span>
                        <span className={detailContact.is_active ? 'text-[#16A34A] font-semibold' : 'text-red-600 font-semibold'}>
                          {detailContact.is_active ? 'فعال در صف روزانه' : 'غیرفعال'}
                        </span>
                      </div>
                      <h3 className="text-2xl font-bold text-[#1F2937] mt-1">
                        {detailContact.full_name}
                      </h3>
                      {detailContact.business_name && (
                        <div className="text-sm text-[#5B6B76]">{detailContact.business_name}</div>
                      )}
                    </div>

                    <div className="flex items-center gap-2">
                      {!isEditing && (
                        <button
                          type="button"
                          onClick={startEdit}
                          className="px-3 py-2 rounded-xl border border-[#D4DDE2] text-xs font-semibold text-[#1F2937] hover:bg-[#F4F7F8] inline-flex items-center gap-1.5"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                          <span>ویرایش</span>
                        </button>
                      )}
                      {isAdmin && (
                        <button
                          type="button"
                          onClick={() => setStatusModalOpen(true)}
                          className={`px-3 py-2 rounded-xl border text-xs font-semibold inline-flex items-center gap-1.5 ${
                            detailContact.is_active
                              ? 'border-red-200 text-red-700 hover:bg-red-50'
                              : 'border-emerald-200 text-emerald-700 hover:bg-emerald-50'
                          }`}
                        >
                          <Power className="w-3.5 h-3.5" />
                          <span>{detailContact.is_active ? 'غیرفعال‌سازی' : 'فعال‌سازی مجدد'}</span>
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Phone bar */}
                  <div className="p-4 rounded-xl bg-[#F8FAFB] border border-[#E8EEF1] flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <div className="text-[11px] text-[#5B6B76]">شماره موبایل</div>
                      <div className="phone-ltr text-2xl font-bold text-[#075052]">
                        {detailContact.mobile}
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => handleCopy(detailContact)}
                        className="px-3.5 py-2 rounded-xl bg-white border border-[#D4DDE2] text-xs font-semibold text-[#1F2937] inline-flex items-center gap-1.5"
                      >
                        <Copy className="w-3.5 h-3.5" />
                        <span>{copiedId === detailContact.id ? 'کپی شد' : 'کپی'}</span>
                      </button>
                      <a
                        href={`tel:${detailContact.mobile}`}
                        className="px-3.5 py-2 rounded-xl bg-[#128C78] text-white text-xs font-semibold inline-flex items-center gap-1.5"
                      >
                        <Phone className="w-3.5 h-3.5" />
                        <span>تماس</span>
                      </a>
                    </div>
                  </div>

                  {!detailContact.is_active && detailContact.deactivation_reason && (
                    <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-800">
                      <strong>دلیل توقف پیگیری:</strong> {detailContact.deactivation_reason}
                    </div>
                  )}

                  {/* Edit Form OR Profile Metadata Grid */}
                  {isEditing ? (
                    <form onSubmit={handleSaveEdit} className="space-y-3 pt-2">
                      {editError && (
                        <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-700 text-xs flex items-center gap-2">
                          <AlertCircle className="w-4 h-4 shrink-0" />
                          <span>{editError}</span>
                        </div>
                      )}
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label className="block text-xs text-[#5B6B76] mb-1">نام و نام خانوادگی</label>
                          <input
                            type="text"
                            required
                            value={editForm.full_name || ''}
                            onChange={(e) => setEditForm({ ...editForm, full_name: e.target.value })}
                            className="w-full px-3 py-2 rounded-xl border border-[#D4DDE2] text-sm"
                          />
                        </div>
                        <div>
                          <label className="block text-xs text-[#5B6B76] mb-1">شماره موبایل</label>
                          <input
                            type="tel"
                            required
                            dir="ltr"
                            value={editForm.mobile || ''}
                            onChange={(e) => setEditForm({ ...editForm, mobile: e.target.value })}
                            className="w-full px-3 py-2 rounded-xl border border-[#D4DDE2] text-sm phone-ltr"
                          />
                        </div>
                        <div>
                          <label className="block text-xs text-[#5B6B76] mb-1">تخصص</label>
                          <select
                            value={editForm.specialty || 'تعیین نشده'}
                            onChange={(e) => setEditForm({ ...editForm, specialty: e.target.value })}
                            className="w-full px-3 py-2 rounded-xl border border-[#D4DDE2] text-sm bg-white"
                          >
                            {SPECIALTIES.map((s) => (
                              <option key={s} value={s}>{s}</option>
                            ))}
                          </select>
                        </div>
                        <div>
                          <label className="block text-xs text-[#5B6B76] mb-1">نام تعمیرگاه</label>
                          <input
                            type="text"
                            value={editForm.business_name || ''}
                            onChange={(e) => setEditForm({ ...editForm, business_name: e.target.value })}
                            className="w-full px-3 py-2 rounded-xl border border-[#D4DDE2] text-sm"
                          />
                        </div>
                        <div>
                          <label className="block text-xs text-[#5B6B76] mb-1">شماره دوم</label>
                          <input
                            type="tel"
                            dir="ltr"
                            value={editForm.secondary_phone || ''}
                            onChange={(e) => setEditForm({ ...editForm, secondary_phone: e.target.value })}
                            className="w-full px-3 py-2 rounded-xl border border-[#D4DDE2] text-sm phone-ltr"
                          />
                        </div>
                        <div>
                          <label className="block text-xs text-[#5B6B76] mb-1">منطقه فعالیت</label>
                          <input
                            type="text"
                            value={editForm.region || ''}
                            onChange={(e) => setEditForm({ ...editForm, region: e.target.value })}
                            className="w-full px-3 py-2 rounded-xl border border-[#D4DDE2] text-sm"
                          />
                        </div>
                      </div>
                      <div>
                        <label className="block text-xs text-[#5B6B76] mb-1">خودروهای تخصصی</label>
                        <input
                          type="text"
                          value={editForm.vehicle_specialties || ''}
                          onChange={(e) => setEditForm({ ...editForm, vehicle_specialties: e.target.value })}
                          className="w-full px-3 py-2 rounded-xl border border-[#D4DDE2] text-sm"
                        />
                      </div>
                      <div>
                        <label className="block text-xs text-[#5B6B76] mb-1">آدرس</label>
                        <input
                          type="text"
                          value={editForm.address || ''}
                          onChange={(e) => setEditForm({ ...editForm, address: e.target.value })}
                          className="w-full px-3 py-2 rounded-xl border border-[#D4DDE2] text-sm"
                        />
                      </div>
                      <div>
                        <label className="block text-xs text-[#5B6B76] mb-1">توضیحات عمومی</label>
                        <textarea
                          rows={2}
                          value={editForm.general_notes || ''}
                          onChange={(e) => setEditForm({ ...editForm, general_notes: e.target.value })}
                          className="w-full px-3 py-2 rounded-xl border border-[#D4DDE2] text-sm"
                        />
                      </div>
                      <div className="flex justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => setIsEditing(false)}
                          className="px-4 py-2 rounded-xl border border-[#D4DDE2] text-xs font-medium"
                        >
                          انصراف
                        </button>
                        <button
                          type="submit"
                          disabled={editSaving}
                          className="px-4 py-2 rounded-xl bg-[#075052] text-white text-xs font-semibold disabled:opacity-60"
                        >
                          {editSaving ? 'در حال ذخیره...' : 'ذخیره تغییرات'}
                        </button>
                      </div>
                    </form>
                  ) : (
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs">
                      <div>
                        <div className="text-[#5B6B76]">تعداد کل تماس‌ها</div>
                        <div className="font-bold text-[#1F2937] mt-0.5 tabular-nums">
                          {toPersianDigits(detailContact.total_calls)} مورد
                        </div>
                      </div>
                      <div>
                        <div className="text-[#5B6B76]">آخرین وضعیت</div>
                        <div className="font-bold text-[#1F2937] mt-0.5">
                          {detailContact.last_call_status
                            ? CALL_STATUS_MAP[detailContact.last_call_status].label
                            : 'تماس نگرفته'}
                        </div>
                      </div>
                      <div>
                        <div className="text-[#5B6B76]">موعد پیگیری بعدی</div>
                        <div className="font-bold text-[#1F2937] mt-0.5">
                          {detailContact.next_follow_up_at
                            ? formatIsoDateToJalali(detailContact.next_follow_up_at)
                            : 'تعیین نشده'}
                        </div>
                      </div>
                      {detailContact.secondary_phone && (
                        <div>
                          <div className="text-[#5B6B76]">شماره دوم</div>
                          <div className="font-semibold phone-ltr mt-0.5">{detailContact.secondary_phone}</div>
                        </div>
                      )}
                      {detailContact.region && (
                        <div>
                          <div className="text-[#5B6B76]">منطقه فعالیت</div>
                          <div className="font-semibold mt-0.5">{detailContact.region}</div>
                        </div>
                      )}
                      {detailContact.vehicle_specialties && (
                        <div className="col-span-2 sm:col-span-3">
                          <div className="text-[#5B6B76]">خودروهای تخصصی</div>
                          <div className="font-semibold mt-0.5">{detailContact.vehicle_specialties}</div>
                        </div>
                      )}
                      {detailContact.address && (
                        <div className="col-span-2 sm:col-span-3">
                          <div className="text-[#5B6B76]">آدرس</div>
                          <div className="font-medium mt-0.5">{detailContact.address}</div>
                        </div>
                      )}
                      {detailContact.general_notes && (
                        <div className="col-span-2 sm:col-span-3">
                          <div className="text-[#5B6B76]">توضیحات عمومی</div>
                          <div className="font-medium mt-0.5">{detailContact.general_notes}</div>
                        </div>
                      )}
                    </div>
                  )}
                </div>

                {/* Call History Timeline (§25) */}
                <div className="space-y-4">
                  <div className="flex items-center justify-between">
                    <h4 className="text-sm font-bold text-[#1F2937] flex items-center gap-2">
                      <Clock className="w-4 h-4 text-[#075052]" />
                      <span>تاریخچه تماس‌ها (جدیدترین به قدیمی‌ترین)</span>
                    </h4>
                    <span className="text-xs text-[#5B6B76] tabular-nums">
                      {toPersianDigits(detailHistory.length)} سابقه
                    </span>
                  </div>

                  {detailHistory.length === 0 ? (
                    <div className="p-6 rounded-xl border border-[#E2E8EC] text-center text-xs text-[#5B6B76]">
                      هنوز هیچ تماسی برای این مخاطب ثبت نشده است.
                    </div>
                  ) : (
                    <div className="space-y-3">
                      {detailHistory.map((log) => {
                        const meta = CALL_STATUS_MAP[log.call_status];
                        const dt = formatUtcToTehranJalaliDateTime(log.logged_at_utc);
                        return (
                          <div
                            key={log.id}
                            className="p-4 rounded-xl border border-[#E2E8EC] bg-[#FAFCFC] space-y-2"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex items-center gap-2 text-xs">
                                <span className="font-bold" style={{ color: meta.color }}>
                                  {meta.label}
                                </span>
                                <span className="text-[#CBD5E1]">·</span>
                                <span className="text-[#5B6B76]">ثبت‌کننده: {log.user_name}</span>
                              </div>
                              <div className="flex items-center gap-2.5 text-xs text-[#5B6B76] tabular-nums">
                                <span>{dt.full}</span>
                                {isAdmin && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setCorrectingCall(log);
                                      setCorrectionStatus(log.call_status);
                                      setCorrectionNotes(log.notes || '');
                                      setCorrectionReason('');
                                      setCorrectionError(null);
                                    }}
                                    className="text-[#075052] font-semibold hover:underline"
                                  >
                                    اصلاح مدیریتی
                                  </button>
                                )}
                              </div>
                            </div>

                            {log.notes && (
                              <p className="text-sm text-[#1F2937] leading-relaxed">{log.notes}</p>
                            )}

                            {log.follow_up_at && (
                              <div className="text-xs text-amber-700 font-medium">
                                موعد پیگیری ثبت‌شده: {formatIsoDateToJalali(log.follow_up_at)}
                              </div>
                            )}

                            {/* Audit Trail of Admin Corrections */}
                            {log.corrections && log.corrections.length > 0 && (
                              <div className="mt-2 pt-2 border-t border-[#E2E8EC] space-y-1.5">
                                {log.corrections.map((corr) => (
                                  <div
                                    key={corr.id}
                                    className="text-[11px] text-[#5B6B76] bg-white p-2.5 rounded-lg border border-[#E8EEF1]"
                                  >
                                    <div className="font-semibold text-[#075052] flex items-center gap-1">
                                      <ShieldAlert className="w-3.5 h-3.5" />
                                      <span>
                                        اصلاح مدیریتی توسط {corr.admin_name} در{' '}
                                        {formatUtcToTehranJalaliDateTime(corr.created_at).full}
                                      </span>
                                    </div>
                                    <div className="mt-1">
                                      تغییر از «{CALL_STATUS_MAP[corr.previous_status].label}» به «
                                      {CALL_STATUS_MAP[corr.corrected_status].label}» — دلیل: {corr.reason}
                                    </div>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Admin Deactivate / Reactivate Modal */}
      {statusModalOpen && detailContact && (
        <div className="fixed inset-0 z-[60] bg-slate-900/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleToggleActive}
            className="bg-white border border-[#E2E8EC] rounded-2xl w-full max-w-md p-6 space-y-4"
          >
            <h3 className="text-base font-bold text-[#1F2937]">
              {detailContact.is_active ? 'غیرفعال‌سازی مخاطب از صف روزانه' : 'فعال‌سازی مجدد مخاطب'}
            </h3>
            <p className="text-xs text-[#5B6B76] leading-relaxed">
              {detailContact.is_active
                ? `مخاطب «${detailContact.full_name}» از صف تماس روزانه خارج می‌شود اما تمام سوابق تماس او برای همیشه محفوظ می‌ماند.`
                : `مخاطب «${detailContact.full_name}» مجدداً وارد صف تماس روزانه خواهد شد.`}
            </p>
            <div>
              <label className="block text-xs font-semibold text-[#374151] mb-1.5">
                دلیل تغییر وضعیت (اختیاری)
              </label>
              <input
                type="text"
                maxLength={300}
                value={statusReason}
                onChange={(e) => setStatusReason(e.target.value)}
                placeholder="مثال: تعطیلی تعمیرگاه / درخواست عدم تماس مجدد"
                className="w-full px-3.5 py-2.5 rounded-xl border border-[#D4DDE2] text-sm"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setStatusModalOpen(false)}
                className="px-4 py-2 rounded-xl border border-[#D4DDE2] text-xs font-medium"
              >
                انصراف
              </button>
              <button
                type="submit"
                disabled={statusSaving}
                className={`px-4 py-2 rounded-xl text-white text-xs font-semibold ${
                  detailContact.is_active ? 'bg-red-600 hover:bg-red-700' : 'bg-[#16A34A] hover:bg-emerald-700'
                }`}
              >
                {statusSaving ? 'در حال اعمال...' : 'تأیید و ثبت'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Admin Call Correction Modal (§25) */}
      {correctingCall && (
        <div className="fixed inset-0 z-[60] bg-slate-900/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveCorrection}
            className="bg-white border border-[#E2E8EC] rounded-2xl w-full max-w-md p-6 space-y-4"
          >
            <h3 className="text-base font-bold text-[#1F2937]">اصلاح مدیریتی رکورد تماس</h3>
            <p className="text-xs text-[#5B6B76] leading-relaxed">
              سابقه اصلی حذف نمی‌شود و این اصلاح به‌عنوان رخداد جداگانه با نام مدیر، زمان و دلیل در تاریخچه ثبت می‌گردد.
            </p>
            {correctionError && (
              <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-700 text-xs">
                {correctionError}
              </div>
            )}
            <div>
              <label className="block text-xs font-semibold text-[#374151] mb-1">نتیجه اصلاح‌شده</label>
              <select
                value={correctionStatus}
                onChange={(e) => setCorrectionStatus(e.target.value as CallStatus)}
                className="w-full px-3 py-2.5 rounded-xl border border-[#D4DDE2] text-sm bg-white"
              >
                {CALL_STATUS_LIST.map((s) => (
                  <option key={s.value} value={s.value}>
                    {s.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#374151] mb-1">توضیحات اصلاح‌شده</label>
              <textarea
                rows={2}
                value={correctionNotes}
                onChange={(e) => setCorrectionNotes(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-[#D4DDE2] text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#374151] mb-1">
                دلیل اصلاح <span className="text-red-600">*</span>
              </label>
              <input
                type="text"
                required
                minLength={3}
                maxLength={300}
                value={correctionReason}
                onChange={(e) => setCorrectionReason(e.target.value)}
                placeholder="مثال: انتخاب اشتباه کارشناس در هنگام ثبت"
                className="w-full px-3 py-2 rounded-xl border border-[#D4DDE2] text-sm"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setCorrectingCall(null)}
                className="px-4 py-2 rounded-xl border border-[#D4DDE2] text-xs font-medium"
              >
                انصراف
              </button>
              <button
                type="submit"
                disabled={correctionSaving}
                className="px-4 py-2 rounded-xl bg-[#075052] text-white text-xs font-semibold"
              >
                {correctionSaving ? 'در حال ثبت...' : 'ثبت اصلاح مدیریتی'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
