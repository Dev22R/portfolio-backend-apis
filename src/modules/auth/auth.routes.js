import { createAuthControllers } from './auth.controller.js';
import {
  basicSuccessResponseSchema,
  forgotPasswordBodySchema,
  loginBodySchema,
  loginResponseSchema,
  meResponseSchema,
  resetPasswordBodySchema,
} from './auth.schema.js';

/**
 * Registers authentication routes under `/api/v1/auth`.
 * @param {import('fastify').FastifyInstance} fastify
 * @param {{ env: import('../../config/env.js').Env, mailer: import('../../utils/mailer.js').Mailer }} opts
 * @returns {Promise<void>}
 */
export async function authRoutes(fastify, { env, mailer }) {
  const {
    loginController,
    refreshController,
    logoutController,
    meController,
    forgotPasswordController,
    resetPasswordController,
  } = createAuthControllers({ fastify, env, mailer });

  fastify.post(
    '/auth/login',
    {
      config: {
        rateLimit: {
          max: env.RATE_LIMIT_LOGIN_MAX,
          timeWindow: env.RATE_LIMIT_LOGIN_WINDOW_MS,
          keyGenerator(request) {
            const body = /** @type {{ email?: unknown } | undefined} */ (request.body);
            const emailPart =
              body && typeof body.email === 'string' ? body.email.trim().toLowerCase() : 'anon';
            return `${request.ip}:${emailPart}`;
          },
        },
      },
      schema: {
        tags: ['Auth'],
        summary: 'Admin login (sets httpOnly auth cookies)',
        body: loginBodySchema,
        response: {
          200: loginResponseSchema,
        },
      },
    },
    loginController,
  );

  fastify.post(
    '/auth/refresh',
    {
      preHandler: [fastify.verifyCsrf],
      schema: {
        tags: ['Auth'],
        summary: 'Rotate refresh token and issue fresh session cookies',
        response: {
          200: basicSuccessResponseSchema,
        },
      },
    },
    refreshController,
  );

  fastify.post(
    '/auth/logout',
    {
      preHandler: [fastify.verifyAdmin, fastify.verifyCsrf],
      schema: {
        tags: ['Auth'],
        summary: 'Logout admin and revoke session cookies',
        response: {
          200: basicSuccessResponseSchema,
        },
      },
    },
    logoutController,
  );

  fastify.get(
    '/auth/me',
    {
      preHandler: [fastify.verifyAdmin],
      schema: {
        tags: ['Auth'],
        summary: 'Get currently authenticated admin profile',
        response: {
          200: meResponseSchema,
        },
      },
    },
    meController,
  );

  fastify.post(
    '/auth/forgot-password',
    {
      config: {
        rateLimit: {
          max: 3,
          timeWindow: 15 * 60 * 1000,
          keyGenerator(request) {
            const body = /** @type {{ email?: unknown } | undefined} */ (request.body);
            const emailPart =
              body && typeof body.email === 'string' ? body.email.trim().toLowerCase() : 'anon';
            return `${request.ip}:${emailPart}`;
          },
        },
      },
      schema: {
        tags: ['Auth'],
        summary: 'Request a 6-digit admin password reset OTP via email',
        body: forgotPasswordBodySchema,
        response: {
          200: basicSuccessResponseSchema,
        },
      },
    },
    forgotPasswordController,
  );

  fastify.post(
    '/auth/reset-password',
    {
      config: {
        rateLimit: {
          max: 5,
          timeWindow: 15 * 60 * 1000,
        },
      },
      schema: {
        tags: ['Auth'],
        summary: 'Verify 6-digit OTP and reset admin password',
        body: resetPasswordBodySchema,
        response: {
          200: basicSuccessResponseSchema,
        },
      },
    },
    resetPasswordController,
  );
}
