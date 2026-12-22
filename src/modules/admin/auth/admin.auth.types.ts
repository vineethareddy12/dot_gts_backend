// ============================================================
// Admin Auth – Shared Types (Phase 02)
// ============================================================

export interface AdminLoginPayload {
  email: string;
  password: string;
}

export interface AdminTokenPayload {
  id: string;
  email: string;
  role: 'SUPER_ADMIN' | 'HR_MANAGER' | 'RECRUITER';
}

export interface AdminAuthResponse {
  token: string;
  user: {
    id: string;
    name: string;
    email: string;
    role: 'SUPER_ADMIN' | 'HR_MANAGER' | 'RECRUITER';
    lastLoginAt: string;
  };
}
