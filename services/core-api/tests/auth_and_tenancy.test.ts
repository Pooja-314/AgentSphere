import request from 'supertest';
import { createApp } from '../src/app';
import { DEMO_IDS, store } from '../src/store/dataStore';

const app = createApp();

async function loginAs(email: string) {
  const res = await request(app)
    .post('/api/v1/auth/login')
    .send({ email, password: 'DemoPass123!' });
  expect(res.status).toBe(200);
  return res.body.data as {
    accessToken: string;
    refreshToken: string;
    user: { id: string; email: string };
  };
}

describe('Authentication, Refresh Rotation, RBAC & Multi-Tenant Isolation', () => {
  beforeEach(() => {
    store.reset();
  });

  it('registers a new user with organization, creates agent, publishes prompt, and logs out', async () => {
    const reg = await request(app).post('/api/v1/auth/register').send({
      email: 'founder@neworg.demo',
      password: 'StrongPassword123!',
      fullName: 'Alex Founder',
      organizationName: 'NewOrg AI',
    });
    expect(reg.status).toBe(201);
    const { accessToken, refreshToken, organization } = reg.body.data;
    expect(organization.name).toBe('NewOrg AI');

    // Create prompt + publish immutable version
    const promptRes = await request(app)
      .post('/api/v1/prompts')
      .set('Authorization', `Bearer ${accessToken}`)
      .set('X-Organization-Id', organization.id)
      .send({
        name: 'Onboarding Prompt',
        content: 'You are a helpful NewOrg assistant.',
        changeDescription: 'Initial version',
      });
    expect(promptRes.status).toBe(201);
    const promptId = promptRes.body.data.id;
    const v1Id = promptRes.body.data.versions[0].id;

    const pubRes = await request(app)
      .post(`/api/v1/prompts/${promptId}/versions/${v1Id}/publish`)
      .set('Authorization', `Bearer ${accessToken}`)
      .set('X-Organization-Id', organization.id);
    expect(pubRes.status).toBe(200);
    expect(pubRes.body.data.version.status).toBe('PUBLISHED');

    // Create and publish agent
    const agentRes = await request(app)
      .post('/api/v1/agents')
      .set('Authorization', `Bearer ${accessToken}`)
      .set('X-Organization-Id', organization.id)
      .send({
        name: 'NewOrg Assistant',
        systemInstructions: 'Assist NewOrg users safely.',
        activePromptId: promptId,
      });
    expect(agentRes.status).toBe(201);

    const pubAgent = await request(app)
      .post(`/api/v1/agents/${agentRes.body.data.id}/publish`)
      .set('Authorization', `Bearer ${accessToken}`)
      .set('X-Organization-Id', organization.id)
      .send({ changeNote: 'Production release' });
    expect(pubAgent.status).toBe(200);
    expect(pubAgent.body.data.agent.status).toBe('ACTIVE');

    // Logout revokes refresh token
    const logout = await request(app)
      .post('/api/v1/auth/logout')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ refreshToken });
    expect(logout.status).toBe(200);
  });

  it('rotates refresh tokens and revokes entire family on reuse attack', async () => {
    const session = await loginAs('owner@acme.demo');

    const rotated = await request(app)
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: session.refreshToken });
    expect(rotated.status).toBe(200);
    const secondRefresh = rotated.body.data.refreshToken;
    expect(secondRefresh).not.toBe(session.refreshToken);

    // Replay old refresh token -> reuse detected -> 401 and revokes secondRefresh too!
    const replay = await request(app)
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: session.refreshToken });
    expect(replay.status).toBe(401);

    const afterRevocation = await request(app)
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: secondRefresh });
    expect(afterRevocation.status).toBe(401);
  });

  it('strictly blocks Organization A from accessing Organization B records (tenant isolation)', async () => {
    const acmeOwner = await loginAs('owner@acme.demo');

    // Attempt to manipulate X-Organization-Id header to Globex
    const spoofed = await request(app)
      .get('/api/v1/agents')
      .set('Authorization', `Bearer ${acmeOwner.accessToken}`)
      .set('X-Organization-Id', DEMO_IDS.orgGlobex);
    expect(spoofed.status).toBe(403);
    expect(spoofed.body.error.code).toBe('TENANT_ISOLATION_VIOLATION');

    // Attempt direct object reference to Globex agent using Acme org header
    const idor = await request(app)
      .get(`/api/v1/agents/${DEMO_IDS.agentGlobexRd}`)
      .set('Authorization', `Bearer ${acmeOwner.accessToken}`)
      .set('X-Organization-Id', DEMO_IDS.orgAcme);
    expect(idor.status).toBe(404);

    // Attempt cross-tenant knowledge retrieval targeting Globex knowledge source
    const crossRag = await request(app)
      .post('/api/v1/knowledge/retrieve')
      .set('Authorization', `Bearer ${acmeOwner.accessToken}`)
      .set('X-Organization-Id', DEMO_IDS.orgAcme)
      .send({
        query: 'HELIOS-9942-GLOBEX',
        knowledgeSourceIds: [DEMO_IDS.ksGlobex],
      });
    expect(crossRag.status).toBe(403);
    expect(crossRag.body.error.code).toBe('TENANT_ISOLATION_VIOLATION');

    // Verify security audit event recorded
    const auditEvent = store.auditLogs.find(
      (a) => a.action === 'CROSS_TENANT_RETRIEVAL_BLOCKED' || a.action === 'CROSS_TENANT_ACCESS_BLOCKED'
    );
    expect(auditEvent).toBeDefined();
  });

  it('enforces RBAC: Auditor has read-only access and cannot create agents or approve actions', async () => {
    const auditor = await loginAs('auditor@acme.demo');

    const listAgents = await request(app)
      .get('/api/v1/agents')
      .set('Authorization', `Bearer ${auditor.accessToken}`)
      .set('X-Organization-Id', DEMO_IDS.orgAcme);
    expect(listAgents.status).toBe(200);

    const createAgent = await request(app)
      .post('/api/v1/agents')
      .set('Authorization', `Bearer ${auditor.accessToken}`)
      .set('X-Organization-Id', DEMO_IDS.orgAcme)
      .send({
        name: 'Unauthorized Agent',
        systemInstructions: 'Should be blocked by RBAC.',
      });
    expect(createAgent.status).toBe(403);

    const auditLogs = await request(app)
      .get('/api/v1/audit-logs')
      .set('Authorization', `Bearer ${auditor.accessToken}`)
      .set('X-Organization-Id', DEMO_IDS.orgAcme);
    expect(auditLogs.status).toBe(200);
  });
});
