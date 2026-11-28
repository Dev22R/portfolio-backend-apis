import fp from 'fastify-plugin';
import cookie from '@fastify/cookie';
import fastifyJwt from '@fastify/jwt';
import {
  ACCESS_TOKEN_COOKIE_NAME,
  CSRF_HEADER_NAME,
  CSRF_HEADER_VALUE,
} from '../config/constants.js';
import { AdminUserModel } from '../modules/auth/auth.model.js';
import { ForbiddenError, UnauthorizedError } from '../utils/errors.js';

/**
 * Registers cookie & dual JWT plugins and decorates `verifyAdmin` and `verifyCsrf` preHandlers.
 * @param {import('fastify').FastifyInstance} fastify
 * @param {{ env: import('../config/env.js').Env }} opts
 * @returns {Promise<void>}
 */
async function authPlugin(fastify, { env }) {
  await fastify.register(cookie, {
    secret: env.COOKIE_SECRET,
    parseOptions: {},
  });

  await fastify.register(fastifyJwt, {
    secret: env.JWT_ACCESS_SECRET,
    namespace: 'access',
    sign: {
      expiresIn: env.JWT_ACCESS_TTL_SECONDS,
    },
  });

  await fastify.register(fastifyJwt, {
    secret: env.JWT_REFRESH_SECRET,
    namespace: 'refresh',
    sign: {
      expiresIn: env.JWT_REFRESH_TTL_SECONDS,
    },
  });

  /**
   * Verifies the access token cookie, token type, admin existence, and tokenVersion.
   * @param {import('fastify').FastifyRequest} request
   * @returns {Promise<void>}
   */
  fastify.decorate('verifyAdmin', async function verifyAdmin(request) {
    const token = request.cookies[ACCESS_TOKEN_COOKIE_NAME];
    if (!token) {
      throw new UnauthorizedError('Authentication required', 'UNAUTHORIZED');
    }

    /** @type {{ sub?: string; type?: string; tokenVersion?: number }} */
    let payload;
    try {
      payload = await fastify.jwt.access.verify(token);
    } catch {
      throw new UnauthorizedError('Invalid or expired session', 'INVALID_TOKEN');
    }

    if (payload.type !== 'access' || !payload.sub || typeof payload.tokenVersion !== 'number') {
      throw new UnauthorizedError('Invalid token payload', 'INVALID_TOKEN');
    }

    const admin = await AdminUserModel.findById(payload.sub)
      .select('email tokenVersion')
      .lean();

    if (!admin || admin.tokenVersion !== payload.tokenVersion) {
      throw new UnauthorizedError('Session has been revoked', 'SESSION_REVOKED');
    }

    request.admin = {
      id: String(admin._id),
      email: admin.email,
      tokenVersion: admin.tokenVersion,
    };
  });

  /**
   * Enforces CSRF protection for state-changing cookie-authenticated requests
   * via custom header check (`X-Requested-With: XMLHttpRequest`).
   * @param {import('fastify').FastifyRequest} request
   * @returns {Promise<void>}
   */
  fastify.decorate('verifyCsrf', async function verifyCsrf(request) {
    const method = request.method.toUpperCase();
    if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') {
      return;
    }

    const csrfHeader = request.headers[CSRF_HEADER_NAME];
    if (csrfHeader !== CSRF_HEADER_VALUE) {
      throw new ForbiddenError('Missing or invalid CSRF header', 'CSRF_VALIDATION_FAILED');
    }
  });
}

export default fp(authPlugin, { name: 'auth-plugin' });
