import { Router } from 'express';
import { AdminController } from '../controllers/adminController';
import { ContactMessageController } from '../controllers/contactMessageController';
import { DailyRecordingController, dailyRecordingUpload } from '../controllers/dailyRecordingController';
import { SankalpController } from '../controllers/sankalpController';
import { requireAdmin, requireSuperAdmin } from '../middleware/authMiddleware';
import { authRateLimiter, mediaWriteRateLimiter } from '../middleware/rateLimiter';

const router = Router();
const controller = new AdminController();
const messageController = new ContactMessageController();
const dailyRecordingController = new DailyRecordingController();
const sankalpController = new SankalpController();

// 1. Overview Dashboard Metrics
router.get('/stats', requireAdmin, (req, res, next) => controller.getDashboardStats(req, res, next));

// 2. User Management
router.get('/users', requireAdmin, (req, res, next) => controller.getUsers(req, res, next));
router.get('/users/:id', requireAdmin, (req, res, next) => controller.getUserDetails(req, res, next));
router.delete('/users/:id', requireAdmin, (req, res, next) => controller.deleteUser(req, res, next));

// 3. Deck Management
router.get('/decks', requireAdmin, (req, res, next) => controller.getDecks(req, res, next));
router.get('/decks/:id', requireAdmin, (req, res, next) => controller.getDeckDetails(req, res, next));

// 4. 55-Card Catalog Management
router.get('/cards', requireAdmin, (req, res, next) => controller.getCardsCatalog(req, res, next));
router.put('/cards/:id', requireAdmin, (req, res, next) => controller.updateCard(req, res, next));
router.patch('/cards/:id/access', requireSuperAdmin, (req, res, next) => controller.updateCardAccess(req, res, next));
router.delete('/cards/:id', requireAdmin, (req, res, next) => controller.deleteCard(req, res, next));

// 5. Payments & Verified Revenue
router.get('/payments', requireAdmin, (req, res, next) => controller.getPayments(req, res, next));
router.delete('/payments/:id', requireAdmin, (req, res, next) => controller.deletePayment(req, res, next));

// 6. Gemini AI Monitoring
router.get('/ai-monitoring', requireAdmin, (req, res, next) => controller.getAiMonitoring(req, res, next));

// 7. Astronomy Engine Monitoring
router.get('/astronomy', requireAdmin, (req, res, next) => controller.getAstronomyMonitoring(req, res, next));

// 8. Analytics Engine
router.get('/analytics', requireAdmin, (req, res, next) => controller.getAnalytics(req, res, next));

// 9. Operational System Diagnostics
router.get('/system', requireAdmin, (req, res, next) => controller.getSystemHealth(req, res, next));

// 10. Admin Accounts & Audit Logs
router.get('/admins', requireSuperAdmin, (req, res, next) => controller.getAdmins(req, res, next));
router.get('/audit-logs', requireAdmin, (req, res, next) => controller.getAuditLogs(req, res, next));

// 11. Admin Password Management
router.post('/change-password', authRateLimiter, requireAdmin, (req, res, next) => controller.changePassword(req, res, next));

// 12. Cosmic Store Product Management
router.post('/products', requireAdmin, (req, res, next) => controller.createProduct(req, res, next));
router.get('/products', requireAdmin, (req, res, next) => controller.getProducts(req, res, next));
router.put('/products/:id', requireAdmin, (req, res, next) => controller.updateProduct(req, res, next));
router.delete('/products/:id', requireAdmin, (req, res, next) => controller.deleteProduct(req, res, next));
router.patch('/products/:id/status', requireAdmin, (req, res, next) => controller.toggleProductStatus(req, res, next));
router.patch('/products/:id/stock', requireAdmin, (req, res, next) => controller.toggleProductStock(req, res, next));

// Daily Resonance Recordings
router.get('/daily-recordings', requireAdmin, (req, res, next) =>
  dailyRecordingController.getAdminRecordings(req, res, next)
);
router.post(
  '/daily-recordings',
  mediaWriteRateLimiter,
  requireAdmin,
  dailyRecordingUpload.single('audio'),
  (req, res, next) => dailyRecordingController.uploadRecording(req, res, next)
);
router.patch('/daily-recordings/:id/published', requireAdmin, (req, res, next) =>
  dailyRecordingController.setPublishedStatus(req, res, next)
);
router.put('/daily-recordings/:id', requireAdmin, (req, res, next) =>
  dailyRecordingController.updateRecordingMetadata(req, res, next)
);
router.delete('/daily-recordings/:id', requireAdmin, (req, res, next) =>
  dailyRecordingController.deleteRecording(req, res, next)
);

// Paid Sankalp registrations and their submitted mantra recordings
router.get('/sankalp', requireAdmin, (req, res, next) =>
  sankalpController.getAdminRegistrations(req, res, next)
);
router.get('/sankalp/:id/recording', requireAdmin, (req, res, next) =>
  sankalpController.streamAdminRecording(req, res, next)
);

// 13. Store Orders Management
router.get('/store-orders', requireAdmin, (req, res, next) => controller.getStoreOrders(req, res, next));
router.patch('/store-orders/:id/status', requireAdmin, (req, res, next) => controller.updateStoreOrderStatus(req, res, next));

// 14. Contact Messages Management
router.get('/messages', requireAdmin, (req, res, next) => messageController.getMessages(req, res, next));
router.patch('/messages/:id/reply', requireAdmin, (req, res, next) => messageController.replyToMessage(req, res, next));
router.patch('/messages/:id/status', requireAdmin, (req, res, next) => messageController.updateStatus(req, res, next));
router.delete('/messages/:id', requireAdmin, (req, res, next) => messageController.deleteMessage(req, res, next));

export default router;
