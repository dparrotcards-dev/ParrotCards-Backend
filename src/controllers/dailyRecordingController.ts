import { NextFunction, Response } from 'express';
import mongoose from 'mongoose';
import multer from 'multer';
import { z } from 'zod';
import { AuthenticatedRequest } from '../middleware/authMiddleware';
import { DailyRecording, IDailyRecording } from '../models/DailyRecording';
import { DailyResonanceListening } from '../models/DailyResonanceListening';
import { extractAudioDurationSeconds } from '../utils/audioDuration';

const MAX_AUDIO_SIZE_BYTES = 4_470_000;
const allowedAudioTypes = new Set([
  'audio/aac',
  'audio/flac',
  'audio/mp4',
  'audio/mp3',
  'audio/mpeg',
  'audio/ogg',
  'audio/wav',
  'audio/webm',
  'audio/x-m4a',
  'audio/x-wav',
]);
const audioTypeByExtension: Record<string, string> = {
  aac: 'audio/aac',
  flac: 'audio/flac',
  m4a: 'audio/mp4',
  mp3: 'audio/mpeg',
  mpeg: 'audio/mpeg',
  ogg: 'audio/ogg',
  wav: 'audio/wav',
  webm: 'audio/webm',
};

const resolveAudioContentType = (mimetype: string, originalName: string): string | null => {
  if (allowedAudioTypes.has(mimetype)) return mimetype;
  if (mimetype && mimetype !== 'application/octet-stream') return null;

  const extension = originalName.toLowerCase().split('.').pop() || '';
  return audioTypeByExtension[extension] || null;
};

const recordingDateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((value) => {
    const date = new Date(`${value}T00:00:00.000Z`);
    return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
  }, 'Enter a valid recording date.');
const inputSchema = z.object({
  title: z.string().trim().min(1).max(120),
  recordingDate: recordingDateSchema,
  isPublished: z.enum(['true', 'false']).default('true').transform((value) => value === 'true'),
});

const recordingMetadataSchema = z.object({
  title: z.string().trim().min(1).max(120),
  recordingDate: recordingDateSchema,
});
const publishSchema = z.object({ isPublished: z.boolean() });
const listeningSchema = z.object({
  playbackId: z.string().uuid(),
  positionSeconds: z.number().finite().min(0).max(86_400),
  durationSeconds: z.number().finite().positive().max(86_400),
  listenedSeconds: z.number().finite().min(0).max(86_400),
  completed: z.boolean().default(false),
});
const MIN_MEANINGFUL_LISTEN_SECONDS = 5;

export const dailyRecordingUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_AUDIO_SIZE_BYTES, files: 1, fields: 3 },
  fileFilter: (_request, file, callback) => {
    if (!resolveAudioContentType(file.mimetype, file.originalname)) {
      const error = Object.assign(new Error('Choose a supported audio file (MP3, M4A, WAV, OGG, AAC, FLAC, or WebM).'), {
        statusCode: 400,
      });
      callback(error);
      return;
    }

    callback(null, true);
  },
});

interface ByteRange {
  start: number;
  end: number;
}

export const parseByteRange = (value: string, size: number): ByteRange | null => {
  const match = /^bytes=(\d*)-(\d*)$/i.exec(value.trim());
  if (!match || size <= 0 || (!match[1] && !match[2])) return null;

  if (!match[1]) {
    const suffixLength = Number(match[2]);
    if (!Number.isInteger(suffixLength) || suffixLength <= 0) return null;
    return { start: Math.max(0, size - suffixLength), end: size - 1 };
  }

  const start = Number(match[1]);
  const end = match[2] ? Number(match[2]) : size - 1;
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end < start || start >= size) {
    return null;
  }

  return { start, end: Math.min(end, size - 1) };
};

const getAudioBucket = (): InstanceType<typeof mongoose.mongo.GridFSBucket> => {
  const database = mongoose.connection.db;
  if (!database) throw new Error('Database connection is unavailable for audio storage.');
  return new mongoose.mongo.GridFSBucket(database, { bucketName: 'daily_recordings_audio' });
};

const readGridFsAudioBuffer = (
  audioFileId: mongoose.Types.ObjectId,
): Promise<Buffer> =>
  new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    const stream = getAudioBucket().openDownloadStream(audioFileId);
    stream.on('data', (chunk: Buffer) => chunks.push(chunk));
    stream.once('error', reject);
    stream.once('end', () => resolve(Buffer.concat(chunks)));
  });

