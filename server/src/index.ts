import mongoose from 'mongoose';
import { env } from './config/env.js';
import { createApp } from './app.js';
import { ensureDefaultWarden } from './routes/auth.js';
import { startPaymentScheduler } from './services/scheduler.js';

async function connectDatabase() {
  try {
    await mongoose.connect(env.mongodbUri, { serverSelectionTimeoutMS: 2500 });
    console.log(`[DB] Connected to MongoDB at ${env.mongodbUri}`);
  } catch {
    console.warn('[DB] Local MongoDB unavailable; starting in-memory MongoDB for this session.');
    const { MongoMemoryServer } = await import('mongodb-memory-server');
    const memServer = await MongoMemoryServer.create();
    const uri = memServer.getUri();
    await mongoose.connect(uri);
    console.log(`[DB] Connected to MongoMemoryServer at ${uri}`);
  }
}

async function main() {
  await connectDatabase();
  await ensureDefaultWarden();
  startPaymentScheduler();

  const app = createApp();
  app.listen(env.port, () => {
    console.log(`[Server] Hostel Bed Tracker API running on http://localhost:${env.port}`);
  });
}

void main();
