import { Types } from 'mongoose';
import { Building } from '../models/Building.js';
import { Floor } from '../models/Floor.js';
import { Room } from '../models/Room.js';
import { Bed } from '../models/Bed.js';
import { AuditLog } from '../models/AuditLog.js';
import { NotificationLog } from '../models/NotificationLog.js';
import { Warden } from '../models/Warden.js';
import { getEnv } from '../config/env.js';
import { HttpError, runInTransaction, sessionOpts } from './db.js';
import {
  computeCheckOutDate,
  getTodayCalendarDate,
  makeCalendarDate,
} from './paymentWindow.js';

function addDays(base: Date, days: number): Date {
  return new Date(base.getTime() + days * 86_400_000);
}

const DEMO_RESIDENT_NAMES = [
  'Ramesh Kumar',
  'Suresh Patel',
  'Mahesh Sharma',
  'Anil Verma',
  'Vijay Nair',
  'Deepak Joshi',
  'Karthik Rao',
  'Prakash Das',
  'Sanjay Gupta',
  'Nitin Kulkarni',
  'Arjun Mehta',
  'Manoj Tiwari',
  'Harish Reddy',
  'Vivek Mishra',
  'Ashok Yadav',
  'Rajesh Bansal',
  'Gopal Menon',
  'Narendra Singh',
  'Hemant Chauhan',
  'Pankaj Jain',
  'Rohit Saxena',
  'Kishore Iyer',
  'Dinesh Pandey',
  'Tarun Kapoor',
  'Alok Srivastava',
  'Bhavesh Desai',
  'Chetan Bhatt',
  'Devendra Rawat',
  'Eshwar Shetty',
  'Farhan Khan',
  'Girish Hegde',
  'Hitesh Parmar',
  'Irfan Shaikh',
  'Jagdish Soni',
  'Kamlesh Dubey',
  'Lalit Agarwal',
];

const DEMO_GUEST_NAMES = [
  'Rohan Malhotra',
  'Amit Roy',
  'Vikram Sethi',
  'Nikhil Bose',
  'Sachin Kale',
  'Pravin More',
  'Sagar Pawar',
  'Omkar Naik',
  'Varun Kulkarni',
  'Siddharth Paul',
  'Tejas Gokhale',
  'Yashwant Patil',
];

export interface LoadDemoOptions {
  buildingName?: string;
  ownerWardenId: string;
  replaceBuildingId?: string;
}

export async function loadDemoBuilding(options: LoadDemoOptions) {
  const currentEnv = getEnv();
  if (currentEnv.isProduction && !currentEnv.allowDemoSeed) {
    throw new HttpError(403, 'Demo data loading is disabled in production.', 'DEMO_DISABLED');
  }

  const buildingName = (options.buildingName ?? '').trim() || 'Sunrise Hostel';
  const ownerObjectId = new Types.ObjectId(options.ownerWardenId);
  const today = getTodayCalendarDate(new Date(), currentEnv.cronTimezone);

  return runInTransaction(async (session) => {
    const opts = sessionOpts(session);

    if (options.replaceBuildingId) {
      const targetId = new Types.ObjectId(options.replaceBuildingId);
      await Promise.all([
        Bed.deleteMany({ buildingId: targetId }, opts),
        Room.deleteMany({ buildingId: targetId }, opts),
        Floor.deleteMany({ buildingId: targetId }, opts),
        AuditLog.deleteMany({ buildingId: targetId }, opts),
        NotificationLog.deleteMany({ buildingId: targetId }, opts),
        Building.deleteOne({ _id: targetId }, opts),
      ]);
    }

    const [building] = await Building.create(
      [
        {
          name: buildingName,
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

    const floorConfigs = [
      { name: 'Ground', order: 0 },
      { name: 'First', order: 1 },
      { name: 'Second', order: 2 },
    ];

    const safeFutureDue = addDays(today, 12);
    const safePayDay = Math.min(28, Math.max(1, safeFutureDue.getUTCDate()));

    let residentIdx = 0;
    let guestIdx = 0;
    let specialCaseIndex = 0;

    for (const fc of floorConfigs) {
      const [floor] = await Floor.create(
        [
          {
            buildingId: building._id,
            name: fc.name,
            order: fc.order,
          },
        ],
        opts
      );

      for (let r = 1; r <= 6; r++) {
        const roomName = fc.order === 0 ? `Room G${r}` : `Room ${fc.order}0${r}`;
        const [room] = await Room.create(
          [
            {
              buildingId: building._id,
              floorId: floor._id,
              name: roomName,
              order: r - 1,
              bedCount: 4,
            },
          ],
          opts
        );

        const bedsToInsert = [];
        for (let b = 1; b <= 4; b++) {
          const slot = (fc.order * 6 + r + b) % 6;

          if (
            specialCaseIndex < 4 &&
            b === 1 &&
            ((fc.order === 0 && r <= 2) || (fc.order === 1 && r <= 2))
          ) {
            const name = DEMO_RESIDENT_NAMES[residentIdx++ % DEMO_RESIDENT_NAMES.length];
            let dueDate = addDays(today, 1);
            let paid = false;
            if (specialCaseIndex === 0) {
              dueDate = addDays(today, -2);
              paid = false;
            } else if (specialCaseIndex === 1) {
              dueDate = addDays(today, 1);
              paid = false;
            } else if (specialCaseIndex === 2) {
              dueDate = addDays(today, 3);
              paid = false;
            } else if (specialCaseIndex === 3) {
              dueDate = addDays(today, 1);
              paid = true;
            }
            specialCaseIndex += 1;

            const payDay = Math.min(28, Math.max(1, dueDate.getUTCDate()));
            bedsToInsert.push({
              buildingId: building._id,
              floorId: floor._id,
              roomId: room._id,
              number: b,
              status: 'PERMANENT',
              residentName: name,
              payDay,
              dueDate: makeCalendarDate(
                dueDate.getUTCFullYear(),
                dueDate.getUTCMonth() + 1,
                payDay
              ),
              paid,
              guestName: null,
              checkOutDate: null,
            });
            continue;
          }

          if (slot === 0 || slot === 3) {
            bedsToInsert.push({
              buildingId: building._id,
              floorId: floor._id,
              roomId: room._id,
              number: b,
              status: 'FREE',
              residentName: null,
              payDay: null,
              dueDate: null,
              paid: false,
              guestName: null,
              checkOutDate: null,
            });
          } else if (slot === 1) {
            const guestName = DEMO_GUEST_NAMES[guestIdx++ % DEMO_GUEST_NAMES.length];
            const stayDays = (b % 3) + 1;
            bedsToInsert.push({
              buildingId: building._id,
              floorId: floor._id,
              roomId: room._id,
              number: b,
              status: 'DAILY',
              residentName: null,
              payDay: null,
              dueDate: null,
              paid: false,
              guestName,
              checkOutDate: computeCheckOutDate(stayDays, today),
            });
          } else {
            const residentName = DEMO_RESIDENT_NAMES[residentIdx++ % DEMO_RESIDENT_NAMES.length];
            bedsToInsert.push({
              buildingId: building._id,
              floorId: floor._id,
              roomId: room._id,
              number: b,
              status: 'PERMANENT',
              residentName,
              payDay: safePayDay,
              dueDate: makeCalendarDate(
                safeFutureDue.getUTCFullYear(),
                safeFutureDue.getUTCMonth() + 1,
                safePayDay
              ),
              paid: false,
              guestName: null,
              checkOutDate: null,
            });
          }
        }

        await Bed.insertMany(bedsToInsert, opts);
      }
    }

    return building;
  });
}
