import { ForbiddenError, UnauthorizedError } from '../../utils/errors.js';
import { constantTimeEquals } from '../../utils/hash.js';
import { createEmailControllers } from './emails.controller.js';
import {
  adminEmailParamsSchema,
  adminEmailStatsQuerySchema,
  adminEmailsQuerySchema,
  brevoWebhookBodySchema,
} from './emails.schema.js';
import { isIpAllowedByList } from './emails.utils.js';

const WEBHOOK_BODY_LIMIT_BYTES = 100 * 1024; // 100 KB

/**
 * Registers public (authenticated) Brevo webhook routes under `/api/v1/webhooks`.
 * Disabled cleanly in development if `BREVO_WEBHOOK_SECRET` is not configured.
 * @param {import('fastify').FastifyInstance} fastify
 * @param {{ env: import('../../config/env.js').Env }} opts
 * @returns {Promise<void>}
 */
export async function brevoWebhookRoutes(fastify, { env }) {
  if (!env.BREVO_WEBHOOK_SECRET) {
    fastify.log.warn('Brevo webhook disabled: BREVO_WEBHOOK_SECRET is not configured');
    return;
  }

  const secret = env.BREVO_WEBHOOK_SECRET;
  const controllers = createEmailControllers();

  /**
   * Verifies shared webhook secret (Bearer header or :secret path param) in constant time
   * and checks optional CIDR IP allowlist.
   * @param {import('fastify').FastifyRequest} request
   */
  async function verifyBrevoWebhook(request) {
    if (env.WEBHOOK_IP_ALLOWLIST && !isIpAllowedByList(request.ip, env.WEBHOOK_IP_ALLOWLIST)) {
      request.log.warn('Blocked Brevo webhook request from disallowed IP');
      throw new ForbiddenError('Webhook IP not allowed', 'WEBHOOK_IP_DENIED');
    }

    const params = /** @type {{ secret?: string } | undefined} */ (request.params);
    const authHeader = request.headers.authorization;
    let candidate = '';

    if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
      candidate = authHeader.slice(7).trim();
    } else if (typeof params?.secret === 'string') {
      candidate = params.secret;
    }

    if (!candidate || !constantTimeEquals(secret, candidate)) {
      request.log.warn('Rejected Brevo webhook with invalid credentials');
      throw new UnauthorizedError('Invalid webhook credentials', 'WEBHOOK_UNAUTHORIZED');
    }
  }

  const routeOptions = {
    bodyLimit: WEBHOOK_BODY_LIMIT_BYTES,
    config: {
      rateLimit: {
        max: 300,
        timeWindow: 60_000,
      },
    },
    preHandler: [verifyBrevoWebhook],
    schema: {
      tags: ['Webhooks'],
      summary: 'Brevo transactional email webhook (Provider-only)',
      body: brevoWebhookBodySchema,
    },
  };

  fastify.post('/webhooks/brevo', routeOptions, controllers.brevoWebhookController);
  fastify.post('/webhooks/brevo/:secret', routeOptions, controllers.brevoWebhookController);
}

/**
 * Registers admin email log routes under `/api/v1/admin/emails`.
 * Protected at the parent `/admin` scope by `verifyAdmin` + `verifyCsrf`.
 * @param {import('fastify').FastifyInstance} fastify
 * @returns {Promise<void>}
 */
export async function adminEmailsRoutes(fastify) {
  const controllers = createEmailControllers();

  fastify.get(
    '/emails',
    {
      schema: {
        tags: ['Emails'],
        summary: 'List sent email logs with pagination and filters (Admin)',
        querystring: adminEmailsQuerySchema,
      },
    },
    controllers.listEmailsController,
  );

  fastify.get(
    '/emails/stats',
    {
      schema: {
        tags: ['Emails'],
        summary: 'Get aggregated email delivery and bounce stats (Admin)',
        querystring: adminEmailStatsQuerySchema,
      },
    },
    controllers.getEmailStatsController,
  );

  fastify.get(
    '/emails/:id',
    {
      schema: {
        tags: ['Emails'],
        summary: 'Get full email log detail and delivery event timeline (Admin)',
        params: adminEmailParamsSchema,
      },
    },
    controllers.getEmailByIdController,
  );
}
