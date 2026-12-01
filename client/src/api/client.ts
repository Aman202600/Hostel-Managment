import { BuildingResponse, NotificationItem, PaymentDueItem, Warden } from '../types';

const TOKEN_KEY = 'hbt_warden_token';
const API_BASE_URL = (import.meta.env.VITE_API_URL ?? '').replace(/\/+$/, '');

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

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const token = getStoredToken();
  const headers = new Headers(options.headers);
  if (!headers.has('Content-Type') && options.body) {
    headers.set('Content-Type', 'application/json');
  }
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  let res: Response;
  try {
    res = await fetch(`${API_BASE_URL}${path}`, { ...options, headers });
  } catch {
    throw new Error('Could not reach the server. Check your internet connection and try again.');
  }

  const data = (await res.json().catch(() => ({}))) as { error?: string } & T;
  if (!res.ok) {
    if (data.error) {
      throw new Error(data.error);
    }
    if (res.status >= 500) {
      throw new Error('The server could not complete that request right now. Please try again in a moment.');
    }
    throw new Error('Could not complete that step. Please try again.');
  }
  return data;
}

export const api = {
  login(username: string, password: string) {
    return request<{ token: string; warden: Warden }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username, password }),
    });
  },
  register(name: string, username: string, password: string) {
    return request<{ token: string; warden: Warden }>('/api/auth/register', {
      method: 'POST',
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
