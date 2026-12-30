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
    const pool = getDatabasePool();
    const [adminRes,auditRes] = await Promise.all([
      pool.query('SELECT COUNT(*)::int AS total, COUNT(*) FILTER (WHERE is_active=TRUE)::int AS active FROM admin_users'),
      pool.query("SELECT COUNT(*)::int AS total, COUNT(*) FILTER (WHERE action LIKE '%LOGIN%')::int AS logins FROM audit_logs")
    ]);
    return {totalAdmins:adminRes.rows[0].total,activeAdmins:adminRes.rows[0].active,
      totalAuditLogs:auditRes.rows[0].total,recentLoginsCount:auditRes.rows[0].logins};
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
