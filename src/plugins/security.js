import fp from 'fastify-plugin';
import helmet from '@fastify/helmet';
import sensible from '@fastify/sensible';
import underPressure from '@fastify/under-pressure';
import { sanitizeMongoKeys } from '../utils/sanitize.js';
import { AppError } from '../utils/errors.js';

/**
 * Registers Helmet, Sensible, Under-Pressure, strict Content-Type enforcement,
 * and NoSQL injection key sanitization.
 * @param {import('fastify').FastifyInstance} fastify
 * @param {{ env: import('../config/env.js').Env }} opts
 * @returns {Promise<void>}
 */
async function securityPlugin(fastify, { env }) {
  const isProd = env.NODE_ENV === 'production';

  await fastify.register(helmet, {
    global: true,
    hidePoweredBy: true,
    hsts: isProd
      ? {
          maxAge: 31_536_000,
          includeSubDomains: true,
          preload: true,
        }
      : false,
    contentSecurityPolicy: isProd
      ? {
          directives: {
            defaultSrc: ["'none'"],
            frameAncestors: ["'none'"],
          },
        }
      : false,
  });

  await fastify.register(sensible);

  await fastify.register(underPressure, {
    maxEventLoopDelay: 1000,
    maxHeapUsedBytes: 512 * 1024 * 1024,
    maxRssBytes: 1024 * 1024 * 1024,
    maxEventLoopUtilization: 0.98,
    exposeStatusRoute: false,
  });

  // Strict Content-Type check for requests carrying a payload
  fastify.addHook('onRequest', async (request) => {
    const method = request.method.toUpperCase();
    if (method === 'POST' || method === 'PUT' || method === 'PATCH') {
      const contentLength = Number(request.headers['content-length'] ?? '0');
      const hasTransferEncoding = Boolean(request.headers['transfer-encoding']);
      if (contentLength > 0 || hasTransferEncoding) {
        const contentType = (request.headers['content-type'] ?? '').toLowerCase();
        const isHeartbeat = request.url.split('?')[0] === '/api/v1/track/heartbeat';
        const isJson = contentType.startsWith('application/json');
        const isTextPlain = isHeartbeat && contentType.startsWith('text/plain');

        if (!isJson && !isTextPlain) {
          throw new AppError(
            415,
            'UNSUPPORTED_MEDIA_TYPE',
            'Content-Type must be application/json',
          );
        }
      }
    }
  });

  // Parse text/plain JSON bodies for sendBeacon heartbeat, then strip MongoDB operator keys
  fastify.addHook('preValidation', async (request) => {
    const isHeartbeat = request.url.split('?')[0] === '/api/v1/track/heartbeat';
    if (isHeartbeat && typeof request.body === 'string') {
      try {
        request.body = JSON.parse(request.body);
      } catch {
        throw new AppError(400, 'BAD_REQUEST', 'Invalid JSON payload');
      }
    }
    if (request.body && typeof request.body === 'object') {
      request.body = sanitizeMongoKeys(request.body);
    }
    if (request.query && typeof request.query === 'object') {
      request.query = sanitizeMongoKeys(request.query);
    }
  });
}

export default fp(securityPlugin, { name: 'security-plugin' });
