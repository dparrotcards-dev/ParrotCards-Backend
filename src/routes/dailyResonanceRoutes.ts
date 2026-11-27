import { Router } from 'express';
import { DailyRecordingController } from '../controllers/dailyRecordingController';
import { requireAuth } from '../middleware/authMiddleware';

const router = Router();
const resonanceController = new DailyRecordingController();

router.get('/recordings', (req, res, next) => resonanceController.getPublishedRecordings(req, res, next));
router.get('/recordings/:id/audio', (req, res, next) => resonanceController.streamPublishedAudio(req, res, next));
router.get('/listening', requireAuth, (req, res, next) => resonanceController.getListeningHistory(req, res, next));
router.put('/recordings/:id/listening', requireAuth, (req, res, next) =>
  resonanceController.saveListeningProgress(req, res, next)
);

export default router;
