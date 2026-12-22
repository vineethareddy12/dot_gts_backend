import nodemailer from 'nodemailer';
import { z } from 'zod';
import { env } from '../../../config/env';

const subject = 'Reset your GTSInfo applicant password';
const resetBody = (url: string) =>
  `Use this link within 30 minutes to choose a new password:\n\n${url}\n\nIf you did not request this, ignore this email.`;
const failed = () => new Error('Applicant recovery email delivery failed.');

export function createResendResetSender({
  key,
  from,
  request = globalThis.fetch,
}: {
  key: string;
  from: string;
  request?: typeof fetch;
}) {
  return async (email: string, resetUrl: string) => {
    try {
      const response = await request('https://api.resend.com/emails', {
        method: 'POST',
        headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ from, to: [email], subject, text: resetBody(resetUrl) }),
        signal: AbortSignal.timeout(10_000),
        redirect: 'error',
      });
      if (!response.ok) throw failed();
      const payload: unknown = await response.json();
      if (typeof payload !== 'object' || !payload || !('id' in payload) ||
          typeof payload.id !== 'string' || !payload.id) throw failed();
    } catch {
      // Upstream errors can contain private mail details. Never expose or log them.
      throw failed();
    }
  };
}

function parseSender(value: string) {
  if (/[\x00-\x1F\x7F]/.test(value)) return undefined;
  const named = /^([^<>]*)<([^<>]+)>$/.exec(value);
  const email = (named?.[2] ?? value).trim();
  if (!z.string().max(254).email().safeParse(email).success) return undefined;
  const name = named?.[1].trim() || 'GTSInfo Careers';
  return name.length <= 120 ? { name, email } : undefined;
}

function escapeHtml(value: string) {
  return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;')
    .replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/'/g, '&#39;');
}

export function createBrevoResetSender({
  key,
  sender,
  request = globalThis.fetch,
}: {
  key: string;
  sender: { name: string; email: string };
  request?: typeof fetch;
}) {
  return async (email: string, resetUrl: string) => {
    try {
      const response = await request('https://api.brevo.com/v3/smtp/email', {
        method: 'POST',
        headers: { 'api-key': key, 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({
          sender, to: [{ email }], subject, textContent: resetBody(resetUrl),
          htmlContent: '<p>Use this link within 30 minutes to choose a new password:</p>'
            + '<p><a href="' + escapeHtml(resetUrl) + '">Reset your password</a></p>'
            + '<p>If you did not request this, ignore this email.</p>',
        }),
        signal: AbortSignal.timeout(10_000),
        redirect: 'error',
      });
      if (!response.ok) throw failed();
      const payload: unknown = await response.json();
      if (typeof payload !== 'object' || !payload || !('messageId' in payload) ||
          typeof payload.messageId !== 'string' || !payload.messageId) throw failed();
    } catch {
      throw failed();
    }
  };
}

function createSmtpResetSender() {
  if (!env.SMTP_USER || !env.SMTP_PASS) return undefined;
  const transport = nodemailer.createTransport({
    host: env.SMTP_HOST,
    port: env.SMTP_PORT,
    secure: env.SMTP_SECURE,
    requireTLS: !env.SMTP_SECURE,
    auth: { user: env.SMTP_USER, pass: env.SMTP_PASS },
    connectionTimeout: 5_000,
    greetingTimeout: 5_000,
    socketTimeout: 10_000,
    logger: false,
    debug: false,
  });

  return async (email: string, resetUrl: string) => {
    const result = await transport.sendMail({
      from: { name: 'GTSInfo Careers', address: env.SMTP_FROM_EMAIL },
      to: email,
      subject,
      text: resetBody(resetUrl),
      disableFileAccess: true,
      disableUrlAccess: true,
    });
    if (result.accepted.length !== 1) throw failed();
  };
}

export function createApplicantResetMail(config = process.env) {
  // Never use the employee mailer's simulated delivery. Off until explicitly configured.
  if (config.APPLICANT_RESET_EMAIL_ENABLED !== 'true' || config.NODE_ENV === 'test') return undefined;
  const rawAllowlist = config.APPLICANT_RESET_EMAIL_ALLOWLIST;
  const allowlist = rawAllowlist === undefined ? undefined :
    new Set(rawAllowlist.split(',').map((entry) => entry.trim().toLowerCase()).filter(Boolean));
  // Deploy-time override for rollout, without needing to delete the test allowlist.
  // The recovery service still requires an active applicant before creating a token.
  const allRegistered = config.APPLICANT_RESET_EMAIL_SCOPE === 'all_registered';
  const allows = (email: string) => allRegistered || !allowlist || allowlist.has(email);
  if (config.APPLICANT_RESET_EMAIL_PROVIDER === 'brevo') {
    const key = config.APPLICANT_RESET_BREVO_API_KEY?.trim();
    const sender = parseSender(config.APPLICANT_RESET_EMAIL_FROM?.trim() ?? '');
    if (!key || !sender) return undefined;
    return { send: createBrevoResetSender({ key, sender }), allows };
  }
  if (config.APPLICANT_RESET_EMAIL_PROVIDER === 'resend') {
    const key = config.APPLICANT_RESET_RESEND_API_KEY?.trim();
    const from = config.APPLICANT_RESET_EMAIL_FROM?.trim();
    if (!key || !from) return undefined;
    return { send: createResendResetSender({ key, from }), allows };
  }
  if (config.APPLICANT_RESET_EMAIL_PROVIDER === 'smtp') {
    const send = createSmtpResetSender();
    return send ? { send, allows } : undefined;
  }
  return undefined;
}
