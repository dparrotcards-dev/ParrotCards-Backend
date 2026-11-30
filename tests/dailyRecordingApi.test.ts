import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
  process.env.NODE_ENV = 'test';
  process.env.MONGODB_TEST_URI = 'mongodb://127.0.0.1:27017/parrotcards_daily_recordings_test';
});

import request from 'supertest';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import { app } from '../src/app';
import { connectDB, disconnectDB } from '../src/config/database';
import { ENV } from '../src/config/env';
import { DailyRecording } from '../src/models/DailyRecording';
import { DailyResonanceListening } from '../src/models/DailyResonanceListening';

describe('daily recording upload and publication API', () => {
  const adminId = new mongoose.Types.ObjectId();
  const listenerId = new mongoose.Types.ObjectId();
  const audioBytes = Buffer.from('daily-recording-test-audio-payload');
  const token = jwt.sign(
    { id: adminId.toString(), role: 'admin', email: 'admin@example.test', name: 'Test Admin' },
    ENV.JWT_SECRET,
  );
  const listenerToken = jwt.sign(
    { id: listenerId.toString(), role: 'user', email: 'listener@example.test', name: 'Test Listener' },
    ENV.JWT_SECRET,
  );
  let uploadedId: string | null = null;

  beforeAll(async () => {
    await connectDB();
  }, 45000);

  afterAll(async () => {
    const recordings = await DailyRecording.find({ createdBy: adminId });
    const database = mongoose.connection.db;
    if (database && recordings.length > 0) {
      const bucket = new mongoose.mongo.GridFSBucket(database, { bucketName: 'daily_recordings_audio' });
      for (const recording of recordings) {
        await bucket.delete(recording.audioFileId);
      }
    }
    await DailyRecording.deleteMany({ createdBy: adminId });
    await DailyResonanceListening.deleteMany({ userId: listenerId });
    await disconnectDB();
  });

  it('requires an administrator before accepting an audio upload', async () => {
    const response = await request(app)
      .post('/api/v1/admin/daily-recordings')
      .field('title', 'Unauthorized recording')
      .attach('audio', audioBytes, { filename: 'voice.mp3', contentType: 'audio/mpeg' });

    expect(response.status).toBe(401);
  });

  it('requires an administrator before deleting a recording', async () => {
    const response = await request(app).delete(
      `/api/v1/admin/daily-recordings/${new mongoose.Types.ObjectId().toString()}`,
    );

    expect(response.status).toBe(401);
  });

  it('rejects unsupported media types and files above the upload limit', async () => {
    const date = new Date().toISOString().slice(0, 10);
    const unsupported = await request(app)
      .post('/api/v1/admin/daily-recordings')
      .set('Authorization', `Bearer ${token}`)
      .field('title', 'Unsupported file')
      .field('recordingDate', date)
      .field('isPublished', 'false')
      .attach('audio', Buffer.from('not audio'), { filename: 'notes.txt', contentType: 'text/plain' });
    expect(unsupported.status).toBe(400);

    const tooLarge = await request(app)
      .post('/api/v1/admin/daily-recordings')
      .set('Authorization', `Bearer ${token}`)
      .field('title', 'Oversized file')
      .field('recordingDate', date)
      .field('isPublished', 'false')
      .attach('audio', Buffer.alloc(4_470_001), { filename: 'large.mp3', contentType: 'audio/mpeg' });
    expect(tooLarge.status).toBe(413);
  });

  it('stores, publishes, streams, and unpublishes a recording', async () => {
    const recordingDate = new Date().toISOString().slice(0, 10);
    const upload = await request(app)
      .post('/api/v1/admin/daily-recordings')
      .set('Authorization', `Bearer ${token}`)
      .field('title', 'Daily resonance test')
      .field('recordingDate', recordingDate)
      .field('isPublished', 'true')
      .attach('audio', audioBytes, { filename: '4feb_132812514.mp3.mpeg', contentType: 'application/octet-stream' });

    expect(upload.status).toBe(201);
    expect(upload.body.data.recording).toMatchObject({
      title: 'Daily resonance test',
      recordingDate,
      isPublished: true,
    });
    uploadedId = upload.body.data.recording.id;

    const invalidMetadata = await request(app)
      .put(`/api/v1/admin/daily-recordings/${uploadedId}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ title: 'Invalid date', recordingDate: '2026-02-30' });
    expect(invalidMetadata.status).toBe(400);

    const updatedDate = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
    const metadataUpdate = await request(app)
      .put(`/api/v1/admin/daily-recordings/${uploadedId}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ title: 'Updated daily resonance', recordingDate: updatedDate });
    expect(metadataUpdate.status).toBe(200);
    expect(metadataUpdate.body.data.recording).toMatchObject({
      title: 'Updated daily resonance',
      recordingDate: updatedDate,
      isPublished: true,
    });

    const publicList = await request(app).get('/api/v1/daily-resonance/recordings');
    expect(publicList.status).toBe(200);
    expect(publicList.body.data.recordings).toEqual([
      expect.objectContaining({
        id: uploadedId,
        title: 'Updated daily resonance',
        recordingDate: updatedDate,
        audioUrl: `/daily-resonance/recordings/${uploadedId}/audio`,
        status: 'published',
      }),
    ]);
    const legacyPublicList = await request(app).get('/api/v1/daily-rituals/recordings');
    expect(legacyPublicList.status).toBe(200);
    expect(legacyPublicList.body.data.recordings[0].id).toBe(uploadedId);

    const unauthenticatedHistory = await request(app).get('/api/v1/daily-resonance/listening');
    expect(unauthenticatedHistory.status).toBe(401);

    const playbackId = 'c0d0e7f0-711e-4ad1-a71a-a447f7200001';
    const progress = {
      playbackId,
      positionSeconds: 3,
      durationSeconds: 10,
      listenedSeconds: 3,
    };
    const firstProgress = await request(app)
      .put(`/api/v1/daily-resonance/recordings/${uploadedId}/listening`)
      .set('Authorization', `Bearer ${listenerToken}`)
      .send(progress);
    expect(firstProgress.status).toBe(200);

    const duplicateProgress = await request(app)
      .put(`/api/v1/daily-resonance/recordings/${uploadedId}/listening`)
      .set('Authorization', `Bearer ${listenerToken}`)
      .send(progress);
    expect(
      await DailyResonanceListening.countDocuments({
        userId: listenerId,
        recordingId: uploadedId,
        playbackId,
      }),
    ).toBe(1);

    const belowMeaningfulThreshold = await request(app)
      .get('/api/v1/daily-resonance/listening')
      .set('Authorization', `Bearer ${listenerToken}`);
    expect(belowMeaningfulThreshold.body.data.sessions[0].totalPlays).toBe(0);

    const resumedProgress = await request(app)
      .put(`/api/v1/daily-resonance/recordings/${uploadedId}/listening`)
      .set('Authorization', `Bearer ${listenerToken}`)
      .send({ ...progress, positionSeconds: 4, listenedSeconds: 6 });
    expect(resumedProgress.status).toBe(200);

    const savedResume = await request(app)
      .get('/api/v1/daily-resonance/listening')
      .set('Authorization', `Bearer ${listenerToken}`);
    expect(savedResume.body.data.sessions[0].totalPlays).toBe(1);
    expect(savedResume.body.data.sessions[0].resume).toEqual({
      playbackId,
      positionSeconds: 4,
      listenedSeconds: 6,
      durationSeconds: 10,
    });

    const forwardSeek = await request(app)
      .put(`/api/v1/daily-resonance/recordings/${uploadedId}/listening`)
      .set('Authorization', `Bearer ${listenerToken}`)
      .send({ ...progress, positionSeconds: 10, listenedSeconds: 6 });
    expect(forwardSeek.status).toBe(400);

    const completion = {
      ...progress,
      positionSeconds: 10,
      listenedSeconds: 12,
      completed: true,
    };
    const completedPlayback = await request(app)
      .put(`/api/v1/daily-resonance/recordings/${uploadedId}/listening`)
      .set('Authorization', `Bearer ${listenerToken}`)
      .send(completion);
    expect(completedPlayback.status).toBe(200);

    const duplicateCompletion = await request(app)
      .put(`/api/v1/daily-resonance/recordings/${uploadedId}/listening`)
      .set('Authorization', `Bearer ${listenerToken}`)
      .send(completion);
    expect(
      await DailyResonanceListening.countDocuments({
        userId: listenerId,
        recordingId: uploadedId,
        playbackId,
        completed: true,
      }),
    ).toBe(1);

    const skippedCompletion = await request(app)
      .put(`/api/v1/daily-resonance/recordings/${uploadedId}/listening`)
      .set('Authorization', `Bearer ${listenerToken}`)
      .send({
        ...completion,
        playbackId: 'c0d0e7f0-711e-4ad1-a71a-a447f7200002',
        listenedSeconds: 5,
      });
    expect(skippedCompletion.status).toBe(400);

    const listeningHistory = await request(app)
      .get('/api/v1/daily-resonance/listening')
      .set('Authorization', `Bearer ${listenerToken}`);
    expect(listeningHistory.status).toBe(200);
    expect(listeningHistory.body.data.sessions).toEqual([
      expect.objectContaining({
        id: uploadedId,
        totalPlays: 1,
        completedListens: 1,
        resume: null,
      }),
    ]);

    const audio = await request(app)
      .get(`/api/v1/daily-resonance/recordings/${uploadedId}/audio`)
      .set('Range', 'bytes=2-6')
      .buffer(true)
      .parse((response, callback) => {
        const chunks: Buffer[] = [];
        response.on('data', (chunk: Buffer) => chunks.push(chunk));
        response.on('end', () => callback(null, Buffer.concat(chunks)));
      });

    expect(audio.status).toBe(206);
    expect(audio.headers['content-range']).toBe(`bytes 2-6/${audioBytes.length}`);
    expect(audio.headers['cache-control']).toBe('private, max-age=300, no-transform');
    expect(audio.headers['cdn-cache-control']).toBe('no-store');
    expect(audio.headers['vary']).toContain('Range');
    expect(audio.body).toEqual(audioBytes.subarray(2, 7));

    const fullAudio = await request(app)
      .get(`/api/v1/daily-resonance/recordings/${uploadedId}/audio`)
      .buffer(true)
      .parse((response, callback) => {
        const chunks: Buffer[] = [];
        response.on('data', (chunk: Buffer) => chunks.push(chunk));
        response.on('end', () => callback(null, Buffer.concat(chunks)));
      });
    expect(fullAudio.status).toBe(200);
    expect(fullAudio.headers['cache-control']).toBe('private, max-age=300, no-transform');
    expect(fullAudio.headers['cdn-cache-control']).toBe('no-store');
    expect(fullAudio.body).toEqual(audioBytes);

    const versionedPrefetch = await request(app)
      .get(`/api/v1/daily-resonance/recordings/${uploadedId}/audio?v=test-version&full=1`)
      .buffer(true)
      .parse((response, callback) => {
        const chunks: Buffer[] = [];
        response.on('data', (chunk: Buffer) => chunks.push(chunk));
        response.on('end', () => callback(null, Buffer.concat(chunks)));
      });
    expect(versionedPrefetch.status).toBe(200);
    expect(versionedPrefetch.headers['cache-control']).toBe('public, max-age=31536000, immutable');
    expect(versionedPrefetch.headers['cdn-cache-control']).toBe('public, max-age=31536000');
    expect(versionedPrefetch.body).toEqual(audioBytes);

    const unpublished = await request(app)
      .patch(`/api/v1/admin/daily-recordings/${uploadedId}/published`)
      .set('Authorization', `Bearer ${token}`)
      .send({ isPublished: false });

    expect(unpublished.status).toBe(200);
    expect(unpublished.body.data.recording.isPublished).toBe(false);

    const hiddenFromPublicList = await request(app).get('/api/v1/daily-resonance/recordings');
    expect(hiddenFromPublicList.body.data.recordings).toEqual([]);

    const savedRecording = await DailyRecording.findById(uploadedId).select('audioFileId');
    if (!savedRecording) {
      throw new Error('Expected the uploaded recording to exist before deletion.');
    }
    expect(
      await DailyResonanceListening.countDocuments({ recordingId: uploadedId }),
    ).toBeGreaterThan(0);

    const deleted = await request(app)
      .delete(`/api/v1/admin/daily-recordings/${uploadedId}`)
      .set('Authorization', `Bearer ${token}`);

    expect(deleted.status).toBe(200);
    expect(deleted.body.message).toBe('Daily recording and its audio were deleted.');
    expect(await DailyRecording.findById(uploadedId)).toBeNull();
    expect(await DailyResonanceListening.countDocuments({ recordingId: uploadedId })).toBe(0);

    const database = mongoose.connection.db;
    if (!database) {
      throw new Error('The test database connection was lost before checking audio cleanup.');
    }
    const bucket = new mongoose.mongo.GridFSBucket(database, {
      bucketName: 'daily_recordings_audio',
    });
    expect(await bucket.find({ _id: savedRecording.audioFileId }).hasNext()).toBe(false);

    const deletedAudio = await request(app).get(
      `/api/v1/daily-resonance/recordings/${uploadedId}/audio`,
    );
    expect(deletedAudio.status).toBe(404);

    const repeatedDelete = await request(app)
      .delete(`/api/v1/admin/daily-recordings/${uploadedId}`)
      .set('Authorization', `Bearer ${token}`);
    expect(repeatedDelete.status).toBe(404);
  });
});
