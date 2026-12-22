<?php

declare(strict_types=1);

namespace PartMan\Validation;

/**
 * Shared Validation Contract (PHP server-authoritative mirror of shared/validation.ts).
 */
final class Validator
{
    public const ALLOWED_CALL_STATUSES = [
        'no_answer',
        'interested',
        'follow_up',
        'not_interested',
        'purchased',
    ];

    public const CALL_STATUS_META = [
        'no_answer' => ['label' => 'پاسخ نداد', 'color' => '#64748B', 'is_answered' => false],
        'interested' => ['label' => 'علاقه‌مند به همکاری', 'color' => '#075052', 'is_answered' => true],
        'follow_up' => ['label' => 'نیاز به پیگیری', 'color' => '#D97706', 'is_answered' => true],
        'not_interested' => ['label' => 'عدم تمایل به همکاری', 'color' => '#DC2626', 'is_answered' => true],
        'purchased' => ['label' => 'خرید انجام شد', 'color' => '#16A34A', 'is_answered' => true],
    ];

    public static function toLatinDigits(string $input): string
    {
        $persian = ['۰', '۱', '۲', '۳', '۴', '۵', '۶', '۷', '۸', '۹'];
        $arabic  = ['٠', '١', '٢', '٣', '٤', '٥', '٦', '٧', '٨', '٩'];
        $latin   = ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9'];
        return str_replace($arabic, $latin, str_replace($persian, $latin, $input));
    }

    public static function normalizeIranMobile(string $raw): string
    {
        $latin = trim(self::toLatinDigits($raw));
        $cleaned = preg_replace('/[\s\-().\x{200c}\x{200f}\x{202a}-\x{202e}]/u', '', $latin) ?? '';

        if (str_starts_with($cleaned, '+98')) {
            $rest = substr($cleaned, 3);
            return str_starts_with($rest, '0') ? $rest : '0' . $rest;
        }
        if (str_starts_with($cleaned, '0098')) {
            $rest = substr($cleaned, 4);
            return str_starts_with($rest, '0') ? $rest : '0' . $rest;
        }
        if (str_starts_with($cleaned, '98') && strlen($cleaned) === 12) {
            return '0' . substr($cleaned, 2);
        }
        if (str_starts_with($cleaned, '9') && strlen($cleaned) === 10) {
            return '0' . $cleaned;
        }
        return $cleaned;
    }

    public static function isValidIranMobile(string $normalized): bool
    {
        return preg_match('/^09[0-9]{9}$/', $normalized) === 1;
    }

    public static function normalizeOptionalPhone(?string $raw): ?string
    {
        if ($raw === null || trim($raw) === '') {
            return null;
        }
        $latin = self::toLatinDigits($raw);
        $cleaned = preg_replace('/[\s\-().\x{200c}\x{200f}]/u', '', $latin) ?? '';
        if ($cleaned === '') {
            return null;
        }
        if (str_starts_with($cleaned, '+98') || str_starts_with($cleaned, '0098')) {
            return self::normalizeIranMobile($cleaned);
        }
        return $cleaned;
    }

    public static function isValidCallStatus(mixed $status): bool
    {
        return is_string($status) && in_array($status, self::ALLOWED_CALL_STATUSES, true);
    }

    public static function validatePasswordStrength(string $password): ?string
    {
        $len = strlen($password);
        if ($len < 8) {
            return 'رمز عبور باید حداقل ۸ کاراکتر باشد.';
        }
        if ($len > 128) {
            return 'رمز عبور نباید بیشتر از ۱۲۸ کاراکتر باشد.';
        }
        if (preg_match('/[A-Za-z]/', $password) !== 1 || preg_match('/[0-9]/', $password) !== 1) {
            return 'رمز عبور باید شامل حداقل یک حرف انگلیسی و یک عدد باشد.';
        }
        return null;
    }

