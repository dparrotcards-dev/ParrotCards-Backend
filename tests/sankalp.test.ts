import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import jwt from 'jsonwebtoken';

vi.hoisted(() => {
  process.env.NODE_ENV = 'test';
  process.env.MONGODB_TEST_URI = 'mongodb://127.0.0.1:27017/parrotcards_sankalp_test';
});

import { app } from '../src/app';
import { connectDB, disconnectDB } from '../src/config/database';
import { SankalpRegistration } from '../src/models/SankalpRegistration';
import { PAYMENT_PRICES, RazorpayService } from '../src/integrations/payments/RazorpayService';
import { ENV } from '../src/config/env';
import { emailService } from '../src/services/emailService';

describe('Sankalp ₹1 registration & Razorpay verification API', () => {
  const adminToken = jwt.sign(
    { id: 'sankalp-admin-test', email: 'admin@example.test', role: 'admin' },
    ENV.JWT_SECRET,
  );
  const userToken = jwt.sign(
    { id: '660000000000000000000099', email: 'user@example.test', role: 'user' },
    ENV.JWT_SECRET,
  );

  beforeAll(async () => {
    await connectDB();
    await SankalpRegistration.deleteMany({});
  }, 45000);

  afterAll(async () => {
    await SankalpRegistration.deleteMany({});
    await disconnectDB();
  });

  it('requires verified ₹1 payment before accepting the recording', async () => {
    const createOrderSpy = vi
      .spyOn(RazorpayService.prototype, 'createOrder')
      .mockResolvedValue({
        id: 'order_sim_sankalp_100paise',
        amount: PAYMENT_PRICES.SANKALP_OFFERING,
        currency: 'INR',
      });

    const audioSample = Buffer.from('WEBM_MOCK_AUDIO_BYTES');
    const createRes = await request(app)
      .post('/api/v1/sankalp/create-order')
      .set('Authorization', `Bearer ${userToken}`)
      .send({
        fullName: 'अमित शर्मा',
        fatherName: 'राजेश शर्मा',
        gender: 'पुरुष',
        gotra: 'भारद्वाज',
        country: 'भारत',
        state: 'राजस्थान',
        city: 'उदयपुर',
        amount: 0, // Attempted client tamper must be ignored!
      });

    expect(createRes.status).toBe(201);
    expect(createRes.body.success).toBe(true);
    expect(createRes.body.data.amount).toBe(100);
    expect(createRes.body.data.amountRupees).toBe(1);
    expect(createRes.body.data.razorpayOrderId).toBe('order_sim_sankalp_100paise');

    expect(createOrderSpy).toHaveBeenCalledWith(
      expect.stringMatching(/^snk_/),
      'SANKALP_OFFERING',
      expect.objectContaining({
        purpose: 'Nitya Sadhana Sankalp',
        fullName: 'अमित शर्मा',
        city: 'उदयपुर',
        state: 'राजस्थान',
      }),
      100,
    );

    const { sankalpId, razorpayOrderId } = createRes.body.data;
    const storedDoc = await SankalpRegistration.findById(sankalpId).select('+audioData');
    expect(storedDoc?.amountPaise).toBe(100);
    expect(storedDoc?.audioMimeType).toBeUndefined();
    expect(storedDoc?.audioData).toBeUndefined();

    const unpaidRecording = await request(app)
      .post('/api/v1/sankalp/recording')
      .set('Authorization', `Bearer ${userToken}`)
      .field('sankalpId', sankalpId)
      .field('durationSeconds', '18')
      .attach('audio', audioSample, {
        filename: 'sankalp_mantra.webm',
        contentType: 'audio/webm;codecs=opus',
      });
    expect(unpaidRecording.status).toBe(403);

    // Invalid signature must fail cleanly
    const badVerify = await request(app)
      .post('/api/v1/sankalp/verify')
      .set('Authorization', `Bearer ${userToken}`)
      .send({
        sankalpId,
        razorpayOrderId,
        razorpayPaymentId: 'pay_sim_123',
        razorpaySignature: 'tampered_sig',
      });
    expect(badVerify.status).toBe(400);

    // Valid test signature succeeds and persists PAID status
    const okVerify = await request(app)
      .post('/api/v1/sankalp/verify')
      .set('Authorization', `Bearer ${userToken}`)
      .send({
        sankalpId,
        razorpayOrderId,
        razorpayPaymentId: 'pay_sim_123',
        razorpaySignature: 'simulated_valid_sig',
      });
    expect(okVerify.status).toBe(200);
    expect(okVerify.body.success).toBe(true);
    expect(okVerify.body.data.amountRupees).toBe(1);
    expect(okVerify.body.data.razorpayPaymentId).toBe('pay_sim_123');

    const adminEmailSpy = vi
      .spyOn(emailService, 'sendSankalpCompletionNotificationToAdmin')
      .mockResolvedValue({ success: true, messageId: 'test-sankalp-email' });
    const submittedRecording = await request(app)
      .post('/api/v1/sankalp/recording')
      .set('Authorization', `Bearer ${userToken}`)
      .field('sankalpId', sankalpId)
      .field('durationSeconds', '18')
      .attach('audio', audioSample, {
        filename: 'sankalp_mantra.webm',
        contentType: 'audio/webm;codecs=opus',
      });
    expect(submittedRecording.status).toBe(200);
    const repeatRecordingSubmission = await request(app)
      .post('/api/v1/sankalp/recording')
      .set('Authorization', `Bearer ${userToken}`)
      .field('sankalpId', sankalpId)
      .field('durationSeconds', '18')
      .attach('audio', audioSample, {
        filename: 'sankalp_mantra.webm',
        contentType: 'audio/webm;codecs=opus',
      });
    expect(repeatRecordingSubmission.status).toBe(200);
    expect(adminEmailSpy).toHaveBeenCalledTimes(1);
    expect(adminEmailSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        orderId: expect.any(String),
        paymentId: 'pay_sim_123',
        amountRupees: 1,
        fullName: 'अमित शर्मा',
      }),
    );
    adminEmailSpy.mockRestore();

    const paidDoc = await SankalpRegistration.findById(sankalpId).select('+audioData');
    expect(paidDoc?.audioMimeType).toBe('audio/webm');
    expect(paidDoc?.audioData?.equals(audioSample)).toBe(true);
    expect(paidDoc?.adminNotificationSentAt).toBeInstanceOf(Date);

    const adminList = await request(app)
      .get('/api/v1/admin/sankalp?page=1&limit=20')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(adminList.status).toBe(200);
    expect(adminList.body.data.registrations).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: sankalpId,
          fullName: 'अमित शर्मा',
          fatherName: 'राजेश शर्मा',
          city: 'उदयपुर',
          amountPaise: 100,
        }),
      ]),
    );
    expect(adminList.body.data.registrations[0]).not.toHaveProperty('razorpaySignature');

    const adminAudio = await request(app)
      .get(`/api/v1/admin/sankalp/${sankalpId}/recording`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(adminAudio.status).toBe(200);
    expect(adminAudio.headers['content-type']).toContain('audio/webm');
    expect(adminAudio.body).toEqual(audioSample);

    // Idempotent second verification stays 200 PAID
    const repeatVerify = await request(app)
      .post('/api/v1/sankalp/verify')
      .set('Authorization', `Bearer ${userToken}`)
      .send({
        sankalpId,
        razorpayOrderId,
        razorpayPaymentId: 'pay_sim_123',
        razorpaySignature: 'simulated_valid_sig',
      });
    expect(repeatVerify.status).toBe(200);

    const statusRes = await request(app)
      .get('/api/v1/sankalp/status')
      .set('Authorization', `Bearer ${userToken}`);
    expect(statusRes.status).toBe(200);
    expect(statusRes.body.data.hasPaid).toBe(true);

    const callsBeforeRepeat = createOrderSpy.mock.calls.length;
    const repeatOrderRes = await request(app)
      .post('/api/v1/sankalp/create-order')
      .set('Authorization', `Bearer ${userToken}`)
      .send({
        fullName: 'Duplicate Attempt User',
        fatherName: 'Sample Father',
        gender: 'पुरुष',
        gotra: 'Kashyap',
        country: 'भारत',
        state: 'राजस्थान',
        city: 'Jaipur',
      });
    expect(repeatOrderRes.status).toBe(200);
    expect(repeatOrderRes.body.data.alreadyPaid).toBe(true);
    expect(repeatOrderRes.body.data.sankalpId).toBe(sankalpId);
    expect(createOrderSpy.mock.calls.length).toBe(callsBeforeRepeat);

    const existingReg = await SankalpRegistration.findById(sankalpId).lean();
    expect(existingReg).toBeTruthy();
    expect(existingReg?.userEmail).toBe('user@example.test');
    const regCount = await SankalpRegistration.countDocuments({
      userId: existingReg?.userId,
    });
    expect(regCount).toBe(1);

    // Different userId with same normalized email also gets hasPaid: true and alreadyPaid: true
    const sameEmailToken = jwt.sign(
      { id: '660000000000000000000098', email: 'User@Example.TEST', role: 'user' },
      ENV.JWT_SECRET,
    );
    const sameEmailStatus = await request(app)
      .get('/api/v1/sankalp/status')
      .set('Authorization', `Bearer ${sameEmailToken}`);
    expect(sameEmailStatus.status).toBe(200);
    expect(sameEmailStatus.body.data.hasPaid).toBe(true);

    const sameEmailOrderRes = await request(app)
      .post('/api/v1/sankalp/create-order')
      .set('Authorization', `Bearer ${sameEmailToken}`)
      .send({
        fullName: 'Duplicate Email Attempt',
        fatherName: 'Sample Father',
        gender: 'पुरुष',
        gotra: 'Kashyap',
        country: 'भारत',
        state: 'राजस्थान',
        city: 'Jaipur',
      });
    expect(sameEmailOrderRes.status).toBe(200);
    expect(sameEmailOrderRes.body.data.alreadyPaid).toBe(true);
    expect(createOrderSpy.mock.calls.length).toBe(callsBeforeRepeat);

    createOrderSpy.mockRestore();
  });

  it('reconciles a CREATED order to PAID when Razorpay has a captured payment', async () => {
    const reconcileToken = jwt.sign(
      { id: '660000000000000000000077', email: 'reconcile@example.test', role: 'user' },
      ENV.JWT_SECRET,
    );
    await SankalpRegistration.create({
      userEmail: 'reconcile@example.test',
      orderId: 'snk_reconcile_100',
      razorpayOrderId: 'order_reconcile_100',
      fullName: 'Reconcile Seeker',
      fatherName: 'Sample Father',
      gender: 'पुरुष',
      country: 'भारत',
      state: 'राजस्थान',
      city: 'Jaipur',
      amountPaise: 100,
      currency: 'INR',
      status: 'CREATED',
    });

    const spy = vi
      .spyOn(RazorpayService.prototype, 'findCapturedPaymentForOrder')
      .mockResolvedValue({
        paymentId: 'pay_reconciled_100',
        paidAt: new Date('2026-12-01T07:00:00Z'),
        email: 'reconcile@example.test',
      });

    const statusRes = await request(app)
      .get('/api/v1/sankalp/status')
      .set('Authorization', `Bearer ${reconcileToken}`);
    expect(statusRes.status).toBe(200);
    expect(statusRes.body.data.hasPaid).toBe(true);

    const updatedDoc = await SankalpRegistration.findOne({ orderId: 'snk_reconcile_100' }).lean();
    expect(updatedDoc?.status).toBe('PAID');
    expect(updatedDoc?.razorpayPaymentId).toBe('pay_reconciled_100');

    spy.mockRestore();
  });

  it('rejects incomplete Sankalp details with 400 validation error', async () => {
    const res = await request(app)
      .post('/api/v1/sankalp/create-order')
      .set('Authorization', `Bearer ${userToken}`)
      .send({
        fullName: '',
        fatherName: 'राजेश',
        gender: 'पुरुष',
        country: 'भारत',
        state: 'राजस्थान',
        city: '',
      });
    expect(res.status).toBe(400);
  });

  it('requires authentication for Sankalp status, orders, payment verification, and recording submission', async () => {
    const unauthenticatedStatus = await request(app).get('/api/v1/sankalp/status');
    const unauthenticatedOrder = await request(app)
      .post('/api/v1/sankalp/create-order')
      .send({});
    const unauthenticatedVerification = await request(app)
      .post('/api/v1/sankalp/verify')
      .send({});
    const unauthenticatedRecording = await request(app)
      .post('/api/v1/sankalp/recording')
      .field('sankalpId', 'snk_test');

    expect(unauthenticatedStatus.status).toBe(401);
    expect(unauthenticatedOrder.status).toBe(401);
    expect(unauthenticatedVerification.status).toBe(401);
    expect(unauthenticatedRecording.status).toBe(401);
  });
});
