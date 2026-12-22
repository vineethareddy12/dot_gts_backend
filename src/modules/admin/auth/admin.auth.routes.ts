// ============================================================
// Admin Auth – Routes (Phase 02)
// Mounted at: /api/v1/admin/auth
// ============================================================

import { Router } from 'express';
import { adminAuthController } from './admin.auth.controller';
import { authenticateAdmin } from '../../../shared/middlewares/admin.auth.middleware';

const router = Router();

// Public
router.post('/login', adminAuthController.login);

// Protected
router.get('/me', authenticateAdmin, adminAuthController.me);
router.put('/profile', authenticateAdmin, adminAuthController.updateProfile);
router.post('/change-password', authenticateAdmin, adminAuthController.changePassword);
router.post('/logout', authenticateAdmin, adminAuthController.logout);

export default router;
