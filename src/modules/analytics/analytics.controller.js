import {
  deleteVisitorData,
  getAnalyticsOverview,
  getLiveVisitors,
  getTopPages,
  getTrafficSources,
  getVisitorJourney,
  listVisitors,
  recordHeartbeat,
  recordPageview,
} from './analytics.service.js';

/**
 * Creates analytics controllers bound to runtime configuration.
 * @param {{ env: import('../../config/env.js').Env }} deps
 * @returns {Record<string, (request: import('fastify').FastifyRequest, reply: import('fastify').FastifyReply) => Promise<void>>}
 */
export function createAnalyticsControllers({ env }) {
  return {
    async trackPageviewController(request, reply) {
      const body = /** @type {Record<string, any>} */ (request.body);
      const userAgentHeader = request.headers['user-agent'];
      const userAgent = typeof userAgentHeader === 'string' ? userAgentHeader : '';
      const dntHeader =
        typeof request.headers.dnt === 'string' ? request.headers.dnt : undefined;
      const gpcHeader =
        typeof request.headers['sec-gpc'] === 'string' ? request.headers['sec-gpc'] : undefined;

      // Return 202 immediately after scheduling async write; never block or fail the frontend
      void recordPageview({
        input: body,
        ip: request.ip,
        userAgent,
        dntHeader,
        gpcHeader,
        env,
        logger: request.log,
      });

      return reply.status(202).send({ success: true });
    },

    async trackHeartbeatController(request, reply) {
      const body = /** @type {{ sessionId: string, path: string, durationSeconds: number }} */ (
        request.body
      );

      void recordHeartbeat({
        input: body,
        logger: request.log,
      });

      return reply.status(202).send({ success: true });
    },

    async overviewController(request, reply) {
      const query = /** @type {{ from?: string, to?: string }} */ (request.query);
      const result = await getAnalyticsOverview(query);
      return reply.status(200).send(result);
    },

    async pagesController(request, reply) {
      const query = /** @type {{ from?: string, to?: string, page: number, limit: number }} */ (
        request.query
      );
      const result = await getTopPages(query);
      return reply.status(200).send(result);
    },

    async visitorsController(request, reply) {
      const query = /** @type {Record<string, any>} */ (request.query);
      const result = await listVisitors(query);
      return reply.status(200).send(result);
    },

    async visitorJourneyController(request, reply) {
      const params = /** @type {{ visitorId: string }} */ (request.params);
      const result = await getVisitorJourney(params.visitorId);
      return reply.status(200).send(result);
    },

    async liveVisitorsController(_request, reply) {
      const result = await getLiveVisitors();
      return reply.status(200).send(result);
    },

    async sourcesController(request, reply) {
      const query = /** @type {{ from?: string, to?: string, limit: number }} */ (request.query);
      const result = await getTrafficSources(query);
      return reply.status(200).send(result);
    },

    async deleteVisitorController(request, reply) {
      const params = /** @type {{ visitorId: string }} */ (request.params);
      const result = await deleteVisitorData(params.visitorId);
      return reply.status(200).send(result);
    },
  };
}
