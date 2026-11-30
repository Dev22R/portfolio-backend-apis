import fp from 'fastify-plugin';
import swagger from '@fastify/swagger';
import swaggerUi from '@fastify/swagger-ui';
import { jsonSchemaTransform } from 'fastify-type-provider-zod';

/**
 * Registers OpenAPI/Swagger documentation at `/docs` in non-production environments.
 * @param {import('fastify').FastifyInstance} fastify
 * @param {{ env: import('../config/env.js').Env }} opts
 * @returns {Promise<void>}
 */
async function swaggerPlugin(fastify, { env }) {
  if (!env.swaggerEnabled) {
    return;
  }

  await fastify.register(swagger, {
    openapi: {
      info: {
        title: 'Portfolio Backend API',
        description: 'Production-grade portfolio backend API (Status, Contact, Admin Auth)',
        version: '1.0.0',
      },
      servers: [
        {
          url: `http://localhost:${env.PORT}`,
          description: 'Local development server',
        },
      ],
      tags: [
        { name: 'System', description: 'Health and readiness probes' },
        { name: 'Status', description: 'Home screen work status endpoints' },
        { name: 'Contact', description: 'Public contact form & admin inbox' },
        { name: 'Auth', description: 'Admin authentication' },
        { name: 'Analytics', description: 'Visitor tracking & admin analytics' },
        { name: 'Notifications', description: 'Admin FCM web push notifications' },
        { name: 'Emails', description: 'Admin email delivery logs & stats' },
        { name: 'Webhooks', description: 'Provider-only webhook endpoints' },
      ],
    },
    transform: jsonSchemaTransform,
  });

  await fastify.register(swaggerUi, {
    routePrefix: '/docs',
    uiConfig: {
      docExpansion: 'list',
      deepLinking: false,
    },
  });
}

export default fp(swaggerPlugin, { name: 'swagger-plugin' });
