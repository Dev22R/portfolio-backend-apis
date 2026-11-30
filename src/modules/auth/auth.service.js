import { randomInt, randomUUID } from 'node:crypto';
import {
  ACCOUNT_LOCK_DURATION_MS,
  ACCESS_TOKEN_COOKIE_NAME,
  MAX_ACTIVE_REFRESH_TOKENS,
  MAX_FAILED_LOGIN_ATTEMPTS,
  REFRESH_TOKEN_COOKIE_NAME,
  REFRESH_TOKEN_TTL_SECONDS,
} from '../../config/constants.js';
import { AppError, BadRequestError, UnauthorizedError } from '../../utils/errors.js';
import {
  constantTimeEquals,
  hashPassword,
  hashToken,
  hmacSha256,
  verifyPassword,
} from '../../utils/hash.js';
import { AdminUserModel } from './auth.model.js';

/**
 * Builds cookie options for auth tokens.
 * @param {import('../../config/env.js').Env} env
 * @param {number} maxAgeSeconds
 * @returns {import('@fastify/cookie').CookieSerializeOptions}
 */
export function buildAuthCookieOptions(env, maxAgeSeconds) {
  const isSecure = env.NODE_ENV === 'production' || env.COOKIE_SAME_SITE === 'none';
  return {
    httpOnly: true,
    secure: isSecure,
    sameSite: env.COOKIE_SAME_SITE,
    path: '/',
    maxAge: maxAgeSeconds,
    ...(env.COOKIE_DOMAIN ? { domain: env.COOKIE_DOMAIN } : {}),
  };
}

/**
 * Sets access and refresh token cookies on the reply.
 * @param {import('fastify').FastifyReply} reply
 * @param {import('../../config/env.js').Env} env
 * @param {string} accessToken
 * @param {string} refreshToken
 * @returns {void}
 */
export function setAuthCookies(reply, env, accessToken, refreshToken) {
  reply.setCookie(
    ACCESS_TOKEN_COOKIE_NAME,
    accessToken,
    buildAuthCookieOptions(env, env.JWT_ACCESS_TTL_SECONDS),
  );
  reply.setCookie(
    REFRESH_TOKEN_COOKIE_NAME,
    refreshToken,
    buildAuthCookieOptions(env, env.JWT_REFRESH_TTL_SECONDS),
  );
}

/**
 * Clears access and refresh token cookies on the reply.
 * @param {import('fastify').FastifyReply} reply
 * @param {import('../../config/env.js').Env} env
 * @returns {void}
 */
export function clearAuthCookies(reply, env) {
  const baseOpts = buildAuthCookieOptions(env, 0);
  reply.clearCookie(ACCESS_TOKEN_COOKIE_NAME, baseOpts);
  reply.clearCookie(REFRESH_TOKEN_COOKIE_NAME, baseOpts);
}

/**
 * Signs a pair of access and refresh JWTs for an admin user.
 * @param {import('fastify').FastifyInstance} fastify
 * @param {{ id: string, tokenVersion: number }} admin
 * @returns {{ accessToken: string, refreshToken: string }}
 */
function signTokenPair(fastify, admin) {
  const accessToken = fastify.jwt.access.sign({
    sub: admin.id,
    type: 'access',
    tokenVersion: admin.tokenVersion,
    jti: randomUUID(),
  });

  const refreshToken = fastify.jwt.refresh.sign({
    sub: admin.id,
    type: 'refresh',
    tokenVersion: admin.tokenVersion,
    jti: randomUUID(),
  });

  return { accessToken, refreshToken };
}

/**
 * Authenticates an admin user with constant-time password verification and account lockout.
 * @param {{
 *   fastify: import('fastify').FastifyInstance,
 *   email: string,
 *   password: string,
 *   ip: string,
 *   logger: import('fastify').FastifyBaseLogger
 * }} params
 * @returns {Promise<{ admin: { id: string, email: string }, accessToken: string, refreshToken: string }>}
 * @throws {UnauthorizedError} On invalid credentials or locked account.
 */
