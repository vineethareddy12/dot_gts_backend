// ============================================================
// Admin Dashboard – Types
// Only properties corresponding to real system metrics & audit logs
// ============================================================

export interface DashboardStats {
  totalAdmins: number;
  activeAdmins: number;
  totalAuditLogs: number;
  recentLoginsCount: number;
}

export interface ActivityLogEntry {
  id: string;
  action: string;
  actorName: string;
  actorRole: string;
  targetType: string;
  targetId: string;
  targetTitle: string;
  timestamp: string;
  details: string;
}
