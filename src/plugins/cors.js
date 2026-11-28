import fp from 'fastify-plugin';
import cors from '@fastify/cors';
import { ForbiddenError } from '../utils/errors.js';

/**
 * Registers strict CORS allow-list configuration.
 * @param {import('fastify').FastifyInstance} fastify
 * @param {{ env: import('../config/env.js').Env }} opts
 * @returns {Promise<void>}
 */
async function corsPlugin(fastify, { env }) {
  const allowedOrigins = new Set(env.corsOriginsList);

  // Allow Swagger UI (served on the same host/port) in non-production environments
  if (env.NODE_ENV !== 'production') {
    allowedOrigins.add(`http://localhost:${env.PORT}`);
    allowedOrigins.add(`http://127.0.0.1:${env.PORT}`);
  }

  await fastify.register(cors, {
    origin(origin, callback) {
      // Allow non-browser requests (e.g. curl, server-to-server, healthchecks) with no Origin header
      if (!origin) {
        callback(null, true);
        return;
      }

      if (allowedOrigins.has('*') && env.NODE_ENV !== 'production') {
        callback(null, true);
        return;
      }

      if (allowedOrigins.has(origin)) {
        callback(null, true);
        return;
      }

      callback(new ForbiddenError('Origin not allowed by CORS', 'CORS_ORIGIN_DENIED'), false);
    },
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'X-Requested-With', 'X-Request-Id'],
    exposedHeaders: ['X-Request-Id', 'Retry-After'],
    maxAge: 86_400,
  });
}

export default fp(corsPlugin, { name: 'cors-plugin' });
