import { Router } from 'express';
import { DailyRecordingController } from '../controllers/dailyRecordingController';
import { requireAuth } from '../middleware/authMiddleware';

const router = Router();
const controller = new DailyRecordingController();

router.get('/recordings', (req, res, next) => controller.getPublishedRecordings(req, res, next));
router.get('/recordings/:id/audio', (req, res, next) => controller.streamPublishedAudio(req, res, next));
router.get('/listening', requireAuth, (req, res, next) => controller.getListeningHistory(req, res, next));
router.put('/recordings/:id/listening', requireAuth, (req, res, next) =>
  controller.saveListeningProgress(req, res, next)
);

export default router;
