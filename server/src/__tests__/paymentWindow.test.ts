import { describe, it, expect } from 'vitest';
import {
  buildReminderDigest,
  computeNextDueDate,
  diffCalendarDays,
  evaluatePaymentStatus,
  isWithinReminderWindow,
  makeCalendarDate,
  rollDueDateForwardOneMonth,
  shouldRolloverPaidCycle,
} from '../services/paymentWindow.js';

describe('paymentWindow pure logic', () => {
  it('detects the 3-day reminder window including due today and overdue', () => {
    const today = makeCalendarDate(2026, 11, 30);

    expect(isWithinReminderWindow(makeCalendarDate(2026, 12, 4), today)).toBe(false); // +4 days
    expect(isWithinReminderWindow(makeCalendarDate(2026, 12, 3), today)).toBe(true); // +3 days
    expect(isWithinReminderWindow(makeCalendarDate(2026, 12, 1), today)).toBe(true); // +1 day
    expect(isWithinReminderWindow(makeCalendarDate(2026, 11, 30), today)).toBe(true); // today
    expect(isWithinReminderWindow(makeCalendarDate(2026, 11, 28), today)).toBe(true); // overdue -2
  });

  it('evaluates alert badge only for unpaid residents inside window', () => {
    const today = makeCalendarDate(2026, 11, 30);

    const unpaidDueTomorrow = evaluatePaymentStatus(makeCalendarDate(2026, 12, 1), false, today);
    expect(unpaidDueTomorrow.needsAlertBadge).toBe(true);
    expect(unpaidDueTomorrow.daysUntilDue).toBe(1);
    expect(unpaidDueTomorrow.isOverdue).toBe(false);

    const unpaidOverdue = evaluatePaymentStatus(makeCalendarDate(2026, 11, 27), false, today);
    expect(unpaidOverdue.needsAlertBadge).toBe(true);
    expect(unpaidOverdue.isOverdue).toBe(true);
    expect(unpaidOverdue.daysUntilDue).toBe(-3);

    const paidDueTomorrow = evaluatePaymentStatus(makeCalendarDate(2026, 12, 1), true, today);
    expect(paidDueTomorrow.inWindow).toBe(true);
    expect(paidDueTomorrow.needsAlertBadge).toBe(false);
    expect(paidDueTomorrow.isOverdue).toBe(false);
  });

  it('rolls dueDate forward 1 month including month and year boundaries', () => {
    const decDue = makeCalendarDate(2026, 12, 15);
    const rolledJan = rollDueDateForwardOneMonth(decDue, 15);
    expect(rolledJan.toISOString().slice(0, 10)).toBe('2027-01-15');

    const jan28 = makeCalendarDate(2027, 1, 28);
    const feb28 = rollDueDateForwardOneMonth(jan28, 28);
    expect(feb28.toISOString().slice(0, 10)).toBe('2027-02-28');

    const mar28 = rollDueDateForwardOneMonth(feb28, 28);
    expect(mar28.toISOString().slice(0, 10)).toBe('2027-03-28');
  });

  it('triggers rollover only when paid=true and dueDate has strictly passed', () => {
    const dueDec1 = makeCalendarDate(2026, 12, 1);

    expect(shouldRolloverPaidCycle(dueDec1, true, makeCalendarDate(2026, 11, 30))).toBe(false);
    expect(shouldRolloverPaidCycle(dueDec1, true, makeCalendarDate(2026, 12, 1))).toBe(false);
    expect(shouldRolloverPaidCycle(dueDec1, false, makeCalendarDate(2026, 12, 2))).toBe(false);
    expect(shouldRolloverPaidCycle(dueDec1, true, makeCalendarDate(2026, 12, 2))).toBe(true);
  });

  it('computes initial next dueDate cleanly across month/year boundary', () => {
    const nov30 = makeCalendarDate(2026, 11, 30);
    expect(computeNextDueDate(1, nov30).toISOString().slice(0, 10)).toBe('2026-12-01');
    expect(computeNextDueDate(28, nov30).toISOString().slice(0, 10)).toBe('2026-12-28');

    const dec20 = makeCalendarDate(2026, 12, 20);
    expect(computeNextDueDate(5, dec20).toISOString().slice(0, 10)).toBe('2027-01-05');
    expect(computeNextDueDate(20, dec20).toISOString().slice(0, 10)).toBe('2026-12-20');
  });

  it('builds reminder digest listing unpaid and paid inside window and excluding outside window', () => {
    const today = makeCalendarDate(2026, 11, 30);
    const digest = buildReminderDigest(
      [
        {
          bedId: '1',
          residentName: 'Asha',
          roomName: 'Room G1',
          bedNumber: 1,
          payDay: 28,
          dueDate: makeCalendarDate(2026, 11, 28),
          paid: false,
        },
        {
          bedId: '2',
          residentName: 'Bala',
          roomName: 'Room G2',
          bedNumber: 2,
          payDay: 1,
          dueDate: makeCalendarDate(2026, 12, 1),
          paid: true,
        },
        {
          bedId: '3',
          residentName: 'Chitra',
          roomName: 'Room G3',
          bedNumber: 1,
          payDay: 15,
          dueDate: makeCalendarDate(2026, 12, 15),
          paid: false,
        },
      ],
      today
    );

    expect(digest.runDateKey).toBe('2026-11-30');
    expect(digest.unpaid).toHaveLength(1);
    expect(digest.unpaid[0].residentName).toBe('Asha');
    expect(digest.unpaid[0].daysUntilDue).toBe(-2);
    expect(digest.paid).toHaveLength(1);
    expect(digest.paid[0].residentName).toBe('Bala');
    expect(diffCalendarDays(makeCalendarDate(2026, 12, 1), today)).toBe(1);
  });
});
