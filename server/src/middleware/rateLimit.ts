import { NextFunction, Request, Response } from 'express';

interface RateLimitOptions {
  windowMs: number;
  max: number;
  keyPrefix: string;
  message: string;
}

interface Bucket {
  count: number;
  resetAt: number;
}

function getClientIp(req: Request): string {
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.trim()) {
    return forwarded.split(',')[0].trim();
  }
  return req.ip || req.socket.remoteAddress || 'unknown';
}

export function createRateLimiter(options: RateLimitOptions) {
  const buckets = new Map<string, Bucket>();

  return (req: Request, res: Response, next: NextFunction): void => {
    if (process.env.VITEST && req.headers['x-test-rate-limit'] !== 'true') {
      next();
      return;
    }

    const now = Date.now();
    if (buckets.size > 1000) {
      for (const [k, b] of buckets.entries()) {
        if (b.resetAt <= now) {
          buckets.delete(k);
        }
      }
    }

    const key = `${options.keyPrefix}:${getClientIp(req)}`;
    const existing = buckets.get(key);

    if (!existing || existing.resetAt <= now) {
      buckets.set(key, { count: 1, resetAt: now + options.windowMs });
      next();
      return;
    }

    existing.count += 1;
    if (existing.count > options.max) {
      const retryAfterSeconds = Math.max(1, Math.ceil((existing.resetAt - now) / 1000));
      res.setHeader('Retry-After', String(retryAfterSeconds));
      const reqWithId = req as Request & { requestId?: string };
      res.status(429).json({
        error: options.message,
        code: 'RATE_LIMITED',
        ...(reqWithId.requestId ? { requestId: reqWithId.requestId } : {}),
      });
      return;
    }

    next();
  };
}
