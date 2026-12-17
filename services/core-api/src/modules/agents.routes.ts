import { Router } from 'express';
import { v4 as uuidv4 } from 'uuid';
import { z } from 'zod';
import { Errors } from '../lib/errors';
import { ok, paginate } from '../lib/response';
import { authenticate, requireRoles, requireTenant } from '../middleware/auth';
import { store } from '../store/dataStore';
import { pgRepo } from '../store/postgresPersistence';

export const agentsRouter = Router();
export const promptsRouter = Router();

agentsRouter.use(authenticate, requireTenant);
promptsRouter.use(authenticate, requireTenant);

const agentSchema = z.object({
  name: z.string().min(2).max(120),
  description: z.string().max(1000).optional().default(''),
  systemInstructions: z.string().min(5).max(10000),
  modelProvider: z.enum(['mock', 'gemini']).optional().default('mock'),
  modelIdentifier: z.string().min(2).max(100).optional().default('agentsphere-mock-v1'),
  temperature: z.number().min(0).max(2).optional().default(0.2),
  maxOutputTokens: z.number().int().min(32).max(8192).optional().default(1024),
  maxSteps: z.number().int().min(1).max(20).optional().default(8),
  maxExecutionMs: z.number().int().min(1000).max(120000).optional().default(60000),
  maxTokensPerRun: z.number().int().min(100).max(50000).optional().default(8000),
  requiresApproval: z.boolean().optional().default(false),
  knowledgeSourceIds: z.array(z.string()).optional().default([]),
  authorizedToolIds: z.array(z.string()).optional().default([]),
  activePromptId: z.string().optional(),
  status: z.enum(['DRAFT', 'ACTIVE', 'PAUSED', 'ARCHIVED']).optional().default('DRAFT'),
});

// ==================== AGENTS ====================

agentsRouter.get('/', (req, res) => {
  const orgId = req.auth!.organizationId!;
  let items = Array.from(store.agents.values()).filter(
    (a) => a.organizationId === orgId && !a.deletedAt
  );
  if (req.query.status) {
    items = items.filter((a) => a.status === req.query.status);
  }
  const paged = paginate(items, Number(req.query.page), Number(req.query.pageSize));
  return ok(res, paged.items, 200, paged.meta);
});

agentsRouter.post('/', requireRoles('ORGANIZATION_OWNER', 'AI_BUILDER'), async (req, res, next) => {
  try {
    const body = agentSchema.parse(req.body);
    const orgId = req.auth!.organizationId!;
    const now = new Date().toISOString();
    const id = uuidv4();
    const agent = {
      id,
      organizationId: orgId,
      ...body,
      currentVersion: 1,
      createdAt: now,
      updatedAt: now,
    };
    store.agents.set(id, agent);
    await pgRepo.upsertAgent(agent);

    const vId = uuidv4();
    const v1 = {
      id: vId,
      organizationId: orgId,
      agentId: id,
      versionNumber: 1,
      snapshot: { ...agent },
      changeNote: 'Initial agent creation',
      createdAt: now,
    };
    store.agentVersions.set(vId, v1);
    await pgRepo.createAgentVersion(v1);

    store.recordAudit({
      organizationId: orgId,
      actorUserId: req.auth!.userId,
      action: 'AGENT_CREATED',
      resourceType: 'Agent',
      resourceId: id,
      outcome: 'SUCCESS',
      correlationId: res.locals.requestId,
      metadata: { name: agent.name },
    });

    return ok(res, agent, 201);
  } catch (err) {
    return next(err);
  }
});

agentsRouter.get('/:id', (req, res, next) => {
  const agent = store.agents.get(String(req.params.id));
  if (!agent || agent.organizationId !== req.auth!.organizationId || agent.deletedAt) {
    return next(Errors.notFound('Agent'));
  }
  const versions = Array.from(store.agentVersions.values())
    .filter((v) => v.agentId === agent.id && v.organizationId === req.auth!.organizationId)
    .sort((a, b) => b.versionNumber - a.versionNumber);
  return ok(res, { ...agent, versions });
});

agentsRouter.patch('/:id', requireRoles('ORGANIZATION_OWNER', 'AI_BUILDER'), (req, res, next) => {
  try {
    const agent = store.agents.get(String(req.params.id));
    if (!agent || agent.organizationId !== req.auth!.organizationId || agent.deletedAt) {
      throw Errors.notFound('Agent');
    }
    const patch = agentSchema.partial().parse(req.body);
    Object.assign(agent, patch, { updatedAt: new Date().toISOString() });
    return ok(res, agent);
  } catch (err) {
    return next(err);
  }
});