export async function loginAdmin({ fastify, email, password, ip, logger }) {
  const normalizedEmail = email.trim().toLowerCase();
  const admin = await AdminUserModel.findOne({ email: normalizedEmail });

  const now = new Date();
  if (admin?.lockUntil && admin.lockUntil > now) {
    // Still run constant-time verification so timing doesn't leak lock state
    await verifyPassword(null, password);
    logger.warn({ ip, reason: 'account_locked' }, 'Failed admin login attempt');
    throw new UnauthorizedError('Invalid credentials', 'INVALID_CREDENTIALS');
  }

  const passwordValid = await verifyPassword(admin?.passwordHash, password);

  if (!admin || !passwordValid) {
    if (admin) {
      const nextAttempts = admin.failedLoginAttempts + 1;
      const shouldLock = nextAttempts >= MAX_FAILED_LOGIN_ATTEMPTS;
      admin.failedLoginAttempts = nextAttempts;
      admin.lockUntil = shouldLock ? new Date(Date.now() + ACCOUNT_LOCK_DURATION_MS) : null;
      await admin.save();

      logger.warn(
        { ip, attempts: nextAttempts, locked: shouldLock },
        'Failed admin login attempt',
      );
    } else {
      logger.warn({ ip, reason: 'unknown_account' }, 'Failed admin login attempt');
    }

    throw new UnauthorizedError('Invalid credentials', 'INVALID_CREDENTIALS');
  }

  // Successful login: reset lockout counters and issue new tokens
  admin.failedLoginAttempts = 0;
  admin.lockUntil = null;

  const { accessToken, refreshToken } = signTokenPair(fastify, {
    id: String(admin._id),
    tokenVersion: admin.tokenVersion,
  });

  const activeTokens = admin.refreshTokens
    .filter((t) => t.expiresAt > now)
    .slice(-(MAX_ACTIVE_REFRESH_TOKENS - 1));

  activeTokens.push({
    hash: hashToken(refreshToken),
    expiresAt: new Date(Date.now() + REFRESH_TOKEN_TTL_SECONDS * 1000),
  });

  admin.refreshTokens = activeTokens;
  await admin.save();

  return {
    admin: {
      id: String(admin._id),
      email: admin.email,
    },
    accessToken,
    refreshToken,
  };
}

/**
 * Rotates a refresh token cookie and issues a fresh access + refresh token pair.
 * Detects refresh token reuse and revokes all sessions for the admin if detected.
 * @param {{
 *   fastify: import('fastify').FastifyInstance,
 *   rawRefreshToken: string | undefined,
 *   logger: import('fastify').FastifyBaseLogger
 * }} params
 * @returns {Promise<{ accessToken: string, refreshToken: string }>}
 * @throws {UnauthorizedError} When the refresh token is missing, invalid, expired, or revoked.
 */
export async function rotateRefreshToken({ fastify, rawRefreshToken, logger }) {
  if (!rawRefreshToken) {
    throw new UnauthorizedError('Refresh token missing', 'UNAUTHORIZED');
  }

  /** @type {{ sub?: string, type?: string, tokenVersion?: number }} */
  let payload;
  try {
    payload = await fastify.jwt.refresh.verify(rawRefreshToken);
  } catch {
    throw new UnauthorizedError('Invalid or expired refresh token', 'INVALID_REFRESH_TOKEN');
  }

  if (payload.type !== 'refresh' || !payload.sub || typeof payload.tokenVersion !== 'number') {
    throw new UnauthorizedError('Invalid refresh token payload', 'INVALID_REFRESH_TOKEN');
  }

  const admin = await AdminUserModel.findById(payload.sub);
  if (!admin || admin.tokenVersion !== payload.tokenVersion) {
    throw new UnauthorizedError('Session has been revoked', 'SESSION_REVOKED');
  }

  const now = new Date();
  const incomingHash = hashToken(rawRefreshToken);
  const matchingIndex = admin.refreshTokens.findIndex(
    (t) => t.hash === incomingHash && t.expiresAt > now,
  );

  if (matchingIndex === -1) {
    // Possible refresh token reuse: revoke all active sessions
    admin.refreshTokens = [];
    admin.tokenVersion += 1;
    await admin.save();
    logger.warn({ adminId: String(admin._id) }, 'Refresh token reuse detected; sessions revoked');
    throw new UnauthorizedError('Session has been revoked', 'SESSION_REVOKED');
  }

  const { accessToken, refreshToken } = signTokenPair(fastify, {
    id: String(admin._id),
    tokenVersion: admin.tokenVersion,
  });

  const remaining = admin.refreshTokens
    .filter((t, idx) => idx !== matchingIndex && t.expiresAt > now)
    .slice(-(MAX_ACTIVE_REFRESH_TOKENS - 1));

  remaining.push({
    hash: hashToken(refreshToken),
    expiresAt: new Date(Date.now() + REFRESH_TOKEN_TTL_SECONDS * 1000),
  });

  admin.refreshTokens = remaining;
  await admin.save();

  return { accessToken, refreshToken };
}