const ensureRecordingDurations = async (
  recordings: Array<{
    _id: mongoose.Types.ObjectId;
    audioFileId?: mongoose.Types.ObjectId;
    audioContentType?: string;
    audioSize?: number;
    durationSeconds?: number;
  }>,
): Promise<void> => {
  const missing = recordings.filter(
    (recording) =>
      recording.durationSeconds === undefined &&
      recording.audioFileId &&
      typeof recording.audioSize === 'number' &&
      recording.audioSize > 0 &&
      recording.audioSize <= MAX_AUDIO_SIZE_BYTES,
  );
  if (missing.length === 0) return;

  await Promise.all(
    missing.map(async (recording) => {
      if (!recording.audioFileId) return;
      try {
        const buffer = await readGridFsAudioBuffer(recording.audioFileId);
        const computed = extractAudioDurationSeconds(buffer, recording.audioContentType);
        if (computed === undefined) return;
        recording.durationSeconds = computed;
        await DailyRecording.updateOne(
          { _id: recording._id, durationSeconds: { $exists: false } },
          { $set: { durationSeconds: computed } },
        );
      } catch {
        // Non-blocking fallback: client will still compute duration from the audio element
      }
    }),
  );
};

const toAdminRecording = (recording: IDailyRecording) => ({
  id: recording._id.toString(),
  title: recording.title,
  recordingDate: recording.recordingDate,
  isPublished: recording.isPublished,
  publishedAt: recording.publishedAt?.toISOString() || null,
  audioSize: recording.audioSize,
  audioOriginalName: recording.audioOriginalName,
  ...(recording.durationSeconds !== undefined ? { durationSeconds: recording.durationSeconds } : {}),
  createdAt: recording.createdAt.toISOString(),
});

