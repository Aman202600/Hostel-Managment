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

export interface CreateAppOptions {
  beforeRoutes?: RequestHandler;
  checkDatabase?: () => Promise<void>;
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

  // Database connectivity check (returns 500 on missing config, 503 if MongoDB is unreachable)
  app.get('/api/health/db', async (req: RequestWithId, res: Response) => {
    try {
      if (options.checkDatabase) {
        await options.checkDatabase();
      }
      if (mongoose.connection.readyState !== 1) {
        res.status(503).json({
          status: 'error',
          db: 'disconnected',
          error: 'Database connection unavailable.',
          code: 'DATABASE_UNAVAILABLE',
          requestId: req.requestId,
        });
        return;
      }
      res.json({ status: 'ok', db: 'connected' });
    } catch (err) {
      const isConfigErr = err instanceof ConfigError || (err instanceof Error && err.name === 'ConfigError');
      const status = isConfigErr ? 500 : 503;
      const errorCategory = isConfigErr ? 'CONFIGURATION_ERROR' : 'DATABASE_UNAVAILABLE';
      console.error(
        JSON.stringify({
          level: 'error',
          requestId: req.requestId,
          method: req.method,
          path: req.originalUrl,
          status,
          errorCategory,
          message: err instanceof Error ? err.message : 'Database check failed',
        })
      );
      res.status(status).json({
        status: 'error',
        db: 'disconnected',
        error: isConfigErr
          ? 'Server environment configuration is invalid or missing.'
          : 'Database connection unavailable.',
        code: errorCategory,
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
      } else if (err instanceof ConfigError || err.name === 'ConfigError') {
        status = 500;
        errorCategory = 'CONFIGURATION_ERROR';
        clientMessage = 'Server configuration is missing or invalid. Contact support.';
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
      } else if (
        err.name === 'MongoServerSelectionError' ||
        err.name === 'MongooseServerSelectionError' ||
        err.name === 'MongoNetworkError' ||
        err.name === 'MongoNetworkTimeoutError' ||
        err.name === 'MongoWaitQueueTimeoutError' ||
        err.name === 'MongoAPIError' ||
        err.name === 'MongooseError'
      ) {
        status = 503;
        errorCategory = 'DATABASE_UNAVAILABLE';
        clientMessage = 'Database connection unavailable. Please try again in a moment.';
      }

      console.error(
        JSON.stringify({
          level: 'error',
          requestId: req.requestId,
          method: req.method,
          path: req.originalUrl,
          status,
          errorCategory,
          message: err.message,
        })
      );

      res.status(status).json({
        error: clientMessage,
        code: errorCategory,
        requestId: req.requestId,
      });
    }
  );

  return app;
}
