import { Pool, PoolConfig } from 'pg';
import { env } from '../config/env';

let pool: Pool | null = null;

export function getDatabasePool(): Pool {
  if (!pool) {
    const config: PoolConfig = {
      connectionString: env.DATABASE_URL,
      max: 10,
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 5000,
    };

    pool = new Pool(config);

    pool.on('error', (err) => {
      console.error('[PostgreSQL Pool Unexpected Error]:', err.message);
    });
  }

  return pool;
}

export async function testDatabaseConnection(): Promise<boolean> {
  try {
    const p = getDatabasePool();
    const res = await p.query('SELECT NOW() AS current_time');
    return !!res.rows[0];
  } catch (err: any) {
    return false;
  }
}
