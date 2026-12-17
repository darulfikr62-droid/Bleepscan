/** Per-client token-bucket rate limiting (PRD §8.2, §11). */
import type { Request, Response, NextFunction } from 'express';
import { config } from '../config.js';

interface Bucket {
  tokens: number;
  last: number;
}

export function rateLimit(perMinute = config.api.rateLimitPerMin) {
  const refillPerMs = perMinute / 60_000;
  const buckets = new Map<string, Bucket>();
  let lastSweep = Date.now();

  return function limiter(req: Request, res: Response, next: NextFunction): void {
    const now = Date.now();

    // Periodic sweep so the map cannot grow unbounded.
    if (now - lastSweep > 60_000) {
      for (const [key, b] of buckets) {
        if (now - b.last > 10 * 60_000) buckets.delete(key);
      }
      lastSweep = now;
    }

    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    let bucket = buckets.get(ip);
    if (!bucket) {
      bucket = { tokens: perMinute, last: now };
      buckets.set(ip, bucket);
    }
    bucket.tokens = Math.min(perMinute, bucket.tokens + (now - bucket.last) * refillPerMs);
    bucket.last = now;

    if (bucket.tokens < 1) {
      const retryAfter = Math.ceil((1 - bucket.tokens) / refillPerMs / 1000);
      res.setHeader('Retry-After', String(Math.max(retryAfter, 1)));
      res.status(429).json({
        error: { code: 'rate_limited', message: 'Too many requests. Retry with backoff.' },
      });
      return;
    }
    bucket.tokens -= 1;
    next();
  };
}
