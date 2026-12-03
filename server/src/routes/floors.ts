import { Router } from 'express';
import { Floor } from '../models/Floor.js';
import { Room } from '../models/Room.js';
import { Bed } from '../models/Bed.js';
import { AuthenticatedRequest, requireWarden } from '../middleware/auth.js';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { getBuildingPayload, recordAudit } from '../services/buildingTree.js';
import { HttpError, runInTransaction, sessionOpts } from '../services/db.js';
import { assertValidObjectId, findWardenBuilding } from '../services/tenant.js';

export const floorsRouter = Router();

function nextFloorName(order: number): string {
  const names = [
    'Ground',
    'First',
    'Second',
    'Third',
    'Fourth',
    'Fifth',
    'Sixth',
    'Seventh',
    'Eighth',
    'Ninth',
  ];
  return names[order] ?? `Floor ${order + 1}`;
}

floorsRouter.post(
  '/',
  asyncHandler(requireWarden),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const building = await findWardenBuilding(req.warden!);
    if (!building) {
      res.status(404).json({ error: 'Set up your hostel first.' });
      return;
    }

    const result = await runInTransaction(async (session) => {
      const opts = sessionOpts(session);
      const existingFloors = await Floor.find({ buildingId: building._id }, null, opts).sort({
        order: 1,
      });
      const nextOrder =
        existingFloors.length > 0 ? existingFloors[existingFloors.length - 1].order + 1 : 0;
      const name = String(req.body?.name ?? '').trim() || nextFloorName(nextOrder);

      if (existingFloors.some((f) => f.name.toLowerCase() === name.toLowerCase())) {
        throw new HttpError(409, 'A floor with this name already exists.', 'DUPLICATE_KEY');
      }

      const [floor] = await Floor.create(
        [
          {
            buildingId: building._id,
            name,
            order: nextOrder,
          },
        ],
        opts
      );

      const auditLogId = await recordAudit(
        {
          buildingId: building._id.toString(),
          warden: req.warden!,
          action: 'FLOOR_CREATE',
          summary: `Added ${floor.name} floor`,
          beforeState: null,
          afterState: { id: floor._id.toString(), name: floor.name, order: floor.order },
          undoPayload: {
            type: 'DELETE_CREATED_FLOOR',
            floorId: floor._id.toString(),
          },
        },
        session
      );

      const payload = await getBuildingPayload(building._id.toString(), session);
      return { ...payload, auditLogId, createdFloorId: floor._id.toString() };
    });

    res.status(201).json(result);
  })
);

floorsRouter.patch(
  '/:id',
  asyncHandler(requireWarden),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const floorId = assertValidObjectId(req.params.id, 'floor');
    const building = await findWardenBuilding(req.warden!);
    if (!building) {
      res.status(404).json({ error: 'Floor not found.' });
      return;
    }

    const floor = await Floor.findOne({ _id: floorId, buildingId: building._id });
    if (!floor) {
      res.status(404).json({ error: 'Floor not found.' });
      return;
    }

    const before = { name: floor.name, order: floor.order };
    const newName = req.body?.name !== undefined ? String(req.body.name).trim() : floor.name;
    if (!newName) {
      res.status(400).json({ error: 'Enter a floor name.' });
      return;
    }

    const result = await runInTransaction(async (session) => {
      const opts = sessionOpts(session);
      const siblingFloors = await Floor.find(
        {
          buildingId: floor.buildingId,
          _id: { $ne: floor._id },
        },
        null,
        opts
      );
      if (siblingFloors.some((f) => f.name.toLowerCase() === newName.toLowerCase())) {
        throw new HttpError(409, 'A floor with this name already exists.', 'DUPLICATE_KEY');
      }

      floor.name = newName;
      if (typeof req.body?.order === 'number' && Number.isInteger(req.body.order)) {
        floor.order = req.body.order;
      }
      await floor.save(opts);

      const auditLogId = await recordAudit(
        {
          buildingId: floor.buildingId.toString(),
          warden: req.warden!,
          action: 'FLOOR_UPDATE',
          summary: `Renamed floor to ${floor.name}`,
          beforeState: before,
          afterState: { name: floor.name, order: floor.order },
          undoPayload: {
            type: 'RESTORE_FLOOR',
            floorId: floor._id.toString(),
            previous: before,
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

floorsRouter.delete(
  '/:id',
  asyncHandler(requireWarden),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const floorId = assertValidObjectId(req.params.id, 'floor');
    const building = await findWardenBuilding(req.warden!);
    if (!building) {
      res.status(404).json({ error: 'Floor not found.' });
      return;
    }

    const result = await runInTransaction(async (session) => {
      const opts = sessionOpts(session);
      const floor = await Floor.findOne({ _id: floorId, buildingId: building._id }, null, opts);
      if (!floor) {
        throw new HttpError(404, 'Floor not found.', 'NOT_FOUND');
      }

      const [rooms, beds] = await Promise.all([
        Room.find({ floorId: floor._id }, null, opts).sort({ order: 1 }),
        Bed.find({ floorId: floor._id }, null, opts).sort({ number: 1 }),
      ]);

      const occupiedBed = beds.find((b) => b.status !== 'FREE');
      if (occupiedBed) {
        throw new HttpError(
          400,
          'This floor still has people in it. Free all beds first.',
          'FLOOR_OCCUPIED'
        );
      }

      const floorSnapshot = {
        _id: floor._id.toString(),
        buildingId: floor.buildingId.toString(),
        name: floor.name,
        order: floor.order,
      };
      const roomSnapshots = rooms.map((r) => ({
        _id: r._id.toString(),
        buildingId: r.buildingId.toString(),
        floorId: r.floorId.toString(),
        name: r.name,
        order: r.order,
        bedCount: r.bedCount,
      }));
      const bedSnapshots = beds.map((b) => ({
        _id: b._id.toString(),
        buildingId: b.buildingId.toString(),
        floorId: b.floorId.toString(),
        roomId: b.roomId.toString(),
        number: b.number,
        status: b.status,
        paid: b.paid,
      }));

      // Only delete beds that are still FREE to prevent race-condition deletion of occupied beds
      const bedDel = await Bed.deleteMany({ floorId: floor._id, status: 'FREE' }, opts);
      if (bedDel.deletedCount !== beds.length) {
        throw new HttpError(
          409,
          'A bed on this floor changed while deleting. Please try again.',
          'CONFLICT'
        );
      }

      await Room.deleteMany({ floorId: floor._id }, opts);
      await Floor.deleteOne({ _id: floor._id }, opts);

      const auditLogId = await recordAudit(
        {
          buildingId: floor.buildingId.toString(),
          warden: req.warden!,
          action: 'FLOOR_DELETE',
          summary: `Deleted ${floor.name} floor`,
          beforeState: { floor: floorSnapshot, rooms: roomSnapshots },
          afterState: null,
          undoPayload: {
            type: 'RESTORE_DELETED_FLOOR',
            floor: floorSnapshot,
            rooms: roomSnapshots,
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
