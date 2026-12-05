import mongoose from 'mongoose';
import { Router, Request } from 'express';
import bcrypt from 'bcryptjs';
import { Warden } from '../models/Warden.js';
import { getEnv } from '../config/env.js';
import {
  assertJwtConfig,
  AuthenticatedRequest,
  requireWarden,
  signWardenToken,
} from '../middleware/auth.js';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { createRateLimiter } from '../middleware/rateLimit.js';

export const authRouter = Router();

const authRateLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  max: 20,
  keyPrefix: 'auth',
  message: 'Too many authentication attempts. Please wait a minute and try again.',
});

const USERNAME_REGEX = /^[a-z0-9._-]{3,64}$/;

function logRegisterStage(
  event: string,
  req: Request & { requestId?: string },
  extra?: Record<string, unknown>
): void {
  if (process.env.VITEST) return;
  console.info(
    JSON.stringify({
      level: 'info',
      event,
      timestamp: new Date().toISOString(),
      requestId: req.requestId,
      ...extra,
    })
  );
}

/**
 * Seeds a disposable demo warden only when explicitly enabled in non-production
 * or test environments. Never creates default credentials in production.
 */
export async function ensureDefaultWarden(): Promise<void> {
  const currentEnv = getEnv();
  if (currentEnv.isProduction || !currentEnv.allowDemoSeed) {
    return;
  }

  const count = await Warden.countDocuments({});
  if (count === 0) {
    const passwordHash = await bcrypt.hash('warden123', 10);
    try {
      await Warden.create({
        username: 'warden',
        name: 'Head Warden',
        passwordHash,
        role: 'warden',
        tenantScoped: true,
      });
    } catch (err: unknown) {
      if ((err as { code?: number })?.code !== 11000) {
        throw err;
      }
    }
  }
}

authRouter.post(
  '/login',
  authRateLimiter,
  asyncHandler(async (req, res) => {
    const username = String(req.body?.username ?? '').trim().toLowerCase();
    const password = String(req.body?.password ?? '');

    if (!username || !password) {
      res.status(400).json({ error: 'Enter your username and password.' });
      return;
    }

    assertJwtConfig();

    const warden = await Warden.findOne({ username });
    if (!warden) {
      res.status(401).json({ error: 'Wrong username or password. Try again.' });
      return;
    }

    const valid = await bcrypt.compare(password, warden.passwordHash);
    if (!valid) {
      res.status(401).json({ error: 'Wrong username or password. Try again.' });
      return;
    }

    const payload = {
      id: warden._id.toString(),
      username: warden.username,
      name: warden.name,
      role: warden.role,
    };
    const token = signWardenToken(payload);

    res.json({ token, warden: payload });
  })
);

authRouter.post(
  '/register',
  authRateLimiter,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    logRegisterStage('[REGISTER_REQUEST_RECEIVED]', req);

    const username = String(req.body?.username ?? '').trim().toLowerCase();
    const name = String(req.body?.name ?? '').trim();
    const password = String(req.body?.password ?? '');

    if (!name || name.length > 100) {
      res.status(400).json({ error: 'Enter the warden name (1 to 100 characters).' });
      return;
    }
    if (!username || username.length < 3 || username.length > 64) {
      res.status(400).json({ error: 'Username must be between 3 and 64 characters.' });
      return;
    }
    if (!USERNAME_REGEX.test(username)) {
      res.status(400).json({
        error: 'Username may only use letters, numbers, dots, underscores, and hyphens.',
      });
      return;
    }
    if (!password || password.length < 6 || password.length > 128) {
      res.status(400).json({ error: 'Password must be between 6 and 128 characters.' });
      return;
    }

    logRegisterStage('[REGISTER_VALIDATION_COMPLETE]', req, { username });

    // Verify JWT configuration before inserting into MongoDB to avoid orphan accounts
    assertJwtConfig();

    logRegisterStage('[REGISTER_DB_CONNECTION_READY]', req, {
      readyState: mongoose.connection.readyState,
    });

    const existing = await Warden.findOne({ username });
    if (existing) {
      res.status(409).json({ error: 'This username is already taken. Pick another.' });
      return;
    }

    logRegisterStage('[REGISTER_DUPLICATE_CHECK_COMPLETE]', req, { username });

    const passwordHash = await bcrypt.hash(password, 10);
    logRegisterStage('[REGISTER_PASSWORD_HASH_COMPLETE]', req, { username });

    let warden;
    try {
      warden = await Warden.create({
        username,
        name,
        passwordHash,
        role: 'warden',
        tenantScoped: true,
      });
    } catch (err: unknown) {
      if ((err as { code?: number })?.code === 11000) {
        res.status(409).json({ error: 'This username is already taken. Pick another.' });
        return;
      }
      logRegisterStage('[REGISTER_ERROR]', req, {
        stage: 'user_create',
        errorName: err instanceof Error ? err.name : 'Error',
      });
      throw err;
    }

    logRegisterStage('[REGISTER_USER_CREATED]', req, {
      wardenId: warden._id.toString(),
      username,
    });

    try {
      const payload = {
        id: warden._id.toString(),
        username: warden.username,
        name: warden.name,
        role: warden.role,
      };
      const token = signWardenToken(payload);
      logRegisterStage('[REGISTER_JWT_CREATED]', req, { wardenId: payload.id });
      res.status(201).json({ token, warden: payload });
      logRegisterStage('[REGISTER_SUCCESS]', req, { wardenId: payload.id });
    } catch (err) {
      logRegisterStage('[REGISTER_ERROR]', req, {
        stage: 'jwt_sign',
        errorName: err instanceof Error ? err.name : 'Error',
      });
      await Warden.deleteOne({ _id: warden._id }).catch(() => undefined);
      throw err;
    }
  })
);

authRouter.get('/me', asyncHandler(requireWarden), (req: AuthenticatedRequest, res) => {
  res.json({ warden: req.warden });
});
