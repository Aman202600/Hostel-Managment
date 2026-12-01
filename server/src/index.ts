import express from 'express';
import mongoose from 'mongoose';
import { env } from './config/env.js';
import { createApp } from './app.js';
import { ensureDefaultWarden } from './routes/auth.js';
import { startPaymentScheduler } from './services/scheduler.js';
import serverlessApp from './serverless.js';

// Keep direct express import referenced for Vercel zero-config Express detection
void express;

async function connectDatabase() {
  const isProd = process.env.NODE_ENV === 'production' || Boolean(process.env.VERCEL);
  try {
    await mongoose.connect(env.mongodbUri, { serverSelectionTimeoutMS: 2500 });
    console.log('[DB] Connected to MongoDB.');
  } catch (err) {
    if (isProd) {
      throw err;
    }
    console.warn('[DB] Local MongoDB unavailable; starting in-memory MongoDB for this session.');
    const { MongoMemoryServer } = await import('mongodb-memory-server');
    const memServer = await MongoMemoryServer.create();
    const uri = memServer.getUri();
    await mongoose.connect(uri);
    console.log('[DB] Connected to MongoMemoryServer.');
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

const isDirectRun = /[\\/]index\.[jt]s$/.test(process.argv[1] ?? '');
const isServerlessRuntime = Boolean(
  process.env.VERCEL || process.env.VERCEL_ENV || process.env.AWS_LAMBDA_FUNCTION_NAME
);

if (isDirectRun && !isServerlessRuntime && !process.env.VITEST) {
  void main().catch((err) => {
    console.error('[Server Startup Failed]', err);
    process.exit(1);
  });
}

export default serverlessApp;
