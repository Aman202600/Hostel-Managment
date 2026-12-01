import { BuildingResponse, NotificationItem, PaymentDueItem, Warden } from '../types';

const TOKEN_KEY = 'hbt_warden_token';
const API_BASE_URL = (import.meta.env.VITE_API_URL ?? '').replace(/\/+$/, '');
const REQUEST_TIMEOUT_MS = 20000;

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

interface RequestOptions extends RequestInit {
  auth?: boolean;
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
      return 'This record already exists.';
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

async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const { auth = true, ...fetchOptions } = options;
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
  const timeoutId = window.setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  let res: Response;
  try {
    res = await fetch(`${API_BASE_URL}${path}`, {
      ...fetchOptions,
      headers,
      signal: fetchOptions.signal ?? controller.signal,
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new Error('The request timed out. Please check your connection and try again.');
    }
    console.error('[API Network Error]', path, err);
    throw new Error('Could not reach the server. Check your internet connection and try again.');
  } finally {
    window.clearTimeout(timeoutId);
  }

  const contentType = res.headers.get('content-type') ?? '';
  const rawText = await res.text();
  let parsed: ({ error?: string } & T) | null = null;

  if (rawText) {
    if (contentType.includes('application/json') || rawText.trim().startsWith('{')) {
      try {
        parsed = JSON.parse(rawText) as { error?: string } & T;
      } catch (parseErr) {
        console.warn('[API Invalid JSON]', path, res.status, parseErr);
      }
    } else if (contentType.includes('text/html') || rawText.trim().startsWith('<!')) {
      console.warn('[API Unexpected HTML Response]', path, res.status);
    } else {
      console.warn('[API Non-JSON Response]', path, res.status, contentType);
    }
  }

  if (!res.ok) {
    const serverMessage =
      parsed && typeof parsed.error === 'string' && parsed.error.trim()
        ? parsed.error
        : null;
    throw new Error(serverMessage || defaultMessageForStatus(res.status));
  }

  if (!parsed) {
    throw new Error('Received an unexpected response from the server. Please try again.');
  }

  return parsed;
}

export const api = {
  login(username: string, password: string) {
    return request<{ token: string; warden: Warden }>('/api/auth/login', {
      method: 'POST',
      auth: false,
      body: JSON.stringify({ username, password }),
    });
  },
  register(name: string, username: string, password: string) {
    return request<{ token: string; warden: Warden }>('/api/auth/register', {
      method: 'POST',
      auth: false,
      body: JSON.stringify({ name, username, password }),
    });
  },
  me() {
    return request<{ warden: Warden }>('/api/auth/me');
  },
  getBuilding() {
    return request<BuildingResponse>('/api/building');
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
  getPaymentsDue() {
    return request<{ items: PaymentDueItem[] }>('/api/payments/due');
  },
  getNotifications() {
    return request<{ notifications: NotificationItem[] }>('/api/notifications');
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
