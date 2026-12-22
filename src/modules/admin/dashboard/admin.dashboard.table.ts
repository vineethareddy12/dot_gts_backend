// =====================================================================
// Admin Dashboard Module – Table Definition & Database Operations (Phase 02)
// Table: `audit_logs`
// =====================================================================

import { pageMetadata, type PageRequest } from '../../../shared/pagination';
import { getDatabasePool } from '../../../database/connection';

export interface AuditRecord {
  id: string;
  category: 'AUTH' | 'JOB' | 'APPLICATION' | 'OFFER' | 'SERVICE' | 'ENQUIRY' | 'EMPLOYEE' | 'ID_CARD';
  action: string;
  actorId: string;
  actorName: string;
  actorRole: 'SUPER_ADMIN' | 'HR_MANAGER' | 'RECRUITER';
  targetType: string;
  targetId: string;
  targetTitle: string;
  details?: string;
  ipAddress?: string;
  userAgent?: string;
  timestamp: string;
}

// In-memory fallback if PostgreSQL is not yet connected
const inMemoryLogs: AuditRecord[] = [
  {
    id: 'act_001',
    category: 'AUTH',
    action: 'ADMIN_LOGIN_SUCCESS',
    actorId: 'admin_master_001',
    actorName: 'GTS Principal Administrator',
    actorRole: 'SUPER_ADMIN',
    targetType: 'ADMIN_USER',
    targetId: 'admin_master_001',
    targetTitle: 'admin@gtsinfo.in',
    details: 'Initial system administrator initialized',
    timestamp: new Date().toISOString(),
  },
];

/**
 * Creates the `audit_logs` table in PostgreSQL if it does not already exist.
 */
export async function initAuditLogsTable(): Promise<void> {
  const sql = `
    CREATE TABLE IF NOT EXISTS audit_logs (
      id VARCHAR(64) PRIMARY KEY,
      category VARCHAR(32) NOT NULL CHECK (category IN ('AUTH', 'JOB', 'APPLICATION', 'OFFER', 'SERVICE', 'ENQUIRY', 'EMPLOYEE', 'ID_CARD')),
      action VARCHAR(64) NOT NULL,
      actor_id VARCHAR(64) NOT NULL,
      actor_name VARCHAR(120) NOT NULL,
      actor_role VARCHAR(32) NOT NULL,
      target_type VARCHAR(64) NOT NULL,
      target_id VARCHAR(64) NOT NULL,
      target_title VARCHAR(255) NOT NULL,
      details TEXT,
      ip_address VARCHAR(45),
      user_agent TEXT,
      timestamp TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS idx_audit_logs_timestamp ON audit_logs(timestamp DESC);
    CREATE INDEX IF NOT EXISTS idx_audit_logs_category ON audit_logs(category);
  `;

  try {
    const pool = getDatabasePool();
    await pool.query(sql);
  } catch (err: any) {
    // In-memory fallback handles requests
  }
}

export const auditLogsTable = {
  /**
   * INSERT INTO audit_logs (...) VALUES (...)
   */
  async insert(entry: Omit<AuditRecord, 'id' | 'timestamp'>): Promise<AuditRecord> {
    const record: AuditRecord = {
      id: `act_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
      timestamp: new Date().toISOString(),
      ...entry,
    };

    try {
      const pool = getDatabasePool();
      await pool.query(
        `INSERT INTO audit_logs (id, category, action, actor_id, actor_name, actor_role,
                                 target_type, target_id, target_title, details, ip_address, user_agent, timestamp)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
        [
          record.id,
          record.category,
          record.action,
          record.actorId,
          record.actorName,
          record.actorRole,
          record.targetType,
          record.targetId,
          record.targetTitle,
          record.details || null,
          record.ipAddress || null,
          record.userAgent || null,
          record.timestamp,
        ]
      );
    } catch {
      // In-memory fallback
    }

    inMemoryLogs.unshift(record);
    return record;
  },

  async getRecent(page: PageRequest, loginsOnly: boolean) {
    try {
      const pool = getDatabasePool();
      const where = loginsOnly ? "WHERE action LIKE '%LOGIN%'" : '';
      const [count, res] = await Promise.all([
        pool.query('SELECT COUNT(*)::int AS total FROM audit_logs ' + where),
        pool.query('SELECT id, category, action, actor_id AS "actorId", actor_name AS "actorName",' +
          'actor_role AS "actorRole", target_type AS "targetType", target_id AS "targetId",' +
          'target_title AS "targetTitle", details, timestamp FROM audit_logs ' + where +
          ' ORDER BY timestamp DESC, id ASC LIMIT $1 OFFSET $2', [page.pageSize, page.offset]),
      ]);
      return { data: res.rows as AuditRecord[], pagination: pageMetadata(page, count.rows[0].total) };
    } catch {
      const records = loginsOnly ? inMemoryLogs.filter((record) => record.action.includes('LOGIN')) : inMemoryLogs;
      return { data: records.slice(page.offset, page.offset + page.pageSize), pagination: pageMetadata(page, records.length) };
    }
  },
};
