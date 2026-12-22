// ============================================================
// Admin Auth – Service Layer (Phase 02)
// Uses `adminUsersTable` and `auditLogsTable` directly
// ============================================================

import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { adminUsersTable } from './admin.auth.table';
import { auditLogsTable } from '../dashboard/admin.dashboard.table';
import { env } from '../../../config/env';
import { AdminLoginPayload, AdminAuthResponse } from './admin.auth.types';

class AdminAuthService {
  /**
   * Authenticates administrator by querying the `admin_users` table
   */
  async login(payload: AdminLoginPayload): Promise<AdminAuthResponse> {
    const { email, password } = payload;

    // 1. Query `admin_users` table
    const admin = await adminUsersTable.findByEmail(email);
    if (!admin) {
      throw Object.assign(
        new Error(`Unauthorized: No administrator profile registered for "${email}".`),
        { statusCode: 401 }
      );
    }

    // 2. Validate bcrypt password against `admin_users.password_hash`
    const isMatch = bcrypt.compareSync(password, admin.passwordHash);
    if (!isMatch) {
      throw Object.assign(
        new Error('Invalid master password. Please verify your credentials.'),
        { statusCode: 401 }
      );
    }

    // 3. Update `last_login_at` in `admin_users` table
    await adminUsersTable.updateLastLogin(admin.email);

    // 4. Record entry in `audit_logs` table
    await auditLogsTable.insert({
      category: 'AUTH',
      action: 'LOGIN',
      actorId: admin.id,
      actorName: admin.name,
      actorRole: admin.role,
      targetType: 'ADMIN_USER',
      targetId: admin.id,
      targetTitle: admin.email,
      details: 'Administrator signed in',
    });

    // 5. Sign JWT session token
    const token = jwt.sign(
      { id: admin.id, email: admin.email, role: admin.role },
      env.JWT_SECRET,
      { expiresIn: env.JWT_EXPIRES_IN as jwt.SignOptions['expiresIn'] }
    );

    return {
      token,
      user: {
        id: admin.id,
        name: admin.name,
        email: admin.email,
        role: admin.role,
        lastLoginAt: new Date().toISOString(),
      },
    };
  }

  /**
   * Updates profile name in `admin_users` table
   */
  async updateProfile(email: string, name: string) {
    if (!name || !name.trim()) {
      throw Object.assign(new Error('Name cannot be empty.'), { statusCode: 400 });
    }
    return await adminUsersTable.updateProfile(email, name.trim());
  }

  /**
   * Updates password hash in `admin_users` table
   */
  async changePassword(email: string, currentPassword: string, newPassword: string) {
    if (!currentPassword || !newPassword) {
      throw Object.assign(
        new Error('Both current and new passwords are required.'),
        { statusCode: 400 }
      );
    }
    if (newPassword.length < 6) {
      throw Object.assign(
        new Error('New password must be at least 6 characters.'),
        { statusCode: 400 }
      );
    }

    const admin = await adminUsersTable.findByEmail(email);
    if (!admin) {
      throw Object.assign(new Error('Administrator not found.'), { statusCode: 404 });
    }

    const isMatch = bcrypt.compareSync(currentPassword, admin.passwordHash);
    if (!isMatch) {
      throw Object.assign(
        new Error('Current password is incorrect.'),
        { statusCode: 400 }
      );
    }

    const salt = bcrypt.genSaltSync(10);
    const passwordHash = bcrypt.hashSync(newPassword, salt);
    await adminUsersTable.updatePassword(email, passwordHash);

    await auditLogsTable.insert({
      category: 'AUTH',
      action: 'PASSWORD_CHANGED',
      actorId: admin.id,
      actorName: admin.name,
      actorRole: admin.role,
      targetType: 'ADMIN_USER',
      targetId: admin.id,
      targetTitle: admin.email,
      details: 'Password updated',
    });
  }

  /**
   * Inserts logout record in `audit_logs` table
   */
  async logoutAudit(adminId: string, adminName: string, adminEmail: string, adminRole: 'SUPER_ADMIN' | 'HR_MANAGER' | 'RECRUITER') {
    await auditLogsTable.insert({
      category: 'AUTH',
      action: 'LOGOUT',
      actorId: adminId,
      actorName: adminName,
      actorRole: adminRole,
      targetType: 'ADMIN_USER',
      targetId: adminId,
      targetTitle: adminEmail,
      details: 'Administrator signed out',
    });
  }
}

export const adminAuthService = new AdminAuthService();
