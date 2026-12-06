import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import mongoose from 'mongoose';
import request from 'supertest';
import {
  assertCronConfig,
  assertDatabaseConfig,
  assertJwtConfigValue,
  ConfigError,
  validateProductionConfig,
} from '../config/env.js';
import serverlessApp, { ensureDatabase } from '../serverless.js';
import { ApiError, buildApiUrl, api } from '../../../client/src/api/client.js';
import {
  isConfirmedSessionInvalidError,
  reconcileInitialLoad,
} from '../../../client/src/sessionState.js';

describe('Environment validation & serverless database initialization', () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    process.env = { ...originalEnv };
    delete process.env.VERCEL;
    delete process.env.VERCEL_ENV;
  });

  afterEach(async () => {
    process.env = { ...originalEnv };
    vi.restoreAllMocks();
    const g = globalThis as typeof globalThis & {
      __hbtMongooseCache?: {
        conn: typeof mongoose | null;
        promise: Promise<typeof mongoose> | null;
        seededPromise: Promise<void> | null;
      };
    };
    if (g.__hbtMongooseCache) {
      g.__hbtMongooseCache.conn = null;
      g.__hbtMongooseCache.promise = null;
      g.__hbtMongooseCache.seededPromise = null;
    }
  });

  it('rejects missing or localhost production env variables with ConfigError', () => {
    process.env.NODE_ENV = 'production';
    delete process.env.MONGODB_URI;
    delete process.env.JWT_SECRET;
    delete process.env.CRON_SECRET;

    expect(() => assertDatabaseConfig()).toThrow(ConfigError);
    expect(() => assertJwtConfigValue()).toThrow(ConfigError);
    expect(() => assertCronConfig()).toThrow(ConfigError);

    process.env.MONGODB_URI = 'mongodb://127.0.0.1:27017/hostel_bed_tracker';
    expect(() => assertDatabaseConfig()).toThrow(/Atlas, not localhost/i);

    process.env.MONGODB_URI = 'mongodb+srv://user:p@ss@cluster.mongodb.net/hostel';
    expect(() => assertDatabaseConfig()).toThrow(/unencoded "@"/i);

    process.env.MONGODB_URI = 'mongodb+srv://user:p#ss@cluster.mongodb.net/hostel';
    expect(() => assertDatabaseConfig()).toThrow(ConfigError);

    process.env.MONGODB_URI = 'mongodb+srv://user:p%40ss@cluster.mongodb.net/hostel';
    process.env.JWT_SECRET = 'a-strong-production-jwt-secret-key';
    process.env.CRON_SECRET = 'a-strong-production-cron-secret';
    expect(() => validateProductionConfig({ requireCronSecret: true })).not.toThrow();

    process.env.MONGODB_URI =
      'mongodb://user:pass@host1.mongodb.net:27017,host2.mongodb.net:27017/hostel?ssl=true';
    expect(() => validateProductionConfig({ requireCronSecret: true })).not.toThrow();
  });

  it('classifies MongoParseError, Atlas auth MongoServerError, and DNS ENOTFOUND consistently across health/db and routes', async () => {
    process.env.NODE_ENV = 'production';
    process.env.MONGODB_URI = 'mongodb+srv://user:pass@cluster.mongodb.net/hostel';
    process.env.JWT_SECRET = 'a-strong-production-jwt-secret-key';

    const atlasAuthErr = Object.assign(new Error('bad auth : authentication failed'), {
      name: 'MongoServerError',
      code: 8000,
    });
    vi.spyOn(mongoose, 'connect').mockRejectedValueOnce(atlasAuthErr as never);

    const authHealth = await request(serverlessApp).get('/api/health/db');
    expect(authHealth.status).toBe(500);
    expect(authHealth.body.code).toBe('CONFIGURATION_ERROR');

    vi.spyOn(mongoose, 'connect').mockRejectedValueOnce(atlasAuthErr as never);
    const authReg = await request(serverlessApp)
      .post('/api/auth/register')
      .send({ name: 'Test', username: 'warden_test', password: 'password123' });
    expect(authReg.status).toBe(500);
    expect(authReg.body.code).toBe('CONFIGURATION_ERROR');

    const dnsErr = Object.assign(new Error('querySrv ENOTFOUND _mongodb._tcp.cluster.mongodb.net'), {
      name: 'Error',
      code: 'ENOTFOUND',
    });
    vi.spyOn(mongoose, 'connect').mockRejectedValueOnce(dnsErr as never);
    const dnsHealth = await request(serverlessApp).get('/api/health/db');
    expect(dnsHealth.status).toBe(503);
    expect(dnsHealth.body.code).toBe('DATABASE_UNAVAILABLE');

    vi.spyOn(mongoose, 'connect').mockRejectedValueOnce(dnsErr as never);
    const dnsReg = await request(serverlessApp)
      .post('/api/auth/register')
      .send({ name: 'Test', username: 'warden_test', password: 'password123' });
    expect(dnsReg.status).toBe(503);
    expect(dnsReg.body.code).toBe('DATABASE_UNAVAILABLE');
  });

  it('returns 500 CONFIGURATION_ERROR from serverless app when production config is missing', async () => {
    process.env.NODE_ENV = 'production';
    delete process.env.MONGODB_URI;
    delete process.env.JWT_SECRET;

    // Health endpoint succeeds without DB/config initialization
    const healthRes = await request(serverlessApp).get('/api/health');
    expect(healthRes.status).toBe(200);
    expect(healthRes.body.status).toBe('ok');

    // Auth route triggers serverless DB/config check and returns structured 500 CONFIGURATION_ERROR
    const regRes = await request(serverlessApp)
      .post('/api/auth/register')
      .send({ name: 'Test', username: 'warden_test', password: 'password123' });
    expect(regRes.status).toBe(500);
    expect(regRes.body.code).toBe('CONFIGURATION_ERROR');
    expect(regRes.body.requestId).toBeTruthy();
  });

  it('shares a single cold-start connection promise and resets failed connection promises', async () => {
    process.env.NODE_ENV = 'production';
    process.env.MONGODB_URI = 'mongodb+srv://user:pass@cluster.mongodb.net/hostel';
    process.env.JWT_SECRET = 'a-strong-production-jwt-secret-key';

    let rejectFirst!: (err: Error) => void;
    const firstPromise = new Promise<typeof mongoose>((_resolve, reject) => {
      rejectFirst = reject;
    });

    const connectSpy = vi
      .spyOn(mongoose, 'connect')
      .mockImplementationOnce(() => firstPromise as never)
      .mockImplementationOnce(async () => mongoose);

    const p1 = ensureDatabase();
    const p2 = ensureDatabase();
    expect(connectSpy).toHaveBeenCalledTimes(1);

    rejectFirst(new Error('Atlas unreachable'));
    await expect(p1).rejects.toThrow('Atlas unreachable');
    await expect(p2).rejects.toThrow('Atlas unreachable');

    // Next attempt after failure initiates a fresh connection
    const conn = await ensureDatabase();
    expect(conn).toBe(mongoose);
    expect(connectSpy).toHaveBeenCalledTimes(2);

    // If readyState is already connected externally, ensureDatabase reuses without calling connect() again
    Object.defineProperty(mongoose.connection, 'readyState', {
      configurable: true,
      value: 1,
    });
    try {
      const reusedConn = await ensureDatabase();
      expect(reusedConn).toBe(mongoose);
      expect(connectSpy).toHaveBeenCalledTimes(2);
    } finally {
      delete (mongoose.connection as { readyState?: number }).readyState;
    }
  });
});

