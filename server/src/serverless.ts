import { NextFunction, Request, Response } from 'express';
import mongoose from 'mongoose';
import {
  assertDatabaseConfig,
  assertJwtConfigValue,
  getEnv,
} from './config/env.js';
import { createApp } from './createApp.js';
import { ensureDefaultWarden } from './routes/auth.js';

interface MongooseCache {
  conn: typeof mongoose | null;
  promise: Promise<typeof mongoose> | null;
  seededPromise: Promise<void> | null;
  listenersAttached: boolean;
}

const globalForMongoose = globalThis as typeof globalThis & {
  __hbtMongooseCache?: MongooseCache;
};

const cache: MongooseCache = globalForMongoose.__hbtMongooseCache ?? {
  conn: null,
  promise: null,
  seededPromise: null,
  listenersAttached: false,
};
globalForMongoose.__hbtMongooseCache = cache;

function attachConnectionListeners() {
  if (cache.listenersAttached) return;
  cache.listenersAttached = true;

  mongoose.connection.on('disconnected', () => {
    cache.conn = null;
    cache.promise = null;
  });

  mongoose.connection.on('error', () => {
    if (mongoose.connection.readyState !== 1) {
      cache.conn = null;
      cache.promise = null;
    }
  });
}

function logServerlessInit(stage: string, extra?: Record<string, unknown>) {
  if (process.env.VITEST) return;
  const currentEnv = getEnv();
  console.info(
    JSON.stringify({
      level: 'info',
      event: '[SERVERLESS_INIT]',
      stage,
      timestamp: new Date().toISOString(),
      isProduction: currentEnv.isProduction,
      hasMongoUri: currentEnv.hasExplicitMongoUri,
      hasJwtSecret: Boolean(currentEnv.jwtSecret),
      readyState: mongoose.connection.readyState,
      ...extra,
    })
  );
}

logServerlessInit('module_loaded');

export async function ensureDatabase(): Promise<typeof mongoose> {
  const uri = assertDatabaseConfig();
  assertJwtConfigValue();
  attachConnectionListeners();

  if (cache.conn) {
    if (mongoose.connection.readyState === 1) {
      return cache.conn;
    }
    cache.conn = null;
    cache.promise = null;
  }

  if (mongoose.connection.readyState === 3) {
    await mongoose.disconnect().catch(() => undefined);
  }

  if (!cache.promise) {
    logServerlessInit('db_connecting');
    cache.promise = mongoose
      .connect(uri, {
        serverSelectionTimeoutMS: 5000,
        maxPoolSize: 10,
      })
      .then((conn) => {
        cache.conn = conn;
        logServerlessInit('db_connected');
        return conn;
      })
      .catch((err) => {
        cache.promise = null;
        cache.conn = null;
        throw err;
      });
  }

  return await cache.promise;
}

export async function ensureDatabaseAndWarden(): Promise<typeof mongoose> {
  const conn = await ensureDatabase();

  const currentEnv = getEnv();
  if (!currentEnv.isProduction && currentEnv.allowDemoSeed) {
    if (!cache.seededPromise) {
      cache.seededPromise = ensureDefaultWarden().catch((err) => {
        cache.seededPromise = null;
        throw err;
      });
    }
    await cache.seededPromise;
  }

  return conn;
}

const app = createApp({
  beforeRoutes: async (_req: Request, _res: Response, next: NextFunction) => {
    try {
      await ensureDatabaseAndWarden();
      next();
    } catch (err) {
      // Forward ConfigError (500) and Mongo connection errors (503) to centralized error middleware
      next(err);
    }
  },
  checkDatabase: async () => {
    await ensureDatabase();
  },
});

export default app;
