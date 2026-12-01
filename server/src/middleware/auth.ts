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

export function signWardenToken(warden: AuthWarden): string {
  return jwt.sign(warden, env.jwtSecret, { expiresIn: '30d' });
}

export function requireWarden(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Please sign in to continue.' });
    return;
  }

  const token = header.slice('Bearer '.length).trim();
  try {
    const decoded = jwt.verify(token, env.jwtSecret) as AuthWarden;
    if (decoded.role !== 'warden') {
      res.status(403).json({ error: 'Only wardens can access this.' });
      return;
    }
    req.warden = decoded;
    next();
  } catch {
    res.status(401).json({ error: 'Your session expired. Please sign in again.' });
  }
}
