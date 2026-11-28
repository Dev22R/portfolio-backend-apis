import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AdminUserModel } from '../src/modules/auth/auth.model.js';
import { ContactMessageModel } from '../src/modules/contact/contact.model.js';
import { AdminDeviceModel } from '../src/modules/notifications/notifications.model.js';
import { resetPushThrottleState } from '../src/modules/notifications/notifications.service.js';
import { hashPassword } from '../src/utils/hash.js';
import {
  TEST_ADMIN_EMAIL,
  TEST_ADMIN_PASSWORD,
  extractCookieHeader,
  seedTestAdmin,
  setupTestContext,
} from './setup.js';

const FAKE_TOKEN_1 = 'fcm-test-token-device-one-0123456789abcdefghijklmnopqrstuvwxyz';
const FAKE_TOKEN_2 = 'fcm-test-token-device-two-0123456789abcdefghijklmnopqrstuvwxyz';

const flushAsync = () => new Promise((resolve) => setTimeout(resolve, 100));

describe('Firebase Web Push Notifications', () => {
  /** @type {Awaited<ReturnType<typeof setupTestContext>>} */
  let ctx;

  beforeAll(async () => {
    ctx = await setupTestContext({
      PUSH_ENABLED: 'true',
      PUSH_COLLAPSE_SECONDS: '0',
      PUSH_INCLUDE_PREVIEW: 'true',
      RATE_LIMIT_CONTACT_MAX: '50',
    });
  });

  afterAll(async () => {
    await ctx?.cleanup();
  });

  beforeEach(async () => {
    await Promise.all([
      AdminUserModel.deleteMany({}),
      AdminDeviceModel.deleteMany({}),
      ContactMessageModel.deleteMany({}),
    ]);
    resetPushThrottleState();
    ctx.firebaseMessaging.sendEachForMulticast.mockReset();
    ctx.firebaseMessaging.sendEachForMulticast.mockImplementation(async ({ tokens }) => ({
      successCount: tokens.length,
      failureCount: 0,
      responses: tokens.map(() => ({ success: true, messageId: 'mock-id' })),
    }));
    await seedTestAdmin();
  });

  it('returns 401 for unauthenticated notification endpoints', async () => {
    const endpoints = [
      {
        method: 'POST',
        url: '/api/v1/admin/notifications/register',
        headers: { 'x-requested-with': 'XMLHttpRequest' },
        payload: { token: FAKE_TOKEN_1 },
      },
      {
        method: 'DELETE',
        url: '/api/v1/admin/notifications/unregister',
        headers: { 'x-requested-with': 'XMLHttpRequest' },
        payload: { token: FAKE_TOKEN_1 },
      },
      { method: 'GET', url: '/api/v1/admin/notifications/devices' },
      {
        method: 'POST',
        url: '/api/v1/admin/notifications/test',
        headers: { 'x-requested-with': 'XMLHttpRequest' },
      },
      {
        method: 'PATCH',
        url: '/api/v1/admin/notifications/preferences',
        headers: { 'x-requested-with': 'XMLHttpRequest' },
        payload: { enabled: false },
      },
    ];

    for (const ep of endpoints) {
      const res = await ctx.app.inject(ep);
      expect(res.statusCode).toBe(401);
    }
  });

  it('register is idempotent and one token cannot belong to two admins', async () => {
    const login1 = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { email: TEST_ADMIN_EMAIL, password: TEST_ADMIN_PASSWORD },
    });
    const cookie1 = extractCookieHeader(login1);

    // Register twice for same admin
    for (let i = 0; i < 2; i += 1) {
      const reg = await ctx.app.inject({
        method: 'POST',
        url: '/api/v1/admin/notifications/register',
        headers: { cookie: cookie1, 'x-requested-with': 'XMLHttpRequest' },
        payload: { token: FAKE_TOKEN_1, deviceLabel: 'Work Laptop' },
      });
      expect(reg.statusCode).toBe(200);
      expect(reg.json().device.tokenSuffix).toBe(`...${FAKE_TOKEN_1.slice(-8)}`);
    }
    expect(await AdminDeviceModel.countDocuments({ fcmToken: FAKE_TOKEN_1 })).toBe(1);

    // Second admin registers the same token -> reassigned, still 1 document total
    const admin2Email = 'admin2@portfolio.test';
    await AdminUserModel.create({
      email: admin2Email,
      passwordHash: await hashPassword(TEST_ADMIN_PASSWORD),
    });
    const login2 = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { email: admin2Email, password: TEST_ADMIN_PASSWORD },
    });
    const cookie2 = extractCookieHeader(login2);

    const reg2 = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/admin/notifications/register',
      headers: { cookie: cookie2, 'x-requested-with': 'XMLHttpRequest' },
      payload: { token: FAKE_TOKEN_1 },
    });
    expect(reg2.statusCode).toBe(200);
    expect(await AdminDeviceModel.countDocuments({ fcmToken: FAKE_TOKEN_1 })).toBe(1);

    // Admin 1 now has 0 devices
    const list1 = await ctx.app.inject({
      method: 'GET',
      url: '/api/v1/admin/notifications/devices',
      headers: { cookie: cookie1 },
    });
    expect(list1.json().devices).toHaveLength(0);
  });

  it('contact submission triggers data-only push and honeypot never triggers push', async () => {
    const loginRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { email: TEST_ADMIN_EMAIL, password: TEST_ADMIN_PASSWORD },
    });
    const cookieHeader = extractCookieHeader(loginRes);

    await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/admin/notifications/register',
      headers: { cookie: cookieHeader, 'x-requested-with': 'XMLHttpRequest' },
      payload: { token: FAKE_TOKEN_1 },
    });

    // Honeypot must NOT trigger push
    const spamRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/contact',
      remoteAddress: '10.0.0.1',
      payload: {
        name: 'Spammer',
        email: 'spam@example.com',
        message: 'Spam message',
        website: 'http://spam.test',
      },
    });
    expect(spamRes.statusCode).toBe(201);
    await flushAsync();
    expect(ctx.firebaseMessaging.sendEachForMulticast).not.toHaveBeenCalled();

    // Real contact submission triggers push
    const okRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/contact',
      remoteAddress: '10.0.0.2',
      payload: {
        name: 'Alice',
        email: 'alice@example.com',
        message: 'Hello, I would like to hire you for a backend project!',
      },
    });
    expect(okRes.statusCode).toBe(201);
    await flushAsync();

    expect(ctx.firebaseMessaging.sendEachForMulticast).toHaveBeenCalledTimes(1);
    const callArg = ctx.firebaseMessaging.sendEachForMulticast.mock.calls[0]?.[0];
    expect(callArg.tokens).toEqual([FAKE_TOKEN_1]);
    expect(callArg.notification).toBeUndefined(); // data-only payload
    expect(callArg.data.type).toBe('new_message');
    expect(callArg.data.title).toBe('New message');
    expect(callArg.data.body).toContain('Alice:');
    expect(callArg.data.body).not.toContain('alice@example.com');
    expect(callArg.webpush.headers.Urgency).toBe('high');

    const saved = await ContactMessageModel.findOne({ email: 'alice@example.com' }).lean();
    expect(saved?.pushNotification).toBe('sent');
  });

  it('push failure does not break contact API and invalid tokens are removed', async () => {
    const loginRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { email: TEST_ADMIN_EMAIL, password: TEST_ADMIN_PASSWORD },
    });
    const cookieHeader = extractCookieHeader(loginRes);

    await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/admin/notifications/register',
      headers: { cookie: cookieHeader, 'x-requested-with': 'XMLHttpRequest' },
      payload: { token: FAKE_TOKEN_1 },
    });
    await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/admin/notifications/register',
      headers: { cookie: cookieHeader, 'x-requested-with': 'XMLHttpRequest' },
      payload: { token: FAKE_TOKEN_2 },
    });

    ctx.firebaseMessaging.sendEachForMulticast.mockResolvedValue({
      successCount: 0,
      failureCount: 2,
      responses: [
        { success: false, error: { code: 'messaging/registration-token-not-registered' } },
        { success: false, error: { code: 'messaging/invalid-argument' } },
      ],
    });

    const contactRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/contact',
      remoteAddress: '10.0.0.3',
      payload: {
        name: 'Bob',
        email: 'bob@example.com',
        message: 'Testing invalid token cleanup',
      },
    });
    expect(contactRes.statusCode).toBe(201);
    await flushAsync();

    expect(await AdminDeviceModel.countDocuments()).toBe(0);
    const saved = await ContactMessageModel.findOne({ email: 'bob@example.com' }).lean();
    expect(saved?.pushNotification).toBe('failed');
  });

  it('respects PUSH_INCLUDE_PREVIEW=false and collapse throttling', async () => {
    const throttledCtx = await setupTestContext({
      PUSH_ENABLED: 'true',
      PUSH_COLLAPSE_SECONDS: '10',
      PUSH_INCLUDE_PREVIEW: 'false',
      RATE_LIMIT_CONTACT_MAX: '50',
    });

    try {
      await seedTestAdmin();
      const loginRes = await throttledCtx.app.inject({
        method: 'POST',
        url: '/api/v1/auth/login',
        payload: { email: TEST_ADMIN_EMAIL, password: TEST_ADMIN_PASSWORD },
      });
      const cookieHeader = extractCookieHeader(loginRes);

      await throttledCtx.app.inject({
        method: 'POST',
        url: '/api/v1/admin/notifications/register',
        headers: { cookie: cookieHeader, 'x-requested-with': 'XMLHttpRequest' },
        payload: { token: FAKE_TOKEN_1 },
      });

      // First message sends generic preview-free push
      await throttledCtx.app.inject({
        method: 'POST',
        url: '/api/v1/contact',
        remoteAddress: '10.0.0.4',
        payload: { name: 'SecretName', email: 's@example.com', message: 'Secret text' },
      });
      await flushAsync();

      // Second message within 10s is collapsed/throttled
      await throttledCtx.app.inject({
        method: 'POST',
        url: '/api/v1/contact',
        remoteAddress: '10.0.0.5',
        payload: { name: 'SecondName', email: 's2@example.com', message: 'Second text' },
      });
      await flushAsync();

      expect(throttledCtx.firebaseMessaging.sendEachForMulticast).toHaveBeenCalledTimes(1);
      const callArg = throttledCtx.firebaseMessaging.sendEachForMulticast.mock.calls[0]?.[0];
      expect(callArg.data.body).toBe('You have a new message');
      expect(callArg.data.body).not.toContain('SecretName');
    } finally {
      await throttledCtx.cleanup();
    }
  });
});
