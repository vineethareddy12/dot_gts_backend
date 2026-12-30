import { mandatoryProfileFields, requiredValuePresent, type DocumentKind } from './recruitment.requirements';
import { randomUUID } from 'node:crypto';
import { isApplicantPhone } from '../applicant/auth/applicant.phone';
import { getDatabasePool } from '../../database/connection';
import type { PageRequest } from '../../shared/pagination';
import { applicantRequired, collectPage, lockApplicant, notFound, RecruitmentError, transaction, type Queryable } from './recruitment.shared';
import {
  MAX_DOCUMENT_BYTES, MAX_DOCUMENTS, readDocument, employmentHistoryComplete, type EmploymentEntry, type DocumentInput, type ProfilePatch,
} from './recruitment.validation';

export interface ApplicantProfile {
  fullName: string; email: string; phone: string | null; education: string | null;
  location: string | null; skills: string[]; experienceYears: number | null;
  college: string | null; graduationYear: number | null; employer: string | null;
  linkedinUrl: string | null; githubUrl: string | null; portfolioUrl: string | null;
  noticePeriodDays: number | null; expectedSalaryAnnual: number | null; employmentHistory: EmploymentEntry[];
}

// All new and updated applicant profiles require a phone. Legacy accounts may sign in to supply one.
export const phoneRequired = () => true;

export async function profileFor(db: Queryable, id: string, includeDisabled=false): Promise<ApplicantProfile> {
  const result = await db.query<ApplicantProfile>(
    `SELECT a.full_name AS "fullName", a.email, p.phone, p.education, p.location,
       COALESCE(p.skills, '[]'::jsonb) AS skills, p.experience_years::float AS "experienceYears",
       p.college, p.graduation_year AS "graduationYear", p.employer, p.linkedin_url AS "linkedinUrl",
       p.github_url AS "githubUrl", p.portfolio_url AS "portfolioUrl", p.notice_period_days AS "noticePeriodDays",
       p.expected_salary_annual AS "expectedSalaryAnnual", COALESCE(p.employment_history, '[]'::jsonb) AS "employmentHistory"
     FROM applicant_accounts a LEFT JOIN applicant_profiles p ON p.applicant_id = a.id
     WHERE a.id = $1 AND (a.status = 'ACTIVE' OR $2::boolean)`, [id,includeDisabled],
  );
  if (!result.rows[0]) throw applicantRequired();
  return result.rows[0];
}

export const getProfile = (id: string) => profileFor(getDatabasePool(), id);

export function updateProfile(id: string, patch: ProfilePatch) {
  return transaction(async (client) => {
    await lockApplicant(client, id);
    const existing = await profileFor(client, id);
    const phone = patch.phone !== undefined ? patch.phone : existing.phone;
    if (!isApplicantPhone(phone)) throw new RecruitmentError(400, 'PHONE_REQUIRED', 'Enter a valid phone number before saving your profile.');
    const merged = {...existing};
    for (const key of mandatoryProfileFields) {
      if (patch[key] !== undefined) Object.assign(merged,{[key]:patch[key]});
    }
    if (mandatoryProfileFields.some(key=>!requiredValuePresent(merged[key]))) {
      throw new RecruitmentError(400, 'PROFILE_INCOMPLETE', 'Complete all required profile fields before saving. Expected salary, GitHub and portfolio are optional.');
    }
    const history = patch.employmentHistory ?? existing.employmentHistory;
    if (!employmentHistoryComplete(merged.experienceYears, history)) {
      throw new RecruitmentError(400, 'EMPLOYMENT_HISTORY_REQUIRED', 'Enter complete employment history for experienced applicants.');
    }
    if (patch.fullName !== undefined && patch.fullName !== existing.fullName) {
      await client.query('UPDATE applicant_accounts SET full_name = $2, updated_at = now() WHERE id = $1', [id, patch.fullName]);
    }
    await client.query(
      `INSERT INTO applicant_profiles (applicant_id, phone, education, skills, experience_years, location, college, graduation_year, employer, linkedin_url, github_url, portfolio_url, notice_period_days, expected_salary_annual, employment_history)
       VALUES ($1, $2, $3, $4::jsonb, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15::jsonb)
       ON CONFLICT (applicant_id) DO UPDATE SET phone = EXCLUDED.phone, education = EXCLUDED.education,
          skills = EXCLUDED.skills, experience_years = EXCLUDED.experience_years, location = EXCLUDED.location,
          college = EXCLUDED.college, graduation_year = EXCLUDED.graduation_year, employer = EXCLUDED.employer,
          linkedin_url = EXCLUDED.linkedin_url, github_url = EXCLUDED.github_url, portfolio_url = EXCLUDED.portfolio_url, notice_period_days = EXCLUDED.notice_period_days, expected_salary_annual = EXCLUDED.expected_salary_annual, employment_history = EXCLUDED.employment_history, updated_at = now()`,
      [
        id, phone,
        patch.education !== undefined ? patch.education : existing.education,
        JSON.stringify(patch.skills ?? existing.skills),
        patch.experienceYears !== undefined ? patch.experienceYears : existing.experienceYears,
        patch.location !== undefined ? patch.location : existing.location,
        patch.college !== undefined ? patch.college : existing.college,
        patch.graduationYear !== undefined ? patch.graduationYear : existing.graduationYear,
        patch.employer !== undefined ? patch.employer : existing.employer,
        patch.linkedinUrl !== undefined ? patch.linkedinUrl : existing.linkedinUrl,
        patch.githubUrl !== undefined ? patch.githubUrl : existing.githubUrl,
        patch.portfolioUrl !== undefined ? patch.portfolioUrl : existing.portfolioUrl,
        patch.noticePeriodDays !== undefined ? patch.noticePeriodDays : existing.noticePeriodDays,
        patch.expectedSalaryAnnual !== undefined ? patch.expectedSalaryAnnual : existing.expectedSalaryAnnual,
        JSON.stringify(history),
      ],
    );
    return profileFor(client, id);
  });
}

