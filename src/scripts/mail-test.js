import { getEnv } from '../config/env.js';
import { createMailer } from '../utils/mailer.js';

/**
 * Verifies SMTP transporter connectivity and sends one test email to ADMIN_EMAIL.
 * Prints only pass/fail without leaking credentials or addresses.
 * @returns {Promise<void>}
 */
async function runMailTest() {
  const env = getEnv();
  const mailer = createMailer(env);

  if (!mailer.isEnabled()) {
    console.error('FAIL: SMTP is not configured in .env.');
    process.exit(1);
  }

  if (!env.ADMIN_EMAIL) {
    console.error('FAIL: ADMIN_EMAIL must be set in .env to run mail:test.');
    process.exit(1);
  }

  try {
    await mailer.verify();
    await mailer.sendMail({
      to: env.ADMIN_EMAIL,
      subject: 'SMTP Test - Portfolio Backend',
      text: 'Your SMTP configuration is working properly.',
      html: '<p>Your SMTP configuration is working properly.</p>',
      skipLog: true,
    });
    console.log('PASS: SMTP verified and test email sent.');
    process.exit(0);
  } catch (err) {
    console.error('FAIL:', err instanceof Error ? err.message : 'SMTP test failed');
    process.exit(1);
  }
}

runMailTest();
