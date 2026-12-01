export type BedStatus = 'FREE' | 'PERMANENT' | 'DAILY';

export interface Warden {
  id: string;
  username: string;
  name: string;
  role: 'warden';
}

export interface Bed {
  id: string;
  roomId: string;
  floorId: string;
  buildingId: string;
  number: number;
  status: BedStatus;
  residentName: string | null;
  payDay: number | null;
  dueDate: string | null;
  paid: boolean;
  guestName: string | null;
  checkOutDate: string | null;
  paymentAlert: boolean;
  daysUntilDue: number | null;
}

export interface Room {
  id: string;
  floorId: string;
  name: string;
  order: number;
  bedCount: number;
  beds: Bed[];
}

export interface Floor {
  id: string;
  buildingId: string;
  name: string;
  order: number;
  rooms: Room[];
}

export interface Building {
  id: string;
  name: string;
}

export interface BuildingResponse {
  building: Building | null;
  floors: Floor[];
  auditLogId?: string | null;
  summary?: string;
}

export interface PaymentDueItem {
  bedId: string;
  residentName: string;
  roomId: string;
  roomName: string;
  floorName: string;
  bedNumber: number;
  payDay: number;
  dueDate: string;
  daysUntilDue: number;
  paid: boolean;
}

export interface NotificationResidentItem {
  bedId: string;
  residentName: string;
  roomName: string;
  bedNumber: number;
  dueDate: string;
  daysUntilDue: number;
  paid: boolean;
}

export interface NotificationItem {
  id: string;
  runDateKey: string;
  unpaid: NotificationResidentItem[];
  paid: NotificationResidentItem[];
  message: string;
  read: boolean;
  createdAt: string;
}
