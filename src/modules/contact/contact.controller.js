import {
  deleteAllMessages,
  deleteMessageById,
  deleteMessagesBulk,
  listAdminMessages,
  markAllMessagesAsRead,
  markMessageAsRead,
  markMessagesAsReadBulk,
  submitContactMessage,
} from './contact.service.js';

/**
 * Creates contact controllers bound to runtime dependencies.
 * @param {{ env: import('../../config/env.js').Env, mailer: import('../../utils/mailer.js').Mailer }} deps
 * @returns {{
 *   submitContactController: (request: import('fastify').FastifyRequest, reply: import('fastify').FastifyReply) => Promise<void>,
 *   listMessagesController: (request: import('fastify').FastifyRequest, reply: import('fastify').FastifyReply) => Promise<void>,
 *   markMessageReadController: (request: import('fastify').FastifyRequest, reply: import('fastify').FastifyReply) => Promise<void>,
 *   markMessagesReadBulkController: (request: import('fastify').FastifyRequest, reply: import('fastify').FastifyReply) => Promise<void>,
 *   markAllMessagesReadController: (request: import('fastify').FastifyRequest, reply: import('fastify').FastifyReply) => Promise<void>,
 *   deleteMessageController: (request: import('fastify').FastifyRequest, reply: import('fastify').FastifyReply) => Promise<void>,
 *   deleteMessagesBulkController: (request: import('fastify').FastifyRequest, reply: import('fastify').FastifyReply) => Promise<void>,
 *   deleteAllMessagesController: (request: import('fastify').FastifyRequest, reply: import('fastify').FastifyReply) => Promise<void>
 * }}
 */
export function createContactControllers({ env, mailer }) {
  return {
    async submitContactController(request, reply) {
      const body = /** @type {any} */ (request.body);
      const userAgentHeader = request.headers['user-agent'];
      const userAgent = typeof userAgentHeader === 'string' ? userAgentHeader : 'unknown';

      const result = await submitContactMessage({
        input: body,
        ip: request.ip,
        userAgent,
        env,
        mailer,
        messaging: request.server.firebaseMessaging,
        logger: request.log,
      });

      return reply.status(201).send(result);
    },

    async listMessagesController(request, reply) {
      const query = /** @type {any} */ (request.query);
      const result = await listAdminMessages(query);
      return reply.status(200).send(result);
    },

    async markMessageReadController(request, reply) {
      const { id } = /** @type {{ id: string }} */ (request.query);
      const result = await markMessageAsRead({
        id,
        adminId: request.admin?.id ?? 'unknown',
        env,
        messaging: request.server.firebaseMessaging,
        logger: request.log,
      });
      return reply.status(200).send(result);
    },

    async markMessagesReadBulkController(request, reply) {
      const { ids } = /** @type {{ ids: string[] }} */ (request.body);
      const result = await markMessagesAsReadBulk({
        ids,
        adminId: request.admin?.id ?? 'unknown',
        env,
        messaging: request.server.firebaseMessaging,
        logger: request.log,
      });
      return reply.status(200).send(result);
    },

    async markAllMessagesReadController(request, reply) {
      const result = await markAllMessagesAsRead({
        adminId: request.admin?.id ?? 'unknown',
        env,
        messaging: request.server.firebaseMessaging,
        logger: request.log,
      });
      return reply.status(200).send(result);
    },

    async deleteMessageController(request, reply) {
      const { id } = /** @type {{ id: string }} */ (request.query);
      const result = await deleteMessageById({
        id,
        adminId: request.admin?.id ?? 'unknown',
        env,
        messaging: request.server.firebaseMessaging,
        logger: request.log,
      });
      return reply.status(200).send(result);
    },

    async deleteMessagesBulkController(request, reply) {
      const { ids } = /** @type {{ ids: string[] }} */ (request.body);
      const result = await deleteMessagesBulk({
        ids,
        adminId: request.admin?.id ?? 'unknown',
        env,
        messaging: request.server.firebaseMessaging,
        logger: request.log,
      });
      return reply.status(200).send(result);
    },

    async deleteAllMessagesController(request, reply) {
      const result = await deleteAllMessages({
        adminId: request.admin?.id ?? 'unknown',
        env,
        messaging: request.server.firebaseMessaging,
        logger: request.log,
      });
      return reply.status(200).send(result);
    },
  };
}
