import { Router } from 'express';
import { Types } from 'mongoose';
import { AuditLog } from '../models/AuditLog.js';
import { Floor } from '../models/Floor.js';
import { Room } from '../models/Room.js';
import { Bed } from '../models/Bed.js';
import { AuthenticatedRequest, requireWarden } from '../middleware/auth.js';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { getBuildingPayload, recordAudit } from '../services/buildingTree.js';

export const undoRouter = Router();

undoRouter.post('/undo/:logId', requireWarden, asyncHandler(async (req: AuthenticatedRequest, res) => {
  const log = await AuditLog.findById(req.params.logId);
  if (!log) {
    res.status(404).json({ error: 'Nothing found to undo.' });
    return;
  }

  if (log.undone) {
    res.status(400).json({ error: 'This action was already undone.' });
    return;
  }

  const payload = log.undoPayload as Record<string, unknown>;
  const type = String(payload?.type ?? '');

  if (type === 'RESTORE_BED') {
    const bed = await Bed.findById(String(payload.bedId));
    if (!bed) {
      res.status(404).json({ error: 'Bed no longer exists.' });
      return;
    }
    const prev = payload.previous as Record<string, unknown>;
    bed.status = prev.status as 'FREE' | 'PERMANENT' | 'DAILY';
    bed.residentName = (prev.residentName as string | null) ?? null;
    bed.payDay = (prev.payDay as number | null) ?? null;
    bed.dueDate = prev.dueDate ? new Date(String(prev.dueDate)) : null;
    bed.paid = Boolean(prev.paid);
    bed.guestName = (prev.guestName as string | null) ?? null;
    bed.checkOutDate = prev.checkOutDate ? new Date(String(prev.checkOutDate)) : null;
    await bed.save();
  } else if (type === 'DELETE_CREATED_ROOM') {
    const roomId = String(payload.roomId);
    const beds = await Bed.find({ roomId });
    const occupied = beds.find((b) => b.status !== 'FREE');
    if (occupied) {
      res.status(400).json({ error: 'This room still has people in it.' });
      return;
    }
    await Promise.all([Bed.deleteMany({ roomId }), Room.deleteOne({ _id: roomId })]);
  } else if (type === 'RESTORE_ROOM') {
    const roomId = String(payload.roomId);
    const room = await Room.findById(roomId);
    if (!room) {
      res.status(404).json({ error: 'Room no longer exists.' });
      return;
    }

    const prevRoom = payload.previousRoom as { name: string; bedCount: number; order: number };
    const addedBedNumbers = (payload.addedBedNumbers as number[]) ?? [];
    const removedBeds = (payload.removedBeds as Array<{
      _id: string;
      buildingId: string;
      floorId: string;
      roomId: string;
      number: number;
      status: string;
      paid: boolean;
    }>) ?? [];

    if (addedBedNumbers.length > 0) {
      const addedBeds = await Bed.find({ roomId: room._id, number: { $in: addedBedNumbers } });
      const occupied = addedBeds.find((b) => b.status !== 'FREE');
      if (occupied) {
        res.status(400).json({ error: `Bed ${occupied.number} has someone in it. Free it first.` });
        return;
      }
      await Bed.deleteMany({ roomId: room._id, number: { $in: addedBedNumbers } });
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
        }))
      );
    }

    room.name = prevRoom.name;
    room.bedCount = prevRoom.bedCount;
    room.order = prevRoom.order;
    await room.save();
  } else if (type === 'RESTORE_ROOM_ORDERS') {
    const orders = (payload.orders as Array<{ roomId: string; order: number }>) ?? [];
    await Promise.all(
      orders.map((o) => Room.updateOne({ _id: o.roomId }, { $set: { order: o.order } }))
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

    await Room.create({
      _id: new Types.ObjectId(r._id),
      buildingId: new Types.ObjectId(r.buildingId),
      floorId: new Types.ObjectId(r.floorId),
      name: r.name,
      order: r.order,
      bedCount: r.bedCount,
    });
    if (beds.length > 0) {
      await Bed.insertMany(
        beds.map((b) => ({
          _id: new Types.ObjectId(b._id),
          buildingId: new Types.ObjectId(b.buildingId),
          floorId: new Types.ObjectId(b.floorId),
          roomId: new Types.ObjectId(b.roomId),
          number: b.number,
          status: 'FREE',
          paid: false,
        }))
      );
    }
  } else if (type === 'DELETE_CREATED_FLOOR') {
    const floorId = String(payload.floorId);
    const beds = await Bed.find({ floorId });
    if (beds.some((b) => b.status !== 'FREE')) {
      res.status(400).json({ error: 'This floor still has people in it. Free all beds first.' });
      return;
    }
    await Promise.all([
      Bed.deleteMany({ floorId }),
      Room.deleteMany({ floorId }),
      Floor.deleteOne({ _id: floorId }),
    ]);
  } else if (type === 'RESTORE_FLOOR') {
    const prev = payload.previous as { name: string; order: number };
    await Floor.updateOne(
      { _id: String(payload.floorId) },
      { $set: { name: prev.name, order: prev.order } }
    );
  } else if (type === 'RESTORE_DELETED_FLOOR') {
    const f = payload.floor as { _id: string; buildingId: string; name: string; order: number };
    const rooms = (payload.rooms as Array<{
      _id: string;
      buildingId: string;
      floorId: string;
      name: string;
      order: number;
      bedCount: number;
    }>) ?? [];
    const beds = (payload.beds as Array<{
      _id: string;
      buildingId: string;
      floorId: string;
      roomId: string;
      number: number;
    }>) ?? [];

    await Floor.create({
      _id: new Types.ObjectId(f._id),
      buildingId: new Types.ObjectId(f.buildingId),
      name: f.name,
      order: f.order,
    });
    if (rooms.length > 0) {
      await Room.insertMany(
        rooms.map((r) => ({
          _id: new Types.ObjectId(r._id),
          buildingId: new Types.ObjectId(r.buildingId),
          floorId: new Types.ObjectId(r.floorId),
          name: r.name,
          order: r.order,
          bedCount: r.bedCount,
        }))
      );
    }
    if (beds.length > 0) {
      await Bed.insertMany(
        beds.map((b) => ({
          _id: new Types.ObjectId(b._id),
          buildingId: new Types.ObjectId(b.buildingId),
          floorId: new Types.ObjectId(b.floorId),
          roomId: new Types.ObjectId(b.roomId),
          number: b.number,
          status: 'FREE',
          paid: false,
        }))
      );
    }
  } else {
    res.status(400).json({ error: 'This change cannot be undone.' });
    return;
  }

  log.undone = true;
  await log.save();

  await recordAudit({
    buildingId: log.buildingId.toString(),
    warden: req.warden!,
    action: 'UNDO',
    summary: `Undid: ${log.summary}`,
    beforeState: log.afterState,
    afterState: log.beforeState,
    undoPayload: { type: 'NON_REVERSIBLE' },
  });

  const buildingPayload = await getBuildingPayload();
  res.json({ ...buildingPayload, undoneSummary: log.summary });
}));