export interface DocumentSummary {
  id: string; kind: DocumentKind; fileName: string; mimeType: string;
  sizeBytes: number; createdAt: string; attached: boolean;
}
export interface PrivateFile { fileName: string; mimeType: string; sizeBytes: number; content: Buffer }
export const docFields = 'd.id, COALESCE(d.document_category,d.kind) AS kind, d.file_name AS "fileName", d.mime_type AS "mimeType", ' +
  'd.size_bytes AS "sizeBytes", d.created_at AS "createdAt"';
const attachmentExists = 'EXISTS (SELECT 1 FROM applicant_application_documents ad WHERE ad.document_id = d.id)';

export function listDocuments(id: string, page: PageRequest) {
  return collectPage<DocumentSummary>(getDatabasePool(), page, {
    from: 'applicant_documents d', where: 'd.applicant_id = $1', values: [id],
    select: docFields + ', ' + attachmentExists + ' AS attached',
    sort: 'd.created_at DESC, d.id ASC', sortColumn: 'createdAt',
  });
}

export function uploadDocument(id: string, input: DocumentInput) {
  const doc = readDocument(input);
  if (!doc) throw new RecruitmentError(400, 'INVALID_DOCUMENT', 'Upload a valid PDF résumé or PDF, JPG, or PNG certificate.');
  return transaction(async (client) => {
    await lockApplicant(client, id);
    const totals = await client.query<{ count: string; size: string }>(
      'SELECT count(*) AS count, COALESCE(sum(size_bytes),0) AS size FROM applicant_documents WHERE applicant_id = $1', [id],
    );
    if (Number(totals.rows[0].count) >= MAX_DOCUMENTS || Number(totals.rows[0].size) + doc.content.length > MAX_DOCUMENT_BYTES) {
      throw new RecruitmentError(409, 'DOCUMENT_QUOTA', 'Document storage is full. Remove an unused document before uploading.');
    }
    const result = await client.query<DocumentSummary>(
      `INSERT INTO applicant_documents AS d (id, applicant_id, kind, file_name, mime_type, size_bytes, content, document_category)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING ${docFields}, false AS attached`,
      [randomUUID(), id, input.kind === 'RESUME' ? 'RESUME' : 'CERTIFICATE', input.fileName, doc.mimeType, doc.content.length, doc.content, input.kind === 'RESUME' || input.kind === 'CERTIFICATE' ? null : input.kind],
    );
    return result.rows[0];
  });
}

export async function getOwnDocument(id: string, docId: string): Promise<PrivateFile> {
  const result = await getDatabasePool().query<PrivateFile>(
    `SELECT file_name AS "fileName", mime_type AS "mimeType", size_bytes AS "sizeBytes", content
     FROM applicant_documents WHERE applicant_id = $1 AND id = $2`, [id, docId],
  );
  if (!result.rows[0]) throw notFound('Document');
  return result.rows[0];
}

export function deleteDocument(id: string, docId: string) {
  return transaction(async (client) => {
    await lockApplicant(client, id);
    const result = await client.query<{attached: boolean}>(
      'SELECT ' + attachmentExists + ' AS attached FROM applicant_documents d WHERE d.applicant_id = $1 AND d.id = $2',
      [id, docId],
    );
    if (!result.rows[0]) throw notFound('Document');
    if (result.rows[0].attached) {
      throw new RecruitmentError(409, 'DOCUMENT_ATTACHED', 'A submitted application uses this document. It cannot be deleted.');
    }
    await client.query('DELETE FROM applicant_documents WHERE applicant_id = $1 AND id = $2', [id, docId]);
  });
}
