import { createContactControllers } from './contact.controller.js';
import {
  adminMessagesQuerySchema,
  adminMessagesResponseSchema,
  contactBodySchema,
  contactResponseSchema,
} from './contact.schema.js';

/**
 * Registers public contact form route under `/api/v1`.
 * @param {import('fastify').FastifyInstance} fastify
 * @param {{ env: import('../../config/env.js').Env, mailer: import('../../utils/mailer.js').Mailer }} opts
 * @returns {Promise<void>}
 */
export async function publicContactRoutes(fastify, { env, mailer }) {
  const { submitContactController } = createContactControllers({ env, mailer });

  fastify.post(
    '/contact',
    {
      config: {
        rateLimit: {
          max: env.RATE_LIMIT_CONTACT_MAX,
          timeWindow: env.RATE_LIMIT_CONTACT_WINDOW_MS,
        },
      },
      schema: {
        tags: ['Contact'],
        summary: 'Submit a portfolio contact message',
        body: contactBodySchema,
        response: {
          201: contactResponseSchema,
        },
      },
    },
    submitContactController,
  );
}

/**
 * Registers admin contact message routes under `/api/v1/admin`.
 * @param {import('fastify').FastifyInstance} fastify
 * @param {{ env: import('../../config/env.js').Env, mailer: import('../../utils/mailer.js').Mailer }} opts
 * @returns {Promise<void>}
 */
export async function adminContactRoutes(fastify, { env, mailer }) {
  const { listMessagesController } = createContactControllers({ env, mailer });

  fastify.get(
    '/messages',
    {
      schema: {
        tags: ['Contact'],
        summary: 'List contact messages with pagination and filters (Admin)',
        querystring: adminMessagesQuerySchema,
        response: {
          200: adminMessagesResponseSchema,
        },
      },
    },
    listMessagesController,
  );
}
