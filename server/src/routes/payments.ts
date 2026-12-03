import { timingSafeEqual } from 'node:crypto';
import { Router } from 'express';
import { Room } from '../models/Room.js';
import { Floor } from '../models/Floor.js';
import { Bed } from '../models/Bed.js';
import { NotificationLog } from '../models/NotificationLog.js';
import { getEnv } from '../config/env.js';
import { AuthenticatedRequest, requireWarden } from '../middleware/auth.js';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { findWardenBuilding } from '../services/tenant.js';
import {
  diffCalendarDays,
  getTodayCalendarDate,
  isWithinReminderWindow,
  toCalendarKey,
} from '../services/paymentWindow.js';
import { runDailyPaymentJob } from '../services/scheduler.js';

export const paymentsRouter = Router();

function safeBearerMatch(authHeader: string | undefined, expectedSecret: string): boolean {
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return false;
  }
  const provided = Buffer.from(authHeader.slice('Bearer '.length).trim(), 'utf8');
  const expected = Buffer.from(expectedSecret, 'utf8');
  if (provided.length !== expected.length) {
    return false;
  }
  return timingSafeEqual(provided, expected);
}

paymentsRouter.get(
  '/payments/due',
  asyncHandler(requireWarden),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const building = await findWardenBuilding(req.warden!);
    if (!building) {
      res.json({ items: [] });
      return;
    }

    const today = getTodayCalendarDate(new Date(), getEnv().cronTimezone);
    const [floors, rooms, beds] = await Promise.all([
      Floor.find({ buildingId: building._id }),
      Room.find({ buildingId: building._id }),
      Bed.find({ buildingId: building._id, status: 'PERMANENT', dueDate: { $ne: null } }),
    ]);

    const floorMap = new Map(floors.map((f) => [f._id.toString(), f.name]));
    const roomMap = new Map(rooms.map((r) => [r._id.toString(), r]));

    const items = beds
      .filter((b) => b.dueDate && isWithinReminderWindow(b.dueDate, today))
      .map((b) => {
        const dueDate = b.dueDate as Date;
        const room = roomMap.get(b.roomId.toString());
        const daysUntilDue = diffCalendarDays(dueDate, today);
        return {
          bedId: b._id.toString(),
          residentName: b.residentName ?? 'Resident',
          roomId: b.roomId.toString(),
          roomName: room?.name ?? 'Room',
          floorName: floorMap.get(b.floorId.toString()) ?? '',
          bedNumber: b.number,
          payDay: b.payDay ?? 1,
          dueDate: toCalendarKey(dueDate),
          daysUntilDue,
          paid: b.paid,
        };
      })
      .sort((a, b) => {
        if (a.paid !== b.paid) return a.paid ? 1 : -1;
        return a.daysUntilDue - b.daysUntilDue || a.roomName.localeCompare(b.roomName);
      });

    res.json({ items });
  })
);

paymentsRouter.get(
  '/notifications',
  asyncHandler(requireWarden),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const building = await findWardenBuilding(req.warden!);
    if (!building) {
      res.json({ notifications: [] });
      return;
    }

    const logs = await NotificationLog.find({ buildingId: building._id })
      .sort({ createdAt: -1 })
      .limit(20);
    res.json({
      notifications: logs.map((n) => ({
        id: n._id.toString(),
        runDateKey: n.runDateKey,
        unpaid: n.unpaid,
        paid: n.paid,
        message: n.message,
        read: n.read,
        createdAt: n.createdAt.toISOString(),
      })),
    });
  })
);

paymentsRouter.post(
  '/notifications/read-all',
  asyncHandler(requireWarden),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const building = await findWardenBuilding(req.warden!);
    if (!building) {
      res.json({ ok: true });
      return;
    }
    await NotificationLog.updateMany(
      { buildingId: building._id, read: false },
      { $set: { read: true } }
    );
    res.json({ ok: true });
  })
);

paymentsRouter.post(
  '/notifications/run',
  asyncHandler(requireWarden),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const building = await findWardenBuilding(req.warden!);
    if (!building) {
      const today = getTodayCalendarDate(new Date(), getEnv().cronTimezone);
      res.json({
        runDateKey: toCalendarKey(today),
        rolledOverCount: 0,
        digestsSent: 0,
      });
      return;
    }

    const result = await runDailyPaymentJob({ buildingId: building._id.toString() });
    res.json(result);
  })
);

paymentsRouter.get(
  '/cron/daily-payments',
  asyncHandler(async (req, res) => {
    const cronSecret = getEnv().cronSecret;
    if (!cronSecret) {
      const reqWithId = req as typeof req & { requestId?: string };
      res.status(503).json({
        error: 'Cron job authentication is not configured.',
        code: 'CONFIGURATION_ERROR',
        ...(reqWithId.requestId ? { requestId: reqWithId.requestId } : {}),
      });
      return;
    }

    if (!safeBearerMatch(req.headers.authorization, cronSecret)) {
      const reqWithId = req as typeof req & { requestId?: string };
      res.status(401).json({
        error: 'Unauthorized cron request.',
        code: 'UNAUTHORIZED',
        ...(reqWithId.requestId ? { requestId: reqWithId.requestId } : {}),
      });
      return;
    }

    const result = await runDailyPaymentJob();
    res.json(result);
  })
);
