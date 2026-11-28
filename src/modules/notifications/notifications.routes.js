import { createNotificationControllers } from './notifications.controller.js';
import {
  preferencesBodySchema,
  registerDeviceBodySchema,
  unregisterDeviceBodySchema,
} from './notifications.schema.js';

/**
 * Registers admin push notification routes under `/api/v1/admin/notifications`.
 * Protected at the parent `/admin` scope by `verifyAdmin` + `verifyCsrf`.
 * @param {import('fastify').FastifyInstance} fastify
 * @param {{ env: import('../../config/env.js').Env }} opts
 * @returns {Promise<void>}
 */
export async function adminNotificationsRoutes(fastify, { env }) {
  const controllers = createNotificationControllers({ fastify, env });

  fastify.post(
    '/notifications/register',
    {
      config: {
        rateLimit: {
          max: 20,
          timeWindow: 60_000,
        },
      },
      schema: {
        tags: ['Notifications'],
        summary: 'Register or update an FCM device token for the logged-in admin',
        body: registerDeviceBodySchema,
      },
    },
    controllers.registerDeviceController,
  );

  fastify.delete(
    '/notifications/unregister',
    {
      schema: {
        tags: ['Notifications'],
        summary: 'Unregister an FCM device token',
        body: unregisterDeviceBodySchema,
      },
    },
    controllers.unregisterDeviceController,
  );

  fastify.get(
    '/notifications/devices',
    {
      schema: {
        tags: ['Notifications'],
        summary: 'List registered push notification devices (masked tokens)',
      },
    },
    controllers.listDevicesController,
  );

  fastify.post(
    '/notifications/test',
    {
      config: {
        rateLimit: {
          max: 10,
          timeWindow: 60_000,
        },
      },
      schema: {
        tags: ['Notifications'],
        summary: 'Send a test push notification to the admin devices',
      },
    },
    controllers.testPushController,
  );

  fastify.patch(
    '/notifications/preferences',
    {
      schema: {
        tags: ['Notifications'],
        summary: 'Enable or pause push notifications for the logged-in admin',
        body: preferencesBodySchema,
      },
    },
    controllers.updatePreferencesController,
  );
}