export class DailyRecordingController {
  public async getPublishedRecordings(
    _req: AuthenticatedRequest,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      const recordings = await DailyRecording.find({ isPublished: true })
        .sort({ recordingDate: -1, publishedAt: -1 })
        .select('title recordingDate publishedAt audioFileId audioContentType audioSize durationSeconds')
        .lean();

      await ensureRecordingDurations(recordings);

      res.json({
        success: true,
        data: {
          recordings: recordings.map((recording) => ({
            id: recording._id.toString(),
            title: recording.title,
            recordingDate: recording.recordingDate,
            audioUrl: `/daily-resonance/recordings/${recording._id.toString()}/audio`,
            status: 'published' as const,
            publishedAt: recording.publishedAt?.toISOString() || recording.recordingDate,
            ...(recording.durationSeconds !== undefined
              ? { durationSeconds: recording.durationSeconds }
              : {}),
          })),
        },
      });
    } catch (error) {
      next(error);
    }
  }

  public async getListeningHistory(
    req: AuthenticatedRequest,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      if (!req.user?.id) {
        res.status(401).json({ success: false, message: 'Authentication required.' });
        return;
      }

      const userId = new mongoose.Types.ObjectId(req.user.id);
      const playbacks = await DailyResonanceListening.find({ userId })
        .sort({ updatedAt: -1 })
        .lean();
      const playbackIds = playbacks.map((playback) => playback.recordingId);
      const recordings = await DailyRecording.find({
        $or: [{ isPublished: true }, { _id: { $in: playbackIds } }],
      })
        .sort({ recordingDate: -1, publishedAt: -1 })
        .select('title recordingDate isPublished audioFileId audioContentType audioSize durationSeconds')
        .lean();
      await ensureRecordingDurations(recordings);
      const playbacksByRecording = new Map<string, typeof playbacks>();

      for (const playback of playbacks) {
        const recordingId = playback.recordingId.toString();
        const recordingPlaybacks = playbacksByRecording.get(recordingId) || [];
        recordingPlaybacks.push(playback);
        playbacksByRecording.set(recordingId, recordingPlaybacks);
      }

      res.json({
        success: true,
        data: {
          sessions: recordings.map((recording) => {
            const recordingId = recording._id.toString();
            const recordingPlaybacks = playbacksByRecording.get(recordingId) || [];
            const latestPlayback = recordingPlaybacks[0];
            const resumePlayback =
              latestPlayback && !latestPlayback.completed ? latestPlayback : null;

            return {
              id: recordingId,
              title: recording.title,
              recordingDate: recording.recordingDate,
              isPublished: recording.isPublished,
              audioUrl: recording.isPublished
                ? `/daily-resonance/recordings/${recordingId}/audio`
                : null,
              ...(recording.durationSeconds !== undefined
                ? { durationSeconds: recording.durationSeconds }
                : {}),
              totalPlays: recordingPlaybacks.filter((playback) => playback.hasMeaningfulPlay).length,
              completedListens: recordingPlaybacks.filter((playback) => playback.completed).length,
              lastListenedAt: latestPlayback?.lastListenedAt.toISOString() || null,
              resume: resumePlayback
                ? {
                    playbackId: resumePlayback.playbackId,
                    positionSeconds: resumePlayback.positionSeconds,
                    listenedSeconds: resumePlayback.listenedSeconds,
                    durationSeconds: resumePlayback.durationSeconds,
                  }
                : null,
            };
          }),
        },
      });
    } catch (error) {
      next(error);
    }
  }

  public async saveListeningProgress(
    req: AuthenticatedRequest,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      if (!req.user?.id) {
        res.status(401).json({ success: false, message: 'Authentication required.' });
        return;
      }

      if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
        res.status(400).json({ success: false, message: 'Invalid recording reference.' });
        return;
      }

      const input = listeningSchema.parse(req.body);
      if (
        input.positionSeconds > input.durationSeconds + 0.25 ||
        (input.completed &&
          (input.positionSeconds < input.durationSeconds - 0.1 ||
            input.listenedSeconds <
              input.durationSeconds - Math.min(2, input.durationSeconds * 0.1)))
      ) {
        res.status(400).json({
          success: false,
          message: 'Listening progress does not show a completed playback.',
        });
        return;
      }

      const recordingId = new mongoose.Types.ObjectId(req.params.id);
      const recording = await DailyRecording.findOne({ _id: recordingId, isPublished: true })
        .select('_id')
        .lean();
      if (!recording) {
        res.status(404).json({ success: false, message: 'Published recording was not found.' });
        return;
      }

      const userId = new mongoose.Types.ObjectId(req.user.id);
      const filter = { userId, recordingId, playbackId: input.playbackId };
      const previousPlayback = await DailyResonanceListening.findOne(filter)
        .select('positionSeconds listenedSeconds')
        .lean();
      const listenedAdvance = Math.max(
        0,
        input.listenedSeconds - (previousPlayback?.listenedSeconds || 0)
      );
      const positionAdvance = Math.max(
        0,
        input.positionSeconds - (previousPlayback?.positionSeconds || 0)
      );
      if (positionAdvance > listenedAdvance + 1) {
        res.status(400).json({
          success: false,
          message: 'Listening progress cannot advance beyond audio actually played.',
        });
        return;
      }

      const setValues: Record<string, unknown> = {
        positionSeconds: input.positionSeconds,
        durationSeconds: input.durationSeconds,
        lastListenedAt: new Date(),
      };
      const meaningfulThreshold = Math.min(
        MIN_MEANINGFUL_LISTEN_SECONDS,
        input.durationSeconds
      );
      if (input.listenedSeconds >= meaningfulThreshold) {
        setValues.hasMeaningfulPlay = true;
      }
      if (input.completed) {
        setValues.completed = true;
      }

      const update = {
        $set: setValues,
        $max: { listenedSeconds: input.listenedSeconds },
        $setOnInsert: { userId, recordingId, playbackId: input.playbackId },
      };
      let playback;
      try {
        playback = await DailyResonanceListening.findOneAndUpdate(filter, update, {
          new: true,
          upsert: true,
          setDefaultsOnInsert: true,
        });
      } catch (error) {
        if (!(error instanceof Error) || !('code' in error) || error.code !== 11000) {
          throw error;
        }
        playback = await DailyResonanceListening.findOneAndUpdate(filter, update, { new: true });
      }

      if (!playback) {
        throw new Error('The listening progress could not be saved.');
      }

      res.json({
        success: true,
        data: {
          saved: true,
        },
      });
    } catch (error) {
      next(error);
    }
  }

  public async getAdminRecordings(
    _req: AuthenticatedRequest,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      const recordings = await DailyRecording.find()
        .sort({ recordingDate: -1, createdAt: -1 })
        .select('title recordingDate isPublished publishedAt audioSize audioOriginalName createdAt')
        .lean();

      res.json({
        success: true,
        data: {
          recordings: recordings.map((recording) => ({
            id: recording._id.toString(),
            title: recording.title,
            recordingDate: recording.recordingDate,
            isPublished: recording.isPublished,
            publishedAt: recording.publishedAt?.toISOString() || null,
            audioSize: recording.audioSize,
            audioOriginalName: recording.audioOriginalName,
            createdAt: recording.createdAt.toISOString(),
          })),
        },
      });
    } catch (error) {
      next(error);
    }
  }

  public async uploadRecording(
    req: AuthenticatedRequest,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    let audioFileId: mongoose.Types.ObjectId | null = null;
    try {
      if (!req.file || req.file.size === 0) {
        res.status(400).json({ success: false, message: 'Select a non-empty audio file to upload.' });
        return;
      }

      if (!req.user?.id) {
        res.status(401).json({ success: false, message: 'Administrator identity is unavailable.' });
        return;
      }

      const input = inputSchema.parse(req.body);
      const audioContentType = resolveAudioContentType(req.file.mimetype, req.file.originalname);
      if (!audioContentType) {
        res.status(400).json({ success: false, message: 'Choose a supported audio file.' });
        return;
      }
      const safeOriginalName = req.file.originalname.replace(/[^\w.-]/g, '_').slice(-120) || 'recording-audio';
      const uploadStream = getAudioBucket().openUploadStream(safeOriginalName, {
        contentType: audioContentType,
        metadata: { uploadedBy: req.user.id },
      });
      const uploadedAudioFileId = uploadStream.id;
      audioFileId = uploadedAudioFileId;

      await new Promise<void>((resolve, reject) => {
        uploadStream.once('error', reject);
        uploadStream.once('finish', resolve);
        uploadStream.end(req.file?.buffer);
      });

      const durationSeconds = extractAudioDurationSeconds(req.file.buffer, audioContentType);
      const recording = await DailyRecording.create({
        title: input.title,
        recordingDate: input.recordingDate,
        isPublished: input.isPublished,
        publishedAt: input.isPublished ? new Date() : undefined,
        audioFileId: uploadedAudioFileId,
        audioOriginalName: safeOriginalName,
        audioContentType,
        audioSize: req.file.size,
        ...(durationSeconds !== undefined ? { durationSeconds } : {}),
        createdBy: new mongoose.Types.ObjectId(req.user.id),
      });

      res.status(201).json({
        success: true,
        message: 'Daily recording uploaded successfully.',
        data: { recording: toAdminRecording(recording) },
      });
    } catch (error) {
      if (audioFileId) {
        try {
          await getAudioBucket().delete(audioFileId);
        } catch (cleanupError) {
          console.error('Failed to clean up an unlinked daily recording audio file:', cleanupError);
        }
      }
      next(error);
    }
  }

  public async setPublishedStatus(
    req: AuthenticatedRequest,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      const { isPublished } = publishSchema.parse(req.body);
      const recording = await DailyRecording.findById(req.params.id);
      if (!recording) {
        res.status(404).json({ success: false, message: 'Daily recording was not found.' });
        return;
      }

      recording.isPublished = isPublished;
      recording.publishedAt = isPublished ? new Date() : undefined;
      await recording.save();

      res.json({
        success: true,
        message: isPublished ? 'Daily recording published.' : 'Daily recording unpublished.',
        data: { recording: toAdminRecording(recording) },
      });
    } catch (error) {
      next(error);
    }
  }

  public async updateRecordingMetadata(
    req: AuthenticatedRequest,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
        res.status(400).json({ success: false, message: 'Invalid recording reference.' });
        return;
      }

      const input = recordingMetadataSchema.parse(req.body);
      const recording = await DailyRecording.findById(req.params.id);
      if (!recording) {
        res.status(404).json({ success: false, message: 'Daily recording was not found.' });
        return;
      }

      recording.title = input.title;
      recording.recordingDate = input.recordingDate;
      await recording.save();

      res.json({
        success: true,
        message: 'Daily recording details updated.',
        data: { recording: toAdminRecording(recording) },
      });
    } catch (error) {
      next(error);
    }
  }

  public async deleteRecording(
    req: AuthenticatedRequest,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
        res.status(400).json({ success: false, message: 'Invalid recording reference.' });
        return;
      }

      const recording = await DailyRecording.findById(req.params.id);
      if (!recording) {
        res.status(404).json({ success: false, message: 'Daily recording was not found.' });
        return;
      }

      const bucket = getAudioBucket();
      const audioFile = await bucket.find({ _id: recording.audioFileId }).limit(1).next();
      if (audioFile) {
        await bucket.delete(recording.audioFileId);
      }

      await DailyResonanceListening.deleteMany({ recordingId: recording._id });
      await recording.deleteOne();

      res.json({
        success: true,
        message: 'Daily recording and its audio were deleted.',
      });
    } catch (error) {
      next(error);
    }
  }

  public async streamPublishedAudio(
    req: AuthenticatedRequest,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      const recording = await DailyRecording.findOne({
        _id: req.params.id,
        isPublished: true,
      })
        .select('audioFileId audioContentType audioSize')
        .lean();

      if (!recording) {
        res.status(404).json({ success: false, message: 'Published recording was not found.' });
        return;
      }

      const bucket = getAudioBucket();
      let totalSize = typeof recording.audioSize === 'number' && recording.audioSize > 0
        ? recording.audioSize
        : 0;
      if (!totalSize) {
        const file = await bucket.find({ _id: recording.audioFileId }).next();
        if (!file) {
          res.status(404).json({ success: false, message: 'The recording audio file is unavailable.' });
          return;
        }
        totalSize = file.length;
      }

      const rangeHeader = req.get('Range');
      const range = rangeHeader ? parseByteRange(rangeHeader, totalSize) : undefined;
      if (rangeHeader && !range) {
        res.status(416).set('Content-Range', `bytes */${totalSize}`).end();
        return;
      }

      const start = range?.start ?? 0;
      const end = range?.end ?? totalSize - 1;
      const normalizedContentType =
        recording.audioContentType === 'audio/mp3'
          ? 'audio/mpeg'
          : recording.audioContentType === 'audio/x-m4a'
            ? 'audio/mp4'
            : recording.audioContentType === 'audio/x-wav'
              ? 'audio/wav'
              : recording.audioContentType;

      const headers: Record<string, string> = {
        'Accept-Ranges': 'bytes',
        'Content-Type': normalizedContentType,
        'Content-Length': String(end - start + 1),
        Vary: 'Origin, Range',
        'X-Content-Type-Options': 'nosniff',
      };

      const isImmutableFullDownload =
        !range && req.query.full === '1' && typeof req.query.v === 'string' && req.query.v.length > 0;

      if (range) {
        // Prevent CDNs (e.g., Vercel Edge) from caching a 206 byte probe (bytes=0-1) for other byte ranges
        headers['Cache-Control'] = 'private, max-age=300, no-transform';
        headers['CDN-Cache-Control'] = 'no-store';
        headers['Vercel-CDN-Cache-Control'] = 'no-store';
        headers['Content-Range'] = `bytes ${range.start}-${range.end}/${totalSize}`;
        res.status(206).set(headers);
      } else if (isImmutableFullDownload) {
        // Versioned full-file prefetch URLs (?v=...&full=1) never serve 206 probes, so Edge CDN can cache safely
        headers['Cache-Control'] = 'public, max-age=31536000, immutable';
        headers['CDN-Cache-Control'] = 'public, max-age=31536000';
        headers['Vercel-CDN-Cache-Control'] = 'public, max-age=31536000';
        res.set(headers);
      } else {
        // Cache only in the browser (not shared CDN edge) so range and full requests never collide
        headers['Cache-Control'] = 'private, max-age=300, no-transform';
        headers['CDN-Cache-Control'] = 'no-store';
        headers['Vercel-CDN-Cache-Control'] = 'no-store';
        res.set(headers);
      }

      if (req.method === 'HEAD') {
        res.end();
        return;
      }

      const audioStream = bucket.openDownloadStream(recording.audioFileId, {
        start,
        end: end + 1,
      });
      const cleanupStream = () => {
        if (!audioStream.destroyed) audioStream.destroy();
      };
      req.once('aborted', cleanupStream);
      res.once('close', cleanupStream);
      audioStream.once('error', (streamError) => {
        cleanupStream();
        if (!res.headersSent) {
          next(streamError);
          return;
        }
        if (!res.writableEnded) {
          res.destroy(streamError instanceof Error ? streamError : undefined);
        }
      });
      if (typeof res.flushHeaders === 'function') {
        res.flushHeaders();
      }
      audioStream.pipe(res);
    } catch (error) {
      next(error);
    }
  }
}
