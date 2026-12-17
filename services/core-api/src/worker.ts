import { logger } from './lib/logger';
import { startBullWorkers } from './queues/workerQueue';

const workers = startBullWorkers();
logger.info({ workerCount: workers.length }, 'AgentSphere background worker service started');

// Keep process alive in standby mode if Redis is optional
const heartbeat = setInterval(() => {
  logger.debug('Worker heartbeat OK');
}, 60000);

async function shutdown(signal: string) {
  logger.info({ signal }, 'Shutting down BullMQ workers gracefully');
  clearInterval(heartbeat);
  await Promise.all(workers.map((w) => w.close()));
  process.exit(0);
}

process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));
