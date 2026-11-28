import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { SiteStatusModel } from '../src/modules/status/status.model.js';
import {
  TEST_ADMIN_EMAIL,
  TEST_ADMIN_PASSWORD,
  extractCookieHeader,
  seedTestAdmin,
  setupTestContext,
} from './setup.js';

describe('Status API (/api/v1/status & /api/v1/admin/status)', () => {
  /** @type {Awaited<ReturnType<typeof setupTestContext>>} */
  let ctx;

  beforeAll(async () => {
    ctx = await setupTestContext();
  });

  afterAll(async () => {
    await ctx?.cleanup();
  });

  beforeEach(async () => {
    await SiteStatusModel.deleteMany({});
    await seedTestAdmin();
  });

  it('GET /api/v1/status seeds default status on first run and hides internal fields', async () => {
    const res = await ctx.app.inject({
      method: 'GET',
      url: '/api/v1/status',
    });

    expect(res.statusCode).toBe(200);
    expect(res.headers['cache-control']).toContain('public');

    const body = res.json();
    expect(body).toEqual({
      currentCompany: 'Acore IT Hub Pvt Ltd',
      currentRole: 'Software Engineer',
      openToWork: true,
      openToWorkText: 'I am looking for a new opportunity.',
      updatedAt: expect.any(String),
    });
    expect(body._id).toBeUndefined();
    expect(body.__v).toBeUndefined();
  });

  it('PUT /api/v1/admin/status returns 401 when unauthenticated', async () => {
    const res = await ctx.app.inject({
      method: 'PUT',
      url: '/api/v1/admin/status',
      headers: {
        'content-type': 'application/json',
        'x-requested-with': 'XMLHttpRequest',
      },
      payload: {
        currentCompany: 'New Corp',
        currentRole: 'Staff Engineer',
        openToWorkText: 'Exploring senior roles.',
      },
    });

    expect(res.statusCode).toBe(401);
  });

  it('PATCH /api/v1/admin/status/open-to-work returns 401 when unauthenticated', async () => {
    const res = await ctx.app.inject({
      method: 'PATCH',
      url: '/api/v1/admin/status/open-to-work',
      headers: {
        'content-type': 'application/json',
        'x-requested-with': 'XMLHttpRequest',
      },
      payload: { openToWork: false },
    });

    expect(res.statusCode).toBe(401);
  });

  it('PUT and PATCH update status when authenticated with CSRF header', async () => {
    const loginRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: {
        email: TEST_ADMIN_EMAIL,
        password: TEST_ADMIN_PASSWORD,
      },
    });
    expect(loginRes.statusCode).toBe(200);
    const cookieHeader = extractCookieHeader(loginRes);

    // PUT without CSRF header must fail with 403
    const noCsrfRes = await ctx.app.inject({
      method: 'PUT',
      url: '/api/v1/admin/status',
      headers: { cookie: cookieHeader },
      payload: {
        currentCompany: 'Acme Inc',
        currentRole: 'Principal Engineer',
        openToWorkText: 'Open to advisory.',
      },
    });
    expect(noCsrfRes.statusCode).toBe(403);

    // PUT with CSRF header succeeds and sanitizes HTML
    const putRes = await ctx.app.inject({
      method: 'PUT',
      url: '/api/v1/admin/status',
      headers: {
        cookie: cookieHeader,
        'x-requested-with': 'XMLHttpRequest',
      },
      payload: {
        currentCompany: 'Acore IT Hub Pvt Ltd',
        currentRole: 'Senior Backend Engineer <script>alert(1)</script>',
        openToWorkText: 'Available for backend architecture roles.',
      },
    });

    expect(putRes.statusCode).toBe(200);
    expect(putRes.json().currentRole).toBe('Senior Backend Engineer');

    // PATCH toggles openToWork only
    const patchRes = await ctx.app.inject({
      method: 'PATCH',
      url: '/api/v1/admin/status/open-to-work',
      headers: {
        cookie: cookieHeader,
        'x-requested-with': 'XMLHttpRequest',
      },
      payload: { openToWork: false },
    });

    expect(patchRes.statusCode).toBe(200);
    expect(patchRes.json().openToWork).toBe(false);
    expect(patchRes.json().currentCompany).toBe('Acore IT Hub Pvt Ltd');
  });
});
