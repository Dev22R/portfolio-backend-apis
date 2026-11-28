import fp from 'fastify-plugin';
import { cert, getApps, initializeApp } from 'firebase-admin/app';
import { getMessaging } from 'firebase-admin/messaging';

/**
 * Resolves Firebase service account credentials from environment variables.
 * Supports single-line JSON, base64-encoded JSON, or separate PROJECT_ID/CLIENT_EMAIL/PRIVATE_KEY.
 * @param {import('../config/env.js').Env} env
 * @returns {{ projectId: string, clientEmail: string, privateKey: string } | null}
 */
function resolveFirebaseCredentials(env) {
  if (env.FIREBASE_SERVICE_ACCOUNT_JSON) {
    const raw = env.FIREBASE_SERVICE_ACCOUNT_JSON.trim();
    const jsonString = raw.startsWith('{')
      ? raw
      : Buffer.from(raw, 'base64').toString('utf8');
    const parsed = JSON.parse(jsonString);
    if (!parsed.project_id || !parsed.client_email || !parsed.private_key) {
      throw new Error('FIREBASE_SERVICE_ACCOUNT_JSON is missing required service account fields');
    }
    return {
      projectId: parsed.project_id,
      clientEmail: parsed.client_email,
      privateKey: String(parsed.private_key).replace(/\\n/g, '\n'),
    };
  }

  if (env.FIREBASE_PROJECT_ID && env.FIREBASE_CLIENT_EMAIL && env.FIREBASE_PRIVATE_KEY) {
    return {
      projectId: env.FIREBASE_PROJECT_ID,
      clientEmail: env.FIREBASE_CLIENT_EMAIL,
      privateKey: env.FIREBASE_PRIVATE_KEY.replace(/\\n/g, '\n'),
    };
  }

  return null;
}

/**
 * Initializes Firebase Admin SDK Messaging once and decorates `fastify.firebaseMessaging`.
 * If `PUSH_ENABLED` is false or credentials are absent, decorates `null` so the app starts cleanly.
 * @param {import('fastify').FastifyInstance} fastify
 * @param {{ env: import('../config/env.js').Env, firebaseMessaging?: any }} opts
 * @returns {Promise<void>}
 */
async function firebasePlugin(fastify, { env, firebaseMessaging }) {
  if (firebaseMessaging) {
    fastify.decorate('firebaseMessaging', firebaseMessaging);
    return;
  }

  if (!env.PUSH_ENABLED) {
    fastify.log.info('Push notifications disabled (PUSH_ENABLED=false)');
    fastify.decorate('firebaseMessaging', null);
    return;
  }

  try {
    const credentials = resolveFirebaseCredentials(env);
    if (!credentials) {
      fastify.log.warn(
        'Push notifications disabled: PUSH_ENABLED=true but Firebase credentials are missing',
      );
      fastify.decorate('firebaseMessaging', null);
      return;
    }

    const app =
      getApps().length > 0
        ? getApps()[0]
        : initializeApp({
            credential: cert(credentials),
          });

    fastify.decorate('firebaseMessaging', getMessaging(app));
    fastify.log.info('Firebase Admin Messaging initialized');
  } catch (err) {
    fastify.log.error(
      { message: err instanceof Error ? err.message : 'Unknown error' },
      'Failed to initialize Firebase Admin SDK; push notifications disabled',
    );
    fastify.decorate('firebaseMessaging', null);
  }
}

export default fp(firebasePlugin, { name: 'firebase-plugin' });
