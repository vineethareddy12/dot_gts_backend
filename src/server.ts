import { createApp } from './app';
import { env } from './config/env';
import { autoMigrateDatabase } from './database/autoMigrate';

const app = createApp();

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
  await autoMigrateDatabase();
});

// Process signal handling
process.on('SIGTERM', () => {
  console.log('SIGTERM signal received: closing HTTP server');
  server.close(() => {
    console.log('HTTP server closed');
  });
});

process.on('SIGINT', () => {
  console.log('SIGINT signal received: closing HTTP server');
  server.close(() => {
    console.log('HTTP server closed');
  });
});
