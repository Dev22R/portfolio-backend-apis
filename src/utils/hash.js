import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import argon2 from 'argon2';

const ARGON2_OPTIONS = {
  type: argon2.argon2id,
  memoryCost: 65536, // 64 MiB
  timeCost: 3,
  parallelism: 1,
};

// Pre-computed dummy argon2id hash used to equalize timing when user does not exist
const DUMMY_PASSWORD_HASH =
  '$argon2id$v=19$m=65536,t=3,p=1$c29tZXNhbHR2YWx1ZTEyMzQ$8jL5n2b3J4M8f3d2K9L1q0P6r7S9t0U1v2W3x4Y5z6A';

/**
 * Hashes a plaintext password using Argon2id.
 * @param {string} plain - Plaintext password.
 * @returns {Promise<string>} Argon2id password hash.
 */
export async function hashPassword(plain) {
  return argon2.hash(plain, ARGON2_OPTIONS);
}

/**
 * Verifies a plaintext password against a stored Argon2id hash in constant time.
 * Always executes Argon2 verification (using a dummy hash if missing) to prevent user enumeration.
 * @param {string | null | undefined} hash - Stored Argon2id hash.
 * @param {string} plain - Plaintext password candidate.
 * @returns {Promise<boolean>} True if password matches, false otherwise.
 */
export async function verifyPassword(hash, plain) {
  const targetHash = hash && hash.length > 0 ? hash : DUMMY_PASSWORD_HASH;
  try {
    const valid = await argon2.verify(targetHash, plain);
    return Boolean(hash) && valid;
  } catch {
    return false;
  }
}

/**
 * Computes a SHA-256 hex digest for tokens.
 * @param {string} token - Raw token string.
 * @returns {string} Hexadecimal SHA-256 digest.
 */
export function hashToken(token) {
  return createHash('sha256').update(token).digest('hex');
}

/**
 * Computes an HMAC-SHA256 hex digest using a secret key (used for OTP hashing).
 * @param {string} value - Plaintext value (e.g., 6-digit OTP).
 * @param {string} secret - Secret HMAC key (OTP_SECRET).
 * @returns {string} Hexadecimal HMAC-SHA256 digest.
 */
export function hmacSha256(value, secret) {
  return createHmac('sha256', secret).update(value).digest('hex');
}

/**
 * Computes a salted SHA-256 hash of a client IP address.
 * @param {string} ip - Client IP address.
 * @param {string} salt - Secret salt from environment.
 * @returns {string} Hexadecimal SHA-256 digest.
 */
export function hashIp(ip, salt) {
  return createHash('sha256').update(`${salt}:${ip}`).digest('hex');
}

/**
 * Compares two strings in constant time.
 * @param {string} a - First string.
 * @param {string} b - Second string.
 * @returns {boolean} True if equal, false otherwise.
 */
export function constantTimeEquals(a, b) {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) {
    return false;
  }
  return timingSafeEqual(bufA, bufB);
}
