import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';

vi.hoisted(() => {
  process.env.NODE_ENV = 'test';
  process.env.MONGODB_TEST_URI = 'mongodb://127.0.0.1:27017/parrotcards_ratelimiter_test';
});

import { app } from '../src/app';
import { connectDB, disconnectDB } from '../src/config/database';
import { createRateLimiter } from '../src/middleware/rateLimiter';

describe('tiered rate limiting', () => {
  beforeAll(async () => {
    await connectDB();
  }, 45000);

  afterAll(async () => {
    await disconnectDB();
  });

  it('returns standard 429 headers and JSON error payload when limit is exceeded', async () => {
    const testApp = express();
    testApp.use(
      '/limited',
      createRateLimiter({
        max: 2,
        windowMs: 60_000,
        message: 'Custom limiter reached.',
      }),
      (_req, res) => {
        res.json({ ok: true });
      },
    );

    const first = await request(testApp).get('/limited');
    expect(first.status).toBe(200);
    expect(first.headers['ratelimit-limit']).toBe('2');
    expect(first.headers['ratelimit-remaining']).toBe('1');

    const second = await request(testApp).get('/limited');
    expect(second.status).toBe(200);
    expect(second.headers['ratelimit-remaining']).toBe('0');

    const blocked = await request(testApp).get('/limited');
    expect(blocked.status).toBe(429);
    expect(blocked.headers['retry-after']).toBeDefined();
    expect(blocked.body).toMatchObject({
      success: false,
      message: 'Custom limiter reached.',
    });
    expect(blocked.body.retryAfterSeconds).toBeGreaterThan(0);
  });

  it('enforces endpoint-specific rate limits across auth, contact, payments, and skips health/webhooks', async () => {
    const health = await request(app).get('/api/v1/health');
    expect(health.status).toBe(200);
    expect(health.headers['ratelimit-limit']).toBeUndefined();

    const webhook = await request(app).post('/api/webhooks/razorpay').send({});
    expect(webhook.headers['ratelimit-limit']).toBeUndefined();

    const verifyReset = await request(app).post('/api/v1/auth/verify-reset-token').send({});
    expect(verifyReset.headers['ratelimit-limit']).toBe('20');

    const adminPassword = await request(app).post('/api/v1/admin/change-password').send({});
    expect(adminPassword.status).toBe(401);
    expect(adminPassword.headers['ratelimit-limit']).toBe('20');

    const contact = await request(app).post('/api/v1/contact').send({});
    expect(contact.headers['ratelimit-limit']).toBe('10');

    const payment = await request(app).post('/api/v1/payments/create-order').send({});
    expect(payment.status).toBe(401);
    expect(payment.headers['ratelimit-limit']).toBe('25');

    const interpretation = await request(app).post('/api/v1/interpretations/cards/ace_of_spades/interpretation').send({});
    expect(interpretation.headers['ratelimit-limit']).toBe('90');

    const locationSearch = await request(app).get('/api/v1/locations/search?q=Udaipur');
    expect(locationSearch.headers['ratelimit-limit']).toBe('80');

    const listeningUpdate = await request(app).put('/api/v1/daily-resonance/recordings/test/listening').send({});
    expect(listeningUpdate.status).toBe(401);
    expect(listeningUpdate.headers['ratelimit-limit']).toBe('180');
  });
});
