import { Router } from 'express';
import { Building } from '../models/Building.js';
import { Floor } from '../models/Floor.js';
import { Room } from '../models/Room.js';
import { Bed } from '../models/Bed.js';
import { AuthenticatedRequest, requireWarden } from '../middleware/auth.js';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { getBuildingPayload, recordAudit } from '../services/buildingTree.js';

export const floorsRouter = Router();

function nextFloorName(order: number): string {
  const names = ['Ground', 'First', 'Second', 'Third', 'Fourth', 'Fifth', 'Sixth', 'Seventh', 'Eighth', 'Ninth'];
  return names[order] ?? `Floor ${order + 1}`;
}

floorsRouter.post('/', requireWarden, asyncHandler(async (req: AuthenticatedRequest, res) => {
  const building = await Building.findOne({});
  if (!building) {
    res.status(404).json({ error: 'Set up your hostel first.' });
    return;
  }

  const existingFloors = await Floor.find({ buildingId: building._id }).sort({ order: 1 });
  const nextOrder = existingFloors.length > 0 ? existingFloors[existingFloors.length - 1].order + 1 : 0;
  const name = String(req.body?.name ?? '').trim() || nextFloorName(nextOrder);

  const dup = existingFloors.find((f) => f.name.toLowerCase() === name.toLowerCase());
  if (dup) {
    res.status(409).json({ error: 'A floor with this name already exists.' });
    return;
  }

  const floor = await Floor.create({
    buildingId: building._id,
    name,
    order: nextOrder,
  });

  const auditLogId = await recordAudit({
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
  });

  const payload = await getBuildingPayload();
  res.status(201).json({ ...payload, auditLogId, createdFloorId: floor._id.toString() });
}));

floorsRouter.patch('/:id', requireWarden, asyncHandler(async (req: AuthenticatedRequest, res) => {
  const floor = await Floor.findById(req.params.id);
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

  const siblingFloors = await Floor.find({
    buildingId: floor.buildingId,
    _id: { $ne: floor._id },
  });
  if (siblingFloors.some((f) => f.name.toLowerCase() === newName.toLowerCase())) {
    res.status(409).json({ error: 'A floor with this name already exists.' });
    return;
  }

  floor.name = newName;
  if (typeof req.body?.order === 'number' && Number.isInteger(req.body.order)) {
    floor.order = req.body.order;
  }
  await floor.save();

  const auditLogId = await recordAudit({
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
  });

  const payload = await getBuildingPayload();
  res.json({ ...payload, auditLogId });
}));

floorsRouter.delete('/:id', requireWarden, asyncHandler(async (req: AuthenticatedRequest, res) => {
  const floor = await Floor.findById(req.params.id);
  if (!floor) {
    res.status(404).json({ error: 'Floor not found.' });
    return;
  }

  const [rooms, beds] = await Promise.all([
    Room.find({ floorId: floor._id }).sort({ order: 1 }),
    Bed.find({ floorId: floor._id }).sort({ number: 1 }),
  ]);

  const occupiedBed = beds.find((b) => b.status !== 'FREE');
  if (occupiedBed) {
    res.status(400).json({ error: 'This floor still has people in it. Free all beds first.' });
    return;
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

  await Promise.all([
    Bed.deleteMany({ floorId: floor._id }),
    Room.deleteMany({ floorId: floor._id }),
    Floor.deleteOne({ _id: floor._id }),
  ]);

  const auditLogId = await recordAudit({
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
  });

  const payload = await getBuildingPayload();
  res.json({ ...payload, auditLogId });
}));
