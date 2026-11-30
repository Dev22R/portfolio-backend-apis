import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ContactMessageModel } from '../src/modules/contact/contact.model.js';
import {
  buildContactConfirmationEmail,
  extractFirstName,
  sanitizeSiteUrl,
  stripHeaderNewlines,
} from '../src/modules/contact/mail.js';
import { setupTestContext } from './setup.js';

describe('Contact API (POST /api/v1/contact)', () => {
  /** @type {Awaited<ReturnType<typeof setupTestContext>>} */
  let ctx;

  beforeAll(async () => {
    ctx = await setupTestContext({
      RATE_LIMIT_CONTACT_MAX: '3',
      RATE_LIMIT_CONTACT_WINDOW_MS: '60000',
    });
  });

  afterAll(async () => {
    await ctx?.cleanup();
  });

  beforeEach(async () => {
    await ContactMessageModel.deleteMany({});
    ctx.mailer.sendMail.mockReset();
    ctx.mailer.sendMail.mockResolvedValue(undefined);
  });

  it('saves message to MongoDB, hashes IP, sanitizes HTML, and sends emails asynchronously', async () => {
    const res = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/contact',
      remoteAddress: '203.0.113.10',
      headers: {
        'user-agent': 'VitestAgent/1.0',
      },
      payload: {
        name: '  Jane <b>Doe</b>  ',
        email: 'JANE@example.com',
        subject: 'Project Inquiry <script>evil()</script>',
        message: 'Hello! <img src=x onerror=alert(1)> Let us work together.',
      },
    });

    expect(res.statusCode).toBe(201);
    expect(res.json()).toEqual({
      success: true,
      message: 'Message sent successfully',
    });

    // Wait a tick for async email dispatch to complete
    await new Promise((r) => setTimeout(r, 50));

    const saved = await ContactMessageModel.findOne({ email: 'jane@example.com' }).lean();
    expect(saved).not.toBeNull();
    expect(saved?.name).toBe('Jane Doe');
    expect(saved?.subject).toBe('Project Inquiry');
    expect(saved?.message).toBe('Hello!  Let us work together.');
    expect(saved?.status).toBe('new');
    expect(saved?.ipHash).toHaveLength(64);
    expect(saved?.ipHash).not.toContain('203.0.113.10');
    expect(saved?.confirmationEmail).toBe('sent');

    // Only visitor confirmation email is sent (no admin email)
    expect(ctx.mailer.sendMail).toHaveBeenCalledTimes(1);
    const mailCall = ctx.mailer.sendMail.mock.calls[0]?.[0];
    expect(mailCall.to).toBe('jane@example.com');
    expect(mailCall.subject).toBe('Message received - Devendra Mukati');
    expect(mailCall.text).toContain('Hi Jane,');
    expect(mailCall.text).toContain('I have received your message and will get back to you soon.');
    expect(mailCall.text).not.toContain('Let us work together');
    expect(mailCall.html).not.toContain('Let us work together');
  });

  it('still returns 201 and marks confirmationEmail=failed when Nodemailer fails', async () => {
    ctx.mailer.sendMail.mockRejectedValue(new Error('SMTP connection refused'));

    const res = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/contact',
      remoteAddress: '203.0.113.11',
      payload: {
        name: 'John Smith',
        email: 'john@example.com',
        message: 'Testing mail failure resilience.',
      },
    });

    expect(res.statusCode).toBe(201);
    await new Promise((r) => setTimeout(r, 50));

    const saved = await ContactMessageModel.findOne({ email: 'john@example.com' }).lean();
    expect(saved).not.toBeNull();
    expect(saved?.confirmationEmail).toBe('failed');
  });

  it('enforces max 2 confirmation emails per recipient per 24 hours', async () => {
    for (let i = 0; i < 3; i += 1) {
      const res = await ctx.app.inject({
        method: 'POST',
        url: '/api/v1/contact',
        remoteAddress: `203.0.113.${20 + i}`,
        payload: {
          name: 'Repeat Visitor',
          email: 'repeat@example.com',
          message: `Message number ${i + 1}`,
        },
      });
      expect(res.statusCode).toBe(201);
      await new Promise((r) => setTimeout(r, 50));
    }

    expect(ctx.mailer.sendMail).toHaveBeenCalledTimes(2);
    const msgs = await ContactMessageModel.find({ email: 'repeat@example.com' })
      .sort({ createdAt: 1 })
      .lean();
    expect(msgs).toHaveLength(3);
    expect(msgs[0]?.confirmationEmail).toBe('sent');
    expect(msgs[1]?.confirmationEmail).toBe('sent');
    expect(msgs[2]?.confirmationEmail).toBe('skipped');
  });

  it('silently succeeds when honeypot field "website" is filled without saving or emailing', async () => {
    const res = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/contact',
      remoteAddress: '203.0.113.12',
      payload: {
        name: 'Bot User',
        email: 'bot@example.com',
        message: 'Buy cheap links now!',
        website: 'https://spam.example.com',
      },
    });

    expect(res.statusCode).toBe(201);
    expect(res.json()).toEqual({
      success: true,
      message: 'Message sent successfully',
    });

    const count = await ContactMessageModel.countDocuments();
    expect(count).toBe(0);
    expect(ctx.mailer.sendMail).not.toHaveBeenCalled();
  });

  it('rejects invalid payloads, disposable emails, and unknown fields', async () => {
    const invalidEmailRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/contact',
      remoteAddress: '203.0.113.13',
      payload: {
        name: 'Alice',
        email: 'alice@mailinator.com',
        message: 'Disposable email test.',
      },
    });
    expect(invalidEmailRes.statusCode).toBe(400);

    const unknownFieldRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/contact',
      remoteAddress: '203.0.113.14',
      payload: {
        name: 'Alice',
        email: 'alice@example.com',
        message: 'Hello',
        extraField: 'not-allowed',
      },
    });
    expect(unknownFieldRes.statusCode).toBe(400);
  });

  it('enforces strict rate limiting and returns 429 with Retry-After', async () => {
    const ip = '203.0.113.99';
    for (let i = 0; i < 3; i += 1) {
      const okRes = await ctx.app.inject({
        method: 'POST',
        url: '/api/v1/contact',
        remoteAddress: ip,
        payload: {
          name: `User ${i}`,
          email: `user${i}@example.com`,
          message: 'Rate limit test message.',
        },
      });
      expect(okRes.statusCode).toBe(201);
    }

    const blockedRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/contact',
      remoteAddress: ip,
      payload: {
        name: 'Blocked User',
        email: 'blocked@example.com',
        message: 'Should be rate limited.',
      },
    });

    expect(blockedRes.statusCode).toBe(429);
    expect(blockedRes.headers['retry-after']).toBeDefined();
    expect(blockedRes.json().success).toBe(false);
    expect(blockedRes.json().error.code).toBe('RATE_LIMIT_EXCEEDED');
  });
});

