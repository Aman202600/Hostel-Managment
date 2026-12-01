import { Building } from '../models/Building.js';
import { Floor } from '../models/Floor.js';
import { Room } from '../models/Room.js';
import { Bed } from '../models/Bed.js';
import { AuditLog } from '../models/AuditLog.js';
import { NotificationLog } from '../models/NotificationLog.js';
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

export async function loadDemoBuilding(buildingName = 'Sunrise Hostel') {
  await Promise.all([
    Bed.deleteMany({}),
    Room.deleteMany({}),
    Floor.deleteMany({}),
    Building.deleteMany({}),
    AuditLog.deleteMany({}),
    NotificationLog.deleteMany({}),
  ]);

  const today = getTodayCalendarDate();
  const building = await Building.create({ name: buildingName });

  const floorConfigs = [
    { name: 'Ground', order: 0, prefix: 'G' },
    { name: 'First', order: 1, prefix: '10' },
    { name: 'Second', order: 2, prefix: '20' },
  ];

  // Outside-window safe future due date (+12 days)
  const safeFutureDue = addDays(today, 12);
  const safePayDay = Math.min(28, Math.max(1, safeFutureDue.getUTCDate()));

  let residentIdx = 0;
  let guestIdx = 0;

  // Track 4 special payment-window beds across rooms
  // 0: overdue by 2 days (unpaid)
  // 1: due tomorrow (unpaid)
  // 2: due in 3 days (unpaid)
  // 3: due tomorrow (already paid)
  let specialCaseIndex = 0;

  for (const fc of floorConfigs) {
    const floor = await Floor.create({
      buildingId: building._id,
      name: fc.name,
      order: fc.order,
    });

    for (let r = 1; r <= 6; r++) {
      const roomName = fc.order === 0 ? `Room G${r}` : `Room ${fc.order}0${r}`;
      const room = await Room.create({
        buildingId: building._id,
        floorId: floor._id,
        name: roomName,
        order: r - 1,
        bedCount: 4,
      });

      const bedsToInsert = [];
      for (let b = 1; b <= 4; b++) {
        // Pattern: mix of PERMANENT, DAILY, and FREE beds
        const slot = (fc.order * 6 + r + b) % 6;

        if (specialCaseIndex < 4 && b === 1 && ((fc.order === 0 && r <= 2) || (fc.order === 1 && r <= 2))) {
          const name = DEMO_RESIDENT_NAMES[residentIdx++ % DEMO_RESIDENT_NAMES.length];
          let dueDate = addDays(today, 1);
          let paid = false;
          if (specialCaseIndex === 0) {
            dueDate = addDays(today, -2); // overdue by 2 days
            paid = false;
          } else if (specialCaseIndex === 1) {
            dueDate = addDays(today, 1); // due tomorrow
            paid = false;
          } else if (specialCaseIndex === 2) {
            dueDate = addDays(today, 3); // due in 3 days
            paid = false;
          } else if (specialCaseIndex === 3) {
            dueDate = addDays(today, 1); // due tomorrow, already paid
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

      await Bed.insertMany(bedsToInsert);
    }
  }

  return building;
}