agentsRouter.post(
  '/:id/publish',
  requireRoles('ORGANIZATION_OWNER', 'AI_BUILDER'),
  (req, res, next) => {
    try {
      const agent = store.agents.get(String(req.params.id));
      if (!agent || agent.organizationId !== req.auth!.organizationId || agent.deletedAt) {
        throw Errors.notFound('Agent');
      }
      const { changeNote, releaseTag } = z
        .object({
          changeNote: z.string().max(500).optional().default('Published new version'),
          releaseTag: z.string().max(64).optional(),
        })
        .parse(req.body || {});

      agent.currentVersion += 1;
      agent.status = 'ACTIVE';
      agent.updatedAt = new Date().toISOString();

      const version = {
        id: uuidv4(),
        organizationId: agent.organizationId,
        agentId: agent.id,
        versionNumber: agent.currentVersion,
        snapshot: { ...agent },
        changeNote,
        releaseTag: releaseTag || `agent-v${agent.currentVersion}`,
        createdAt: agent.updatedAt,
      };
      store.agentVersions.set(version.id, version);

      const relId = uuidv4();
      store.releaseRecords.set(relId, {
        id: relId,
        organizationId: agent.organizationId,
        releaseTag: `${agent.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-v${agent.currentVersion}-${relId.slice(0, 4)}`,
        entityType: 'AGENT',
        entityId: agent.id,
        versionNumber: agent.currentVersion,
        notes: changeNote,
        createdById: req.auth!.userId,
        createdAt: agent.updatedAt,
      });

      return ok(res, { agent, version });
    } catch (err) {
      return next(err);
    }
  }
);

agentsRouter.delete('/:id', requireRoles('ORGANIZATION_OWNER', 'AI_BUILDER'), (req, res, next) => {
  const agent = store.agents.get(String(req.params.id));
  if (!agent || agent.organizationId !== req.auth!.organizationId || agent.deletedAt) {
    return next(Errors.notFound('Agent'));
  }
  agent.deletedAt = new Date().toISOString();
  agent.status = 'ARCHIVED';
  return ok(res, { deleted: true, id: agent.id });
});

// ==================== PROMPTS & VERSION GOVERNANCE ====================

promptsRouter.get('/', (req, res) => {
  const orgId = req.auth!.organizationId!;
  const items = Array.from(store.prompts.values())
    .filter((p) => p.organizationId === orgId && !p.deletedAt)
    .map((p) => {
      const versions = Array.from(store.promptVersions.values())
        .filter((v) => v.promptId === p.id)
        .sort((a, b) => b.versionNumber - a.versionNumber);
      return { ...p, versions };
    });
  return ok(res, items);
});

promptsRouter.post('/', requireRoles('ORGANIZATION_OWNER', 'AI_BUILDER'), (req, res, next) => {
  try {
    const body = z
      .object({
        name: z.string().min(2).max(120),
        description: z.string().max(500).optional().default(''),
        content: z.string().min(5).max(15000),
        variables: z.array(z.string()).optional().default([]),
        changeDescription: z.string().max(500).optional().default('Initial draft'),
      })
      .parse(req.body);

    const orgId = req.auth!.organizationId!;
    const now = new Date().toISOString();
    const promptId = uuidv4();
    const versionId = uuidv4();

    const prompt = {
      id: promptId,
      organizationId: orgId,
      name: body.name,
      description: body.description,
      createdAt: now,
      updatedAt: now,
    };
    const version = {
      id: versionId,
      organizationId: orgId,
      promptId,
      versionNumber: 1,
      content: body.content,
      variables: body.variables,
      changeDescription: body.changeDescription,
      status: 'DRAFT' as const,
      authorId: req.auth!.userId,
      createdAt: now,
    };
    store.prompts.set(promptId, prompt);
    store.promptVersions.set(versionId, version);
    void pgRepo.upsertPrompt(prompt).then(() => pgRepo.upsertPromptVersion(version));
    return ok(res, { ...prompt, versions: [version] }, 201);
  } catch (err) {
    return next(err);
  }
});

promptsRouter.post(
  '/:promptId/versions',
  requireRoles('ORGANIZATION_OWNER', 'AI_BUILDER'),
  (req, res, next) => {
    try {
      const prompt = store.prompts.get(String(req.params.promptId));
      if (!prompt || prompt.organizationId !== req.auth!.organizationId || prompt.deletedAt) {
        throw Errors.notFound('Prompt');
      }
      const body = z
        .object({
          content: z.string().min(5).max(15000),
          variables: z.array(z.string()).optional().default([]),
          changeDescription: z.string().min(2).max(500),
        })
        .parse(req.body);

      const existing = Array.from(store.promptVersions.values()).filter(
        (v) => v.promptId === prompt.id
      );
      const nextNum = existing.reduce((max, v) => Math.max(max, v.versionNumber), 0) + 1;

      const version = {
        id: uuidv4(),
        organizationId: prompt.organizationId,
        promptId: prompt.id,
        versionNumber: nextNum,
        content: body.content,
        variables: body.variables,
        changeDescription: body.changeDescription,
        status: 'DRAFT' as const,
        authorId: req.auth!.userId,
        createdAt: new Date().toISOString(),
      };
      store.promptVersions.set(version.id, version);
      prompt.updatedAt = version.createdAt;
      void pgRepo.upsertPromptVersion(version);
      return ok(res, version, 201);
    } catch (err) {
      return next(err);
    }
  }
);