/**
 * Logs out an admin by revoking the current refresh token and incrementing tokenVersion
 * so the active access token is immediately invalidated.
 * @param {{ adminId: string, rawRefreshToken?: string }} params
 * @returns {Promise<void>}
 */
export async function logoutAdmin({ adminId, rawRefreshToken }) {
  const tokenHash = rawRefreshToken ? hashToken(rawRefreshToken) : null;

  await AdminUserModel.updateOne(
    { _id: adminId },
    {
      $inc: { tokenVersion: 1 },
      ...(tokenHash ? { $pull: { refreshTokens: { hash: tokenHash } } } : {}),
    },
  );
}

const OTP_RESEND_COOLDOWN_MS = 60_000;
const MAX_OTP_ATTEMPTS = 5;
const GENERIC_FORGOT_PASSWORD_MESSAGE = 'If this email is registered, an OTP has been sent.';
const GENERIC_OTP_ERROR_MESSAGE = 'Invalid or expired code.';

/**
 * Initiates admin password reset by generating a 6-digit HMAC-hashed OTP and emailing it.
 * Always returns the same generic message to prevent user enumeration.
 * @param {{
 *   email: string,
 *   env: import('../../config/env.js').Env,
 *   mailer: import('../../utils/mailer.js').Mailer,
 *   logger: import('fastify').FastifyBaseLogger
 * }} params
 * @returns {Promise<{ success: true, message: string }>}
 */
export async function requestAdminPasswordReset({ email, env, mailer, logger }) {
  if (!mailer.isEnabled()) {
    throw new AppError(
      503,
      'EMAIL_SERVICE_UNAVAILABLE',
      'Email service is not configured for password reset',
    );
  }

  const normalizedEmail = email.trim().toLowerCase();
  const admin = await AdminUserModel.findOne({ email: normalizedEmail });

  if (!admin) {
    // Equalize timing for unknown emails
    hmacSha256('000000', env.OTP_SECRET);
    await new Promise((resolve) => setTimeout(resolve, 40));
    return { success: true, message: GENERIC_FORGOT_PASSWORD_MESSAGE };
  }

  const now = new Date();
  if (admin.resetOtpSentAt && now.getTime() - admin.resetOtpSentAt.getTime() < OTP_RESEND_COOLDOWN_MS) {
    return { success: true, message: GENERIC_FORGOT_PASSWORD_MESSAGE };
  }

  const otp = String(randomInt(100_000, 1_000_000));
  const otpHash = hmacSha256(otp, env.OTP_SECRET);
  const expiresAt = new Date(now.getTime() + env.OTP_EXPIRY_MINUTES * 60_000);

  admin.resetOtpHash = otpHash;
  admin.resetOtpExpires = expiresAt;
  admin.resetOtpAttempts = 0;
  admin.resetOtpSentAt = now;
  await admin.save();

  const text = [
    'Admin Password Reset Code',
    '',
    `Your 6-digit verification code is: ${otp}`,
    `This code expires in ${env.OTP_EXPIRY_MINUTES} minutes.`,
    '',
    'If you did not request this, ignore this email.',
  ].join('\n');

  const html = `<!DOCTYPE html>
<html lang="en">
<head><meta charset="UTF-8" /><title>Admin Password Reset</title></head>
<body style="margin:0;padding:24px;background:#f4f6f8;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#111827;">
  <div style="max-width:480px;margin:0 auto;background:#ffffff;border:1px solid #e5e7eb;border-radius:8px;padding:24px;">
    <h2 style="margin:0 0 12px;font-size:18px;">Admin Password Reset</h2>
    <p style="margin:0 0 16px;font-size:14px;color:#374151;">Use the following 6-digit code to reset your admin password:</p>
    <div style="font-size:28px;font-weight:700;letter-spacing:6px;background:#f3f4f6;padding:12px 16px;border-radius:6px;text-align:center;margin-bottom:16px;">
      ${otp}
    </div>
    <p style="margin:0 0 12px;font-size:13px;color:#4b5563;">This code expires in ${env.OTP_EXPIRY_MINUTES} minutes.</p>
    <p style="margin:0;font-size:12px;color:#6b7280;">If you did not request this, ignore this email.</p>
  </div>
</body>
</html>`;

  try {
    // Always send to the DB-stored admin email, never from request
    await mailer.sendMail({
      to: admin.email,
      subject: 'Admin Password Reset Code',
      text,
      html,
      type: 'admin_otp',
    });
  } catch (err) {
    logger.error({ err }, 'Failed to send admin password reset OTP email');
    throw new AppError(
      503,
      'EMAIL_DELIVERY_FAILED',
      'Unable to send password reset code right now',
    );
  }

  return { success: true, message: GENERIC_FORGOT_PASSWORD_MESSAGE };
}

