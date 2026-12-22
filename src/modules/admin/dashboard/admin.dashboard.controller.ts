// ============================================================
// Admin Dashboard – Controller (Phase 02)
// ============================================================

import { Request, Response, NextFunction } from 'express';
import { adminDashboardService } from './admin.dashboard.service';

export const adminDashboardController = {
  /**
   * GET /api/v1/admin/dashboard/stats
   */
  async getStats(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const stats = await adminDashboardService.getStats();
      res.status(200).json({ success: true, data: stats });
    } catch (err) {
      next(err);
    }
  },

  /**
   * GET /api/v1/admin/dashboard/recent-activity
   */
  async getRecentActivities(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const limit = parseInt(req.query.limit as string) || 15;
      const activities = await adminDashboardService.getRecentActivities(limit);
      res.status(200).json({ success: true, data: activities });
    } catch (err) {
      next(err);
    }
  },
};
