// TEMPORARY DIAGNOSTIC — remove after the Render ⇄ Enzonic Valkey TLS issue is resolved.
// Enabled only with REDIS_DIAGNOSTICS=true (see src/worker.ts). Read-only: opens its own short-lived
// sockets/clients, never touches the production Redis connection or BullMQ, never logs secrets.
// To remove: delete this file, its test, and the REDIS_DIAGNOSTICS block in src/worker.ts.
import dns from 'dns';
import net from 'net';
import tls from 'tls';
import IORedis from 'ioredis';
import { logger } from '../lib/logger';
import { safeRedisErrorFields } from '../lib/redisErrorLog';

const TIMEOUT_MS = 5000;

type Log = (stage: string, ok: boolean, details: Record<string, unknown>) => void;

export interface DiagnosticResult {
  stage: string;
  ok: boolean;
}

const defaultLog: Log = (stage, ok, details) => {
  const result = ok ? 'PASS' : 'FAIL';
  const fields = { diagnostic: 'redis', stage, result, ...details };
  if (ok) logger.info(fields, `[REDIS DIAGNOSTIC] ${stage}: ${result}`);
  else logger.warn(fields, `[REDIS DIAGNOSTIC] ${stage}: ${result}`);
};

function tcpProbe(address: string, port: number): Promise<number> {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    const socket = net.connect({ host: address, port, timeout: TIMEOUT_MS, autoSelectFamily: false });
    socket.once('connect', () => {
      socket.destroy();
      resolve(Date.now() - started);
    });
    socket.once('timeout', () => {
      socket.destroy();
      reject(Object.assign(new Error(`TCP connect timed out after ${TIMEOUT_MS}ms`), { code: 'ETIMEDOUT' }));
    });
    socket.once('error', (err) => {
      socket.destroy();
      reject(err);
    });
  });
}

function tlsProbe(connectHost: string, servername: string, port: number) {
  return new Promise<Record<string, unknown>>((resolve, reject) => {
    const started = Date.now();
    // Normal verification: rejectUnauthorized defaults to true; hostname checked against `servername`.
    const socket = tls.connect({ host: connectHost, servername, port, timeout: TIMEOUT_MS });
    socket.once('secureConnect', () => {
      const cert = socket.getPeerCertificate();
      const info = {
        ms: Date.now() - started,
        protocol: socket.getProtocol(),
        cipher: socket.getCipher()?.name,
        authorized: socket.authorized,
        certSubject: cert?.subject?.CN,
        certIssuer: cert?.issuer?.CN,
        certValidTo: cert?.valid_to,
      };
      socket.destroy();
      resolve(info);
    });
    socket.once('timeout', () => {
      socket.destroy();
      reject(Object.assign(new Error(`TLS handshake timed out after ${TIMEOUT_MS}ms`), { code: 'ETIMEDOUT' }));
    });
    socket.once('error', (err) => {
      socket.destroy();
      reject(err);
    });
  });
}

/** Never throws. Returns one PASS/FAIL entry per stage. */
export async function runRedisDiagnostics(redisUrl: string, log: Log = defaultLog): Promise<DiagnosticResult[]> {
  const results: DiagnosticResult[] = [];
  const record = (stage: string, ok: boolean, details: Record<string, unknown> = {}) => {
    results.push({ stage, ok });
    log(stage, ok, details);
  };

  let url: URL;
  try {
    url = new URL(redisUrl);
  } catch {
    record('config', false, { error: 'REDIS_URL is missing or not a valid URL' });
    return results;
  }
  const host = url.hostname;
  const port = Number(url.port || 6379);
  record('config', url.protocol === 'rediss:', {
    protocol: url.protocol,
    host,
    port,
    hasUsername: Boolean(url.username),
    hasPassword: Boolean(url.password),
    node: process.version,
  });

  // 1. DNS — OS resolver (what net/tls/ioredis use) plus raw A / AAAA records.
  let addresses: dns.LookupAddress[] = [];
  try {
    addresses = await dns.promises.lookup(host, { all: true, verbatim: true });
    const [a, aaaa] = await Promise.all([
      dns.promises.resolve4(host).catch((e) => `none (${safeRedisErrorFields(e).errorCode})`),
      dns.promises.resolve6(host).catch((e) => `none (${safeRedisErrorFields(e).errorCode})`),
    ]);
    record('dns', addresses.length > 0, {
      lookupOrder: addresses.map((x) => `${x.address} (IPv${x.family})`),
      ipv4: a,
      ipv6: aaaa,
      dnsResultOrder: dns.getDefaultResultOrder?.(),
    });
  } catch (err) {
    record('dns', false, safeRedisErrorFields(err));
  }

  // 2. TCP and 3. TLS — once per resolved address, so an unreachable IPv6/IPv4 path is visible.
  for (const { address, family } of addresses) {
    try {
      record(`tcp IPv${family} ${address}`, true, { port, ms: await tcpProbe(address, port) });
    } catch (err) {
      record(`tcp IPv${family} ${address}`, false, { port, ...safeRedisErrorFields(err) });
      continue;
    }
    try {
      record(`tls IPv${family} ${address}`, true, await tlsProbe(address, host, port));
    } catch (err) {
      record(`tls IPv${family} ${address}`, false, safeRedisErrorFields(err));
    }
  }

  // TLS via hostname (default family selection, as ioredis connects).
  try {
    record('tls hostname', true, await tlsProbe(host, host, port));
  } catch (err) {
    record('tls hostname', false, safeRedisErrorFields(err));
  }

  // 4. Redis AUTH + PING with ioredis, same TLS options as production (tls: {} for rediss://).
  const client = new IORedis(redisUrl, {
    ...(url.protocol === 'rediss:' ? { tls: {} } : {}),
    lazyConnect: true,
    connectTimeout: TIMEOUT_MS,
    commandTimeout: TIMEOUT_MS,
    maxRetriesPerRequest: 0,
    enableOfflineQueue: false,
    retryStrategy: () => null,
  });
  // Keep the first error (e.g. WRONGPASS); the awaited call often only sees "Connection is closed".
  let firstError: unknown;
  client.on('error', (err) => {
    firstError ??= err;
  });
  try {
    const started = Date.now();
    await client.connect();
    const pong = await client.ping();
    record('redis auth+ping', pong === 'PONG', { reply: pong, ms: Date.now() - started });
  } catch (err) {
    record('redis auth+ping', false, safeRedisErrorFields(firstError ?? err));
  } finally {
    client.disconnect();
  }

  log('summary', results.every((r) => r.ok), {
    passed: results.filter((r) => r.ok).map((r) => r.stage),
    failed: results.filter((r) => !r.ok).map((r) => r.stage),
  });
  return results;
}
