/*
 * Run with npm ci first. Use a disposable PGlite installation:
 * PGLITE_MODULE=<path to @electric-sql/pglite> node --import tsx tests/applicant-auth.integration.cjs
 * Runs only against an isolated in-memory database and in-process test mail collector.
 */
'use strict';
process.env.NODE_ENV = 'test';
process.env.FRONTEND_URL = 'http://localhost:3000';
delete process.env.APPLICANT_RESET_EMAIL_ENABLED;
const assert = require('node:assert/strict');
const express = require('express');
const { PGlite } = require(process.env.PGLITE_MODULE || '@electric-sql/pglite');
const { applicantAuthSchema } = require('../src/modules/applicant/auth/applicant.auth.table.ts');
const { createApplicantAuthRouter } = require('../src/modules/applicant/auth/applicant.auth.routes.ts');
const { createApplicantResetMail, createBrevoResetSender, createResendResetSender } = require('../src/modules/applicant/auth/applicant.auth.mail.ts');
const adminRoutes = require('../src/modules/admin/auth/admin.auth.routes.ts').default;
const rootRouter = require('../src/routes/index.ts').default;
const { createApp } = require('../src/app.ts');

const fixture = { fullName: '  Test Candidate  ', email: ' Candidate@Example.test ', password: 'IsolatedPass1!' };
const credentials = { email: fixture.email, password: fixture.password };
const newPassword = 'IsolatedPass2!';
const origin = 'http://localhost:3000';
const wait = (ms) => new Promise((done) => setTimeout(done, ms));

function createPool(db) {
  // PGlite is one database connection. Serialize client checkout and individual pool queries
  // so overlapping Express requests preserve transaction boundaries while exercising real SQL.
  let tail = Promise.resolve();
  async function connect() {
    let release;
    const prior = tail;
    tail = new Promise((done) => { release = done; });
    await prior;
    return {
      query: async (sql, parameters) => {
        const result = await db.query(sql, parameters);
        return { ...result, rowCount: result.affectedRows ?? result.rows.length };
      },
      release,
    };
  }
  return {
    connect,
    async query(sql, parameters) {
      const client = await connect();
      try { return await client.query(sql, parameters); } finally { client.release(); }
    },
  };
}

