import React, { useState } from 'react';
import { X, UserPlus, AlertCircle, Loader2, ExternalLink } from 'lucide-react';
import { apiFetch, ApiError } from '../lib/api';
import { SPECIALTIES, type ContactRecord } from '../../shared/types';
import { normalizeIranMobile, isValidIranMobile, validateContactInput } from '../../shared/validation';

interface AddContactModalProps {
  isOpen: boolean;
  onClose: () => void;
  onCreated: (contact: ContactRecord) => void;
  onOpenExistingContact?: (contactId: number) => void;
}

export const AddContactModal: React.FC<AddContactModalProps> = ({
  isOpen,
  onClose,
  onCreated,
  onOpenExistingContact,
}) => {
  const [fullName, setFullName] = useState('');
  const [mobileRaw, setMobileRaw] = useState('');
  const [specialty, setSpecialty] = useState<string>('تعیین نشده');
  const [customSpecialty, setCustomSpecialty] = useState('');
  const [businessName, setBusinessName] = useState('');
  const [secondaryPhone, setSecondaryPhone] = useState('');
  const [region, setRegion] = useState('');
  const [vehicleSpecialties, setVehicleSpecialties] = useState('');
  const [address, setAddress] = useState('');
  const [generalNotes, setGeneralNotes] = useState('');
  const [showMore, setShowMore] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [duplicateContact, setDuplicateContact] = useState<{
    id: number;
    full_name: string;
    mobile: string;
    specialty: string;
    is_active: boolean;
  } | null>(null);

  if (!isOpen) return null;

  const normalizedPreview = normalizeIranMobile(mobileRaw);
  const mobileValid = isValidIranMobile(normalizedPreview);

  const resetForm = () => {
    setFullName('');
    setMobileRaw('');
    setSpecialty('تعیین نشده');
    setCustomSpecialty('');
    setBusinessName('');
    setSecondaryPhone('');
    setRegion('');
    setVehicleSpecialties('');
    setAddress('');
    setGeneralNotes('');
    setError(null);
    setDuplicateContact(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setDuplicateContact(null);

    const effectiveSpecialty =
      specialty === 'سایر' && customSpecialty.trim() ? customSpecialty.trim() : specialty;

    const clientCheck = validateContactInput({
      full_name: fullName,
      mobile: mobileRaw,
      specialty: effectiveSpecialty,
      business_name: businessName,
      secondary_phone: secondaryPhone,
      region,
      vehicle_specialties: vehicleSpecialties,
      address,
      general_notes: generalNotes,
    });

    if (!clientCheck.ok) {
      setError(Object.values(clientCheck.errors)[0] || 'لطفاً فیلدهای الزامی را بررسی کنید.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await apiFetch<{ contact: ContactRecord }>('/api/contacts', {
        method: 'POST',
        body: clientCheck.data,
      });
      resetForm();
      onCreated(res.contact);
      onClose();
    } catch (err) {
      if (err instanceof ApiError && err.code === 'DUPLICATE_MOBILE' && err.data?.existing_contact) {
        setDuplicateContact(
          err.data.existing_contact as {
            id: number;
            full_name: string;
            mobile: string;
            specialty: string;
            is_active: boolean;
          },
        );
        setError(err.message);
      } else {
        setError(err instanceof ApiError ? err.message : 'ثبت مخاطب با خطا مواجه شد.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/45 flex items-center justify-center p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="add-contact-title"
    >
      <div className="bg-white border border-[#E2E8EC] rounded-2xl w-full max-w-lg my-auto overflow-hidden">
        <div className="px-6 py-4 border-b border-[#E2E8EC] flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <UserPlus className="w-5 h-5 text-[#075052]" />
            <h2 id="add-contact-title" className="text-base font-bold text-[#1F2937]">
              افزودن مخاطب جدید به صف
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="بستن"
            className="p-1.5 rounded-lg text-[#5B6B76] hover:bg-[#F4F7F8] hover:text-[#1F2937]"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-4">
          {error && (
            <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-red-700 text-sm space-y-2.5">
              <div className="flex items-start gap-2">
                <AlertCircle className="w-5 h-5 shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
              {duplicateContact && (
                <div className="pt-2 border-t border-red-200/70 flex items-center justify-between gap-2 text-xs text-[#1F2937]">
                  <div>
                    <span className="font-bold">{duplicateContact.full_name}</span>
                    <span className="mx-1.5 text-[#5B6B76]">·</span>
                    <span>{duplicateContact.specialty}</span>
                    <span className="mx-1.5 text-[#5B6B76]">·</span>
                    <span className="phone-ltr">{duplicateContact.mobile}</span>
                  </div>
                  {onOpenExistingContact && (
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onOpenExistingContact(duplicateContact.id);
                      }}
                      className="text-[#075052] font-semibold flex items-center gap-1 hover:underline shrink-0"
                    >
                      <span>مشاهده پرونده</span>
                      <ExternalLink className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              )}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-[#374151] mb-1.5">
                نام و نام خانوادگی <span className="text-red-600">*</span>
              </label>
              <input
                type="text"
                required
                autoFocus
                maxLength={120}
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder="مثال: علی رضایی"
                className="w-full px-3.5 py-2.5 rounded-xl border border-[#D4DDE2] text-sm focus:outline-none focus:ring-2 focus:ring-[#075052]"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#374151] mb-1.5">
                شماره موبایل <span className="text-red-600">*</span>
              </label>
              <input
                type="tel"
                required
                dir="ltr"
                value={mobileRaw}
                onChange={(e) => setMobileRaw(e.target.value)}
                placeholder="09150000000"
                className="w-full px-3.5 py-2.5 rounded-xl border border-[#D4DDE2] text-sm phone-ltr focus:outline-none focus:ring-2 focus:ring-[#075052]"
              />
              {mobileRaw.trim() && (
                <div className={`text-[11px] mt-1 flex items-center justify-between ${mobileValid ? 'text-[#16A34A]' : 'text-amber-700'}`}>
                  <span>{mobileValid ? 'فرمت معتبر ایران' : 'باید ۱۱ رقم و با 09 شروع شود'}</span>
                  <span className="phone-ltr font-semibold">{normalizedPreview}</span>
                </div>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-[#374151] mb-1.5">تخصص</label>
              <select
                value={specialty}
                onChange={(e) => setSpecialty(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl border border-[#D4DDE2] text-sm bg-white focus:outline-none focus:ring-2 focus:ring-[#075052]"
              >
                {SPECIALTIES.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#374151] mb-1.5">
                نام تعمیرگاه (اختیاری)
              </label>
              <input
                type="text"
                maxLength={150}
                value={businessName}
                onChange={(e) => setBusinessName(e.target.value)}
                placeholder="مثال: تعمیرگاه تخصصی پارس"
                className="w-full px-3.5 py-2.5 rounded-xl border border-[#D4DDE2] text-sm focus:outline-none focus:ring-2 focus:ring-[#075052]"
              />
            </div>
          </div>

          {specialty === 'سایر' && (
            <div>
              <label className="block text-xs font-semibold text-[#374151] mb-1.5">تخصص سفارشی</label>
              <input
                type="text"
                maxLength={80}
                value={customSpecialty}
                onChange={(e) => setCustomSpecialty(e.target.value)}
                placeholder="عنوان تخصص را بنویسید"
                className="w-full px-3.5 py-2.5 rounded-xl border border-[#D4DDE2] text-sm focus:outline-none focus:ring-2 focus:ring-[#075052]"
              />
            </div>
          )}

          <div>
            <button
              type="button"
              onClick={() => setShowMore((v) => !v)}
              className="text-xs font-semibold text-[#075052] hover:underline"
            >
              {showMore ? 'بستن اطلاعات تکمیلی اختیاری' : '+ افزودن آدرس، شماره دوم، خودروهای تخصصی و توضیحات'}
            </button>
          </div>

          {showMore && (
            <div className="space-y-3.5 pt-2 border-t border-[#E2E8EC]">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-xs font-medium text-[#5B6B76] mb-1">شماره تماس دوم</label>
                  <input
                    type="tel"
                    dir="ltr"
                    value={secondaryPhone}
                    onChange={(e) => setSecondaryPhone(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-[#D4DDE2] text-sm phone-ltr focus:outline-none focus:ring-2 focus:ring-[#075052]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#5B6B76] mb-1">منطقه فعالیت</label>
                  <input
                    type="text"
                    maxLength={120}
                    value={region}
                    onChange={(e) => setRegion(e.target.value)}
                    placeholder="مثال: بلوار معلم / قاسم‌آباد"
                    className="w-full px-3 py-2 rounded-xl border border-[#D4DDE2] text-sm focus:outline-none focus:ring-2 focus:ring-[#075052]"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-[#5B6B76] mb-1">خودروهای تخصصی</label>
                <input
                  type="text"
                  maxLength={250}
                  value={vehicleSpecialties}
                  onChange={(e) => setVehicleSpecialties(e.target.value)}
                  placeholder="مثال: ام‌وی‌ام، چری، جک، لیفان، فیدلیتی"
                  className="w-full px-3 py-2 rounded-xl border border-[#D4DDE2] text-sm focus:outline-none focus:ring-2 focus:ring-[#075052]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#5B6B76] mb-1">آدرس</label>
                <input
                  type="text"
                  maxLength={500}
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-[#D4DDE2] text-sm focus:outline-none focus:ring-2 focus:ring-[#075052]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#5B6B76] mb-1">توضیحات عمومی</label>
                <textarea
                  rows={2}
                  maxLength={2000}
                  value={generalNotes}
                  onChange={(e) => setGeneralNotes(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-[#D4DDE2] text-sm focus:outline-none focus:ring-2 focus:ring-[#075052]"
                />
              </div>
            </div>
          )}

          <div className="pt-3 border-t border-[#E2E8EC] flex items-center justify-end gap-2.5">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2.5 rounded-xl border border-[#D4DDE2] text-sm font-medium text-[#374151] hover:bg-[#F4F7F8]"
            >
              انصراف
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="px-5 py-2.5 rounded-xl bg-[#075052] text-white text-sm font-semibold hover:bg-[#063f41] flex items-center gap-2 disabled:opacity-60"
            >
              {submitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <UserPlus className="w-4 h-4" />}
              <span>ثبت و افزودن به انتهای صف امروز</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
