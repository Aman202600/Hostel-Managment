import { Router } from 'express';
import { Bed, BedStatus, IBed } from '../models/Bed.js';
import { Room } from '../models/Room.js';
import { getEnv } from '../config/env.js';
import { AuthenticatedRequest, requireWarden } from '../middleware/auth.js';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { getBuildingPayload, recordAudit } from '../services/buildingTree.js';
import { HttpError, runInTransaction, sessionOpts } from '../services/db.js';
import { assertValidObjectId, findWardenBuilding } from '../services/tenant.js';
import {
  computeCheckOutDate,
  computeNextDueDate,
  getTodayCalendarDate,
  makeCalendarDate,
  toCalendarKey,
} from '../services/paymentWindow.js';

export const bedsRouter = Router();

export function snapshotBed(bed: IBed) {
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

bedsRouter.patch(
  '/:id/status',
  asyncHandler(requireWarden),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const bedId = assertValidObjectId(req.params.id, 'bed');
    const building = await findWardenBuilding(req.warden!);
    if (!building) {
      res.status(404).json({ error: 'Bed not found.' });
      return;
    }

    const status = req.body?.status as BedStatus | undefined;
    if (!status || !['FREE', 'PERMANENT', 'DAILY'].includes(status)) {
      res.status(400).json({ error: 'Choose Free, Permanent, or Daily guest.' });
      return;
    }

    const tz = getEnv().cronTimezone;
    const today = getTodayCalendarDate(new Date(), tz);

    const result = await runInTransaction(async (session) => {
      const opts = sessionOpts(session);
      const bed = await Bed.findOne({ _id: bedId, buildingId: building._id }, null, opts);
      if (!bed) {
        throw new HttpError(404, 'Bed not found.', 'NOT_FOUND');
      }

      const room = await Room.findById(bed.roomId, null, opts);
      const roomName = room?.name ?? 'Room';
      const before = snapshotBed(bed);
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
          throw new HttpError(400, "Enter the resident's name.", 'VALIDATION_ERROR');
        }

        const payDay = Number(req.body?.payDay);
        if (!Number.isInteger(payDay) || payDay < 1 || payDay > 28) {
          throw new HttpError(400, 'Payment day must be between 1 and 28.', 'VALIDATION_ERROR');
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
        const guestName =
          String(req.body?.name ?? req.body?.guestName ?? '').trim() || 'Daily guest';
        let checkOutDate: Date | null = null;

        if (
          typeof req.body?.days === 'number' &&
          Number.isInteger(req.body.days) &&
          req.body.days >= 1 &&
          req.body.days <= 30
        ) {
          checkOutDate = computeCheckOutDate(req.body.days, today);
        } else if (typeof req.body?.checkOutDate === 'string') {
          checkOutDate = parseCalendarDate(req.body.checkOutDate);
        }

        if (!checkOutDate) {
          throw new HttpError(
            400,
            'Choose how many days the guest will stay.',
            'VALIDATION_ERROR'
          );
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

      await bed.save(opts);

      const auditLogId = await recordAudit(
        {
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
        },
        session
      );

      const payload = await getBuildingPayload(building._id.toString(), session);
      return { ...payload, auditLogId, summary };
    });

    res.json(result);
  })
);

bedsRouter.post(
  '/:id/payment-received',
  asyncHandler(requireWarden),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const bedId = assertValidObjectId(req.params.id, 'bed');
    const building = await findWardenBuilding(req.warden!);
    if (!building) {
      res.status(404).json({ error: 'Bed not found.' });
      return;
    }

    const result = await runInTransaction(async (session) => {
      const opts = sessionOpts(session);
      const bed = await Bed.findOne({ _id: bedId, buildingId: building._id }, null, opts);
      if (!bed) {
        throw new HttpError(404, 'Bed not found.', 'NOT_FOUND');
      }

      if (bed.status !== 'PERMANENT') {
        throw new HttpError(
          400,
          'Only permanent beds track monthly payments.',
          'VALIDATION_ERROR'
        );
      }

      const room = await Room.findById(bed.roomId, null, opts);
      const roomName = room?.name ?? 'Room';
      const before = snapshotBed(bed);

      bed.paid = true;
      await bed.save(opts);

      const summary = `Payment recorded for ${bed.residentName ?? 'resident'} (${roomName} · Bed ${bed.number})`;

      const auditLogId = await recordAudit(
        {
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
        },
        session
      );

      const payload = await getBuildingPayload(building._id.toString(), session);
      return { ...payload, auditLogId, summary };
    });

    res.json(result);
  })
);
