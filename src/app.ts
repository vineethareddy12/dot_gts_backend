import express, { Application, Request, Response } from 'express';
import cors from 'cors';
import morgan from 'morgan';
import routes from './routes';
import { setupSwaggerDocs } from './docs/swagger';
import { notFoundHandler, errorHandler } from './shared/middlewares/error.middleware';
import { env } from './config/env';

export const createApp = (): Application => {
  const app = express();

  // ─── CORS ──────────────────────────────────────────────────
  app.use(
    cors({
      origin: [
        env.FRONTEND_URL,
        'http://localhost:3000',
        'http://localhost:3001',
        'http://127.0.0.1:3000',
      ],
      credentials: true,
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With'],
    })
  );

  // ─── Body Parsing ──────────────────────────────────────────
  app.use(express.json({ limit: '10mb' }));
  app.use(express.urlencoded({ extended: true, limit: '10mb' }));

  // ─── Request Logger ────────────────────────────────────────
  if (env.NODE_ENV !== 'test') {
    app.use(morgan('dev'));
  }

  // ─── Interactive Swagger API Documentation ─────────────────
  setupSwaggerDocs(app);

  // ─── API Routes ────────────────────────────────────────────
  app.use('/api/v1', routes);

  // ─── Root ──────────────────────────────────────────────────
  app.get('/', (_req: Request, res: Response) => {
    res.status(200).json({
      message: 'GTS Enterprise Platform — Node.js / Express Backend API',
      apiBase: '/api/v1',
      health: '/api/v1/health',
      swaggerDocs: '/api-docs',
    });
  });

  // ─── Error Handling ────────────────────────────────────────
  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
};
