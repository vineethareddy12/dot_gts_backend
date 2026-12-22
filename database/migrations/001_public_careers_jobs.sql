-- Optional additive migration. Run only if job_postings is missing.
-- Requires the existing admin_users table. No test or production rows are inserted.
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
