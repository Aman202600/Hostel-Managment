import { Router } from 'express';
import { Types } from 'mongoose';
import { Building } from '../models/Building.js';
import { Floor } from '../models/Floor.js';
import { Room } from '../models/Room.js';
import { Bed } from '../models/Bed.js';
import { Warden } from '../models/Warden.js';
import { getEnv } from '../config/env.js';
import { AuthenticatedRequest, requireWarden } from '../middleware/auth.js';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { getBuildingPayload } from '../services/buildingTree.js';
import { HttpError, runInTransaction, sessionOpts } from '../services/db.js';
import { loadDemoBuilding } from '../services/seedDemo.js';
import { findWardenBuilding } from '../services/tenant.js';

export const buildingRouter = Router();

buildingRouter.get(
  '/building',
  asyncHandler(requireWarden),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const existing = await findWardenBuilding(req.warden!);
    const payload = existing
      ? await getBuildingPayload(existing._id.toString())
      : { building: null, floors: [] };
    res.json(payload);
  })
);

interface SetupFloorInput {
  name?: string;
  rooms: Array<{
    name?: string;
    bedCount: number;
  }>;
}

function defaultFloorName(order: number): string {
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

function defaultRoomName(floorOrder: number, roomIndex: number): string {
  if (floorOrder === 0) {
    return `Room G${roomIndex + 1}`;
  }
  const num = floorOrder * 100 + roomIndex + 1;
  return `Room ${num}`;
}

buildingRouter.post(
  '/setup',
  asyncHandler(requireWarden),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const hostelName = String(req.body?.hostelName ?? '').trim();
    const floorsInput = req.body?.floors as SetupFloorInput[] | undefined;

    if (!hostelName || hostelName.length > 120) {
      res.status(400).json({ error: 'Enter a name for your hostel.' });
      return;
    }

    if (!Array.isArray(floorsInput) || floorsInput.length < 1 || floorsInput.length > 10) {
      res.status(400).json({ error: 'Choose between 1 and 10 floors.' });
      return;
    }

    for (let fi = 0; fi < floorsInput.length; fi++) {
      const floor = floorsInput[fi];
      if (!Array.isArray(floor?.rooms) || floor.rooms.length < 1 || floor.rooms.length > 30) {
        res.status(400).json({ error: `Floor ${fi + 1} needs at least 1 room.` });
        return;
      }
      for (const room of floor.rooms) {
        const count = Number(room?.bedCount);
        if (!Number.isInteger(count) || count < 1 || count > 30) {
          res.status(400).json({ error: 'Each room must have 1 to 30 beds.' });
          return;
        }
      }
    }

    const payload = await runInTransaction(async (session) => {
      const opts = sessionOpts(session);
      const existing = await findWardenBuilding(req.warden!, session);
      if (existing) {
        const existingFloorCount = await Floor.countDocuments(
          { buildingId: existing._id },
          opts
        );
        if (existingFloorCount > 0) {
          throw new HttpError(
            409,
            'A hostel is already set up for this account. Existing data cannot be overwritten.',
            'BUILDING_ALREADY_EXISTS'
          );
        }
        // Clean up an empty orphaned shell owned by this same warden before recreating.
        await Building.deleteOne({ _id: existing._id }, opts);
      }

      const ownerObjectId = new Types.ObjectId(req.warden!.id);
      const [building] = await Building.create(
        [
          {
            name: hostelName,
            ownerId: ownerObjectId,
            memberIds: [ownerObjectId],
          },
        ],
        opts
      );

      await Warden.updateOne(
        { _id: ownerObjectId },
        { $set: { buildingId: building._id, tenantScoped: true } },
        opts
      );

      for (let fi = 0; fi < floorsInput.length; fi++) {
        const fInput = floorsInput[fi];
        const floorName = String(fInput.name ?? '').trim() || defaultFloorName(fi);
        const [floor] = await Floor.create(
          [
            {
              buildingId: building._id,
              name: floorName,
              order: fi,
            },
          ],
          opts
        );

        for (let ri = 0; ri < fInput.rooms.length; ri++) {
          const rInput = fInput.rooms[ri];
          const roomName = String(rInput.name ?? '').trim() || defaultRoomName(fi, ri);
          const bedCount = Number(rInput.bedCount);
          const [room] = await Room.create(
            [
              {
                buildingId: building._id,
                floorId: floor._id,
                name: roomName,
                order: ri,
                bedCount,
              },
            ],
            opts
          );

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
          await Bed.insertMany(beds, opts);
        }
      }

      return getBuildingPayload(building._id.toString(), session);
    });

    res.status(201).json(payload);
  })
);

buildingRouter.post(
  '/demo/load',
  asyncHandler(requireWarden),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const currentEnv = getEnv();
    if (currentEnv.isProduction && !currentEnv.allowDemoSeed) {
      res.status(403).json({ error: 'Demo data loading is disabled in production.' });
      return;
    }

    const existing = await findWardenBuilding(req.warden!);
    if (existing) {
      const existingFloorCount = await Floor.countDocuments({ buildingId: existing._id });
      if (existingFloorCount > 0 && req.body?.confirmReplace !== true) {
        res.status(409).json({
          error: 'A hostel already exists for this account. Existing data cannot be replaced.',
        });
        return;
      }
    }

    const buildingName = String(req.body?.hostelName ?? '').trim() || 'Sunrise Hostel';
    const building = await loadDemoBuilding({
      buildingName,
      ownerWardenId: req.warden!.id,
      replaceBuildingId: existing?._id.toString(),
    });
    const payload = await getBuildingPayload(building._id.toString());
    res.status(201).json(payload);
  })
);