describe('Contact confirmation email helpers & builder', () => {
  it('extractFirstName handles empty, whitespace-only, very long, and special-character names', () => {
    expect(extractFirstName('')).toBe('there');
    expect(extractFirstName('   \t\n  ')).toBe('there');
    expect(extractFirstName(null)).toBe('there');

    const longName = `${'A'.repeat(60)} Sharma`;
    const extractedLong = extractFirstName(longName);
    expect(extractedLong).toBe('A'.repeat(40));
    expect(extractedLong.length).toBe(40);

    expect(extractFirstName("O'Connor-Smith Jr.")).toBe("O'Connor-Smith");
    expect(extractFirstName('  Priya   Verma  ')).toBe('Priya');
  });

  it('stripHeaderNewlines removes CR/LF and control characters to prevent header injection', () => {
    const injected = 'Jane\r\nBcc: evil@attacker.com\nSubject: Hacked';
    const cleaned = stripHeaderNewlines(injected);
    expect(cleaned).not.toMatch(/[\r\n]/);
    expect(cleaned).toBe('Jane Bcc: evil@attacker.com Subject: Hacked');

    const { subject } = buildContactConfirmationEmail({
      name: injected,
      siteUrl: 'https://example.com',
    });
    expect(subject).toBe('Message received - Devendra Mukati');
    expect(subject).not.toMatch(/[\r\n]/);
  });

  it('sanitizeSiteUrl rejects javascript:, data:, and malformed URLs while accepting http/https', () => {
    expect(sanitizeSiteUrl('javascript:alert(1)')).toBe('');
    expect(sanitizeSiteUrl('data:text/html,<script>alert(1)</script>')).toBe('');
    expect(sanitizeSiteUrl('not a valid url')).toBe('');
    expect(sanitizeSiteUrl('')).toBe('');
    expect(sanitizeSiteUrl('https://devendramukati.dev')).toBe('https://devendramukati.dev/');
    expect(sanitizeSiteUrl('http://localhost:3000/portfolio')).toBe(
      'http://localhost:3000/portfolio',
    );
  });

  it('escapes HTML in visitor name and omits unsafe portfolio links', () => {
    const { html, text } = buildContactConfirmationEmail({
      name: '<script>alert(1)</script>',
      siteUrl: 'javascript:alert(1)',
      referenceId: 'AB12CD34',
    });

    expect(html).not.toContain('<script>alert(1)</script>');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html).not.toContain('javascript:alert(1)');
    expect(html).toContain('#AB12CD34');
    expect(text).toContain('#AB12CD34');
  });

  it('works cleanly when referenceId is omitted', () => {
    const { html, text } = buildContactConfirmationEmail({
      name: 'Rohan Mehta',
      siteUrl: 'https://devendramukati.dev',
    });

    expect(html).toContain('Hi Rohan,');
    expect(html).not.toContain('Reference ID');
    expect(text).toContain('Hi Rohan,');
    expect(text).not.toContain('Reference ID');
  });
});
