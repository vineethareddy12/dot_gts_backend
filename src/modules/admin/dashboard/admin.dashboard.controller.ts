// ============================================================
// Admin Dashboard – Controller (Phase 02)
// ============================================================

import { Request, Response, NextFunction } from 'express';
import { readPagination, PaginationError } from '../../../shared/pagination';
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
      const { page, pageSize, limit, kind } = req.query;
      if (kind !== undefined && kind !== 'all' && kind !== 'logins') throw new PaginationError('Invalid activity type.');
      const activities = await adminDashboardService.getRecentActivities(readPagination(page, pageSize ?? limit), kind === 'logins');
      res.status(200).json({ success: true, ...activities });
    } catch (err) {
      next(err);
    }
  },
};
