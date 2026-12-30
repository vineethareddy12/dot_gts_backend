// =====================================================================
// Employee Management – Service Layer (Phase 03)
// Handles:
//  - Directory listing & multi-facet filtering
//  - Single onboarding with sequential ID generation (GTS-2026-XXXX)
//  - Bulk Excel/JSON import with batch accounting
//  - Digital ID card generation & QR token assignment
//  - Status transitions (Approve, Suspend, Activate, Revoke)
//  - Public QR verification lookup
// =====================================================================

import crypto from 'crypto';
import { pageMetadata, type PageRequest } from '../../../shared/pagination';
import { getDatabasePool } from '../../../database/connection';
import { generateNextEmployeeCode, resequenceEmployeeCodes, EmployeeRecord } from './admin.employees.table';
import { auditLogsTable } from '../dashboard/admin.dashboard.table';
import { mailService } from '../../../shared/services/mail.service';

export interface CreateEmployeeDTO {
  fullName: string;
  email: string;
  phone?: string;
  department: string;
  designation: string;
  employmentType?: 'Full-Time' | 'Part-Time' | 'Contract' | 'Intern';
  joiningDate: string;
  location?: string;
  reportingManager?: string;
  bloodGroup?: string;
  emergencyContact?: string;
  avatarUrl?: string;
  status?: 'ACTIVE' | 'PENDING';
}

export interface EmployeeFilterQuery {
  search?: string;
  department?: string;
  status?: string;
  idCardStatus?: string;
  pagination: PageRequest;
}

class AdminEmployeeService {
  private async linkedHrOnly(id:string,actor?:{role?:string}) {
    const pool=getDatabasePool();
    const linked=await pool.query('SELECT 1 FROM applicant_onboarding WHERE employee_id=$1',[id]);
    if(linked.rows.length && !['SUPER_ADMIN','HR_MANAGER'].includes(actor?.role??''))throw Object.assign(new Error('Only HR or a super administrator may manage a recruitment-linked employee.'),{statusCode:403});
    return linked.rows.length>0;
  }

