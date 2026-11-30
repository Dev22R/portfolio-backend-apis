import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import { vi } from 'vitest';
import { buildApp } from '../src/app.js';
import { loadEnv, resetEnvCache } from '../src/config/env.js';
import { AdminUserModel } from '../src/modules/auth/auth.model.js';
import { hashPassword } from '../src/utils/hash.js';

export const TEST_ADMIN_EMAIL = 'admin@portfolio.test';
export const TEST_ADMIN_PASSWORD = 'SuperSecureTestPassword123!';

/**
 * Builds a valid test environment object.
 * @param {string} mongoUri
 * @param {Record<string, string>} [overrides]
 * @returns {import('../src/config/env.js').Env}
 */
export function createTestEnv(mongoUri, overrides = {}) {
  resetEnvCache();
  return loadEnv({
    NODE_ENV: 'test',
    PORT: '4000',
    HOST: '127.0.0.1',
    SITE_URL: 'http://localhost:3000',
    TRUST_PROXY: '1',
    MONGODB_URI: mongoUri,
    CONTACT_MESSAGE_TTL_DAYS: '0',
    CORS_ORIGINS: 'http://localhost:3000',
    JWT_ACCESS_SECRET: 'test-access-secret-key-with-at-least-32-characters-12345',
    JWT_REFRESH_SECRET: 'test-refresh-secret-key-with-at-least-32-characters-67890',
    COOKIE_SECRET: 'test-cookie-secret-key-with-at-least-32-characters-abcde',
    IP_HASH_SALT: 'test-ip-hash-salt-value-with-at-least-32-characters-fghij',
    COOKIE_DOMAIN: '',
    COOKIE_SAME_SITE: 'lax',
    SMTP_HOST: 'smtp.example.com',
    SMTP_PORT: '587',
    SMTP_SECURE: 'false',
    SMTP_USER: 'mailer@example.com',
    SMTP_PASS: 'app-password',
    MAIL_FROM: 'Devendra Mukati <mailer@example.com>',
    AUTO_REPLY_ENABLED: 'true',
    OTP_SECRET: 'test-otp-hmac-secret-key-at-least-32-characters-long-123',
    OTP_EXPIRY_MINUTES: '10',
    ADMIN_EMAIL: TEST_ADMIN_EMAIL,
    BREVO_WEBHOOK_SECRET: 'test-brevo-webhook-secret-key-at-least-32-characters-xyz',
    EMAIL_LOG_RETENTION_DAYS: '90',
    RATE_LIMIT_GLOBAL_MAX: '200',
    RATE_LIMIT_GLOBAL_WINDOW_MS: '900000',
    RATE_LIMIT_CONTACT_MAX: '5',
    RATE_LIMIT_CONTACT_WINDOW_MS: '3600000',
    RATE_LIMIT_LOGIN_MAX: '5',
    RATE_LIMIT_LOGIN_WINDOW_MS: '900000',
    RATE_LIMIT_STATUS_MAX: '300',
    RATE_LIMIT_STATUS_WINDOW_MS: '900000',
    PUSH_ENABLED: 'true',
    FIREBASE_PROJECT_ID: 'test-portfolio-project',
    FIREBASE_CLIENT_EMAIL: 'firebase-adminsdk@test-portfolio-project.iam.gserviceaccount.com',
    FIREBASE_PRIVATE_KEY: 'test-only-private-key-placeholder',
    ADMIN_PANEL_URL: 'http://localhost:5173',
    PUSH_COLLAPSE_SECONDS: '0',
    PUSH_INCLUDE_PREVIEW: 'true',
    ...overrides,
  });
}

/**
 * Creates a mocked Mailer using Vitest spies.
 * @returns {{ sendMail: ReturnType<typeof vi.fn>, verify: ReturnType<typeof vi.fn> }}
 */
export function createMockMailer() {
  return {
    isEnabled: vi.fn().mockReturnValue(true),
    sendMail: vi.fn().mockResolvedValue(undefined),
    verify: vi.fn().mockResolvedValue(true),
  };
}

/**
 * Creates a mocked Firebase Admin Messaging instance using Vitest spies.
 * @returns {{ sendEachForMulticast: ReturnType<typeof vi.fn> }}
 */
export function createMockFirebaseMessaging() {
  return {
    sendEachForMulticast: vi.fn().mockImplementation(async ({ tokens }) => ({
      successCount: tokens.length,
      failureCount: 0,
      responses: tokens.map(() => ({ success: true, messageId: 'mock-msg-id' })),
    })),
  };
}

/**
 * Starts an in-memory MongoDB instance and builds a Fastify test app.
 * @param {Record<string, string>} [envOverrides]
 * @returns {Promise<{
 *   app: import('fastify').FastifyInstance,
 *   env: import('../src/config/env.js').Env,
 *   mailer: ReturnType<typeof createMockMailer>,
 *   firebaseMessaging: ReturnType<typeof createMockFirebaseMessaging>,
 *   mongod: MongoMemoryServer,
 *   cleanup: () => Promise<void>
 * }>}
 */
export async function setupTestContext(envOverrides = {}) {
  const mongod = await MongoMemoryServer.create({
    instance: { launchTimeout: 30000 },
  });
  const mongoUri = mongod.getUri();
  const env = createTestEnv(mongoUri, envOverrides);
  const mailer = createMockMailer();
  const firebaseMessaging = createMockFirebaseMessaging();
  const app = await buildApp({ env, mailer, firebaseMessaging });

  return {
    app,
    env,
    mailer,
    firebaseMessaging,
    mongod,
    async cleanup() {
      await app.close();
      if (mongoose.connection.readyState !== 0) {
        await mongoose.disconnect();
      }
      await mongod.stop();
    },
  };
}

/**
 * Seeds a test admin user directly in MongoDB.
 * @param {string} [email]
 * @param {string} [password]
 * @returns {Promise<void>}
 */
export async function seedTestAdmin(email = TEST_ADMIN_EMAIL, password = TEST_ADMIN_PASSWORD) {
  const passwordHash = await hashPassword(password);
  await AdminUserModel.findOneAndUpdate(
    { email },
    {
      $set: {
        email,
        passwordHash,
        failedLoginAttempts: 0,
        lockUntil: null,
        tokenVersion: 0,
        refreshTokens: [],
      },
    },
    { upsert: true, returnDocument: 'after' },
  );
}

/**
 * Extracts `Set-Cookie` headers as a single `Cookie` header string for `app.inject`.
 * @param {import('light-my-request').Response} response
 * @returns {string}
 */
export function extractCookieHeader(response) {
  const raw = response.headers['set-cookie'];
  if (!raw) return '';
  const list = Array.isArray(raw) ? raw : [raw];
  return list.map((c) => c.split(';')[0]).join('; ');
}
