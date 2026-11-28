import { Router } from 'express';
import { InterpretationController } from '../controllers/interpretationController';
import { optionalAuth } from '../middleware/authMiddleware';
import { aiComputeRateLimiter } from '../middleware/rateLimiter';

const router = Router();
const controller = new InterpretationController();

router.post('/cards/:key/interpretation', aiComputeRateLimiter, optionalAuth, (req, res, next) => controller.getCardInterpretation(req, res, next));
router.get('/decks/:id/avatar', aiComputeRateLimiter, optionalAuth, (req, res, next) => controller.getSovereignAvatar(req, res, next));

export default router;
