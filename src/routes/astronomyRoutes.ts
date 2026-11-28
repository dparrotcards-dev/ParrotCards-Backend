import { Router } from 'express';
import { AstronomyController } from '../controllers/astronomyController';
import { optionalAuth } from '../middleware/authMiddleware';
import { aiComputeRateLimiter } from '../middleware/rateLimiter';

const router = Router();
const controller = new AstronomyController();

router.get('/:profileId', aiComputeRateLimiter, optionalAuth, (req, res, next) => controller.getCalculation(req, res, next));

export default router;
