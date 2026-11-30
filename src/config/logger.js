/**
 * Builds Fastify Pino logger options with sensitive-field redaction.
 * @param {import('./env.js').Env} env - Validated environment configuration.
 * @returns {import('fastify').FastifyServerOptions['logger']} Logger config or false in test mode.
 */
export function buildLoggerOptions(env) {
  if (env.NODE_ENV === 'test') {
    return false;
  }

  return {
    level: env.effectiveLogLevel,
    redact: {
      paths: [
        'req.headers.authorization',
        'req.headers.cookie',
        'req.headers["x-forwarded-for"]',
        'req.headers["x-real-ip"]',
        'res.headers["set-cookie"]',
        'req.body.password',
        'req.body.newPassword',
        'req.body.email',
        'req.body.otp',
        'req.body.token',
        'req.body.message',
        'req.ip',
        '*.ip',
        '*.remoteAddress',
        '*.password',
        '*.passwordHash',
        '*.otp',
        '*.resetOtpHash',
        '*.smtpPass',
        '*.pass',
        '*.apiKey',
        '*.brevoApiKey',
        '*.token',
        '*.fcmToken',
        '*.refreshToken',
        '*.accessToken',
        '*.cookie',
        '*.privateKey',
        '*.serviceAccount',
        '*.message',
      ],
      censor: '[REDACTED]',
    },
    ...(env.NODE_ENV === 'development'
      ? {
          serializers: {
            req(request) {
              return {
                method: request.method,
                url: request.url,
                hostname: request.hostname,
              };
            },
          },
        }
      : {}),
  };
}
