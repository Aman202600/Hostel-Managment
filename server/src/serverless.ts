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

function sanitizeDbErrorMessage(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  return raw
    .replace(/(mongodb(?:\+srv)?:\/\/[^:\s/]+:)[^@\s]+(@)/gi, '$1***$2')
    .replace(/@[a-z0-9.-]+\.mongodb\.net/gi, '@<atlas-cluster>');
}

function logDbEvent(
  level: 'info' | 'error',
  event: string,
  extra?: Record<string, unknown>
) {
  if (process.env.VITEST) return;
  const payload = JSON.stringify({
    level,
    event,
    timestamp: new Date().toISOString(),
    readyState: mongoose.connection.readyState,
    ...extra,
  });
  if (level === 'error') {
    console.error(payload);
  } else {
    console.info(payload);
  }
}

const initialEnv = getEnv();
logDbEvent('info', '[SERVERLESS_INIT]', {
  stage: 'module_loaded',
  isProduction: initialEnv.isProduction,
  hasMongoUri: initialEnv.hasExplicitMongoUri,
  hasJwtSecret: Boolean(initialEnv.jwtSecret),
});

export async function ensureDatabase(requestId?: string): Promise<typeof mongoose> {
  const uri = assertDatabaseConfig();
  assertJwtConfigValue();
  attachConnectionListeners();

  if (mongoose.connection.readyState === 1) {
    if (!cache.conn) {
      cache.conn = mongoose;
    }
    logDbEvent('info', '[DB_CONNECTION_REUSED]', { ...(requestId ? { requestId } : {}) });
    return cache.conn;
  }

  cache.conn = null;

  if (mongoose.connection.readyState === 3) {
    await mongoose.disconnect().catch(() => undefined);
  }

  if (!cache.promise) {
    const start = performance.now();
    logDbEvent('info', '[DB_CONNECTION_STARTED]', { ...(requestId ? { requestId } : {}) });
    cache.promise = mongoose
      .connect(uri, {
        serverSelectionTimeoutMS: 5000,
        maxPoolSize: 10,
      })
      .then((conn) => {
        cache.conn = conn;
        const durationMs = Math.round((performance.now() - start) * 100) / 100;
        logDbEvent('info', '[DB_CONNECTION_SUCCESS]', {
          ...(requestId ? { requestId } : {}),
          durationMs,
        });
        return conn;
      })
      .catch((err: unknown) => {
        cache.promise = null;
        cache.conn = null;
        const durationMs = Math.round((performance.now() - start) * 100) / 100;
        const typedErr = err as { name?: string; code?: number | string };
        logDbEvent('error', '[DB_CONNECTION_FAILED]', {
          ...(requestId ? { requestId } : {}),
          durationMs,
          errorName: typedErr?.name ?? 'Error',
          ...(typedErr?.code !== undefined ? { errorCode: typedErr.code } : {}),
          message: sanitizeDbErrorMessage(err),
        });
        throw err;
      });
  }

  return await cache.promise;
}

export async function ensureDatabaseAndWarden(requestId?: string): Promise<typeof mongoose> {
  const conn = await ensureDatabase(requestId);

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
  beforeRoutes: async (req: Request, _res: Response, next: NextFunction) => {
    try {
      const requestId = (req as Request & { requestId?: string }).requestId;
      await ensureDatabaseAndWarden(requestId);
      next();
    } catch (err) {
      // Forward ConfigError (500) and Mongo connection errors (503) to centralized error middleware
      next(err);
    }
  },
  checkDatabase: async (requestId?: string) => {
    await ensureDatabase(requestId);
  },
});

export default app;
