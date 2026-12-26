import { Response, NextFunction } from 'express';
import mongoose from 'mongoose';
import { z } from 'zod';
import { DhamAlignment } from '../models/DhamAlignment';
import { DhamListeningLog } from '../models/DhamListeningLog';
import { BirthProfile } from '../models/BirthProfile';
import { AstronomicalCalculation } from '../models/AstronomicalCalculation';
import { PyJHoraProvider } from '../integrations/astronomy/PyJHoraProvider';
import { AuthenticatedRequest } from '../middleware/authMiddleware';

const pyjhoraProvider = new PyJHoraProvider();

const calculateSchema = z.object({
  name: z.string().trim().min(1).max(120).default('Seeker'),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  time: z.string().min(4).max(10),
  place: z.string().trim().min(1).max(300),
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  timezone: z.number().min(-12).max(14),
});

const recordAlignmentSchema = z.object({
  entityId: z.string().trim().min(1).max(80),
  entityType: z.enum(['dham', 'card']).default('dham'),
  durationSeconds: z.number().min(0).max(3600).default(0),
  bearingDegrees: z.number().min(0).max(360).optional(),
  latitude: z.number().min(-90).max(90).optional(),
  longitude: z.number().min(-180).max(180).optional(),
});

const recordListeningSchema = z.object({
  recordingId: z.string().trim().min(1).max(100).default('ram-raksha-resonance'),
  playedSeconds: z.number().min(1).max(300),
});

