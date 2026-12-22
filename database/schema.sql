-- =====================================================================
-- GTSInfo Enterprise Platform — Master PostgreSQL Database Schema
-- Version: 1.2.0 (SRS Aligned)
-- Automatic execution supported on server startup
-- =====================================================================

-- Enable UUID extension
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- =====================================================================
-- 1. ADMIN USERS TABLE (Phase 02 - Admin Auth & RBAC)
-- =====================================================================
CREATE TABLE IF NOT EXISTS admin_users (
    id VARCHAR(64) PRIMARY KEY,
    name VARCHAR(120) NOT NULL,
    email VARCHAR(180) UNIQUE NOT NULL,
    password_hash VARCHAR(255) NOT NULL,
    role VARCHAR(32) NOT NULL DEFAULT 'SUPER_ADMIN' CHECK (role IN ('SUPER_ADMIN', 'HR_MANAGER', 'RECRUITER')),
    avatar_url TEXT,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    last_login_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_admin_users_email ON admin_users(email);
CREATE INDEX IF NOT EXISTS idx_admin_users_role ON admin_users(role);

-- =====================================================================
-- 2. AUDIT LOGS TABLE (Phase 02 - Security & Governance)
-- =====================================================================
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

CREATE INDEX IF NOT EXISTS idx_audit_logs_category ON audit_logs(category);
CREATE INDEX IF NOT EXISTS idx_audit_logs_timestamp ON audit_logs(timestamp DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_actor ON audit_logs(actor_id);

-- =====================================================================
-- 3. DEPARTMENTS TABLE (Phase 03 - Workforce Foundations)
-- =====================================================================
CREATE TABLE IF NOT EXISTS departments (
    id VARCHAR(64) PRIMARY KEY,
    name VARCHAR(100) UNIQUE NOT NULL,
    code VARCHAR(16) UNIQUE NOT NULL,
    description TEXT,
    head_name VARCHAR(120),
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- =====================================================================
-- 4. EMPLOYEES TABLE (Phase 03 - Employee Management & Directory)
-- =====================================================================
CREATE TABLE IF NOT EXISTS employees (
    id VARCHAR(64) PRIMARY KEY,
    employee_id VARCHAR(32) UNIQUE, -- Generated on approval (e.g. GTS-2026-0048)
    first_name VARCHAR(60) NOT NULL,
    last_name VARCHAR(60) NOT NULL,
    full_name VARCHAR(120) NOT NULL,
    email VARCHAR(180) UNIQUE NOT NULL,
    phone VARCHAR(24),
    photo_url TEXT,
    department VARCHAR(100) NOT NULL,
    designation VARCHAR(100) NOT NULL,
    employment_type VARCHAR(32) NOT NULL DEFAULT 'Full-time' CHECK (employment_type IN ('Full-time', 'Part-time', 'Contract', 'Internship')),
    location VARCHAR(100) NOT NULL DEFAULT 'Bengaluru',
    reporting_manager VARCHAR(120),
    joining_date DATE NOT NULL,
    status VARCHAR(32) NOT NULL DEFAULT 'PENDING' CHECK (status IN ('DRAFT', 'PENDING', 'ACTIVE', 'INACTIVE', 'SUSPENDED')),
    id_card_status VARCHAR(32) NOT NULL DEFAULT 'NOT_GENERATED' CHECK (id_card_status IN ('NOT_GENERATED', 'GENERATED', 'DELIVERED', 'FAILED')),
    email_delivery_status VARCHAR(32) NOT NULL DEFAULT 'NOT_SENT' CHECK (email_delivery_status IN ('NOT_SENT', 'PENDING', 'SENT', 'FAILED')),
    approved_by VARCHAR(64) REFERENCES admin_users(id) ON DELETE SET NULL,
    approved_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_employees_emp_id ON employees(employee_id);
CREATE INDEX IF NOT EXISTS idx_employees_email ON employees(email);
CREATE INDEX IF NOT EXISTS idx_employees_department ON employees(department);
CREATE INDEX IF NOT EXISTS idx_employees_status ON employees(status);
CREATE INDEX IF NOT EXISTS idx_employees_id_card_status ON employees(id_card_status);

-- =====================================================================
-- 5. DIGITAL ID CARDS TABLE (Phase 03 - ID Card Generation & Verification)
-- =====================================================================
CREATE TABLE IF NOT EXISTS digital_id_cards (
    id VARCHAR(64) PRIMARY KEY,
    employee_ref_id VARCHAR(64) NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
    card_number VARCHAR(32) UNIQUE NOT NULL,
    qr_code_payload TEXT NOT NULL,
    qr_verification_token VARCHAR(128) UNIQUE NOT NULL,
    front_image_url TEXT,
    back_image_url TEXT,
    pdf_document_url TEXT,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    issued_date DATE NOT NULL DEFAULT CURRENT_DATE,
    valid_until DATE,
    generated_by VARCHAR(64) REFERENCES admin_users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_id_cards_token ON digital_id_cards(qr_verification_token);
CREATE INDEX IF NOT EXISTS idx_id_cards_employee ON digital_id_cards(employee_ref_id);

-- =====================================================================
-- 6. EMPLOYEE BULK IMPORTS TABLE (Phase 03 - Bulk Import Auditing)
-- =====================================================================
CREATE TABLE IF NOT EXISTS employee_imports (
    id VARCHAR(64) PRIMARY KEY,
    filename VARCHAR(255) NOT NULL,
    total_rows INT NOT NULL DEFAULT 0,
    successful_rows INT NOT NULL DEFAULT 0,
    failed_rows INT NOT NULL DEFAULT 0,
    error_log JSONB,
    imported_by VARCHAR(64) REFERENCES admin_users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- =====================================================================
-- 7. JOB POSTINGS TABLE (Phase 04 - Recruitment Requisitions)
-- =====================================================================
CREATE TABLE IF NOT EXISTS job_postings (
    id VARCHAR(64) PRIMARY KEY,
    slug VARCHAR(120) UNIQUE NOT NULL,
    title VARCHAR(150) NOT NULL,
    department VARCHAR(100) NOT NULL,
    employment_type VARCHAR(32) NOT NULL DEFAULT 'Full-time',
    location VARCHAR(100) NOT NULL DEFAULT 'Bengaluru',
    work_mode VARCHAR(32) NOT NULL DEFAULT 'Hybrid' CHECK (work_mode IN ('On-site', 'Hybrid', 'Remote')),
    experience VARCHAR(60) NOT NULL,
    openings INT NOT NULL DEFAULT 1,
    salary_range VARCHAR(80),
    deadline DATE,
    status VARCHAR(32) NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed', 'draft')),
    is_featured BOOLEAN NOT NULL DEFAULT FALSE,
    summary TEXT NOT NULL,
    responsibilities JSONB NOT NULL DEFAULT '[]',
    qualifications JSONB NOT NULL DEFAULT '[]',
    technical_skills JSONB NOT NULL DEFAULT '[]',
    created_by VARCHAR(64) REFERENCES admin_users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_jobs_status ON job_postings(status);
CREATE INDEX IF NOT EXISTS idx_jobs_slug ON job_postings(slug);

-- =====================================================================
-- 8. APPLICANTS TABLE (Phase 05 - Applicant Portal Profiles)
-- =====================================================================
CREATE TABLE IF NOT EXISTS applicants (
    id VARCHAR(64) PRIMARY KEY,
    first_name VARCHAR(60) NOT NULL,
    last_name VARCHAR(60) NOT NULL,
    full_name VARCHAR(120) NOT NULL,
    email VARCHAR(180) UNIQUE NOT NULL,
    password_hash VARCHAR(255) NOT NULL,
    phone VARCHAR(24),
    current_company VARCHAR(120),
    total_experience_years NUMERIC(4, 1),
    resume_url TEXT,
    linkedin_url TEXT,
    portfolio_url TEXT,
    is_email_verified BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_applicants_email ON applicants(email);

-- =====================================================================
-- 9. APPLICATIONS TABLE (Phase 05 - Job Candidate Pipeline)
-- =====================================================================
CREATE TABLE IF NOT EXISTS applications (
    id VARCHAR(64) PRIMARY KEY,
    application_number VARCHAR(32) UNIQUE NOT NULL,
    job_id VARCHAR(64) NOT NULL REFERENCES job_postings(id) ON DELETE RESTRICT,
    applicant_id VARCHAR(64) NOT NULL REFERENCES applicants(id) ON DELETE CASCADE,
    resume_url TEXT NOT NULL,
    cover_letter TEXT,
    status VARCHAR(32) NOT NULL DEFAULT 'APPLIED' CHECK (status IN (
        'APPLIED',
        'UNDER_REVIEW',
        'SHORTLISTED',
        'INTERVIEW_SCHEDULED',
        'INTERVIEWED',
        'SELECTED',
        'OFFER_ISSUED',
        'OFFER_ACCEPTED',
        'REJECTED',
        'WITHDRAWN'
    )),
    rating INT CHECK (rating BETWEEN 1 AND 5),
    notes TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_applications_job ON applications(job_id);
CREATE INDEX IF NOT EXISTS idx_applications_applicant ON applications(applicant_id);
CREATE INDEX IF NOT EXISTS idx_applications_status ON applications(status);

-- =====================================================================
-- 10. INTERVIEWS TABLE (Phase 06 - Interview Scheduling)
-- =====================================================================
CREATE TABLE IF NOT EXISTS interviews (
    id VARCHAR(64) PRIMARY KEY,
    application_id VARCHAR(64) NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
    round_number INT NOT NULL DEFAULT 1,
    round_name VARCHAR(80) NOT NULL, -- e.g. Technical Round 1, System Design, HR
    interviewer_name VARCHAR(120) NOT NULL,
    scheduled_at TIMESTAMPTZ NOT NULL,
    meeting_link TEXT,
    feedback TEXT,
    status VARCHAR(32) NOT NULL DEFAULT 'SCHEDULED' CHECK (status IN ('SCHEDULED', 'COMPLETED', 'CANCELLED', 'RESCHEDULED', 'NO_SHOW')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- =====================================================================
-- 11. OFFER LETTERS TABLE (Phase 07 - Offers Management)
-- =====================================================================
CREATE TABLE IF NOT EXISTS offer_letters (
    id VARCHAR(64) PRIMARY KEY,
    application_id VARCHAR(64) UNIQUE NOT NULL REFERENCES applications(id) ON DELETE RESTRICT,
    offer_number VARCHAR(32) UNIQUE NOT NULL,
    candidate_name VARCHAR(120) NOT NULL,
    candidate_email VARCHAR(180) NOT NULL,
    offered_designation VARCHAR(100) NOT NULL,
    offered_department VARCHAR(100) NOT NULL,
    annual_ctc NUMERIC(12, 2) NOT NULL,
    joining_date DATE NOT NULL,
    pdf_url TEXT,
    status VARCHAR(32) NOT NULL DEFAULT 'ISSUED' CHECK (status IN ('ISSUED', 'ACCEPTED', 'DECLINED', 'EXPIRED', 'REVOKED')),
    issued_by VARCHAR(64) REFERENCES admin_users(id) ON DELETE SET NULL,
    issued_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    accepted_at TIMESTAMPTZ,
    declined_at TIMESTAMPTZ
);

-- =====================================================================
-- 12. CONTACT ENQUIRIES TABLE (Phase 08 - Enquiries & CRM)
-- =====================================================================
CREATE TABLE IF NOT EXISTS contact_enquiries (
    id VARCHAR(64) PRIMARY KEY,
    enquiry_number VARCHAR(32) UNIQUE NOT NULL,
    name VARCHAR(120) NOT NULL,
    email VARCHAR(180) NOT NULL,
    phone VARCHAR(24),
    subject VARCHAR(200) NOT NULL,
    message TEXT NOT NULL,
    status VARCHAR(32) NOT NULL DEFAULT 'NEW' CHECK (status IN ('NEW', 'IN_PROGRESS', 'RESOLVED', 'CLOSED')),
    resolved_by VARCHAR(64) REFERENCES admin_users(id) ON DELETE SET NULL,
    resolution_notes TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_enquiries_status ON contact_enquiries(status);
CREATE INDEX IF NOT EXISTS idx_enquiries_email ON contact_enquiries(email);
