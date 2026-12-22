import { getDatabasePool } from '../../../database/connection';

export interface PublicJobFilters {
  q?: string;
  department?: string;
  employmentType?: string;
  location?: string;
  workMode?: string;
  featured?: boolean;
}

// Deadlines are dates, inclusive through the end of the day in India.
const visible = "status = 'open' AND (deadline IS NULL OR deadline >= (now() AT TIME ZONE 'Asia/Kolkata')::date)";
const fields = `id, slug, title, department, employment_type AS "employmentType",
  location, work_mode AS "workMode", experience, openings, salary_range AS "salaryRange",
  deadline::text AS deadline, is_featured AS "isFeatured", summary,
  responsibilities, qualifications, technical_skills AS "technicalSkills"`;

export async function listPublicJobs(filters: PublicJobFilters = {}) {
  const where = [visible];
  const values: string[] = [];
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
  if (filters.featured) where.push('is_featured = TRUE');
  const { rows } = await getDatabasePool().query(
    `SELECT ${fields} FROM job_postings WHERE ${where.join(' AND ')}
      ORDER BY is_featured DESC, created_at DESC, id ASC`, values);
  return rows;
}

export async function getPublicJob(identifier: string) {
  const { rows } = await getDatabasePool().query(
    `SELECT ${fields} FROM job_postings WHERE ${visible} AND (id = $1 OR slug = $1)
      ORDER BY (id = $1) DESC LIMIT 1`, [identifier]);
  return rows[0] ?? null;
}