    /**
     * @param array<string, mixed> $input
     * @return array{ok: bool, errors: array<string, string>, data?: array<string, mixed>}
     */
    public static function validateContact(array $input): array
    {
        $errors = [];

        $fullName = is_string($input['full_name'] ?? null) ? trim($input['full_name']) : '';
        if (mb_strlen($fullName) < 1) {
            $errors['full_name'] = 'نام مخاطب الزامی است.';
        } elseif (mb_strlen($fullName) > 120) {
            $errors['full_name'] = 'نام مخاطب نباید بیشتر از ۱۲۰ کاراکتر باشد.';
        }

        $rawMobile = is_string($input['mobile'] ?? null) ? $input['mobile'] : '';
        $mobile = self::normalizeIranMobile($rawMobile);
        if ($mobile === '') {
            $errors['mobile'] = 'شماره موبایل الزامی است.';
        } elseif (!self::isValidIranMobile($mobile)) {
            $errors['mobile'] = 'شماره موبایل معتبر ایران وارد کنید (مثال: 09150000000).';
        }

        $specialtyRaw = is_string($input['specialty'] ?? null) ? trim($input['specialty']) : '';
        $specialty = $specialtyRaw !== '' ? $specialtyRaw : 'تعیین نشده';
        if (mb_strlen($specialty) > 80) {
            $errors['specialty'] = 'عنوان تخصص نباید بیشتر از ۸۰ کاراکتر باشد.';
        }

        $businessName = self::nullableTrimmed($input['business_name'] ?? null);
        if ($businessName !== null && mb_strlen($businessName) > 150) {
            $errors['business_name'] = 'نام تعمیرگاه نباید بیشتر از ۱۵۰ کاراکتر باشد.';
        }

        $secondaryPhone = self::normalizeOptionalPhone(is_string($input['secondary_phone'] ?? null) ? $input['secondary_phone'] : null);
        if ($secondaryPhone !== null && preg_match('/^[0-9]{7,15}$/', $secondaryPhone) !== 1) {
            $errors['secondary_phone'] = 'شماره تماس دوم معتبر نیست (۷ تا ۱۵ رقم).';
        }

        $address = self::nullableTrimmed($input['address'] ?? null);
        if ($address !== null && mb_strlen($address) > 500) {
            $errors['address'] = 'آدرس نباید بیشتر از ۵۰۰ کاراکتر باشد.';
        }

        $region = self::nullableTrimmed($input['region'] ?? null);
        if ($region !== null && mb_strlen($region) > 120) {
            $errors['region'] = 'منطقه فعالیت نباید بیشتر از ۱۲۰ کاراکتر باشد.';
        }

        $vehicleSpecialties = self::nullableTrimmed($input['vehicle_specialties'] ?? null);
        if ($vehicleSpecialties !== null && mb_strlen($vehicleSpecialties) > 250) {
            $errors['vehicle_specialties'] = 'خودروهای تخصصی نباید بیشتر از ۲۵۰ کاراکتر باشد.';
        }

        $generalNotes = self::nullableTrimmed($input['general_notes'] ?? null);
        if ($generalNotes !== null && mb_strlen($generalNotes) > 2000) {
            $errors['general_notes'] = 'توضیحات نباید بیشتر از ۲۰۰۰ کاراکتر باشد.';
        }

        if ($errors !== []) {
            return ['ok' => false, 'errors' => $errors];
        }

        return [
            'ok' => true,
            'errors' => [],
            'data' => [
                'full_name' => $fullName,
                'mobile' => $mobile,
                'specialty' => $specialty,
                'business_name' => $businessName,
                'secondary_phone' => $secondaryPhone,
                'address' => $address,
                'region' => $region,
                'vehicle_specialties' => $vehicleSpecialties,
                'general_notes' => $generalNotes,
            ],
        ];
    }

    /**
     * @param array<string, mixed> $input
     * @return array{ok: bool, errors: array<string, string>, data?: array<string, mixed>}
     */
    public static function validateCallLog(array $input): array
    {
        $errors = [];

        $contactId = filter_var($input['contact_id'] ?? null, FILTER_VALIDATE_INT);
        if ($contactId === false || $contactId <= 0) {
            $errors['contact_id'] = 'شناسه مخاطب نامعتبر است.';
        }

        $status = $input['call_status'] ?? null;
        if (!self::isValidCallStatus($status)) {
            $errors['call_status'] = 'لطفاً یکی از ۵ نتیجه مجاز تماس را انتخاب کنید.';
        }

        $notes = self::nullableTrimmed($input['notes'] ?? null);
        if ($notes !== null && mb_strlen($notes) > 2000) {
            $errors['notes'] = 'توضیحات مکالمه نباید بیشتر از ۲۰۰۰ کاراکتر باشد.';
        }

        $followUpAt = null;
        if (is_string($input['follow_up_at'] ?? null) && trim($input['follow_up_at']) !== '') {
            $cleaned = trim($input['follow_up_at']);
            if (preg_match('/^\d{4}-\d{2}-\d{2}$/', $cleaned) !== 1) {
                $errors['follow_up_at'] = 'فرمت تاریخ پیگیری نامعتبر است.';
            } else {
                $followUpAt = $cleaned;
            }
        }

        $clientQueueDate = null;
        if (is_string($input['client_queue_date'] ?? null) && trim($input['client_queue_date']) !== '') {
            $c = trim($input['client_queue_date']);
            if (preg_match('/^\d{4}-\d{2}-\d{2}$/', $c) === 1) {
                $clientQueueDate = $c;
            }
        }

        if ($errors !== []) {
            return ['ok' => false, 'errors' => $errors];
        }

        return [
            'ok' => true,
            'errors' => [],
            'data' => [
                'contact_id' => (int)$contactId,
                'call_status' => (string)$status,
                'notes' => $notes,
                'follow_up_at' => $followUpAt,
                'client_queue_date' => $clientQueueDate,
            ],
        ];
    }

    private static function nullableTrimmed(mixed $val): ?string
    {
        if (!is_string($val)) {
            return null;
        }
        $trimmed = trim($val);
        return $trimmed === '' ? null : $trimmed;
    }
}
