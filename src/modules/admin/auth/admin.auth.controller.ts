// ============================================================
// Admin Auth – Controller (Phase 02)
// Thin layer: validates input, delegates to service, responds.
// ============================================================

import { Request, Response } from 'express';
import { AuthenticatedAdminRequest } from '../../../shared/middlewares/admin.auth.middleware';
import { adminAuthService } from './admin.auth.service';

export const adminAuthController = {
  /**
   * POST /api/v1/admin/auth/login
   */
  async login(req: Request, res: Response): Promise<void> {
    try {
      const { email, password } = req.body;
      if (!email || !password) {
        res.status(400).json({ success: false, message: 'Email and password are required.' });
        return;
      }
      const result = await adminAuthService.login({ email, password });
      res.status(200).json({ success: true, message: 'Authentication successful.', data: result });
    } catch (err: any) {
      res.status(err.statusCode || 500).json({ success: false, message: err.message });
    }
  },

  /**
   * GET /api/v1/admin/auth/me
   */
  async me(req: AuthenticatedAdminRequest, res: Response): Promise<void> {
    if (!req.adminUser) {
      res.status(401).json({ success: false, message: 'Unauthorized.' });
      return;
    }
    const { id, name, email, role, lastLoginAt } = req.adminUser;
    res.status(200).json({ success: true, data: { id, name, email, role, lastLoginAt } });
  },

  /**
   * PUT /api/v1/admin/auth/profile
   */
  async updateProfile(req: AuthenticatedAdminRequest, res: Response): Promise<void> {
    if (!req.adminUser) {
      res.status(401).json({ success: false, message: 'Unauthorized.' });
      return;
    }
    try {
      const updated = await adminAuthService.updateProfile(req.adminUser.email, req.body.name);
      res.status(200).json({ success: true, message: 'Profile updated.', data: updated });
    } catch (err: any) {
      res.status(err.statusCode || 500).json({ success: false, message: err.message });
    }
  },

  /**
   * POST /api/v1/admin/auth/change-password
   */
  async changePassword(req: AuthenticatedAdminRequest, res: Response): Promise<void> {
    if (!req.adminUser) {
      res.status(401).json({ success: false, message: 'Unauthorized.' });
      return;
    }
    try {
      const { currentPassword, newPassword } = req.body;
      await adminAuthService.changePassword(req.adminUser.email, currentPassword, newPassword);
      res.status(200).json({ success: true, message: 'Password updated successfully.' });
    } catch (err: any) {
      res.status(err.statusCode || 500).json({ success: false, message: err.message });
    }
  },

  /**
   * POST /api/v1/admin/auth/logout
   */
  async logout(req: AuthenticatedAdminRequest, res: Response): Promise<void> {
    if (req.adminUser) {
      await adminAuthService.logoutAudit(
        req.adminUser.id,
        req.adminUser.name,
        req.adminUser.email,
        req.adminUser.role
      );
    }
    res.status(200).json({ success: true, message: 'Signed out successfully.' });
  },
};
