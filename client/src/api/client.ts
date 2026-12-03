import { BuildingResponse, NotificationItem, PaymentDueItem, Warden } from '../types';

const TOKEN_KEY = 'hbt_warden_token';
const REQUEST_TIMEOUT_MS = 20000;

export type ApiErrorCategory =
  | 'network'
  | 'timeout'
  | 'cancelled'
  | 'invalid_json'
  | 'unexpected_html'
  | 'auth'
  | 'validation'
  | 'conflict'
  | 'not_found'
  | 'rate_limit'
  | 'server'
  | 'unknown';

export class ApiError extends Error {
  readonly status: number | null;
  readonly requestId: string | null;
  readonly category: ApiErrorCategory;
  readonly serverCode: string | null;

  constructor(params: {
    message: string;
    status?: number | null;
    requestId?: string | null;
    category: ApiErrorCategory;
    serverCode?: string | null;
  }) {
    super(params.message);
    this.name = 'ApiError';
    this.status = params.status ?? null;
    this.requestId = params.requestId ?? null;
    this.category = params.category;
    this.serverCode = params.serverCode ?? null;
  }
}

export function getStoredToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

export function setStoredToken(token: string | null): void {
  if (token) {
    localStorage.setItem(TOKEN_KEY, token);
  } else {
    localStorage.removeItem(TOKEN_KEY);
  }
}

/**
 * Resolves a request path against an optional VITE_API_URL while preventing
 * malformed bases or duplicate /api prefixes (e.g. https://host/api + /api/auth/login).
 */
export function buildApiUrl(
  path: string,
  rawBaseUrl: string | undefined = import.meta.env.VITE_API_URL
): string {
  const normalizedPath = `/${path.trim().replace(/^\/+/, '')}`.replace(/\/{2,}/g, '/');
  const trimmedBase = (rawBaseUrl ?? '').trim().replace(/\/+$/, '');

  if (!trimmedBase) {
    return normalizedPath;
  }

  if (!/^https?:\/\//i.test(trimmedBase) && !trimmedBase.startsWith('/')) {
    throw new ApiError({
      message: 'The application API URL configuration is invalid.',
      category: 'unknown',
    });
  }

  const normalizedBase =
    trimmedBase.endsWith('/api') &&
    (normalizedPath === '/api' || normalizedPath.startsWith('/api/'))
      ? trimmedBase.slice(0, -4)
      : trimmedBase;

  return `${normalizedBase}${normalizedPath}`;
}

interface RequestOptions extends RequestInit {
  auth?: boolean;
  timeoutMs?: number;
}

function categoryForHttpStatus(status: number): ApiErrorCategory {
  if (status === 401 || status === 403) return 'auth';
  if (status === 400 || status === 422) return 'validation';
  if (status === 404) return 'not_found';
  if (status === 409) return 'conflict';
  if (status === 429) return 'rate_limit';
  if (status >= 500) return 'server';
  return 'unknown';
}

function defaultMessageForStatus(status: number): string {
  switch (status) {
    case 400:
      return 'Please check the details you entered and try again.';
    case 401:
      return 'Your session expired. Please sign in again.';
    case 403:
      return 'You do not have permission for this action.';
    case 404:
      return 'The requested API endpoint could not be found.';
    case 409:
      return 'This record already exists or was changed elsewhere.';
    case 413:
      return 'The submitted request was too large.';
    case 429:
      return 'Too many requests. Please wait a moment and try again.';
    case 502:
    case 503:
    case 504:
      return 'The server is temporarily unavailable. Please try again in a moment.';
    default:
      return status >= 500
        ? 'The server could not complete that request right now. Please try again.'
        : 'Could not complete that step. Please try again.';
  }
}

function looksLikeHtml(contentType: string, rawText: string): boolean {
  if (contentType.toLowerCase().includes('text/html')) return true;
  const trimmed = rawText.trim().toLowerCase();
  return trimmed.startsWith('<!doctype') || trimmed.startsWith('<html') || trimmed.startsWith('<');
}

