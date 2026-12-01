const MS_PER_DAY = 86_400_000;

/**
 * Extract calendar year/month/day in a given IANA timezone (default Asia/Kolkata).
 */
export function getCalendarPartsInTimeZone(
  date: Date = new Date(),
  timeZone = 'Asia/Kolkata'
): { year: number; month: number; day: number } {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);

  const year = Number(parts.find((p) => p.type === 'year')?.value);
  const month = Number(parts.find((p) => p.type === 'month')?.value);
  const day = Number(parts.find((p) => p.type === 'day')?.value);
  return { year, month, day };
}

/**
 * Create a timezone-independent calendar date stored at UTC midnight.
 */
export function makeCalendarDate(year: number, month: number, day: number): Date {
  return new Date(Date.UTC(year, month - 1, day, 0, 0, 0, 0));
}

export function getTodayCalendarDate(now: Date = new Date(), timeZone = 'Asia/Kolkata'): Date {
  const { year, month, day } = getCalendarPartsInTimeZone(now, timeZone);
  return makeCalendarDate(year, month, day);
}

export function toCalendarKey(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/**
 * Difference in whole calendar days: targetDate - referenceDate.
 * Positive = targetDate is in the future; 0 = today; negative = overdue.
 */
export function diffCalendarDays(targetDate: Date, referenceDate: Date): number {
  const t = makeCalendarDate(
    targetDate.getUTCFullYear(),
    targetDate.getUTCMonth() + 1,
    targetDate.getUTCDate()
  );
  const r = makeCalendarDate(
    referenceDate.getUTCFullYear(),
    referenceDate.getUTCMonth() + 1,
    referenceDate.getUTCDate()
  );
  return Math.round((t.getTime() - r.getTime()) / MS_PER_DAY);
}

/**
 * Roll a calendar date forward by 1 month, keeping payDay (1..28).
 */
export function rollDueDateForwardOneMonth(dueDate: Date, payDay: number): Date {
  const year = dueDate.getUTCFullYear();
  const month = dueDate.getUTCMonth() + 1;
  if (month === 12) {
    return makeCalendarDate(year + 1, 1, payDay);
  }
  return makeCalendarDate(year, month + 1, payDay);
}

/**
 * Compute next dueDate when assigning a permanent resident on `today`.
 * If today's day <= payDay, due this month; otherwise next month.
 */
export function computeNextDueDate(payDay: number, today: Date = getTodayCalendarDate()): Date {
  const clampedPayDay = Math.max(1, Math.min(28, Math.trunc(payDay)));
  const year = today.getUTCFullYear();
  const month = today.getUTCMonth() + 1;
  const day = today.getUTCDate();

  if (day <= clampedPayDay) {
    return makeCalendarDate(year, month, clampedPayDay);
  }
  return rollDueDateForwardOneMonth(makeCalendarDate(year, month, clampedPayDay), clampedPayDay);
}

export function computeCheckOutDate(days: number, today: Date = getTodayCalendarDate()): Date {
  return new Date(today.getTime() + days * MS_PER_DAY);
}

/**
 * A resident is inside the reminder window when dueDate is within 3 days or already overdue.
 */
export function isWithinReminderWindow(dueDate: Date, today: Date = getTodayCalendarDate()): boolean {
  return diffCalendarDays(dueDate, today) <= 3;
}

/**
 * A paid resident rolls over once their dueDate has strictly passed today.
 */
export function shouldRolloverPaidCycle(
  dueDate: Date,
  paid: boolean,
  today: Date = getTodayCalendarDate()
): boolean {
  return paid && diffCalendarDays(dueDate, today) < 0;
}

export interface PaymentEvaluation {
  daysUntilDue: number;
  inWindow: boolean;
  needsAlertBadge: boolean;
  isOverdue: boolean;
}

export function evaluatePaymentStatus(
  dueDate: Date,
  paid: boolean,
  today: Date = getTodayCalendarDate()
): PaymentEvaluation {
  const daysUntilDue = diffCalendarDays(dueDate, today);
  const inWindow = daysUntilDue <= 3;
  return {
    daysUntilDue,
    inWindow,
    needsAlertBadge: !paid && inWindow,
    isOverdue: !paid && daysUntilDue < 0,
  };
}

export interface ReminderResidentInput {
  bedId: string;
  residentName: string;
  roomName: string;
  bedNumber: number;
  payDay: number;
  dueDate: Date;
  paid: boolean;
}

export interface ReminderDigestEntry {
  bedId: string;
  residentName: string;
  roomName: string;
  bedNumber: number;
  dueDate: string;
  daysUntilDue: number;
  paid: boolean;
}

export interface ReminderDigest {
  runDateKey: string;
  unpaid: ReminderDigestEntry[];
  paid: ReminderDigestEntry[];
}

/**
 * Partition permanent residents inside the 3-day window into unpaid and paid lists,
 * sorted by dueDate ascending.
 */
export function buildReminderDigest(
  residents: ReminderResidentInput[],
  today: Date = getTodayCalendarDate()
): ReminderDigest {
  const inWindow = residents
    .map((r) => ({
      ...r,
      daysUntilDue: diffCalendarDays(r.dueDate, today),
    }))
    .filter((r) => r.daysUntilDue <= 3)
    .sort((a, b) => a.daysUntilDue - b.daysUntilDue || a.roomName.localeCompare(b.roomName));

  const toEntry = (r: (typeof inWindow)[number]): ReminderDigestEntry => ({
    bedId: r.bedId,
    residentName: r.residentName,
    roomName: r.roomName,
    bedNumber: r.bedNumber,
    dueDate: toCalendarKey(r.dueDate),
    daysUntilDue: r.daysUntilDue,
    paid: r.paid,
  });

  return {
    runDateKey: toCalendarKey(today),
    unpaid: inWindow.filter((r) => !r.paid).map(toEntry),
    paid: inWindow.filter((r) => r.paid).map(toEntry),
  };
}
