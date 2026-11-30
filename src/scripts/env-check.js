import { loadEnv } from '../config/env.js';

/**
 * Validates current `.env` against the Zod schema without printing any secret values.
 */
function runEnvCheck() {
  try {
    const env = loadEnv();
    const checks = [
      ['NODE_ENV', 'PASS'],
      ['PORT', 'PASS'],
      ['MONGODB_URI', 'PASS'],
      ['CORS_ORIGINS', 'PASS'],
      ['JWT_ACCESS_SECRET', 'PASS (>= 32 chars)'],
      ['JWT_REFRESH_SECRET', 'PASS (>= 32 chars)'],
      ['COOKIE_SECRET', 'PASS (>= 32 chars)'],
      ['IP_HASH_SALT', 'PASS (>= 32 chars)'],
      ['OTP_SECRET', 'PASS (>= 32 chars)'],
      ['SMTP_* / MAIL_FROM', env.isMailConfigured ? 'PASS (configured)' : 'DISABLED (not configured)'],
      ['BREVO_WEBHOOK_SECRET', env.BREVO_WEBHOOK_SECRET ? 'PASS (>= 32 chars)' : 'DISABLED (webhook off)'],
      ['PUSH_ENABLED', env.PUSH_ENABLED ? 'ENABLED (credentials validated)' : 'DISABLED'],
    ];

    console.log('Environment validation PASSED:');
    for (const [name, status] of checks) {
      console.log(`  [OK] ${name}: ${status}`);
    }
    process.exit(0);
  } catch (err) {
    console.error('Environment validation FAILED:');
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  }
}

runEnvCheck();
