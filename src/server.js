import { getEnv } from './config/env.js';
import { buildApp } from './app.js';

/**
 * Starts the HTTP server and registers graceful shutdown handlers for SIGTERM/SIGINT.
 * @returns {Promise<void>}
 */
async function startServer() {
  const env = getEnv();
  const app = await buildApp({ env });

  /** @param {string} signal */
  const shutdown = async (signal) => {
    app.log.info({ signal }, 'Received shutdown signal, closing server gracefully');
    try {
      await app.close();
      process.exit(0);
    } catch (err) {
      app.log.error({ err }, 'Error during graceful shutdown');
      process.exit(1);
    }
  };

  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));

  await app.listen({
    port: env.PORT,
    host: env.HOST,
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err instanceof Error ? err.message : err);
  process.exit(1);
});