async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const { auth = true, timeoutMs = REQUEST_TIMEOUT_MS, signal: externalSignal, ...fetchOptions } = options;

  if (externalSignal?.aborted) {
    throw new ApiError({
      message: 'The request was cancelled.',
      category: 'cancelled',
    });
  }

  const url = buildApiUrl(path);
  const headers = new Headers(fetchOptions.headers);
  if (!headers.has('Content-Type') && fetchOptions.body) {
    headers.set('Content-Type', 'application/json');
  }
  if (auth) {
    const token = getStoredToken();
    if (token) {
      headers.set('Authorization', `Bearer ${token}`);
    }
  }

  const controller = new AbortController();
  let timedOut = false;
  let cancelled = false;

  const onExternalAbort = () => {
    cancelled = true;
    controller.abort();
  };

  if (externalSignal) {
    externalSignal.addEventListener('abort', onExternalAbort, { once: true });
  }

  const timeoutId = window.setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  let res: Response;
  let rawText: string;
  try {
    res = await fetch(url, {
      ...fetchOptions,
      headers,
      signal: controller.signal,
    });
    // Keep the timeout active until the full response body has finished streaming.
    rawText = await res.text();
  } catch (err) {
    if (cancelled || externalSignal?.aborted) {
      throw new ApiError({
        message: 'The request was cancelled.',
        category: 'cancelled',
      });
    }
    if (timedOut || (err instanceof DOMException && err.name === 'AbortError')) {
      throw new ApiError({
        message: 'The request timed out. Please check your connection and try again.',
        category: 'timeout',
      });
    }
    console.error('[API Network Error]', path);
    throw new ApiError({
      message: 'Could not reach the server. Check your internet connection and try again.',
      category: 'network',
    });
  } finally {
    window.clearTimeout(timeoutId);
    if (externalSignal) {
      externalSignal.removeEventListener('abort', onExternalAbort);
    }
  }

  const headerRequestId = res.headers.get('x-request-id');
  const contentType = res.headers.get('content-type') ?? '';
  const isHtml = Boolean(rawText) && looksLikeHtml(contentType, rawText);

  let parsed: ({ error?: string; code?: string; requestId?: string } & T) | null = null;
  let jsonParseFailed = false;

  if (rawText && !isHtml) {
    const trimmed = rawText.trim();
    if (
      contentType.toLowerCase().includes('application/json') ||
      trimmed.startsWith('{') ||
      trimmed.startsWith('[')
    ) {
      try {
        parsed = JSON.parse(rawText) as { error?: string; code?: string; requestId?: string } & T;
      } catch {
        jsonParseFailed = true;
      }
    } else {
      jsonParseFailed = true;
    }
  }

  const requestId =
    headerRequestId ??
    (parsed && typeof parsed.requestId === 'string' ? parsed.requestId : null);
  const serverCode = parsed && typeof parsed.code === 'string' ? parsed.code : null;

  if (!res.ok) {
    const serverMessage =
      parsed && typeof parsed.error === 'string' && parsed.error.trim()
        ? parsed.error.trim()
        : null;

    if (isHtml) {
      console.warn('[API Unexpected HTML Error Response]', path, res.status, requestId);
    } else if (jsonParseFailed) {
      console.warn('[API Invalid JSON Error Response]', path, res.status, requestId);
    }

    throw new ApiError({
      message: serverMessage || defaultMessageForStatus(res.status),
      status: res.status,
      requestId,
      category:
        isHtml && res.status < 500
          ? 'unexpected_html'
          : categoryForHttpStatus(res.status),
      serverCode,
    });
  }

  if (isHtml) {
    console.warn('[API Unexpected HTML Response]', path, res.status, requestId);
    throw new ApiError({
      message: 'Received a web page instead of API data. Check server routing configuration.',
      status: res.status,
      requestId,
      category: 'unexpected_html',
    });
  }

  if (jsonParseFailed || !parsed) {
    console.warn('[API Invalid JSON Response]', path, res.status, requestId);
    throw new ApiError({
      message: 'Received an invalid response from the server. Please try again.',
      status: res.status,
      requestId,
      category: 'invalid_json',
    });
  }

  return parsed;
}

