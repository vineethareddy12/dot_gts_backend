import { publicRequirementsSql } from '../../recruitment/recruitment.requirements';
import { getDatabasePool } from '../../../database/connection';

export const PUBLIC_JOB_PAGE_SIZE = 10;
export const MAX_PUBLIC_JOB_PAGE = 1_000_000;

export interface PublicJobFilters {
  q?: string;
  department?: string;
  employmentType?: string;
  location?: string;
  workMode?: string;
  featured?: boolean;
  page?: number;
  pageSize?: number;
}

// Deadlines are dates, inclusive through the end of the day in India.
const visible = "status = 'open' AND (deadline IS NULL OR deadline >= (now() AT TIME ZONE 'Asia/Kolkata')::date)";
const fields = `id, slug, title, department, employment_type AS "employmentType",
  location, work_mode AS "workMode", experience, openings, salary_range AS "salaryRange",
  deadline::text AS deadline, is_featured AS "isFeatured", summary,
  responsibilities, qualifications, technical_skills AS "technicalSkills", ${publicRequirementsSql} AS "applicationRequirements"`;

export async function listPublicJobs(filters: PublicJobFilters = {}) {
  const page = filters.page ?? 1;
  const pageSize = filters.pageSize ?? PUBLIC_JOB_PAGE_SIZE;
  if (!Number.isInteger(page) || page < 1 || page > MAX_PUBLIC_JOB_PAGE ||
      !Number.isInteger(pageSize) || pageSize < 1 || pageSize > PUBLIC_JOB_PAGE_SIZE) {
    throw new RangeError('Invalid public job pagination.');
  }
  const where = [visible];
  const values: Array<string | number | boolean> = [];
  if (filters.q) {
    values.push(filters.q);
    const p = '$' + values.length;
    where.push(`(strpos(lower(title), lower(${p})) > 0 OR strpos(lower(summary), lower(${p})) > 0
      OR strpos(lower(technical_skills::text), lower(${p})) > 0)`);
  }
  for (const [column, value] of [
    ['department', filters.department], ['employment_type', filters.employmentType],
    ['location', filters.location], ['work_mode', filters.workMode],
  ] as const) {
    if (value) {
      values.push(value);
      where.push(`lower(${column}) = lower($${values.length})`);
    }
  }
  if (filters.featured !== undefined) {
    values.push(filters.featured);
    where.push(`is_featured = $${values.length}`);
  }
  const criteria = where.join(' AND ');
  const limitParameter = values.length + 1;
  const offsetParameter = values.length + 2;
  values.push(pageSize, (page - 1) * pageSize);

  // One database snapshot for the visible rows and their matching total.
  const { rows } = await getDatabasePool().query<{ data: Record<string, unknown>[]; total: string }>(
    `SELECT COALESCE((
        SELECT jsonb_agg(to_jsonb(p) - '_created_at'
          ORDER BY p."isFeatured" DESC, p._created_at DESC, p.id ASC)
        FROM (
          SELECT ${fields}, created_at AS _created_at FROM job_postings
          WHERE ${criteria}
          ORDER BY is_featured DESC, created_at DESC, id ASC
          LIMIT $${limitParameter} OFFSET $${offsetParameter}
        ) p
      ), '[]'::jsonb) AS data,
      (SELECT count(*) FROM job_postings WHERE ${criteria}) AS total`, values,
  );
  const total = Number(rows[0].total);
  return { data: rows[0].data, pagination: { page, pageSize, total, totalPages: Math.ceil(total / pageSize) } };
}

// Suggestions are bounded, and each filter accepts arbitrary exact values
// so a department/type/location outside these suggestions is still searchable.
export async function getPublicJobFacets() {
  const choices = [
    ['department', 'departments'], ['employment_type', 'employmentTypes'], ['location', 'locations'],
  ] as const;
  const select = choices.map(([column, key]) => `ARRAY(
    SELECT min(${column}) FROM job_postings WHERE ${visible} AND ${column} <> ''
    GROUP BY lower(${column}) ORDER BY lower(${column}) ASC LIMIT $1
  ) AS "${key}"`).join(', ');
  const { rows } = await getDatabasePool().query<{
    departments: string[]; employmentTypes: string[]; locations: string[];
  }>(`SELECT ${select}`, [PUBLIC_JOB_PAGE_SIZE]);
  return rows[0];
}

export async function getPublicJob(identifier: string) {
  const { rows } = await getDatabasePool().query(
    `SELECT ${fields} FROM job_postings WHERE ${visible} AND (id = $1 OR slug = $1)
      ORDER BY (id = $1) DESC LIMIT 1`, [identifier]);
  return rows[0] ?? null;
}
