import { Router } from 'express';
import { v4 as uuidv4 } from 'uuid';
import { z } from 'zod';
import { Errors } from '../lib/errors';
import { ok } from '../lib/response';
import { authenticate, requireRoles, requireTenant } from '../middleware/auth';
import { executeRegisteredTool } from '../orchestration/toolExecutor';
import { startAgentExecution } from '../orchestration/orchestrator';
import { store } from '../store/dataStore';

export const toolsRouter = Router();
export const workflowsRouter = Router();

toolsRouter.use(authenticate, requireTenant);
workflowsRouter.use(authenticate, requireTenant);

// ==================== TOOL REGISTRY ====================

toolsRouter.get('/', (req, res) => {
  const orgId = req.auth!.organizationId!;
  const items = Array.from(store.tools.values()).filter((t) => t.organizationId === orgId);
  return ok(res, items);
});

toolsRouter.post('/', requireRoles('ORGANIZATION_OWNER', 'AI_BUILDER'), (req, res, next) => {
  try {
    const body = z
      .object({
        name: z.string().min(2).max(100),
        slug: z
          .string()
          .min(2)
          .max(64)
          .regex(/^[a-z0-9_]+$/),
        description: z.string().min(5).max(500),
        category: z.string().default('custom'),
        version: z.string().default('1.0.0'),
        inputSchema: z.record(z.unknown()).default({ type: 'object', properties: {} }),
        outputSchema: z.record(z.unknown()).default({ type: 'object', properties: {} }),
        timeoutMs: z.number().int().min(500).max(30000).default(5000),
        maxCallsPerRun: z.number().int().min(1).max(20).default(3),
        requiresApproval: z.boolean().default(false),
        riskLevel: z.enum(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL']).default('LOW'),
        isIdempotent: z.boolean().default(true),
        allowedDomains: z.array(z.string()).default([]),
      })
      .parse(req.body);

    const orgId = req.auth!.organizationId!;
    const now = new Date().toISOString();
    const tool = {
      id: uuidv4(),
      organizationId: orgId,
      ...body,
      requiredRoles: ['ORGANIZATION_OWNER', 'AI_BUILDER', 'WORKFLOW_OPERATOR'] as const,
      isEnabled: true,
      createdAt: now,
      updatedAt: now,
    };
    store.tools.set(tool.id, { ...tool, requiredRoles: [...tool.requiredRoles] });
    return ok(res, tool, 201);
  } catch (err) {
    return next(err);
  }
});

toolsRouter.patch('/:id', requireRoles('ORGANIZATION_OWNER', 'AI_BUILDER'), (req, res, next) => {
  try {
    const tool = store.tools.get(String(req.params.id));
    if (!tool || tool.organizationId !== req.auth!.organizationId) {
      throw Errors.notFound('Tool');
    }
    const patch = z
      .object({
        isEnabled: z.boolean().optional(),
        requiresApproval: z.boolean().optional(),
        timeoutMs: z.number().int().min(500).max(30000).optional(),
        maxCallsPerRun: z.number().int().min(1).max(20).optional(),
        allowedDomains: z.array(z.string()).optional(),
      })
      .parse(req.body);
    Object.assign(tool, patch, { updatedAt: new Date().toISOString() });
    return ok(res, tool);
  } catch (err) {
    return next(err);
  }
});

toolsRouter.post(
  '/execute',
  requireRoles('ORGANIZATION_OWNER', 'AI_BUILDER', 'WORKFLOW_OPERATOR'),
  async (req, res, next) => {
    try {
      const body = z
        .object({
          toolSlug: z.string().min(1),
          arguments: z.record(z.unknown()).default({}),
          idempotencyKey: z.string().optional(),
        })
        .parse(req.body);

      const result = await executeRegisteredTool({
        organizationId: req.auth!.organizationId!,
        userId: req.auth!.userId,
        userRole: req.auth!.role!,
        toolSlug: body.toolSlug,
        args: body.arguments,
        idempotencyKey: body.idempotencyKey,
        correlationId: res.locals.requestId,
      });

      return ok(res, {
        tool: result.tool.slug,
        version: result.tool.version,
        output: result.output,
      });
    } catch (err) {
      return next(err);
    }
  }
);

// ==================== WORKFLOWS ====================

const workflowStepSchema = z.object({
  id: z.string().optional(),
  stepKey: z.string().min(1).max(64),
  stepType: z.enum(['agent', 'knowledge_retrieval', 'tool', 'approval', 'condition']),
  name: z.string().min(1).max(120),
  config: z.record(z.unknown()).default({}),
  dependsOn: z.array(z.string()).default([]),
  conditionExpr: z.string().optional(),
  orderIndex: z.number().int().min(0).default(0),
});

workflowsRouter.get('/', (req, res) => {
  const orgId = req.auth!.organizationId!;
  const items = Array.from(store.workflows.values()).filter(
    (w) => w.organizationId === orgId && !w.deletedAt
  );
  return ok(res, items);
});

workflowsRouter.post('/', requireRoles('ORGANIZATION_OWNER', 'AI_BUILDER'), (req, res, next) => {
  try {
    const body = z
      .object({
        name: z.string().min(2).max(120),
        description: z.string().max(500).default(''),
        steps: z.array(workflowStepSchema).min(1),
      })
      .parse(req.body);

    const orgId = req.auth!.organizationId!;
    const now = new Date().toISOString();
    const id = uuidv4();
    const steps = body.steps.map((s, idx) => ({
      ...s,
      id: s.id || uuidv4(),
      orderIndex: s.orderIndex ?? idx,
    }));

    const wf = {
      id,
      organizationId: orgId,
      name: body.name,
      description: body.description,
      currentVersion: 1,
      isActive: true,
      steps,
      createdAt: now,
      updatedAt: now,
    };
    store.workflows.set(id, wf);

    const verId = uuidv4();
    store.workflowVersions.set(verId, {
      id: verId,
      organizationId: orgId,
      workflowId: id,
      versionNumber: 1,
      definition: { name: wf.name, steps: wf.steps },
      changeNote: 'Initial workflow definition',
      createdAt: now,
    });

    return ok(res, wf, 201);
  } catch (err) {
    return next(err);
  }
});

workflowsRouter.post(
  '/:id/execute',
  requireRoles('ORGANIZATION_OWNER', 'AI_BUILDER', 'WORKFLOW_OPERATOR'),
  async (req, res, next) => {
    try {
      const wf = store.workflows.get(String(req.params.id));
      if (!wf || wf.organizationId !== req.auth!.organizationId || wf.deletedAt) {
        throw Errors.notFound('Workflow');
      }
      const { input } = z.object({ input: z.string().min(1).max(4000) }).parse(req.body);
      const agentStep = wf.steps.find((s) => s.stepType === 'agent' && s.config.agentId);
      const orgAgents = Array.from(store.agents.values()).filter(
        (a) => a.organizationId === wf.organizationId && !a.deletedAt
      );
      const agentId = (agentStep?.config.agentId as string) || orgAgents[0]?.id;
      if (!agentId) {
        throw Errors.badRequest('No active agent configured for this workflow.');
      }

      const execution = await startAgentExecution({
        organizationId: wf.organizationId,
        userId: req.auth!.userId,
        userRole: req.auth!.role!,
        agentId,
        message: `[Workflow: ${wf.name}] ${input}`,
        correlationId: res.locals.requestId,
      });

      return ok(res, { workflowId: wf.id, workflowVersion: wf.currentVersion, execution }, 201);
    } catch (err) {
      return next(err);
    }
  }
);
