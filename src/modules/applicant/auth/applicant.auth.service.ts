import bcrypt from 'bcryptjs';
import { applicantPhoneSchema } from './applicant.phone';
import type { Pool, PoolClient } from 'pg';
import { createHash, randomBytes, randomUUID } from 'node:crypto';

export interface ApplicantIdentity {
  id: string;
  fullName: string;
  email: string;
}

interface AccountRow {
  id: string;
  full_name: string;
  email: string;
  password_hash: string;
  status: 'ACTIVE' | 'DISABLED';
}

type Delivery = (email: string, resetUrl: string) => Promise<void>;
export const APPLICANT_SESSION_MS = 7 * 24 * 60 * 60 * 1000;
const RESET_MS = 30 * 60 * 1000;
const BCRYPT_COST = 12;
let dummyPasswordHash: Promise<string> | undefined;
const hashToken = (token: string) => createHash('sha256').update(token, 'ascii').digest('hex');
const makeToken = () => randomBytes(32).toString('base64url');
const identity = (account: Pick<AccountRow, 'id' | 'full_name' | 'email'>): ApplicantIdentity =>
  ({ id: account.id, fullName: account.full_name, email: account.email });

export class ApplicantConflict extends Error {}

async function inTransaction<T>(pool: Pool, operation: (connection: PoolClient) => Promise<T>): Promise<T> {
  const connection = await pool.connect();
  try {
    await connection.query('BEGIN');
    const value = await operation(connection);
    await connection.query('COMMIT');
    return value;
  } catch (error) {
    await connection.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    connection.release();
  }
}

