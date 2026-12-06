import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express, { Request, RequestHandler, Response, NextFunction } from 'express';
import cors from 'cors';
import mongoose from 'mongoose';
import { ConfigError, getEnv } from './config/env.js';
import { authRouter } from './routes/auth.js';
import { buildingRouter } from './routes/building.js';
import { floorsRouter } from './routes/floors.js';
import { roomsRouter } from './routes/rooms.js';
import { bedsRouter } from './routes/beds.js';
import { paymentsRouter } from './routes/payments.js';
import { undoRouter } from './routes/undo.js';
import { HttpError } from './services/db.js';

interface RequestWithId extends Request {
  requestId?: string;
}

function resolveClientDist(): string | null {
  if (process.env.VERCEL) return null;
  const candidates = [
    path.resolve(process.cwd(), '../client/dist'),
    path.resolve(process.cwd(), 'client/dist'),
  ];
  return candidates.find((dir) => fs.existsSync(path.join(dir, 'index.html'))) ?? null;
}

function buildAllowedOrigins(): Set<string> {
  const currentEnv = getEnv();
  const origins = new Set<string>(
    currentEnv.corsOrigins.filter((origin) => origin !== '*')
  );

  if (!currentEnv.isProduction) {
    origins.add('http://localhost:5173');
    origins.add('http://127.0.0.1:5173');
    origins.add('http://localhost:4000');
    origins.add('http://127.0.0.1:4000');
  }

  for (const host of [
    process.env.VERCEL_URL,
    process.env.VERCEL_BRANCH_URL,
    process.env.VERCEL_PROJECT_PRODUCTION_URL,
  ]) {
    if (host && host.trim()) {
      origins.add(`https://${host.trim().replace(/^https?:\/\//, '').replace(/\/+$/, '')}`);
    }
  }

  return origins;
}

function isSameHostOrigin(origin: string, req: Request): boolean {
  try {
    const parsedOrigin = new URL(origin);
    const forwardedHost = req.headers['x-forwarded-host'];
    const rawHost =
      (typeof forwardedHost === 'string' && forwardedHost.split(',')[0]?.trim()) ||
      req.headers.host;
    if (!rawHost) return false;
    return parsedOrigin.host.toLowerCase() === rawHost.trim().toLowerCase();
  } catch {
    return false;
  }
}

const NETWORK_DNS_ERROR_CODES = new Set([
  'ENOTFOUND',
  'ESERVFAIL',
  'EAI_AGAIN',
  'ECONNREFUSED',
  'ETIMEDOUT',
  'ETIMEOUT',
]);

const DATABASE_UNAVAILABLE_ERROR_NAMES = new Set([
  'MongoServerSelectionError',
  'MongooseServerSelectionError',
  'MongoNetworkError',
  'MongoNetworkTimeoutError',
  'MongoWaitQueueTimeoutError',
  'MongoAPIError',
  'MongoServerError',
  'MongooseError',
]);

function redactSecrets(message: string): string {
  return message.replace(/(mongodb(?:\+srv)?:\/\/[^:\s/]+:)[^@\s]+(@)/gi, '$1***$2');
}

function classifyInfrastructureError(err: Error & { code?: number | string }): {
  status: number;
  code: 'CONFIGURATION_ERROR' | 'DATABASE_UNAVAILABLE';
  clientMessage: string;
  healthMessage: string;
} | null {
  const isConfigErr =
    err instanceof ConfigError ||
    err.name === 'ConfigError' ||
    err.name === 'MongoParseError' ||
    (err.name === 'MongoServerError' && (err.code === 18 || err.code === 8000));

  if (isConfigErr) {
    return {
      status: 500,
      code: 'CONFIGURATION_ERROR',
      clientMessage: 'Server configuration is missing or invalid. Contact support.',
      healthMessage: 'Server environment configuration is invalid or missing.',
    };
  }

  const isDbUnavailable =
    err.code !== 11000 &&
    (DATABASE_UNAVAILABLE_ERROR_NAMES.has(err.name) ||
      (typeof err.code === 'string' && NETWORK_DNS_ERROR_CODES.has(err.code)));

  if (isDbUnavailable) {
    return {
      status: 503,
      code: 'DATABASE_UNAVAILABLE',
      clientMessage: 'Database connection unavailable. Please try again in a moment.',
      healthMessage: 'Database connection unavailable.',
    };
  }

  return null;
}

