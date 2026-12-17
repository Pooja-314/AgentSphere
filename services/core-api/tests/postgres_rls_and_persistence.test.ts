import { PrismaClient } from '@prisma/client';
import { Queue, Worker } from 'bullmq';
import IORedis from 'ioredis';
import request from 'supertest';
import { v4 as uuidv4 } from 'uuid';
import { createApp } from '../src/app';
import { disconnectPrisma, getPrisma } from '../src/lib/prisma';
import { DEMO_IDS, store } from '../src/store/dataStore';
import { pgRepo } from '../src/store/postgresPersistence';

const RUN_PG_TESTS =
  process.env.DATA_BACKEND === 'prisma' && Boolean(process.env.DATABASE_URL);

const describePg = RUN_PG_TESTS ? describe : describe.skip;

describePg('PostgreSQL Persistence (Tests 1-10) & Non-Superuser RLS Verification', () => {
  const app = createApp();
  let separatePrisma: PrismaClient;
  let rlsAppPrisma: PrismaClient;
  let acmeToken: string;

  beforeAll(async () => {
    await store.initFromDatabase();
    separatePrisma = new PrismaClient({ datasources: { db: { url: process.env.DATABASE_URL } } });
    await separatePrisma.$connect();

    const rlsUrl =
      process.env.RLS_DATABASE_URL ||
      'postgresql://agentsphere_app:agentsphere_app_dev_password@127.0.0.1:5449/agentsphere?schema=public';
    rlsAppPrisma = new PrismaClient({ datasources: { db: { url: rlsUrl } } });
    await rlsAppPrisma.$connect();

    const login = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'owner@acme.demo', password: 'DemoPass123!' });
    expect(login.status).toBe(200);
    acmeToken = login.body.data.accessToken;
  });

  afterAll(async () => {
    await separatePrisma?.$disconnect();
    await rlsAppPrisma?.$disconnect();
    await disconnectPrisma();
  });

  it('TEST 1 & 2: creates organization and agent and verifies them via a separate PostgreSQL connection', async () => {
    const orgRes = await request(app)
      .post('/api/v1/organizations')
      .set('Authorization', `Bearer ${acmeToken}`)
      .send({ name: `PG Verified Org ${Date.now()}`, description: 'Persisted in PostgreSQL' });
    expect(orgRes.status).toBe(201);
    const createdOrgId = orgRes.body.data.id as string;

    const dbOrg = await separatePrisma.organization.findUnique({ where: { id: createdOrgId } });
    expect(dbOrg).not.toBeNull();
    expect(dbOrg?.id).toBe(createdOrgId);

    const agentRes = await request(app)
      .post('/api/v1/agents')
      .set('Authorization', `Bearer ${acmeToken}`)
      .set('X-Organization-Id', createdOrgId)
      .send({
        name: 'PostgreSQL Persisted Agent',
        systemInstructions: 'Verified persistent agent instructions.',
      });
    expect(agentRes.status).toBe(201);
    const createdAgentId = agentRes.body.data.id as string;

    const dbAgent = await separatePrisma.agent.findUnique({ where: { id: createdAgentId } });
    expect(dbAgent).not.toBeNull();
    expect(dbAgent?.name).toBe('PostgreSQL Persisted Agent');
    expect(dbAgent?.organizationId).toBe(createdOrgId);
  });

  it('TEST 3: creates and publishes a prompt version and verifies it in PostgreSQL', async () => {
    const pRes = await request(app)
      .post('/api/v1/prompts')
      .set('Authorization', `Bearer ${acmeToken}`)
      .set('X-Organization-Id', DEMO_IDS.orgAcme)
      .send({
        name: `PG Prompt ${Date.now()}`,
        content: 'Persisted prompt content for PostgreSQL verification.',
        changeDescription: 'v1 initial',
      });
    expect(pRes.status).toBe(201);
    const promptId = pRes.body.data.id as string;
    const versionId = pRes.body.data.versions[0].id as string;

    const pub = await request(app)
      .post(`/api/v1/prompts/${promptId}/versions/${versionId}/publish`)
      .set('Authorization', `Bearer ${acmeToken}`)
      .set('X-Organization-Id', DEMO_IDS.orgAcme);
    expect(pub.status).toBe(200);

    // Allow microtask write-through to settle
    await new Promise((r) => setTimeout(r, 150));
    const dbVer = await separatePrisma.promptVersion.findUnique({ where: { id: versionId } });
    expect(dbVer).not.toBeNull();
    expect(dbVer?.status).toBe('PUBLISHED');
  });

  it('TEST 4, 5 & 6: persists execution trace, human approval, and token usage/quota in PostgreSQL', async () => {
    const execRes = await request(app)
      .post('/api/v1/executions')
      .set('Authorization', `Bearer ${acmeToken}`)
      .set('X-Organization-Id', DEMO_IDS.orgAcme)
      .send({
        agentId: DEMO_IDS.agentAcmeSupport,
        message: 'Create ticket for critical P1 PostgreSQL persistence check',
      });
    expect(execRes.status).toBe(201);
    expect(execRes.body.data.status).toBe('WAITING_FOR_APPROVAL');
    const execId = execRes.body.data.id as string;
    const approvalId = execRes.body.data.approvals[0].id as string;

    const dbExec = await separatePrisma.execution.findUnique({ where: { id: execId } });
    expect(dbExec).not.toBeNull();
    expect(dbExec?.status).toBe('WAITING_FOR_APPROVAL');

    const dbApproval = await separatePrisma.approvalRequest.findUnique({
      where: { id: approvalId },
    });
    expect(dbApproval).not.toBeNull();
    expect(dbApproval?.status).toBe('PENDING');

    const approveRes = await request(app)
      .post(`/api/v1/approvals/${approvalId}/approve`)
      .set('Authorization', `Bearer ${acmeToken}`)
      .set('X-Organization-Id', DEMO_IDS.orgAcme)
      .send({ comment: 'Approved during PG integration test' });
    expect(approveRes.status).toBe(200);

    const dbExecAfter = await separatePrisma.execution.findUnique({ where: { id: execId } });
    expect(dbExecAfter?.status).toBe('COMPLETED');

    const usageRows = await separatePrisma.tokenUsage.findMany({ where: { executionId: execId } });
    expect(usageRows.length).toBeGreaterThanOrEqual(1);

    const dbQuota = await separatePrisma.usageQuota.findUnique({
      where: { organizationId: DEMO_IDS.orgAcme },
    });
    expect(dbQuota!.usedTokensMonth).toBeGreaterThan(0);
  });

  it('TEST 7 & 8: survives simulated Core API restart by hydrating persisted state from PostgreSQL', async () => {
    const markerName = `Restart Survival Agent ${Date.now()}`;
    const createRes = await request(app)
      .post('/api/v1/agents')
      .set('Authorization', `Bearer ${acmeToken}`)
      .set('X-Organization-Id', DEMO_IDS.orgAcme)
      .send({
        name: markerName,
        systemInstructions: 'Must survive complete memory wipe and reload from PostgreSQL.',
      });
    expect(createRes.status).toBe(201);
    const agentId = createRes.body.data.id as string;

    // Wipe in-memory cache completely and re-hydrate from PostgreSQL (simulates full process restart)
    store.agents.clear();
    expect(store.agents.size).toBe(0);
    await store.initFromDatabase();

    const fetched = await request(app)
      .get(`/api/v1/agents/${agentId}`)
      .set('Authorization', `Bearer ${acmeToken}`)
      .set('X-Organization-Id', DEMO_IDS.orgAcme);
    expect(fetched.status).toBe(200);
    expect(fetched.body.data.name).toBe(markerName);
  });

  it('TEST 9: composite tenant foreign keys reject cross-tenant relational links at PostgreSQL level', async () => {
    const prisma = getPrisma();
    // Attempt to insert an AgentVersion linking Acme's agentId with Globex's organizationId
    await expect(
      prisma.agentVersion.create({
        data: {
          id: uuidv4(),
          organizationId: DEMO_IDS.orgGlobex,
          agentId: DEMO_IDS.agentAcmeSupport, // belongs to Acme, NOT Globex!
          versionNumber: 999,
          snapshot: {},
          changeNote: 'Illegal cross-tenant FK link',
        },
      })
    ).rejects.toThrow();
  });

  it('TEST 10: PostgreSQL SELECT ... FOR UPDATE prevents concurrent quota over-consumption', async () => {
    const prisma = getPrisma();
    const current = await prisma.usageQuota.findUniqueOrThrow({
      where: { organizationId: DEMO_IDS.orgAcme },
    });
    // Allow strictly 2 more executions
    await prisma.usageQuota.update({
      where: { organizationId: DEMO_IDS.orgAcme },
      data: { dailyExecutionLimit: current.usedExecutionsToday + 2 },
    });

    const results = await Promise.all([
      request(app)
        .post('/api/v1/executions')
        .set('Authorization', `Bearer ${acmeToken}`)
        .set('X-Organization-Id', DEMO_IDS.orgAcme)
        .send({ agentId: DEMO_IDS.agentAcmeSupport, message: 'Concurrent PG quota 1' }),
      request(app)
        .post('/api/v1/executions')
        .set('Authorization', `Bearer ${acmeToken}`)
        .set('X-Organization-Id', DEMO_IDS.orgAcme)
        .send({ agentId: DEMO_IDS.agentAcmeSupport, message: 'Concurrent PG quota 2' }),
      request(app)
        .post('/api/v1/executions')
        .set('Authorization', `Bearer ${acmeToken}`)
        .set('X-Organization-Id', DEMO_IDS.orgAcme)
        .send({ agentId: DEMO_IDS.agentAcmeSupport, message: 'Concurrent PG quota 3' }),
    ]);

    expect(results.map((r) => r.status).sort()).toEqual([201, 201, 429]);

    // Restore generous limit
    await prisma.usageQuota.update({
      where: { organizationId: DEMO_IDS.orgAcme },
      data: { dailyExecutionLimit: 500 },
    });
  });

  it('RLS VERIFICATION: non-superuser agentsphere_app role strictly isolates Tenant A from Tenant B and rejects cross-tenant writes', async () => {
    // 1. Confirm agentsphere_app is genuinely NOT a superuser
    const roleCheck = await rlsAppPrisma.$queryRaw<Array<{ rolsuper: boolean }>>`
      SELECT rolsuper FROM pg_roles WHERE rolname = current_user
    `;
    expect(roleCheck[0].rolsuper).toBe(false);

    // 2. Without tenant context, RLS returns 0 rows (connection-pool safe default)
    const noTenantAgents = await rlsAppPrisma.$queryRaw<Array<{ id: string }>>`
      SELECT id FROM agents
    `;
    expect(noTenantAgents.length).toBe(0);

    // 3. With Tenant A (Acme) context, ONLY Acme agents are visible; Globex is 100% invisible
    const acmeAgents = await rlsAppPrisma.$transaction(async (tx) => {
      await tx.$executeRawUnsafe(
        `SELECT set_config('app.current_tenant_id', $1, true)`,
        DEMO_IDS.orgAcme
      );
      return tx.$queryRaw<Array<{ id: string; organization_id: string }>>`
        SELECT id, organization_id FROM agents
      `;
    });
    expect(acmeAgents.length).toBeGreaterThan(0);
    for (const row of acmeAgents) {
      expect(row.organization_id).toBe(DEMO_IDS.orgAcme);
      expect(row.id).not.toBe(DEMO_IDS.agentGlobexRd);
    }

    // 4. After transaction ends, SET LOCAL resets automatically (no tenant leak across pool)
    const afterTxAgents = await rlsAppPrisma.$queryRaw<Array<{ id: string }>>`
      SELECT id FROM agents
    `;
    expect(afterTxAgents.length).toBe(0);

    // 5. Cross-tenant INSERT as Tenant A targeting Tenant B is rejected by PostgreSQL RLS WITH CHECK
    await expect(
      rlsAppPrisma.$transaction(async (tx) => {
        await tx.$executeRawUnsafe(
          `SELECT set_config('app.current_tenant_id', $1, true)`,
          DEMO_IDS.orgAcme
        );
        await tx.$executeRawUnsafe(
          `INSERT INTO knowledge_sources (id, organization_id, name, description, chunk_size, chunk_overlap, created_at, updated_at)
           VALUES ($1::uuid, $2::uuid, 'Illegal Cross-Tenant Insert', '', 500, 80, NOW(), NOW())`,
          uuidv4(),
          DEMO_IDS.orgGlobex
        );
      })
    ).rejects.toThrow(/row-level security policy/i);

    // 6. Cross-tenant UPDATE and DELETE as Tenant A targeting Tenant B affect 0 rows
    const crossUpdateCount = await rlsAppPrisma.$transaction(async (tx) => {
      await tx.$executeRawUnsafe(
        `SELECT set_config('app.current_tenant_id', $1, true)`,
        DEMO_IDS.orgAcme
      );
      return tx.$executeRawUnsafe(
        `UPDATE agents SET name = 'Tampered By Tenant A' WHERE id = $1::uuid`,
        DEMO_IDS.agentGlobexRd
      );
    });
    expect(crossUpdateCount).toBe(0);

    const crossDeleteCount = await rlsAppPrisma.$transaction(async (tx) => {
      await tx.$executeRawUnsafe(
        `SELECT set_config('app.current_tenant_id', $1, true)`,
        DEMO_IDS.orgAcme
      );
      return tx.$executeRawUnsafe(
        `DELETE FROM agents WHERE id = $1::uuid`,
        DEMO_IDS.agentGlobexRd
      );
    });
    expect(crossDeleteCount).toBe(0);
  });

  it('RLS STARTUP HYDRATION: syncOrHydrateStore hydrates both tenants cleanly when connected AS non-superuser agentsphere_app under FORCE RLS', async () => {
    store.agents.clear();
    store.documents.clear();
    expect(store.agents.size).toBe(0);

    // Hydrate directly through rlsAppPrisma (agentsphere_app, NOSUPERUSER, NOBYPASSRLS, FORCE RLS)
    await pgRepo.syncOrHydrateStore(store, rlsAppPrisma);

    const acmeAgents = Array.from(store.agents.values()).filter(
      (a) => a.organizationId === DEMO_IDS.orgAcme
    );
    const globexAgents = Array.from(store.agents.values()).filter(
      (a) => a.organizationId === DEMO_IDS.orgGlobex
    );
    expect(acmeAgents.length).toBeGreaterThanOrEqual(2);
    expect(globexAgents.length).toBeGreaterThanOrEqual(1);

    // Verify API-level tenant isolation still holds immediately after agentsphere_app restart hydration
    const acmeFetchGlobex = await request(app)
      .get(`/api/v1/agents/${DEMO_IDS.agentGlobexRd}`)
      .set('Authorization', `Bearer ${acmeToken}`)
      .set('X-Organization-Id', DEMO_IDS.orgAcme);
    expect(acmeFetchGlobex.status).toBe(404);
  });

  it('BULLMQ / REDIS INTEGRATION: enqueues idempotent tenant-scoped job and processes via BullMQ Worker', async () => {
    const redisUrl = process.env.TEST_REDIS_URL || process.env.REDIS_URL;
    if (!redisUrl) return;

    const conn = new IORedis(redisUrl, { maxRetriesPerRequest: null, enableReadyCheck: false });
    const queueName = `agentsphere-test-${Date.now()}`;
    const queue = new Queue(queueName, { connection: conn });

    const processed: Array<{ jobId: string; tenantId: string }> = [];
    let resolveDone!: () => void;
    const done = new Promise<void>((resolve) => {
      resolveDone = resolve;
    });

    const worker = new Worker(
      queueName,
      async (job) => {
        processed.push({ jobId: String(job.id), tenantId: String(job.data.tenantId) });
        resolveDone();
        return { ok: true };
      },
      { connection: conn }
    );

    const idemId = `idem-${uuidv4()}`;
    await queue.add('test-job', { tenantId: DEMO_IDS.orgAcme }, { jobId: idemId });
    // Duplicate jobId must be deduplicated by BullMQ
    await queue.add('test-job', { tenantId: DEMO_IDS.orgAcme }, { jobId: idemId });

    await Promise.race([
      done,
      new Promise((_, reject) => setTimeout(() => reject(new Error('BullMQ worker timeout')), 8000)),
    ]);

    expect(processed.length).toBe(1);
    expect(processed[0].tenantId).toBe(DEMO_IDS.orgAcme);

    await worker.close();
    await queue.obliterate({ force: true });
    await queue.close();
    await conn.quit();
  });
});
