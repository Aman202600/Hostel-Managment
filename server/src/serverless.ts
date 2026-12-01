import type { Request, Response } from 'express';
import mongoose from 'mongoose';
import { createApp } from './app.js';
import { ensureDefaultWarden } from './routes/auth.js';

const app = createApp();
let initPromise: Promise<void> | null = null;

async function ensureReady() {
  const uri = process.env.MONGODB_URI;
  if (!uri) {
    throw new Error('MONGODB_URI environment variable is not set.');
  }

  if (mongoose.connection.readyState === 1 && initPromise) {
    return initPromise;
  }

  if (!initPromise) {
    initPromise = (async () => {
      if (mongoose.connection.readyState !== 1) {
        await mongoose.connect(uri, { serverSelectionTimeoutMS: 5000 });
      }
      await ensureDefaultWarden();
    })().catch((err) => {
      initPromise = null;
      throw err;
    });
  }

  return initPromise;
}

export default async function handler(req: Request, res: Response) {
  try {
    await ensureReady();
    return app(req, res);
  } catch (err) {
    console.error('[Serverless Init Error]', err);
    res.status(500).json({
      error:
        err instanceof Error
          ? err.message
          : 'Database connection failed. Check MONGODB_URI.',
    });
  }
}
