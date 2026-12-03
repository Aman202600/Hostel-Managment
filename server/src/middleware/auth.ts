import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import { assertJwtConfigValue, ConfigError } from '../config/env.js';
import { Warden } from '../models/Warden.js';

export interface AuthWarden {
  id: string;
  username: string;
  name: string;
  role: 'warden';
}

export interface AuthenticatedRequest extends Request {
  warden?: AuthWarden;
  requestId?: string;
}

export function assertJwtConfig(): string {
  return assertJwtConfigValue();
}

export function signWardenToken(warden: AuthWarden): string {
  const secret = assertJwtConfig();
  return jwt.sign(warden, secret, { algorithm: 'HS256', expiresIn: '30d' });
}

export async function requireWarden(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    res.status(401).json({
      error: 'Please sign in to continue.',
      code: 'AUTH_REQUIRED',
      ...(req.requestId ? { requestId: req.requestId } : {}),
    });
    return;
  }

  const token = header.slice('Bearer '.length).trim();
  if (!token) {
    res.status(401).json({
      error: 'Please sign in to continue.',
      code: 'AUTH_REQUIRED',
      ...(req.requestId ? { requestId: req.requestId } : {}),
    });
    return;
  }

  let decoded: AuthWarden;
  try {
    const secret = assertJwtConfig();
    decoded = jwt.verify(token, secret, { algorithms: ['HS256'] }) as AuthWarden;
  } catch (err) {
    if (err instanceof ConfigError || (err instanceof Error && err.name === 'ConfigError')) {
      next(err);
      return;
    }
    res.status(401).json({
      error: 'Your session expired. Please sign in again.',
      code: 'AUTH_INVALID',
      ...(req.requestId ? { requestId: req.requestId } : {}),
    });
    return;
  }

  if (
    !decoded ||
    typeof decoded.id !== 'string' ||
    !mongoose.isValidObjectId(decoded.id) ||
    decoded.role !== 'warden'
  ) {
    res.status(403).json({
      error: 'Only wardens can access this.',
      code: 'FORBIDDEN',
      ...(req.requestId ? { requestId: req.requestId } : {}),
    });
    return;
  }

  try {
    const warden = await Warden.findById(decoded.id).select('_id username name role').lean();
    if (!warden || warden.role !== 'warden') {
      res.status(401).json({
        error: 'Your session is no longer valid. Please sign in again.',
        code: 'AUTH_INVALID',
        ...(req.requestId ? { requestId: req.requestId } : {}),
      });
      return;
    }

    req.warden = {
      id: warden._id.toString(),
      username: warden.username,
      name: warden.name,
      role: warden.role,
    };
    next();
  } catch (err) {
    // Forward database errors so global handler returns 503 instead of logging the user out with 401.
    next(err);
  }
}
