import fp from 'fastify-plugin';
import rateLimit from '@fastify/rate-limit';
import { TooManyRequestsError } from '../utils/errors.js';

/**
 * Registers global rate limiting with clean JSON 429 responses and Retry-After headers.
 * @param {import('fastify').FastifyInstance} fastify
 * @param {{ env: import('../config/env.js').Env }} opts
 * @returns {Promise<void>}
 */
async function rateLimitPlugin(fastify, { env }) {
  await fastify.register(rateLimit, {
    global: true,
    max: env.RATE_LIMIT_GLOBAL_MAX,
    timeWindow: env.RATE_LIMIT_GLOBAL_WINDOW_MS,
    addHeadersOnExceeding: {
      'x-ratelimit-limit': true,
      'x-ratelimit-remaining': true,
      'x-ratelimit-reset': true,
    },
    addHeaders: {
      'x-ratelimit-limit': true,
      'x-ratelimit-remaining': true,
      'x-ratelimit-reset': true,
      'retry-after': true,
    },
    keyGenerator(request) {
      return request.ip;
    },
    errorResponseBuilder(_request, context) {
      return new TooManyRequestsError(
        `Too many requests. Please try again in ${Math.ceil(context.ttl / 1000)} seconds.`,
        'RATE_LIMIT_EXCEEDED',
      );
    },
  });
}

export default fp(rateLimitPlugin, { name: 'rate-limit-plugin' });
