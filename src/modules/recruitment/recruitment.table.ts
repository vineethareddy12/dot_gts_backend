import { getDatabasePool } from '../../database/connection';

export const recruitmentSchema = `
ALTER TABLE job_postings ADD COLUMN IF NOT EXISTS application_requirements jsonb NOT NULL DEFAULT '{"profileFields":[],"documentKinds":[]}'::jsonb CHECK (jsonb_typeof(application_requirements) = 'object');

CREATE TABLE IF NOT EXISTS applicant_profiles (
  applicant_id uuid PRIMARY KEY REFERENCES applicant_accounts(id) ON DELETE CASCADE,
  phone varchar(24),
  education varchar(500),
  skills jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(skills) = 'array' AND jsonb_array_length(skills) <= 30),
  experience_years numeric(3,1) CHECK (experience_years BETWEEN 0 AND 60),
  location varchar(150),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE applicant_profiles ADD COLUMN IF NOT EXISTS college varchar(250);
ALTER TABLE applicant_profiles ADD COLUMN IF NOT EXISTS graduation_year smallint CHECK (graduation_year BETWEEN 1900 AND 2100);
ALTER TABLE applicant_profiles ADD COLUMN IF NOT EXISTS employer varchar(250);
ALTER TABLE applicant_profiles ADD COLUMN IF NOT EXISTS linkedin_url varchar(500);
ALTER TABLE applicant_profiles ADD COLUMN IF NOT EXISTS github_url varchar(500);
ALTER TABLE applicant_profiles ADD COLUMN IF NOT EXISTS portfolio_url varchar(500);
ALTER TABLE applicant_profiles ADD COLUMN IF NOT EXISTS notice_period_days smallint CHECK (notice_period_days BETWEEN 0 AND 365);
ALTER TABLE applicant_profiles ADD COLUMN IF NOT EXISTS expected_salary_annual integer CHECK (expected_salary_annual BETWEEN 1 AND 100000000);
ALTER TABLE applicant_profiles ADD COLUMN IF NOT EXISTS employment_history jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(employment_history) = 'array' AND jsonb_array_length(employment_history) <= 20);

CREATE TABLE IF NOT EXISTS applicant_documents (
  id uuid PRIMARY KEY,
  applicant_id uuid NOT NULL REFERENCES applicant_accounts(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('RESUME','CERTIFICATE')),
  file_name varchar(150) NOT NULL,
  mime_type text NOT NULL CHECK (mime_type IN ('application/pdf','image/jpeg','image/png')),
  size_bytes integer NOT NULL CHECK (size_bytes > 0 AND size_bytes <= 3145728),
  content bytea NOT NULL CHECK (octet_length(content) = size_bytes),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, applicant_id),
  CHECK (kind <> 'RESUME' OR mime_type = 'application/pdf')
);
ALTER TABLE applicant_documents ADD COLUMN IF NOT EXISTS document_category text CHECK (
  document_category IS NULL OR (document_category IN ('EDUCATIONAL_CERTIFICATE','INTERNSHIP_CERTIFICATE','EXPERIENCE_CERTIFICATE','SUPPORTING_DOCUMENT') AND kind = 'CERTIFICATE')
);
CREATE INDEX IF NOT EXISTS applicant_documents_owner_created_idx ON applicant_documents (applicant_id, created_at DESC, id);

CREATE TABLE IF NOT EXISTS applicant_applications (
  id uuid PRIMARY KEY,
  reference varchar(48) NOT NULL UNIQUE,
  applicant_id uuid NOT NULL REFERENCES applicant_accounts(id) ON DELETE RESTRICT,
  job_id varchar(64) NOT NULL REFERENCES job_postings(id) ON DELETE RESTRICT,
  job_title varchar(150) NOT NULL,
  profile_snapshot jsonb NOT NULL CHECK (jsonb_typeof(profile_snapshot) = 'object'),
  status text NOT NULL DEFAULT 'SUBMITTED' CHECK (status IN ('SUBMITTED','UNDER_REVIEW','SHORTLISTED','REJECTED')),
  privacy_acknowledged_at timestamptz NOT NULL DEFAULT now(),
  submitted_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (applicant_id, job_id),
  UNIQUE (id, applicant_id)
);
ALTER TABLE applicant_applications ADD COLUMN IF NOT EXISTS requirements_snapshot jsonb NOT NULL DEFAULT '{"profileFields":[],"documentKinds":[]}'::jsonb CHECK (jsonb_typeof(requirements_snapshot) = 'object');
CREATE INDEX IF NOT EXISTS applicant_applications_owner_submit_idx ON applicant_applications (applicant_id, submitted_at DESC, id);
CREATE INDEX IF NOT EXISTS applicant_applications_status_submit_idx ON applicant_applications (status, submitted_at DESC, id);
CREATE INDEX IF NOT EXISTS applicant_applications_job_submit_idx ON applicant_applications (job_id, submitted_at DESC, id);
CREATE TABLE IF NOT EXISTS job_recruitment_pipeline_versions (
  job_id varchar(64) NOT NULL REFERENCES job_postings(id) ON DELETE RESTRICT,
  version integer NOT NULL CHECK (version > 0),
  rounds jsonb NOT NULL CHECK (jsonb_typeof(rounds) = 'array' AND jsonb_array_length(rounds) BETWEEN 1 AND 12),
  created_by varchar(64) REFERENCES admin_users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(job_id,version)
);
CREATE TABLE IF NOT EXISTS applicant_recruitment_processes (
  application_id uuid PRIMARY KEY REFERENCES applicant_applications(id) ON DELETE RESTRICT,
  job_id varchar(64) NOT NULL,
  pipeline_version integer NOT NULL,
  started_by varchar(64) REFERENCES admin_users(id) ON DELETE SET NULL,
  started_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (job_id,pipeline_version) REFERENCES job_recruitment_pipeline_versions(job_id,version) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS applicant_recruitment_processes_job_idx ON applicant_recruitment_processes(job_id);
ALTER TABLE applicant_recruitment_processes ADD COLUMN IF NOT EXISTS current_round smallint NOT NULL DEFAULT 1 CHECK(current_round BETWEEN 1 AND 12);
ALTER TABLE applicant_recruitment_processes ADD COLUMN IF NOT EXISTS outcome text NOT NULL DEFAULT 'IN_PROGRESS' CHECK(outcome IN ('IN_PROGRESS','AWAITING_FINAL_SELECTION','SELECTED','NOT_SELECTED'));
CREATE TABLE IF NOT EXISTS applicant_interviews (
  id uuid PRIMARY KEY,
  application_id uuid NOT NULL REFERENCES applicant_recruitment_processes(application_id) ON DELETE RESTRICT,
  round_position smallint NOT NULL CHECK(round_position BETWEEN 1 AND 12),
  attempt smallint NOT NULL CHECK(attempt BETWEEN 1 AND 20),
  scheduled_at timestamptz NOT NULL,
  duration_minutes smallint NOT NULL CHECK(duration_minutes BETWEEN 5 AND 240),
  timezone varchar(80) NOT NULL,
  mode text NOT NULL CHECK(mode IN ('ONLINE','IN_PERSON','TELEPHONE')),
  location varchar(500) NOT NULL,
  interviewer varchar(200) NOT NULL,
  instructions varchar(2000) NOT NULL DEFAULT '',
  state text NOT NULL CHECK(state IN ('SCHEDULED','ACCEPTED','RESCHEDULE_REQUESTED','CANCELLED','SUPERSEDED','COMPLETED')),
  result text CHECK(result IN ('PASSED','FAILED','ON_HOLD','NO_SHOW')),
  feedback varchar(2000),
  response_note varchar(1000),
  created_by varchar(64) REFERENCES admin_users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(application_id,round_position,attempt)
);
CREATE INDEX IF NOT EXISTS applicant_interviews_latest_idx ON applicant_interviews(application_id,round_position,attempt DESC);
CREATE TABLE IF NOT EXISTS applicant_recruitment_events (
  id uuid PRIMARY KEY,
  application_id uuid NOT NULL REFERENCES applicant_applications(id) ON DELETE RESTRICT,
  interview_id uuid REFERENCES applicant_interviews(id) ON DELETE RESTRICT,
  kind varchar(40) NOT NULL,
  message varchar(1000) NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  email_status text NOT NULL DEFAULT 'PENDING' CHECK(email_status IN ('PENDING','SENDING','ACCEPTED','FAILED','UNKNOWN','NOT_APPLICABLE')),
  email_attempts smallint NOT NULL DEFAULT 0,
  email_message_id varchar(200),
  emailed_at timestamptz
);
CREATE INDEX IF NOT EXISTS applicant_recruitment_events_recent_idx ON applicant_recruitment_events(application_id,created_at DESC,id);
-- Old events remain unqueued. Only newly committed applicant-facing events opt in.
ALTER TABLE applicant_recruitment_events ADD COLUMN IF NOT EXISTS email_auto_queued boolean NOT NULL DEFAULT false;
ALTER TABLE applicant_recruitment_events ADD COLUMN IF NOT EXISTS email_claimed_at timestamptz;
CREATE INDEX IF NOT EXISTS recruitment_email_queue_idx ON applicant_recruitment_events(created_at,id) WHERE email_auto_queued AND email_status='PENDING';


CREATE TABLE IF NOT EXISTS applicant_offers (
  id uuid PRIMARY KEY,
  application_id uuid NOT NULL REFERENCES applicant_recruitment_processes(application_id) ON DELETE RESTRICT,
  version smallint NOT NULL CHECK(version BETWEEN 1 AND 10),
  designation varchar(150) NOT NULL,
  joining_date date NOT NULL,
  respond_by timestamptz NOT NULL,
  annual_ctc integer CHECK(annual_ctc>0 AND annual_ctc<=100000000),
  file_name varchar(150) NOT NULL,
  size_bytes integer NOT NULL CHECK(size_bytes BETWEEN 1 AND 3145728),
  content bytea NOT NULL CHECK(octet_length(content)=size_bytes),
  state text NOT NULL CHECK(state IN ('DRAFT','RELEASED','ACCEPTED','DECLINED','WITHDRAWN')),
  created_by varchar(64) REFERENCES admin_users(id) ON DELETE SET NULL,
  released_by varchar(64) REFERENCES admin_users(id) ON DELETE SET NULL,
  withdrawn_by varchar(64) REFERENCES admin_users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  released_at timestamptz,
  withdrawn_at timestamptz,
  responded_at timestamptz,
  response_note varchar(1000),
  UNIQUE(application_id,version)
);
ALTER TABLE applicant_offers ADD COLUMN IF NOT EXISTS generated_snapshot jsonb;
ALTER TABLE applicant_offers ADD COLUMN IF NOT EXISTS revision_reason varchar(500);
CREATE UNIQUE INDEX IF NOT EXISTS applicant_offers_current_idx ON applicant_offers(application_id) WHERE state IN ('DRAFT','RELEASED','ACCEPTED');
ALTER TABLE applicant_recruitment_events ADD COLUMN IF NOT EXISTS offer_id uuid REFERENCES applicant_offers(id) ON DELETE RESTRICT;
CREATE TABLE IF NOT EXISTS applicant_onboarding (
 id uuid PRIMARY KEY, application_id uuid NOT NULL UNIQUE REFERENCES applicant_applications(id) ON DELETE RESTRICT,
 applicant_id uuid NOT NULL REFERENCES applicant_accounts(id) ON DELETE RESTRICT,
 offer_id uuid NOT NULL UNIQUE REFERENCES applicant_offers(id) ON DELETE RESTRICT,
 designation varchar(120) NOT NULL, department varchar(120) NOT NULL, location varchar(120) NOT NULL,
 employment_type varchar(32) NOT NULL CHECK(employment_type IN ('Full-Time','Part-Time','Contract','Intern')),
 reporting_manager varchar(180), joining_date date NOT NULL,
 status text NOT NULL CHECK(status IN ('INVITED','SUBMITTED','CANCELLED')),
 employee_id varchar(64) UNIQUE REFERENCES employees(id) ON DELETE SET NULL,
 invited_by varchar(64) REFERENCES admin_users(id) ON DELETE SET NULL,
 invited_at timestamptz NOT NULL DEFAULT now(),submitted_at timestamptz,cancelled_at timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS applicant_onboarding_one_active_idx ON applicant_onboarding(applicant_id) WHERE status IN ('INVITED','SUBMITTED');





CREATE TABLE IF NOT EXISTS applicant_application_documents (
  application_id uuid NOT NULL,
  document_id uuid NOT NULL,
  applicant_id uuid NOT NULL,
  position smallint NOT NULL CHECK (position BETWEEN 0 AND 9),
  PRIMARY KEY (application_id, document_id),
  UNIQUE (application_id, position),
  FOREIGN KEY (application_id, applicant_id) REFERENCES applicant_applications(id, applicant_id) ON DELETE CASCADE,
  FOREIGN KEY (document_id, applicant_id) REFERENCES applicant_documents(id, applicant_id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS applicant_application_documents_doc_idx ON applicant_application_documents(document_id);

CREATE TABLE IF NOT EXISTS applicant_application_history (
  id uuid PRIMARY KEY,
  application_id uuid NOT NULL REFERENCES applicant_applications(id) ON DELETE CASCADE,
  from_status text CHECK (from_status IN ('SUBMITTED','UNDER_REVIEW','SHORTLISTED','REJECTED')),
  to_status text NOT NULL CHECK (to_status IN ('SUBMITTED','UNDER_REVIEW','SHORTLISTED','REJECTED')),
  actor_id varchar(64) REFERENCES admin_users(id) ON DELETE SET NULL,
  actor_name varchar(150),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS applicant_application_history_list_idx ON applicant_application_history (application_id, created_at DESC, id);

CREATE TABLE IF NOT EXISTS applicant_application_notes (
  id uuid PRIMARY KEY,
  application_id uuid NOT NULL REFERENCES applicant_applications(id) ON DELETE CASCADE,
  actor_id varchar(64) REFERENCES admin_users(id) ON DELETE SET NULL,
  actor_name varchar(150) NOT NULL,
  text varchar(1000) NOT NULL CHECK (length(btrim(text)) > 0),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS applicant_application_notes_list_idx ON applicant_application_notes (application_id, created_at DESC, id);
`;

export async function initRecruitmentTables() {
  await getDatabasePool().query(recruitmentSchema);
}
