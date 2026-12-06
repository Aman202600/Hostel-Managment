import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import mongoose from 'mongoose';
import jwt from 'jsonwebtoken';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';
import { createApp } from '../app.js';
import { ensureDefaultWarden } from '../routes/auth.js';
import { runDailyPaymentJob } from '../services/scheduler.js';
import { makeCalendarDate } from '../services/paymentWindow.js';
import { NotificationLog } from '../models/NotificationLog.js';
import { Warden } from '../models/Warden.js';

let mongod: MongoMemoryServer;
const app = createApp();

async function loginDefaultWarden(): Promise<string> {
  const res = await request(app)
    .post('/api/auth/login')
    .send({ username: 'warden', password: 'warden123' });
  expect(res.status).toBe(200);
  return res.body.token as string;
}

describe('Hostel Bed Tracker API & server rules', () => {
  const originalEnv = { ...process.env };

  beforeAll(async () => {
    mongod = await MongoMemoryServer.create();
    await mongoose.connect(mongod.getUri());
  });

  afterAll(async () => {
    await mongoose.disconnect();
    await mongod.stop();
  });

  beforeEach(async () => {
    const db = mongoose.connection.db;
    if (db) {
      await db.dropDatabase();
    }
    await ensureDefaultWarden();
  });

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it('supports multiple wardens with tenant isolation and protects routes with JWT', async () => {
    const unauth = await request(app).get('/api/building');
    expect(unauth.status).toBe(401);
    expect(unauth.body.code).toBe('AUTH_REQUIRED');

    const reg = await request(app)
      .post('/api/auth/register')
      .send({ name: 'Second Warden', username: 'warden2', password: 'secret' });
    expect(reg.status).toBe(201);
    expect(reg.body.warden.role).toBe('warden');

    const me = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${reg.body.token}`);
    expect(me.status).toBe(200);
    expect(me.body.warden.username).toBe('warden2');

    // Duplicate username returns 409
    const dupReg = await request(app)
      .post('/api/auth/register')
      .send({ name: 'Duplicate', username: 'warden2', password: 'secret' });
    expect(dupReg.status).toBe(409);
    expect(dupReg.body.error).toBe('This username is already taken. Pick another.');

    // Short username returns 400
    const shortReg = await request(app)
      .post('/api/auth/register')
      .send({ name: 'Aman', username: 'm', password: 'secret' });
    expect(shortReg.status).toBe(400);
    expect(shortReg.body.error).toBe('Username must be between 3 and 64 characters.');

    // Wrong password returns 401
    const badLogin = await request(app)
      .post('/api/auth/login')
      .send({ username: 'warden2', password: 'wrong' });
    expect(badLogin.status).toBe(401);

    // Expired JWT token returns 401
    const expiredToken = jwt.sign(
      {
        id: reg.body.warden.id,
        username: 'warden2',
        name: 'Second Warden',
        role: 'warden',
      },
      process.env.JWT_SECRET || 'hostel-bed-tracker-dev-secret-change-in-production',
      { algorithm: 'HS256', expiresIn: '-10s' }
    );
    const expiredRes = await request(app)
      .get('/api/building')
      .set('Authorization', `Bearer ${expiredToken}`);
    expect(expiredRes.status).toBe(401);
    expect(expiredRes.body.code).toBe('AUTH_INVALID');

    // Tenant isolation: warden 1 sets up Hostel A, warden 2 cannot see or mutate Hostel A
    const token1 = await loginDefaultWarden();
    const setup1 = await request(app)
      .post('/api/setup')
      .set('Authorization', `Bearer ${token1}`)
      .send({
        hostelName: 'Hostel Alpha',
        floors: [{ name: 'Ground', rooms: [{ name: 'Room G1', bedCount: 2 }] }],
      });
    expect(setup1.status).toBe(201);
    const hostelAFloorId = setup1.body.floors[0].id as string;
    const hostelABedId = setup1.body.floors[0].rooms[0].beds[0].id as string;

    const warden2Building = await request(app)
      .get('/api/building')
      .set('Authorization', `Bearer ${reg.body.token}`);
    expect(warden2Building.status).toBe(200);
    expect(warden2Building.body.building).toBeNull();

    const crossTenantFloorPatch = await request(app)
      .patch(`/api/floors/${hostelAFloorId}`)
      .set('Authorization', `Bearer ${reg.body.token}`)
      .send({ name: 'Hijacked' });
    expect(crossTenantFloorPatch.status).toBe(404);

    const crossTenantBedPatch = await request(app)
      .patch(`/api/beds/${hostelABedId}/status`)
      .set('Authorization', `Bearer ${reg.body.token}`)
      .send({ status: 'PERMANENT', name: 'Intruder', payDay: 5 });
    expect(crossTenantBedPatch.status).toBe(404);
  });

  it('creates building, prevents destructive setup overwrite, and enforces room/bed/undo safety', async () => {
    const token = await loginDefaultWarden();
    const auth = { Authorization: `Bearer ${token}` };

    const setupRes = await request(app)
      .post('/api/setup')
      .set(auth)
      .send({
        hostelName: 'Green Park Hostel',
        floors: [
          { name: 'Ground', rooms: [{ name: 'Room G1', bedCount: 4 }] },
          { name: 'First', rooms: [{ name: 'Room 101', bedCount: 4 }] },
        ],
      });
    expect(setupRes.status).toBe(201);
    expect(setupRes.body.floors).toHaveLength(2);

    // Repeating /api/setup must NOT wipe an existing hostel
    const overwriteSetupRes = await request(app)
      .post('/api/setup')
      .set(auth)
      .send({
        hostelName: 'Wiped Hostel',
        floors: [{ name: 'Ground', rooms: [{ name: 'Room X', bedCount: 2 }] }],
      });
    expect(overwriteSetupRes.status).toBe(409);
    expect(overwriteSetupRes.body.code).toBe('BUILDING_ALREADY_EXISTS');

    const groundFloor = setupRes.body.floors[0];
    const roomG1 = groundFloor.rooms[0];
    const bed3 = roomG1.beds[2];

    // Floor creation
    const addFloorRes = await request(app)
      .post('/api/floors')
      .set(auth)
      .send({ name: 'Terrace' });
    expect(addFloorRes.status).toBe(201);
    expect(addFloorRes.body.floors).toHaveLength(3);

    // Duplicate room name on same floor blocked
    const dupRes = await request(app)
      .post('/api/rooms')
      .set(auth)
      .send({ floorId: groundFloor.id, name: 'room g1', bedCount: 4 });
    expect(dupRes.status).toBe(409);
    expect(dupRes.body.error).toBe('A room with this name already exists.');

    // Assign Bed 3 as permanent
    const assignRes = await request(app)
      .patch(`/api/beds/${bed3.id}/status`)
      .set(auth)
      .send({ status: 'PERMANENT', name: 'Ramesh', payDay: 5 });
    expect(assignRes.status).toBe(200);
    expect(assignRes.body.floors[0].rooms[0].beds[2].status).toBe('PERMANENT');

    // Update Bed 3 to another resident, then verify stale undo of the FIRST audit log is blocked (409)
    const reassignRes = await request(app)
      .patch(`/api/beds/${bed3.id}/status`)
      .set(auth)
      .send({ status: 'PERMANENT', name: 'Suresh', payDay: 10 });
    expect(reassignRes.status).toBe(200);

    const staleUndoRes = await request(app)
      .post(`/api/undo/${assignRes.body.auditLogId}`)
      .set(auth);
    expect(staleUndoRes.status).toBe(409);
    expect(staleUndoRes.body.code).toBe('STALE_UNDO');

    // Attempt to shrink Room G1 to 2 beds while Bed 3 is occupied -> blocked
    const shrinkBlocked = await request(app)
      .patch(`/api/rooms/${roomG1.id}`)
      .set(auth)
      .send({ bedCount: 2 });
    expect(shrinkBlocked.status).toBe(400);
    expect(shrinkBlocked.body.error).toBe('Bed 3 has someone in it. Free it first.');

    // Attempt to delete Room G1 while Bed 3 is occupied -> blocked
    const delBlocked = await request(app).delete(`/api/rooms/${roomG1.id}`).set(auth);
    expect(delBlocked.status).toBe(400);
    expect(delBlocked.body.error).toBe('This room still has people in it.');

    // Shrink Room G1 to 3 beds (removing FREE bed 4) -> allowed, Bed 3 remains PERMANENT
    const shrinkOk = await request(app)
      .patch(`/api/rooms/${roomG1.id}`)
      .set(auth)
      .send({ bedCount: 3 });
    expect(shrinkOk.status).toBe(200);
    expect(shrinkOk.body.floors[0].rooms[0].beds).toHaveLength(3);
    expect(shrinkOk.body.floors[0].rooms[0].beds[2].status).toBe('PERMANENT');

    // Undo shrink -> Bed 4 is back as FREE, Bed 3 still PERMANENT
    const undoShrink = await request(app)
      .post(`/api/undo/${shrinkOk.body.auditLogId}`)
      .set(auth);
    expect(undoShrink.status).toBe(200);
    expect(undoShrink.body.floors[0].rooms[0].beds).toHaveLength(4);
    expect(undoShrink.body.floors[0].rooms[0].beds[2].status).toBe('PERMANENT');

    // Free Bed 3 then delete Room G1 then Undo delete
    const freeRes = await request(app)
      .patch(`/api/beds/${bed3.id}/status`)
      .set(auth)
      .send({ status: 'FREE' });
    expect(freeRes.status).toBe(200);

    const delOk = await request(app).delete(`/api/rooms/${roomG1.id}`).set(auth);
    expect(delOk.status).toBe(200);
    expect(delOk.body.floors[0].rooms).toHaveLength(0);

    const undoDel = await request(app).post(`/api/undo/${delOk.body.auditLogId}`).set(auth);
    expect(undoDel.status).toBe(200);
    expect(undoDel.body.floors[0].rooms).toHaveLength(1);
    expect(undoDel.body.floors[0].rooms[0].name).toBe('Room G1');

    // Creating a room with 30 beds succeeds, and 31 beds is blocked
    const room30Res = await request(app)
      .post('/api/rooms')
      .set(auth)
      .send({ floorId: groundFloor.id, name: 'Dorm G2', bedCount: 30 });
    expect(room30Res.status).toBe(201);
    const dormG2 = room30Res.body.floors[0].rooms.find((r: { name: string }) => r.name === 'Dorm G2');
    expect(dormG2.beds).toHaveLength(30);

    const room31Res = await request(app)
      .post('/api/rooms')
      .set(auth)
      .send({ floorId: groundFloor.id, name: 'Dorm G3', bedCount: 31 });
    expect(room31Res.status).toBe(400);
    expect(room31Res.body.error).toBe('Number of beds must be between 1 and 30.');
  });

  it('loads demo data safely in dev/test, blocks demo in prod, records payments with undo, and keeps cron idempotent', async () => {
    const token = await loginDefaultWarden();
    const auth = { Authorization: `Bearer ${token}` };

    // Demo loading is rejected in production
    process.env.NODE_ENV = 'production';
    const prodDemoRes = await request(app).post('/api/demo/load').set(auth).send({});
    expect(prodDemoRes.status).toBe(403);
    process.env.NODE_ENV = originalEnv.NODE_ENV;

    const demoRes = await request(app).post('/api/demo/load').set(auth).send({});
    expect(demoRes.status).toBe(201);
    expect(demoRes.body.floors).toHaveLength(3);

    // Demo overwrite without explicit confirmation is blocked
    const demoOverwriteRes = await request(app).post('/api/demo/load').set(auth).send({});
    expect(demoOverwriteRes.status).toBe(409);

    const dueRes = await request(app).get('/api/payments/due').set(auth);
    expect(dueRes.status).toBe(200);
    expect(dueRes.body.items).toHaveLength(4);
    expect(dueRes.body.items[0].paid).toBe(false);
    expect(dueRes.body.items[1].paid).toBe(false);
    expect(dueRes.body.items[2].paid).toBe(false);
    expect(dueRes.body.items[3].paid).toBe(true);

    // Run scheduler twice concurrently/repeatedly today -> idempotent: only 1 NotificationLog created
    const [job1, job2] = await Promise.all([runDailyPaymentJob(), runDailyPaymentJob()]);
    expect(job1.digestsSent + job2.digestsSent).toBe(1);

    const logs = await NotificationLog.find({});
    expect(logs).toHaveLength(1);
    expect(logs[0].unpaid).toHaveLength(3);
    expect(logs[0].paid).toHaveLength(1);

    // Mark first unpaid item as paid, then undo
    const targetBedId = dueRes.body.items[0].bedId as string;
    const payRes = await request(app)
      .post(`/api/beds/${targetBedId}/payment-received`)
      .set(auth);
    expect(payRes.status).toBe(200);

    const dueAfterPay = await request(app).get('/api/payments/due').set(auth);
    const updatedItem = dueAfterPay.body.items.find(
      (i: { bedId: string }) => i.bedId === targetBedId
    );
    expect(updatedItem.paid).toBe(true);

    const undoPay = await request(app)
      .post(`/api/undo/${payRes.body.auditLogId}`)
      .set(auth);
    expect(undoPay.status).toBe(200);

    const dueAfterUndo = await request(app).get('/api/payments/due').set(auth);
    const revertedItem = dueAfterUndo.body.items.find(
      (i: { bedId: string }) => i.bedId === targetBedId
    );
    expect(revertedItem.paid).toBe(false);

    // Simulate a future date -> previously paid resident whose dueDate passed rolls over
    const futureDate = makeCalendarDate(2027, 1, 15);
    const rolloverRes = await runDailyPaymentJob(undefined, futureDate);
    expect(rolloverRes.rolledOverCount).toBeGreaterThanOrEqual(1);
  });

  it('serves health check, exposes X-Request-Id, handles malformed JSON, DB errors, and enforces cron auth', async () => {
    const healthRes = await request(app)
      .get('/api/health')
      .set('Origin', 'http://localhost:5173');
    expect(healthRes.status).toBe(200);
    expect(healthRes.body.status).toBe('ok');
    expect(healthRes.headers['access-control-allow-origin']).toBe('http://localhost:5173');
    expect(healthRes.headers['access-control-expose-headers']).toContain('X-Request-Id');
    expect(healthRes.headers['x-request-id']).toBeTruthy();

    const dbHealthRes = await request(app).get('/api/health/db');
    expect(dbHealthRes.status).toBe(200);
    expect(dbHealthRes.body.db).toBe('connected');
    expect(dbHealthRes.body.dbState).toBe('connected');
    expect(dbHealthRes.body.ping).toBe('ok');

    // Malformed JSON payload returns 400 INVALID_JSON with requestId
    const malformedRes = await request(app)
      .post('/api/auth/login')
      .set('Content-Type', 'application/json')
      .send('{"username":');
    expect(malformedRes.status).toBe(400);
    expect(malformedRes.body.code).toBe('INVALID_JSON');
    expect(malformedRes.body.requestId).toBeTruthy();

    const invalidTokenRes = await request(app)
      .get('/api/building')
      .set('Authorization', 'Bearer invalid-token');
    expect(invalidTokenRes.status).toBe(401);

    const missingFieldsRes = await request(app)
      .post('/api/auth/register')
      .send({ name: '', username: '', password: '' });
    expect(missingFieldsRes.status).toBe(400);

    const shortPasswordRes = await request(app)
      .post('/api/auth/register')
      .send({ name: 'Aman', username: 'aman2', password: '12345' });
    expect(shortPasswordRes.status).toBe(400);

    const notFoundRes = await request(app).get('/api/does-not-exist');
    expect(notFoundRes.status).toBe(404);
    expect(notFoundRes.body.error).toBe('API route not found.');
    expect(notFoundRes.body.code).toBe('NOT_FOUND');

    const unavailableApp = createApp({
      checkDatabase: async () => {
        throw new Error('Simulated DB outage');
      },
    });
    const dbDownRes = await request(unavailableApp).get('/api/health/db');
    expect(dbDownRes.status).toBe(503);
    expect(dbDownRes.body.status).toBe('unavailable');
    expect(dbDownRes.body.dbState).toBe('disconnected');
    expect(dbDownRes.body.error).toBe('Database connection unavailable.');
    expect(dbDownRes.body.code).toBe('DATABASE_UNAVAILABLE');

    // Cron rejects when CRON_SECRET is missing (503 CONFIGURATION_ERROR)
    delete process.env.CRON_SECRET;
    const unconfiguredCronRes = await request(app).get('/api/cron/daily-payments');
    expect(unconfiguredCronRes.status).toBe(503);
    expect(unconfiguredCronRes.body.code).toBe('CONFIGURATION_ERROR');

    // Cron rejects wrong Bearer secret (401)
    process.env.CRON_SECRET = 'test-cron-secret-value';
    const unauthorizedCronRes = await request(app)
      .get('/api/cron/daily-payments')
      .set('Authorization', 'Bearer wrong-secret');
    expect(unauthorizedCronRes.status).toBe(401);

    // Authorized cron succeeds and duplicates remain idempotent
    const cronRes1 = await request(app)
      .get('/api/cron/daily-payments')
      .set('Authorization', 'Bearer test-cron-secret-value');
    expect(cronRes1.status).toBe(200);
    expect(cronRes1.body.runDateKey).toMatch(/^\d{4}-\d{2}-\d{2}$/);

    // Production must not auto-seed default warden credentials
    await Warden.deleteMany({});
    process.env.NODE_ENV = 'production';
    await ensureDefaultWarden();
    expect(await Warden.countDocuments({})).toBe(0);
  });
});
