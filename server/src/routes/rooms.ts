import { Router } from 'express';
import { Floor } from '../models/Floor.js';
import { Room } from '../models/Room.js';
import { Bed } from '../models/Bed.js';
import { AuthenticatedRequest, requireWarden } from '../middleware/auth.js';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { getBuildingPayload, recordAudit } from '../services/buildingTree.js';
import { HttpError, runInTransaction, sessionOpts } from '../services/db.js';
import { assertValidObjectId, findWardenBuilding } from '../services/tenant.js';

export const roomsRouter = Router();

roomsRouter.post(
  '/',
  asyncHandler(requireWarden),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const floorIdRaw = String(req.body?.floorId ?? '');
    const floorObjectId = assertValidObjectId(floorIdRaw, 'floor');
    const name = String(req.body?.name ?? '').trim();
    const bedCount = Number(req.body?.bedCount);

    if (!name) {
      res.status(400).json({ error: 'Enter a room name.' });
      return;
    }

    if (!Number.isInteger(bedCount) || bedCount < 1 || bedCount > 30) {
      res.status(400).json({ error: 'Number of beds must be between 1 and 30.' });
      return;
    }

    const building = await findWardenBuilding(req.warden!);
    if (!building) {
      res.status(404).json({ error: 'Floor not found.' });
      return;
    }

    const result = await runInTransaction(async (session) => {
      const opts = sessionOpts(session);
      const floor = await Floor.findOne({ _id: floorObjectId, buildingId: building._id }, null, opts);
      if (!floor) {
        throw new HttpError(404, 'Floor not found.', 'NOT_FOUND');
      }

      const existingRooms = await Room.find({ floorId: floor._id }, null, opts).sort({ order: 1 });
      if (existingRooms.some((r) => r.name.toLowerCase() === name.toLowerCase())) {
        throw new HttpError(409, 'A room with this name already exists.', 'DUPLICATE_KEY');
      }

      const nextOrder =
        existingRooms.length > 0 ? existingRooms[existingRooms.length - 1].order + 1 : 0;
      const [room] = await Room.create(
        [
          {
            buildingId: floor.buildingId,
            floorId: floor._id,
            name,
            order: nextOrder,
            bedCount,
          },
        ],
        opts
      );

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
      await Bed.insertMany(bedsToCreate, opts);

      const auditLogId = await recordAudit(
        {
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
        },
        session
      );

      const payload = await getBuildingPayload(building._id.toString(), session);
      return { ...payload, auditLogId, createdRoomId: room._id.toString() };
    });

    res.status(201).json(result);
  })
);

