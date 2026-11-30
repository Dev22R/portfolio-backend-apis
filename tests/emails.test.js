import nodemailer from 'nodemailer';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AdminUserModel } from '../src/modules/auth/auth.model.js';
import { ContactMessageModel } from '../src/modules/contact/contact.model.js';
import { EmailLogModel, SuppressedEmailModel } from '../src/modules/emails/emails.model.js';
import { createMailer } from '../src/utils/mailer.js';
import {
  TEST_ADMIN_EMAIL,
  TEST_ADMIN_PASSWORD,
  extractCookieHeader,
  seedTestAdmin,
  setupTestContext,
} from './setup.js';

const WEBHOOK_SECRET = 'test-brevo-webhook-secret-key-at-least-32-characters-xyz';

describe('Email Logs, Brevo Webhook & Suppression', () => {
  /** @type {Awaited<ReturnType<typeof setupTestContext>>} */
  let ctx;

  beforeAll(async () => {
    ctx = await setupTestContext({
      BREVO_WEBHOOK_SECRET: WEBHOOK_SECRET,
      EMAIL_LOG_RETENTION_DAYS: '90',
    });
  });

  afterAll(async () => {
    await ctx?.cleanup();
  });

  beforeEach(async () => {
    await Promise.all([
      EmailLogModel.deleteMany({}),
      SuppressedEmailModel.deleteMany({}),
      ContactMessageModel.deleteMany({}),
      AdminUserModel.deleteMany({}),
    ]);
    await seedTestAdmin();
  });

  it('shared mailer records EmailLog (sent/failed), never stores body or OTP, and enforces suppression for contact only', async () => {
    const sendMailSpy = vi.fn().mockResolvedValue({
      messageId: '<msg-100@relay.brevo.com>',
      response: '250 2.0.0 OK',
    });
    const transportSpy = vi.spyOn(nodemailer, 'createTransport').mockReturnValue(
      /** @type {any} */ ({
        sendMail: sendMailSpy,
        verify: vi.fn().mockResolvedValue(true),
      }),
    );

    try {
      const mailer = createMailer(ctx.env);

      // 1. Successful contact_confirmation send
      const res1 = await mailer.sendMail({
        to: 'visitor@example.com',
        subject: 'Message received - Devendra Mukati',
        text: 'Secret body text that must never be stored',
        html: '<p>Secret HTML that must never be stored</p>',
        type: 'contact_confirmation',
        toName: 'Visitor',
      });
      expect(res1.skipped).toBe(false);
      expect(sendMailSpy).toHaveBeenCalledTimes(1);
      const sentHeaders = sendMailSpy.mock.calls[0]?.[0]?.headers;
      expect(sentHeaders['X-Mailin-Tag']).toBe(`log_${res1.emailLogId}`);

      const log1 = await EmailLogModel.findById(res1.emailLogId).lean();
      expect(log1?.status).toBe('sent');
      expect(log1?.providerMessageId).toBe('<msg-100@relay.brevo.com>');
      expect(/** @type {any} */ (log1)?.body).toBeUndefined();
      expect(/** @type {any} */ (log1)?.html).toBeUndefined();
      expect(/** @type {any} */ (log1)?.text).toBeUndefined();

      // 2. admin_otp never stores OTP
      const resOtp = await mailer.sendMail({
        to: TEST_ADMIN_EMAIL,
        subject: 'Admin Password Reset Code',
        text: 'Your OTP is 987654',
        html: '<p>987654</p>',
        type: 'admin_otp',
      });
      const logOtp = await EmailLogModel.findById(resOtp.emailLogId).lean();
      expect(logOtp?.type).toBe('admin_otp');
      expect(JSON.stringify(logOtp)).not.toContain('987654');

      // 3. Failed send marks status='failed'
      sendMailSpy.mockRejectedValueOnce(new Error('SMTP 550 Mailbox unavailable'));
      await expect(
        mailer.sendMail({
          to: 'fail@example.com',
          subject: 'Test Fail',
          text: 'Body',
          html: '<p>Body</p>',
          type: 'contact_confirmation',
        }),
      ).rejects.toThrow('SMTP 550');

      const failedLog = await EmailLogModel.findOne({ toEmail: 'fail@example.com' }).lean();
      expect(failedLog?.status).toBe('failed');
      expect(failedLog?.errorMessage).toContain('SMTP 550');

      // 4. Suppression skips contact_confirmation, NEVER admin_otp
      await SuppressedEmailModel.create({
        email: TEST_ADMIN_EMAIL,
        reason: 'hard_bounce',
        sourceEvent: 'hard_bounce',
      });
      await SuppressedEmailModel.create({
        email: 'bounced@example.com',
        reason: 'hard_bounce',
        sourceEvent: 'hard_bounce',
      });

      const suppressedContact = await mailer.sendMail({
        to: 'bounced@example.com',
        subject: 'Message received - Devendra Mukati',
        text: 'Hi',
        html: '<p>Hi</p>',
        type: 'contact_confirmation',
      });
      expect(suppressedContact.skipped).toBe(true);

      // Admin OTP still sends even if admin email is in suppression table
      const unsuppressedOtp = await mailer.sendMail({
        to: TEST_ADMIN_EMAIL,
        subject: 'Admin Password Reset Code',
        text: '112233',
        html: '<p>112233</p>',
        type: 'admin_otp',
      });
      expect(unsuppressedOtp.skipped).toBe(false);
    } finally {
      transportSpy.mockRestore();
    }
  });

  it('Brevo webhook enforces auth (401), handles single & array payloads, matches tag/message-id, enforces priority & idempotency, and updates suppression', async () => {
    const log = await EmailLogModel.create({
      type: 'contact_confirmation',
      toEmail: 'target@example.com',
      subject: 'Message received - Devendra Mukati',
      status: 'sent',
      providerTag: 'log_65f000000000000000000001',
      providerMessageId: '<brevo-msg-1@relay.brevo.com>',
      attempts: 1,
    });

    // 1. Missing / wrong secret -> 401
    const noAuth = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/webhooks/brevo',
      payload: { event: 'delivered', tags: [log.providerTag] },
    });
    expect(noAuth.statusCode).toBe(401);

    const wrongPathSecret = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/webhooks/brevo/wrong-secret-value-12345678901234567890',
      payload: { event: 'delivered', tags: [log.providerTag] },
    });
    expect(wrongPathSecret.statusCode).toBe(401);

    // 2. Valid Bearer secret + array payload (delivered + ignored opened + unmatched)
    const ts = 1796030000;
    const validArray = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/webhooks/brevo',
      headers: { authorization: `Bearer ${WEBHOOK_SECRET}` },
      payload: [
        {
          event: 'delivered',
          email: 'target@example.com',
          'message-id': '<brevo-msg-1@relay.brevo.com>',
          tags: [log.providerTag],
          ts_event: ts,
        },
        {
          event: 'opened',
          email: 'target@example.com',
          'message-id': '<brevo-msg-1@relay.brevo.com>',
          ts_event: ts + 5,
        },
        {
          event: 'delivered',
          email: 'unknown@example.com',
          'message-id': '<does-not-exist@relay.brevo.com>',
          ts_event: ts + 10,
        },
      ],
    });
    expect(validArray.statusCode).toBe(200);

    // 3. Duplicate event is idempotent
    await ctx.app.inject({
      method: 'POST',
      url: `/api/v1/webhooks/brevo/${WEBHOOK_SECRET}`,
      payload: {
        event: 'delivered',
        'message-id': '<brevo-msg-1@relay.brevo.com>',
        ts_event: ts,
      },
    });

    let updated = await EmailLogModel.findById(log._id).lean();
    expect(updated?.status).toBe('delivered');
    expect(updated?.deliveredAt).toBeDefined();
    expect(updated?.events).toHaveLength(1);

    // 4. hard_bounce via message-id fallback updates status and adds to suppression list
    await ctx.app.inject({
      method: 'POST',
      url: `/api/v1/webhooks/brevo/${WEBHOOK_SECRET}`,
      payload: {
        event: 'hard_bounce',
        email: 'target@example.com',
        'message-id': '<brevo-msg-1@relay.brevo.com>',
        reason: 'Mailbox does not exist',
        ts_event: ts + 30,
      },
    });

    // Late delivered event MUST NOT overwrite hard_bounce
    await ctx.app.inject({
      method: 'POST',
      url: `/api/v1/webhooks/brevo/${WEBHOOK_SECRET}`,
      payload: {
        event: 'delivered',
        'message-id': '<brevo-msg-1@relay.brevo.com>',
        ts_event: ts + 60,
      },
    });

    updated = await EmailLogModel.findById(log._id).lean();
    expect(updated?.status).toBe('hard_bounce');
    expect(updated?.events).toHaveLength(3);

    const suppressed = await SuppressedEmailModel.findOne({ email: 'target@example.com' }).lean();
    expect(suppressed?.reason).toBe('hard_bounce');
  });

  it('admin email routes require auth (401) and return paginated logs, detail timeline, stats, and TTL index', async () => {
    const unauthRoutes = [
      '/api/v1/admin/emails',
      '/api/v1/admin/emails/stats',
      '/api/v1/admin/emails/65f000000000000000000001',
    ];
    for (const url of unauthRoutes) {
      const r = await ctx.app.inject({ method: 'GET', url });
      expect(r.statusCode).toBe(401);
    }

    const contactMsg = await ContactMessageModel.create({
      name: 'Sam',
      email: 'sam@example.com',
      message: 'Hi',
      ipHash: 'hash-sam',
      confirmationEmail: 'sent',
    });

    const log = await EmailLogModel.create({
      type: 'contact_confirmation',
      toEmail: 'sam@example.com',
      toName: 'Sam',
      subject: 'Message received - Devendra Mukati',
      status: 'delivered',
      providerTag: 'log_65f000000000000000000002',
      relatedContactMessageId: contactMsg._id,
      attempts: 1,
      sentAt: new Date(),
      deliveredAt: new Date(),
      events: [{ event: 'delivered', occurredAt: new Date(), reason: '', receivedAt: new Date() }],
    });

    const loginRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { email: TEST_ADMIN_EMAIL, password: TEST_ADMIN_PASSWORD },
    });
    const cookieHeader = extractCookieHeader(loginRes);

    const listRes = await ctx.app.inject({
      method: 'GET',
      url: '/api/v1/admin/emails?page=1&limit=10&type=contact_confirmation&status=delivered&search=sam',
      headers: { cookie: cookieHeader },
    });
    expect(listRes.statusCode).toBe(200);
    expect(listRes.json().data).toHaveLength(1);
    expect(listRes.json().data[0].lastEvent.event).toBe('delivered');

    const detailRes = await ctx.app.inject({
      method: 'GET',
      url: `/api/v1/admin/emails/${String(log._id)}`,
      headers: { cookie: cookieHeader },
    });
    expect(detailRes.statusCode).toBe(200);
    expect(detailRes.json().events).toHaveLength(1);

    const statsRes = await ctx.app.inject({
      method: 'GET',
      url: '/api/v1/admin/emails/stats',
      headers: { cookie: cookieHeader },
    });
    expect(statsRes.statusCode).toBe(200);
    expect(statsRes.json().total).toBe(1);
    expect(statsRes.json().deliveryRate).toBe(100);

    // Check emailStatus in /admin/messages
    const messagesRes = await ctx.app.inject({
      method: 'GET',
      url: '/api/v1/admin/messages',
      headers: { cookie: cookieHeader },
    });
    expect(messagesRes.statusCode).toBe(200);
    expect(messagesRes.json().data[0].emailStatus).toBe('delivered');

    // Verify TTL index on EmailLog
    const indexes = await EmailLogModel.collection.indexes();
    const ttlIndex = indexes.find((idx) => typeof idx.expireAfterSeconds === 'number');
    expect(ttlIndex).toBeDefined();
    expect(ttlIndex?.expireAfterSeconds).toBe(90 * 24 * 60 * 60);
  });

  it('uses Brevo HTTPS API (port 443) when BREVO_API_KEY is set and records EmailLog', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      /** @type {any} */ ({
        ok: true,
        status: 201,
        statusText: 'Created',
        json: async () => ({ messageId: '<http-api-1@relay.brevo.com>' }),
      }),
    );

    try {
      const mailer = createMailer({
        ...ctx.env,
        BREVO_API_KEY: 'xkeysib-test-api-key',
      });

      const res = await mailer.sendMail({
        to: 'visitor2@example.com',
        subject: 'Message received - Devendra Mukati',
        text: 'Hello',
        html: '<p>Hello</p>',
        type: 'contact_confirmation',
        toName: 'Visitor Two',
      });

      expect(res.skipped).toBe(false);
      expect(fetchSpy).toHaveBeenCalledTimes(1);
      const [url, init] = fetchSpy.mock.calls[0] ?? [];
      expect(url).toBe('https://api.brevo.com/v3/smtp/email');
      const body = JSON.parse(String(init?.body));
      expect(body.tags).toEqual([`log_${res.emailLogId}`]);

      const log = await EmailLogModel.findById(res.emailLogId).lean();
      expect(log?.status).toBe('sent');
      expect(log?.providerMessageId).toBe('<http-api-1@relay.brevo.com>');
    } finally {
      fetchSpy.mockRestore();
    }
  });
});
