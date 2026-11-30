import { randomUUID } from 'node:crypto';
import Fastify from 'fastify';
import { serializerCompiler, validatorCompiler } from 'fastify-type-provider-zod';
import mongoose from 'mongoose';
import { API_PREFIX, BODY_LIMIT_BYTES } from './config/constants.js';
import { getEnv } from './config/env.js';
import { buildLoggerOptions } from './config/logger.js';
import { authRoutes } from './modules/auth/auth.routes.js';
import { adminAnalyticsRoutes, publicTrackRoutes } from './modules/analytics/analytics.routes.js';
import { adminContactRoutes, publicContactRoutes } from './modules/contact/contact.routes.js';
import { adminEmailsRoutes, brevoWebhookRoutes } from './modules/emails/emails.routes.js';
import { adminNotificationsRoutes } from './modules/notifications/notifications.routes.js';
import { adminStatusRoutes, publicStatusRoutes } from './modules/status/status.routes.js';
import { ensureSeededStatus } from './modules/status/status.service.js';
import authPlugin from './plugins/auth.js';
import corsPlugin from './plugins/cors.js';
import dbPlugin from './plugins/db.js';
import errorHandlerPlugin from './plugins/error-handler.js';
import firebasePlugin from './plugins/firebase.js';
import rateLimitPlugin from './plugins/rate-limit.js';
import securityPlugin from './plugins/security.js';
import swaggerPlugin from './plugins/swagger.js';
import { createMailer } from './utils/mailer.js';

/**
 * Builds and configures the Fastify application instance.
 * @param {{ env?: import('./config/env.js').Env, mailer?: import('./utils/mailer.js').Mailer, skipDbPlugin?: boolean }} [options]
 * @returns {Promise<import('fastify').FastifyInstance>} Configured Fastify instance.
 */
export async function buildApp(options = {}) {
  const env = options.env ?? getEnv();
  const mailer = options.mailer ?? createMailer(env);

  const fastify = Fastify({
    logger: buildLoggerOptions(env),
    trustProxy: env.TRUST_PROXY,
    bodyLimit: BODY_LIMIT_BYTES,
    pluginTimeout: 20_000,
    requestIdHeader: 'x-request-id',
    genReqId(request) {
      const headerId = request.headers['x-request-id'];
      if (typeof headerId === 'string' && headerId.trim().length > 0 && headerId.length <= 128) {
        return headerId.trim();
      }
      return randomUUID();
    },
  });

  fastify.setValidatorCompiler(validatorCompiler);
  fastify.setSerializerCompiler(serializerCompiler);

  fastify.addHook('onSend', async (request, reply, payload) => {
    reply.header('x-request-id', request.id);
    return payload;
  });

  // Core plugins
  await fastify.register(errorHandlerPlugin, { env });
  await fastify.register(securityPlugin, { env });
  await fastify.register(corsPlugin, { env });
  await fastify.register(rateLimitPlugin, { env });
  await fastify.register(authPlugin, { env });
  await fastify.register(firebasePlugin, { env, firebaseMessaging: options.firebaseMessaging });
  await fastify.register(swaggerPlugin, { env });

  if (!mailer.isEnabled()) {
    fastify.log.warn('Email service disabled: SMTP is not configured');
  }

  if (!options.skipDbPlugin) {
    await fastify.register(dbPlugin, { env });
    await ensureSeededStatus();
  }

  // Unversioned health & readiness probes (exempt from aggressive rate limiting)
  fastify.get(
    '/health',
    {
      config: { rateLimit: false },
      schema: {
        tags: ['System'],
        summary: 'Liveness probe',
      },
    },
    async () => ({
      status: 'ok',
      timestamp: new Date().toISOString(),
    }),
  );

  fastify.get(
    '/ready',
    {
      config: { rateLimit: false },
      schema: {
        tags: ['System'],
        summary: 'Readiness probe (verifies MongoDB connectivity)',
      },
    },
    async (_request, reply) => {
      const isConnected = mongoose.connection.readyState === 1;
      if (!isConnected) {
        return reply.status(503).send({
          status: 'not_ready',
          database: 'disconnected',
        });
      }
      return reply.status(200).send({
        status: 'ready',
        database: 'connected',
      });
    },
  );

  // Versioned API routes (/api/v1)
  await fastify.register(
    async function apiV1Plugin(api) {
      await api.register(publicStatusRoutes, { env });
      await api.register(publicContactRoutes, { env, mailer });
      await api.register(publicTrackRoutes, { env });
      await api.register(brevoWebhookRoutes, { env });
      await api.register(authRoutes, { env, mailer });

      // Deny-by-default admin scope: EVERY route under /api/v1/admin requires verifyAdmin + verifyCsrf
      await api.register(
        async function adminScopePlugin(adminApi) {
          adminApi.addHook('preHandler', api.verifyAdmin);
          adminApi.addHook('preHandler', api.verifyCsrf);

          await adminApi.register(adminStatusRoutes);
          await adminApi.register(adminContactRoutes, { env, mailer });
          await adminApi.register(adminEmailsRoutes);
          await adminApi.register(adminAnalyticsRoutes, { env });
          await adminApi.register(adminNotificationsRoutes, { env });
        },
        { prefix: '/admin' },
      );
    },
    { prefix: API_PREFIX },
  );

  return fastify;
}
