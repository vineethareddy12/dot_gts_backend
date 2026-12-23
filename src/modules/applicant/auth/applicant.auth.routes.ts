import { createHash } from 'node:crypto';
import { Router, type Request, type RequestHandler, type Response } from 'express';
import type { Pool } from 'pg';
import { z } from 'zod';
import { env } from '../../../config/env';
import { getDatabasePool } from '../../../database/connection';
import { APPLICANT_SESSION_MS, ApplicantConflict, createApplicantAuthService } from './applicant.auth.service';
import { applicantPhoneSchema } from './applicant.phone';
import { createApplicantResetMail } from './applicant.auth.mail';

const COOKIE = 'applicant_session';
const tokenSchema = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
const emailSchema = z.string().trim().max(254).email().transform((email) => email.toLowerCase());
const passwordSchema = z.string().max(72).refine(
  (password) => Array.from(password).length >= 8 && Buffer.byteLength(password, 'utf8') <= 72,
  'Use at least 8 characters and no more than 72 UTF-8 bytes.',
);
const credentialsSchema = z.object({ email: emailSchema, password: passwordSchema }).strict();
const registerSchema = credentialsSchema.extend({
  fullName: z.string().trim().min(2).max(100).refine((name) => !/[\x00-\x1F\x7F]/.test(name)),
  phone: applicantPhoneSchema,
}).strict();
const forgotSchema = z.object({ email: emailSchema }).strict();
const changePasswordSchema = z.object({ currentPassword: passwordSchema, newPassword: passwordSchema }).strict();
const resetSchema = z.object({ token: tokenSchema, password: passwordSchema }).strict();

const forgotReply = {
  success: true,
  message: 'If an account exists and password recovery is available, a reset link will be sent.',
};

type LimitStore = Map<string, { count: number; expires: number }>;
const WINDOW_MS = 15 * 60 * 1000;
const MAX_BUCKETS = 10_000;

function rateLimit(store: LimitStore, key: string, limit: number) {
  const now = Date.now();
  let entry = store.get(key);
  if (!entry || entry.expires <= now) {
    if (!entry && store.size >= MAX_BUCKETS) {
      for (const [storedKey, bucket] of store) {
        if (bucket.expires <= now) store.delete(storedKey);
      }
      if (store.size >= MAX_BUCKETS) return false;
    }
    entry = { count: 0, expires: now + WINDOW_MS };
    store.set(key, entry);
  }
  entry.count++;
  return entry.count <= limit;
}

export function sessionCookie(req: Request) {
  const values = (req.headers.cookie ?? '').split(';').map((part) => part.trim())
    .filter((part) => part.startsWith(COOKIE + '='));
  if (values.length !== 1) return null;
  const parsed = tokenSchema.safeParse(values[0].slice(COOKIE.length + 1));
  return parsed.success ? parsed.data : null;
}