export const api = {
  login(username: string, password: string, options?: Pick<RequestOptions, 'signal'>) {
    return request<{ token: string; warden: Warden }>('/api/auth/login', {
      method: 'POST',
      auth: false,
      body: JSON.stringify({ username, password }),
      ...options,
    });
  },
  register(name: string, username: string, password: string, options?: Pick<RequestOptions, 'signal'>) {
    return request<{ token: string; warden: Warden }>('/api/auth/register', {
      method: 'POST',
      auth: false,
      body: JSON.stringify({ name, username, password }),
      ...options,
    });
  },
  me(options?: Pick<RequestOptions, 'signal'>) {
    return request<{ warden: Warden }>('/api/auth/me', options);
  },
  getBuilding(options?: Pick<RequestOptions, 'signal'>) {
    return request<BuildingResponse>('/api/building', options);
  },
  setupBuilding(payload: {
    hostelName: string;
    floors: Array<{ name: string; rooms: Array<{ name: string; bedCount: number }> }>;
  }) {
    return request<BuildingResponse>('/api/setup', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },
  loadDemo(hostelName?: string) {
    return request<BuildingResponse>('/api/demo/load', {
      method: 'POST',
      body: JSON.stringify({ hostelName }),
    });
  },
  addFloor(name?: string) {
    return request<BuildingResponse & { createdFloorId: string }>('/api/floors', {
      method: 'POST',
      body: JSON.stringify({ name }),
    });
  },
  updateFloor(floorId: string, body: { name?: string; order?: number }) {
    return request<BuildingResponse>(`/api/floors/${floorId}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    });
  },
  deleteFloor(floorId: string) {
    return request<BuildingResponse>(`/api/floors/${floorId}`, {
      method: 'DELETE',
    });
  },
  addRoom(floorId: string, name: string, bedCount: number) {
    return request<BuildingResponse & { createdRoomId: string }>('/api/rooms', {
      method: 'POST',
      body: JSON.stringify({ floorId, name, bedCount }),
    });
  },
  updateRoom(
    roomId: string,
    body: { name?: string; bedCount?: number; direction?: 'up' | 'down' }
  ) {
    return request<BuildingResponse>(`/api/rooms/${roomId}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    });
  },
  deleteRoom(roomId: string) {
    return request<BuildingResponse>(`/api/rooms/${roomId}`, {
      method: 'DELETE',
    });
  },
  updateBedStatus(
    bedId: string,
    body:
      | { status: 'FREE' }
      | { status: 'PERMANENT'; name: string; payDay: number }
      | { status: 'DAILY'; name?: string; days: number }
  ) {
    return request<BuildingResponse>(`/api/beds/${bedId}/status`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    });
  },
  markPaymentReceived(bedId: string) {
    return request<BuildingResponse>(`/api/beds/${bedId}/payment-received`, {
      method: 'POST',
    });
  },
  getPaymentsDue(options?: Pick<RequestOptions, 'signal'>) {
    return request<{ items: PaymentDueItem[] }>('/api/payments/due', options);
  },
  getNotifications(options?: Pick<RequestOptions, 'signal'>) {
    return request<{ notifications: NotificationItem[] }>('/api/notifications', options);
  },
  markNotificationsRead() {
    return request<{ ok: boolean }>('/api/notifications/read-all', { method: 'POST' });
  },
  runNotificationsNow() {
    return request<{ runDateKey: string; rolledOverCount: number; digestsSent: number }>(
      '/api/notifications/run',
      { method: 'POST' }
    );
  },
  undo(logId: string) {
    return request<BuildingResponse & { undoneSummary: string }>(`/api/undo/${logId}`, {
      method: 'POST',
    });
  },
};
