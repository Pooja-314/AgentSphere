import request from 'supertest';
import { createApp } from '../src/app';
import { DEMO_IDS, store } from '../src/store/dataStore';

const app = createApp();

async function loginAs(email: string) {
  const res = await request(app)
    .post('/api/v1/auth/login')
    .send({ email, password: 'DemoPass123!' });
  return res.body.data.accessToken as string;
}

describe('Agent Orchestration, Tool Calling, RAG & Human Approval Lifecycle', () => {
  beforeEach(() => {
    store.reset();
  });

  it('executes agent with RAG knowledge retrieval and authorized calculator tool', async () => {
    const token = await loginAs('operator@acme.demo');

    const res = await request(app)
      .post('/api/v1/executions')
      .set('Authorization', `Bearer ${token}`)
      .set('X-Organization-Id', DEMO_IDS.orgAcme)
      .send({
        agentId: DEMO_IDS.agentAcmeSupport,
        message: 'Please calculate (120 + 80) * 3 for our SLA report',
        idempotencyKey: 'exec-calc-001',
      });

    expect(res.status).toBe(201);
    expect(res.body.data.status).toBe('COMPLETED');
    expect(res.body.data.totalTokens).toBeGreaterThan(0);
    expect(res.body.data.outputPayload.response).toContain('600');

    // Idempotency: replaying same idempotencyKey returns identical execution ID
    const replay = await request(app)
      .post('/api/v1/executions')
      .set('Authorization', `Bearer ${token}`)
      .set('X-Organization-Id', DEMO_IDS.orgAcme)
      .send({
        agentId: DEMO_IDS.agentAcmeSupport,
        message: 'Please calculate (120 + 80) * 3 for our SLA report',
        idempotencyKey: 'exec-calc-001',
      });
    expect(replay.status).toBe(201);
    expect(replay.body.data.id).toBe(res.body.data.id);
  });

  it('pauses on sensitive tool, requires human approval, resumes cleanly without duplicating side effects', async () => {
    const operatorToken = await loginAs('operator@acme.demo');
    const ownerToken = await loginAs('owner@acme.demo');

    const execRes = await request(app)
      .post('/api/v1/executions')
      .set('Authorization', `Bearer ${operatorToken}`)
      .set('X-Organization-Id', DEMO_IDS.orgAcme)
      .send({
        agentId: DEMO_IDS.agentAcmeSupport,
        message: 'Create ticket for critical P1 production database outage',
      });

    expect(execRes.status).toBe(201);
    expect(execRes.body.data.status).toBe('WAITING_FOR_APPROVAL');
    expect(execRes.body.data.approvals.length).toBe(1);
    const approvalId = execRes.body.data.approvals[0].id;
    expect(store.syntheticTickets.length).toBe(0);

    // Workflow operator cannot approve (RBAC check)
    const opApprove = await request(app)
      .post(`/api/v1/approvals/${approvalId}/approve`)
      .set('Authorization', `Bearer ${operatorToken}`)
      .set('X-Organization-Id', DEMO_IDS.orgAcme);
    expect(opApprove.status).toBe(403);

    // Concurrent approval requests: only one succeeds, second returns 409 conflict; ticket created once!
    const [a1, a2] = await Promise.all([
      request(app)
        .post(`/api/v1/approvals/${approvalId}/approve`)
        .set('Authorization', `Bearer ${ownerToken}`)
        .set('X-Organization-Id', DEMO_IDS.orgAcme)
        .send({ comment: 'Approved P1 escalation' }),
      request(app)
        .post(`/api/v1/approvals/${approvalId}/approve`)
        .set('Authorization', `Bearer ${ownerToken}`)
        .set('X-Organization-Id', DEMO_IDS.orgAcme)
        .send({ comment: 'Duplicate concurrent click' }),
    ]);

    const statuses = [a1.status, a2.status].sort();
    expect(statuses).toEqual([200, 409]);
    expect(store.syntheticTickets.length).toBe(1);

    const trace = await request(app)
      .get(`/api/v1/executions/${execRes.body.data.id}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('X-Organization-Id', DEMO_IDS.orgAcme);
    expect(trace.status).toBe(200);
    expect(trace.body.data.status).toBe('COMPLETED');
  });

  it('prevents rejected or expired approvals from executing sensitive actions', async () => {
    const ownerToken = await loginAs('owner@acme.demo');

    const execRes = await request(app)
      .post('/api/v1/executions')
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('X-Organization-Id', DEMO_IDS.orgAcme)
      .send({
        agentId: DEMO_IDS.agentAcmeSupport,
        message: 'Create ticket for high refund $5000',
      });
    const approvalId = execRes.body.data.approvals[0].id;

    // Force expiration in store to verify expired approval rejection
    const approval = store.approvalRequests.get(approvalId)!;
    approval.expiresAt = new Date(Date.now() - 1000).toISOString();

    const approveExpired = await request(app)
      .post(`/api/v1/approvals/${approvalId}/approve`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('X-Organization-Id', DEMO_IDS.orgAcme);
    expect(approveExpired.status).toBe(409);
    expect(approveExpired.body.error.code).toBe('APPROVAL_EXPIRED');
    expect(store.syntheticTickets.length).toBe(0);
  });

  it('halts runaway agent loops at maxSteps with LIMIT_EXCEEDED', async () => {
    const ownerToken = await loginAs('owner@acme.demo');

    const res = await request(app)
      .post('/api/v1/executions')
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('X-Organization-Id', DEMO_IDS.orgAcme)
      .send({
        agentId: DEMO_IDS.agentAcmeSupport,
        message: 'loop_forever calculate 1 + 1',
        forceMaxSteps: 4,
      });

    expect(res.status).toBe(201);
    expect(res.body.data.status).toBe('LIMIT_EXCEEDED');
    expect(res.body.data.stepCount).toBe(4);
  });
});