export function createApplicantAuthRouter({
  getPool = getDatabasePool,
  frontendUrl = env.FRONTEND_URL,
  secure = env.NODE_ENV === 'production',
  deliverReset,
}: {
  getPool?: () => Pool;
  frontendUrl?: string;
  secure?: boolean;
  deliverReset?: (email: string, resetUrl: string) => Promise<void>;
} = {}) {
  let origin: string | undefined;
  try {
    const parsed = new URL(frontendUrl);
    if (parsed.protocol === 'https:' || (parsed.protocol === 'http:' && !secure)) origin = parsed.origin;
  } catch {
    // Misconfigured deployments fail closed for writes; only this module is affected.
  }

  const router = Router();
  const cookie = { httpOnly: true, secure, sameSite: 'lax' as const, path: '/' };
  const mail = deliverReset ? undefined : createApplicantResetMail();
  const service = createApplicantAuthService({
    getPool, appOrigin: origin ?? '', deliverReset: deliverReset ?? mail?.send,
  });
  const limits: LimitStore = new Map();

  router.use((req, res, next) => {
    res.set({
      'Cache-Control': 'no-store',
      'Referrer-Policy': 'no-referrer',
    });
    if (req.method === 'POST' && (!origin || req.get('origin') !== origin || !req.is('application/json'))) {
      res.status(403).json({ success: false, message: 'Request origin or content type is not allowed.' });
      return;
    }
    next();
  });

  // The upstream proxy can share an address, so use a coarse network limit plus bounded per-account buckets.
  // Use the socket peer only: arbitrary forwarding headers cannot reset the application limit.
  const networkAllowed = (req: Request, action: string, limit = 400) =>
    rateLimit(limits, action + ':network:' + (req.socket.remoteAddress ?? 'unknown'), limit);
  const accountAllowed = (action: string, value: string, limit: number) =>
    rateLimit(limits, action + ':account:' + createHash('sha256').update(value).digest('hex'), limit);
  const tooMany = (res: Response) => {
    res.set('Retry-After', String(WINDOW_MS / 1000)).status(429)
      .json({ success: false, message: 'Too many attempts. Please try again later.' });
  };
  const invalid = (res: Response) =>
    res.status(400).json({ success: false, message: 'Check the submitted fields and try again.' });
  const unavailable = (res: Response) =>
    res.status(503).json({ success: false, message: 'Applicant Accounts is temporarily unavailable. Try again shortly.' });

  function route(handler: (req: Request, res: Response) => Promise<void>): RequestHandler {
    return (req, res) => {
      void handler(req, res).catch(() => {
        console.error('Applicant Accounts request failed.');
        if (!res.headersSent) unavailable(res);
      });
    };
  }

  router.post('/register', route(async (req, res) => {
    if (!networkAllowed(req, 'register')) { tooMany(res); return; }
    const input = registerSchema.safeParse(req.body);
    if (!input.success) { invalid(res); return; }
    if (!accountAllowed('register', input.data.email, 6)) { tooMany(res); return; }
    try {
      const data = await service.register(input.data);
      res.status(201).json({ success: true, data });
    } catch (error) {
      if (!(error instanceof ApplicantConflict)) throw error;
      res.status(409).json({ success: false, message: 'An applicant account already exists with this email.' });
    }
  }));

  router.post('/login', route(async (req, res) => {
    if (!networkAllowed(req, 'login')) { tooMany(res); return; }
    const input = credentialsSchema.safeParse(req.body);
    if (!input.success) { invalid(res); return; }
    if (!accountAllowed('login', input.data.email, 15)) { tooMany(res); return; }
    const result = await service.login(input.data);
    if (!result) { res.status(401).json({ success: false, message: 'Email or password is incorrect.' }); return; }
    res.cookie(COOKIE, result.token, { ...cookie, maxAge: APPLICANT_SESSION_MS });
    res.json({ success: true, data: result.applicant });
  }));

  router.get('/me', route(async (req, res) => {
    const token = sessionCookie(req);
    const data = token ? await service.me(token) : null;
    if (!data) { res.status(401).json({ success: false, message: 'Sign in as an applicant to continue.' }); return; }
    res.json({ success: true, data });
  }));

  router.post('/logout', route(async (req, res) => {
    const token = sessionCookie(req);
    if (token) await service.logout(token);
    res.clearCookie(COOKIE, cookie);
    res.json({ success: true });
  }));

  router.post('/change-password', route(async (req, res) => {
    if (!networkAllowed(req, 'change-password')) { tooMany(res); return; }
    const token = sessionCookie(req);
    const account = token ? await service.me(token) : null;
    if (!token || !account) { res.status(401).json({ success: false, message: 'Sign in as an applicant to continue.' }); return; }
    const input = changePasswordSchema.safeParse(req.body);
    if (!input.success) { invalid(res); return; }
    if (!accountAllowed('change-password', account.id, 6)) { tooMany(res); return; }
    const result = await service.changePassword({ token, ...input.data });
    if (result.status === 'incorrect') { res.status(400).json({ success: false, code: 'INCORRECT_CURRENT_PASSWORD', message: 'Current password is incorrect.' }); return; }
    if (result.status === 'reuse') { res.status(400).json({ success: false, code: 'PASSWORD_REUSED', message: 'Choose a different new password.' }); return; }
    if (result.status !== 'changed') { res.status(401).json({ success: false, message: 'Sign in as an applicant to continue.' }); return; }
    res.cookie(COOKIE, result.token, { ...cookie, maxAge: APPLICANT_SESSION_MS });
    res.json({ success: true });
  }));

  router.post('/forgot-password', route(async (req, res) => {
    if (!networkAllowed(req, 'forgot')) { tooMany(res); return; }
    const input = forgotSchema.safeParse(req.body);
    if (!input.success) { invalid(res); return; }
    const email = input.data.email;
    const permitted = accountAllowed('forgot', email, 3);
    // Return the same response without waiting for an account lookup or SMTP.
    res.json(forgotReply);
    if (permitted && (!mail || mail.allows(email))) setImmediate(() => {
      void service.forgotPassword(email).catch(() => console.error('Applicant recovery delivery failed.'));
    });
  }));

  router.post('/reset-password', route(async (req, res) => {
    if (!networkAllowed(req, 'reset')) { tooMany(res); return; }
    const input = resetSchema.safeParse(req.body);
    if (!input.success) { invalid(res); return; }
    if (!accountAllowed('reset', input.data.token, 6)) { tooMany(res); return; }
    if (!(await service.resetPassword(input.data))) {
      res.status(400).json({ success: false, message: 'This reset link is invalid or has expired.' });
      return;
    }
    res.clearCookie(COOKIE, cookie);
    res.json({ success: true });
  }));

  return router;
}

export default createApplicantAuthRouter();
