import fs from 'node:fs';
import path from 'node:path';
import express, { Request, RequestHandler, Response, NextFunction } from 'express';
import cors from 'cors';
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

export interface CreateAppOptions {
  beforeRoutes?: RequestHandler;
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
        callback(new Error(`Origin ${origin} is not allowed by CORS`));
      },
      credentials: true,
      methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'Authorization'],
    })
  );
  app.use(express.json());

  if (options.beforeRoutes) {
    app.use(options.beforeRoutes);
  }

  app.get('/.well-known/appspecific/com.chrome.devtools.json', (_req, res) => {
    res.status(204).end();
  });

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok' });
  });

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

  app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
    console.error('[API Error]', err);
    res.status(500).json({ error: 'Something went wrong on our side. Please try again.' });
  });

  return app;
}
