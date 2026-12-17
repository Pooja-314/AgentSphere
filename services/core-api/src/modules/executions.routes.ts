import { Router } from 'express';
import { z } from 'zod';
import { Errors } from '../lib/errors';
import { ok, paginate } from '../lib/response';
import { authenticate, requireApiKeyScope, requireRoles, requireTenant } from '../middleware/auth';
import {
  cancelExecution,
  resolveApprovalRequest,
  startAgentExecution,
} from '../orchestration/orchestrator';
import { store } from '../store/dataStore';

export const executionsRouter = Router();
export const approvalsRouter = Router();

executionsRouter.use(authenticate, requireTenant);
approvalsRouter.use(authenticate, requireTenant);

// ==================== EXECUTIONS & TRACES ====================

executionsRouter.get('/', (req, res) => {
  const orgId = req.auth!.organizationId!;
  let items = Array.from(store.executions.values()).filter((e) => e.organizationId === orgId);

  if (req.query.agentId) items = items.filter((e) => e.agentId === req.query.agentId);
  if (req.query.status) items = items.filter((e) => e.status === req.query.status);
  if (req.query.userId) items = items.filter((e) => e.userId === req.query.userId);
  if (req.query.provider) items = items.filter((e) => e.modelProvider === req.query.provider);
  if (req.query.fromDate) {
    const fromMs = new Date(String(req.query.fromDate)).getTime();
    if (!Number.isNaN(fromMs)) {
      items = items.filter((e) => new Date(e.createdAt).getTime() >= fromMs);
    }
  }

  items.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const paged = paginate(items, Number(req.query.page), Number(req.query.pageSize));
  return ok(res, paged.items, 200, paged.meta);
});

executionsRouter.post(
  '/',
  requireRoles('ORGANIZATION_OWNER', 'AI_BUILDER', 'WORKFLOW_OPERATOR'),
  requireApiKeyScope('executions:run'),
  async (req, res, next) => {
    try {
      const body = z
        .object({
          agentId: z.string().uuid(),
          message: z.string().min(1).max(8000),
          idempotencyKey: z.string().max(128).optional(),
          promptVersionId: z.string().uuid().optional(),
          simulateFailure: z.enum(['none', 'timeout', 'outage', 'malformed']).optional(),
          forceMaxSteps: z.number().int().min(1).max(20).optional(),
        })
        .parse(req.body);

      const execution = await startAgentExecution({
        organizationId: req.auth!.organizationId!,
        userId: req.auth!.userId,
        userRole: req.auth!.role!,
        agentId: body.agentId,
        message: body.message,
        idempotencyKey: body.idempotencyKey || (req.headers['idempotency-key'] as string),
        correlationId: res.locals.requestId,
        promptVersionId: body.promptVersionId,
        simulateFailure: body.simulateFailure,
        forceMaxSteps: body.forceMaxSteps,
      });

      const steps = Array.from(store.executionSteps.values())
        .filter((s) => s.executionId === execution.id)
        .sort((a, b) => a.stepIndex - b.stepIndex);
      const events = Array.from(store.executionEvents.values())
        .filter((e) => e.executionId === execution.id)
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
      const approvals = Array.from(store.approvalRequests.values()).filter(
        (a) => a.executionId === execution.id
      );

      return ok(res, { ...execution, steps, events, approvals }, 201);
    } catch (err) {
      return next(err);
    }
  }
);

executionsRouter.get('/:id', (req, res, next) => {
  const execution = store.executions.get(String(req.params.id));
  if (!execution || execution.organizationId !== req.auth!.organizationId) {
    return next(Errors.notFound('Execution'));
  }
  const steps = Array.from(store.executionSteps.values())
    .filter((s) => s.executionId === execution.id && s.organizationId === req.auth!.organizationId)
    .sort((a, b) => a.stepIndex - b.stepIndex);
  const events = Array.from(store.executionEvents.values())
    .filter((e) => e.executionId === execution.id && e.organizationId === req.auth!.organizationId)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const approvals = Array.from(store.approvalRequests.values()).filter(
    (a) => a.executionId === execution.id && a.organizationId === req.auth!.organizationId
  );

  return ok(res, { ...execution, steps, events, approvals });
});

executionsRouter.post(
  '/:id/cancel',
  requireRoles('ORGANIZATION_OWNER', 'AI_BUILDER', 'WORKFLOW_OPERATOR'),
  (req, res, next) => {
    try {
      const updated = cancelExecution(
        req.auth!.organizationId!,
        String(req.params.id),
        req.auth!.userId
      );
      return ok(res, updated);
    } catch (err) {
      return next(err);
    }
  }
);

// ==================== HUMAN APPROVAL CENTER ====================

approvalsRouter.get('/', (req, res) => {
  const orgId = req.auth!.organizationId!;
  let items = Array.from(store.approvalRequests.values()).filter(
    (a) => a.organizationId === orgId
  );
  if (req.query.status) {
    items = items.filter((a) => a.status === req.query.status);
  }
  items.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const enriched = items.map((a) => ({
    ...a,
    events: Array.from(store.approvalEvents.values())
      .filter((e) => e.approvalRequestId === a.id)
      .sort((x, y) => x.createdAt.localeCompare(y.createdAt)),
  }));
  return ok(res, enriched);
});

approvalsRouter.post(
  '/:id/approve',
  requireRoles('ORGANIZATION_OWNER', 'AI_BUILDER'),
  async (req, res, next) => {
    try {
      const { comment } = z.object({ comment: z.string().max(500).optional() }).parse(req.body || {});
      const result = await resolveApprovalRequest({
        organizationId: req.auth!.organizationId!,
        approvalId: String(req.params.id),
        actorUserId: req.auth!.userId,
        actorRole: req.auth!.role!,
        decision: 'APPROVED',
        comment,
      });
      return ok(res, result);
    } catch (err) {
      return next(err);
    }
  }
);

approvalsRouter.post(
  '/:id/reject',
  requireRoles('ORGANIZATION_OWNER', 'AI_BUILDER'),
  async (req, res, next) => {
    try {
      const { comment } = z.object({ comment: z.string().max(500).optional() }).parse(req.body || {});
      const result = await resolveApprovalRequest({
        organizationId: req.auth!.organizationId!,
        approvalId: String(req.params.id),
        actorUserId: req.auth!.userId,
        actorRole: req.auth!.role!,
        decision: 'REJECTED',
        comment,
      });
      return ok(res, result);
    } catch (err) {
      return next(err);
    }
  }
);
