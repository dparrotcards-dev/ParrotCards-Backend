import { Router } from 'express';
import { DhamDishaController } from '../controllers/dhamDishaController';
import { optionalAuth } from '../middleware/authMiddleware';

const router = Router();
const controller = new DhamDishaController();

router.get('/summary', optionalAuth, (req, res, next) => controller.getSummary(req, res, next));
router.get('/my-horoscope', optionalAuth, (req, res, next) => controller.getMyHoroscope(req, res, next));
router.post('/calculate', optionalAuth, (req, res, next) => controller.calculateHoroscope(req, res, next));
router.post('/alignments', optionalAuth, (req, res, next) => controller.recordAlignment(req, res, next));
router.post('/listening', optionalAuth, (req, res, next) => controller.recordListening(req, res, next));

export default router;
