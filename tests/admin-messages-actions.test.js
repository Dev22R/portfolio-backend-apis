import mongoose from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AdminUserModel } from '../src/modules/auth/auth.model.js';
import { ContactMessageModel } from '../src/modules/contact/contact.model.js';
import { EmailLogModel } from '../src/modules/emails/emails.model.js';
import { AdminDeviceModel } from '../src/modules/notifications/notifications.model.js';
import { resetPushThrottleState } from '../src/modules/notifications/notifications.service.js';
import {
  TEST_ADMIN_EMAIL,
  TEST_ADMIN_PASSWORD,
  extractCookieHeader,
  seedTestAdmin,
  setupTestContext,
} from './setup.js';

const CSRF_HEADERS = { 'x-requested-with': 'XMLHttpRequest' };

/**
 * Logs in the seeded test admin and returns the session cookie header.
 * @param {import('fastify').FastifyInstance} app
 * @returns {Promise<string>}
 */
async function loginTestAdmin(app) {
  const res = await app.inject({
    method: 'POST',
    url: '/api/v1/auth/login',
    payload: {
      email: TEST_ADMIN_EMAIL,
      password: TEST_ADMIN_PASSWORD,
    },
  });
  expect(res.statusCode).toBe(200);
  return extractCookieHeader(res);
}

/**
 * Seeds sample contact messages and returns their string IDs.
 * @param {Array<{ name: string, status?: 'new' | 'read' | 'archived', message?: string }>} items
 * @returns {Promise<string[]>}
 */
async function seedMessages(items) {
  const docs = await ContactMessageModel.insertMany(
    items.map((item, idx) => ({
      name: item.name,
      email: `visitor${idx}@example.com`,
      subject: `Inquiry ${idx}`,
      message: item.message ?? `Secret message body ${idx} - never leak this`,
      status: item.status ?? 'new',
      readAt: item.status === 'read' ? new Date() : null,
      ipHash: 'a'.repeat(64),
      confirmationEmail: 'sent',
      pushNotification: 'sent',
    })),
  );
  return docs.map((d) => String(d._id));
}

