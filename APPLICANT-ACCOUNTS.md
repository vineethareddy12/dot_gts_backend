# Applicant Accounts

The six endpoints are mounted at `/api/v1/applicant/auth`: POST `register`, `login`, `logout`, `forgot-password`, `reset-password`, and GET `me`. Registration takes `fullName, email, password`, login `email, password`, forgot `email`, and reset `token, password`. Registration does not sign in. Login and `me` only return `id, fullName, email` under `data` with `success: true`.

Existing database initialization creates three additive, idempotent PostgreSQL tables: `applicant_accounts`, `applicant_sessions`, and `applicant_password_resets`. Nothing is seeded. `npm run db:init` also runs the initializer. Use only the intended database connection. Existing Admin authentication, employee onboarding and job routes are unchanged.

## Configuration

- `FRONTEND_URL`: the exact public origin configured in the Next applicant proxy. POST requests require the matching browser `Origin` and `application/json`. Use HTTPS for production. The frontend proxies the narrowly scoped API paths and passes the host-only session cookie; do not create a broad API proxy.
- Reset mail is off by default. For the approved [Brevo transactional HTTPS API](https://developers.brevo.com/reference/send-transac-email), set `APPLICANT_RESET_EMAIL_ENABLED=true`, `APPLICANT_RESET_EMAIL_PROVIDER=brevo`, backend-only `APPLICANT_RESET_BREVO_API_KEY`, and `APPLICANT_RESET_EMAIL_FROM` (verified sender email, optionally formatted as `GTSInfo Careers <no-reply@verified-domain.example>`). Do not expose the API key to the frontend or commit it.
- Optional alternative: HTTPS via [Resend](https://resend.com/docs/api-reference/emails/send-email), set `APPLICANT_RESET_EMAIL_ENABLED=true`, `APPLICANT_RESET_EMAIL_PROVIDER=resend`, backend-only `APPLICANT_RESET_RESEND_API_KEY` (sending access only), and `APPLICANT_RESET_EMAIL_FROM` (for example, `GTSInfo Careers <no-reply@verified-domain.example>`). Verify and authorize the sender domain with the provider first. Do not expose the key to the frontend or commit it.
- The alternative `APPLICANT_RESET_EMAIL_PROVIDER=smtp` uses existing `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, and `SMTP_FROM_EMAIL` with encrypted transport. Selecting Resend never falls back silently to SMTP.
- For a public staging test, set `APPLICANT_RESET_EMAIL_ALLOWLIST` to comma-separated exact test inboxes. If unset, all active applicant email addresses are eligible; if set to an empty value, none are eligible. When ready to open recovery to all active registered applicants, remove the test allowlist or explicitly set `APPLICANT_RESET_EMAIL_SCOPE=all_registered` to override it. Any other scope value preserves the allowlist behavior. When offline, unconfigured, or outside the allowlist, reset requests return the same generic response without issuing or logging a token. No email is sent in local integration tests.
- Passwords use the existing bcrypt library at cost 12. Set at least 8 characters, at most 72 UTF-8 bytes. Session and reset tokens are random and only hashes are stored. Reset links expire in 30 minutes, and changing a password uses each link once and ends active sessions.
- Sessions expire after 7 days; the browser cookie is HTTP-only, host-only, SameSite=Lax, and marked Secure in production. Every protected requester has their account status checked. Applicant cookies do not create an admin session.
- Basic bounded per-process abuse controls exist. Add origin-wide edge limits or a shared limiter before a high-traffic or multi-instance rollout.

## Tests

Use Node.js 22+ and a disposable local PGlite installation. Run `npm ci` and `npm run typecheck`, then `node --import tsx tests/applicant-auth.integration.cjs`. Set `PGLITE_MODULE` to the isolated package location if PGlite isn't installed next to the repository. The tests use an in-memory database and capture reset mail in an in-process collector; no staging data or actual email is used.
