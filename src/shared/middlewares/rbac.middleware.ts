// ============================================================
// Shared Middleware: RBAC – Role-Based Access Control
// Usage: router.get('/...', authenticateAdmin, requireRoles(['SUPER_ADMIN']), handler)
// ============================================================

import { Response, NextFunction } from 'express';
import { AuthenticatedAdminRequest } from './admin.auth.middleware';

type AdminRole = 'SUPER_ADMIN' | 'HR_MANAGER' | 'RECRUITER';

export function requireRoles(allowedRoles: AdminRole[]) {
  return (req: AuthenticatedAdminRequest, res: Response, next: NextFunction): void => {
    if (!req.adminUser) {
      res.status(401).json({ success: false, message: 'Unauthorized.' });
      return;
    }

    if (!allowedRoles.includes(req.adminUser.role)) {
      res.status(403).json({
        success: false,
        message: `Access denied. Required role(s): ${allowedRoles.join(', ')}.`,
      });
      return;
    }

    next();
  };
}
