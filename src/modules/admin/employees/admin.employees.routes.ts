// =====================================================================
// Employee Management – Routes (Option 1 Focused)
// Strictly essential endpoints for Option 1:
// 1. GET  /                - List employees & filter
// 2. POST /:id/approve     - Approve & issue ID card with QR token
// 3. POST /bulk-import     - Bulk import via Excel/JSON
// =====================================================================

import { Router } from 'express';
import { adminEmployeeController } from './admin.employees.controller';
import { authenticateAdmin } from '../../../shared/middlewares/admin.auth.middleware';

const router = Router();

// Employee directory listing
router.get('/', authenticateAdmin, adminEmployeeController.list);

// Create employee
router.post('/', authenticateAdmin, adminEmployeeController.create);

// Get departments list
router.get('/departments', authenticateAdmin, adminEmployeeController.departments);

// Resequence / arrange employee codes sequentially
router.post('/resequence', authenticateAdmin, adminEmployeeController.resequence);

// Single employee details
router.get('/:id', authenticateAdmin, adminEmployeeController.getById);

// Update employee details
router.put('/:id', authenticateAdmin, adminEmployeeController.update);

// Single-click approval & permanent ID + QR card issuance (supports optional manual custom code)
router.post('/:id/approve', authenticateAdmin, adminEmployeeController.approve);

// Reject employee application
router.post('/:id/reject', authenticateAdmin, adminEmployeeController.reject);

// Assign manual custom code or auto-generate code on demand
router.post('/:id/assign-code', authenticateAdmin, adminEmployeeController.assignCode);

// Permanently delete employee from database
router.delete('/:id', authenticateAdmin, adminEmployeeController.delete);

// Manual email dispatch for Digital ID Card
router.post('/:id/send-email', authenticateAdmin, adminEmployeeController.sendCardEmail);

export default router;
