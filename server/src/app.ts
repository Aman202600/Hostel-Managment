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
      allowedHeaders: ['Content-Type', 'Authorization'],
    })
  );
  app.use(express.json());

  app.get('/.well-known/appspecific/com.chrome.devtools.json', (_req, res) => {
    res.status(204).end();
  });

  // Lightweight process health check (does not fail if DB is still warming up)
  app.get('/api/health', (_req, res) => {
    res.json({
      status: 'ok',
      service: 'hostel-bed-tracker-server',
      dbState: mongoose.connection.readyState === 1 ? 'connected' : 'disconnected',
      timestamp: new Date().toISOString(),
    });
  });

  // Database connectivity check (returns 503 if MongoDB is unreachable)
  app.get('/api/health/db', async (_req, res) => {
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
      console.error('[Health DB Error]', err instanceof Error ? err.message : err);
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

  app.use((err: Error & { code?: number; status?: number }, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof SyntaxError && 'body' in err) {
      res.status(400).json({ error: 'Invalid request body format.' });
      return;
    }
    if (err.message?.startsWith('CORS_DENIED:')) {
      res.status(403).json({ error: 'Request origin is not allowed.' });
      return;
    }
    if (err.code === 11000) {
      res.status(409).json({ error: 'A record with these details already exists.' });
      return;
    }
    if (err.name === 'ValidationError' || err.name === 'CastError') {
      res.status(400).json({ error: 'Invalid input data. Please check your details.' });
      return;
    }
    if (
      err.name === 'MongoServerSelectionError' ||
      err.name === 'MongooseServerSelectionError' ||
      err.name === 'MongoNetworkError'
    ) {
      console.error('[MongoDB Error]', err.message);
      res.status(503).json({
        error: 'Database connection unavailable. Please try again in a moment.',
      });
      return;
    }

    console.error('[API Error]', err.name, err.message);
    res.status(500).json({ error: 'Something went wrong on our side. Please try again.' });
  });

  return app;
}
