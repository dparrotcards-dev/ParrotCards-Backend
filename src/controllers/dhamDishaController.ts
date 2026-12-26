import { Response, NextFunction } from 'express';
import mongoose from 'mongoose';
import { z } from 'zod';
import { DhamAlignment } from '../models/DhamAlignment';
import { DhamListeningLog } from '../models/DhamListeningLog';
import { AuthenticatedRequest } from '../middleware/authMiddleware';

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
}
