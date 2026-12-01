import { Router } from 'express';
import { Floor } from '../models/Floor.js';
import { Room } from '../models/Room.js';
import { Bed } from '../models/Bed.js';
import { AuthenticatedRequest, requireWarden } from '../middleware/auth.js';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { getBuildingPayload, recordAudit } from '../services/buildingTree.js';

export const roomsRouter = Router();

roomsRouter.post('/', requireWarden, asyncHandler(async (req: AuthenticatedRequest, res) => {
  const floorId = String(req.body?.floorId ?? '');
  const name = String(req.body?.name ?? '').trim();
  const bedCount = Number(req.body?.bedCount);

  const floor = await Floor.findById(floorId);
  if (!floor) {
    res.status(404).json({ error: 'Floor not found.' });
    return;
  }

  if (!name) {
    res.status(400).json({ error: 'Enter a room name.' });
    return;
  }

  if (!Number.isInteger(bedCount) || bedCount < 1 || bedCount > 30) {
    res.status(400).json({ error: 'Number of beds must be between 1 and 30.' });
    return;
  }

  const existingRooms = await Room.find({ floorId: floor._id }).sort({ order: 1 });
  if (existingRooms.some((r) => r.name.toLowerCase() === name.toLowerCase())) {
    res.status(409).json({ error: 'A room with this name already exists.' });
    return;
  }

  const nextOrder = existingRooms.length > 0 ? existingRooms[existingRooms.length - 1].order + 1 : 0;
  const room = await Room.create({
    buildingId: floor.buildingId,
    floorId: floor._id,
    name,
    order: nextOrder,
    bedCount,
  });

  const bedsToCreate = [];
  for (let n = 1; n <= bedCount; n++) {
    bedsToCreate.push({
      buildingId: floor.buildingId,
      floorId: floor._id,
      roomId: room._id,
      number: n,
      status: 'FREE',
      paid: false,
    });
  }
  await Bed.insertMany(bedsToCreate);

  const auditLogId = await recordAudit({
    buildingId: floor.buildingId.toString(),
    warden: req.warden!,
    action: 'ROOM_CREATE',
    summary: `Added ${room.name} with ${bedCount} beds`,
    beforeState: null,
    afterState: { id: room._id.toString(), name: room.name, bedCount },
    undoPayload: {
      type: 'DELETE_CREATED_ROOM',
      roomId: room._id.toString(),
    },
  });

  const payload = await getBuildingPayload();
  res.status(201).json({ ...payload, auditLogId, createdRoomId: room._id.toString() });
}));

