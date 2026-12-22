// ============================================================
// Admin Dashboard – Routes (Phase 02)
// Mounted at: /api/v1/admin/dashboard
// ============================================================

import { Router } from 'express';
import { adminDashboardController } from './admin.dashboard.controller';
import { authenticateAdmin } from '../../../shared/middlewares/admin.auth.middleware';

const router = Router();

router.get('/stats', authenticateAdmin, adminDashboardController.getStats);
router.get('/recent-activity', authenticateAdmin, adminDashboardController.getRecentActivities);

export default router;