roomsRouter.patch(
  '/:id',
  asyncHandler(requireWarden),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const roomId = assertValidObjectId(req.params.id, 'room');
    const building = await findWardenBuilding(req.warden!);
    if (!building) {
      res.status(404).json({ error: 'Room not found.' });
      return;
    }

    const direction = req.body?.direction as 'up' | 'down' | undefined;

    if (direction === 'up' || direction === 'down') {
      const reorderResult = await runInTransaction(async (session) => {
        const opts = sessionOpts(session);
        const room = await Room.findOne({ _id: roomId, buildingId: building._id }, null, opts);
        if (!room) {
          throw new HttpError(404, 'Room not found.', 'NOT_FOUND');
        }

        const floorRooms = await Room.find({ floorId: room.floorId }, null, opts).sort({
          order: 1,
          createdAt: 1,
        });
        const idx = floorRooms.findIndex((r) => r._id.toString() === room._id.toString());
        const targetIdx = direction === 'up' ? idx - 1 : idx + 1;
        if (idx < 0 || targetIdx < 0 || targetIdx >= floorRooms.length) {
          const payload = await getBuildingPayload(building._id.toString(), session);
          return { ...payload, auditLogId: null };
        }

        const other = floorRooms[targetIdx];
        const previousOrders = floorRooms.map((r, i) => ({
          roomId: r._id.toString(),
          order: r.order ?? i,
        }));

        for (let i = 0; i < floorRooms.length; i++) {
          floorRooms[i].order = i;
        }
        const temp = floorRooms[idx].order;
        floorRooms[idx].order = floorRooms[targetIdx].order;
        floorRooms[targetIdx].order = temp;

        await Promise.all([floorRooms[idx].save(opts), other.save(opts)]);

        const afterOrders = floorRooms.map((r) => ({
          roomId: r._id.toString(),
          order: r.order,
        }));

        const auditLogId = await recordAudit(
          {
            buildingId: room.buildingId.toString(),
            warden: req.warden!,
            action: 'ROOM_REORDER',
            summary: `Moved ${room.name} ${direction}`,
            beforeState: previousOrders,
            afterState: afterOrders,
            undoPayload: {
              type: 'RESTORE_ROOM_ORDERS',
              orders: previousOrders,
            },
          },
          session
        );

        const payload = await getBuildingPayload(building._id.toString(), session);
        return { ...payload, auditLogId };
      });

      res.json(reorderResult);
      return;
    }

    const result = await runInTransaction(async (session) => {
      const opts = sessionOpts(session);
      const room = await Room.findOne({ _id: roomId, buildingId: building._id }, null, opts);
      if (!room) {
        throw new HttpError(404, 'Room not found.', 'NOT_FOUND');
      }

      const floorRooms = await Room.find({ floorId: room.floorId }, null, opts).sort({
        order: 1,
        createdAt: 1,
      });
      const beforeRoom = {
        name: room.name,
        bedCount: room.bedCount,
        order: room.order,
      };

      const nextName = req.body?.name !== undefined ? String(req.body.name).trim() : room.name;
      if (!nextName) {
        throw new HttpError(400, 'Enter a room name.', 'VALIDATION_ERROR');
      }

      if (
        floorRooms.some(
          (r) =>
            r._id.toString() !== room._id.toString() &&
            r.name.toLowerCase() === nextName.toLowerCase()
        )
      ) {
        throw new HttpError(409, 'A room with this name already exists.', 'DUPLICATE_KEY');
      }

      const nextBedCount =
        req.body?.bedCount !== undefined ? Number(req.body.bedCount) : room.bedCount;
      if (!Number.isInteger(nextBedCount) || nextBedCount < 1 || nextBedCount > 30) {
        throw new HttpError(400, 'Number of beds must be between 1 and 30.', 'VALIDATION_ERROR');
      }

      const currentBeds = await Bed.find({ roomId: room._id }, null, opts).sort({ number: 1 });

      let removedBedsSnapshot: Array<{
        _id: string;
        buildingId: string;
        floorId: string;
        roomId: string;
        number: number;
        status: string;
        paid: boolean;
      }> = [];
      const addedBedNumbers: number[] = [];

      if (nextBedCount < room.bedCount) {
        const bedsToRemove = currentBeds.filter((b) => b.number > nextBedCount);
        const occupied = bedsToRemove.find((b) => b.status !== 'FREE');
        if (occupied) {
          throw new HttpError(
            400,
            `Bed ${occupied.number} has someone in it. Free it first.`,
            'BED_OCCUPIED'
          );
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

        const delResult = await Bed.deleteMany(
          { roomId: room._id, number: { $gt: nextBedCount }, status: 'FREE' },
          opts
        );
        if (delResult.deletedCount !== bedsToRemove.length) {
          throw new HttpError(
            409,
            'A bed in this room changed while updating. Please try again.',
            'CONFLICT'
          );
        }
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
          await Bed.insertMany(toInsert, opts);
        }
      }

      room.name = nextName;
      room.bedCount = nextBedCount;
      if (typeof req.body?.order === 'number' && Number.isInteger(req.body.order)) {
        room.order = req.body.order;
      }
      await room.save(opts);

      const summaryParts = [];
      if (beforeRoom.name !== room.name) summaryParts.push(`renamed to ${room.name}`);
      if (beforeRoom.bedCount !== room.bedCount) summaryParts.push(`${room.bedCount} beds`);
      const summary =
        summaryParts.length > 0
          ? `Updated ${room.name} (${summaryParts.join(', ')})`
          : `Updated ${room.name}`;

      const auditLogId = await recordAudit(
        {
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
        },
        session
      );

      const payload = await getBuildingPayload(building._id.toString(), session);
      return { ...payload, auditLogId };
    });

    res.json(result);
  })
);

roomsRouter.delete(
  '/:id',
  asyncHandler(requireWarden),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const roomId = assertValidObjectId(req.params.id, 'room');
    const building = await findWardenBuilding(req.warden!);
    if (!building) {
      res.status(404).json({ error: 'Room not found.' });
      return;
    }

    const result = await runInTransaction(async (session) => {
      const opts = sessionOpts(session);
      const room = await Room.findOne({ _id: roomId, buildingId: building._id }, null, opts);
      if (!room) {
        throw new HttpError(404, 'Room not found.', 'NOT_FOUND');
      }

      const beds = await Bed.find({ roomId: room._id }, null, opts).sort({ number: 1 });
      const occupied = beds.find((b) => b.status !== 'FREE');
      if (occupied) {
        throw new HttpError(400, 'This room still has people in it.', 'ROOM_OCCUPIED');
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

      const delBeds = await Bed.deleteMany({ roomId: room._id, status: 'FREE' }, opts);
      if (delBeds.deletedCount !== beds.length) {
        throw new HttpError(
          409,
          'A bed in this room was assigned while deleting. Please try again.',
          'CONFLICT'
        );
      }

      await Room.deleteOne({ _id: room._id }, opts);

      const auditLogId = await recordAudit(
        {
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
        },
        session
      );

      const payload = await getBuildingPayload(building._id.toString(), session);
      return { ...payload, auditLogId };
    });

    res.json(result);
  })
);