/**
 * Verifies the 6-digit OTP in constant time and resets the admin password,
 * revoking all active sessions and clearing lockout counters.
 * @param {{
 *   email: string,
 *   otp: string,
 *   newPassword: string,
 *   env: import('../../config/env.js').Env
 * }} params
 * @returns {Promise<{ success: true, message: string }>}
 * @throws {BadRequestError} On any invalid, expired, or exhausted OTP.
 */
export async function resetAdminPasswordWithOtp({ email, otp, newPassword, env }) {
  const normalizedEmail = email.trim().toLowerCase();
  const admin = await AdminUserModel.findOne({ email: normalizedEmail });

  const now = new Date();
  if (!admin || !admin.resetOtpHash || !admin.resetOtpExpires || admin.resetOtpExpires <= now) {
    constantTimeEquals(hmacSha256(otp, env.OTP_SECRET), hmacSha256('000000', env.OTP_SECRET));
    throw new BadRequestError(GENERIC_OTP_ERROR_MESSAGE, 'INVALID_OTP');
  }

  if (admin.resetOtpAttempts >= MAX_OTP_ATTEMPTS) {
    admin.resetOtpHash = null;
    admin.resetOtpExpires = null;
    admin.resetOtpAttempts = 0;
    await admin.save();
    throw new BadRequestError(GENERIC_OTP_ERROR_MESSAGE, 'INVALID_OTP');
  }

  const candidateHash = hmacSha256(otp, env.OTP_SECRET);
  const matches = constantTimeEquals(admin.resetOtpHash, candidateHash);

  if (!matches) {
    admin.resetOtpAttempts += 1;
    if (admin.resetOtpAttempts >= MAX_OTP_ATTEMPTS) {
      admin.resetOtpHash = null;
      admin.resetOtpExpires = null;
    }
    await admin.save();
    throw new BadRequestError(GENERIC_OTP_ERROR_MESSAGE, 'INVALID_OTP');
  }

  admin.passwordHash = await hashPassword(newPassword);
  admin.resetOtpHash = null;
  admin.resetOtpExpires = null;
  admin.resetOtpAttempts = 0;
  admin.resetOtpSentAt = null;
  admin.tokenVersion += 1;
  admin.refreshTokens = [];
  admin.failedLoginAttempts = 0;
  admin.lockUntil = null;
  await admin.save();

  return { success: true, message: 'Password reset successfully.' };
}
