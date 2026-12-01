import { Router } from 'express';
import { Building } from '../models/Building.js';
import { Room } from '../models/Room.js';
import { Floor } from '../models/Floor.js';
import { Bed } from '../models/Bed.js';
import { NotificationLog } from '../models/NotificationLog.js';
import { requireWarden } from '../middleware/auth.js';
import { asyncHandler } from '../middleware/asyncHandler.js';
import {
  diffCalendarDays,
  getTodayCalendarDate,
  isWithinReminderWindow,
  toCalendarKey,
} from '../services/paymentWindow.js';
import { runDailyPaymentJob } from '../services/scheduler.js';

export const paymentsRouter = Router();

paymentsRouter.get('/payments/due', requireWarden, asyncHandler(async (_req, res) => {
  const building = await Building.findOne({});
  if (!building) {
    res.json({ items: [] });
    return;
  }

  const today = getTodayCalendarDate();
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
    // Unpaid first, sorted by dueDate ascending, then paid sorted by dueDate ascending
    .sort((a, b) => {
      if (a.paid !== b.paid) return a.paid ? 1 : -1;
      return a.daysUntilDue - b.daysUntilDue || a.roomName.localeCompare(b.roomName);
    });

  res.json({ items });
}));

paymentsRouter.get('/notifications', requireWarden, asyncHandler(async (_req, res) => {
  const logs = await NotificationLog.find({}).sort({ createdAt: -1 }).limit(20);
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
}));

paymentsRouter.post('/notifications/read-all', requireWarden, asyncHandler(async (_req, res) => {
  await NotificationLog.updateMany({ read: false }, { $set: { read: true } });
  res.json({ ok: true });
}));

paymentsRouter.post('/notifications/run', requireWarden, asyncHandler(async (_req, res) => {
  const result = await runDailyPaymentJob();
  res.json(result);
}));

paymentsRouter.get('/cron/daily-payments', asyncHandler(async (req, res) => {
  const cronSecret = process.env.CRON_SECRET;
  if (cronSecret && req.headers.authorization !== `Bearer ${cronSecret}`) {
    res.status(401).json({ error: 'Unauthorized cron request.' });
    return;
  }
  const result = await runDailyPaymentJob();
  res.json(result);
}));
