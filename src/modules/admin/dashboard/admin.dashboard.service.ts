// ============================================================
// Admin Dashboard – Service Layer
// Real database queries on `admin_users` and `audit_logs` tables
// ============================================================

import type { PageRequest } from '../../../shared/pagination';
import { auditLogsTable } from './admin.dashboard.table';
import { DashboardStats, ActivityLogEntry } from './admin.dashboard.types';
import { getDatabasePool } from '../../../database/connection';

class AdminDashboardService {
  async getStats(): Promise<DashboardStats> {
    const stats: DashboardStats = {
      totalAdmins: 1,
      activeAdmins: 1,
      totalAuditLogs: 0,
      recentLoginsCount: 0,
    };

    try {
      const pool = getDatabasePool();

      // Real query for admin users
      const adminRes = await pool.query(`
        SELECT 
          COUNT(*)::int AS total,
          COUNT(*) FILTER (WHERE is_active = TRUE)::int AS active
        FROM admin_users
      `);

      if (adminRes.rows[0]) {
        stats.totalAdmins = adminRes.rows[0].total || 1;
        stats.activeAdmins = adminRes.rows[0].active || 1;
      }

      // Real query for audit logs
      const auditRes = await pool.query(`
        SELECT 
          COUNT(*)::int AS total,
          COUNT(*) FILTER (WHERE action LIKE '%LOGIN%')::int AS logins
        FROM audit_logs
      `);

      if (auditRes.rows[0]) {
        stats.totalAuditLogs = auditRes.rows[0].total || 0;
        stats.recentLoginsCount = auditRes.rows[0].logins || 0;
      }
    } catch (err: any) {
      console.warn('[AdminDashboardService] Database query error:', err.message);
    }

    return stats;
  }

  async getRecentActivities(page: PageRequest, loginsOnly: boolean) {
    const logs = await auditLogsTable.getRecent(page, loginsOnly);
    const data: ActivityLogEntry[] = logs.data.map((log) => ({
      id: log.id,
      action: log.action,
      actorName: log.actorName,
      actorRole: log.actorRole,
      targetType: log.targetType,
      targetId: log.targetId,
      targetTitle: log.targetTitle,
      timestamp: log.timestamp,
      details: log.details || '',
    }));
    return { data, pagination: logs.pagination };
  }
}

export const adminDashboardService = new AdminDashboardService();
