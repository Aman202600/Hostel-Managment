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
import { assertCronConfig, getEnv } from '../config/env.js';

export interface DailyJobResult {
  runDateKey: string;
  rolledOverCount: number;
  digestsSent: number;
}

export interface RunDailyJobOptions {
  notifiers?: Notifier[];
  today?: Date;
  buildingId?: string;
}

/**
 * Runs the morning rollover + reminder check for a given calendar date (defaults to today IST).
 * 1. Atomically rolls forward dueDate by 1 month and resets paid=false for paid residents whose dueDate passed.
 * 2. Builds the 3-day window reminder digest per building and dispatches idempotently.
 */
export async function runDailyPaymentJob(
  notifiersOrOptions: Notifier[] | RunDailyJobOptions = createDefaultNotifiers(),
  todayArg?: Date
): Promise<DailyJobResult> {
  const currentEnv = getEnv();
  const options: RunDailyJobOptions = Array.isArray(notifiersOrOptions)
    ? { notifiers: notifiersOrOptions, today: todayArg }
    : notifiersOrOptions;

  const notifiers = options.notifiers ?? createDefaultNotifiers();
  const today = options.today ?? getTodayCalendarDate(new Date(), currentEnv.cronTimezone);
  const buildingFilter = options.buildingId ? { buildingId: options.buildingId } : {};

  const permanentBeds = await Bed.find({
    ...buildingFilter,
    status: 'PERMANENT',
    dueDate: { $ne: null },
  });

  let rolledOverCount = 0;
  for (const bed of permanentBeds) {
    if (bed.dueDate && bed.payDay && shouldRolloverPaidCycle(bed.dueDate, bed.paid, today)) {
      const nextDueDate = rollDueDateForwardOneMonth(bed.dueDate, bed.payDay);
      const updateResult = await Bed.updateOne(
        {
          _id: bed._id,
          status: 'PERMANENT',
          paid: true,
          dueDate: bed.dueDate,
        },
        {
          $set: {
            dueDate: nextDueDate,
            paid: false,
          },
        }
      );
      if (updateResult.modifiedCount === 1) {
        rolledOverCount += 1;
      }
    }
  }

  const buildings = options.buildingId
    ? await Building.find({ _id: options.buildingId })
    : await Building.find({});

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

      const inAppNotifier = notifiers.find((n) => n.channel === 'in-app');
      const otherNotifiers = notifiers.filter((n) => n.channel !== 'in-app');

      let recordedInApp = true;
      if (inAppNotifier) {
        const res = await inAppNotifier.sendPaymentDigest(buildingDigest);
        recordedInApp = res !== false;
      }

      if (recordedInApp) {
        await Promise.all(otherNotifiers.map((n) => n.sendPaymentDigest(buildingDigest)));
        digestsSent += 1;
      }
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

  const currentEnv = getEnv();
  if (currentEnv.isProduction) {
    assertCronConfig();
  }

  activeTask = cron.schedule(
    currentEnv.cronSchedule,
    () => {
      void runDailyPaymentJob().catch((err) => {
        console.error('[Scheduler] Payment reminder job failed:', err);
      });
    },
    {
      timezone: currentEnv.cronTimezone,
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