async function main() {
  const db = new PGlite();
  const pool = createPool(db);
  const emails = [];
  const app = express().use(express.json());
  app.use('/api/v1/applicant/auth', createApplicantAuthRouter({
    getPool: () => pool,
    frontendUrl: origin,
    secure: false,
    deliverReset: async (email, link) => { emails.push({ email, link }); },
  }));
  app.use('/api/v1/admin/auth', adminRoutes);
  const server = await new Promise((resolve) => {
    const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
  });
  const mountedServer = await new Promise((resolve) => {
    const listener = createApp().listen(0, '127.0.0.1', () => resolve(listener));
  });
  const request = async (path, status, { method = 'POST', body, cookie, source = origin } = {}) => {
    const headers = {};
    if (source) headers.origin = source;
    if (cookie) headers.cookie = cookie;
    if (method === 'POST') headers['Content-Type'] = 'application/json';
    const response = await fetch('http://127.0.0.1:' + server.address().port + '/api/v1/' + path, {
      method, headers, body: method === 'POST' ? JSON.stringify(body ?? {}) : undefined,
    });
    const json = await response.json();
    if (Array.isArray(status)) assert.ok(status.includes(response.status), path + ' unexpected status: ' + response.status);
    else assert.equal(response.status, status, path + ' unexpected status');
    return { json, headers: response.headers, status: response.status };
  };
  const auth = (path, code, args) => request('applicant/auth/' + path, code, args);
  const session = (response) => response.headers.get('set-cookie').split(';')[0];

  try {
    await db.exec(applicantAuthSchema);
    await db.exec(applicantAuthSchema); // idempotent install

    assert.ok(rootRouter.stack.some((entry) => entry.name === 'router' && entry.regexp.test('/applicant/auth')));
    const mounted = await fetch('http://127.0.0.1:' + mountedServer.address().port + '/api/v1/applicant/auth/me');
    assert.equal(mounted.status, 401, 'Actual app mounts applicant route');

    await auth('me', 401, { method: 'GET' });
    await auth('register', 403, { body: fixture, source: null });
    await auth('register', 400, { body: { ...fixture, fullName: ' A ' } });
    await auth('register', 400, { body: { ...fixture, password: 'short' } });
    await auth('register', 400, { body: { ...fixture, password: '😀'.repeat(20) } });

    const created = await auth('register', 201, { body: fixture });
    assert.equal(created.headers.get('set-cookie'), null);
    assert.deepEqual(created.json, { success: true, data: {
      id: created.json.data.id, fullName: 'Test Candidate', email: 'candidate@example.test',
    } });
    await auth('register', 409, { body: { ...fixture, email: 'candidate@example.test' } });

    const concurrent = await Promise.all([
      auth('register', [201, 409], { body: { ...fixture, email: 'race@example.test' } }),
      auth('register', [201, 409], { body: { ...fixture, email: 'RACE@example.test' } }),
    ]);
    assert.deepEqual(concurrent.map(({ status }) => status).sort(), [201, 409]);
    assert.equal((await pool.query("SELECT count(*)::int AS total FROM applicant_accounts WHERE email = 'race@example.test'")).rows[0].total, 1);

    await auth('login', 401, { body: { ...credentials, password: 'WrongPass123!' } });
    const loggedIn = await auth('login', 200, { body: credentials });
    assert.deepEqual(loggedIn.json, created.json);
    const cookieHeader = loggedIn.headers.get('set-cookie');
    assert.match(cookieHeader, /^applicant_session=[A-Za-z0-9_-]{43};/);
    assert.match(cookieHeader, /; HttpOnly/);
    assert.match(cookieHeader, /; SameSite=Lax/);
    assert.doesNotMatch(cookieHeader, /Domain=/i);
    const oldCookie = session(loggedIn);
    assert.deepEqual((await auth('me', 200, { method: 'GET', cookie: oldCookie })).json, created.json);
    await request('admin/auth/me', 401, { method: 'GET', cookie: oldCookie });

    const forgot = await auth('forgot-password', 200, { body: { email: 'no-account@example.test' } });
    assert.deepEqual((await auth('forgot-password', 200, { body: { email: fixture.email } })).json, forgot.json);
    for (let attempt = 0; attempt < 100 && !emails.length; attempt++) await wait(10);
    assert.equal(emails.length, 1);
    assert.equal(emails[0].email, 'candidate@example.test');
    const link = new URL(emails[0].link);
    assert.equal(link.origin, origin);
    assert.equal(link.pathname, '/reset-password');
    const token = link.searchParams.get('token');
    assert.equal(token.length, 43);
    assert.ok(!JSON.stringify(forgot.json).includes(token));

    const account = (await pool.query('SELECT password_hash FROM applicant_accounts WHERE id = $1', [created.json.data.id])).rows[0];
    const reset = (await pool.query('SELECT token_hash FROM applicant_password_resets')).rows[0];
    const storedSession = (await pool.query('SELECT token_hash FROM applicant_sessions')).rows[0];
    assert.notEqual(account.password_hash, fixture.password);
    assert.notEqual(reset.token_hash, token);
    assert.notEqual(storedSession.token_hash, oldCookie.split('=')[1]);
    assert.equal(reset.token_hash.length, 64);

    const concurrentResets = await Promise.all([
      auth('reset-password', [200, 400], { body: { token, password: newPassword } }),
      auth('reset-password', [200, 400], { body: { token, password: newPassword } }),
    ]);
    assert.deepEqual(concurrentResets.map(({ status }) => status).sort(), [200, 400]);
    await auth('reset-password', 400, { body: { token, password: newPassword } });
    await auth('me', 401, { method: 'GET', cookie: oldCookie });
    await auth('login', 401, { body: credentials });
    const refreshed = session(await auth('login', 200, { body: { ...credentials, password: newPassword } }));

    const loggedOut = await auth('logout', 200, { cookie: refreshed });
    assert.match(loggedOut.headers.get('set-cookie'), /^applicant_session=;/);
    await auth('me', 401, { method: 'GET', cookie: refreshed });
    await auth('logout', 200);

    await auth('forgot-password', 200, { body: { email: fixture.email } });
    for (let attempt = 0; attempt < 100 && emails.length < 2; attempt++) await wait(10);
    assert.equal(emails.length, 2);
    const expired = new URL(emails[1].link).searchParams.get('token');
    await pool.query("UPDATE applicant_password_resets SET expires_at = now() - interval '1 minute' WHERE used_at IS NULL");
    await auth('reset-password', 400, { body: { token: expired, password: newPassword } });
    await pool.query("UPDATE applicant_accounts SET status = 'DISABLED' WHERE id = $1", [created.json.data.id]);
    await auth('login', 401, { body: { ...credentials, password: newPassword } });
    assert.deepEqual((await auth('forgot-password', 200, { body: { email: fixture.email } })).json, forgot.json);
    await wait(100);
    assert.equal(emails.length, 2, 'Disabled applicant may not receive recovery mail');

    const unavailable = await fetch('http://127.0.0.1:' + mountedServer.address().port +
      '/api/v1/applicant/auth/forgot-password', {
      method: 'POST', headers: { origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: fixture.email }),
    });
    assert.equal(unavailable.status, 200);
    assert.deepEqual(await unavailable.json(), forgot.json);
    await wait(30);
    assert.equal(emails.length, 2, 'Default app never accesses the test mail collector');

    const configured = {
      NODE_ENV: 'production',
      APPLICANT_RESET_EMAIL_ENABLED: 'true',
      APPLICANT_RESET_EMAIL_PROVIDER: 'resend',
      APPLICANT_RESET_RESEND_API_KEY: 'test-fixture-only',
      APPLICANT_RESET_EMAIL_FROM: 'Careers <no-reply@example.test>',
    };
    assert.equal(createApplicantResetMail({}), undefined);
    assert.equal(createApplicantResetMail({ ...configured, NODE_ENV: 'test' }), undefined);
    assert.equal(createApplicantResetMail({ ...configured, APPLICANT_RESET_RESEND_API_KEY: '' }), undefined);
    const allowlisted = createApplicantResetMail({
      ...configured, APPLICANT_RESET_EMAIL_ALLOWLIST: ' QA@EXAMPLE.TEST,  qa2@example.test ',
    });
    assert.equal(allowlisted.allows('qa@example.test'), true);
    assert.equal(allowlisted.allows('not-qa@example.test'), false);
    const requestCalls = [];
    const localTransport = createResendResetSender({
      key: 'test-fixture-only',
      from: configured.APPLICANT_RESET_EMAIL_FROM,
      request: async (url, settings) => {
        requestCalls.push({ url, settings });
        return new Response(JSON.stringify({ id: 'mail-fixture' }), { status: 200 });
      },
    });
    await localTransport('qa@example.test', 'https://example.test/reset-password?token=test-fixture');
    assert.equal(requestCalls.length, 1);
    const requestCall = requestCalls[0];
    assert.equal(requestCall.url, 'https://api.resend.com/emails');
    assert.equal(requestCall.settings.method, 'POST');
    assert.equal(requestCall.settings.headers.Authorization, 'Bearer test-fixture-only');
    assert.equal(requestCall.settings.redirect, 'error');
    const body = JSON.parse(requestCall.settings.body);
    assert.deepEqual(body.to, ['qa@example.test']);
    assert.equal(body.from, configured.APPLICANT_RESET_EMAIL_FROM);
    assert.match(body.text, /https:\/\/example.test\/reset-password\?token=test-fixture/);
    const failingTransport = createResendResetSender({
      key: 'test-fixture-only', from: configured.APPLICANT_RESET_EMAIL_FROM,
      request: async () => new Response('private provider message', { status: 400 }),
    });
    await assert.rejects(failingTransport('qa@example.test', 'https://example.test/reset-password'), {
      message: 'Applicant recovery email delivery failed.',
    });
    const brevoConfig = {
      NODE_ENV: 'production', APPLICANT_RESET_EMAIL_ENABLED: 'true', APPLICANT_RESET_EMAIL_PROVIDER: 'brevo',
      APPLICANT_RESET_BREVO_API_KEY: 'test-fixture-only',
      APPLICANT_RESET_EMAIL_FROM: 'GTSInfo Careers <no-reply@example.test>',
      APPLICANT_RESET_EMAIL_ALLOWLIST: ' QA@EXAMPLE.TEST ',
    };
    const brevo = createApplicantResetMail(brevoConfig);
    assert.ok(brevo);
    assert.equal(brevo.allows('qa@example.test'), true);
    assert.equal(brevo.allows('not-qa@example.test'), false);
    assert.equal(createApplicantResetMail({
      ...brevoConfig, APPLICANT_RESET_EMAIL_SCOPE: 'all',
    }).allows('not-qa@example.test'), false);
    assert.equal(createApplicantResetMail({
      ...brevoConfig, APPLICANT_RESET_EMAIL_ALLOWLIST: '',
    }).allows('qa@example.test'), false);
    assert.equal(createApplicantResetMail({
      ...brevoConfig, APPLICANT_RESET_EMAIL_SCOPE: 'all_registered',
    }).allows('not-qa@example.test'), true);
    assert.equal(createApplicantResetMail({
      ...brevoConfig, APPLICANT_RESET_EMAIL_SCOPE: 'all_registered',
      APPLICANT_RESET_EMAIL_ENABLED: 'false',
    }), undefined);
    assert.equal(createApplicantResetMail({
      ...brevoConfig, APPLICANT_RESET_BREVO_API_KEY: '',
    }), undefined);
    assert.equal(createApplicantResetMail({
      ...brevoConfig, APPLICANT_RESET_EMAIL_FROM: 'not-an-address',
    }), undefined);
    assert.equal(createApplicantResetMail({
      ...brevoConfig, APPLICANT_RESET_EMAIL_FROM: 'Broken\nName <x@example.test>',
    }), undefined);

    const brevoCalls = [];
    const mockedBrevo = createBrevoResetSender({
      key: 'test-fixture-only', sender: { name: 'GTSInfo Careers', email: 'no-reply@example.test' },
      request: async (url, settings) => {
        brevoCalls.push({ url, settings });
        return new Response(JSON.stringify({ messageId: 'mail-fixture' }), { status: 201 });
      },
    });
    const resetLink = 'https://example.test/reset-password?token=test-fixture&demo=true';
    await mockedBrevo('qa@example.test', resetLink);
    assert.equal(brevoCalls.length, 1);
    const brevoCall = brevoCalls[0];
    assert.equal(brevoCall.url, 'https://api.brevo.com/v3/smtp/email');
    assert.equal(brevoCall.settings.method, 'POST');
    assert.equal(brevoCall.settings.headers['api-key'], 'test-fixture-only');
    assert.equal(brevoCall.settings.redirect, 'error');
    const brevoBody = JSON.parse(brevoCall.settings.body);
    assert.deepEqual(brevoBody.to, [{ email: 'qa@example.test' }]);
    assert.deepEqual(brevoBody.sender, { name: 'GTSInfo Careers', email: 'no-reply@example.test' });
    assert.ok(brevoBody.textContent.includes(resetLink));
    assert.ok(brevoBody.htmlContent.includes('&amp;demo=true'));
    const failingBrevo = createBrevoResetSender({
      key: 'test-fixture-only', sender: { name: 'GTSInfo Careers', email: 'no-reply@example.test' },
      request: async () => new Response('private provider message', { status: 400 }),
    });
    await assert.rejects(failingBrevo('qa@example.test', resetLink), {
      message: 'Applicant recovery email delivery failed.',
    });
    console.log('PASS: Brevo and Resend payloads, credential headers, exact test allowlist, and redacted failures using mocked HTTPS only.');
    console.log('PASS: real mounted route, validation, duplicate/concurrent registration, applicant cookie, no admin access, login/logout, test-only password recovery, one-use and expired links, old session revocation, disabled accounts.');
  } finally {
    await Promise.all([server, mountedServer].map((listener) =>
      new Promise((resolve) => listener.close(resolve))));
    await db.close();
  }
}

void main().catch((error) => { console.error(error); process.exitCode = 1; });
