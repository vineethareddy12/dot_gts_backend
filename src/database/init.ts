import { autoMigrateDatabase } from './autoMigrate';

async function run() {
  console.log('====================================================');
  console.log('🚀 GTSInfo Database & Table Creation CLI Tool');
  console.log('====================================================');
  const result = await autoMigrateDatabase();
  if (result.success) {
    console.log('🎉 Database and tables are ready for production!');
    process.exit(0);
  } else {
    console.error('❌ Database migration encountered an issue:', result.message);
    process.exit(1);
  }
}

run();
