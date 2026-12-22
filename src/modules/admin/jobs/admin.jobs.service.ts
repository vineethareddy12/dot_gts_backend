import { randomUUID } from 'node:crypto';
import { getDatabasePool } from '../../../database/connection';
import type { JobFields, JobFilters } from './admin.jobs.validation';

export type Actor = { id: string; email: string };
const today = "(now() AT TIME ZONE 'Asia/Kolkata')::date";
const cols = `id, slug, title, department, employment_type AS "employmentType",
 location, work_mode AS "workMode", experience, openings, salary_range AS "salaryRange",
 deadline::text AS deadline, status, is_featured AS "isFeatured", summary,
 responsibilities, qualifications, technical_skills AS "technicalSkills",
 created_at AS "createdAt", updated_at AS "updatedAt",
 (status = 'open' AND deadline < ${today}) IS TRUE AS "isExpired"`;

export class JobsError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

const activeAdmin = (idParam: string, emailParam: string) => `EXISTS (
  SELECT 1 FROM admin_users
    WHERE id = ${idParam} AND lower(email) = lower(${emailParam})
      AND is_active AND role IN ('SUPER_ADMIN', 'HR_MANAGER', 'RECRUITER')
)`;

export async function verifyJobsActor(actor: Actor) {
  const result = await getDatabasePool().query(`SELECT ${activeAdmin('$1', '$2')} AS allowed`, [actor.id, actor.email]);
  if (!result.rows[0]?.allowed) throw new JobsError(403, 'An active administrator account is required.');
}

export async function listAdminJobs(filters: JobFilters) {
  const clauses: string[] = [];
  const values: string[] = [];
  if (filters.q) {
    values.push(filters.q);
    clauses.push('(strpos(lower(title), lower($1)) > 0 OR strpos(lower(department), lower($1)) > 0 OR strpos(lower(location), lower($1)) > 0)');
  }
  switch (filters.status) {
    case 'draft': clauses.push("status = 'draft'"); break;
    case 'closed': clauses.push("status = 'closed'"); break;
    case 'published': clauses.push(`status = 'open' AND (deadline IS NULL OR deadline >= ${today})`); break;
    case 'expired': clauses.push(`status = 'open' AND deadline < ${today}`); break;
  }
  const where = clauses.length ? 'WHERE ' + clauses.join(' AND ') : '';
  const result = await getDatabasePool().query(`SELECT ${cols} FROM job_postings ${where}
    ORDER BY updated_at DESC, id ASC`, values);
  return result.rows;
}

export async function getAdminJob(id: string) {
  const result = await getDatabasePool().query(`SELECT ${cols} FROM job_postings WHERE id = $1`, [id]);
  return result.rows[0] ?? null;
}

const valuesFor = (fields: JobFields) => [
  fields.title, fields.department, fields.employmentType, fields.location,
  fields.workMode, fields.experience, fields.openings, fields.salaryRange,
  fields.deadline, fields.isFeatured, fields.summary,
  JSON.stringify(fields.responsibilities), JSON.stringify(fields.qualifications), JSON.stringify(fields.technicalSkills),
];

export async function createJobDraft(actor: Actor, fields: JobFields) {
  const id = randomUUID();
  const prefix = fields.title.normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 80).replace(/-$/, '') || 'role';
  const slug = `${prefix}-${id}`;
  const result = await getDatabasePool().query(`
    INSERT INTO job_postings (
      id, slug, status, title, department, employment_type, location, work_mode, experience,
      openings, salary_range, deadline, is_featured, summary,
      responsibilities, qualifications, technical_skills, created_by
    )
    SELECT $1::varchar, $2::varchar, 'draft', $3::varchar, $4::varchar, $5::varchar,
      $6::varchar, $7::varchar, $8::varchar, $9::integer, $10::varchar, $11::date,
      $12::boolean, $13::text,
      $14::jsonb, $15::jsonb, $16::jsonb, $17::varchar WHERE ${activeAdmin('$17', '$18')}
    RETURNING ${cols}`, [id, slug, ...valuesFor(fields), actor.id, actor.email]);
  if (!result.rows[0]) throw new JobsError(403, 'An active administrator account is required.');
  return result.rows[0];
}

export async function updateAdminJob(actor: Actor, id: string, fields: JobFields) {
  const result = await getDatabasePool().query(`
    UPDATE job_postings SET title = $2, department = $3, employment_type = $4,
      location = $5, work_mode = $6, experience = $7, openings = $8,
      salary_range = $9, deadline = $10::date, is_featured = $11, summary = $12,
      responsibilities = $13::jsonb, qualifications = $14::jsonb, technical_skills = $15::jsonb,
      updated_at = now()
    WHERE id = $1 AND ${activeAdmin('$16', '$17')}
      AND (status <> 'open' OR ((deadline IS NULL OR deadline >= ${today})
        AND ($10::date IS NULL OR $10::date >= ${today})))
    RETURNING ${cols}`, [id, ...valuesFor(fields), actor.id, actor.email]);
  if (result.rows[0]) return result.rows[0];
  await verifyJobsActor(actor);
  if (!(await getAdminJob(id))) throw new JobsError(404, 'Job not found.');
  throw new JobsError(409, 'This job has an expired deadline or you entered a past date. Close it before editing, then publish it explicitly when ready.');
}

export async function setJobVisibility(actor: Actor, id: string, operation: 'publish' | 'close') {
  const publishing = operation === 'publish';
  const result = await getDatabasePool().query(`
    UPDATE job_postings SET status = $2, updated_at = now()
    WHERE id = $1 AND ${activeAdmin('$3', '$4')} AND ${publishing
      ? `status IN ('draft', 'closed', 'open')
          AND (deadline IS NULL OR deadline >= ${today})
          AND btrim(title) <> '' AND btrim(summary) <> ''
          AND btrim(department) <> '' AND btrim(location) <> ''
          AND btrim(experience) <> '' AND openings > 0`
      : "status IN ('open', 'closed')"}
    RETURNING ${cols}`, [id, publishing ? 'open' : 'closed', actor.id, actor.email]);
  if (result.rows[0]) return result.rows[0];
  await verifyJobsActor(actor);
  if (!(await getAdminJob(id))) throw new JobsError(404, 'Job not found.');
  throw new JobsError(409, publishing
    ? 'Add the required job details and set a current deadline before publishing.'
    : 'A draft is not public and does not need to be closed.');
}
