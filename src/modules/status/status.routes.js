import {
  getStatusController,
  toggleOpenToWorkController,
  updateStatusController,
} from './status.controller.js';
import {
  publicStatusResponseSchema,
  toggleOpenToWorkBodySchema,
  updateStatusBodySchema,
} from './status.schema.js';

/**
 * Registers public status routes under `/api/v1`.
 * @param {import('fastify').FastifyInstance} fastify
 * @param {{ env: import('../../config/env.js').Env }} opts
 * @returns {Promise<void>}
 */
export async function publicStatusRoutes(fastify, { env }) {
  fastify.get(
    '/status',
    {
      config: {
        rateLimit: {
          max: env.RATE_LIMIT_STATUS_MAX,
          timeWindow: env.RATE_LIMIT_STATUS_WINDOW_MS,
        },
      },
      schema: {
        tags: ['Status'],
        summary: 'Get public portfolio home status',
        response: {
          200: publicStatusResponseSchema,
        },
      },
    },
    getStatusController,
  );
}

/**
 * Registers admin status routes under `/api/v1/admin`.
 * @param {import('fastify').FastifyInstance} fastify
 * @returns {Promise<void>}
 */
export async function adminStatusRoutes(fastify) {
  fastify.put(
    '/status',
    {
      schema: {
        tags: ['Status'],
        summary: 'Update portfolio status details (Admin)',
        body: updateStatusBodySchema,
        response: {
          200: publicStatusResponseSchema,
        },
      },
    },
    updateStatusController,
  );

  fastify.patch(
    '/status/open-to-work',
    {
      schema: {
        tags: ['Status'],
        summary: 'Toggle open-to-work flag (Admin)',
        body: toggleOpenToWorkBodySchema,
        response: {
          200: publicStatusResponseSchema,
        },
      },
    },
    toggleOpenToWorkController,
  );
}
