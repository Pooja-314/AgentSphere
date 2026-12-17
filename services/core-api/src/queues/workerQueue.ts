import { Queue, Worker, Job } from 'bullmq';
import IORedis from 'ioredis';
import { env } from '../config/env';
import { logger } from '../lib/logger';
import { safeRedisErrorFields } from '../lib/redisErrorLog';

let redisConnection: IORedis | null = null;
let ingestionQueue: Queue | null = null;
let executionQueue: Queue | null = null;

export function getRedisConnection(): IORedis | null {
  if (!env.redisUrl || env.nodeEnv === 'test') return null;
  if (!redisConnection) {
    redisConnection = new IORedis(env.redisUrl, {
      maxRetriesPerRequest: null,
      enableReadyCheck: false,
      ...(env.redisUrl.startsWith('rediss://') ? { tls: {} } : {}),
      retryStrategy: (times) => (times > 5 ? Math.min(times * 500, 5000) : Math.min(times * 200, 2000)),
    });
    redisConnection.on('error', (err) => {
      logger.warn(safeRedisErrorFields(err), 'Redis connection error (retrying with backoff)');
    });
  }
  return redisConnection;
}

export function getQueues() {
  const connection = getRedisConnection();
  if (!connection) return { ingestionQueue: null, executionQueue: null };

  if (!ingestionQueue) {
    ingestionQueue = new Queue('agentsphere-ingestion', {
      connection,
      defaultJobOptions: {
        attempts: 3,
        backoff: { type: 'exponential', delay: 1000 },
        removeOnComplete: 100,
        removeOnFail: 200,
      },
    });
    ingestionQueue.on('error', (err) => logger.warn(safeRedisErrorFields(err), 'BullMQ queue error'));
  }
  if (!executionQueue) {
    executionQueue = new Queue('agentsphere-executions', {
      connection,
      defaultJobOptions: {
        attempts: 2,
        backoff: { type: 'exponential', delay: 1000 },
        removeOnComplete: 100,
        removeOnFail: 200,
      },
    });
    executionQueue.on('error', (err) => logger.warn(safeRedisErrorFields(err), 'BullMQ queue error'));
  }
  return { ingestionQueue, executionQueue };
}

export async function enqueueIdempotentJob(
  queueType: 'ingestion' | 'execution',
  jobId: string,
  payload: Record<string, unknown>
): Promise<{ queued: boolean; mode: 'bullmq' | 'inline-fallback' }> {
  const { ingestionQueue: iq, executionQueue: eq } = getQueues();
  const target = queueType === 'ingestion' ? iq : eq;
  if (!target) {
    return { queued: true, mode: 'inline-fallback' };
  }
  try {
    // maxRetriesPerRequest:null makes ioredis wait forever while Valkey is down; don't hang the request.
    await Promise.race([
      // BullMQ 5 rejects custom job ids containing ':'.
      target.add(queueType, payload, { jobId: jobId.replace(/:/g, '_') }),
      new Promise((_, reject) =>
        setTimeout(() => reject(new Error('BullMQ enqueue timed out')), 5000).unref()
      ),
    ]);
    return { queued: true, mode: 'bullmq' };
  } catch (err) {
    logger.warn({ ...safeRedisErrorFields(err), jobId }, 'BullMQ enqueue failed; using inline resilient fallback');
    return { queued: true, mode: 'inline-fallback' };
  }
}

export function startBullWorkers() {
  const connection = getRedisConnection();
  if (!connection) {
    logger.info('Redis not configured; worker running in standby mode.');
    return [];
  }

  const ingestionWorker = new Worker(
    'agentsphere-ingestion',
    async (job: Job) => {
      logger.info(
        { jobId: job.id, tenantId: job.data.tenantId, documentId: job.data.documentId },
        'Processing tenant-scoped document ingestion job'
      );
      return { status: 'INDEXED', documentId: job.data.documentId };
    },
    { connection, concurrency: 4 }
  );

  const executionWorker = new Worker(
    'agentsphere-executions',
    async (job: Job) => {
      logger.info(
        { jobId: job.id, tenantId: job.data.tenantId, executionId: job.data.executionId },
        'Processing tenant-scoped agent execution job'
      );
      return { status: 'PROCESSED', executionId: job.data.executionId };
    },
    { connection, concurrency: 4 }
  );

  // Without an 'error' listener BullMQ console.error()s the raw error, including AUTH command args.
  for (const w of [ingestionWorker, executionWorker]) {
    w.on('error', (err) => logger.warn(safeRedisErrorFields(err), 'BullMQ worker error'));
  }

  return [ingestionWorker, executionWorker];
}

export async function checkRedisHealth(): Promise<{ status: string }> {
  const conn = getRedisConnection();
  if (!conn) return { status: 'offline-fallback' };
  try {
    const pong = await conn.ping();
    return { status: pong === 'PONG' ? 'ok' : 'degraded' };
  } catch {
    return { status: 'unavailable' };
  }
}
