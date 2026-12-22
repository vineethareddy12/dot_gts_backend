// =====================================================================
// Employee Management Module – Table Definitions & SQL Queries (Phase 03)
// Tables:
//  - `departments`
//  - `employees` (includes ID card status & verification token)
// =====================================================================

import { getDatabasePool } from '../../../database/connection';

export interface EmployeeRecord {
  id: string;
  employeeCode: string | null; // e.g. GTS-2026-0001 or null if PENDING
  fullName: string;
  email: string;
  phone?: string;
  department: string;
  designation: string;
  employmentType: 'Full-Time' | 'Part-Time' | 'Contract' | 'Intern';
  joiningDate: string;
  location: string;
  reportingManager?: string;
  bloodGroup?: string;
  emergencyContact?: string;
  avatarUrl?: string;
  status: 'ACTIVE' | 'PENDING' | 'SUSPENDED' | 'EXITED';
  idCardStatus: 'GENERATED' | 'NOT_GENERATED' | 'SUPERSEDED' | 'REVOKED';
  emailStatus: 'SENT' | 'QUEUED' | 'FAILED' | 'NOT_SENT';
  verificationToken?: string;
  createdAt: string;
  updatedAt: string;
}

/**
 * Initializes Phase 03 PostgreSQL tables and default departments
 */
export async function initEmployeeModuleTables(): Promise<void> {
  const pool = getDatabasePool();

  const ddl = `
    -- 1. Departments table
    CREATE TABLE IF NOT EXISTS departments (
      id VARCHAR(64) PRIMARY KEY,
      name VARCHAR(120) NOT NULL UNIQUE,
      code VARCHAR(32) NOT NULL UNIQUE,
      description TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    -- 2. Employees table (Single source of truth for employees & digital ID pass)
    CREATE TABLE IF NOT EXISTS employees (
      id VARCHAR(64) PRIMARY KEY,
      employee_code VARCHAR(32) UNIQUE,
      full_name VARCHAR(120) NOT NULL,
      email VARCHAR(180) UNIQUE NOT NULL,
      phone VARCHAR(32),
      department VARCHAR(120) NOT NULL,
      designation VARCHAR(120) NOT NULL,
      employment_type VARCHAR(32) NOT NULL DEFAULT 'Full-Time',
      joining_date DATE NOT NULL,
      location VARCHAR(120) NOT NULL DEFAULT 'Bengaluru Corporate Office',
      reporting_manager VARCHAR(180),
      blood_group VARCHAR(16),
      emergency_contact VARCHAR(32),
      avatar_url TEXT,
      status VARCHAR(32) NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'PENDING', 'SUSPENDED', 'EXITED', 'REJECTED')),
      id_card_status VARCHAR(32) NOT NULL DEFAULT 'NOT_GENERATED' CHECK (id_card_status IN ('GENERATED', 'NOT_GENERATED', 'SUPERSEDED', 'REVOKED')),
      email_status VARCHAR(32) NOT NULL DEFAULT 'NOT_SENT' CHECK (email_status IN ('SENT', 'QUEUED', 'FAILED', 'NOT_SENT')),
      verification_token VARCHAR(64) UNIQUE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE INDEX IF NOT EXISTS idx_employees_email ON employees(email);
    CREATE INDEX IF NOT EXISTS idx_employees_code ON employees(employee_code);
    CREATE INDEX IF NOT EXISTS idx_employees_token ON employees(verification_token);
    CREATE INDEX IF NOT EXISTS idx_employees_status ON employees(status);

    -- 3. Native PostgreSQL Sequence for Employee Codes
    CREATE SEQUENCE IF NOT EXISTS employee_code_seq START 1;
  `;

  await pool.query(ddl);

  // Seed default departments if missing
  await pool.query(`
    INSERT INTO departments (id, name, code, description)
    VALUES 
      ('dept_eng', 'Software Engineering', 'ENG', 'Full Stack, Cloud, Backend & Mobile'),
      ('dept_qa', 'Quality Assurance', 'QA', 'Manual & Automation Testing'),
      ('dept_cloud', 'Cloud & DevOps', 'CLOUD', 'Infrastructure & Deployment'),
      ('dept_data', 'Data & Analytics', 'DATA', 'BI, Machine Learning & Analytics'),
      ('dept_hr', 'Human Resources', 'HR', 'Talent Acquisition & People Operations')
    ON CONFLICT (name) DO NOTHING;
  `);
}

/**
 * Intelligent Employee ID generator: GTS-YYYY-XXXX
 * Automatically finds the lowest available unused sequence number (e.g. 0001, 0002)
 * so that when an employee is deleted, the sequence arranges properly without gaps!
 */
export async function generateNextEmployeeCode(year = new Date().getFullYear()): Promise<string> {
  const pool = getDatabasePool();
  try {
    const res = await pool.query(`
      SELECT CAST(SUBSTRING(employee_code FROM 'GTS-[0-9]{4}-([0-9]+)') AS INT) AS num
      FROM employees 
      WHERE employee_code LIKE 'GTS-' || $1 || '-%'
      ORDER BY num ASC;
    `, [year]);

    const existingNums = new Set(
      res.rows
        .map((r: { num: number | null }) => r.num)
        .filter((n): n is number => n !== null && n > 0)
    );

    let candidate = 1;
    while (existingNums.has(candidate)) {
      candidate++;
    }

    const padded = String(candidate).padStart(4, '0');
    return `GTS-${year}-${padded}`;
  } catch (err) {
    return `GTS-${year}-0001`;
  }
}

/**
 * Re-sequences all employee codes sequentially (GTS-YYYY-0001, 0002, 0003...)
 * ordered chronologically to arrange IDs cleanly after deletions.
 */
export async function resequenceEmployeeCodes(year = new Date().getFullYear()): Promise<number> {
  const pool = getDatabasePool();
  const res = await pool.query(`
    SELECT id, employee_code 
    FROM employees
    WHERE employee_code LIKE 'GTS-' || $1 || '-%'
    ORDER BY created_at ASC;
  `, [year]);

  let counter = 1;
  for (const emp of res.rows) {
    const newCode = `GTS-${year}-${String(counter).padStart(4, '0')}`;
    if (emp.employee_code !== newCode) {
      await pool.query(`UPDATE employees SET employee_code = $1 WHERE id = $2`, [newCode, emp.id]);
    }
    counter++;
  }
  return res.rows.length;
}
