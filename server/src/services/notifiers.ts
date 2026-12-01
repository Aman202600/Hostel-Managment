import { Types } from 'mongoose';
import { NotificationLog } from '../models/NotificationLog.js';
import { ReminderDigest } from './paymentWindow.js';

export interface BuildingPaymentDigest extends ReminderDigest {
  buildingId: string;
  buildingName: string;
}

export interface Notifier {
  readonly channel: string;
  sendPaymentDigest(digest: BuildingPaymentDigest): Promise<void>;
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
 */
export class InAppNotifier implements Notifier {
  readonly channel = 'in-app';

  async sendPaymentDigest(digest: BuildingPaymentDigest): Promise<void> {
    if (digest.unpaid.length === 0) {
      return;
    }

    const message = formatDigestMessage(digest);
    await NotificationLog.create({
      buildingId: new Types.ObjectId(digest.buildingId),
      runDateKey: digest.runDateKey,
      unpaid: digest.unpaid,
      paid: digest.paid,
      message,
      read: false,
    });
  }
}

export class WhatsAppNotifierStub implements Notifier {
  readonly channel = 'whatsapp-stub';

  async sendPaymentDigest(digest: BuildingPaymentDigest): Promise<void> {
    if (digest.unpaid.length === 0) return;
    console.info(`[WhatsAppStub] Would send reminder to warden for ${digest.buildingName}: ${digest.unpaid.length} unpaid`);
  }
}

export class SmsNotifierStub implements Notifier {
  readonly channel = 'sms-stub';

  async sendPaymentDigest(digest: BuildingPaymentDigest): Promise<void> {
    if (digest.unpaid.length === 0) return;
    console.info(`[SmsStub] Would send SMS reminder for ${digest.buildingName}: ${digest.unpaid.length} unpaid`);
  }
}

export class PushNotifierStub implements Notifier {
  readonly channel = 'push-stub';

  async sendPaymentDigest(digest: BuildingPaymentDigest): Promise<void> {
    if (digest.unpaid.length === 0) return;
    console.info(`[PushStub] Would send push notification for ${digest.buildingName}: ${digest.unpaid.length} unpaid`);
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
