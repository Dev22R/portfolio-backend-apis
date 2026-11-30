import { randomBytes } from 'node:crypto';

/**
 * Generates fresh 48-byte base64 secrets for .env setup.
 */
function generateSecrets() {
  const keys = [
    'JWT_ACCESS_SECRET',
    'JWT_REFRESH_SECRET',
    'COOKIE_SECRET',
    'IP_HASH_SALT',
    'OTP_SECRET',
    'BREVO_WEBHOOK_SECRET',
  ];

  console.log('WARNING: Copy these values into your .env ONCE and NEVER commit them to git.\n');
  for (const key of keys) {
    const value = randomBytes(48).toString('base64');
    console.log(`${key}=${value}`);
  }
}

generateSecrets();
