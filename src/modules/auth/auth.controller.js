import { REFRESH_TOKEN_COOKIE_NAME } from '../../config/constants.js';
import {
  clearAuthCookies,
  loginAdmin,
  logoutAdmin,
  requestAdminPasswordReset,
  resetAdminPasswordWithOtp,
  rotateRefreshToken,
  setAuthCookies,
} from './auth.service.js';

/**
 * Creates auth controllers bound to the Fastify instance, env, and mailer.
 * @param {{ fastify: import('fastify').FastifyInstance, env: import('../../config/env.js').Env, mailer: import('../../utils/mailer.js').Mailer }} deps
 * @returns {Record<string, (request: import('fastify').FastifyRequest, reply: import('fastify').FastifyReply) => Promise<void>>}
 */
export function createAuthControllers({ fastify, env, mailer }) {
  return {
    async loginController(request, reply) {
      const body = /** @type {{ email: string, password: string }} */ (request.body);
      const { admin, accessToken, refreshToken } = await loginAdmin({
        fastify,
        email: body.email,
        password: body.password,
        ip: request.ip,
        logger: request.log,
      });

      setAuthCookies(reply, env, accessToken, refreshToken);
      return reply.status(200).send({
        success: true,
        admin,
      });
    },

    async refreshController(request, reply) {
      const rawRefreshToken = request.cookies[REFRESH_TOKEN_COOKIE_NAME];
      try {
        const { accessToken, refreshToken } = await rotateRefreshToken({
          fastify,
          rawRefreshToken,
          logger: request.log,
        });
        setAuthCookies(reply, env, accessToken, refreshToken);
        return reply.status(200).send({
          success: true,
          message: 'Session refreshed',
        });
      } catch (err) {
        clearAuthCookies(reply, env);
        throw err;
      }
    },

    async logoutController(request, reply) {
      const rawRefreshToken = request.cookies[REFRESH_TOKEN_COOKIE_NAME];
      await logoutAdmin({
        adminId: request.admin.id,
        rawRefreshToken,
      });

      clearAuthCookies(reply, env);
      return reply.status(200).send({
        success: true,
        message: 'Logged out successfully',
      });
    },

    async meController(request, reply) {
      return reply.status(200).send({
        admin: {
          id: request.admin.id,
          email: request.admin.email,
        },
      });
    },

    async forgotPasswordController(request, reply) {
      const body = /** @type {{ email: string }} */ (request.body);
      const result = await requestAdminPasswordReset({
        email: body.email,
        env,
        mailer,
        logger: request.log,
      });
      return reply.status(200).send(result);
    },

    async resetPasswordController(request, reply) {
      const body = /** @type {{ email: string, otp: string, newPassword: string }} */ (
        request.body
      );
      const result = await resetAdminPasswordWithOtp({
        email: body.email,
        otp: body.otp,
        newPassword: body.newPassword,
        env,
      });
      clearAuthCookies(reply, env);
      return reply.status(200).send(result);
    },
  };
}
