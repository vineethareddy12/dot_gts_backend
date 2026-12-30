import { createApp } from './app';
import { env } from './config/env';
import { autoMigrateDatabase } from './database/autoMigrate';
import { startRecruitmentEmailWorker } from './modules/recruitment/recruitment.email-worker';

const app = createApp();
let stopRecruitmentMail=()=>{};

const server = app.listen(env.PORT, async () => {
  console.log('====================================================');
  console.log(`🚀 GTS Enterprise Backend API Server Started`);
  console.log(`📡 URL: http://localhost:${env.PORT}`);
  console.log(`🩺 Health check: http://localhost:${env.PORT}/api/v1/health`);
  console.log(`📑 Swagger Docs: http://localhost:${env.PORT}/api-docs`);
  console.log(`🔐 Admin Auth: http://localhost:${env.PORT}/api/v1/admin/auth/login`);
  console.log(`📊 Admin Dashboard: http://localhost:${env.PORT}/api/v1/admin/dashboard/stats`);
  console.log(`🌐 Frontend Allowed Origin: ${env.FRONTEND_URL}`);
  console.log(`⚙️  Environment: ${env.NODE_ENV}`);
  console.log('====================================================');

  // Automatically create database and tables
  const result=await autoMigrateDatabase();
  if(result.success)stopRecruitmentMail=startRecruitmentEmailWorker();
});

// Process signal handling
process.on('SIGTERM', () => {
  stopRecruitmentMail();
  console.log('SIGTERM signal received: closing HTTP server');
  server.close(() => {
    console.log('HTTP server closed');
  });
});

process.on('SIGINT', () => {
  stopRecruitmentMail();
  console.log('SIGINT signal received: closing HTTP server');
  server.close(() => {
    console.log('HTTP server closed');
  });
});
