import { publicRequirementsSql } from '../../recruitment/recruitment.requirements';
import { randomUUID } from 'node:crypto';
import { getDatabasePool } from '../../../database/connection';
import { pageMetadata, type PageRequest } from '../../../shared/pagination';
import type { JobFields, JobFilters } from './admin.jobs.validation';

export type Actor = { id: string; email: string };
const today = "(now() AT TIME ZONE 'Asia/Kolkata')::date";
const cols = `id, slug, title, department, employment_type AS "employmentType",
 location, work_mode AS "workMode", experience, openings, salary_range AS "salaryRange",
 deadline::text AS deadline, status, is_featured AS "isFeatured", summary,
 responsibilities, qualifications, technical_skills AS "technicalSkills", ${publicRequirementsSql} AS "applicationRequirements",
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

export async function listAdminJobs(filters: JobFilters, pagination: PageRequest) {
  const clauses: string[] = [];
  const values: unknown[] = [];
  const bind = (value: unknown) => '$' + values.push(value);
  if (filters.q) {
    const param = bind(filters.q);
    clauses.push('(strpos(lower(title), lower(' + param + ')) > 0 OR strpos(lower(department), lower(' + param +
      ')) > 0 OR strpos(lower(location), lower(' + param + ')) > 0 OR EXISTS (' +
      'SELECT 1 FROM jsonb_array_elements_text(technical_skills) skill(value) ' +
      'WHERE strpos(lower(skill.value), lower(' + param + ')) > 0))');
  }
  for (const [column, value] of [
    ['department', filters.department], ['employment_type', filters.employmentType],
    ['work_mode', filters.workMode], ['location', filters.location],
  ]) {
    if (value) clauses.push('lower(btrim(' + column + ')) = lower(' + bind(value) + ')');
  }
  if (filters.featured !== undefined) clauses.push('is_featured = ' + bind(filters.featured === 'true'));
  const published = "status = 'open' AND (deadline IS NULL OR deadline >= " + today + ")";
  const expired = "status = 'open' AND deadline < " + today;
  switch (filters.status) {
    case 'draft': clauses.push("status = 'draft'"); break;
    case 'closed': clauses.push("status = 'closed'"); break;
    case 'published': clauses.push(published); break;
    case 'expired': clauses.push(expired); break;
  }
  const where = clauses.length ? 'WHERE ' + clauses.join(' AND ') : '';
  const pool = getDatabasePool();
  const [result, totals, departments, locations] = await Promise.all([
    pool.query('SELECT ' + cols + ' FROM job_postings ' + where +
      ' ORDER BY updated_at DESC, id ASC LIMIT $' + (values.length + 1) + ' OFFSET $' + (values.length + 2),
      [...values, pagination.pageSize, pagination.offset]),
    pool.query('SELECT COUNT(*)::int AS "all",' +
      "COUNT(*) FILTER (WHERE status = 'draft')::int AS draft," +
      "COUNT(*) FILTER (WHERE status = 'closed')::int AS closed," +
      "COUNT(*) FILTER (WHERE " + published + ")::int AS published," +
      "COUNT(*) FILTER (WHERE " + expired + ")::int AS expired," +
      "COUNT(*) FILTER (WHERE " + (clauses.length ? clauses.join(' AND ') : 'TRUE') + ")::int AS matching FROM job_postings", values),
    pool.query("SELECT min(btrim(department)) AS value FROM job_postings WHERE btrim(department) <> '' " +
      "AND (strpos(lower(department), lower($1)) > 0 OR $1 = '') " +
      "GROUP BY lower(btrim(department)) ORDER BY lower(btrim(department)) LIMIT 10", [filters.department ?? '']),
    pool.query("SELECT min(btrim(location)) AS value FROM job_postings WHERE btrim(location) <> '' " +
      "AND (strpos(lower(location), lower($1)) > 0 OR $1 = '') " +
      "GROUP BY lower(btrim(location)) ORDER BY lower(btrim(location)) LIMIT 10", [filters.location ?? '']),
  ]);
  const { matching, ...statusCounts } = totals.rows[0];
  return {
    data: result.rows,
    pagination: pageMetadata(pagination, matching),
    statusCounts,
    facets: {
      departments: departments.rows.map(({ value }) => value as string),
      locations: locations.rows.map(({ value }) => value as string),
    },
  };
}

export async function getAdminJob(id: string) {
  const result = await getDatabasePool().query(`SELECT ${cols} FROM job_postings WHERE id = $1`, [id]);
  return result.rows[0] ?? null;
}

const valuesFor = (fields: JobFields) => [
  fields.title, fields.department, fields.employmentType, fields.location,
  fields.workMode, fields.experience, fields.openings, fields.salaryRange,
  fields.deadline, fields.isFeatured, fields.summary,
  JSON.stringify(fields.responsibilities), JSON.stringify(fields.qualifications), JSON.stringify(fields.technicalSkills), fields.applicationRequirements === undefined ? null : JSON.stringify(fields.applicationRequirements),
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
      responsibilities, qualifications, technical_skills, application_requirements, created_by
    )
    SELECT $1::varchar, $2::varchar, 'draft', $3::varchar, $4::varchar, $5::varchar,
      $6::varchar, $7::varchar, $8::varchar, $9::integer, $10::varchar, $11::date,
      $12::boolean, $13::text,
      $14::jsonb, $15::jsonb, $16::jsonb, COALESCE($17::jsonb, '{"profileFields":[],"documentKinds":[]}'::jsonb), $18::varchar WHERE ${activeAdmin('$18', '$19')}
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
      application_requirements = COALESCE($16::jsonb, application_requirements),
      updated_at = now()
    WHERE id = $1 AND ${activeAdmin('$17', '$18')}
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
