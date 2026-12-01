import { Router } from 'express';
import { Bed, BedStatus, IBed } from '../models/Bed.js';
import { Room } from '../models/Room.js';
import { AuthenticatedRequest, requireWarden } from '../middleware/auth.js';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { getBuildingPayload, recordAudit } from '../services/buildingTree.js';
import {
  computeCheckOutDate,
  computeNextDueDate,
  getTodayCalendarDate,
  makeCalendarDate,
  toCalendarKey,
} from '../services/paymentWindow.js';

export const bedsRouter = Router();

function snapshotBed(bed: IBed) {
  return {
    status: bed.status,
    residentName: bed.residentName ?? null,
    payDay: bed.payDay ?? null,
    dueDate: bed.dueDate ? bed.dueDate.toISOString() : null,
    paid: bed.paid,
    guestName: bed.guestName ?? null,
    checkOutDate: bed.checkOutDate ? bed.checkOutDate.toISOString() : null,
  };
}

function parseCalendarDate(input: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(input.trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const dt = makeCalendarDate(year, month, day);
  if (Number.isNaN(dt.getTime())) return null;
  return dt;
}

bedsRouter.patch('/:id/status', requireWarden, asyncHandler(async (req: AuthenticatedRequest, res) => {
  const bed = await Bed.findById(req.params.id);
  if (!bed) {
    res.status(404).json({ error: 'Bed not found.' });
    return;
  }

  const room = await Room.findById(bed.roomId);
  const roomName = room?.name ?? 'Room';
  const status = req.body?.status as BedStatus | undefined;

  if (!status || !['FREE', 'PERMANENT', 'DAILY'].includes(status)) {
    res.status(400).json({ error: 'Choose Free, Permanent, or Daily guest.' });
    return;
  }

  const before = snapshotBed(bed);
  const today = getTodayCalendarDate();
  let summary = '';

  if (status === 'FREE') {
    bed.status = 'FREE';
    bed.residentName = null;
    bed.payDay = null;
    bed.dueDate = null;
    bed.paid = false;
    bed.guestName = null;
    bed.checkOutDate = null;
    summary = `${roomName} · Bed ${bed.number} is now Free`;
  } else if (status === 'PERMANENT') {
    const residentName = String(req.body?.name ?? req.body?.residentName ?? '').trim();
    if (!residentName) {
      res.status(400).json({ error: "Enter the resident's name." });
      return;
    }

    const payDay = Number(req.body?.payDay);
    if (!Number.isInteger(payDay) || payDay < 1 || payDay > 28) {
      res.status(400).json({ error: 'Payment day must be between 1 and 28.' });
      return;
    }

    const keepPaidIfSamePayDay =
      before.status === 'PERMANENT' && before.payDay === payDay ? before.paid : false;
    const dueDate =
      before.status === 'PERMANENT' && before.payDay === payDay && bed.dueDate
        ? bed.dueDate
        : computeNextDueDate(payDay, today);

    bed.status = 'PERMANENT';
    bed.residentName = residentName;
    bed.payDay = payDay;
    bed.dueDate = dueDate;
    bed.paid = keepPaidIfSamePayDay;
    bed.guestName = null;
    bed.checkOutDate = null;
    summary = `${roomName} · Bed ${bed.number} assigned to ${residentName}`;
  } else {
    // DAILY
    const guestName = String(req.body?.name ?? req.body?.guestName ?? '').trim() || 'Daily guest';
    let checkOutDate: Date | null = null;

    if (typeof req.body?.days === 'number' && Number.isInteger(req.body.days) && req.body.days >= 1 && req.body.days <= 30) {
      checkOutDate = computeCheckOutDate(req.body.days, today);
    } else if (typeof req.body?.checkOutDate === 'string') {
      checkOutDate = parseCalendarDate(req.body.checkOutDate);
    }

    if (!checkOutDate) {
      res.status(400).json({ error: 'Choose how many days the guest will stay.' });
      return;
    }

    bed.status = 'DAILY';
    bed.guestName = guestName;
    bed.checkOutDate = checkOutDate;
    bed.residentName = null;
    bed.payDay = null;
    bed.dueDate = null;
    bed.paid = false;
    summary = `${roomName} · Bed ${bed.number} marked Daily until ${toCalendarKey(checkOutDate)}`;
  }

  await bed.save();

  const auditLogId = await recordAudit({
    buildingId: bed.buildingId.toString(),
    warden: req.warden!,
    action: 'BED_STATUS_CHANGE',
    summary,
    beforeState: before,
    afterState: snapshotBed(bed),
    undoPayload: {
      type: 'RESTORE_BED',
      bedId: bed._id.toString(),
      previous: before,
    },
  });

  const payload = await getBuildingPayload();
  res.json({ ...payload, auditLogId, summary });
}));

bedsRouter.post('/:id/payment-received', requireWarden, asyncHandler(async (req: AuthenticatedRequest, res) => {
  const bed = await Bed.findById(req.params.id);
  if (!bed) {
    res.status(404).json({ error: 'Bed not found.' });
    return;
  }

  if (bed.status !== 'PERMANENT') {
    res.status(400).json({ error: 'Only permanent beds track monthly payments.' });
    return;
  }

  const room = await Room.findById(bed.roomId);
  const roomName = room?.name ?? 'Room';
  const before = snapshotBed(bed);

  bed.paid = true;
  await bed.save();

  const summary = `Payment recorded for ${bed.residentName ?? 'resident'} (${roomName} · Bed ${bed.number})`;

  const auditLogId = await recordAudit({
    buildingId: bed.buildingId.toString(),
    warden: req.warden!,
    action: 'PAYMENT_RECEIVED',
    summary,
    beforeState: before,
    afterState: snapshotBed(bed),
    undoPayload: {
      type: 'RESTORE_BED',
      bedId: bed._id.toString(),
      previous: before,
    },
  });

  const payload = await getBuildingPayload();
  res.json({ ...payload, auditLogId, summary });
}));
