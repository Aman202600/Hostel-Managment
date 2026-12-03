import { Types } from 'mongoose';
import { NotificationLog } from '../models/NotificationLog.js';
import { ReminderDigest } from './paymentWindow.js';

export interface BuildingPaymentDigest extends ReminderDigest {
  buildingId: string;
  buildingName: string;
}

export interface Notifier {
  readonly channel: string;
  readonly isPlaceholder?: boolean;
  /** Returns false when skipped due to idempotency (already sent for this building & day). */
  sendPaymentDigest(digest: BuildingPaymentDigest): Promise<boolean | void>;
}

export function formatDigestMessage(digest: BuildingPaymentDigest): string {
  const unpaidLines = digest.unpaid.map((u) => {
    const timing =
      u.daysUntilDue < 0
        ? `overdue by ${Math.abs(u.daysUntilDue)} day(s)`
        : u.daysUntilDue === 0
          ? 'due today'
          : u.daysUntilDue === 1
            ? 'due tomorrow'
            : `due in ${u.daysUntilDue} days`;
    return `- ${u.residentName} (${u.roomName}, Bed ${u.bedNumber}) — ${timing}`;
  });

  const paidLines = digest.paid.map(
    (p) => `- ${p.residentName} (${p.roomName}, Bed ${p.bedNumber}) — paid`
  );

  const parts: string[] = [
    `${digest.buildingName} payment reminder (${digest.runDateKey}):`,
    `Unpaid (${digest.unpaid.length}):`,
    ...(unpaidLines.length > 0 ? unpaidLines : ['- None']),
  ];

  if (paidLines.length > 0) {
    parts.push(`Already paid (${digest.paid.length}):`, ...paidLines);
  }

  return parts.join('\n');
}

/**
 * Stores morning reminder digests inside MongoDB for display in the warden app.
 * Uses atomic $setOnInsert upsert keyed by (buildingId, runDateKey) so retried
 * or concurrent cron runs remain idempotent.
 */
export class InAppNotifier implements Notifier {
  readonly channel = 'in-app';
  readonly isPlaceholder = false;

  async sendPaymentDigest(digest: BuildingPaymentDigest): Promise<boolean> {
    if (digest.unpaid.length === 0) {
      return false;
    }

    const message = formatDigestMessage(digest);
    const buildingObjectId = new Types.ObjectId(digest.buildingId);
    try {
      const result = await NotificationLog.updateOne(
        {
          buildingId: buildingObjectId,
          runDateKey: digest.runDateKey,
        },
        {
          $setOnInsert: {
            buildingId: buildingObjectId,
            runDateKey: digest.runDateKey,
            unpaid: digest.unpaid,
            paid: digest.paid,
            message,
            read: false,
          },
        },
        { upsert: true }
      );
      return result.upsertedCount > 0;
    } catch (err: unknown) {
      if ((err as { code?: number })?.code === 11000) {
        return false;
      }
      throw err;
    }
  }
}

/**
 * Placeholder WhatsApp integration stub (no external delivery transport configured).
 */
export class WhatsAppNotifierStub implements Notifier {
  readonly channel = 'whatsapp-stub';
  readonly isPlaceholder = true;

  async sendPaymentDigest(digest: BuildingPaymentDigest): Promise<boolean> {
    if (digest.unpaid.length === 0) return false;
    console.info(
      `[WhatsAppPlaceholder] External WhatsApp delivery not configured (${digest.buildingName}: ${digest.unpaid.length} unpaid)`
    );
    return true;
  }
}

/**
 * Placeholder SMS integration stub (no external delivery transport configured).
 */
export class SmsNotifierStub implements Notifier {
  readonly channel = 'sms-stub';
  readonly isPlaceholder = true;

  async sendPaymentDigest(digest: BuildingPaymentDigest): Promise<boolean> {
    if (digest.unpaid.length === 0) return false;
    console.info(
      `[SmsPlaceholder] External SMS delivery not configured (${digest.buildingName}: ${digest.unpaid.length} unpaid)`
    );
    return true;
  }
}

/**
 * Placeholder Push notification stub (no external delivery transport configured).
 */
export class PushNotifierStub implements Notifier {
  readonly channel = 'push-stub';
  readonly isPlaceholder = true;

  async sendPaymentDigest(digest: BuildingPaymentDigest): Promise<boolean> {
    if (digest.unpaid.length === 0) return false;
    console.info(
      `[PushPlaceholder] External push delivery not configured (${digest.buildingName}: ${digest.unpaid.length} unpaid)`
    );
    return true;
  }
}

export function createDefaultNotifiers(): Notifier[] {
  return [
    new InAppNotifier(),
    new WhatsAppNotifierStub(),
    new SmsNotifierStub(),
    new PushNotifierStub(),
  ];
}
