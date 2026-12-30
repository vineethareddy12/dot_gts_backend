import {initSiteTables} from '../modules/site/site.table';
import { Client } from 'pg';
import { env } from '../config/env';
import { initAdminUsersTable } from '../modules/admin/auth/admin.auth.table';
import { initAuditLogsTable } from '../modules/admin/dashboard/admin.dashboard.table';
import { initEmployeeModuleTables } from '../modules/admin/employees/admin.employees.table';
import { initApplicantAuthTables } from '../modules/applicant/auth/applicant.auth.table';
import { initRecruitmentTables } from '../modules/recruitment/recruitment.table';

export async function autoMigrateDatabase(): Promise<{ success: boolean; message: string }> {
  console.log('🔄 Checking PostgreSQL connection and automatic table creation...');

  try {
    if (process.env.GTS_MANAGED_STAGING !== 'true') {
    // 1. Parse database connection parameters
    const url = new URL(env.DATABASE_URL);
    const targetDatabase = url.pathname.replace('/', '') || 'gtsinfo_db';
    const host = url.hostname || 'localhost';
    const port = parseInt(url.port || '5432', 10);
    const user = decodeURIComponent(url.username || 'postgres');
    const password = decodeURIComponent(url.password || 'postgres');

    // 2. Connect to default postgres DB to ensure target database exists
    const adminClient = new Client({
      host,
      port,
      user,
      password,
      database: 'postgres',
      connectionTimeoutMillis: 5000,
    });

    try {
      await adminClient.connect();
      const checkDb = await adminClient.query(
        `SELECT 1 FROM pg_database WHERE datname = $1`,
        [targetDatabase]
      );

      if (checkDb.rowCount === 0) {
        console.log(`📦 Database "${targetDatabase}" does not exist. Creating automatically...`);
        await adminClient.query(`CREATE DATABASE "${targetDatabase}"`);
        console.log(`✅ Database "${targetDatabase}" created successfully!`);
      } else {
        console.log(`✅ Database "${targetDatabase}" exists.`);
      }
    } catch (adminErr: any) {
      console.warn(`⚠️  Could not auto-create database via default postgres DB (${adminErr.message}). Attempting direct connection...`);
    } finally {
      await adminClient.end().catch(() => {});
    }

    }

    // 3. Initialize module-specific tables
    await initAdminUsersTable();
    await initAuditLogsTable();
    await initEmployeeModuleTables();
    await initApplicantAuthTables();
    await initRecruitmentTables();
    await initSiteTables();

    console.log('✅ Active Tables verified & created automatically:');
    console.log('   • admin_users (auth)');
    console.log('   • audit_logs  (dashboard)');
    console.log('   • departments, employees (employees & ID cards)');

    return {
      success: true,
      message: 'Automatic database and table creation finished successfully.',
    };
  } catch (error: any) {
    console.warn('⚠️  [PostgreSQL Auto-Migrate Notice]:', error.message);
    console.warn('   Ensure PostgreSQL is running and DATABASE_URL in backend/.env has the correct user and password.');
    console.warn('   Application will continue using persistent in-memory fallback so the API server runs normally.');
    return {
      success: false,
      message: error.message,
    };
  }
}
