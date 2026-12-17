import { createApp } from './app';
import { env } from './config/env';
import { logger } from './lib/logger';
import { disconnectPrisma, verifyDatabaseConnectionOrThrow } from './lib/prisma';
import { store } from './store/dataStore';

async function bootstrap() {
  // Fail fast if PostgreSQL is configured (DATA_BACKEND=prisma) but unreachable
  if (env.dataBackend === 'prisma') {
    try {
      await verifyDatabaseConnectionOrThrow();
      await store.initFromDatabase();
      logger.info('PostgreSQL connection verified and repository hydrated.');
    } catch (err) {
      logger.fatal(
        { err },
        'FATAL: PostgreSQL is configured (DATA_BACKEND=prisma) but unavailable. Refusing silent memory fallback.'
      );
      process.exit(1);
    }
  }

  const app = createApp();
  const server = app.listen(env.port, () => {
    logger.info(
      { port: env.port, env: env.nodeEnv, backend: env.dataBackend, offlineDemo: env.offlineDemoMode },
      'AgentSphere Core API listening'
    );
  });

  function gracefulShutdown(signal: string) {
    logger.info({ signal }, 'Received shutdown signal; draining connections');
    server.close(async () => {
      await disconnectPrisma();
      logger.info('Core API HTTP server and database connections closed cleanly');
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 10000).unref();
  }

  process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
  process.on('SIGINT', () => gracefulShutdown('SIGINT'));
}

void bootstrap();
