import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildLoggerOptions } from '../src/config/logger.js';
import {
  DailyStatsModel,
  PageViewModel,
  SessionModel,
  VisitorModel,
} from '../src/modules/analytics/analytics.model.js';
import { AdminUserModel } from '../src/modules/auth/auth.model.js';
import {
  TEST_ADMIN_EMAIL,
  TEST_ADMIN_PASSWORD,
  extractCookieHeader,
  seedTestAdmin,
  setupTestContext,
} from './setup.js';

const ORIGIN = 'http://localhost:3000';
const CHROME_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36';
const BOT_UA = 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)';

const VISITOR_1 = '11111111-1111-4111-8111-111111111111';
const SESSION_1 = '22222222-2222-4222-8222-222222222222';
const VISITOR_2 = '33333333-3333-4333-8333-333333333333';
const SESSION_2 = '44444444-4444-4444-8444-444444444444';

/** Waits briefly for fire-and-forget tracking DB writes to settle. */
const flushAsync = () => new Promise((resolve) => setTimeout(resolve, 120));

describe('Visitor Analytics & Tracking API', () => {
  /** @type {Awaited<ReturnType<typeof setupTestContext>>} */
  let ctx;

  beforeAll(async () => {
    ctx = await setupTestContext({
      TRACK_RATE_LIMIT_MAX: '50',
      TRACK_RATE_LIMIT_WINDOW_MS: '60000',
      TRACK_SESSION_RATE_LIMIT_MAX: '4',
      TRACK_SESSION_RATE_LIMIT_WINDOW_MS: '600000',
    });
  });

  afterAll(async () => {
    await ctx?.cleanup();
  });

  beforeEach(async () => {
    await Promise.all([
      VisitorModel.deleteMany({}),
      SessionModel.deleteMany({}),
      PageViewModel.deleteMany({}),
      DailyStatsModel.deleteMany({}),
      AdminUserModel.deleteMany({}),
    ]);
    await seedTestAdmin();
  });

  it('valid pageview creates Visitor, Session, PageView, and repeat call reuses them', async () => {
    const res1 = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/track/pageview',
      remoteAddress: '8.8.8.8',
      headers: {
        origin: ORIGIN,
        'user-agent': CHROME_UA,
      },
      payload: {
        path: '/projects?utm_source=test#top',
        title: 'Projects',
        referrer: 'https://github.com',
        sessionId: SESSION_1,
        visitorId: VISITOR_1,
        utm_source: 'github',
      },
    });

    expect(res1.statusCode).toBe(202);
    expect(res1.json()).toEqual({ success: true });
    await flushAsync();

    // Repeat call on same visitor & session
    const res2 = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/track/pageview',
      remoteAddress: '8.8.8.8',
      headers: {
        origin: ORIGIN,
        'user-agent': CHROME_UA,
      },
      payload: {
        path: '/contact',
        title: 'Contact',
        sessionId: SESSION_1,
        visitorId: VISITOR_1,
      },
    });
    expect(res2.statusCode).toBe(202);
    await flushAsync();

    const visitor = await VisitorModel.findOne({ visitorId: VISITOR_1 }).lean();
    const session = await SessionModel.findOne({ sessionId: SESSION_1 }).lean();
    const views = await PageViewModel.find({ sessionId: SESSION_1 }).sort({ timestamp: 1 }).lean();

    expect(visitor).not.toBeNull();
    expect(visitor?.totalSessions).toBe(1);
    expect(visitor?.totalPageviews).toBe(2);
    expect(visitor?.browser).toBe('Chrome');
    expect(visitor?.deviceType).toBe('desktop');
    expect(visitor?.ip).toBe('8.8.8.8');

    expect(session).not.toBeNull();
    expect(session?.entryPage).toBe('/projects');
    expect(session?.exitPage).toBe('/contact');
    expect(session?.pageCount).toBe(2);

    expect(views).toHaveLength(2);
    expect(views[0]?.path).toBe('/projects');
    expect(views[1]?.path).toBe('/contact');
  });

  it('skips storing raw records for bot UAs when TRACK_BOTS=false', async () => {
    const res = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/track/pageview',
      remoteAddress: '66.249.66.1',
      headers: {
        origin: ORIGIN,
        'user-agent': BOT_UA,
      },
      payload: {
        path: '/',
        sessionId: SESSION_2,
        visitorId: VISITOR_2,
      },
    });

    expect(res.statusCode).toBe(202);
    await flushAsync();

    expect(await VisitorModel.countDocuments()).toBe(0);
    expect(await SessionModel.countDocuments()).toBe(0);
    expect(await PageViewModel.countDocuments()).toBe(0);

    const stats = await DailyStatsModel.findOne({}).lean();
    expect(stats?.botPageviews).toBe(1);
  });

  it('honors DNT: 1 by storing only an anonymous pageview without IP, geo, or visitorId', async () => {
    const res = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/track/pageview',
      remoteAddress: '1.1.1.1',
      headers: {
        origin: ORIGIN,
        'user-agent': CHROME_UA,
        dnt: '1',
      },
      payload: {
        path: '/about',
        sessionId: SESSION_1,
        visitorId: VISITOR_1,
      },
    });

    expect(res.statusCode).toBe(202);
    await flushAsync();

    expect(await VisitorModel.countDocuments()).toBe(0);
    expect(await SessionModel.countDocuments()).toBe(0);

    const pv = await PageViewModel.findOne({}).lean();
    expect(pv).not.toBeNull();
    expect(pv?.isAnonymous).toBe(true);
    expect(pv?.visitorId).toBe('anonymous');
    expect(pv?.ip).toBeNull();
    expect(pv?.ipHash).toBe('anonymous');
  });

  it('rejects missing/disallowed Origin (403), invalid payloads (400), and unknown fields (400)', async () => {
    const noOrigin = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/track/pageview',
      payload: { path: '/' },
    });
    expect(noOrigin.statusCode).toBe(403);

    const badOrigin = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/track/pageview',
      headers: { origin: 'https://evil.example.com' },
      payload: { path: '/' },
    });
    expect(badOrigin.statusCode).toBe(403);

    const unknownField = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/track/pageview',
      headers: { origin: ORIGIN },
      payload: { path: '/', hacked: true },
    });
    expect(unknownField.statusCode).toBe(400);

    const badUuid = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/track/pageview',
      headers: { origin: ORIGIN },
      payload: { path: '/', sessionId: 'not-a-uuid' },
    });
    expect(badUuid.statusCode).toBe(400);
  });

  it('enforces per-session rate limit and returns 429 with Retry-After', async () => {
    const rateSession = '55555555-5555-4555-8555-555555555555';
    for (let i = 0; i < 4; i += 1) {
      const okRes = await ctx.app.inject({
        method: 'POST',
        url: '/api/v1/track/pageview',
        remoteAddress: '9.9.9.9',
        headers: { origin: ORIGIN, 'user-agent': CHROME_UA },
        payload: { path: `/p-${i}`, sessionId: rateSession, visitorId: VISITOR_1 },
      });
      expect(okRes.statusCode).toBe(202);
    }

    const blocked = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/track/pageview',
      remoteAddress: '9.9.9.9',
      headers: { origin: ORIGIN, 'user-agent': CHROME_UA },
      payload: { path: '/p-blocked', sessionId: rateSession, visitorId: VISITOR_1 },
    });
    expect(blocked.statusCode).toBe(429);
    expect(blocked.headers['retry-after']).toBeDefined();
  });

  it('heartbeat accepts text/plain sendBeacon payload, caps at 30 min, and ignores negative values', async () => {
    await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/track/pageview',
      remoteAddress: '8.8.4.4',
      headers: { origin: ORIGIN, 'user-agent': CHROME_UA },
      payload: { path: '/resume', sessionId: SESSION_2, visitorId: VISITOR_2 },
    });
    await flushAsync();

    // Negative duration should be ignored
    const negRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/track/heartbeat',
      headers: { origin: ORIGIN, 'content-type': 'text/plain' },
      payload: JSON.stringify({ sessionId: SESSION_2, path: '/resume', durationSeconds: -10 }),
    });
    expect(negRes.statusCode).toBe(202);
    await flushAsync();

    // Huge duration should be capped at 1800 seconds (30 min)
    const capRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/track/heartbeat',
      headers: { origin: ORIGIN, 'content-type': 'text/plain' },
      payload: JSON.stringify({ sessionId: SESSION_2, path: '/resume', durationSeconds: 99999 }),
    });
    expect(capRes.statusCode).toBe(202);
    await flushAsync();

    const pv = await PageViewModel.findOne({ sessionId: SESSION_2, path: '/resume' }).lean();
    const session = await SessionModel.findOne({ sessionId: SESSION_2 }).lean();
    expect(pv?.durationSeconds).toBe(1800);
    expect(session?.durationSeconds).toBe(1800);
  });

  it('returns 401 for all admin analytics routes when unauthenticated and full data when authenticated', async () => {
    const adminEndpoints = [
      { method: 'GET', url: '/api/v1/admin/analytics/overview' },
      { method: 'GET', url: '/api/v1/admin/analytics/pages' },
      { method: 'GET', url: '/api/v1/admin/analytics/visitors' },
      { method: 'GET', url: `/api/v1/admin/analytics/visitors/${VISITOR_1}` },
      { method: 'GET', url: '/api/v1/admin/analytics/live' },
      { method: 'GET', url: '/api/v1/admin/analytics/sources' },
      {
        method: 'DELETE',
        url: `/api/v1/admin/analytics/visitors/${VISITOR_1}`,
        headers: { 'x-requested-with': 'XMLHttpRequest' },
      },
    ];

    for (const ep of adminEndpoints) {
      const res = await ctx.app.inject(ep);
      expect(res.statusCode).toBe(401);
    }

    // Seed a tracked journey
    await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/track/pageview',
      remoteAddress: '8.8.8.8',
      headers: { origin: ORIGIN, 'user-agent': CHROME_UA },
      payload: {
        path: '/',
        title: 'Home',
        referrer: 'https://linkedin.com',
        utm_source: 'linkedin',
        sessionId: SESSION_1,
        visitorId: VISITOR_1,
      },
    });
    await flushAsync();

    const loginRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { email: TEST_ADMIN_EMAIL, password: TEST_ADMIN_PASSWORD },
    });
    const cookieHeader = extractCookieHeader(loginRes);

    const overview = await ctx.app.inject({
      method: 'GET',
      url: '/api/v1/admin/analytics/overview',
      headers: { cookie: cookieHeader },
    });
    expect(overview.statusCode).toBe(200);
    expect(overview.json().totalPageviews).toBe(1);
    expect(overview.json().uniqueVisitors).toBe(1);

    const pages = await ctx.app.inject({
      method: 'GET',
      url: '/api/v1/admin/analytics/pages',
      headers: { cookie: cookieHeader },
    });
    expect(pages.statusCode).toBe(200);
    expect(pages.json().data[0].path).toBe('/');

    const visitors = await ctx.app.inject({
      method: 'GET',
      url: '/api/v1/admin/analytics/visitors',
      headers: { cookie: cookieHeader },
    });
    expect(visitors.statusCode).toBe(200);
    expect(visitors.json().data).toHaveLength(1);

    const journey = await ctx.app.inject({
      method: 'GET',
      url: `/api/v1/admin/analytics/visitors/${VISITOR_1}`,
      headers: { cookie: cookieHeader },
    });
    expect(journey.statusCode).toBe(200);
    expect(journey.json().visitor.visitorId).toBe(VISITOR_1);
    expect(journey.json().sessions[0].pages).toHaveLength(1);

    const live = await ctx.app.inject({
      method: 'GET',
      url: '/api/v1/admin/analytics/live',
      headers: { cookie: cookieHeader },
    });
    expect(live.statusCode).toBe(200);
    expect(live.json().activeCount).toBe(1);

    const sources = await ctx.app.inject({
      method: 'GET',
      url: '/api/v1/admin/analytics/sources',
      headers: { cookie: cookieHeader },
    });
    expect(sources.statusCode).toBe(200);
    expect(sources.json().utmSources[0].name).toBe('linkedin');

    // Delete visitor erases Visitor, Session, and PageView
    const delRes = await ctx.app.inject({
      method: 'DELETE',
      url: `/api/v1/admin/analytics/visitors/${VISITOR_1}`,
      headers: {
        cookie: cookieHeader,
        'x-requested-with': 'XMLHttpRequest',
      },
    });
    expect(delRes.statusCode).toBe(200);
    expect(delRes.json()).toEqual({ deleted: true, visitorId: VISITOR_1 });
    expect(await VisitorModel.countDocuments({ visitorId: VISITOR_1 })).toBe(0);
    expect(await SessionModel.countDocuments({ visitorId: VISITOR_1 })).toBe(0);
    expect(await PageViewModel.countDocuments({ visitorId: VISITOR_1 })).toBe(0);
  });

  it('verifies TTL index exists on PageView and raw IP is redacted in logger config', async () => {
    const indexes = await PageViewModel.collection.indexes();
    const ttlIndex = indexes.find((idx) => typeof idx.expireAfterSeconds === 'number');
    expect(ttlIndex).toBeDefined();
    expect(ttlIndex?.expireAfterSeconds).toBe(90 * 24 * 60 * 60);

    const loggerOpts = buildLoggerOptions({ ...ctx.env, NODE_ENV: 'production' });
    expect(typeof loggerOpts).toBe('object');
    if (typeof loggerOpts === 'object' && loggerOpts !== null) {
      expect(loggerOpts.redact.paths).toContain('*.ip');
      expect(loggerOpts.redact.paths).toContain('req.ip');
      expect(loggerOpts.redact.paths).toContain('req.headers["x-forwarded-for"]');
    }
  });
});
