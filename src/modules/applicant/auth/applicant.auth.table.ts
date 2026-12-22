import { getDatabasePool } from '../../../database/connection';

/** Additive and idempotent; does not read or modify admin or employee accounts. */
export const applicantAuthSchema = `
CREATE TABLE IF NOT EXISTS applicant_accounts (
  id uuid PRIMARY KEY,
  full_name varchar(100) NOT NULL CHECK (length(btrim(full_name)) >= 2),
  email varchar(254) NOT NULL UNIQUE CHECK (email = lower(btrim(email))),
  password_hash text NOT NULL,
  status text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'DISABLED')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS applicant_sessions (
  id uuid PRIMARY KEY,
  applicant_id uuid NOT NULL REFERENCES applicant_accounts(id) ON DELETE CASCADE,
  token_hash char(64) NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz
);
CREATE INDEX IF NOT EXISTS applicant_sessions_account_idx ON applicant_sessions(applicant_id);
CREATE INDEX IF NOT EXISTS applicant_sessions_expiry_idx ON applicant_sessions(expires_at);

CREATE TABLE IF NOT EXISTS applicant_password_resets (
  id uuid PRIMARY KEY,
  applicant_id uuid NOT NULL REFERENCES applicant_accounts(id) ON DELETE CASCADE,
  token_hash char(64) NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  used_at timestamptz
);
CREATE INDEX IF NOT EXISTS applicant_password_resets_account_idx ON applicant_password_resets(applicant_id);
CREATE INDEX IF NOT EXISTS applicant_password_resets_expiry_idx ON applicant_password_resets(expires_at);
`;

export async function initApplicantAuthTables() {
  await getDatabasePool().query(applicantAuthSchema);
}
