// =====================================================================
// Admin Auth Module – Table Definition & Database Operations (Phase 02)
// Table: `admin_users`
// =====================================================================

import bcrypt from 'bcryptjs';
import { getDatabasePool } from '../../../database/connection';
import { env } from '../../../config/env';

export interface AdminUserRecord {
  id: string;
  name: string;
  email: string;
  passwordHash: string;
  role: 'SUPER_ADMIN' | 'HR_MANAGER' | 'RECRUITER';
  avatarUrl?: string;
  isActive: boolean;
  lastLoginAt?: string;
  createdAt: string;
  updatedAt: string;
}

// In-memory fallback if PostgreSQL is not yet connected
const inMemoryAdmins: Map<string, AdminUserRecord> = new Map();

function initInMemoryFallback() {
  if (inMemoryAdmins.size === 0) {
    const salt = bcrypt.genSaltSync(10);
    const passwordHash = bcrypt.hashSync(env.DEFAULT_ADMIN_PASSWORD, salt);
    const defaultAdmin: AdminUserRecord = {
      id: 'admin_master_001',
      name: env.DEFAULT_ADMIN_NAME,
      email: env.DEFAULT_ADMIN_EMAIL.toLowerCase().trim(),
      passwordHash,
      role: 'SUPER_ADMIN',
      isActive: true,
      lastLoginAt: new Date().toISOString(),
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    inMemoryAdmins.set(defaultAdmin.email, defaultAdmin);
  }
}

initInMemoryFallback();

/**
 * Creates the `admin_users` table in PostgreSQL if it does not already exist.
 */
export async function initAdminUsersTable(): Promise<void> {
  const sql = `
    CREATE TABLE IF NOT EXISTS admin_users (
      id VARCHAR(64) PRIMARY KEY,
      name VARCHAR(120) NOT NULL,
      email VARCHAR(180) UNIQUE NOT NULL,
      password_hash VARCHAR(255) NOT NULL,
      role VARCHAR(32) NOT NULL DEFAULT 'SUPER_ADMIN' CHECK (role IN ('SUPER_ADMIN', 'HR_MANAGER', 'RECRUITER')),
      avatar_url TEXT,
      is_active BOOLEAN NOT NULL DEFAULT TRUE,
      last_login_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS idx_admin_users_email ON admin_users(email);
  `;

  try {
    const pool = getDatabasePool();
    await pool.query(sql);

    // Seed default master admin if empty
    const salt = bcrypt.genSaltSync(10);
    const passwordHash = bcrypt.hashSync(env.DEFAULT_ADMIN_PASSWORD, salt);
    await pool.query(
      `INSERT INTO admin_users (id, name, email, password_hash, role, is_active)
       VALUES ($1, $2, $3, $4, 'SUPER_ADMIN', TRUE)
       ON CONFLICT (email) DO NOTHING`,
      ['admin_master_001', env.DEFAULT_ADMIN_NAME, env.DEFAULT_ADMIN_EMAIL, passwordHash]
    );
  } catch (err: any) {
    // If DB is offline, in-memory fallback handles requests
  }
}

export const adminUsersTable = {
  /**
   * SELECT * FROM admin_users WHERE LOWER(email) = LOWER($1)
   */
  async findByEmail(email: string): Promise<AdminUserRecord | null> {
    const normalized = email.toLowerCase().trim();
    try {
      const pool = getDatabasePool();
      const res = await pool.query(
        `SELECT id, name, email, password_hash AS "passwordHash", role, avatar_url AS "avatarUrl",
                is_active AS "isActive", last_login_at AS "lastLoginAt", created_at AS "createdAt",
                updated_at AS "updatedAt"
         FROM admin_users 
         WHERE LOWER(email) = LOWER($1) AND is_active = TRUE`,
        [normalized]
      );
      if (res.rows.length > 0) {
        return res.rows[0] as AdminUserRecord;
      }
    } catch {
      // In-memory fallback
    }
    return inMemoryAdmins.get(normalized) || null;
  },

  /**
   * UPDATE admin_users SET last_login_at = NOW() WHERE email = $1
   */
  async updateLastLogin(email: string): Promise<void> {
    const normalized = email.toLowerCase().trim();
    const now = new Date().toISOString();
    try {
      const pool = getDatabasePool();
      await pool.query(
        `UPDATE admin_users SET last_login_at = $1, updated_at = $1 WHERE LOWER(email) = LOWER($2)`,
        [now, normalized]
      );
    } catch {
      // In-memory fallback
    }
    const admin = inMemoryAdmins.get(normalized);
    if (admin) {
      admin.lastLoginAt = now;
      admin.updatedAt = now;
    }
  },

  /**
   * UPDATE admin_users SET name = $1 WHERE email = $2
   */
  async updateProfile(email: string, name: string): Promise<AdminUserRecord | null> {
    const normalized = email.toLowerCase().trim();
    const now = new Date().toISOString();
    try {
      const pool = getDatabasePool();
      const res = await pool.query(
        `UPDATE admin_users 
         SET name = $1, updated_at = $2 
         WHERE LOWER(email) = LOWER($3)
         RETURNING id, name, email, role, last_login_at AS "lastLoginAt"`,
        [name.trim(), now, normalized]
      );
      if (res.rows.length > 0) {
        return res.rows[0] as AdminUserRecord;
      }
    } catch {
      // In-memory fallback
    }
    const admin = inMemoryAdmins.get(normalized);
    if (admin) {
      admin.name = name.trim();
      admin.updatedAt = now;
      return admin;
    }
    return null;
  },

  /**
   * UPDATE admin_users SET password_hash = $1 WHERE email = $2
   */
  async updatePassword(email: string, passwordHash: string): Promise<boolean> {
    const normalized = email.toLowerCase().trim();
    const now = new Date().toISOString();
    try {
      const pool = getDatabasePool();
      await pool.query(
        `UPDATE admin_users SET password_hash = $1, updated_at = $2 WHERE LOWER(email) = LOWER($3)`,
        [passwordHash, now, normalized]
      );
      return true;
    } catch {
      // In-memory fallback
    }
    const admin = inMemoryAdmins.get(normalized);
    if (admin) {
      admin.passwordHash = passwordHash;
      admin.updatedAt = now;
      return true;
    }
    return false;
  },
};
