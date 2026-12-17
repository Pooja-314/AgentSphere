// Tests for the TEMPORARY Redis diagnostic (src/diagnostics/redisDiagnostics.ts). Remove together with it.
import net from 'net';
import { runRedisDiagnostics } from '../src/diagnostics/redisDiagnostics';

const PASSWORD = 'S3cr3t-Pa55word';

function capture() {
  const lines: { stage: string; ok: boolean; details: Record<string, unknown> }[] = [];
  return { lines, log: (stage: string, ok: boolean, details: Record<string, unknown>) => lines.push({ stage, ok, details }) };
}

async function closedPort(): Promise<number> {
  const srv = net.createServer();
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  const port = (srv.address() as net.AddressInfo).port;
  await new Promise((r) => srv.close(r));
  return port;
}

describe('temporary Redis diagnostics', () => {
  it('reports FAIL stages without throwing and never logs the URL or password', async () => {
    const port = await closedPort();
    const url = `rediss://default:${PASSWORD}@localhost:${port}`;
    const { lines, log } = capture();

    const results = await runRedisDiagnostics(url, log);

    const stages = results.map((r) => r.stage);
    expect(stages[0]).toBe('config');
    expect(results.find((r) => r.stage === 'dns')?.ok).toBe(true);
    expect(stages.some((s) => s.startsWith('tcp'))).toBe(true);
    expect(results.filter((r) => r.stage.startsWith('tcp')).every((r) => !r.ok)).toBe(true);
    expect(results.find((r) => r.stage === 'tls hostname')?.ok).toBe(false);
    expect(results.find((r) => r.stage === 'redis auth+ping')?.ok).toBe(false);
    expect(lines.at(-1)?.stage).toBe('summary');

    const output = JSON.stringify(lines);
    expect(output).not.toContain(PASSWORD);
    expect(output).not.toContain(url);
    expect(lines[0].details).toMatchObject({ hasPassword: true, protocol: 'rediss:' });
  }, 30000);

  it('handles a missing or invalid REDIS_URL', async () => {
    const { lines, log } = capture();
    const results = await runRedisDiagnostics('', log);
    expect(results).toEqual([{ stage: 'config', ok: false }]);
    expect(lines[0].details.error).toMatch(/missing or not a valid URL/);
  });
});