roomsRouter.patch('/:id', requireWarden, asyncHandler(async (req: AuthenticatedRequest, res) => {
  const room = await Room.findById(req.params.id);
  if (!room) {
    res.status(404).json({ error: 'Room not found.' });
    return;
  }

  const floorRooms = await Room.find({ floorId: room.floorId }).sort({ order: 1, createdAt: 1 });
  const beforeRoom = {
    name: room.name,
    bedCount: room.bedCount,
    order: room.order,
  };

  // Handle move direction ('up' | 'down')
  const direction = req.body?.direction as 'up' | 'down' | undefined;
  if (direction === 'up' || direction === 'down') {
    const idx = floorRooms.findIndex((r) => r._id.toString() === room._id.toString());
    const targetIdx = direction === 'up' ? idx - 1 : idx + 1;
    if (idx < 0 || targetIdx < 0 || targetIdx >= floorRooms.length) {
      const payload = await getBuildingPayload();
      res.json({ ...payload, auditLogId: null });
      return;
    }

    const other = floorRooms[targetIdx];
    const previousOrders = floorRooms.map((r, i) => ({
      roomId: r._id.toString(),
      order: r.order ?? i,
    }));

    // Normalize orders first so swap is always clean
    for (let i = 0; i < floorRooms.length; i++) {
      floorRooms[i].order = i;
    }
    const temp = floorRooms[idx].order;
    floorRooms[idx].order = floorRooms[targetIdx].order;
    floorRooms[targetIdx].order = temp;

    await Promise.all([floorRooms[idx].save(), other.save()]);

    const auditLogId = await recordAudit({
      buildingId: room.buildingId.toString(),
      warden: req.warden!,
      action: 'ROOM_REORDER',
      summary: `Moved ${room.name} ${direction}`,
      beforeState: previousOrders,
      afterState: { moved: room.name, direction },
      undoPayload: {
        type: 'RESTORE_ROOM_ORDERS',
        orders: previousOrders,
      },
    });

    const payload = await getBuildingPayload();
    res.json({ ...payload, auditLogId });
    return;
  }

  const nextName = req.body?.name !== undefined ? String(req.body.name).trim() : room.name;
  if (!nextName) {
    res.status(400).json({ error: 'Enter a room name.' });
    return;
  }

  if (
    floorRooms.some(
      (r) => r._id.toString() !== room._id.toString() && r.name.toLowerCase() === nextName.toLowerCase()
    )
  ) {
    res.status(409).json({ error: 'A room with this name already exists.' });
    return;
  }

  const nextBedCount =
    req.body?.bedCount !== undefined ? Number(req.body.bedCount) : room.bedCount;
  if (!Number.isInteger(nextBedCount) || nextBedCount < 1 || nextBedCount > 30) {
    res.status(400).json({ error: 'Number of beds must be between 1 and 30.' });
    return;
  }

  const currentBeds = await Bed.find({ roomId: room._id }).sort({ number: 1 });

  let removedBedsSnapshot: Array<{
    _id: string;
    buildingId: string;
    floorId: string;
    roomId: string;
    number: number;
    status: string;
    paid: boolean;
  }> = [];
  let addedBedNumbers: number[] = [];

  if (nextBedCount < room.bedCount) {
    const bedsToRemove = currentBeds.filter((b) => b.number > nextBedCount);
    const occupied = bedsToRemove.find((b) => b.status !== 'FREE');
    if (occupied) {
      res.status(400).json({ error: `Bed ${occupied.number} has someone in it. Free it first.` });
      return;
    }

    removedBedsSnapshot = bedsToRemove.map((b) => ({
      _id: b._id.toString(),
      buildingId: b.buildingId.toString(),
      floorId: b.floorId.toString(),
      roomId: b.roomId.toString(),
      number: b.number,
      status: b.status,
      paid: b.paid,
    }));

    await Bed.deleteMany({ roomId: room._id, number: { $gt: nextBedCount } });
  } else if (nextBedCount > room.bedCount) {
    const existingNums = new Set(currentBeds.map((b) => b.number));
    const toInsert = [];
    for (let n = 1; n <= nextBedCount; n++) {
      if (!existingNums.has(n)) {
        addedBedNumbers.push(n);
        toInsert.push({
          buildingId: room.buildingId,
          floorId: room.floorId,
          roomId: room._id,
          number: n,
          status: 'FREE',
          paid: false,
        });
      }
    }
    if (toInsert.length > 0) {
      await Bed.insertMany(toInsert);
    }
  }

  room.name = nextName;
  room.bedCount = nextBedCount;
  if (typeof req.body?.order === 'number' && Number.isInteger(req.body.order)) {
    room.order = req.body.order;
  }
  await room.save();

  const summaryParts = [];
  if (beforeRoom.name !== room.name) summaryParts.push(`renamed to ${room.name}`);
  if (beforeRoom.bedCount !== room.bedCount) summaryParts.push(`${room.bedCount} beds`);
  const summary =
    summaryParts.length > 0 ? `Updated ${room.name} (${summaryParts.join(', ')})` : `Updated ${room.name}`;

  const auditLogId = await recordAudit({
    buildingId: room.buildingId.toString(),
    warden: req.warden!,
    action: 'ROOM_UPDATE',
    summary,
    beforeState: beforeRoom,
    afterState: { name: room.name, bedCount: room.bedCount, order: room.order },
    undoPayload: {
      type: 'RESTORE_ROOM',
      roomId: room._id.toString(),
      previousRoom: beforeRoom,
      removedBeds: removedBedsSnapshot,
      addedBedNumbers,
    },
  });

  const payload = await getBuildingPayload();
  res.json({ ...payload, auditLogId });
}));

roomsRouter.delete('/:id', requireWarden, asyncHandler(async (req: AuthenticatedRequest, res) => {
  const room = await Room.findById(req.params.id);
  if (!room) {
    res.status(404).json({ error: 'Room not found.' });
    return;
  }

  const beds = await Bed.find({ roomId: room._id }).sort({ number: 1 });
  const occupied = beds.find((b) => b.status !== 'FREE');
  if (occupied) {
    res.status(400).json({ error: 'This room still has people in it.' });
    return;
  }

  const roomSnapshot = {
    _id: room._id.toString(),
    buildingId: room.buildingId.toString(),
    floorId: room.floorId.toString(),
    name: room.name,
    order: room.order,
    bedCount: room.bedCount,
  };
  const bedSnapshots = beds.map((b) => ({
    _id: b._id.toString(),
    buildingId: b.buildingId.toString(),
    floorId: b.floorId.toString(),
    roomId: b.roomId.toString(),
    number: b.number,
    status: b.status,
    paid: b.paid,
  }));

  await Promise.all([
    Bed.deleteMany({ roomId: room._id }),
    Room.deleteOne({ _id: room._id }),
  ]);

  const auditLogId = await recordAudit({
    buildingId: room.buildingId.toString(),
    warden: req.warden!,
    action: 'ROOM_DELETE',
    summary: `Deleted ${room.name}`,
    beforeState: roomSnapshot,
    afterState: null,
    undoPayload: {
      type: 'RESTORE_DELETED_ROOM',
      room: roomSnapshot,
      beds: bedSnapshots,
    },
  });

  const payload = await getBuildingPayload();
  res.json({ ...payload, auditLogId });
}));