function getIstDateKey(date: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

function getIdentityFilter(req: AuthenticatedRequest): Record<string, any> | null {
  if (req.user?.id && mongoose.Types.ObjectId.isValid(req.user.id)) {
    return { userId: new mongoose.Types.ObjectId(req.user.id) };
  }
  const guestId = req.guestSessionId?.trim();
  if (guestId) {
    return { guestSessionId: guestId };
  }
  return null;
}

export class DhamDishaController {
  public async recordAlignment(req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void> {
    try {
      const identity = getIdentityFilter(req);
      if (!identity) {
        res.status(400).json({ success: false, message: 'User or guest session is required' });
        return;
      }

      const parsed = recordAlignmentSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          success: false,
          message: 'Invalid alignment payload',
          errors: parsed.error.flatten().fieldErrors,
        });
        return;
      }

      await DhamAlignment.create({
        ...identity,
        entityId: parsed.data.entityId,
        entityType: parsed.data.entityType,
        durationSeconds: parsed.data.durationSeconds,
        bearingDegrees: parsed.data.bearingDegrees,
        latitude: parsed.data.latitude,
        longitude: parsed.data.longitude,
      });

      const count = await DhamAlignment.countDocuments({
        ...identity,
        entityId: parsed.data.entityId,
      });

      res.status(201).json({
        success: true,
        data: {
          entityId: parsed.data.entityId,
          count,
        },
      });
    } catch (err) {
      next(err);
    }
  }

  public async getSummary(req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void> {
    try {
      const identity = getIdentityFilter(req);
      if (!identity) {
        res.json({
          success: true,
          data: {
            counts: {},
            totalAlignments: 0,
            todayListeningSeconds: 0,
            dateKey: getIstDateKey(),
          },
        });
        return;
      }

      const dateKey = getIstDateKey();

      const [grouped, listeningLogs] = await Promise.all([
        DhamAlignment.aggregate([
          { $match: identity },
          { $group: { _id: '$entityId', count: { $sum: 1 } } },
        ]),
        DhamListeningLog.find({ ...identity, dateKey }).lean(),
      ]);

      const counts: Record<string, number> = {};
      let totalAlignments = 0;
      for (const row of grouped) {
        if (typeof row._id === 'string') {
          counts[row._id] = row.count;
          totalAlignments += row.count;
        }
      }

      const todayListeningSeconds = listeningLogs.reduce(
        (sum, log) => sum + (Number(log.playedSeconds) || 0),
        0,
      );

      res.json({
        success: true,
        data: {
          counts,
          totalAlignments,
          todayListeningSeconds,
          dateKey,
        },
      });
    } catch (err) {
      next(err);
    }
  }

  public async recordListening(req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void> {
    try {
      const identity = getIdentityFilter(req);
      if (!identity) {
        res.status(400).json({ success: false, message: 'User or guest session is required' });
        return;
      }

      const parsed = recordListeningSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          success: false,
          message: 'Invalid listening payload',
          errors: parsed.error.flatten().fieldErrors,
        });
        return;
      }

      const dateKey = getIstDateKey();
      const updated = await DhamListeningLog.findOneAndUpdate(
        {
          ...identity,
          dateKey,
          recordingId: parsed.data.recordingId,
        },
        {
          $inc: { playedSeconds: Math.round(parsed.data.playedSeconds) },
        },
        { new: true, upsert: true },
      );

      res.json({
        success: true,
        data: {
          dateKey,
          recordingId: parsed.data.recordingId,
          playedSeconds: Math.min(updated.playedSeconds, 1800),
          minutesCredited: Math.floor(Math.min(updated.playedSeconds, 1500) / 60),
        },
      });
    } catch (err) {
      next(err);
    }
  }

  public async getMyHoroscope(req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void> {
    try {
      const identity = getIdentityFilter(req);
      if (!identity) {
        res.status(404).json({ success: false, message: 'No saved birth profile found' });
        return;
      }

      const profile = await BirthProfile.findOne(identity).sort({ createdAt: -1 }).lean();
      if (!profile) {
        res.status(404).json({ success: false, message: 'No saved birth profile found' });
        return;
      }

      let calc = await AstronomicalCalculation.findOne({
        profileId: profile._id,
        provider: 'pyjhora',
      })
        .sort({ calculatedAt: -1 })
        .lean();

      let rawHoroscope: Record<string, any> | null = calc?.rawHoroscope || null;
      let calculationVersion = calc?.calculationVersion || 'pyjhora';

      if (!rawHoroscope || Object.keys(rawHoroscope).length === 0) {
        const fresh = await pyjhoraProvider.calculateHoroscope({
          name: profile.name,
          gender: profile.gender,
          date: profile.dateOfBirth,
          time: profile.timeOfBirth,
          place: profile.place,
          latitude: profile.latitude,
          longitude: profile.longitude,
          timezone: profile.timezone,
        });
        rawHoroscope = fresh.rawHoroscope;
        calculationVersion = fresh.calculationVersion;
      }

      res.json({
        success: true,
        data: {
          who: {
            name: profile.name,
            date: profile.dateOfBirth,
            time: profile.timeOfBirth,
            place: profile.place,
            latitude: profile.latitude,
            longitude: profile.longitude,
            timezone: profile.timezone,
          },
          provider: 'pyjhora',
          calculationVersion,
          rawHoroscope,
          parsedPoints: calc?.parsedPoints || {},
        },
      });
    } catch (err) {
      next(err);
    }
  }

  public async calculateHoroscope(req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void> {
    try {
      const parsed = calculateSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          success: false,
          message: 'Invalid birth details',
          errors: parsed.error.flatten().fieldErrors,
        });
        return;
      }

      const fresh = await pyjhoraProvider.calculateHoroscope({
        name: parsed.data.name,
        date: parsed.data.date,
        time: parsed.data.time,
        place: parsed.data.place,
        latitude: parsed.data.latitude,
        longitude: parsed.data.longitude,
        timezone: parsed.data.timezone,
      });

      res.json({
        success: true,
        data: {
          who: parsed.data,
          provider: fresh.providerName,
          calculationVersion: fresh.calculationVersion,
          rawHoroscope: fresh.rawHoroscope,
        },
      });
    } catch (err) {
      next(err);
    }
  }
}
