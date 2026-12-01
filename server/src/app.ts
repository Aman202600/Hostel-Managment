import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express, { Request, RequestHandler, Response, NextFunction } from 'express';
import cors from 'cors';
import mongoose from 'mongoose';
import { env } from './config/env.js';
import { authRouter } from './routes/auth.js';
import { buildingRouter } from './routes/building.js';
import { floorsRouter } from './routes/floors.js';
import { roomsRouter } from './routes/rooms.js';
import { bedsRouter } from './routes/beds.js';
import { paymentsRouter } from './routes/payments.js';
import { undoRouter } from './routes/undo.js';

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
  const origins = new Set<string>([
    'http://localhost:5173',
    'http://127.0.0.1:5173',
    'http://localhost:4000',
    'http://127.0.0.1:4000',
    ...env.corsOrigins,
  ]);

  for (const host of [
    process.env.VERCEL_URL,
    process.env.VERCEL_BRANCH_URL,
    process.env.VERCEL_PROJECT_PRODUCTION_URL,
  ]) {
    if (host) {
      origins.add(`https://${host.replace(/^https?:\/\//, '').replace(/\/+$/, '')}`);
    }
  }

  return origins;
}

export interface CreateAppOptions {
  beforeRoutes?: RequestHandler;
  checkDatabase?: () => Promise<void>;
}

export function createApp(options: CreateAppOptions = {}) {
  const app = express();
  const allowedOrigins = buildAllowedOrigins();
  const allowAll = env.corsOrigins.includes('*');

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
    cors({
      origin(origin, callback) {
        if (!origin || allowAll) {
          callback(null, true);
          return;
        }
        const normalized = origin.replace(/\/+$/, '');
        if (allowedOrigins.has(normalized)) {
          callback(null, true);
          return;
        }
        callback(new Error(`CORS_DENIED: ${origin}`));
      },
      credentials: true,
      methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'Authorization', 'X-Request-Id'],
    })
  );
  app.use(express.json());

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

  // Database connectivity check (returns 503 if MongoDB is unreachable)
  app.get('/api/health/db', async (req: RequestWithId, res: Response) => {
    try {
      if (options.checkDatabase) {
        await options.checkDatabase();
      }
      if (mongoose.connection.readyState !== 1) {
        res.status(503).json({ status: 'error', db: 'disconnected' });
        return;
      }
      res.json({ status: 'ok', db: 'connected' });
    } catch (err) {
      console.error(
        JSON.stringify({
          level: 'error',
          requestId: req.requestId,
          method: req.method,
          path: req.originalUrl,
          status: 503,
          errorCategory: 'DATABASE_UNAVAILABLE',
          message: err instanceof Error ? err.message : 'Database check failed',
        })
      );
      res.status(503).json({
        status: 'error',
        db: 'disconnected',
        error: 'Database connection unavailable.',
      });
    }
  });

  if (options.beforeRoutes) {
    app.use(options.beforeRoutes);
  }

  app.use('/api/auth', authRouter);
  app.use('/api', buildingRouter);
  app.use('/api/floors', floorsRouter);
  app.use('/api/rooms', roomsRouter);
  app.use('/api/beds', bedsRouter);
  app.use('/api', paymentsRouter);
  app.use('/api', undoRouter);

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API route not found.' });
  });

  const clientDist = resolveClientDist();
  if (clientDist) {
    app.use(express.static(clientDist));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(clientDist, 'index.html'));
    });
  } else {
    app.get('/', (_req, res) => {
      res.json({
        name: 'Hostel Bed Tracker API',
        status: 'ok',
        ...(env.clientUrl ? { frontendUrl: env.clientUrl } : {}),
      });
    });
  }

  app.use(
    (
      err: Error & { code?: number; status?: number },
      req: RequestWithId,
      res: Response,
      _next: NextFunction
    ) => {
      let status = 500;
      let errorCategory = 'INTERNAL_ERROR';
      let clientMessage = 'Something went wrong on our side. Please try again.';

      if (err instanceof SyntaxError && 'body' in err) {
        status = 400;
        errorCategory = 'INVALID_JSON';
        clientMessage = 'Invalid request body format.';
      } else if (err.message?.startsWith('CORS_DENIED:')) {
        status = 403;
        errorCategory = 'CORS_DENIED';
        clientMessage = 'Request origin is not allowed.';
      } else if (err.name === 'ConfigError') {
        status = 500;
        errorCategory = 'CONFIGURATION_ERROR';
        clientMessage = 'Server authentication is not configured. Contact support.';
      } else if (err.code === 11000) {
        status = 409;
        errorCategory = 'DUPLICATE_KEY';
        clientMessage = 'A record with these details already exists.';
      } else if (err.name === 'ValidationError' || err.name === 'CastError') {
        status = 400;
        errorCategory = 'VALIDATION_ERROR';
        clientMessage = 'Invalid input data. Please check your details.';
      } else if (
        err.name === 'MongoServerSelectionError' ||
        err.name === 'MongooseServerSelectionError' ||
        err.name === 'MongoNetworkError' ||
        err.name === 'MongoAPIError'
      ) {
        status = 503;
        errorCategory = 'DATABASE_ERROR';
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
          stack: err.stack,
        })
      );

      res.status(status).json({ error: clientMessage });
    }
  );

  return app;
}
