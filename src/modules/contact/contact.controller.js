import { listAdminMessages, submitContactMessage } from './contact.service.js';

/**
 * Creates contact controllers bound to runtime dependencies.
 * @param {{ env: import('../../config/env.js').Env, mailer: import('../../utils/mailer.js').Mailer }} deps
 * @returns {{
 *   submitContactController: (request: import('fastify').FastifyRequest, reply: import('fastify').FastifyReply) => Promise<void>,
 *   listMessagesController: (request: import('fastify').FastifyRequest, reply: import('fastify').FastifyReply) => Promise<void>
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
  };
}
