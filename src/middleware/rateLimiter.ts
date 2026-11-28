import rateLimit, { Options, RateLimitRequestHandler } from 'express-rate-limit';
import { Request, Response } from 'express';

const FIFTEEN_MINUTES_MS = 15 * 60 * 1000;

interface LimiterConfig {
  max: number;
  message: string;
  windowMs?: number;
  skip?: Options['skip'];
}

export const createRateLimiter = ({
  max,
  message,
  windowMs = FIFTEEN_MINUTES_MS,
  skip,
}: LimiterConfig): RateLimitRequestHandler =>
  rateLimit({
    windowMs,
    max,
    standardHeaders: true,
    legacyHeaders: false,
    skip,
    handler: (_req: Request, res: Response, _next, options) => {
      const retryHeader = res.getHeader('Retry-After');
      const parsedRetry =
        typeof retryHeader === 'string' || typeof retryHeader === 'number'
          ? Number(retryHeader)
          : NaN;
      const retryAfterSeconds =
        Number.isFinite(parsedRetry) && parsedRetry > 0
          ? Math.ceil(parsedRetry)
          : Math.ceil(options.windowMs / 1000);

      res.status(options.statusCode).json({
        success: false,
        message,
        retryAfterSeconds,
      });
    },
  });

const shouldSkipGlobalApiLimit = (req: Request): boolean => {
  const path = `${req.baseUrl}${req.path}`;
  return (
    path === '/api/health' ||
    path === '/api/v1/health' ||
    path.startsWith('/api/webhooks/') ||
    path === '/api/v1/payments/webhook'
  );
};

// Baseline protection across /api (skips uptime health checks and verified payment webhooks)
export const apiRateLimiter = createRateLimiter({
  max: 300,
  message: 'Too many requests from this IP. Please wait a moment and try again.',
  skip: shouldSkipGlobalApiLimit,
});

// Strict protection for authentication, password reset, and credential changes
export const authRateLimiter = createRateLimiter({
  max: 20,
  message: 'Too many authentication attempts. Please wait 15 minutes before trying again.',
});

// Strict protection against contact/support form spam
export const contactRateLimiter = createRateLimiter({
  max: 10,
  message: 'Too many messages sent in a short time. Please wait 15 minutes before trying again.',
});

// Protection for payment order creation and verification endpoints
export const paymentRateLimiter = createRateLimiter({
  max: 25,
  message: 'Too many payment requests. Please wait a moment before trying again.',
});

// Protection for expensive Gemini AI and Jyotish/astronomical calculations
export const aiComputeRateLimiter = createRateLimiter({
  max: 90,
  message: 'Too many cosmic generation requests. Please wait a few minutes before continuing.',
});

// Protection for external geocoding/location search quota
export const searchRateLimiter = createRateLimiter({
  max: 80,
  message: 'Too many birthplace searches. Please pause briefly and try again.',
});

// Protection for frequent media write actions (listening progress sync & uploads)
export const mediaWriteRateLimiter = createRateLimiter({
  max: 180,
  message: 'Too many media updates. Please wait a moment and try again.',
});
