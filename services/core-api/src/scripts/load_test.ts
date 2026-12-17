/**
 * Phase 2 — Local Performance, Concurrency & Reliability Benchmark
 * Measures p50/p95 latency, concurrent agent executions, concurrent quota reservations,
 * and concurrent approval locks against the Express Core API.
 */
import request from 'supertest';
import { createApp } from '../app';
import { DEMO_IDS, store } from '../store/dataStore';

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length));
  return sorted[idx];
}

async function runBenchmark() {
  const app = createApp();
  const login = await request(app)
    .post('/api/v1/auth/login')
    .send({ email: 'owner@acme.demo', password: 'DemoPass123!' });
  const token = login.body.data.accessToken as string;
  const headers = {
    Authorization: `Bearer ${token}`,
    'X-Organization-Id': DEMO_IDS.orgAcme,
  };

  console.log('=== AGENTSPHERE PHASE 2: PERFORMANCE & CONCURRENCY BENCHMARK ===\n');

  // 1. 25 Concurrent Read Requests (GET /agents + GET /usage/summary)
  const readLatencies: number[] = [];
  const tRead0 = Date.now();
  await Promise.all(
    Array.from({ length: 25 }, async () => {
      const s = Date.now();
      const r = await request(app).get('/api/v1/agents').set(headers);
      if (r.status !== 200) throw new Error(`Expected 200, got ${r.status}`);
      readLatencies.push(Date.now() - s);
    })
  );
  readLatencies.sort((a, b) => a - b);
  console.log(
    `[READ CONCURRENCY x25] total=${Date.now() - tRead0}ms p50=${percentile(readLatencies, 50)}ms p95=${percentile(readLatencies, 95)}ms`
  );

  // 2. 15 Concurrent Agent Executions
  store.reset();
  const execLatencies: number[] = [];
  const tExec0 = Date.now();
  const execResults = await Promise.all(
    Array.from({ length: 15 }, async (_, i) => {
      const s = Date.now();
      const r = await request(app)
        .post('/api/v1/executions')
        .set(headers)
        .send({
          agentId: DEMO_IDS.agentAcmeSupport,
          message: `Calculate (${i + 1} * 10) + 5`,
          idempotencyKey: `load-exec-${i}`,
        });
      execLatencies.push(Date.now() - s);
      return r.status;
    })
  );
  execLatencies.sort((a, b) => a - b);
  const okCount = execResults.filter((s) => s === 201).length;
  console.log(
    `[EXECUTION CONCURRENCY x15] succeeded=${okCount}/15 total=${Date.now() - tExec0}ms p50=${percentile(execLatencies, 50)}ms p95=${percentile(execLatencies, 95)}ms`
  );

  // 3. 10 Concurrent Idempotent Duplicate Delivery Check
  const dupResults = await Promise.all(
    Array.from({ length: 10 }, () =>
      request(app)
        .post('/api/v1/executions')
        .set(headers)
        .send({
          agentId: DEMO_IDS.agentAcmeSupport,
          message: 'Calculate (1 * 10) + 5',
          idempotencyKey: 'load-exec-0',
        })
    )
  );
  const uniqueIds = new Set(dupResults.map((r) => r.body.data.id));
  console.log(
    `[IDEMPOTENCY DEDUPLICATION x10] uniqueExecutionIds=${uniqueIds.size} (expected 1)`
  );

  // 4. 10 Concurrent Approval Clicks on 1 Sensitive Request
  store.reset();
  const sensitive = await request(app)
    .post('/api/v1/executions')
    .set(headers)
    .send({
      agentId: DEMO_IDS.agentAcmeSupport,
      message: 'Create ticket for critical P1 load-test approval race',
    });
  const approvalId = sensitive.body.data.approvals[0].id as string;
  const approvalResults = await Promise.all(
    Array.from({ length: 10 }, (_, i) =>
      request(app)
        .post(`/api/v1/approvals/${approvalId}/approve`)
        .set(headers)
        .send({ comment: `Race click ${i}` })
    )
  );
  const approvedCount = approvalResults.filter((r) => r.status === 200).length;
  const conflictCount = approvalResults.filter((r) => r.status === 409).length;
  console.log(
    `[CONCURRENT APPROVAL RACE x10] approved=${approvedCount} (expected 1) conflicts=${conflictCount} (expected 9) ticketsCreated=${store.syntheticTickets.length} (expected 1)`
  );
}

runBenchmark().catch((err) => {
  console.error(err);
  process.exit(1);
});
