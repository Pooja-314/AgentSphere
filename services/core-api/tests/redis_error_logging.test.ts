// Redis/BullMQ error logging must never expose credentials (err.message / stack / command.args).
import { safeRedisErrorFields } from '../src/lib/redisErrorLog';

const FAKE_PASSWORD = 'FakeRedisPw-9f3c1';
const REDIS_URL = `rediss://default:${FAKE_PASSWORD}@127.0.0.1:1`;

function fakeReplyError() {
  // Shape of ioredis ReplyError after a failed AUTH.
  const err = new Error(`WRONGPASS invalid username-password pair for ${FAKE_PASSWORD}`) as Error & {
    command?: unknown;
  };
  err.name = 'ReplyError';
  err.command = { name: 'auth', args: ['default', FAKE_PASSWORD] };
  return err;
}

describe('safeRedisErrorFields', () => {
  it('keeps only allowlisted name/code', () => {
    expect(safeRedisErrorFields(fakeReplyError())).toEqual({ errorName: 'ReplyError', errorCode: 'WRONGPASS' });
    expect(safeRedisErrorFields(Object.assign(new Error('x'), { code: 'ECONNRESET' }))).toEqual({
      errorName: 'Error',
      errorCode: 'ECONNRESET',
    });
    expect(safeRedisErrorFields(Object.assign(new Error(FAKE_PASSWORD), { code: FAKE_PASSWORD, name: `x ${FAKE_PASSWORD}` }))).toEqual({
      errorName: 'Error',
      errorCode: 'UNKNOWN',
    });
    expect(safeRedisErrorFields(undefined)).toEqual({ errorName: 'Error', errorCode: 'UNKNOWN' });
  });
});

describe('Redis/BullMQ error handlers', () => {
  const saved = { NODE_ENV: process.env.NODE_ENV, REDIS_URL: process.env.REDIS_URL };
  let output = '';
  const spies: jest.SpyInstance[] = [];

  beforeAll(() => {
    const capture = (...args: unknown[]) => {
      output += args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a, Object.getOwnPropertyNames(a ?? {})))).join(' ') + '\n';
      return true;
    };
    spies.push(
      jest.spyOn(process.stdout, 'write').mockImplementation(capture as never),
      jest.spyOn(process.stderr, 'write').mockImplementation(capture as never),
      jest.spyOn(console, 'error').mockImplementation(capture),
      jest.spyOn(console, 'warn').mockImplementation(capture),
      jest.spyOn(console, 'log').mockImplementation(capture)
    );
  });

  afterAll(() => {
    spies.forEach((s) => s.mockRestore());
    process.env.NODE_ENV = saved.NODE_ENV;
    process.env.REDIS_URL = saved.REDIS_URL;
  });

  it('connection, queue, enqueue and worker errors never log the password', async () => {
    process.env.NODE_ENV = 'production';
    process.env.REDIS_URL = REDIS_URL;
    let mod!: typeof import('../src/queues/workerQueue');
    let loggerMod!: typeof import('../src/lib/logger');
    jest.isolateModules(() => {
      mod = require('../src/queues/workerQueue');
      loggerMod = require('../src/lib/logger');
    });
    const warn = jest.spyOn(loggerMod.logger, 'warn');

    const connection = mod.getRedisConnection()!;
    const { ingestionQueue, executionQueue } = mod.getQueues();
    const workers = mod.startBullWorkers();
    expect(workers).toHaveLength(2);

    try {
      // Every handler receives a credential-bearing error.
      connection.emit('error', fakeReplyError());
      ingestionQueue!.emit('error', fakeReplyError());
      executionQueue!.emit('error', fakeReplyError());
      workers.forEach((w) => w.emit('error', fakeReplyError()));
      jest.spyOn(ingestionQueue!, 'add').mockRejectedValueOnce(fakeReplyError());
      await expect(mod.enqueueIdempotentJob('ingestion', 'job:1', {})).resolves.toEqual({
        queued: true,
        mode: 'inline-fallback',
      });
      await new Promise((r) => setTimeout(r, 300)); // let real ECONNREFUSED retries log too

      const logged = warn.mock.calls.map((c) => c[0] as Record<string, unknown>);
      // >= 6: BullMQ also re-emits errors of the shared connection on each queue/worker.
      expect(logged.filter((f) => f.errorCode === 'WRONGPASS').length).toBeGreaterThanOrEqual(6);
      expect(logged).toContainEqual({ errorName: 'ReplyError', errorCode: 'WRONGPASS', jobId: 'job:1' });
      for (const fields of logged) {
        expect(Object.keys(fields).every((k) => ['errorName', 'errorCode', 'jobId'].includes(k))).toBe(true);
      }
      const all = output + JSON.stringify(warn.mock.calls);
      expect(all).not.toContain(FAKE_PASSWORD);
    } finally {
      await Promise.all(workers.map((w) => w.close(true).catch(() => undefined)));
      await ingestionQueue!.close().catch(() => undefined);
      await executionQueue!.close().catch(() => undefined);
      connection.disconnect();
    }
  }, 20000);
});