  /**
   * Get paginated employees with filters
   */
  async getEmployees(query: EmployeeFilterQuery) {
    const pool = getDatabasePool();
    const { pageSize, offset } = query.pagination;

    const conditions: string[] = [];
    const values: any[] = [];
    let idx = 1;

    if (query.search?.trim()) {
      conditions.push(`(full_name ILIKE $${idx} OR email ILIKE $${idx} OR employee_code ILIKE $${idx})`);
      values.push(`%${query.search.trim()}%`);
      idx++;
    }

    if (query.department && query.department !== 'ALL') {
      conditions.push(`department = $${idx}`);
      values.push(query.department);
      idx++;
    }

    if (query.status && query.status !== 'ALL') {
      conditions.push(`status = $${idx}`);
      values.push(query.status);
      idx++;
    }

    if (query.idCardStatus && query.idCardStatus !== 'ALL') {
      conditions.push(`id_card_status = $${idx}`);
      values.push(query.idCardStatus);
      idx++;
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

    const countRes = await pool.query(`SELECT COUNT(*)::int AS total FROM employees ${whereClause}`, values);
    const total = countRes.rows[0]?.total || 0;

    const sql = `
      SELECT 
        id, 
        employee_code AS "employeeCode", 
        full_name AS "fullName", 
        email, 
        phone, 
        department, 
        designation, 
        employment_type AS "employmentType", 
        TO_CHAR(joining_date, 'YYYY-MM-DD') AS "joiningDate", 
        location, 
        reporting_manager AS "reportingManager", 
        blood_group AS "bloodGroup",
        emergency_contact AS "emergencyContact",
        avatar_url AS "avatarUrl", 
        status, 
        id_card_status AS "idCardStatus", 
        email_status AS "emailStatus", 
        verification_token AS "verificationToken", 
        created_at AS "createdAt", 
        updated_at AS "updatedAt"
      FROM employees
      ${whereClause}
      ORDER BY created_at DESC, id ASC
      LIMIT $${idx} OFFSET $${idx + 1};
    `;

    values.push(pageSize, offset);
    const result = await pool.query(sql, values);

    return {
      employees: result.rows as EmployeeRecord[],
      pagination: { ...pageMetadata(query.pagination, total), limit: pageSize },
    };
  }

  /**
   * Get single employee by ID
   */
  async getEmployeeById(id: string): Promise<EmployeeRecord | null> {
    const pool = getDatabasePool();
    const res = await pool.query(`
      SELECT 
        id, 
        employee_code AS "employeeCode", 
        full_name AS "fullName", 
        email, 
        phone, 
        department, 
        designation, 
        employment_type AS "employmentType", 
        TO_CHAR(joining_date, 'YYYY-MM-DD') AS "joiningDate", 
        location, 
        reporting_manager AS "reportingManager", 
        blood_group AS "bloodGroup",
        emergency_contact AS "emergencyContact",
        avatar_url AS "avatarUrl", 
        status, 
        id_card_status AS "idCardStatus", 
        email_status AS "emailStatus", 
        verification_token AS "verificationToken", 
        created_at AS "createdAt", 
        updated_at AS "updatedAt"
      FROM employees WHERE id = $1;
    `, [id]);

    return res.rows[0] || null;
  }

  /**
   * Public Self-Service Onboarding Submission (creates PENDING employee)
   */
  async submitSelfService(dto: CreateEmployeeDTO): Promise<EmployeeRecord> {
    return await this.createEmployee({
      ...dto,
      status: 'PENDING',
    }, {
      id: 'system_self_service',
      name: 'Public Employee Onboarding Portal',
      role: 'SUPER_ADMIN' as any,
    });
  }
  async createEmployee(dto: CreateEmployeeDTO, adminActor?: { id: string; name: string; role: any }): Promise<EmployeeRecord> {
    const pool = getDatabasePool();

    // Check unique email
    const existing = await pool.query(`SELECT id FROM employees WHERE LOWER(email) = LOWER($1);`, [dto.email.trim()]);
    if (existing.rows.length > 0) {
      throw Object.assign(new Error(`An employee with email "${dto.email}" already exists.`), { statusCode: 400 });
    }

    const id = `emp_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
    const status = dto.status || 'ACTIVE';
    
    // Generate code if ACTIVE directly, else leave null if PENDING approval
    let employeeCode: string | null = null;
    if (status === 'ACTIVE') {
      employeeCode = await generateNextEmployeeCode();
    }

    const verificationToken = crypto.randomBytes(16).toString('hex');

    const sql = `
      INSERT INTO employees (
        id, employee_code, full_name, email, phone, department, designation,
        employment_type, joining_date, location, reporting_manager, blood_group, emergency_contact, avatar_url,
        status, id_card_status, email_status, verification_token
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, 'NOT_GENERATED', 'NOT_SENT', $16)
      RETURNING 
        id, 
        employee_code AS "employeeCode", 
        full_name AS "fullName", 
        email, 
        phone, 
        department, 
        designation, 
        employment_type AS "employmentType", 
        TO_CHAR(joining_date, 'YYYY-MM-DD') AS "joiningDate", 
        location, 
        reporting_manager AS "reportingManager", 
        blood_group AS "bloodGroup",
        emergency_contact AS "emergencyContact",
        avatar_url AS "avatarUrl", 
        status, 
        id_card_status AS "idCardStatus", 
        email_status AS "emailStatus", 
        verification_token AS "verificationToken", 
        created_at AS "createdAt", 
        updated_at AS "updatedAt";
    `;

    const res = await pool.query(sql, [
      id,
      employeeCode,
      dto.fullName.trim(),
      dto.email.trim().toLowerCase(),
      dto.phone?.trim() || null,
      (dto.department || (dto as any).departmentId || 'Software Engineering').trim(),
      dto.designation.trim(),
      dto.employmentType || 'Full-Time',
      dto.joiningDate,
      dto.location?.trim() || 'Bengaluru Corporate Office',
      dto.reportingManager?.trim() || null,
      dto.bloodGroup?.trim() || null,
      dto.emergencyContact?.trim() || null,
      dto.avatarUrl || null,
      status,
      verificationToken,
    ]);

    const created = res.rows[0];

    // Audit log
    if (adminActor) {
      await auditLogsTable.insert({
        category: 'EMPLOYEE',
        action: 'EMPLOYEE_CREATED',
        actorId: adminActor.id,
        actorName: adminActor.name,
        actorRole: adminActor.role,
        targetType: 'EMPLOYEE',
        targetId: id,
        targetTitle: created.fullName,
        details: `Onboarded ${created.fullName} (${created.employeeCode || 'PENDING'})`,
      });
    }

    return created;
  }

  /**
   * Update employee details
   */
  async updateEmployee(id: string, updates: Partial<CreateEmployeeDTO>, adminActor?: any): Promise<EmployeeRecord> {
    await this.linkedHrOnly(id,adminActor);
    const pool = getDatabasePool();
    const existing = await this.getEmployeeById(id);
    if (!existing) {
      throw Object.assign(new Error('Employee not found.'), { statusCode: 404 });
    }

    const fields: string[] = [];
    const values: any[] = [];
    let idx = 1;

    if (updates.fullName !== undefined) {
      fields.push(`full_name = $${idx++}`);
      values.push(updates.fullName.trim());
    }
    if (updates.phone !== undefined) {
      fields.push(`phone = $${idx++}`);
      values.push(updates.phone?.trim() || null);
    }
    if (updates.department !== undefined) {
      fields.push(`department = $${idx++}`);
      values.push(updates.department.trim());
    }
    if (updates.designation !== undefined) {
      fields.push(`designation = $${idx++}`);
      values.push(updates.designation.trim());
    }
    if (updates.employmentType !== undefined) {
      fields.push(`employment_type = $${idx++}`);
      values.push(updates.employmentType);
    }
    if (updates.location !== undefined) {
      fields.push(`location = $${idx++}`);
      values.push(updates.location.trim());
    }
    if (updates.avatarUrl !== undefined) {
      fields.push(`avatar_url = $${idx++}`);
      values.push(updates.avatarUrl);
    }

    if (fields.length === 0) return existing;

    fields.push(`updated_at = CURRENT_TIMESTAMP`);
    values.push(id);

    const sql = `
      UPDATE employees SET ${fields.join(', ')} WHERE id = $${idx}
      RETURNING 
        id, 
        employee_code AS "employeeCode", 
        full_name AS "fullName", 
        email, 
        phone, 
        department, 
        designation, 
        employment_type AS "employmentType", 
        TO_CHAR(joining_date, 'YYYY-MM-DD') AS "joiningDate", 
        location, 
        reporting_manager AS "reportingManager", 
        blood_group AS "bloodGroup",
        emergency_contact AS "emergencyContact",
        avatar_url AS "avatarUrl", 
        status, 
        id_card_status AS "idCardStatus", 
        email_status AS "emailStatus", 
        verification_token AS "verificationToken", 
        created_at AS "createdAt", 
        updated_at AS "updatedAt";
    `;

    const res = await pool.query(sql, values);
    return res.rows[0];
  }

  /**
   * Approve employee: assigns permanent GTS-2026-XXXX code (or manual custom code) AND generates digital ID card in one step
   */
  async approveEmployee(id: string, customCode?: string, adminActor?: any): Promise<EmployeeRecord> {
    await this.linkedHrOnly(id,adminActor);
    const pool = getDatabasePool();
    const emp = await this.getEmployeeById(id);
    if (!emp) throw Object.assign(new Error('Employee not found.'), { statusCode: 404 });

    let code: string;
    if (customCode && customCode.trim()) {
      code = customCode.trim().toUpperCase();
      // Check uniqueness of manual custom code
      const conflict = await pool.query(
        `SELECT id, full_name FROM employees WHERE UPPER(employee_code) = $1 AND id != $2`,
        [code, id]
      );
      if (conflict.rows.length > 0) {
        throw Object.assign(
          new Error(`Employee ID "${code}" is already assigned to ${conflict.rows[0].full_name}.`),
          { statusCode: 400 }
        );
      }
    } else {
      code = emp.employeeCode || (await generateNextEmployeeCode());
    }

    const token = crypto.randomBytes(16).toString('hex');

    const res = await pool.query(`
      UPDATE employees 
      SET status = 'ACTIVE', employee_code = $1, id_card_status = 'GENERATED', verification_token = $2, updated_at = CURRENT_TIMESTAMP 
      WHERE id = $3 
      RETURNING 
        id, 
        employee_code AS "employeeCode", 
        full_name AS "fullName", 
        email, 
        phone, 
        department, 
        designation, 
        employment_type AS "employmentType", 
        TO_CHAR(joining_date, 'YYYY-MM-DD') AS "joiningDate", 
        location, 
        reporting_manager AS "reportingManager",
        blood_group AS "bloodGroup",
        emergency_contact AS "emergencyContact",
        avatar_url AS "avatarUrl",
        status, 
        id_card_status AS "idCardStatus", 
        email_status AS "emailStatus", 
        verification_token AS "verificationToken";
    `, [code, token, id]);

    if (adminActor) {
      await auditLogsTable.insert({
        category: 'EMPLOYEE',
        action: 'EMPLOYEE_APPROVED',
        actorId: adminActor.id,
        actorName: adminActor.name,
        actorRole: adminActor.role,
        targetType: 'EMPLOYEE',
        targetId: id,
        targetTitle: emp.fullName,
        details: `Approved employee and issued digital ID pass ${code}`,
      });
    }

    const approvedEmp = res.rows[0];

    // Automatic email dispatch on approval
    try {
      const emailRes = await mailService.sendDigitalIdCardEmail(
        {
          fullName: approvedEmp.fullName,
          email: approvedEmp.email,
          employeeCode: approvedEmp.employeeCode,
          department: approvedEmp.department,
          designation: approvedEmp.designation,
          location: approvedEmp.location,
          bloodGroup: approvedEmp.bloodGroup,
        },
        token
      );
      if (emailRes.mode === 'DEV_CONSOLE') {
        await pool.query(`UPDATE employees SET email_status = 'NOT_SENT' WHERE id = $1`, [id]);
        approvedEmp.emailStatus = 'NOT_SENT';
      } else if (emailRes.success) {
        await pool.query(`UPDATE employees SET email_status = 'SENT' WHERE id = $1`, [id]);
        approvedEmp.emailStatus = 'SENT';
      } else {
        await pool.query(`UPDATE employees SET email_status = 'FAILED' WHERE id = $1`, [id]);
        approvedEmp.emailStatus = 'FAILED';
      }
    } catch (mailErr: any) {
      console.warn('⚠️ [MailService] Auto-mail on approval notice:', mailErr.message);
    }

    return approvedEmp;
  }

  /**
   * Manually send or resend digital ID card email to employee
   */
  async sendCardEmail(id: string, adminActor?: any): Promise<{ success: boolean; message: string; email: string }> {
    const pool = getDatabasePool();
    const emp = await this.getEmployeeById(id);
    if (!emp) throw Object.assign(new Error('Employee not found.'), { statusCode: 404 });

    await this.linkedHrOnly(id,adminActor);
    if (emp.status!=='ACTIVE' || emp.idCardStatus!=='GENERATED' || !emp.verificationToken || !emp.employeeCode) {
      throw Object.assign(new Error('Digital ID card has not been generated for this employee. Please approve the employee first.'), { statusCode: 400 });
    }

    const emailRes = await mailService.sendDigitalIdCardEmail(
      {
        fullName: emp.fullName,
        email: emp.email,
        employeeCode: emp.employeeCode,
        department: emp.department,
        designation: emp.designation,
        location: emp.location,
        bloodGroup: emp.bloodGroup,
      },
      emp.verificationToken
    );

    if (emailRes.mode==='DEV_CONSOLE') {
      await pool.query(`UPDATE employees SET email_status = 'NOT_SENT', updated_at=CURRENT_TIMESTAMP WHERE id=$1`,[id]);
      throw Object.assign(new Error('No email was sent. Configure live email delivery first.'),{statusCode:503});
    }
    if (emailRes.success) {
      await pool.query(`UPDATE employees SET email_status = 'SENT', updated_at = CURRENT_TIMESTAMP WHERE id = $1`, [id]);
      
      if (adminActor) {
        await auditLogsTable.insert({
          category: 'EMPLOYEE',
          action: 'EMAIL_DISPATCHED',
          actorId: adminActor.id,
          actorName: adminActor.name,
          actorRole: adminActor.role,
          targetType: 'EMPLOYEE',
          targetId: id,
          targetTitle: emp.fullName,
          details: `Dispatched digital ID pass email to ${emp.email} (${emailRes.mode})`,
        });
      }

      return {
        success: true,
        message: `Email accepted by the provider for ${emp.email}. Inbox delivery is not confirmed.`,
        email: emp.email,
      };
    } else {
      await pool.query(`UPDATE employees SET email_status = 'FAILED', updated_at = CURRENT_TIMESTAMP WHERE id = $1`, [id]);
      throw Object.assign(new Error(`Failed to deliver email: ${emailRes.error || 'Unknown error'}`), { statusCode: 500 });
    }
  }

  /**
   * Generate or reissue digital ID card
   */
  async generateIdCard(employeeId: string, adminActor?: any) {
    const pool = getDatabasePool();
    const emp = await this.getEmployeeById(employeeId);
    if (!emp) throw Object.assign(new Error('Employee not found.'), { statusCode: 404 });

    const linked = await this.linkedHrOnly(employeeId,adminActor);
    if(linked && emp.status!=='ACTIVE')throw Object.assign(new Error('Approve the employee before issuing a card.'),{statusCode:409});
    if (!emp.employeeCode) {
      throw Object.assign(new Error('Cannot generate ID card for unapproved employee without employee code.'), { statusCode: 400 });
    }

    const cardId = `card_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
    const token = crypto.randomBytes(16).toString('hex');

    // Update employee status & token directly in employees table (Zero redundant tables)
    await pool.query(`
      UPDATE employees 
      SET id_card_status = 'GENERATED', verification_token = $1, updated_at = CURRENT_TIMESTAMP 
      WHERE id = $2;
    `, [token, employeeId]);

    if (adminActor) {
      await auditLogsTable.insert({
        category: 'ID_CARD',
        action: 'ID_CARD_GENERATED',
        actorId: adminActor.id,
        actorName: adminActor.name,
        actorRole: adminActor.role,
        targetType: 'EMPLOYEE',
        targetId: employeeId,
        targetTitle: emp.fullName,
        details: `Generated active digital ID card for ${emp.fullName} (${emp.employeeCode})`,
      });
    }

    return {
      cardId,
      employeeId,
      employeeCode: emp.employeeCode,
      verificationToken: token,
      verificationUrl: `/verify/card/${token}`,
      status: 'ACTIVE',
    };
  }

  /**
   * Public QR Verification Lookup (Direct single query on employees table)
   */
  async verifyCardByToken(token: string) {
    const pool = getDatabasePool();
    const res = await pool.query(`
      SELECT 
        e.id,
        e.full_name AS "fullName",
        e.email,
        e.phone,
        e.employee_code AS "employeeCode",
        e.department,
        e.designation,
        e.employment_type AS "employmentType",
        e.blood_group AS "bloodGroup",
        e.emergency_contact AS "emergencyContact",
        e.joining_date AS "joiningDate",
        e.location,
        e.avatar_url AS "avatarUrl",
        e.status AS "employeeStatus",
        e.id_card_status AS "cardStatus",
        e.updated_at AS "issuedAt",
        e.verification_token AS "verificationToken"
      FROM employees e
      WHERE e.verification_token = $1;
    `, [token]);

    if (res.rows.length === 0) {
      return {
        verified: false,
        status: 'INVALID',
        message: 'The scanned identification card is invalid or does not exist.',
      };
    }

    const row = res.rows[0];
    if (['PENDING','REJECTED'].includes(row.employeeStatus) || !row.employeeCode || row.cardStatus === 'NOT_GENERATED') {
      return { verified: false, status: 'INVALID', message: 'An approved employee ID card has not been issued.' };
    }
    let outcome = 'ACTIVE';

    if (row.cardStatus === 'SUPERSEDED') {
      outcome = 'SUPERSEDED';
    } else if (row.cardStatus === 'REVOKED' || row.employeeStatus === 'EXITED') {
      outcome = 'REVOKED';
    } else if (row.employeeStatus === 'SUSPENDED') {
      outcome = 'SUSPENDED';
    }

    return {
      verified: outcome === 'ACTIVE' && row.employeeStatus === 'ACTIVE' && row.cardStatus === 'GENERATED',
      status: outcome,
      data: {
        id: row.id,
        fullName: row.fullName,
        email: row.email,
        phone: row.phone,
        employeeCode: row.employeeCode,
        department: row.department,
        designation: row.designation,
        employmentType: row.employmentType,
        bloodGroup: row.bloodGroup,
        emergencyContact: row.emergencyContact,
        joiningDate: row.joiningDate,
        location: row.location,
        avatarUrl: row.avatarUrl,
        cardVersion: 'v1.0',
        issuedAt: row.issuedAt,
        verificationToken: row.verificationToken,
      },
    };
  }

  /**
   * Reject employee onboarding application
   */
  async rejectEmployee(id: string, reason?: string, adminActor?: any): Promise<EmployeeRecord> {
    await this.linkedHrOnly(id,adminActor);
    const pool = getDatabasePool();
    const emp = await this.getEmployeeById(id);
    if (!emp) throw Object.assign(new Error('Employee not found.'), { statusCode: 404 });

    const res = await pool.query(`
      UPDATE employees 
      SET status = 'REJECTED', id_card_status = 'REVOKED', updated_at = CURRENT_TIMESTAMP 
      WHERE id = $1 
      RETURNING 
        id, 
        employee_code AS "employeeCode", 
        full_name AS "fullName", 
        email, 
        phone, 
        department, 
        designation, 
        employment_type AS "employmentType", 
        TO_CHAR(joining_date, 'YYYY-MM-DD') AS "joiningDate", 
        location, 
        reporting_manager AS "reportingManager",
        blood_group AS "bloodGroup",
        emergency_contact AS "emergencyContact",
        avatar_url AS "avatarUrl", 
        status, 
        id_card_status AS "idCardStatus", 
        email_status AS "emailStatus", 
        verification_token AS "verificationToken",
        created_at AS "createdAt",
        updated_at AS "updatedAt";
    `, [id]);

    if (adminActor) {
      await auditLogsTable.insert({
        category: 'EMPLOYEE',
        action: 'EMPLOYEE_REJECTED',
        actorId: adminActor.id,
        actorName: adminActor.name,
        actorRole: adminActor.role,
        targetType: 'EMPLOYEE',
        targetId: id,
        targetTitle: emp.fullName,
        details: `Rejected employee application for ${emp.fullName}. Reason: ${reason || 'Application declined by HR.'}`,
      });
    }

    return res.rows[0];
  }

  /**
   * Permanently delete employee from database
   */
  async deleteEmployee(id: string, adminActor?: any): Promise<{ id: string; fullName: string; employeeCode: string | null }> {
    await this.linkedHrOnly(id,adminActor);
    const pool = getDatabasePool();
    const emp = await this.getEmployeeById(id);
    if (!emp) throw Object.assign(new Error('Employee not found.'), { statusCode: 404 });

    await pool.query(`DELETE FROM employees WHERE id = $1;`, [id]);

    if (adminActor) {
      await auditLogsTable.insert({
        category: 'EMPLOYEE',
        action: 'EMPLOYEE_DELETED',
        actorId: adminActor.id,
        actorName: adminActor.name,
        actorRole: adminActor.role,
        targetType: 'EMPLOYEE',
        targetId: id,
        targetTitle: emp.fullName,
        details: `Permanently deleted employee ${emp.fullName} (${emp.employeeCode || 'No Code'}) from database.`,
      });
    }

    return { id, fullName: emp.fullName, employeeCode: emp.employeeCode };
  }

  /**
   * Assign ID code manually or auto-generate on demand
   */
  async assignOrUpdateCode(
    id: string, 
    options: { customCode?: string; autoGenerate?: boolean }, 
    adminActor?: any
  ): Promise<EmployeeRecord> {
    const pool = getDatabasePool();
    const emp = await this.getEmployeeById(id);
    if (!emp) throw Object.assign(new Error('Employee not found.'), { statusCode: 404 });

    const linked=await this.linkedHrOnly(id,adminActor);
    if(linked&&emp.status!=='ACTIVE')throw Object.assign(new Error('Approve the employee before issuing an ID code.'),{statusCode:409});
    let code: string;
    if (options.customCode && options.customCode.trim()) {
      code = options.customCode.trim().toUpperCase();
      const conflict = await pool.query(
        `SELECT id, full_name FROM employees WHERE UPPER(employee_code) = $1 AND id != $2`,
        [code, id]
      );
      if (conflict.rows.length > 0) {
        throw Object.assign(
          new Error(`Employee ID "${code}" is already assigned to ${conflict.rows[0].full_name}.`),
          { statusCode: 400 }
        );
      }
    } else {
      code = await generateNextEmployeeCode();
    }

    const res = await pool.query(`
      UPDATE employees 
      SET employee_code = $1, updated_at = CURRENT_TIMESTAMP 
      WHERE id = $2 
      RETURNING 
        id, 
        employee_code AS "employeeCode", 
        full_name AS "fullName", 
        email, 
        phone, 
        department, 
        designation, 
        employment_type AS "employmentType", 
        TO_CHAR(joining_date, 'YYYY-MM-DD') AS "joiningDate", 
        location, 
        reporting_manager AS "reportingManager",
        blood_group AS "bloodGroup",
        emergency_contact AS "emergencyContact",
        avatar_url AS "avatarUrl", 
        status, 
        id_card_status AS "idCardStatus", 
        email_status AS "emailStatus", 
        verification_token AS "verificationToken",
        created_at AS "createdAt",
        updated_at AS "updatedAt";
    `, [code, id]);

    if (adminActor) {
      await auditLogsTable.insert({
        category: 'EMPLOYEE',
        action: 'EMPLOYEE_CODE_ASSIGNED',
        actorId: adminActor.id,
        actorName: adminActor.name,
        actorRole: adminActor.role,
        targetType: 'EMPLOYEE',
        targetId: id,
        targetTitle: emp.fullName,
        details: `Assigned ID Code ${code} to ${emp.fullName}`,
      });
    }

    return res.rows[0];
  }

  /**
   * Resequence all employee codes sequentially to arrange IDs cleanly
   */
  async resequenceCodes(year = new Date().getFullYear(), adminActor?: any): Promise<{ updatedCount: number; message: string }> {
    const updatedCount = await resequenceEmployeeCodes(year);
    if (adminActor) {
      await auditLogsTable.insert({
        category: 'EMPLOYEE',
        action: 'EMPLOYEE_CODES_RESEQUENCED',
        actorId: adminActor.id,
        actorName: adminActor.name,
        actorRole: adminActor.role,
        targetType: 'SYSTEM',
        targetId: 'ALL_EMPLOYEES',
        targetTitle: 'Bulk Sequence Rearrangement',
        details: `Resequenced ${updatedCount} employee IDs sequentially for year ${year}`,
      });
    }
    return {
      updatedCount,
      message: `Successfully arranged and resequenced ${updatedCount} employee codes for year ${year}.`,
    };
  }

  /**
   * Fetch departments list
   */
  async getDepartments(pagination: PageRequest, q = '') {
    const pool = getDatabasePool();
    const where = "WHERE $1 = '' OR strpos(lower(name), lower($1)) > 0";
    const [count, rows] = await Promise.all([
      pool.query('SELECT COUNT(*)::int AS total FROM departments ' + where, [q]),
      pool.query('SELECT id, name, code, description FROM departments ' + where +
        ' ORDER BY lower(name), id ASC LIMIT $2 OFFSET $3', [q, pagination.pageSize, pagination.offset]),
    ]);
    return { data: rows.rows, pagination: pageMetadata(pagination, count.rows[0].total) };
  }
}

export const adminEmployeeService = new AdminEmployeeService();