promptsRouter.post(
  '/:promptId/versions/:versionId/publish',
  requireRoles('ORGANIZATION_OWNER', 'AI_BUILDER'),
  (req, res, next) => {
    try {
      const prompt = store.prompts.get(String(req.params.promptId));
      const version = store.promptVersions.get(String(req.params.versionId));
      if (
        !prompt ||
        !version ||
        prompt.organizationId !== req.auth!.organizationId ||
        version.promptId !== prompt.id
      ) {
        throw Errors.notFound('Prompt version');
      }
      if (version.status === 'PUBLISHED') {
        throw Errors.conflict('Published prompt versions are immutable.');
      }
      const now = new Date().toISOString();
      // Archive previously published version (never mutate its content)
      for (const v of store.promptVersions.values()) {
        if (v.promptId === prompt.id && v.status === 'PUBLISHED') {
          v.status = 'ARCHIVED';
        }
      }
      version.status = 'PUBLISHED';
      version.approvedById = req.auth!.userId;
      version.publishedAt = now;
      version.releaseId = `rel-prompt-${version.versionNumber}.0.0`;
      prompt.publishedVersionId = version.id;
      prompt.updatedAt = now;
      void pgRepo.upsertPrompt(prompt).then(() => pgRepo.upsertPromptVersion(version));

      store.recordAudit({
        organizationId: prompt.organizationId,
        actorUserId: req.auth!.userId,
        action: 'PROMPT_VERSION_PUBLISHED',
        resourceType: 'PromptVersion',
        resourceId: version.id,
        outcome: 'SUCCESS',
        correlationId: res.locals.requestId,
        metadata: { promptId: prompt.id, versionNumber: version.versionNumber },
      });

      return ok(res, { prompt, version });
    } catch (err) {
      return next(err);
    }
  }
);

promptsRouter.post(
  '/:promptId/rollback',
  requireRoles('ORGANIZATION_OWNER', 'AI_BUILDER'),
  (req, res, next) => {
    try {
      const prompt = store.prompts.get(String(req.params.promptId));
      if (!prompt || prompt.organizationId !== req.auth!.organizationId) {
        throw Errors.notFound('Prompt');
      }
      const { targetVersionNumber } = z
        .object({ targetVersionNumber: z.number().int().min(1) })
        .parse(req.body);
      const target = Array.from(store.promptVersions.values()).find(
        (v) => v.promptId === prompt.id && v.versionNumber === targetVersionNumber
      );
      if (!target) {
        throw Errors.notFound('Target prompt version');
      }

      // Rollback creates a new immutable published version copying target content (preserving full history)
      const existing = Array.from(store.promptVersions.values()).filter(
        (v) => v.promptId === prompt.id
      );
      const nextNum = existing.reduce((max, v) => Math.max(max, v.versionNumber), 0) + 1;
      for (const v of existing) {
        if (v.status === 'PUBLISHED') v.status = 'ARCHIVED';
      }

      const now = new Date().toISOString();
      const rolled = {
        id: uuidv4(),
        organizationId: prompt.organizationId,
        promptId: prompt.id,
        versionNumber: nextNum,
        content: target.content,
        variables: [...target.variables],
        changeDescription: `Rollback to version ${targetVersionNumber}`,
        status: 'PUBLISHED' as const,
        releaseId: `rel-prompt-${nextNum}.0.0-rollback`,
        authorId: req.auth!.userId,
        approvedById: req.auth!.userId,
        publishedAt: now,
        createdAt: now,
      };
      store.promptVersions.set(rolled.id, rolled);
      prompt.publishedVersionId = rolled.id;
      prompt.updatedAt = now;

      return ok(res, { prompt, version: rolled });
    } catch (err) {
      return next(err);
    }
  }
);

promptsRouter.get('/:promptId/compare', (req, res, next) => {
  const prompt = store.prompts.get(String(req.params.promptId));
  if (!prompt || prompt.organizationId !== req.auth!.organizationId) {
    return next(Errors.notFound('Prompt'));
  }
  const fromVer = Number(req.query.from);
  const toVer = Number(req.query.to);
  const versions = Array.from(store.promptVersions.values()).filter(
    (v) => v.promptId === prompt.id
  );
  const vFrom = versions.find((v) => v.versionNumber === fromVer);
  const vTo = versions.find((v) => v.versionNumber === toVer);
  if (!vFrom || !vTo) {
    return next(Errors.notFound('Prompt versions to compare'));
  }
  return ok(res, {
    promptId: prompt.id,
    from: vFrom,
    to: vTo,
    changed: vFrom.content !== vTo.content,
    charDelta: vTo.content.length - vFrom.content.length,
  });
});
