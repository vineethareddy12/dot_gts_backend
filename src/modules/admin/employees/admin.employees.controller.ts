// =====================================================================
// Employee Management – Controller (Phase 03)
// =====================================================================

import { Request, Response } from 'express';
import { readPagination, queryString } from '../../../shared/pagination';
import { adminEmployeeService } from './admin.employees.service';
import { AuthenticatedAdminRequest } from '../../../shared/middlewares/admin.auth.middleware';

export const adminEmployeeController = {
  /**
   * GET /api/v1/admin/employees
   */
  async list(req: Request, res: Response): Promise<void> {
    try {
      const { search, department, status, idCardStatus, page, pageSize, limit } = req.query;
      const data = await adminEmployeeService.getEmployees({
        search: queryString(search, 'search'),
        department: queryString(department, 'department', 120),
        status: queryString(status, 'status', 32),
        idCardStatus: queryString(idCardStatus, 'idCardStatus', 32),
        pagination: readPagination(page, pageSize ?? limit),
      });
      res.status(200).json({ success: true, data });
    } catch (err: any) {
      res.status(err.statusCode || 500).json({ success: false, message: err.message });
    }
  },

  /**
   * GET /api/v1/admin/employees/departments
   */
  async departments(req: Request, res: Response): Promise<void> {
    try {
      const { page, pageSize, q } = req.query;
      const result = await adminEmployeeService.getDepartments(readPagination(page, pageSize), queryString(q, 'q', 120));
      res.status(200).json({ success: true, ...result });
    } catch (err: any) {
      res.status(err.statusCode || 500).json({ success: false, message: err.message });
    }
  },

  /**
   * GET /api/v1/admin/employees/:id
   */
  async getById(req: Request, res: Response): Promise<void> {
    try {
      const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
      const data = await adminEmployeeService.getEmployeeById(id);
      if (!data) {
        res.status(404).json({ success: false, message: 'Employee not found.' });
        return;
      }
      res.status(200).json({ success: true, data });
    } catch (err: any) {
      res.status(err.statusCode || 500).json({ success: false, message: err.message });
    }
  },

  /**
   * POST /api/v1/admin/employees
   */
  async create(req: AuthenticatedAdminRequest, res: Response): Promise<void> {
    try {
      const employee = await adminEmployeeService.createEmployee(req.body, req.adminUser);
      res.status(201).json({ success: true, message: 'Employee created successfully.', data: employee });
    } catch (err: any) {
      res.status(err.statusCode || 400).json({ success: false, message: err.message });
    }
  },

  /**
   * PUT /api/v1/admin/employees/:id
   */
  async update(req: AuthenticatedAdminRequest, res: Response): Promise<void> {
    try {
      const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
      const employee = await adminEmployeeService.updateEmployee(id, req.body, req.adminUser);
      res.status(200).json({ success: true, message: 'Employee updated successfully.', data: employee });
    } catch (err: any) {
      res.status(err.statusCode || 400).json({ success: false, message: err.message });
    }
  },

  /**
   * POST /api/v1/admin/employees/:id/approve
   */
  async approve(req: AuthenticatedAdminRequest, res: Response): Promise<void> {
    try {
      const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
      const { customCode } = req.body || {};
      const employee = await adminEmployeeService.approveEmployee(id, customCode, req.adminUser);
      res.status(200).json({ success: true, message: 'Employee approved with permanent ID.', data: employee });
    } catch (err: any) {
      res.status(err.statusCode || 400).json({ success: false, message: err.message });
    }
  },

  /**
   * POST /api/v1/admin/employees/:id/reject
   */
  async reject(req: AuthenticatedAdminRequest, res: Response): Promise<void> {
    try {
      const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
      const { reason } = req.body || {};
      const employee = await adminEmployeeService.rejectEmployee(id, reason, req.adminUser);
      res.status(200).json({ success: true, message: 'Employee application rejected.', data: employee });
    } catch (err: any) {
      res.status(err.statusCode || 400).json({ success: false, message: err.message });
    }
  },

  /**
   * DELETE /api/v1/admin/employees/:id
   */
  async delete(req: AuthenticatedAdminRequest, res: Response): Promise<void> {
    try {
      const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
      const result = await adminEmployeeService.deleteEmployee(id, req.adminUser);
      res.status(200).json({ success: true, message: 'Employee permanently deleted from database.', data: result });
    } catch (err: any) {
      res.status(err.statusCode || 400).json({ success: false, message: err.message });
    }
  },

  /**
   * POST /api/v1/admin/employees/:id/assign-code
   */
  async assignCode(req: AuthenticatedAdminRequest, res: Response): Promise<void> {
    try {
      const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
      const { customCode, autoGenerate } = req.body || {};
      const employee = await adminEmployeeService.assignOrUpdateCode(id, { customCode, autoGenerate }, req.adminUser);
      res.status(200).json({ success: true, message: `ID Code updated to ${employee.employeeCode}.`, data: employee });
    } catch (err: any) {
      res.status(err.statusCode || 400).json({ success: false, message: err.message });
    }
  },

  /**
   * POST /api/v1/admin/employees/resequence
   */
  async resequence(req: AuthenticatedAdminRequest, res: Response): Promise<void> {
    try {
      const { year } = req.body || {};
      const result = await adminEmployeeService.resequenceCodes(year ? parseInt(year, 10) : undefined, req.adminUser);
      res.status(200).json({ success: true, message: result.message, data: result });
    } catch (err: any) {
      res.status(err.statusCode || 500).json({ success: false, message: err.message });
    }
  },

  /**
   * POST /api/v1/admin/employees/:id/send-email (Manual Send/Resend Digital Card)
   */
  async sendCardEmail(req: AuthenticatedAdminRequest, res: Response): Promise<void> {
    try {
      const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
      const result = await adminEmployeeService.sendCardEmail(id, req.adminUser);
      res.status(200).json({ success: true, message: result.message, data: result });
    } catch (err: any) {
      res.status(err.statusCode || 500).json({ success: false, message: err.message });
    }
  },

  /**
   * POST /api/v1/admin/employees/:id/generate-card
   */
  async generateCard(req: AuthenticatedAdminRequest, res: Response): Promise<void> {
    try {
      const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
      const card = await adminEmployeeService.generateIdCard(id, req.adminUser);
      res.status(200).json({ success: true, message: 'Digital ID card generated successfully.', data: card });
    } catch (err: any) {
      res.status(err.statusCode || 400).json({ success: false, message: err.message });
    }
  },

  /**
   * POST /api/v1/onboarding/submit (Public Self-Service)
   */
  async submitSelfService(req: Request, res: Response): Promise<void> {
    try {
      const employee = await adminEmployeeService.submitSelfService(req.body);
      res.status(201).json({
        success: true,
        message: 'Your onboarding details and photo have been submitted successfully. HR will review and issue your digital ID card.',
        data: employee,
      });
    } catch (err: any) {
      res.status(err.statusCode || 400).json({ success: false, message: err.message });
    }
  },
  async verifyCard(req: Request, res: Response): Promise<void> {
    try {
      const token = Array.isArray(req.params.token) ? req.params.token[0] : req.params.token;
      const result = await adminEmployeeService.verifyCardByToken(token);
      res.status(200).json({ success: true, data: result });
    } catch (err: any) {
      res.status(err.statusCode || 500).json({ success: false, message: err.message });
    }
  },
};
