import http from 'http';
import { logger } from './lib/logger';
import { checkRedisHealth, startBullWorkers } from './queues/workerQueue';
import { runRedisDiagnostics } from './diagnostics/redisDiagnostics';
import { safeRedisErrorFields } from './lib/redisErrorLog';

const workers = startBullWorkers();
const workerPort = Number(process.env.PORT || process.env.WORKER_HEALTH_PORT || 4001);

// Lightweight health server so worker health can be monitored in Docker and cloud deployments
const healthServer = http.createServer(async (req, res) => {
  if (req.url === '/health' || req.url === '/ready') {
    const redis = await checkRedisHealth();
    const ok = workers.length > 0 ? redis.status === 'ok' : true;
    res.writeHead(ok ? 200 : 503, { 'Content-Type': 'application/json' });
    res.end(
      JSON.stringify({
        status: ok ? 'ok' : 'degraded',
        service: 'worker',
        workerCount: workers.length,
        redis,
        timestamp: new Date().toISOString(),
      })
    );
    return;
  }
  res.writeHead(404);
  res.end();
});

healthServer.listen(workerPort, '0.0.0.0', () => {
  logger.info(
    { workerCount: workers.length, healthPort: workerPort },
    'AgentSphere background worker service started'
  );
  // TEMPORARY Redis connectivity diagnostic (REDIS_DIAGNOSTICS=true). Remove after troubleshooting.
  if (process.env.REDIS_DIAGNOSTICS === 'true') {
    runRedisDiagnostics(process.env.REDIS_URL || '').catch((err) =>
      logger.warn(safeRedisErrorFields(err), '[REDIS DIAGNOSTIC] aborted unexpectedly')
    );
  }
});

const heartbeat = setInterval(() => {
  logger.debug('Worker heartbeat OK');
}, 60000);

async function shutdown(signal: string) {
  logger.info({ signal }, 'Shutting down BullMQ workers gracefully');
  clearInterval(heartbeat);
  healthServer.close();
  await Promise.all(workers.map((w) => w.close()));
  process.exit(0);
}

process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));
