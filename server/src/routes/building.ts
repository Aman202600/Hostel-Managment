import { Router } from 'express';
import { Building } from '../models/Building.js';
import { Floor } from '../models/Floor.js';
import { Room } from '../models/Room.js';
import { Bed } from '../models/Bed.js';
import { AuditLog } from '../models/AuditLog.js';
import { NotificationLog } from '../models/NotificationLog.js';
import { AuthenticatedRequest, requireWarden } from '../middleware/auth.js';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { getBuildingPayload } from '../services/buildingTree.js';
import { loadDemoBuilding } from '../services/seedDemo.js';

export const buildingRouter = Router();

buildingRouter.get('/building', requireWarden, asyncHandler(async (_req, res) => {
  const payload = await getBuildingPayload();
  res.json(payload);
}));

interface SetupFloorInput {
  name?: string;
  rooms: Array<{
    name?: string;
    bedCount: number;
  }>;
}

function defaultFloorName(order: number): string {
  const names = ['Ground', 'First', 'Second', 'Third', 'Fourth', 'Fifth', 'Sixth', 'Seventh', 'Eighth', 'Ninth'];
  return names[order] ?? `Floor ${order + 1}`;
}

function defaultRoomName(floorOrder: number, roomIndex: number): string {
  if (floorOrder === 0) {
    return `Room G${roomIndex + 1}`;
  }
  const num = floorOrder * 100 + roomIndex + 1;
  return `Room ${num}`;
}

buildingRouter.post('/setup', requireWarden, asyncHandler(async (req: AuthenticatedRequest, res) => {
  const hostelName = String(req.body?.hostelName ?? '').trim();
  const floorsInput = req.body?.floors as SetupFloorInput[] | undefined;

  if (!hostelName) {
    res.status(400).json({ error: 'Enter a name for your hostel.' });
    return;
  }

  if (!Array.isArray(floorsInput) || floorsInput.length < 1 || floorsInput.length > 10) {
    res.status(400).json({ error: 'Choose between 1 and 10 floors.' });
    return;
  }

  for (let fi = 0; fi < floorsInput.length; fi++) {
    const floor = floorsInput[fi];
    if (!Array.isArray(floor.rooms) || floor.rooms.length < 1 || floor.rooms.length > 30) {
      res.status(400).json({ error: `Floor ${fi + 1} needs at least 1 room.` });
      return;
    }
    for (const room of floor.rooms) {
      const count = Number(room.bedCount);
      if (!Number.isInteger(count) || count < 1 || count > 30) {
        res.status(400).json({ error: 'Each room must have 1 to 30 beds.' });
        return;
      }
    }
  }

  // Clear any existing empty/previous setup before creating fresh building
  await Promise.all([
    Bed.deleteMany({}),
    Room.deleteMany({}),
    Floor.deleteMany({}),
    Building.deleteMany({}),
    AuditLog.deleteMany({}),
    NotificationLog.deleteMany({}),
  ]);

  const building = await Building.create({ name: hostelName });

  for (let fi = 0; fi < floorsInput.length; fi++) {
    const fInput = floorsInput[fi];
    const floorName = String(fInput.name ?? '').trim() || defaultFloorName(fi);
    const floor = await Floor.create({
      buildingId: building._id,
      name: floorName,
      order: fi,
    });

    for (let ri = 0; ri < fInput.rooms.length; ri++) {
      const rInput = fInput.rooms[ri];
      const roomName = String(rInput.name ?? '').trim() || defaultRoomName(fi, ri);
      const bedCount = Number(rInput.bedCount);
      const room = await Room.create({
        buildingId: building._id,
        floorId: floor._id,
        name: roomName,
        order: ri,
        bedCount,
      });

      const beds = [];
      for (let b = 1; b <= bedCount; b++) {
        beds.push({
          buildingId: building._id,
          floorId: floor._id,
          roomId: room._id,
          number: b,
          status: 'FREE',
          paid: false,
        });
      }
      await Bed.insertMany(beds);
    }
  }

  const payload = await getBuildingPayload();
  res.status(201).json(payload);
}));

buildingRouter.post('/demo/load', requireWarden, asyncHandler(async (req, res) => {
  const buildingName = String(req.body?.hostelName ?? '').trim() || 'Sunrise Hostel';
  await loadDemoBuilding(buildingName);
  const payload = await getBuildingPayload();
  res.status(201).json(payload);
}));
