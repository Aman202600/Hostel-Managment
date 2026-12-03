import { Router } from 'express';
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
  asyncHandler(async (req, res) => {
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

    // Verify JWT configuration before inserting into MongoDB to avoid orphan accounts
    assertJwtConfig();

    const existing = await Warden.findOne({ username });
    if (existing) {
      res.status(409).json({ error: 'This username is already taken. Pick another.' });
      return;
    }

    const passwordHash = await bcrypt.hash(password, 10);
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
      throw err;
    }

    try {
      const payload = {
        id: warden._id.toString(),
        username: warden.username,
        name: warden.name,
        role: warden.role,
      };
      const token = signWardenToken(payload);
      res.status(201).json({ token, warden: payload });
    } catch (err) {
      await Warden.deleteOne({ _id: warden._id }).catch(() => undefined);
      throw err;
    }
  })
);

authRouter.get('/me', asyncHandler(requireWarden), (req: AuthenticatedRequest, res) => {
  res.json({ warden: req.warden });
});
