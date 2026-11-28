import { Router } from 'express';
import { LocationController } from '../controllers/locationController';
import { searchRateLimiter } from '../middleware/rateLimiter';

const router = Router();
const controller = new LocationController();

router.get('/search', searchRateLimiter, (req, res, next) => controller.search(req, res, next));

export default router;
