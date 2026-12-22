import type { Pool, PoolClient } from 'pg';
import { getDatabasePool } from '../../database/connection';
import { pageMetadata, type PageRequest } from '../../shared/pagination';

export class RecruitmentError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) { super(message); }
}
export const notFound = (label: string) => new RecruitmentError(404, 'NOT_FOUND', label + ' not found.');
export const applicantRequired = () => new RecruitmentError(401, 'APPLICANT_REQUIRED', 'Sign in as an applicant to continue.');
export type Queryable = Pick<Pool, 'query'>;

export async function transaction<T>(fn: (client: PoolClient) => Promise<T>) {
  const client = await getDatabasePool().connect();
  try {
    await client.query('BEGIN');
    const value = await fn(client);
    await client.query('COMMIT');
    return value;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

export async function lockApplicant(db: Queryable, identity: string) {
  const result = await db.query(
    "SELECT id FROM applicant_accounts WHERE id = $1 AND status = 'ACTIVE' FOR UPDATE", [identity],
  );
  if (!result.rows[0]) throw applicantRequired();
}

/** spec is built exclusively from code-owned SQL fragments and caller-bound values. */
export async function collectPage<T>(db: Queryable, page: PageRequest, spec: {
  from: string; where: string; select: string; values: unknown[]; sort: string; sortColumn: string;
}) {
  const { from, where, select, sort, sortColumn, values } = spec;
  const query = 'SELECT COALESCE((SELECT jsonb_agg(to_jsonb(p) ORDER BY p."' + sortColumn +
    '" DESC, p.id ASC) FROM (SELECT ' + select + ' FROM ' + from + ' WHERE ' + where +
    ' ORDER BY ' + sort + ' LIMIT $' + (values.length + 1) + ' OFFSET $' + (values.length + 2) +
    ") p), '[]'::jsonb) AS data, (SELECT count(*) FROM " + from + ' WHERE ' + where + ') AS total';
  const result = await db.query<{ data: T[]; total: string }>(query, [...values, page.pageSize, page.offset]);
  const { data, total } = result.rows[0];
  return { data, pagination: pageMetadata(page, Number(total)) };
}
