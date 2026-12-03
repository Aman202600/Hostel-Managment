import { ClientSession } from 'mongoose';
import { Building } from '../models/Building.js';
import { Floor } from '../models/Floor.js';
import { Room } from '../models/Room.js';
import { Bed, IBed } from '../models/Bed.js';
import { AuditLog } from '../models/AuditLog.js';
import { AuthWarden } from '../middleware/auth.js';
import { getEnv } from '../config/env.js';
import { sessionOpts } from './db.js';
import { evaluatePaymentStatus, getTodayCalendarDate, toCalendarKey } from './paymentWindow.js';

export function serializeBed(
  bed: IBed,
  today: Date = getTodayCalendarDate(new Date(), getEnv().cronTimezone)
) {
  const base = {
    id: bed._id.toString(),
    roomId: bed.roomId.toString(),
    floorId: bed.floorId.toString(),
    buildingId: bed.buildingId.toString(),
    number: bed.number,
    status: bed.status,
    residentName: bed.residentName ?? null,
    payDay: bed.payDay ?? null,
    dueDate: bed.dueDate ? toCalendarKey(bed.dueDate) : null,
    paid: bed.paid,
    guestName: bed.guestName ?? null,
    checkOutDate: bed.checkOutDate ? toCalendarKey(bed.checkOutDate) : null,
    paymentAlert: false,
    daysUntilDue: null as number | null,
  };

  if (bed.status === 'PERMANENT' && bed.dueDate) {
    const evalResult = evaluatePaymentStatus(bed.dueDate, bed.paid, today);
    base.paymentAlert = evalResult.needsAlertBadge;
    base.daysUntilDue = evalResult.daysUntilDue;
  }

  return base;
}

export async function getBuildingPayload(buildingId?: string, session?: ClientSession) {
  const building = buildingId
    ? await Building.findById(buildingId, null, sessionOpts(session))
    : await Building.findOne({}, null, sessionOpts(session));

  if (!building) {
    return {
      building: null,
      floors: [],
    };
  }

  const today = getTodayCalendarDate(new Date(), getEnv().cronTimezone);
  const opts = sessionOpts(session);
  const [floors, rooms, beds] = await Promise.all([
    Floor.find({ buildingId: building._id }, null, opts).sort({ order: 1, createdAt: 1 }),
    Room.find({ buildingId: building._id }, null, opts).sort({ order: 1, createdAt: 1 }),
    Bed.find({ buildingId: building._id }, null, opts).sort({ number: 1 }),
  ]);

  const bedsByRoom = new Map<string, ReturnType<typeof serializeBed>[]>();
  for (const bed of beds) {
    const key = bed.roomId.toString();
    const arr = bedsByRoom.get(key) ?? [];
    arr.push(serializeBed(bed, today));
    bedsByRoom.set(key, arr);
  }

  const roomsByFloor = new Map<
    string,
    Array<{
      id: string;
      floorId: string;
      name: string;
      order: number;
      bedCount: number;
      beds: ReturnType<typeof serializeBed>[];
    }>
  >();

  for (const room of rooms) {
    const key = room.floorId.toString();
    const arr = roomsByFloor.get(key) ?? [];
    arr.push({
      id: room._id.toString(),
      floorId: key,
      name: room.name,
      order: room.order,
      bedCount: room.bedCount,
      beds: bedsByRoom.get(room._id.toString()) ?? [],
    });
    roomsByFloor.set(key, arr);
  }

  return {
    building: {
      id: building._id.toString(),
      name: building.name,
    },
    floors: floors.map((f) => ({
      id: f._id.toString(),
      buildingId: building._id.toString(),
      name: f.name,
      order: f.order,
      rooms: roomsByFloor.get(f._id.toString()) ?? [],
    })),
  };
}

export async function recordAudit(
  params: {
    buildingId: string;
    warden: AuthWarden;
    action: string;
    summary: string;
    beforeState: unknown;
    afterState: unknown;
    undoPayload: Record<string, unknown>;
  },
  session?: ClientSession
) {
  const [log] = await AuditLog.create(
    [
      {
        buildingId: params.buildingId,
        wardenId: params.warden.id,
        wardenName: params.warden.name,
        action: params.action,
        summary: params.summary,
        beforeState: params.beforeState,
        afterState: params.afterState,
        undoPayload: params.undoPayload,
        undone: false,
      },
    ],
    sessionOpts(session)
  );
  return log._id.toString();
}