describe('Admin Contact Message Read/Delete APIs & Push Sync', () => {
  /** @type {Awaited<ReturnType<typeof setupTestContext>>} */
  let ctx;
  let cookieHeader = '';
  let adminId = '';

  beforeAll(async () => {
    ctx = await setupTestContext({
      RATE_LIMIT_GLOBAL_MAX: '500',
      RATE_LIMIT_LOGIN_MAX: '50',
      PUSH_ENABLED: 'true',
      PUSH_COLLAPSE_SECONDS: '0',
      PUSH_MESSAGE_ACTION_MODE: 'visible',
    });
  });

  afterAll(async () => {
    await ctx?.cleanup();
  });

  beforeEach(async () => {
    await AdminUserModel.deleteMany({});
    await AdminDeviceModel.deleteMany({});
    await ContactMessageModel.deleteMany({});
    await EmailLogModel.deleteMany({});
    resetPushThrottleState();

    await seedTestAdmin();
    const admin = await AdminUserModel.findOne({ email: TEST_ADMIN_EMAIL }).select('_id').lean();
    adminId = String(admin._id);
    await AdminDeviceModel.create({
      adminId: admin._id,
      fcmToken: 'fcm-test-token-device-1',
      isActive: true,
    });

    ctx.firebaseMessaging.sendEachForMulticast.mockClear();
    ctx.firebaseMessaging.sendEachForMulticast.mockImplementation(async ({ tokens }) => ({
      successCount: tokens.length,
      failureCount: 0,
      responses: tokens.map(() => ({ success: true, messageId: 'mock-msg-id' })),
    }));

    cookieHeader = await loginTestAdmin(ctx.app);
  });

  it('requires authentication (401) and CSRF header (403) on all 6 routes', async () => {
    const fakeId = new mongoose.Types.ObjectId().toString();
    const routes = [
      { method: 'PATCH', url: `/api/v1/admin/messages/read?id=${fakeId}` },
      { method: 'PATCH', url: '/api/v1/admin/messages/read/bulk', payload: { ids: [fakeId] } },
      { method: 'PATCH', url: '/api/v1/admin/messages/read/all' },
      { method: 'DELETE', url: `/api/v1/admin/messages?id=${fakeId}` },
      { method: 'POST', url: '/api/v1/admin/messages/delete/bulk', payload: { ids: [fakeId] } },
      { method: 'DELETE', url: '/api/v1/admin/messages/all?confirm=DELETE_ALL' },
    ];

    for (const r of routes) {
      const unauth = await ctx.app.inject({
        ...r,
        headers: CSRF_HEADERS,
      });
      expect(unauth.statusCode).toBe(401);

      const noCsrf = await ctx.app.inject({
        ...r,
        headers: { cookie: cookieHeader },
      });
      expect(noCsrf.statusCode).toBe(403);
    }
  });

  it('validates ObjectId, missing id, empty/oversized ids, unknown fields, and confirm param', async () => {
    const validId = new mongoose.Types.ObjectId().toString();

    // Missing id
    const missingRead = await ctx.app.inject({
      method: 'PATCH',
      url: '/api/v1/admin/messages/read',
      headers: { cookie: cookieHeader, ...CSRF_HEADERS },
    });
    expect(missingRead.statusCode).toBe(400);

    const missingDelete = await ctx.app.inject({
      method: 'DELETE',
      url: '/api/v1/admin/messages',
      headers: { cookie: cookieHeader, ...CSRF_HEADERS },
    });
    expect(missingDelete.statusCode).toBe(400);

    // Invalid ObjectId
    const badIdRead = await ctx.app.inject({
      method: 'PATCH',
      url: '/api/v1/admin/messages/read?id=not-an-objectid',
      headers: { cookie: cookieHeader, ...CSRF_HEADERS },
    });
    expect(badIdRead.statusCode).toBe(400);

    // Empty ids array
    const emptyBulk = await ctx.app.inject({
      method: 'PATCH',
      url: '/api/v1/admin/messages/read/bulk',
      headers: { cookie: cookieHeader, ...CSRF_HEADERS },
      payload: { ids: [] },
    });
    expect(emptyBulk.statusCode).toBe(400);

    // > 100 ids
    const tooManyIds = Array.from({ length: 101 }, () => new mongoose.Types.ObjectId().toString());
    const oversizedBulk = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/admin/messages/delete/bulk',
      headers: { cookie: cookieHeader, ...CSRF_HEADERS },
      payload: { ids: tooManyIds },
    });
    expect(oversizedBulk.statusCode).toBe(400);

    // Unknown fields rejected (.strict())
    const unknownField = await ctx.app.inject({
      method: 'PATCH',
      url: '/api/v1/admin/messages/read/bulk',
      headers: { cookie: cookieHeader, ...CSRF_HEADERS },
      payload: { ids: [validId], extra: 'nope' },
    });
    expect(unknownField.statusCode).toBe(400);

    // delete/all without confirm or wrong confirm -> 400 and nothing deleted
    await seedMessages([{ name: 'Keep Me' }]);
    const noConfirm = await ctx.app.inject({
      method: 'DELETE',
      url: '/api/v1/admin/messages/all',
      headers: { cookie: cookieHeader, ...CSRF_HEADERS },
    });
    expect(noConfirm.statusCode).toBe(400);

    const wrongConfirm = await ctx.app.inject({
      method: 'DELETE',
      url: '/api/v1/admin/messages/all?confirm=YES',
      headers: { cookie: cookieHeader, ...CSRF_HEADERS },
    });
    expect(wrongConfirm.statusCode).toBe(400);
    expect(await ContactMessageModel.countDocuments({})).toBe(1);
  });

  it('marks one message read idempotently, updates unreadCount, and sends push only when modified', async () => {
    const [id1, id2] = await seedMessages([
      { name: 'Alice', status: 'new' },
      { name: 'Bob', status: 'new' },
    ]);

    const res1 = await ctx.app.inject({
      method: 'PATCH',
      url: `/api/v1/admin/messages/read?id=${id1}`,
      headers: { cookie: cookieHeader, ...CSRF_HEADERS },
    });
    expect(res1.statusCode).toBe(200);
    expect(res1.json()).toEqual({ success: true, data: { id: id1, status: 'read' } });

    const doc1 = await ContactMessageModel.findById(id1).lean();
    expect(doc1?.status).toBe('read');
    expect(doc1?.readAt).toBeInstanceOf(Date);

    // Verify 1 push with expected payload and no message content
    await vi.waitFor(() => {
      expect(ctx.firebaseMessaging.sendEachForMulticast).toHaveBeenCalledTimes(1);
    });
    const pushArg = ctx.firebaseMessaging.sendEachForMulticast.mock.calls[0][0];
    expect(pushArg.data).toMatchObject({
      type: 'messages_changed',
      action: 'read_one',
      count: '1',
      unreadCount: '1',
      title: 'Messages updated',
      body: '1 message marked as read',
      tag: 'messages-changed-read_one',
    });
    expect(JSON.stringify(pushArg.data)).not.toContain('Secret message body');

    // Idempotent second call: 200, no additional push
    ctx.firebaseMessaging.sendEachForMulticast.mockClear();
    const res2 = await ctx.app.inject({
      method: 'PATCH',
      url: `/api/v1/admin/messages/read?id=${id1}`,
      headers: { cookie: cookieHeader, ...CSRF_HEADERS },
    });
    expect(res2.statusCode).toBe(200);
    await new Promise((r) => setTimeout(r, 50));
    expect(ctx.firebaseMessaging.sendEachForMulticast).not.toHaveBeenCalled();

    // GET /admin/messages reflects unreadCount=1 for id2
    const listRes = await ctx.app.inject({
      method: 'GET',
      url: '/api/v1/admin/messages',
      headers: { cookie: cookieHeader },
    });
    expect(listRes.statusCode).toBe(200);
    expect(listRes.json().meta.unreadCount).toBe(1);
    expect(id2).toBeDefined();
  });

  it('bulk read deduplicates ids, handles mixed existing/missing/already-read, and sends one push', async () => {
    const [id1, id2, id3] = await seedMessages([
      { name: 'One', status: 'new' },
      { name: 'Two', status: 'read' },
      { name: 'Three', status: 'new' },
    ]);
    const missingId = new mongoose.Types.ObjectId().toString();

    const res = await ctx.app.inject({
      method: 'PATCH',
      url: '/api/v1/admin/messages/read/bulk',
      headers: { cookie: cookieHeader, ...CSRF_HEADERS },
      payload: { ids: [id1, id1, id2, missingId] },
    });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      success: true,
      data: {
        requested: 3, // deduplicated
        matched: 2,
        modified: 1,
        alreadyRead: 1,
        notFound: [missingId],
        unreadCount: 1, // id3 still unread
      },
    });

    await vi.waitFor(() => {
      expect(ctx.firebaseMessaging.sendEachForMulticast).toHaveBeenCalledTimes(1);
    });
    expect(ctx.firebaseMessaging.sendEachForMulticast.mock.calls[0][0].data).toMatchObject({
      type: 'messages_changed',
      action: 'read_multiple',
      count: '1',
      unreadCount: '1',
      body: '1 messages marked as read',
    });
    expect(id3).toBeDefined();
  });

  it('read/all marks all unread messages and skips push when 0 unread remain', async () => {
    await seedMessages([
      { name: 'A', status: 'new' },
      { name: 'B', status: 'new' },
    ]);

    const res1 = await ctx.app.inject({
      method: 'PATCH',
      url: '/api/v1/admin/messages/read/all',
      headers: { cookie: cookieHeader, ...CSRF_HEADERS },
    });
    expect(res1.statusCode).toBe(200);
    expect(res1.json()).toEqual({ success: true, data: { modified: 2, unreadCount: 0 } });
    await vi.waitFor(() => {
      expect(ctx.firebaseMessaging.sendEachForMulticast).toHaveBeenCalledTimes(1);
    });
    expect(ctx.firebaseMessaging.sendEachForMulticast.mock.calls[0][0].data).toMatchObject({
      action: 'read_all',
      count: '2',
      unreadCount: '0',
      body: 'All messages marked as read',
    });

    ctx.firebaseMessaging.sendEachForMulticast.mockClear();
    const res2 = await ctx.app.inject({
      method: 'PATCH',
      url: '/api/v1/admin/messages/read/all',
      headers: { cookie: cookieHeader, ...CSRF_HEADERS },
    });
    expect(res2.statusCode).toBe(200);
    expect(res2.json()).toEqual({ success: true, data: { modified: 0, unreadCount: 0 } });
    await new Promise((r) => setTimeout(r, 50));
    expect(ctx.firebaseMessaging.sendEachForMulticast).not.toHaveBeenCalled();
  });

  it('deletes single (404 when missing), bulk (mixed ids), and all (with confirm), preserving EmailLog safely', async () => {
    const [id1, id2, id3, id4] = await seedMessages([
      { name: 'M1', status: 'new' },
      { name: 'M2', status: 'read' },
      { name: 'M3', status: 'new' },
      { name: 'M4', status: 'new' },
    ]);

    const emailLog = await EmailLogModel.create({
      type: 'contact_confirmation',
      toEmail: 'visitor0@example.com',
      subject: 'Message received - Devendra Mukati',
      status: 'sent',
      providerTag: 'tag-delete-check',
      relatedContactMessageId: id1,
    });

    // Single delete
    const delOne = await ctx.app.inject({
      method: 'DELETE',
      url: `/api/v1/admin/messages?id=${id1}`,
      headers: { cookie: cookieHeader, ...CSRF_HEADERS },
    });
    expect(delOne.statusCode).toBe(200);
    expect(delOne.json()).toEqual({ success: true, data: { id: id1, deleted: true } });
    await vi.waitFor(() => {
      expect(ctx.firebaseMessaging.sendEachForMulticast).toHaveBeenCalledTimes(1);
    });

    // Single delete missing -> 404
    const delMissing = await ctx.app.inject({
      method: 'DELETE',
      url: `/api/v1/admin/messages?id=${id1}`,
      headers: { cookie: cookieHeader, ...CSRF_HEADERS },
    });
    expect(delMissing.statusCode).toBe(404);

    // EmailLog row preserved, and admin emails list + detail return null for deleted link
    const emailList = await ctx.app.inject({
      method: 'GET',
      url: '/api/v1/admin/emails',
      headers: { cookie: cookieHeader },
    });
    expect(emailList.statusCode).toBe(200);
    expect(emailList.json().data).toHaveLength(1);
    expect(emailList.json().data[0].relatedContactMessageId).toBeNull();

    const emailDetail = await ctx.app.inject({
      method: 'GET',
      url: `/api/v1/admin/emails/${String(emailLog._id)}`,
      headers: { cookie: cookieHeader },
    });
    expect(emailDetail.statusCode).toBe(200);
    expect(emailDetail.json().relatedContactMessageId).toBeNull();

    // Bulk delete with duplicate + missing
    ctx.firebaseMessaging.sendEachForMulticast.mockClear();
    const missingId = new mongoose.Types.ObjectId().toString();
    const delBulk = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/admin/messages/delete/bulk',
      headers: { cookie: cookieHeader, ...CSRF_HEADERS },
      payload: { ids: [id2, id3, id3, missingId] },
    });
    expect(delBulk.statusCode).toBe(200);
    expect(delBulk.json()).toEqual({
      success: true,
      data: {
        requested: 3,
        deleted: 2,
        notFound: [missingId],
        unreadCount: 1, // id4 remains
      },
    });
    await vi.waitFor(() => {
      expect(ctx.firebaseMessaging.sendEachForMulticast).toHaveBeenCalledTimes(1);
    });

    // Delete all with confirm
    ctx.firebaseMessaging.sendEachForMulticast.mockClear();
    const delAll = await ctx.app.inject({
      method: 'DELETE',
      url: '/api/v1/admin/messages/all?confirm=DELETE_ALL',
      headers: { cookie: cookieHeader, ...CSRF_HEADERS },
    });
    expect(delAll.statusCode).toBe(200);
    expect(delAll.json()).toEqual({ success: true, data: { deleted: 1, unreadCount: 0 } });
    await vi.waitFor(() => {
      expect(ctx.firebaseMessaging.sendEachForMulticast).toHaveBeenCalledTimes(1);
    });
    expect(id4).toBeDefined();
    expect(adminId).toBeDefined();
  });

  it('handles push failure without failing the API response', async () => {
    const [id1] = await seedMessages([{ name: 'FailPush', status: 'new' }]);
    ctx.firebaseMessaging.sendEachForMulticast.mockRejectedValueOnce(new Error('FCM unavailable'));

    const res = await ctx.app.inject({
      method: 'PATCH',
      url: `/api/v1/admin/messages/read?id=${id1}`,
      headers: { cookie: cookieHeader, ...CSRF_HEADERS },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().data.status).toBe('read');
  });

  it('respects PUSH_MESSAGE_ACTION_MODE=silent and off', async () => {
    const [id1, id2] = await seedMessages([
      { name: 'Silent', status: 'new' },
      { name: 'Off', status: 'new' },
    ]);

    ctx.env.PUSH_MESSAGE_ACTION_MODE = 'silent';
    const resSilent = await ctx.app.inject({
      method: 'PATCH',
      url: `/api/v1/admin/messages/read?id=${id1}`,
      headers: { cookie: cookieHeader, ...CSRF_HEADERS },
    });
    expect(resSilent.statusCode).toBe(200);
    await vi.waitFor(() => {
      expect(ctx.firebaseMessaging.sendEachForMulticast).toHaveBeenCalledTimes(1);
    });
    const silentData = ctx.firebaseMessaging.sendEachForMulticast.mock.calls[0][0].data;
    expect(silentData.type).toBe('messages_changed');
    expect(silentData.title).toBeUndefined();
    expect(silentData.body).toBeUndefined();

    ctx.firebaseMessaging.sendEachForMulticast.mockClear();
    ctx.env.PUSH_MESSAGE_ACTION_MODE = 'off';
    const resOff = await ctx.app.inject({
      method: 'PATCH',
      url: `/api/v1/admin/messages/read?id=${id2}`,
      headers: { cookie: cookieHeader, ...CSRF_HEADERS },
    });
    expect(resOff.statusCode).toBe(200);
    await new Promise((r) => setTimeout(r, 50));
    expect(ctx.firebaseMessaging.sendEachForMulticast).not.toHaveBeenCalled();

    // Restore default for safety
    ctx.env.PUSH_MESSAGE_ACTION_MODE = 'visible';
  });

  it('does not include message content in Pino logs', async () => {
    const infoSpy = vi.spyOn(ctx.app.log, 'info');
    const [id1] = await seedMessages([
      { name: 'LoggerCheck', status: 'new', message: 'TOP_SECRET_BODY_CONTENT_123' },
    ]);

    await ctx.app.inject({
      method: 'PATCH',
      url: `/api/v1/admin/messages/read?id=${id1}`,
      headers: { cookie: cookieHeader, ...CSRF_HEADERS },
    });

    const allLogArgs = infoSpy.mock.calls.map((c) => JSON.stringify(c)).join('\n');
    expect(allLogArgs).not.toContain('TOP_SECRET_BODY_CONTENT_123');
    infoSpy.mockRestore();
  });
});
