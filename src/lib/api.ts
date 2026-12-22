// In-memory session credentials (never persisted to localStorage or sessionStorage)
let inMemorySessionToken: string | null = null;
let inMemoryCsrfToken: string | null = null;

/**
 * Dynamically detects subdirectory mount path injected by PHP Front Controller
 * via <meta name="app-base-path" content="/partman" /> (empty string on root/subdomain).
 */
export function getAppBasePath(): string {
  if (typeof document === 'undefined') return '';
  const meta = document.querySelector('meta[name="app-base-path"]');
  const raw = meta?.getAttribute('content')?.trim() || '';
  if (!raw || raw === '/') return '';
  return '/' + raw.replace(/^\/+|\/+$/g, '');
}

export function resolveApiUrl(path: string): string {
  if (/^https?:\/\//i.test(path)) return path;
  const base = getAppBasePath();
  const normalized = path.startsWith('/') ? path : `/${path}`;
  return `${base}${normalized}`;
}

export function setAuthTokens(sessionToken: string | null, csrfToken: string | null): void {
  inMemorySessionToken = sessionToken;
  inMemoryCsrfToken = csrfToken;
}

export function setCsrfToken(csrfToken: string | null): void {
  inMemoryCsrfToken = csrfToken;
}

export function clearAuthTokens(): void {
  inMemorySessionToken = null;
  inMemoryCsrfToken = null;
}

export class ApiError extends Error {
  status: number;
  code?: string;
  data?: Record<string, unknown>;
  isNetworkError: boolean;

  constructor(
    message: string,
    status: number,
    code?: string,
    data?: Record<string, unknown>,
    isNetworkError = false,
  ) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.data = data;
    this.isNetworkError = isNetworkError;
  }
}

export async function apiFetch<T>(
  path: string,
  options: {
    method?: string;
    body?: unknown;
    headers?: Record<string, string>;
  } = {},
): Promise<T> {
  const method = (options.method || 'GET').toUpperCase();
  const headers: Record<string, string> = {
    Accept: 'application/json',
    'X-Requested-With': 'PartMan-CRM',
    ...(options.headers || {}),
  };

  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  if (inMemorySessionToken) {
    headers.Authorization = `Bearer ${inMemorySessionToken}`;
  }
  if (inMemoryCsrfToken && method !== 'GET' && method !== 'HEAD') {
    headers['X-CSRF-Token'] = inMemoryCsrfToken;
  }

  let response: Response;
  try {
    response = await fetch(resolveApiUrl(path), {
      method,
      headers,
      credentials: 'include',
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    });
  } catch {
    throw new ApiError(
      'ارتباط با سرور برقرار نشد. لطفاً اتصال شبکه را بررسی کرده و مجدداً تلاش کنید.',
      0,
      'NETWORK_ERROR',
      undefined,
      true,
    );
  }

  let parsed: Record<string, unknown> = {};
  const contentType = response.headers.get('content-type') || '';
  if (contentType.includes('application/json')) {
    try {
      parsed = (await response.json()) as Record<string, unknown>;
    } catch {
      parsed = {};
    }
  }

  if (!response.ok) {
    const message =
      typeof parsed.error === 'string'
        ? parsed.error
        : response.status >= 500
          ? 'خطای داخلی سرور رخ داد. لطفاً دوباره تلاش کنید.'
          : 'درخواست با خطا مواجه شد.';
    throw new ApiError(
      message,
      response.status,
      typeof parsed.code === 'string' ? parsed.code : undefined,
      parsed,
      false,
    );
  }

  return parsed as T;
}

/**
 * Authenticated file download helper (works with both HttpOnly cookie & in-memory Bearer token).
 */
export async function apiDownloadFile(url: string, fallbackFilename: string): Promise<void> {
  const headers: Record<string, string> = {
    'X-Requested-With': 'PartMan-CRM',
  };
  if (inMemorySessionToken) {
    headers.Authorization = `Bearer ${inMemorySessionToken}`;
  }

  let response: Response;
  try {
    response = await fetch(resolveApiUrl(url), {
      method: 'GET',
      headers,
      credentials: 'include',
    });
  } catch {
    throw new ApiError('ارتباط با سرور برای دریافت فایل برقرار نشد.', 0, 'NETWORK_ERROR', undefined, true);
  }

  if (!response.ok) {
    let msg = 'دریافت فایل با خطا مواجه شد.';
    try {
      const json = (await response.json()) as { error?: string };
      if (json.error) msg = json.error;
    } catch {
      // ignore
    }
    throw new ApiError(msg, response.status);
  }

  const blob = await response.blob();
  const disposition = response.headers.get('content-disposition') || '';
  const match = /filename="?([^"]+)"?/i.exec(disposition);
  const filename = match ? match[1] : fallbackFilename;

  const objectUrl = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = objectUrl;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
}

/**
 * Resilient clipboard copy with HTTP fallback (for local LAN / non-HTTPS XAMPP environments).
 */
export async function copyTextResilient(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall through to execCommand fallback
  }

  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    textarea.style.left = '-9999px';
    document.body.appendChild(textarea);
    textarea.focus();
    textarea.select();
    const ok = document.execCommand('copy');
    textarea.remove();
    return ok;
  } catch {
    return false;
  }
}