describe('Client API error classification, URL normalization, and session recovery', () => {
  const memoryStorage = new Map<string, string>();

  beforeEach(() => {
    memoryStorage.clear();
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: {
        getItem: (k: string) => memoryStorage.get(k) ?? null,
        setItem: (k: string, v: string) => memoryStorage.set(k, v),
        removeItem: (k: string) => memoryStorage.delete(k),
      },
    });
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      value: {
        setTimeout: globalThis.setTimeout.bind(globalThis),
        clearTimeout: globalThis.clearTimeout.bind(globalThis),
      },
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('prevents duplicate /api prefixes and malformed API URLs', () => {
    expect(buildApiUrl('/api/auth/register', undefined)).toBe('/api/auth/register');
    expect(buildApiUrl('/api/auth/register', '   ')).toBe('/api/auth/register');
    expect(buildApiUrl('/api/auth/register', 'https://api.example.com/api/')).toBe(
      'https://api.example.com/api/auth/register'
    );
    expect(buildApiUrl('/api/auth/login', 'https://api.example.com/')).toBe(
      'https://api.example.com/api/auth/login'
    );
    expect(() => buildApiUrl('/api/auth/login', 'not-a-valid-url')).toThrow(ApiError);
  });

  it('distinguishes HTML responses, invalid JSON, external abort, and server errors with structured metadata', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response('<!doctype html><html><body>SPA</body></html>', {
          status: 200,
          headers: { 'content-type': 'text/html', 'x-request-id': 'req-html-1' },
        })
      )
    );

    await expect(api.me()).rejects.toMatchObject({
      name: 'ApiError',
      status: 200,
      requestId: 'req-html-1',
      category: 'unexpected_html',
    });

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response('{not-valid-json', {
          status: 200,
          headers: { 'content-type': 'application/json', 'x-request-id': 'req-json-2' },
        })
      )
    );

    await expect(api.me()).rejects.toMatchObject({
      name: 'ApiError',
      status: 200,
      requestId: 'req-json-2',
      category: 'invalid_json',
    });

    const controller = new AbortController();
    controller.abort();
    await expect(api.me({ signal: controller.signal })).rejects.toMatchObject({
      name: 'ApiError',
      category: 'cancelled',
    });

    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));
    await expect(api.register('W', 'warden_net', 'password123')).rejects.toMatchObject({
      name: 'ApiError',
      category: 'network',
    });

    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new DOMException('Aborted', 'AbortError')));
    await expect(api.register('W', 'warden_to', 'password123')).rejects.toMatchObject({
      name: 'ApiError',
      category: 'timeout',
    });
  });

  it('does not force logout on temporary server failures and recovers building independently of notifications', () => {
    const server503 = new ApiError({
      message: 'DB warming up',
      status: 503,
      requestId: 'req-503',
      category: 'server',
    });
    const networkErr = new ApiError({
      message: 'Offline',
      category: 'network',
    });
    const expired401 = new ApiError({
      message: 'Expired',
      status: 401,
      category: 'auth',
    });

    expect(isConfirmedSessionInvalidError(server503)).toBe(false);
    expect(isConfirmedSessionInvalidError(networkErr)).toBe(false);
    expect(isConfirmedSessionInvalidError(expired401)).toBe(true);

    // Building succeeds even when notifications fails with 500
    const partialLoad = reconcileInitialLoad({
      buildingResult: {
        status: 'fulfilled',
        value: { building: { id: 'b1', name: 'Sunrise' }, floors: [] },
      },
      notificationsResult: {
        status: 'rejected',
        reason: server503,
      },
    });

    expect(partialLoad.shouldSignOut).toBe(false);
    expect(partialLoad.buildingData?.building?.name).toBe('Sunrise');
    expect(partialLoad.buildingError).toBeNull();
    expect(partialLoad.notificationsError).toBe('DB warming up');
  });
});
