import {
  listAdminDevices,
  registerAdminDevice,
  sendTestPush,
  unregisterAdminDevice,
  updatePushPreferences,
} from './notifications.service.js';

/**
 * Creates notification controllers bound to Fastify & env.
 * @param {{ fastify: import('fastify').FastifyInstance, env: import('../../config/env.js').Env }} deps
 * @returns {Record<string, (request: import('fastify').FastifyRequest, reply: import('fastify').FastifyReply) => Promise<void>>}
 */
export function createNotificationControllers({ fastify, env }) {
  return {
    async registerDeviceController(request, reply) {
      const body = /** @type {{ token: string, deviceLabel?: string }} */ (request.body);
      const userAgentHeader = request.headers['user-agent'];
      const userAgent = typeof userAgentHeader === 'string' ? userAgentHeader : '';

      const result = await registerAdminDevice({
        adminId: request.admin.id,
        token: body.token,
        deviceLabel: body.deviceLabel,
        userAgent,
      });

      return reply.status(200).send(result);
    },

    async unregisterDeviceController(request, reply) {
      const body = /** @type {{ token: string }} */ (request.body);
      const result = await unregisterAdminDevice({
        adminId: request.admin.id,
        token: body.token,
      });

      return reply.status(200).send(result);
    },

    async listDevicesController(request, reply) {
      const result = await listAdminDevices(request.admin.id);
      return reply.status(200).send(result);
    },

    async testPushController(request, reply) {
      const result = await sendTestPush({
        adminId: request.admin.id,
        env,
        messaging: fastify.firebaseMessaging,
        logger: request.log,
      });

      return reply.status(200).send({
        success: true,
        ...result,
      });
    },

    async updatePreferencesController(request, reply) {
      const body = /** @type {{ enabled: boolean }} */ (request.body);
      const result = await updatePushPreferences({
        adminId: request.admin.id,
        enabled: body.enabled,
      });

      return reply.status(200).send(result);
    },
  };
}
