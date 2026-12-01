import crypto from 'crypto';
import { NextFunction, Request, Response } from 'express';
import mongoose from 'mongoose';
import multer from 'multer';
import { z } from 'zod';
import { ENV } from '../config/env';
import { AuthenticatedRequest } from '../middleware/authMiddleware';
import { PAYMENT_PRICES, RazorpayService } from '../integrations/payments/RazorpayService';
import { ISankalpRegistration, SankalpRegistration } from '../models/SankalpRegistration';
import { emailService } from '../services/emailService';

const MAX_SANKALP_AUDIO_BYTES = 4_470_000;
const allowedAudioPrefixes = ['audio/webm', 'audio/mp4', 'audio/ogg', 'audio/mpeg', 'audio/wav', 'audio/aac', 'audio/x-m4a'];

const normalizeAudioMimeType = (rawType: string): string => rawType.split(';')[0].trim().toLowerCase();

export const sankalpAudioUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_SANKALP_AUDIO_BYTES, files: 1, fields: 10 },
  fileFilter: (_req, file, callback) => {
    const baseMime = normalizeAudioMimeType(file.mimetype || '');
    if (allowedAudioPrefixes.some((prefix) => baseMime === prefix)) {
      callback(null, true);
      return;
    }
    const err = Object.assign(new Error('Unsupported recording audio format.'), { statusCode: 400 });
    callback(err);
  },
});

const createSankalpOrderSchema = z.object({
  fullName: z.string().trim().min(1, 'पूरा नाम आवश्यक है').max(140),
  fatherName: z.string().trim().min(1, 'पिता का नाम आवश्यक है').max(140),
  gender: z.enum(['पुरुष', 'महिला', 'अन्य']),
  gotra: z.string().trim().max(100).optional().default(''),
  country: z.string().trim().min(1, 'देश आवश्यक है').max(100),
  state: z.string().trim().min(1, 'राज्य आवश्यक है').max(100),
  city: z.string().trim().min(1, 'नगर / शहर आवश्यक है').max(120),
});

const submitSankalpRecordingSchema = z.object({
  sankalpId: z.string().trim().min(1, 'Sankalp registration ID is required'),
  durationSeconds: z.coerce.number().finite().min(0).max(3600),
});

const verifySankalpPaymentSchema = z.object({
  sankalpId: z.string().trim().min(1, 'Sankalp registration ID is required'),
  razorpayOrderId: z.string().trim().min(1, 'Razorpay order ID is required'),
  razorpayPaymentId: z.string().trim().min(1, 'Razorpay payment ID is required'),
  razorpaySignature: z.string().trim().min(1, 'Razorpay signature is required'),
});

const adminSankalpListSchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export class SankalpController {
  private razorpayService = new RazorpayService();

  private extractUserIdentity(req: AuthenticatedRequest): {
    userId?: mongoose.Types.ObjectId;
    userEmail?: string;
    identityFilters: Array<Record<string, unknown>>;
  } {
    const userId =
      req.user?.id && mongoose.Types.ObjectId.isValid(req.user.id)
        ? new mongoose.Types.ObjectId(req.user.id)
        : undefined;
    const userEmail =
      typeof req.user?.email === 'string' && req.user.email.trim()
        ? req.user.email.trim().toLowerCase()
        : undefined;

    const identityFilters: Array<Record<string, unknown>> = [];
    if (userId) identityFilters.push({ userId });
    if (userEmail) identityFilters.push({ userEmail });

    return { userId, userEmail, identityFilters };
  }

  private async findOrReconcilePaidRegistration(
    identity: ReturnType<SankalpController['extractUserIdentity']>,
  ): Promise<ISankalpRegistration | null> {
    if (identity.identityFilters.length === 0) {
      return null;
    }

    const paidDoc = await SankalpRegistration.findOne({
      $or: identity.identityFilters,
      status: 'PAID',
    })
      .select('_id orderId razorpayPaymentId amountPaise paidAt userId userEmail')
      .sort({ paidAt: -1 });

    if (paidDoc) {
      let dirty = false;
      if (!paidDoc.userId && identity.userId) {
        paidDoc.userId = identity.userId;
        dirty = true;
      }
      if (!paidDoc.userEmail && identity.userEmail) {
        paidDoc.userEmail = identity.userEmail;
        dirty = true;
      }
      if (dirty) {
        await paidDoc.save();
      }
      return paidDoc;
    }

    const pendingCandidates = await SankalpRegistration.find({
      $or: identity.identityFilters,
      status: 'CREATED',
    })
      .select('_id orderId razorpayOrderId razorpayPaymentId amountPaise paidAt userId userEmail')
      .sort({ createdAt: -1 })
      .limit(5);

    for (const candidate of pendingCandidates) {
      const captured = await this.razorpayService.findCapturedPaymentForOrder(
        candidate.razorpayOrderId,
        PAYMENT_PRICES.SANKALP_OFFERING,
      );
      if (!captured) continue;

      candidate.status = 'PAID';
      candidate.razorpayPaymentId = captured.paymentId;
      candidate.paidAt = candidate.paidAt || captured.paidAt;
      if (!candidate.userId && identity.userId) {
        candidate.userId = identity.userId;
      }
      if (!candidate.userEmail && (identity.userEmail || captured.email)) {
        candidate.userEmail = identity.userEmail || captured.email;
      }
      await candidate.save();
      return candidate;
    }

    return null;
  }

  public async getAdminRegistrations(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const { page, limit } = adminSankalpListSchema.parse(req.query);
      const filter = {
        status: 'PAID' as const,
        audioData: { $exists: true },
      };
      const [registrations, total] = await Promise.all([
        SankalpRegistration.find(filter)
          .select('orderId fullName fatherName gender gotra country state city durationSeconds audioMimeType amountPaise currency paidAt createdAt')
          .sort({ paidAt: -1, createdAt: -1 })
          .skip((page - 1) * limit)
          .limit(limit)
          .lean(),
        SankalpRegistration.countDocuments(filter),
      ]);

      res.json({
        success: true,
        data: {
          registrations: registrations.map((registration) => ({
            id: String(registration._id),
            orderId: registration.orderId,
            fullName: registration.fullName,
            fatherName: registration.fatherName,
            gender: registration.gender,
            gotra: registration.gotra || '',
            country: registration.country,
            state: registration.state,
            city: registration.city,
            durationSeconds: registration.durationSeconds ?? null,
            audioMimeType: registration.audioMimeType || null,
            amountPaise: registration.amountPaise,
            currency: registration.currency,
            paidAt: registration.paidAt?.toISOString() || null,
            createdAt: registration.createdAt.toISOString(),
          })),
          pagination: {
            page,
            limit,
            total,
            totalPages: Math.ceil(total / limit),
          },
        },
      });
    } catch (err) {
      next(err);
    }
  }

  public async streamAdminRecording(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const id = z.string().regex(/^[a-f\d]{24}$/i).parse(req.params.id);
      const registration = await SankalpRegistration.findOne({
        _id: id,
        status: 'PAID',
      }).select('+audioData audioMimeType');

      if (!registration?.audioData?.length || !registration.audioMimeType) {
        const notFoundErr = Object.assign(new Error('Paid Sankalp recording not found.'), { statusCode: 404 });
        throw notFoundErr;
      }

      res.setHeader('Content-Type', registration.audioMimeType);
      res.setHeader('Content-Length', registration.audioData.length);
      res.setHeader('Content-Disposition', `inline; filename="sankalp-recording-${id}"`);
      res.setHeader('Cache-Control', 'private, no-store');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.send(registration.audioData);
    } catch (err) {
      next(err);
    }
  }

  public async getMyStatus(req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void> {
    try {
      const identity = this.extractUserIdentity(req);
      const paidDoc = await this.findOrReconcilePaidRegistration(identity);

      res.json({
        success: true,
        data: {
          hasPaid: Boolean(paidDoc),
          paidAt: paidDoc?.paidAt?.toISOString() || null,
        },
      });
    } catch (err) {
      next(err);
    }
  }

  public async createOrder(req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void> {
    try {
      const parsed = createSankalpOrderSchema.parse(req.body);
      const identity = this.extractUserIdentity(req);

      // Never create duplicate details/order for a user/Gmail that has already completed the ₹1 Sankalp
      const existingPaid = await this.findOrReconcilePaidRegistration(identity);
      if (existingPaid) {
        res.json({
          success: true,
          message: 'Sankalp already completed for this account.',
          data: {
            alreadyPaid: true,
            sankalpId: String(existingPaid._id),
            orderId: existingPaid.orderId,
            razorpayPaymentId: existingPaid.razorpayPaymentId,
            amountRupees: existingPaid.amountPaise / 100,
            paidAt: existingPaid.paidAt,
          },
        });
        return;
      }
      const serverAmountPaise = PAYMENT_PRICES.SANKALP_OFFERING; // Always ₹1 (100 paise) server-side
      const internalOrderId = `snk_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
      const guestSessionHeader = req.headers['x-guest-session-id'];
      const guestSessionId = typeof guestSessionHeader === 'string' ? guestSessionHeader.slice(0, 120) : undefined;

      const rzpOrder = await this.razorpayService.createOrder(
        internalOrderId,
        'SANKALP_OFFERING',
        {
          purpose: 'Nitya Sadhana Sankalp',
          fullName: parsed.fullName,
          city: parsed.city,
          state: parsed.state,
          ...(identity.userEmail ? { userEmail: identity.userEmail } : {}),
        },
        serverAmountPaise,
      );

      const registration = await SankalpRegistration.create({
        userId: identity.userId,
        userEmail: identity.userEmail,
        orderId: internalOrderId,
        razorpayOrderId: rzpOrder.id,
        guestSessionId,
        fullName: parsed.fullName,
        fatherName: parsed.fatherName,
        gender: parsed.gender,
        gotra: parsed.gotra || undefined,
        country: parsed.country,
        state: parsed.state,
        city: parsed.city,
        amountPaise: serverAmountPaise,
        currency: 'INR',
        status: 'CREATED',
      });

      res.status(201).json({
        success: true,
        message: 'Sankalp ₹1 order created',
        data: {
          sankalpId: String(registration._id),
          orderId: registration.orderId,
          razorpayOrderId: registration.razorpayOrderId,
          amount: registration.amountPaise,
          amountRupees: registration.amountPaise / 100,
          currency: registration.currency,
          razorpayKeyId: ENV.RAZORPAY_KEY_ID,
        },
      });
    } catch (err) {
      next(err);
    }
  }

  public async submitRecording(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const parsed = submitSankalpRecordingSchema.parse(req.body);
      const audioFile = req.file;
      if (!audioFile || audioFile.size === 0) {
        const missingAudioErr = Object.assign(new Error('Select a non-empty mantra recording to submit.'), {
          statusCode: 400,
        });
        throw missingAudioErr;
      }

      const registration = await SankalpRegistration.findById(parsed.sankalpId).select('+audioData');
      if (!registration) {
        const notFoundErr = Object.assign(new Error('Sankalp registration not found.'), { statusCode: 404 });
        throw notFoundErr;
      }
      if (registration.status !== 'PAID') {
        const paymentErr = Object.assign(
          new Error('Complete and verify the ₹1 contribution before submitting the recording.'),
          { statusCode: 403 },
        );
        throw paymentErr;
      }

      if (!registration.audioData?.length) {
        registration.durationSeconds = parsed.durationSeconds;
        registration.audioMimeType = normalizeAudioMimeType(audioFile.mimetype);
        registration.audioData = audioFile.buffer;
        await registration.save();
      }

      if (!registration.adminNotificationSentAt) {
        const emailResult = await emailService.sendSankalpCompletionNotificationToAdmin({
          orderId: registration.orderId,
          paymentId: registration.razorpayPaymentId || '',
          amountRupees: registration.amountPaise / 100,
          fullName: registration.fullName,
          fatherName: registration.fatherName,
          gender: registration.gender,
          gotra: registration.gotra,
          country: registration.country,
          state: registration.state,
          city: registration.city,
          paidAt: registration.paidAt || new Date(),
          durationSeconds: registration.durationSeconds,
        });

        if (emailResult.success) {
          registration.adminNotificationSentAt = new Date();
          await registration.save();
        } else {
          console.error(
            `Failed to notify admin about completed Sankalp registration ${registration.orderId}: ${emailResult.error || 'email delivery failed'}`,
          );
        }
      }

      res.json({
        success: true,
        message: 'मंत्र रिकॉर्डिंग सफलतापूर्वक सबमिट हो गई।',
        data: { sankalpId: String(registration._id) },
      });
    } catch (err) {
      next(err);
    }
  }

  public async verifyPayment(req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void> {
    try {
      const parsed = verifySankalpPaymentSchema.parse(req.body);
      const registration = await SankalpRegistration.findById(parsed.sankalpId);

      if (!registration || registration.razorpayOrderId !== parsed.razorpayOrderId) {
        const notFoundErr = Object.assign(new Error('Sankalp payment order not found.'), { statusCode: 404 });
        throw notFoundErr;
      }

      const identity = this.extractUserIdentity(req);
      let backfilledIdentity = false;
      if (!registration.userId && identity.userId) {
        registration.userId = identity.userId;
        backfilledIdentity = true;
      }
      if (!registration.userEmail && identity.userEmail) {
        registration.userEmail = identity.userEmail;
        backfilledIdentity = true;
      }

      if (registration.status === 'PAID') {
        if (backfilledIdentity) {
          await registration.save();
        }
        res.json({
          success: true,
          message: 'आपका संकल्प एवं ₹1 सहयोग पहले ही सफलतापूर्वक समर्पित हो चुका है।',
          data: {
            sankalpId: String(registration._id),
            orderId: registration.orderId,
            razorpayPaymentId: registration.razorpayPaymentId,
            amountRupees: registration.amountPaise / 100,
            paidAt: registration.paidAt,
          },
        });
        return;
      }

      const isValid = this.razorpayService.verifySignature(
        parsed.razorpayOrderId,
        parsed.razorpayPaymentId,
        parsed.razorpaySignature,
      );

      if (!isValid) {
        registration.status = 'FAILED';
        await registration.save();
        const sigErr = Object.assign(
          new Error('Payment signature verification failed. Please retry your ₹1 offering.'),
          { statusCode: 400 },
        );
        throw sigErr;
      }

      registration.status = 'PAID';
      registration.razorpayPaymentId = parsed.razorpayPaymentId;
      registration.razorpaySignature = parsed.razorpaySignature;
      registration.paidAt = new Date();
      await registration.save();

      res.json({
        success: true,
        message: 'आपका संकल्प एवं ₹1 सहयोग सफलतापूर्वक समर्पित हो गया।',
        data: {
          sankalpId: String(registration._id),
          orderId: registration.orderId,
          razorpayPaymentId: registration.razorpayPaymentId,
          amountRupees: registration.amountPaise / 100,
          paidAt: registration.paidAt,
        },
      });
    } catch (err) {
      next(err);
    }
  }
}
