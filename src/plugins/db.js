import fp from 'fastify-plugin';
import mongoose from 'mongoose';
import { configureAnalyticsTtlIndexes } from '../modules/analytics/analytics.model.js';
import { configureContactTtlIndex } from '../modules/contact/contact.model.js';
import { configureEmailLogTtlIndex } from '../modules/emails/emails.model.js';

/**
 * Connects to MongoDB with Mongoose and registers graceful disconnect on server close.
 * @param {import('fastify').FastifyInstance} fastify
 * @param {{ env: import('../config/env.js').Env }} opts
 * @returns {Promise<void>}
 */
async function dbPlugin(fastify, { env }) {
  mongoose.set('strictQuery', true);
  mongoose.set('sanitizeFilter', true);

  configureContactTtlIndex(env.CONTACT_MESSAGE_TTL_DAYS);
  configureAnalyticsTtlIndexes(env.RETENTION_DAYS);
  configureEmailLogTtlIndex(env.EMAIL_LOG_RETENTION_DAYS);

  if (mongoose.connection.readyState === 0) {
    await mongoose.connect(env.MONGODB_URI, {
      serverSelectionTimeoutMS: 10_000,
      socketTimeoutMS: 45_000,
      connectTimeoutMS: 10_000,
      maxPoolSize: 10,
      minPoolSize: 1,
      retryWrites: true,
    });
    fastify.log.info('Connected to MongoDB');
  }

  fastify.addHook('onClose', async () => {
    if (mongoose.connection.readyState !== 0) {
      await mongoose.disconnect();
      fastify.log.info('Disconnected from MongoDB');
    }
  });
}

export default fp(dbPlugin, { name: 'db-plugin' });
