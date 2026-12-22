// ============================================================
// Shared Middleware: Admin JWT Authentication (Phase 02)
// Direct query to `admin_users` table
// ============================================================

import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { env } from '../../config/env';
import { adminUsersTable, AdminUserRecord } from '../../modules/admin/auth/admin.auth.table';

export interface AuthenticatedAdminRequest extends Request {
  adminUser?: AdminUserRecord;
}

export async function authenticateAdmin(
  req: AuthenticatedAdminRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  const authHeader = req.headers.authorization;

  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({
      success: false,
      message: 'Access denied. Missing or invalid Authorization header.',
    });
    return;
  }

  const token = authHeader.split(' ')[1];

  try {
    const decoded = jwt.verify(token, env.JWT_SECRET) as {
      id: string;
      email: string;
      role: 'SUPER_ADMIN' | 'HR_MANAGER' | 'RECRUITER';
    };

    const admin = await adminUsersTable.findByEmail(decoded.email);
    if (!admin) {
      res.status(401).json({
        success: false,
        message: 'Unauthorized: Administrator account not found or suspended.',
      });
      return;
    }

    req.adminUser = admin;
    next();
  } catch {
    res.status(401).json({
      success: false,
      message: 'Session token has expired or is invalid. Please sign in again.',
    });
  }
}
