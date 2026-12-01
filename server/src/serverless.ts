import express, { NextFunction, Request, Response } from 'express';
import mongoose from 'mongoose';
import { createApp } from './app.js';
import { ensureDefaultWarden } from './routes/auth.js';

interface MongooseCache {
  conn: typeof mongoose | null;
  promise: Promise<typeof mongoose> | null;
  seeded: boolean;
}

const globalForMongoose = globalThis as typeof globalThis & {
  __hbtMongooseCache?: MongooseCache;
};

const cache: MongooseCache = globalForMongoose.__hbtMongooseCache ?? {
  conn: null,
  promise: null,
  seeded: false,
};
globalForMongoose.__hbtMongooseCache = cache;

export async function ensureDatabaseAndWarden() {
  const uri = process.env.MONGODB_URI;
  if (!uri) {
    throw new Error('MONGODB_URI environment variable is not set.');
  }

  if (uri.includes('127.0.0.1') || uri.includes('localhost')) {
    if (process.env.VERCEL) {
      throw new Error('Production MONGODB_URI must point to MongoDB Atlas, not localhost.');
    }
  }

  if (cache.conn && mongoose.connection.readyState === 1) {
    if (!cache.seeded) {
      await ensureDefaultWarden();
      cache.seeded = true;
    }
    return cache.conn;
  }

  if (!cache.promise || mongoose.connection.readyState === 0) {
    cache.promise = mongoose
      .connect(uri, {
        serverSelectionTimeoutMS: 5000,
        maxPoolSize: 10,
      })
      .catch((err) => {
        cache.promise = null;
        cache.conn = null;
        throw err;
      });
  }

  cache.conn = await cache.promise;
  if (!cache.seeded) {
    await ensureDefaultWarden();
    cache.seeded = true;
  }
  return cache.conn;
}

// Keep direct express import referenced for framework detection
void express;

const app = createApp({
  beforeRoutes: async (_req: Request, res: Response, next: NextFunction) => {
    try {
      await ensureDatabaseAndWarden();
      next();
    } catch (err) {
      console.error('[Serverless DB Init Error]', err instanceof Error ? err.message : err);
      res.status(503).json({
        error: 'Could not connect to the database. Please try again in a moment.',
      });
    }
  },
  checkDatabase: async () => {
    await ensureDatabaseAndWarden();
  },
});

export default app;
