import { Router } from 'express';
import { SankalpController, sankalpAudioUpload } from '../controllers/sankalpController';
import { requireAuth } from '../middleware/authMiddleware';
import { paymentRateLimiter } from '../middleware/rateLimiter';

const router = Router();
const controller = new SankalpController();

router.get('/status', requireAuth, (req, res, next) =>
  controller.getMyStatus(req, res, next),
);

router.post(
  '/create-order',
  paymentRateLimiter,
  requireAuth,
  (req, res, next) => controller.createOrder(req, res, next),
);

router.post(
  '/recording',
  paymentRateLimiter,
  requireAuth,
  sankalpAudioUpload.single('audio'),
  (req, res, next) => controller.submitRecording(req, res, next),
);

router.post('/verify', paymentRateLimiter, requireAuth, (req, res, next) =>
  controller.verifyPayment(req, res, next),
);

export default router;
