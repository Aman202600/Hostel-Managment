import { Router } from 'express';
import { Types } from 'mongoose';
import { AuditLog } from '../models/AuditLog.js';
import { Floor } from '../models/Floor.js';
import { Room } from '../models/Room.js';
import { Bed } from '../models/Bed.js';
import { Building } from '../models/Building.js';
import { AuthenticatedRequest, requireWarden } from '../middleware/auth.js';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { getBuildingPayload, recordAudit } from '../services/buildingTree.js';
import { HttpError, runInTransaction, sessionOpts } from '../services/db.js';
import { assertValidObjectId, findWardenBuilding } from '../services/tenant.js';
import { snapshotBed } from './beds.js';

export const undoRouter = Router();

function sameSnapshot(a: unknown, b: unknown): boolean {
  return JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
}

undoRouter.post(
  '/undo/:logId',
  asyncHandler(requireWarden),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const logObjectId = assertValidObjectId(req.params.logId, 'audit log');
    const building = await findWardenBuilding(req.warden!);
    if (!building) {
      res.status(404).json({ error: 'Nothing found to undo.' });
      return;
    }

    const result = await runInTransaction(async (session) => {
      const opts = sessionOpts(session);
      const log = await AuditLog.findOne(
        { _id: logObjectId, buildingId: building._id },
        null,
        opts
      );
      if (!log) {
        throw new HttpError(404, 'Nothing found to undo.', 'NOT_FOUND');
      }

      if (log.undone) {
        throw new HttpError(400, 'This action was already undone.', 'ALREADY_UNDONE');
      }

      const payload = log.undoPayload as Record<string, unknown>;
      const type = String(payload?.type ?? '');

      if (type === 'RESTORE_BED') {
        const bed = await Bed.findOne(
          { _id: assertValidObjectId(String(payload.bedId), 'bed'), buildingId: building._id },
          null,
          opts
        );
        if (!bed) {
          throw new HttpError(404, 'Bed no longer exists.', 'NOT_FOUND');
        }

        if (log.afterState && !sameSnapshot(snapshotBed(bed), log.afterState)) {
          throw new HttpError(
            409,
            'This bed was updated after that change, so it can no longer be undone.',
            'STALE_UNDO'
          );
        }

        const prev = payload.previous as Record<string, unknown>;
        bed.status = prev.status as 'FREE' | 'PERMANENT' | 'DAILY';
        bed.residentName = (prev.residentName as string | null) ?? null;
        bed.payDay = (prev.payDay as number | null) ?? null;
        bed.dueDate = prev.dueDate ? new Date(String(prev.dueDate)) : null;
        bed.paid = Boolean(prev.paid);
        bed.guestName = (prev.guestName as string | null) ?? null;
        bed.checkOutDate = prev.checkOutDate ? new Date(String(prev.checkOutDate)) : null;
        await bed.save(opts);
      } else if (type === 'DELETE_CREATED_ROOM') {
        const roomId = assertValidObjectId(String(payload.roomId), 'room');
        const room = await Room.findOne({ _id: roomId, buildingId: building._id }, null, opts);
        if (!room) {
          throw new HttpError(404, 'Room no longer exists.', 'NOT_FOUND');
        }
        const beds = await Bed.find({ roomId: room._id }, null, opts);
        const occupied = beds.find((b) => b.status !== 'FREE');
        if (occupied) {
          throw new HttpError(400, 'This room still has people in it.', 'ROOM_OCCUPIED');
        }
        const delBeds = await Bed.deleteMany({ roomId: room._id, status: 'FREE' }, opts);
        if (delBeds.deletedCount !== beds.length) {
          throw new HttpError(409, 'A bed changed while undoing. Please try again.', 'CONFLICT');
        }
        await Room.deleteOne({ _id: room._id }, opts);
      } else if (type === 'RESTORE_ROOM') {
        const roomId = assertValidObjectId(String(payload.roomId), 'room');
        const room = await Room.findOne({ _id: roomId, buildingId: building._id }, null, opts);
        if (!room) {
          throw new HttpError(404, 'Room no longer exists.', 'NOT_FOUND');
        }

        const currentRoomState = {
          name: room.name,
          bedCount: room.bedCount,
          order: room.order,
        };
        if (log.afterState && !sameSnapshot(currentRoomState, log.afterState)) {
          throw new HttpError(
            409,
            'This room was edited after that change, so it can no longer be undone.',
            'STALE_UNDO'
          );
        }

        const prevRoom = payload.previousRoom as { name: string; bedCount: number; order: number };
        const addedBedNumbers = (payload.addedBedNumbers as number[]) ?? [];
        const removedBeds =
          (payload.removedBeds as Array<{
            _id: string;
            buildingId: string;
            floorId: string;
            roomId: string;
            number: number;
            status: string;
            paid: boolean;
          }>) ?? [];

        if (addedBedNumbers.length > 0) {
          const addedBeds = await Bed.find(
            { roomId: room._id, number: { $in: addedBedNumbers } },
            null,
            opts
          );
          const occupied = addedBeds.find((b) => b.status !== 'FREE');
          if (occupied) {
            throw new HttpError(
              400,
              `Bed ${occupied.number} has someone in it. Free it first.`,
              'BED_OCCUPIED'
            );
          }
          const delRes = await Bed.deleteMany(
            { roomId: room._id, number: { $in: addedBedNumbers }, status: 'FREE' },
            opts
          );
          if (delRes.deletedCount !== addedBeds.length) {
            throw new HttpError(409, 'A bed changed while undoing. Please try again.', 'CONFLICT');
          }
        }

        if (removedBeds.length > 0) {
          await Bed.insertMany(
            removedBeds.map((b) => ({
              _id: new Types.ObjectId(b._id),
              buildingId: new Types.ObjectId(b.buildingId),
              floorId: new Types.ObjectId(b.floorId),
              roomId: new Types.ObjectId(b.roomId),
              number: b.number,
              status: 'FREE',
              paid: false,
            })),
            opts
          );
        }

        room.name = prevRoom.name;
        room.bedCount = prevRoom.bedCount;
        room.order = prevRoom.order;
        await room.save(opts);
      } else if (type === 'RESTORE_ROOM_ORDERS') {
        const orders = (payload.orders as Array<{ roomId: string; order: number }>) ?? [];
        if (Array.isArray(log.afterState)) {
          const roomDocs = await Room.find(
            { _id: { $in: orders.map((o) => o.roomId) }, buildingId: building._id },
            null,
            opts
          );
          const orderMap = new Map(roomDocs.map((r) => [r._id.toString(), r.order]));
          const expected = log.afterState as Array<{ roomId: string; order: number }>;
          if (expected.some((item) => orderMap.get(item.roomId) !== item.order)) {
            throw new HttpError(
              409,
              'Rooms were reordered again, so this move can no longer be undone.',
              'STALE_UNDO'
            );
          }
        }
        await Promise.all(
          orders.map((o) =>
            Room.updateOne(
              { _id: o.roomId, buildingId: building._id },
              { $set: { order: o.order } },
              opts
            )
          )
        );
      } else if (type === 'RESTORE_DELETED_ROOM') {
        const r = payload.room as {
          _id: string;
          buildingId: string;
          floorId: string;
          name: string;
          order: number;
          bedCount: number;
        };
        const beds = payload.beds as Array<{
          _id: string;
          buildingId: string;
          floorId: string;
          roomId: string;
          number: number;
        }>;

        const floorExists = await Floor.findOne(
          { _id: r.floorId, buildingId: building._id },
          null,
          opts
        );
        if (!floorExists) {
          throw new HttpError(404, 'Floor no longer exists.', 'NOT_FOUND');
        }
        const dupRoom = await Room.findOne(
          { floorId: floorExists._id, name: new RegExp(`^${r.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i') },
          null,
          opts
        );
        if (dupRoom) {
          throw new HttpError(
            409,
            'A room with this name was created since deletion, so undo cannot restore it.',
            'STALE_UNDO'
          );
        }

        await Room.create(
          [
            {
              _id: new Types.ObjectId(r._id),
              buildingId: building._id,
              floorId: new Types.ObjectId(r.floorId),
              name: r.name,
              order: r.order,
              bedCount: r.bedCount,
            },
          ],
          opts
        );
        if (beds.length > 0) {
          await Bed.insertMany(
            beds.map((b) => ({
              _id: new Types.ObjectId(b._id),
              buildingId: building._id,
              floorId: new Types.ObjectId(b.floorId),
              roomId: new Types.ObjectId(b.roomId),
              number: b.number,
              status: 'FREE',
              paid: false,
            })),
            opts
          );
        }
      } else if (type === 'DELETE_CREATED_FLOOR') {
        const floorId = assertValidObjectId(String(payload.floorId), 'floor');
        const floor = await Floor.findOne({ _id: floorId, buildingId: building._id }, null, opts);
        if (!floor) {
          throw new HttpError(404, 'Floor no longer exists.', 'NOT_FOUND');
        }
        const roomsOnFloor = await Room.countDocuments({ floorId: floor._id }, opts);
        if (roomsOnFloor > 0) {
          throw new HttpError(
            409,
            'Rooms were added to this floor after creation, so it cannot be undone.',
            'STALE_UNDO'
          );
        }
        const beds = await Bed.find({ floorId: floor._id }, null, opts);
        if (beds.some((b) => b.status !== 'FREE')) {
          throw new HttpError(
            400,
            'This floor still has people in it. Free all beds first.',
            'FLOOR_OCCUPIED'
          );
        }
        await Promise.all([
          Bed.deleteMany({ floorId: floor._id, status: 'FREE' }, opts),
          Room.deleteMany({ floorId: floor._id }, opts),
          Floor.deleteOne({ _id: floor._id }, opts),
        ]);
      } else if (type === 'RESTORE_FLOOR') {
        const floorId = assertValidObjectId(String(payload.floorId), 'floor');
        const floor = await Floor.findOne({ _id: floorId, buildingId: building._id }, null, opts);
        if (!floor) {
          throw new HttpError(404, 'Floor no longer exists.', 'NOT_FOUND');
        }
        if (
          log.afterState &&
          !sameSnapshot({ name: floor.name, order: floor.order }, log.afterState)
        ) {
          throw new HttpError(
            409,
            'This floor was updated again, so this change can no longer be undone.',
            'STALE_UNDO'
          );
        }
        const prev = payload.previous as { name: string; order: number };
        await Floor.updateOne(
          { _id: floor._id },
          { $set: { name: prev.name, order: prev.order } },
          opts
        );
      } else if (type === 'RESTORE_DELETED_FLOOR') {
        const f = payload.floor as { _id: string; buildingId: string; name: string; order: number };
        const rooms =
          (payload.rooms as Array<{
            _id: string;
            buildingId: string;
            floorId: string;
            name: string;
            order: number;
            bedCount: number;
          }>) ?? [];
        const beds =
          (payload.beds as Array<{
            _id: string;
            buildingId: string;
            floorId: string;
            roomId: string;
            number: number;
          }>) ?? [];

        const bExists = await Building.findById(building._id, null, opts);
        if (!bExists) {
          throw new HttpError(404, 'Hostel not found.', 'NOT_FOUND');
        }

        await Floor.create(
          [
            {
              _id: new Types.ObjectId(f._id),
              buildingId: building._id,
              name: f.name,
              order: f.order,
            },
          ],
          opts
        );
        if (rooms.length > 0) {
          await Room.insertMany(
            rooms.map((r) => ({
              _id: new Types.ObjectId(r._id),
              buildingId: building._id,
              floorId: new Types.ObjectId(r.floorId),
              name: r.name,
              order: r.order,
              bedCount: r.bedCount,
            })),
            opts
          );
        }
        if (beds.length > 0) {
          await Bed.insertMany(
            beds.map((b) => ({
              _id: new Types.ObjectId(b._id),
              buildingId: building._id,
              floorId: new Types.ObjectId(b.floorId),
              roomId: new Types.ObjectId(b.roomId),
              number: b.number,
              status: 'FREE',
              paid: false,
            })),
            opts
          );
        }
      } else {
        throw new HttpError(400, 'This change cannot be undone.', 'VALIDATION_ERROR');
      }

      const claimed = await AuditLog.findOneAndUpdate(
        { _id: log._id, buildingId: building._id, undone: false },
        { $set: { undone: true } },
        opts
      );
      if (!claimed) {
        throw new HttpError(409, 'This action was already undone.', 'ALREADY_UNDONE');
      }

      await recordAudit(
        {
          buildingId: building._id.toString(),
          warden: req.warden!,
          action: 'UNDO',
          summary: `Undid: ${log.summary}`,
          beforeState: log.afterState,
          afterState: log.beforeState,
          undoPayload: { type: 'NON_REVERSIBLE' },
        },
        session
      );

      const buildingPayload = await getBuildingPayload(building._id.toString(), session);
      return { ...buildingPayload, undoneSummary: log.summary };
    });

    res.json(result);
  })
);