function logRequestError(
  req: RequestWithId,
  status: number,
  errorCategory: string,
  err: Error & { code?: number | string }
): void {
  console.error(
    JSON.stringify({
      level: 'error',
      ...(req.originalUrl.startsWith('/api/auth/register') ? { event: '[REGISTER_ERROR]' } : {}),
      requestId: req.requestId,
      method: req.method,
      path: req.originalUrl,
      status,
      errorCategory,
      errorName: err.name,
      ...(err.code !== undefined ? { errorCode: err.code } : {}),
      message: redactSecrets(err.message),
    })
  );
}

export interface CreateAppOptions {
  beforeRoutes?: RequestHandler;
  checkDatabase?: (requestId?: string) => Promise<void>;
}

export function createApp(options: CreateAppOptions = {}) {
  const app = express();
  app.set('trust proxy', 1);

  app.use((req: RequestWithId, res: Response, next: NextFunction) => {
    const incomingId = req.headers['x-request-id'];
    const requestId =
      typeof incomingId === 'string' && incomingId.trim() ? incomingId.trim() : randomUUID();
    req.requestId = requestId;
    res.setHeader('X-Request-Id', requestId);

    const start = performance.now();
    res.on('finish', () => {
      if (process.env.VITEST) return;
      const durationMs = Math.round((performance.now() - start) * 100) / 100;
      console.info(
        JSON.stringify({
          level: 'info',
          requestId,
          method: req.method,
          path: req.originalUrl,
          status: res.statusCode,
          durationMs,
        })
      );
    });
    next();
  });

  app.use(
    cors((req, callback) => {
      const currentEnv = getEnv();
      const allowedOrigins = buildAllowedOrigins();
      const allowAllInDev = !currentEnv.isProduction && currentEnv.corsOrigins.includes('*');
      const originHeader = req.headers.origin;

      const commonCorsOptions = {
        credentials: true,
        methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
        allowedHeaders: ['Content-Type', 'Authorization', 'X-Request-Id'],
        exposedHeaders: ['X-Request-Id'],
      };

      if (!originHeader || allowAllInDev) {
        callback(null, { ...commonCorsOptions, origin: true });
        return;
      }

      const normalized = originHeader.replace(/\/+$/, '');
      if (isSameHostOrigin(normalized, req as Request) || allowedOrigins.has(normalized)) {
        callback(null, { ...commonCorsOptions, origin: true });
        return;
      }

      callback(new Error(`CORS_DENIED: ${originHeader}`));
    })
  );

  app.use(express.json({ limit: '1mb' }));

  app.get('/.well-known/appspecific/com.chrome.devtools.json', (_req, res) => {
    res.status(204).end();
  });

  // Lightweight health check (succeeds even while DB warms up)
  app.get('/api/health', (_req, res) => {
    res.json({
      status: 'ok',
      service: 'hostel-bed-tracker-server',
      dbState: mongoose.connection.readyState === 1 ? 'connected' : 'disconnected',
      timestamp: new Date().toISOString(),
    });
  });

  // Database readiness check (connects, pings MongoDB, and returns 500 on config error or 503 if unavailable)
  app.get('/api/health/db', async (req: RequestWithId, res: Response) => {
    const start = performance.now();
    try {
      if (options.checkDatabase) {
        await options.checkDatabase(req.requestId);
      }
      if (mongoose.connection.readyState !== 1 || !mongoose.connection.db) {
        res.status(503).json({
          status: 'unavailable',
          db: 'disconnected',
          dbState: 'disconnected',
          error: 'Database connection unavailable.',
          code: 'DATABASE_UNAVAILABLE',
          requestId: req.requestId,
        });
        return;
      }
      await mongoose.connection.db.admin().ping();
      const latencyMs = Math.round((performance.now() - start) * 100) / 100;
      res.json({
        status: 'ok',
        db: 'connected',
        dbState: 'connected',
        ping: 'ok',
        latencyMs,
      });
    } catch (err: unknown) {
      const typedErr: Error & { code?: number | string } =
        err instanceof Error
          ? (err as Error & { code?: number | string })
          : new Error('Database check failed');
      const infra = classifyInfrastructureError(typedErr) ?? {
        status: 503,
        code: 'DATABASE_UNAVAILABLE' as const,
        clientMessage: 'Database connection unavailable. Please try again in a moment.',
        healthMessage: 'Database connection unavailable.',
      };
      logRequestError(req, infra.status, infra.code, typedErr);
      res.status(infra.status).json({
        status: infra.status === 503 ? 'unavailable' : 'error',
        db: 'disconnected',
        dbState: 'disconnected',
        error: infra.healthMessage,
        code: infra.code,
        requestId: req.requestId,
      });
    }
  });

  if (options.beforeRoutes) {
    app.use('/api', options.beforeRoutes);
  }

  app.use('/api/auth', authRouter);
  app.use('/api', buildingRouter);
  app.use('/api/floors', floorsRouter);
  app.use('/api/rooms', roomsRouter);
  app.use('/api/beds', bedsRouter);
  app.use('/api', paymentsRouter);
  app.use('/api', undoRouter);

  app.use('/api', (req: RequestWithId, res: Response) => {
    res.status(404).json({
      error: 'API route not found.',
      code: 'NOT_FOUND',
      requestId: req.requestId,
    });
  });

  const clientDist = resolveClientDist();
  if (clientDist) {
    app.use(express.static(clientDist));
    app.get('*', (req, res, next) => {
      if (req.path === '/api' || req.path.startsWith('/api/')) {
        next();
        return;
      }
      res.sendFile(path.join(clientDist, 'index.html'));
    });
  } else {
    app.get('/', (_req, res) => {
      const currentEnv = getEnv();
      res.json({
        name: 'Hostel Bed Tracker API',
        status: 'ok',
        ...(currentEnv.clientUrl ? { frontendUrl: currentEnv.clientUrl } : {}),
      });
    });
  }

  app.use(
    (
      err: Error & { code?: number | string; status?: number; type?: string },
      req: RequestWithId,
      res: Response,
      _next: NextFunction
    ) => {
      let status = 500;
      let errorCategory = 'INTERNAL_ERROR';
      let clientMessage = 'Something went wrong on our side. Please try again.';

      if (err instanceof HttpError) {
        status = err.status;
        errorCategory = err.code;
        clientMessage = err.message;
      } else if (err instanceof SyntaxError && 'body' in err) {
        status = 400;
        errorCategory = 'INVALID_JSON';
        clientMessage = 'Invalid request body format.';
      } else if (err.type === 'entity.too.large') {
        status = 413;
        errorCategory = 'PAYLOAD_TOO_LARGE';
        clientMessage = 'Request body is too large.';
      } else if (err.message?.startsWith('CORS_DENIED:')) {
        status = 403;
        errorCategory = 'CORS_DENIED';
        clientMessage = 'Request origin is not allowed.';
      } else if (err.code === 11000) {
        status = 409;
        errorCategory = 'DUPLICATE_KEY';
        clientMessage = 'A record with these details already exists.';
      } else if (err.name === 'ValidationError' || err.name === 'CastError') {
        status = 400;
        errorCategory = 'VALIDATION_ERROR';
        clientMessage = 'Invalid input data. Please check your details.';
      } else if (err.name === 'JsonWebTokenError' || err.name === 'TokenExpiredError') {
        status = 401;
        errorCategory = 'AUTH_INVALID';
        clientMessage = 'Your session expired. Please sign in again.';
      } else {
        const infra = classifyInfrastructureError(err);
        if (infra) {
          status = infra.status;
          errorCategory = infra.code;
          clientMessage = infra.clientMessage;
        }
      }

      logRequestError(req, status, errorCategory, err);

      res.status(status).json({
        error: clientMessage,
        code: errorCategory,
        requestId: req.requestId,
      });
    }
  );

  return app;
}
