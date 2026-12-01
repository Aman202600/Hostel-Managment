import cron, { ScheduledTask } from 'node-cron';
import { Building } from '../models/Building.js';
import { Room } from '../models/Room.js';
import { Bed } from '../models/Bed.js';
import {
  buildReminderDigest,
  getTodayCalendarDate,
  rollDueDateForwardOneMonth,
  shouldRolloverPaidCycle,
} from './paymentWindow.js';
import { createDefaultNotifiers, Notifier } from './notifiers.js';
import { env } from '../config/env.js';

export interface DailyJobResult {
  runDateKey: string;
  rolledOverCount: number;
  digestsSent: number;
}

/**
 * Runs the morning rollover + reminder check for a given calendar date (defaults to today IST).
 * 1. Rolls forward dueDate by 1 month and resets paid=false for any paid resident whose dueDate passed.
 * 2. Builds the 3-day window reminder digest per building and sends to all registered notifiers.
 */
export async function runDailyPaymentJob(
  notifiers: Notifier[] = createDefaultNotifiers(),
  today: Date = getTodayCalendarDate(new Date(), env.cronTimezone)
): Promise<DailyJobResult> {
  const permanentBeds = await Bed.find({ status: 'PERMANENT', dueDate: { $ne: null } });

  let rolledOverCount = 0;
  for (const bed of permanentBeds) {
    if (bed.dueDate && bed.payDay && shouldRolloverPaidCycle(bed.dueDate, bed.paid, today)) {
      bed.dueDate = rollDueDateForwardOneMonth(bed.dueDate, bed.payDay);
      bed.paid = false;
      await bed.save();
      rolledOverCount += 1;
    }
  }

  const buildings = await Building.find({});
  let digestsSent = 0;

  for (const building of buildings) {
    const [rooms, beds] = await Promise.all([
      Room.find({ buildingId: building._id }),
      Bed.find({ buildingId: building._id, status: 'PERMANENT', dueDate: { $ne: null } }),
    ]);

    const roomMap = new Map(rooms.map((r) => [r._id.toString(), r.name]));
    const inputs = beds
      .filter((b) => b.dueDate && b.payDay && b.residentName)
      .map((b) => ({
        bedId: b._id.toString(),
        residentName: b.residentName as string,
        roomName: roomMap.get(b.roomId.toString()) ?? 'Room',
        bedNumber: b.number,
        payDay: b.payDay as number,
        dueDate: b.dueDate as Date,
        paid: b.paid,
      }));

    const digest = buildReminderDigest(inputs, today);
    if (digest.unpaid.length > 0) {
      const buildingDigest = {
        ...digest,
        buildingId: building._id.toString(),
        buildingName: building.name,
      };
      await Promise.all(notifiers.map((n) => n.sendPaymentDigest(buildingDigest)));
      digestsSent += 1;
    }
  }

  return {
    runDateKey: today.toISOString().slice(0, 10),
    rolledOverCount,
    digestsSent,
  };
}

let activeTask: ScheduledTask | null = null;

export function startPaymentScheduler(): ScheduledTask {
  if (activeTask) {
    return activeTask;
  }

  activeTask = cron.schedule(
    env.cronSchedule,
    () => {
      void runDailyPaymentJob().catch((err) => {
        console.error('[Scheduler] Payment reminder job failed:', err);
      });
    },
    {
      timezone: env.cronTimezone,
    }
  );

  return activeTask;
}

export function stopPaymentScheduler(): void {
  if (activeTask) {
    activeTask.stop();
    activeTask = null;
  }
}