export function createApplicantAuthService({
  getPool,
  appOrigin,
  deliverReset,
}: {
  getPool: () => Pool;
  appOrigin: string;
  deliverReset?: Delivery;
}) {
  return {
    async register({ fullName, email, password, phone }: { fullName: string; email: string; password: string; phone: string }) {
      const validatedPhone = applicantPhoneSchema.parse(phone);
      const hashed = await bcrypt.hash(password, BCRYPT_COST);
      return inTransaction(getPool(), async (connection) => {
        const result = await connection.query<Pick<AccountRow, 'id' | 'full_name' | 'email'>>(
          `INSERT INTO applicant_accounts (id, full_name, email, password_hash)
           VALUES ($1, $2, $3, $4) ON CONFLICT (email) DO NOTHING RETURNING id, full_name, email`,
          [randomUUID(), fullName, email, hashed],
        );
        if (!result.rows[0]) throw new ApplicantConflict();
        await connection.query('INSERT INTO applicant_profiles (applicant_id, phone) VALUES ($1, $2)', [result.rows[0].id, validatedPhone]);
        return identity(result.rows[0]);
      });
    },

    async login({ email, password }: { email: string; password: string }) {
      const pool = getPool();
      const candidate = (await pool.query<AccountRow>(
        'SELECT id, full_name, email, password_hash, status FROM applicant_accounts WHERE email = $1', [email],
      )).rows[0];
      const passwordHash = candidate?.password_hash ??
        await (dummyPasswordHash ??= bcrypt.hash(randomBytes(32).toString('hex'), BCRYPT_COST));
      if (!(await bcrypt.compare(password, passwordHash)) || !candidate || candidate.status !== 'ACTIVE') return null;
      const token = makeToken();
      return inTransaction(pool, async (connection) => {
        // Recheck under the same lock taken by reset so a stale password cannot create a fresh session.
        const account = (await connection.query<AccountRow>(
          'SELECT id, full_name, email, password_hash, status FROM applicant_accounts WHERE id = $1 FOR UPDATE',
          [candidate.id],
        )).rows[0];
        if (!account || account.status !== 'ACTIVE' || account.password_hash !== passwordHash) return null;
        await connection.query(
          'INSERT INTO applicant_sessions (id, applicant_id, token_hash, expires_at) VALUES ($1, $2, $3, $4)',
          [randomUUID(), account.id, hashToken(token), new Date(Date.now() + APPLICANT_SESSION_MS)],
        );
        return { applicant: identity(account), token };
      });
    },

    async me(token: string) {
      const result = await getPool().query<Pick<AccountRow, 'id' | 'full_name' | 'email'>>(
        `SELECT a.id, a.full_name, a.email FROM applicant_sessions s
         JOIN applicant_accounts a ON a.id = s.applicant_id
         WHERE s.token_hash = $1 AND s.revoked_at IS NULL AND s.expires_at > now() AND a.status = 'ACTIVE'`,
        [hashToken(token)],
      );
      return result.rows[0] ? identity(result.rows[0]) : null;
    },

    async logout(token: string) {
      await getPool().query(
        'UPDATE applicant_sessions SET revoked_at = now() WHERE token_hash = $1 AND revoked_at IS NULL',
        [hashToken(token)],
      );
    },

    async changePassword({ token, currentPassword, newPassword }: { token: string; currentPassword: string; newPassword: string }) {
      const pool = getPool();
      const digest = hashToken(token);
      const current = (await pool.query<AccountRow>(
        `SELECT a.id, a.full_name, a.email, a.password_hash, a.status
         FROM applicant_accounts a JOIN applicant_sessions s ON a.id = s.applicant_id
         WHERE s.token_hash = $1 AND s.revoked_at IS NULL AND s.expires_at > now() AND a.status = 'ACTIVE'`,
        [digest],
      )).rows[0];
      if (!current) return { status: 'unauthenticated' } as const;
      if (!(await bcrypt.compare(currentPassword, current.password_hash))) return { status: 'incorrect' } as const;
      if (await bcrypt.compare(newPassword, current.password_hash)) return { status: 'reuse' } as const;
      const replacementHash = await bcrypt.hash(newPassword, BCRYPT_COST);
      const replacementToken = makeToken();
      return inTransaction(pool, async (connection) => {
        // Serialize with login/reset and re-check the original password and session before changing it.
        const account = (await connection.query<AccountRow>(
          `SELECT id, full_name, email, password_hash, status FROM applicant_accounts WHERE id = $1 FOR UPDATE`,
          [current.id],
        )).rows[0];
        if (!account || account.status !== 'ACTIVE' || account.password_hash !== current.password_hash) {
          return { status: 'unauthenticated' } as const;
        }
        const session = (await connection.query(
          `SELECT id FROM applicant_sessions WHERE applicant_id = $1 AND token_hash = $2
           AND revoked_at IS NULL AND expires_at > now() FOR UPDATE`,
          [account.id, digest],
        )).rows[0];
        if (!session) return { status: 'unauthenticated' } as const;
        await connection.query('UPDATE applicant_accounts SET password_hash = $1, updated_at = now() WHERE id = $2', [replacementHash, account.id]);
        await connection.query('UPDATE applicant_password_resets SET used_at = now() WHERE applicant_id = $1 AND used_at IS NULL', [account.id]);
        await connection.query('UPDATE applicant_sessions SET revoked_at = now() WHERE applicant_id = $1 AND revoked_at IS NULL', [account.id]);
        await connection.query('INSERT INTO applicant_sessions (id, applicant_id, token_hash, expires_at) VALUES ($1, $2, $3, $4)',
          [randomUUID(), account.id, hashToken(replacementToken), new Date(Date.now() + APPLICANT_SESSION_MS)]);
        return { status: 'changed', token: replacementToken } as const;
      });
    },

    async forgotPassword(email: string) {
      if (!deliverReset) return; // Never make or print an unusable recovery link.
      const pool = getPool();
      const account = (await pool.query<{id: string; email: string}>(
        "SELECT id, email FROM applicant_accounts WHERE email = $1 AND status = 'ACTIVE'", [email],
      )).rows[0];
      if (!account) return;
      const token = makeToken();
      const digest = hashToken(token);
      await pool.query(
        'INSERT INTO applicant_password_resets (id, applicant_id, token_hash, expires_at) VALUES ($1, $2, $3, $4)',
        [randomUUID(), account.id, digest, new Date(Date.now() + RESET_MS)],
      );
      const url = new URL('/reset-password', appOrigin);
      url.searchParams.set('token', token);
      try {
        await deliverReset(account.email, url.href);
      } catch {
        // If mail is not accepted, invalidate this request without exposing provider details or the link.
        await pool.query(
          'UPDATE applicant_password_resets SET used_at = now() WHERE token_hash = $1 AND used_at IS NULL',
          [digest],
        );
        throw new Error('Applicant recovery email delivery failed.');
      }
    },

    async resetPassword({ token, password }: { token: string; password: string }) {
      const pool = getPool();
      const digest = hashToken(token);
      const request = (await pool.query<{ applicant_id: string }>(
        'SELECT applicant_id FROM applicant_password_resets WHERE token_hash = $1 AND used_at IS NULL AND expires_at > now()',
        [digest],
      )).rows[0];
      if (!request) return false;
      const hashed = await bcrypt.hash(password, BCRYPT_COST);
      return inTransaction(pool, async (connection) => {
        const account = (await connection.query<{id: string}>(
          "SELECT id FROM applicant_accounts WHERE id = $1 AND status = 'ACTIVE' FOR UPDATE",
          [request.applicant_id],
        )).rows[0];
        if (!account) return false;
        const consumed = await connection.query(
          `UPDATE applicant_password_resets SET used_at = now()
           WHERE token_hash = $1 AND applicant_id = $2 AND used_at IS NULL AND expires_at > now()`,
          [digest, account.id],
        );
        if (consumed.rowCount !== 1) return false;
        await connection.query('UPDATE applicant_accounts SET password_hash = $1, updated_at = now() WHERE id = $2', [hashed, account.id]);
        await connection.query('UPDATE applicant_password_resets SET used_at = now() WHERE applicant_id = $1 AND used_at IS NULL', [account.id]);
        await connection.query('UPDATE applicant_sessions SET revoked_at = now() WHERE applicant_id = $1 AND revoked_at IS NULL', [account.id]);
        return true;
      });
    },
  };
}
