import { TRACK_BODY_LIMIT_BYTES } from '../../config/constants.js';
import { ForbiddenError, TooManyRequestsError } from '../../utils/errors.js';
import { createAnalyticsControllers } from './analytics.controller.js';
import {
  analyticsDateRangeQuerySchema,
  analyticsPagesQuerySchema,
  analyticsSourcesQuerySchema,
  analyticsVisitorParamsSchema,
  analyticsVisitorsQuerySchema,
  trackHeartbeatBodySchema,
  trackPageviewBodySchema,
  trackResponseSchema,
} from './analytics.schema.js';

/**
 * Registers public tracking routes under `/api/v1/track`.
 * Enforces strict Origin allow-list, 2 KB body limit, per-IP rate limit, and per-session rate limit.
 * @param {import('fastify').FastifyInstance} fastify
 * @param {{ env: import('../../config/env.js').Env }} opts
 * @returns {Promise<void>}
 */
export async function publicTrackRoutes(fastify, { env }) {
  const controllers = createAnalyticsControllers({ env });
  const allowedOrigins = new Set(env.corsOriginsList);
  if (env.NODE_ENV !== 'production') {
    allowedOrigins.add(`http://localhost:${env.PORT}`);
    allowedOrigins.add(`http://127.0.0.1:${env.PORT}`);
  }

  /** @type {Map<string, { count: number, resetAt: number }>} */
  const sessionRateMap = new Map();

  /**
   * Best-effort Origin allow-list enforcement for public tracking endpoints.
   * @param {import('fastify').FastifyRequest} request
   */
  async function verifyTrackOrigin(request) {
    const origin = request.headers.origin;
    if (!origin || typeof origin !== 'string') {
      throw new ForbiddenError('Missing Origin header for tracking', 'CORS_ORIGIN_DENIED');
    }
    if (allowedOrigins.has('*') && env.NODE_ENV !== 'production') {
      return;
    }
    if (!allowedOrigins.has(origin)) {
      throw new ForbiddenError('Origin not allowed for tracking', 'CORS_ORIGIN_DENIED');
    }
  }

  /**
   * Enforces per-session rate limiting in addition to per-IP rate limiting.
   * @param {import('fastify').FastifyRequest} request
   * @param {import('fastify').FastifyReply} reply
   */
  async function enforceSessionRateLimit(request, reply) {
    const body = /** @type {{ sessionId?: string } | undefined} */ (request.body);
    const sessionId = body?.sessionId;
    if (!sessionId) return;

    const now = Date.now();
    // Periodically prune expired entries to keep memory bounded
    if (sessionRateMap.size > 5000) {
      for (const [key, entry] of sessionRateMap.entries()) {
        if (entry.resetAt <= now) {
          sessionRateMap.delete(key);
        }
      }
    }

    const existing = sessionRateMap.get(sessionId);
    if (!existing || existing.resetAt <= now) {
      sessionRateMap.set(sessionId, {
        count: 1,
        resetAt: now + env.TRACK_SESSION_RATE_LIMIT_WINDOW_MS,
      });
      return;
    }

    existing.count += 1;
    if (existing.count > env.TRACK_SESSION_RATE_LIMIT_MAX) {
      const retryAfterSeconds = Math.max(1, Math.ceil((existing.resetAt - now) / 1000));
      reply.header('Retry-After', String(retryAfterSeconds));
      throw new TooManyRequestsError(
        `Session tracking limit exceeded. Please try again in ${retryAfterSeconds} seconds.`,
        'RATE_LIMIT_EXCEEDED',
      );
    }
  }

  fastify.post(
    '/track/pageview',
    {
      bodyLimit: TRACK_BODY_LIMIT_BYTES,
      config: {
        rateLimit: {
          max: env.TRACK_RATE_LIMIT_MAX,
          timeWindow: env.TRACK_RATE_LIMIT_WINDOW_MS,
        },
      },
      preHandler: [verifyTrackOrigin, enforceSessionRateLimit],
      schema: {
        tags: ['Analytics'],
        summary: 'Record a portfolio pageview (Public)',
        body: trackPageviewBodySchema,
        response: {
          202: trackResponseSchema,
        },
      },
    },
    controllers.trackPageviewController,
  );

  fastify.post(
    '/track/heartbeat',
    {
      bodyLimit: TRACK_BODY_LIMIT_BYTES,
      config: {
        rateLimit: {
          max: env.TRACK_RATE_LIMIT_MAX,
          timeWindow: env.TRACK_RATE_LIMIT_WINDOW_MS,
        },
      },
      preHandler: [verifyTrackOrigin],
      schema: {
        tags: ['Analytics'],
        summary: 'Update time spent on a page via heartbeat / sendBeacon (Public)',
        body: trackHeartbeatBodySchema,
        response: {
          202: trackResponseSchema,
        },
      },
    },
    controllers.trackHeartbeatController,
  );
}

/**
 * Registers admin analytics read/delete routes under `/api/v1/admin/analytics`.
 * Protected at the parent `/admin` plugin scope by `verifyAdmin` + `verifyCsrf`.
 * @param {import('fastify').FastifyInstance} fastify
 * @param {{ env: import('../../config/env.js').Env }} opts
 * @returns {Promise<void>}
 */
export async function adminAnalyticsRoutes(fastify, { env }) {
  const controllers = createAnalyticsControllers({ env });

  fastify.get(
    '/analytics/overview',
    {
      schema: {
        tags: ['Analytics'],
        summary: 'Get analytics overview and period summaries (Admin)',
        querystring: analyticsDateRangeQuerySchema,
      },
    },
    controllers.overviewController,
  );

  fastify.get(
    '/analytics/pages',
    {
      schema: {
        tags: ['Analytics'],
        summary: 'Get top pages with views, unique visitors, and avg time (Admin)',
        querystring: analyticsPagesQuerySchema,
      },
    },
    controllers.pagesController,
  );

  fastify.get(
    '/analytics/visitors',
    {
      schema: {
        tags: ['Analytics'],
        summary: 'List visitors with pagination and filters (Admin)',
        querystring: analyticsVisitorsQuerySchema,
      },
    },
    controllers.visitorsController,
  );

  fastify.get(
    '/analytics/visitors/:visitorId',
    {
      schema: {
        tags: ['Analytics'],
        summary: 'Get full session & pageview journey for one visitor (Admin)',
        params: analyticsVisitorParamsSchema,
      },
    },
    controllers.visitorJourneyController,
  );

  fastify.delete(
    '/analytics/visitors/:visitorId',
    {
      schema: {
        tags: ['Analytics'],
        summary: 'Erase all stored analytics data for one visitor (Admin)',
        params: analyticsVisitorParamsSchema,
      },
    },
    controllers.deleteVisitorController,
  );

  fastify.get(
    '/analytics/live',
    {
      schema: {
        tags: ['Analytics'],
        summary: 'Get visitors active in the last 5 minutes (Admin)',
      },
    },
    controllers.liveVisitorsController,
  );

  fastify.get(
    '/analytics/sources',
    {
      schema: {
        tags: ['Analytics'],
        summary: 'Get top referrers, UTM sources, countries, devices, and browsers (Admin)',
        querystring: analyticsSourcesQuerySchema,
      },
    },
    controllers.sourcesController,
  );
}
