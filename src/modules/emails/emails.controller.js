import {
  getAdminEmailById,
  getAdminEmailStats,
  listAdminEmails,
  processBrevoWebhookEvents,
} from './emails.service.js';

/**
 * Creates email log and Brevo webhook controllers.
 * @returns {Record<string, (request: import('fastify').FastifyRequest, reply: import('fastify').FastifyReply) => Promise<void>>}
 */
export function createEmailControllers() {
  return {
    async brevoWebhookController(request, reply) {
      const payload = /** @type {Record<string, any> | Array<Record<string, any>>} */ (
        request.body
      );
      await processBrevoWebhookEvents({
        payload,
        logger: request.log,
      });
      return reply.status(200).send();
    },

    async listEmailsController(request, reply) {
      const query = /** @type {Record<string, any>} */ (request.query);
      const result = await listAdminEmails(query);
      return reply.status(200).send(result);
    },

    async getEmailByIdController(request, reply) {
      const params = /** @type {{ id: string }} */ (request.params);
      const result = await getAdminEmailById(params.id);
      return reply.status(200).send(result);
    },

    async getEmailStatsController(request, reply) {
      const query = /** @type {{ from?: string, to?: string }} */ (request.query);
      const result = await getAdminEmailStats(query);
      return reply.status(200).send(result);
    },
  };
}
