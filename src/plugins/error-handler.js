import fp from 'fastify-plugin';
import { hasZodFastifySchemaValidationErrors } from 'fastify-type-provider-zod';
import { AppError } from '../utils/errors.js';

/**
 * Registers centralized error and 404 handlers with consistent JSON output.
 * @param {import('fastify').FastifyInstance} fastify
 * @param {{ env: import('../config/env.js').Env }} opts
 * @returns {Promise<void>}
 */
async function errorHandlerPlugin(fastify, { env }) {
  const isProd = env.NODE_ENV === 'production';

  fastify.setNotFoundHandler((request, reply) => {
    return reply.status(404).send({
      success: false,
      error: {
        code: 'NOT_FOUND',
        message: 'Route not found',
        requestId: request.id,
      },
    });
  });

  fastify.setErrorHandler((error, request, reply) => {
    const requestId = request.id;

    // Preserve request ID header on error responses
    reply.header('x-request-id', requestId);

    if (hasZodFastifySchemaValidationErrors(error)) {
      const firstIssue = error.validation[0];
      const message = firstIssue?.message ?? 'Validation failed';
      return reply.status(400).send({
        success: false,
        error: {
          code: 'VALIDATION_ERROR',
          message,
          requestId,
        },
      });
    }

    if (error instanceof AppError) {
      return reply.status(error.statusCode).send({
        success: false,
        error: {
          code: error.code,
          message: error.message,
          requestId,
        },
      });
    }

    const statusCode =
      typeof error.statusCode === 'number' && error.statusCode >= 400 ? error.statusCode : 500;

    if (statusCode === 429) {
      return reply.status(429).send({
        success: false,
        error: {
          code: 'RATE_LIMIT_EXCEEDED',
          message: error.message || 'Too many requests',
          requestId,
        },
      });
    }

    if (statusCode === 413) {
      return reply.status(413).send({
        success: false,
        error: {
          code: 'PAYLOAD_TOO_LARGE',
          message: 'Request body exceeds the maximum allowed size',
          requestId,
        },
      });
    }

    if (statusCode >= 500) {
      request.log.error({ err: error, requestId }, 'Unhandled server error');
      return reply.status(500).send({
        success: false,
        error: {
          code: 'INTERNAL_SERVER_ERROR',
          message: isProd ? 'An unexpected error occurred' : error.message || 'Internal Server Error',
          requestId,
        },
      });
    }

    return reply.status(statusCode).send({
      success: false,
      error: {
        code: error.code ?? 'REQUEST_ERROR',
        message: error.message || 'Request failed',
        requestId,
      },
    });
  });
}

export default fp(errorHandlerPlugin, { name: 'error-handler-plugin' });
