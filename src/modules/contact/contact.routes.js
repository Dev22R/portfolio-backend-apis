import { createContactControllers } from './contact.controller.js';
import {
  adminAllDeleteResponseSchema,
  adminAllReadResponseSchema,
  adminBulkDeleteResponseSchema,
  adminBulkReadResponseSchema,
  adminDeleteAllMessagesQuerySchema,
  adminMessageBulkIdsBodySchema,
  adminMessageIdQuerySchema,
  adminMessagesQuerySchema,
  adminMessagesResponseSchema,
  adminSingleDeleteResponseSchema,
  adminSingleReadResponseSchema,
  contactBodySchema,
  contactResponseSchema,
} from './contact.schema.js';

const ADMIN_MESSAGE_MUTATION_RATE_LIMIT = {
  max: 30,
  timeWindow: 60_000,
};

const ADMIN_MESSAGE_DELETE_ALL_RATE_LIMIT = {
  max: 10,
  timeWindow: 60_000,
};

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
  const {
    listMessagesController,
    markMessageReadController,
    markMessagesReadBulkController,
    markAllMessagesReadController,
    deleteMessageController,
    deleteMessagesBulkController,
    deleteAllMessagesController,
  } = createContactControllers({ env, mailer });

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

  fastify.patch(
    '/messages/read',
    {
      config: {
        rateLimit: ADMIN_MESSAGE_MUTATION_RATE_LIMIT,
      },
      schema: {
        tags: ['Contact'],
        summary: 'Mark a single contact message as read (Admin)',
        description:
          'Idempotently marks one contact message (by query param `id`) as read and sends one sync push notification if modified.',
        querystring: adminMessageIdQuerySchema,
        response: {
          200: adminSingleReadResponseSchema,
        },
      },
    },
    markMessageReadController,
  );

  fastify.patch(
    '/messages/read/bulk',
    {
      config: {
        rateLimit: ADMIN_MESSAGE_MUTATION_RATE_LIMIT,
      },
      schema: {
        tags: ['Contact'],
        summary: 'Mark multiple contact messages as read (Admin)',
        description:
          'Idempotently marks up to 100 deduplicated contact messages as read in one bulk update and sends one sync push notification if modified > 0.',
        body: adminMessageBulkIdsBodySchema,
        response: {
          200: adminBulkReadResponseSchema,
        },
      },
    },
    markMessagesReadBulkController,
  );

  fastify.patch(
    '/messages/read/all',
    {
      config: {
        rateLimit: ADMIN_MESSAGE_MUTATION_RATE_LIMIT,
      },
      schema: {
        tags: ['Contact'],
        summary: 'Mark all unread contact messages as read (Admin)',
        description:
          'Marks all contact messages not currently in `read` status as read and sends one sync push notification if modified > 0.',
        response: {
          200: adminAllReadResponseSchema,
        },
      },
    },
    markAllMessagesReadController,
  );

  fastify.delete(
    '/messages',
    {
      config: {
        rateLimit: ADMIN_MESSAGE_MUTATION_RATE_LIMIT,
      },
      schema: {
        tags: ['Contact'],
        summary: 'Delete a single contact message (Admin)',
        description:
          'Deletes one contact message (by query param `id`). Related EmailLog rows are preserved.',
        querystring: adminMessageIdQuerySchema,
        response: {
          200: adminSingleDeleteResponseSchema,
        },
      },
    },
    deleteMessageController,
  );

  fastify.post(
    '/messages/delete/bulk',
    {
      config: {
        rateLimit: ADMIN_MESSAGE_MUTATION_RATE_LIMIT,
      },
      schema: {
        tags: ['Contact'],
        summary: 'Delete multiple contact messages in bulk (Admin)',
        description:
          'Deletes up to 100 deduplicated contact messages. Uses POST instead of DELETE-with-body because many proxies, hosts, and HTTP clients drop or reject DELETE request bodies.',
        body: adminMessageBulkIdsBodySchema,
        response: {
          200: adminBulkDeleteResponseSchema,
        },
      },
    },
    deleteMessagesBulkController,
  );

  fastify.delete(
    '/messages/all',
    {
      config: {
        rateLimit: ADMIN_MESSAGE_DELETE_ALL_RATE_LIMIT,
      },
      schema: {
        tags: ['Contact'],
        summary: 'Delete all contact messages (Admin, Destructive)',
        description:
          'Deletes all contact messages. Requires `?confirm=DELETE_ALL` in the query string.',
        querystring: adminDeleteAllMessagesQuerySchema,
        response: {
          200: adminAllDeleteResponseSchema,
        },
      },
    },
    deleteAllMessagesController,
  );
}
