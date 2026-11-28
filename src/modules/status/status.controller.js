import { getPublicStatus, toggleOpenToWork, updateStatus } from './status.service.js';

/**
 * Handles GET /api/v1/status.
 * @param {import('fastify').FastifyRequest} _request
 * @param {import('fastify').FastifyReply} reply
 * @returns {Promise<void>}
 */
export async function getStatusController(_request, reply) {
  const status = await getPublicStatus();
  reply.header('Cache-Control', 'public, max-age=60, stale-while-revalidate=300');
  return reply.status(200).send(status);
}

/**
 * Handles PUT /api/v1/admin/status.
 * @param {import('fastify').FastifyRequest} request
 * @param {import('fastify').FastifyReply} reply
 * @returns {Promise<void>}
 */
export async function updateStatusController(request, reply) {
  const body =
    /** @type {{ currentCompany: string, currentRole: string, openToWorkText: string }} */ (
      request.body
    );
  const updated = await updateStatus(body);
  return reply.status(200).send(updated);
}

/**
 * Handles PATCH /api/v1/admin/status/open-to-work.
 * @param {import('fastify').FastifyRequest} request
 * @param {import('fastify').FastifyReply} reply
 * @returns {Promise<void>}
 */
export async function toggleOpenToWorkController(request, reply) {
  const body = /** @type {{ openToWork: boolean }} */ (request.body);
  const updated = await toggleOpenToWork(body.openToWork);
  return reply.status(200).send(updated);
}
