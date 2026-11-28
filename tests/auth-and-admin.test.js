import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AdminUserModel } from '../src/modules/auth/auth.model.js';
import { ContactMessageModel } from '../src/modules/contact/contact.model.js';
import {
  TEST_ADMIN_EMAIL,
  TEST_ADMIN_PASSWORD,
  extractCookieHeader,
  seedTestAdmin,
  setupTestContext,
} from './setup.js';

describe('Auth, Admin Messages & Security', () => {
  /** @type {Awaited<ReturnType<typeof setupTestContext>>} */
  let ctx;

  beforeAll(async () => {
    ctx = await setupTestContext({
      RATE_LIMIT_LOGIN_MAX: '20', // High enough to test DB account lockout (5 attempts)
      RATE_LIMIT_LOGIN_WINDOW_MS: '60000',
    });
  });

  afterAll(async () => {
    await ctx?.cleanup();
  });

  beforeEach(async () => {
    await AdminUserModel.deleteMany({});
    await ContactMessageModel.deleteMany({});
    await seedTestAdmin();
  });

  it('returns 401 for all protected admin & auth endpoints when unauthenticated', async () => {
    const endpoints = [
      { method: 'GET', url: '/api/v1/auth/me' },
      { method: 'POST', url: '/api/v1/auth/logout', headers: { 'x-requested-with': 'XMLHttpRequest' } },
      { method: 'PUT', url: '/api/v1/admin/status', headers: { 'x-requested-with': 'XMLHttpRequest' }, payload: { currentCompany: 'A', currentRole: 'B', openToWorkText: 'C' } },
      { method: 'PATCH', url: '/api/v1/admin/status/open-to-work', headers: { 'x-requested-with': 'XMLHttpRequest' }, payload: { openToWork: false } },
      { method: 'GET', url: '/api/v1/admin/messages' },
    ];

    for (const ep of endpoints) {
      const res = await ctx.app.inject(ep);
      expect(res.statusCode).toBe(401);
    }
  });

  it('logs in, accesses /auth/me, rotates refresh token, and revokes on logout', async () => {
    const loginRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: {
        email: TEST_ADMIN_EMAIL,
        password: TEST_ADMIN_PASSWORD,
      },
    });

    expect(loginRes.statusCode).toBe(200);
    expect(loginRes.json().admin.email).toBe(TEST_ADMIN_EMAIL);

    const setCookies = loginRes.headers['set-cookie'];
    expect(Array.isArray(setCookies) ? setCookies.join(';') : setCookies).toContain('HttpOnly');

    const cookie1 = extractCookieHeader(loginRes);

    const meRes = await ctx.app.inject({
      method: 'GET',
      url: '/api/v1/auth/me',
      headers: { cookie: cookie1 },
    });
    expect(meRes.statusCode).toBe(200);
    expect(meRes.json().admin.email).toBe(TEST_ADMIN_EMAIL);

    // Refresh rotation
    const refreshRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/auth/refresh',
      headers: {
        cookie: cookie1,
        'x-requested-with': 'XMLHttpRequest',
      },
    });
    expect(refreshRes.statusCode).toBe(200);
    const cookie2 = extractCookieHeader(refreshRes);

    // Logout
    const logoutRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/auth/logout',
      headers: {
        cookie: cookie2,
        'x-requested-with': 'XMLHttpRequest',
      },
    });
    expect(logoutRes.statusCode).toBe(200);

    // Old token must now be rejected because tokenVersion incremented
    const afterLogoutMe = await ctx.app.inject({
      method: 'GET',
      url: '/api/v1/auth/me',
      headers: { cookie: cookie2 },
    });
    expect(afterLogoutMe.statusCode).toBe(401);
  });

  it('locks admin account after 5 failed login attempts', async () => {
    for (let i = 0; i < 5; i += 1) {
      const failRes = await ctx.app.inject({
        method: 'POST',
        url: '/api/v1/auth/login',
        payload: {
          email: TEST_ADMIN_EMAIL,
          password: 'WrongPassword123!',
        },
      });
      expect(failRes.statusCode).toBe(401);
      expect(failRes.json().error.message).toBe('Invalid credentials');
    }

    // Even with the correct password, the 6th attempt must be rejected while locked
    const lockedRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: {
        email: TEST_ADMIN_EMAIL,
        password: TEST_ADMIN_PASSWORD,
      },
    });
    expect(lockedRes.statusCode).toBe(401);
    expect(lockedRes.json().error.message).toBe('Invalid credentials');
  });

  it('supports pagination, sorting, status filter, search, and date range on GET /api/v1/admin/messages', async () => {
    await ContactMessageModel.insertMany([
      {
        name: 'Alice Alpha',
        email: 'alice@example.com',
        subject: 'Frontend',
        message: 'Msg 1',
        status: 'new',
        ipHash: 'hash1',
        emailNotification: 'sent',
        createdAt: new Date('2026-01-10T10:00:00Z'),
      },
      {
        name: 'Bob Beta',
        email: 'bob@example.com',
        subject: 'Backend Role',
        message: 'Msg 2',
        status: 'read',
        ipHash: 'hash2',
        emailNotification: 'sent',
        createdAt: new Date('2026-02-15T10:00:00Z'),
      },
      {
        name: 'Charlie Gamma',
        email: 'charlie@example.com',
        subject: 'Consulting',
        message: 'Msg 3',
        status: 'new',
        ipHash: 'hash3',
        emailNotification: 'pending',
        createdAt: new Date('2026-03-20T10:00:00Z'),
      },
    ]);

    const loginRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: {
        email: TEST_ADMIN_EMAIL,
        password: TEST_ADMIN_PASSWORD,
      },
    });
    const cookieHeader = extractCookieHeader(loginRes);

    // Pagination & newest first
    const page1 = await ctx.app.inject({
      method: 'GET',
      url: '/api/v1/admin/messages?page=1&limit=2',
      headers: { cookie: cookieHeader },
    });
    expect(page1.statusCode).toBe(200);
    expect(page1.json().data).toHaveLength(2);
    expect(page1.json().data[0].name).toBe('Charlie Gamma');
    expect(page1.json().pagination).toEqual({
      page: 1,
      limit: 2,
      total: 3,
      totalPages: 2,
    });

    // Status + search filter
    const filtered = await ctx.app.inject({
      method: 'GET',
      url: '/api/v1/admin/messages?status=read&search=Backend',
      headers: { cookie: cookieHeader },
    });
    expect(filtered.statusCode).toBe(200);
    expect(filtered.json().data).toHaveLength(1);
    expect(filtered.json().data[0].name).toBe('Bob Beta');

    // Date range filter
    const dateRange = await ctx.app.inject({
      method: 'GET',
      url: '/api/v1/admin/messages?from=2026-02-01&to=2026-02-28',
      headers: { cookie: cookieHeader },
    });
    expect(dateRange.statusCode).toBe(200);
    expect(dateRange.json().data).toHaveLength(1);
    expect(dateRange.json().data[0].name).toBe('Bob Beta');
  });

  it('serves /health and /ready probes and returns x-request-id', async () => {
    const health = await ctx.app.inject({ method: 'GET', url: '/health' });
    expect(health.statusCode).toBe(200);
    expect(health.json().status).toBe('ok');
    expect(health.headers['x-request-id']).toBeDefined();

    const ready = await ctx.app.inject({ method: 'GET', url: '/ready' });
    expect(ready.statusCode).toBe(200);
    expect(ready.json().status).toBe('ready');
  });

  it('handles forgot-password OTP: generic unknown email, HMAC hash storage, cooldown, max attempts, single-use, session revocation, and rate limits', async () => {
    ctx.mailer.sendMail.mockReset();
    ctx.mailer.sendMail.mockResolvedValue(undefined);

    // 1. Unknown email returns same generic 200 without sending email
    const unknownRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/auth/forgot-password',
      remoteAddress: '198.51.100.1',
      payload: { email: 'nobody@example.com' },
    });
    expect(unknownRes.statusCode).toBe(200);
    expect(unknownRes.json().message).toBe('If this email is registered, an OTP has been sent.');
    expect(ctx.mailer.sendMail).not.toHaveBeenCalled();

    // 2. Log in first to create an active session that must be revoked after password reset
    const loginRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { email: TEST_ADMIN_EMAIL, password: TEST_ADMIN_PASSWORD },
    });
    const oldSessionCookie = extractCookieHeader(loginRes);

    // 3. Request OTP for registered admin email
    const forgotRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/auth/forgot-password',
      remoteAddress: '198.51.100.2',
      payload: { email: TEST_ADMIN_EMAIL },
    });
    expect(forgotRes.statusCode).toBe(200);
    expect(ctx.mailer.sendMail).toHaveBeenCalledTimes(1);

    const sentMail = ctx.mailer.sendMail.mock.calls[0]?.[0];
    expect(sentMail.to).toBe(TEST_ADMIN_EMAIL);
    const otpMatch = sentMail.text.match(/\b(\d{6})\b/);
    expect(otpMatch).not.toBeNull();
    const otpCode = otpMatch?.[1] ?? '';

    // Verify DB stores HMAC hash, NOT plaintext OTP
    const adminDoc = await AdminUserModel.findOne({ email: TEST_ADMIN_EMAIL }).lean();
    expect(adminDoc?.resetOtpHash).toBeTruthy();
    expect(adminDoc?.resetOtpHash).not.toBe(otpCode);

    // 4. Resend within 60s cooldown does not send another email
    const cooldownRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/auth/forgot-password',
      remoteAddress: '198.51.100.3',
      payload: { email: TEST_ADMIN_EMAIL },
    });
    expect(cooldownRes.statusCode).toBe(200);
    expect(ctx.mailer.sendMail).toHaveBeenCalledTimes(1);

    // 5. Wrong OTP fails with generic message, and 5 wrong attempts invalidate the OTP
    for (let i = 0; i < 5; i += 1) {
      const wrongRes = await ctx.app.inject({
        method: 'POST',
        url: '/api/v1/auth/reset-password',
        remoteAddress: `198.51.100.${10 + i}`,
        payload: {
          email: TEST_ADMIN_EMAIL,
          otp: '000000',
          newPassword: 'BrandNewStrongPassword123!',
        },
      });
      expect(wrongRes.statusCode).toBe(400);
      expect(wrongRes.json().error.message).toBe('Invalid or expired code.');
    }

    // Even the previously valid OTP is now invalidated after 5 failed attempts
    const exhaustedRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/auth/reset-password',
      remoteAddress: '198.51.100.20',
      payload: {
        email: TEST_ADMIN_EMAIL,
        otp: otpCode,
        newPassword: 'BrandNewStrongPassword123!',
      },
    });
    expect(exhaustedRes.statusCode).toBe(400);

    // 6. Issue fresh OTP (clear cooldown for test), verify expiry check, then valid single-use reset
    await AdminUserModel.updateOne(
      { email: TEST_ADMIN_EMAIL },
      { $set: { resetOtpSentAt: new Date(Date.now() - 120_000) } },
    );
    await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/auth/forgot-password',
      remoteAddress: '198.51.100.30',
      payload: { email: TEST_ADMIN_EMAIL },
    });
    const otp2 = ctx.mailer.sendMail.mock.calls[1]?.[0].text.match(/\b(\d{6})\b/)?.[1] ?? '';

    const resetOk = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/auth/reset-password',
      remoteAddress: '198.51.100.31',
      payload: {
        email: TEST_ADMIN_EMAIL,
        otp: otp2,
        newPassword: 'BrandNewStrongPassword123!',
      },
    });
    expect(resetOk.statusCode).toBe(200);

    // Old session cookie must now be revoked
    const oldMe = await ctx.app.inject({
      method: 'GET',
      url: '/api/v1/auth/me',
      headers: { cookie: oldSessionCookie },
    });
    expect(oldMe.statusCode).toBe(401);

    // Single-use: reusing the same OTP fails
    const reuseRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/auth/reset-password',
      remoteAddress: '198.51.100.32',
      payload: {
        email: TEST_ADMIN_EMAIL,
        otp: otp2,
        newPassword: 'AnotherStrongPassword123!',
      },
    });
    expect(reuseRes.statusCode).toBe(400);

    // Rate limit 429 on forgot-password (3 per 15m per IP+email)
    const rateIp = '198.51.100.99';
    for (let i = 0; i < 3; i += 1) {
      const r = await ctx.app.inject({
        method: 'POST',
        url: '/api/v1/auth/forgot-password',
        remoteAddress: rateIp,
        payload: { email: 'ratelimit@example.com' },
      });
      expect(r.statusCode).toBe(200);
    }
    const rateBlocked = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/auth/forgot-password',
      remoteAddress: rateIp,
      payload: { email: 'ratelimit@example.com' },
    });
    expect(rateBlocked.statusCode).toBe(429);
  });
});
