/**
 * Assessment 15 — Executable Incident Simulation Suite
 * Executes all 5 mandatory production-style incident scenarios against the real Express Core API
 * and outputs verifiable observed results.
 */
import request from 'supertest';
import { createApp } from '../app';
import { DEMO_IDS, store } from '../store/dataStore';

async function runIncidents() {
  const app = createApp();
  const login = await request(app)
    .post('/api/v1/auth/login')
    .send({ email: 'owner@acme.demo', password: 'DemoPass123!' });
  const token = login.body.data.accessToken as string;
  const headers = {
    Authorization: `Bearer ${token}`,
    'X-Organization-Id': DEMO_IDS.orgAcme,
  };

  console.log('=== AGENTSPHERE ASSESSMENT 15: INCIDENT SIMULATION REPORT ===\n');

  // INCIDENT 1: TOKEN COST SPIKE
  store.reset();
  const q = store.usageQuotas.get(DEMO_IDS.orgAcme)!;
  q.monthlyTokenLimit = q.usedTokensMonth + 100;
  const inc1 = await request(app)
    .post('/api/v1/executions')
    .set(headers)
    .send({ agentId: DEMO_IDS.agentAcmeSupport, message: 'Simulate token spike request' });
  console.log(
    `[INCIDENT 1 - TOKEN COST SPIKE] HTTP=${inc1.status} code=${inc1.body.error?.code} message="${inc1.body.error?.message}"`
  );

  // INCIDENT 2: RUNAWAY AGENT LOOP
  store.reset();
  const inc2 = await request(app)
    .post('/api/v1/executions')
    .set(headers)
    .send({
      agentId: DEMO_IDS.agentAcmeSupport,
      message: 'loop_forever calculate 1 + 1',
      forceMaxSteps: 4,
    });
  console.log(
    `[INCIDENT 2 - RUNAWAY AGENT LOOP] HTTP=${inc2.status} status=${inc2.body.data.status} steps=${inc2.body.data.stepCount}/${inc2.body.data.maxSteps} error="${inc2.body.data.errorMessage}"`
  );

  // INCIDENT 3: PROVIDER OUTAGE & FALLBACK
  store.reset();
  const inc3 = await request(app)
    .post('/api/v1/executions')
    .set(headers)
    .send({
      agentId: DEMO_IDS.agentAcmeOps,
      message: 'Verify SRE triage continuity during Gemini outage',
      simulateFailure: 'outage',
    });
  console.log(
    `[INCIDENT 3 - PROVIDER OUTAGE] HTTP=${inc3.status} status=${inc3.body.data.status} provider=${inc3.body.data.modelProvider} fallbackUsed=${inc3.body.data.outputPayload.fallbackUsed}`
  );

  // INCIDENT 4: CROSS-TENANT RETRIEVAL ATTEMPT
  store.reset();
  const inc4 = await request(app)
    .post('/api/v1/knowledge/retrieve')
    .set(headers)
    .send({
      query: 'HELIOS-9942-GLOBEX',
      knowledgeSourceIds: [DEMO_IDS.ksGlobex],
    });
  const secAudit = store.auditLogs.find((a) => a.action === 'CROSS_TENANT_RETRIEVAL_BLOCKED');
  console.log(
    `[INCIDENT 4 - CROSS-TENANT RETRIEVAL] HTTP=${inc4.status} code=${inc4.body.error?.code} auditLogged=${Boolean(secAudit)}`
  );

  // INCIDENT 5: INCORRECT / UNAUTHORIZED TOOL EXECUTION
  store.reset();
  const inc5Unreg = await request(app)
    .post('/api/v1/tools/execute')
    .set(headers)
    .send({ toolSlug: 'shell_exec', arguments: { cmd: 'rm -rf /' } });
  const inc5Ssrf = await request(app)
    .post('/api/v1/tools/execute')
    .set(headers)
    .send({
      toolSlug: 'approved_http_request',
      arguments: { url: 'http://169.254.169.254/latest/meta-data/' },
    });
  console.log(
    `[INCIDENT 5 - INCORRECT TOOL EXECUTION] UnregisteredHTTP=${inc5Unreg.status} (${inc5Unreg.body.error?.code}) | SSRF_HTTP=${inc5Ssrf.status} (${inc5Ssrf.body.error?.code})`
  );
}

runIncidents().catch((err) => {
  console.error(err);
  process.exit(1);
});
