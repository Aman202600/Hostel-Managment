import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';

export interface AuthWarden {
  id: string;
  username: string;
  name: string;
  role: 'warden';
}

export interface AuthenticatedRequest extends Request {
  warden?: AuthWarden;
}

export function assertJwtConfig(): string {
  const secret = (process.env.JWT_SECRET ?? '').trim() || env.jwtSecret;
  if (!secret) {
    const err = new Error('JWT_SECRET environment variable is missing.');
    err.name = 'ConfigError';
    throw err;
  }
  return secret;
}

export function signWardenToken(warden: AuthWarden): string {
  const secret = assertJwtConfig();
  return jwt.sign(warden, secret, { expiresIn: '30d' });
}

export function requireWarden(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Please sign in to continue.' });
    return;
  }

  const token = header.slice('Bearer '.length).trim();
  try {
    const secret = assertJwtConfig();
    const decoded = jwt.verify(token, secret) as AuthWarden;
    if (decoded.role !== 'warden') {
      res.status(403).json({ error: 'Only wardens can access this.' });
      return;
    }
    req.warden = decoded;
    next();
  } catch (err) {
    if (err instanceof Error && err.name === 'ConfigError') {
      next(err);
      return;
    }
    res.status(401).json({ error: 'Your session expired. Please sign in again.' });
  }
}
