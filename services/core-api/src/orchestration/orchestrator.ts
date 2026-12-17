import { v4 as uuidv4 } from 'uuid';
import { env } from '../config/env';
import { redactSecrets } from '../lib/crypto';
import { Errors } from '../lib/errors';
import { callInferenceGateway } from '../lib/gatewayClient';
import { store } from '../store/dataStore';
import { pgRepo } from '../store/postgresPersistence';
import {
  ApprovalRequestRecord,
  ExecutionRecord,
  Role,
} from '../store/types';
import { recordTokenUsageAndSpend, reserveExecutionQuota } from './quotaManager';
import { executeRegisteredTool, searchTenantKnowledgeLocal } from './toolExecutor';

export interface StartExecutionParams {
  organizationId: string;
  userId: string;
  userRole: Role;
  agentId: string;
  message: string;
  idempotencyKey?: string;
  correlationId: string;
  promptVersionId?: string;
  simulateFailure?: 'none' | 'timeout' | 'outage' | 'malformed';
  forceMaxSteps?: number;
}

function addEvent(
  execution: ExecutionRecord,
  eventType: string,
  message: string,
  payload: Record<string, unknown> = {}
) {
  const id = uuidv4();
  const ev = {
    id,
    organizationId: execution.organizationId,
    executionId: execution.id,
    eventType,
    message,
    payload: redactSecrets(payload) as Record<string, unknown>,
    createdAt: new Date().toISOString(),
  };
  store.executionEvents.set(id, ev);
  void pgRepo.createExecutionEvent(ev);
}

function addStep(
  execution: ExecutionRecord,
  stepType: string,
  status: string,
  opts: {
    toolName?: string;
    inputData?: unknown;
    outputData?: unknown;
    latencyMs?: number;
    tokensUsed?: number;
    errorMessage?: string;
  } = {}
) {
  const stepIndex = execution.stepCount;
  execution.stepCount += 1;
  const id = uuidv4();
  const step = {
    id,
    organizationId: execution.organizationId,
    executionId: execution.id,
    stepIndex,
    stepType,
    status,
    toolName: opts.toolName,
    inputData: redactSecrets(opts.inputData),
    outputData: redactSecrets(opts.outputData),
    latencyMs: opts.latencyMs ?? 0,
    tokensUsed: opts.tokensUsed ?? 0,
    errorMessage: opts.errorMessage,
    createdAt: new Date().toISOString(),
  };
  store.executionSteps.set(id, step);
  void pgRepo.createExecutionStep(step);
  return stepIndex;
}

export async function startAgentExecution(params: StartExecutionParams): Promise<ExecutionRecord> {
  const agent = store.agents.get(params.agentId);
  if (!agent || agent.organizationId !== params.organizationId || agent.deletedAt) {
    throw Errors.notFound('Agent');
  }

  // 1. Idempotency check (prevent duplicate execution of same idempotencyKey)
  const idempotencyKey = params.idempotencyKey || uuidv4();
  const existing = Array.from(store.executions.values()).find(
    (e) => e.organizationId === params.organizationId && e.idempotencyKey === idempotencyKey
  );
  if (existing) {
    return existing;
  }

  // 2. Transactional quota check & reservation
  const { warnings } = await reserveExecutionQuota(params.organizationId, 250);

  // 3. Resolve exact pinned prompt version
  let resolvedSystemPrompt = agent.systemInstructions;
  let resolvedPromptVersionId = params.promptVersionId;
  if (params.promptVersionId) {
    const pv = store.promptVersions.get(params.promptVersionId);
    if (!pv || pv.organizationId !== params.organizationId) {
      throw Errors.notFound('Prompt version');
    }
    resolvedSystemPrompt = pv.content;
  } else if (agent.activePromptId) {
    const prompt = store.prompts.get(agent.activePromptId);
    if (prompt?.publishedVersionId) {
      const pv = store.promptVersions.get(prompt.publishedVersionId);
      if (pv) {
        resolvedSystemPrompt = pv.content;
        resolvedPromptVersionId = pv.id;
      }
    }
  }

  const now = new Date().toISOString();
  const maxSteps = params.forceMaxSteps ?? Math.min(agent.maxSteps || env.defaultMaxSteps, 20);
  const execution: ExecutionRecord = {
    id: uuidv4(),
    organizationId: params.organizationId,
    agentId: agent.id,
    userId: params.userId,
    agentVersion: agent.currentVersion,
    promptVersionId: resolvedPromptVersionId,
    idempotencyKey,
    correlationId: params.correlationId,
    status: 'CREATED',
    inputPayload: { message: params.message },
    modelProvider: agent.modelProvider,
    modelIdentifier: agent.modelIdentifier,
    stepCount: 0,
    maxSteps,
    inputTokens: 0,
    outputTokens: 0,
    totalTokens: 0,
    estimatedCost: 0,
    startedAt: now,
    createdAt: now,
    updatedAt: now,
    executedToolKeys: [],
  };
  store.executions.set(execution.id, execution);
  await pgRepo.upsertExecution(execution);
  addEvent(execution, 'CREATED', 'Execution created', { warnings });

  // Transition: CREATED -> VALIDATING -> QUEUED -> RUNNING
  execution.status = 'VALIDATING';
  addEvent(execution, 'VALIDATING', 'Validated agent configuration, prompt version, and quotas');
  execution.status = 'QUEUED';
  addEvent(execution, 'QUEUED', 'Queued for bounded multi-step orchestration');
  execution.status = 'RUNNING';
  addEvent(execution, 'RUNNING', 'Orchestrator started execution loop');

  const finalExec = await runOrchestrationLoop(execution, {
    agentSystemPrompt: resolvedSystemPrompt,
    userRole: params.userRole,
    simulateFailure: params.simulateFailure || 'none',
  });
  await pgRepo.upsertExecution(finalExec);
  return finalExec;
}

async function runOrchestrationLoop(
  execution: ExecutionRecord,
  opts: {
    agentSystemPrompt: string;
    userRole: Role;
    simulateFailure?: 'none' | 'timeout' | 'outage' | 'malformed';
    resumedToolOutput?: Record<string, unknown>;
  }
): Promise<ExecutionRecord> {
  const agent = store.agents.get(execution.agentId)!;
  const startTime = Date.now();
  const maxDurationMs = agent.maxExecutionMs || env.defaultExecutionTimeoutMs;
  const maxTokens = agent.maxTokensPerRun || env.defaultMaxTokensPerExecution;

  // Provider fallback lookup
  const providerCfg = Array.from(store.providerConfigs.values()).find(
    (p) => p.organizationId === execution.organizationId && p.providerCode === agent.modelProvider
  );
  const fallbackProvider = providerCfg?.fallbackProvider || (agent.modelProvider !== 'mock' ? 'mock' : undefined);

  // Authorized tools for this agent
  const agentTools = Array.from(store.tools.values()).filter(
    (t) =>
      t.organizationId === execution.organizationId &&
      t.isEnabled &&
      agent.authorizedToolIds.includes(t.id)
  );

  // Step A: Tenant-scoped RAG retrieval if agent has attached knowledge sources
  let retrievedContext: Array<Record<string, unknown>> = [];
  if (agent.knowledgeSourceIds.length > 0 && !opts.resumedToolOutput) {
    const t0 = Date.now();
    const hits = searchTenantKnowledgeLocal(
      execution.organizationId,
      String(execution.inputPayload.message || ''),
      agent.knowledgeSourceIds,
      3
    );
    retrievedContext = hits;
    addStep(execution, 'KNOWLEDGE_RETRIEVAL', 'COMPLETED', {
      inputData: {
        query: execution.inputPayload.message,
        knowledgeSourceIds: agent.knowledgeSourceIds,
      },
      outputData: { count: hits.length, citations: hits.map((h) => h.filename) },
      latencyMs: Date.now() - t0,
    });
  }

  const messages: Array<{ role: 'system' | 'user' | 'assistant' | 'tool'; content: string }> = [
    { role: 'user', content: String(execution.inputPayload.message || '') },
  ];
  if (opts.resumedToolOutput) {
    messages.push({
      role: 'tool',
      content: JSON.stringify(opts.resumedToolOutput),
    });
  }

  let loopGuardCount = 0;

  while (execution.status === 'RUNNING') {
    // Bound 1: Maximum steps (prevents runaway / infinite loops)
    if (execution.stepCount >= execution.maxSteps) {
      execution.status = 'LIMIT_EXCEEDED';
      execution.errorMessage = `Maximum step limit (${execution.maxSteps}) reached. Execution halted to prevent runaway loop.`;
      execution.completedAt = new Date().toISOString();
      execution.updatedAt = execution.completedAt;
      addEvent(execution, 'LIMIT_EXCEEDED', execution.errorMessage);
      store.recordAudit({
        organizationId: execution.organizationId,
        actorUserId: execution.userId,
        action: 'EXECUTION_STEP_LIMIT_EXCEEDED',
        resourceType: 'Execution',
        resourceId: execution.id,
        outcome: 'FAILED',
        correlationId: execution.correlationId,
        metadata: { stepCount: execution.stepCount, maxSteps: execution.maxSteps },
      });
      return execution;
    }

    // Bound 2: Execution timeout
    if (Date.now() - startTime > maxDurationMs) {
      execution.status = 'TIMED_OUT';
      execution.errorMessage = `Execution exceeded maximum duration (${maxDurationMs}ms).`;
      execution.completedAt = new Date().toISOString();
      execution.updatedAt = execution.completedAt;
      addEvent(execution, 'TIMED_OUT', execution.errorMessage);
      return execution;
    }

    // Bound 3: Token limit per execution
    if (execution.totalTokens >= maxTokens) {
      execution.status = 'LIMIT_EXCEEDED';
      execution.errorMessage = `Execution exceeded maximum token budget (${maxTokens} tokens).`;
      execution.completedAt = new Date().toISOString();
      execution.updatedAt = execution.completedAt;
      addEvent(execution, 'LIMIT_EXCEEDED', execution.errorMessage);
      return execution;
    }

    // Invoke Inference Gateway
    let modelRes;
    try {
      modelRes = await callInferenceGateway({
        requestId: execution.correlationId,
        tenantId: execution.organizationId,
        provider: agent.modelProvider,
        fallbackProvider,
        model: agent.modelIdentifier,
        systemPrompt: opts.agentSystemPrompt,
        messages,
        tools: agentTools.map((t) => ({
          name: t.slug,
          description: t.description,
          input_schema: t.inputSchema,
        })),
        retrievedContext,
        temperature: agent.temperature,
        maxOutputTokens: agent.maxOutputTokens,
        simulateFailure: loopGuardCount === 0 ? opts.simulateFailure : 'none',
      });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Model invocation failed';
      execution.status = 'FAILED';
      execution.errorMessage = message;
      execution.completedAt = new Date().toISOString();
      execution.updatedAt = execution.completedAt;
      addStep(execution, 'MODEL_INVOCATION', 'FAILED', { errorMessage: message });
      addEvent(execution, 'FAILED', message);
      return execution;
    }

    execution.inputTokens += modelRes.usage.input_tokens;
    execution.outputTokens += modelRes.usage.output_tokens;
    execution.totalTokens += modelRes.usage.total_tokens;
    execution.estimatedCost = Number(
      (execution.estimatedCost + modelRes.usage.estimated_cost_usd).toFixed(6)
    );
    execution.modelProvider = modelRes.provider;
    execution.modelIdentifier = modelRes.model;

    await recordTokenUsageAndSpend({
      organizationId: execution.organizationId,
      executionId: execution.id,
      provider: modelRes.provider,
      model: modelRes.model,
      inputTokens: modelRes.usage.input_tokens,
      outputTokens: modelRes.usage.output_tokens,
      totalTokens: modelRes.usage.total_tokens,
      estimatedCost: modelRes.usage.estimated_cost_usd,
      isEstimated: modelRes.usage.is_estimated,
    });

    if (modelRes.fallback_used) {
      addEvent(execution, 'PROVIDER_FALLBACK', `Fallback triggered to ${modelRes.provider}`, {
        reason: modelRes.fallback_reason,
      });
    }

    addStep(execution, 'MODEL_INVOCATION', 'COMPLETED', {
      inputData: { messageCount: messages.length, provider: modelRes.provider },
      outputData: {
        contentPreview: modelRes.content.slice(0, 300),
        toolCallCount: modelRes.tool_calls.length,
        safetyFlags: modelRes.safety_flags,
        fallbackUsed: modelRes.fallback_used,
      },
      latencyMs: modelRes.latency_ms,
      tokensUsed: modelRes.usage.total_tokens,
    });

    // If model proposed a tool call, validate & execute (or pause for human approval!)
    if (modelRes.tool_calls && modelRes.tool_calls.length > 0) {
      if (execution.stepCount >= execution.maxSteps) {
        execution.status = 'LIMIT_EXCEEDED';
        execution.errorMessage = `Maximum step limit (${execution.maxSteps}) reached before tool execution. Execution halted to prevent runaway loop.`;
        execution.completedAt = new Date().toISOString();
        execution.updatedAt = execution.completedAt;
        addEvent(execution, 'LIMIT_EXCEEDED', execution.errorMessage);
        return execution;
      }
      const proposal = modelRes.tool_calls[0];
      const toolRecord = agentTools.find((t) => t.slug === proposal.tool_name);

      if (!toolRecord) {
        execution.status = 'FAILED';
        execution.errorMessage = `Model attempted unauthorized or unregistered tool '${proposal.tool_name}'.`;
        execution.completedAt = new Date().toISOString();
        execution.updatedAt = execution.completedAt;
        addStep(execution, 'TOOL_CALL', 'REJECTED', {
          toolName: proposal.tool_name,
          inputData: proposal.arguments,
          errorMessage: execution.errorMessage,
        });
        addEvent(execution, 'TOOL_REJECTED', execution.errorMessage);
        return execution;
      }

      const toolIdemKey = `${execution.id}:step:${execution.stepCount}:${toolRecord.slug}`;

      // Human approval pause gate for sensitive tools
      if (toolRecord.requiresApproval) {
        const expiresAt = new Date(
          Date.now() + env.approvalExpirationMinutes * 60 * 1000
        ).toISOString();
        const approval: ApprovalRequestRecord = {
          id: uuidv4(),
          organizationId: execution.organizationId,
          executionId: execution.id,
          agentId: agent.id,
          agentName: agent.name,
          stepIndex: execution.stepCount,
          toolName: toolRecord.slug,
          actionSummary: `Execute sensitive tool '${toolRecord.name}' (${toolRecord.riskLevel} risk)`,
          inputSummary: redactSecrets(proposal.arguments) as Record<string, unknown>,
          riskLevel: toolRecord.riskLevel,
          status: 'PENDING',
          expiresAt,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        };
        store.approvalRequests.set(approval.id, approval);
        await pgRepo.upsertApprovalRequest(approval);

        const evId = uuidv4();
        const apEv = {
          id: evId,
          organizationId: execution.organizationId,
          approvalRequestId: approval.id,
          actorUserId: execution.userId,
          action: 'CREATED' as const,
          comment: 'Execution paused pending human approval.',
          createdAt: new Date().toISOString(),
        };
        store.approvalEvents.set(evId, apEv);
        await pgRepo.createApprovalEvent(apEv);

        execution.status = 'WAITING_FOR_APPROVAL';
        execution.pendingToolCall = {
          toolName: toolRecord.slug,
          arguments: proposal.arguments,
          toolIdempotencyKey: toolIdemKey,
        };
        execution.updatedAt = new Date().toISOString();
        addEvent(execution, 'WAITING_FOR_APPROVAL', `Paused for approval ${approval.id}`, {
          approvalRequestId: approval.id,
          toolName: toolRecord.slug,
        });
        return execution;
      }

      // Execute safe/authorized tool
      const t0 = Date.now();
      try {
        const { output } = await executeRegisteredTool({
          organizationId: execution.organizationId,
          userId: execution.userId,
          userRole: opts.userRole,
          agentAuthorizedToolIds: agent.authorizedToolIds,
          toolSlug: toolRecord.slug,
          args: proposal.arguments,
          idempotencyKey: toolIdemKey,
          correlationId: execution.correlationId,
        });
        execution.executedToolKeys.push(toolIdemKey);
        addStep(execution, 'TOOL_CALL', 'COMPLETED', {
          toolName: toolRecord.slug,
          inputData: proposal.arguments,
          outputData: output,
          latencyMs: Date.now() - t0,
        });
        // If input explicitly simulates an infinite loop, do not append tool message so loop hits maxSteps
        if (!/loop_forever/i.test(String(execution.inputPayload.message || ''))) {
          messages.push({ role: 'tool', content: JSON.stringify(output) });
        }
        loopGuardCount += 1;
        continue;
      } catch (err: unknown) {
        const errMsg = err instanceof Error ? err.message : 'Tool execution error';
        execution.status = 'FAILED';
        execution.errorMessage = errMsg;
        execution.completedAt = new Date().toISOString();
        execution.updatedAt = execution.completedAt;
        addStep(execution, 'TOOL_CALL', 'FAILED', {
          toolName: toolRecord.slug,
          inputData: proposal.arguments,
          errorMessage: errMsg,
        });
        addEvent(execution, 'TOOL_FAILED', errMsg);
        return execution;
      }
    }

    // No more tool calls -> Complete execution!
    execution.status = 'COMPLETED';
    execution.outputPayload = {
      response: modelRes.content,
      citations: modelRes.citations,
      safetyFlags: modelRes.safety_flags,
      fallbackUsed: modelRes.fallback_used,
    };
    execution.completedAt = new Date().toISOString();
    execution.updatedAt = execution.completedAt;
    addEvent(execution, 'COMPLETED', 'Execution completed successfully');
    return execution;
  }

  return execution;
}

/**
 * Resolves a human approval request with concurrency lock so concurrent approvals cannot double-execute.
 */
export async function resolveApprovalRequest(params: {
  organizationId: string;
  approvalId: string;
  actorUserId: string;
  actorRole: Role;
  decision: 'APPROVED' | 'REJECTED';
  comment?: string;
}): Promise<{ approval: ApprovalRequestRecord; execution: ExecutionRecord }> {
  return store.withLock(`approval:${params.approvalId}`, async () => {
    const approval = store.approvalRequests.get(params.approvalId);
    if (!approval || approval.organizationId !== params.organizationId) {
      throw Errors.notFound('Approval request');
    }

    const execution = store.executions.get(approval.executionId);
    if (!execution || execution.organizationId !== params.organizationId) {
      throw Errors.notFound('Execution');
    }

    if (approval.status !== 'PENDING') {
      throw Errors.conflict(
        `Approval request is already '${approval.status}' and cannot be modified.`,
        'APPROVAL_ALREADY_RESOLVED'
      );
    }

    // Check expiration before approving
    if (new Date(approval.expiresAt).getTime() < Date.now()) {
      approval.status = 'EXPIRED';
      approval.resolvedAt = new Date().toISOString();
      approval.updatedAt = approval.resolvedAt;
      const expEvId = uuidv4();
      store.approvalEvents.set(expEvId, {
        id: expEvId,
        organizationId: params.organizationId,
        approvalRequestId: approval.id,
        actorUserId: params.actorUserId,
        action: 'EXPIRED',
        comment: 'Approval request expired before resolution.',
        createdAt: approval.resolvedAt,
      });
      execution.status = 'CANCELLED';
      execution.errorMessage = 'Approval request expired; sensitive action was not executed.';
      execution.completedAt = approval.resolvedAt;
      execution.updatedAt = approval.resolvedAt;
      addEvent(execution, 'APPROVAL_EXPIRED', execution.errorMessage);
      throw Errors.conflict('Approval request has expired and cannot be executed.', 'APPROVAL_EXPIRED');
    }

    const now = new Date().toISOString();
    approval.status = params.decision;
    approval.resolvedAt = now;
    approval.updatedAt = now;
    await pgRepo.upsertApprovalRequest(approval);

    const evId = uuidv4();
    const resEv = {
      id: evId,
      organizationId: params.organizationId,
      approvalRequestId: approval.id,
      actorUserId: params.actorUserId,
      action: params.decision,
      comment: params.comment,
      createdAt: now,
    };
    store.approvalEvents.set(evId, resEv);
    await pgRepo.createApprovalEvent(resEv);

    store.recordAudit({
      organizationId: params.organizationId,
      actorUserId: params.actorUserId,
      action: `APPROVAL_${params.decision}`,
      resourceType: 'ApprovalRequest',
      resourceId: approval.id,
      outcome: 'SUCCESS',
      metadata: { executionId: execution.id, toolName: approval.toolName },
    });

    if (params.decision === 'REJECTED') {
      execution.status = 'CANCELLED';
      execution.pendingToolCall = undefined;
      execution.errorMessage = `Sensitive action '${approval.toolName}' rejected by human reviewer.`;
      execution.completedAt = now;
      execution.updatedAt = now;
      addEvent(execution, 'APPROVAL_REJECTED', execution.errorMessage, {
        actorUserId: params.actorUserId,
      });
      return { approval, execution };
    }

    // APPROVED: Resume execution from persisted state without repeating prior side effects
    execution.status = 'RUNNING';
    execution.updatedAt = now;
    addEvent(execution, 'APPROVAL_APPROVED', `Approved by user ${params.actorUserId}; resuming execution`);

    const pending = execution.pendingToolCall;
    execution.pendingToolCall = undefined;
    const agent = store.agents.get(execution.agentId)!;

    if (pending && !execution.executedToolKeys.includes(pending.toolIdempotencyKey)) {
      const t0 = Date.now();
      const { output } = await executeRegisteredTool({
        organizationId: execution.organizationId,
        userId: params.actorUserId,
        userRole: params.actorRole,
        agentAuthorizedToolIds: agent.authorizedToolIds,
        toolSlug: pending.toolName,
        args: pending.arguments,
        idempotencyKey: pending.toolIdempotencyKey,
        correlationId: execution.correlationId,
      });
      execution.executedToolKeys.push(pending.toolIdempotencyKey);
      addStep(execution, 'APPROVED_TOOL_CALL', 'COMPLETED', {
        toolName: pending.toolName,
        inputData: pending.arguments,
        outputData: output,
        latencyMs: Date.now() - t0,
      });

      const updated = await runOrchestrationLoop(execution, {
        agentSystemPrompt: agent.systemInstructions,
        userRole: params.actorRole,
        resumedToolOutput: output,
      });
      await pgRepo.upsertExecution(updated);
      return { approval, execution: updated };
    }

    return { approval, execution };
  });
}

export function cancelExecution(organizationId: string, executionId: string, actorUserId: string) {
  const execution = store.executions.get(executionId);
  if (!execution || execution.organizationId !== organizationId) {
    throw Errors.notFound('Execution');
  }
  if (['COMPLETED', 'FAILED', 'CANCELLED', 'TIMED_OUT', 'LIMIT_EXCEEDED'].includes(execution.status)) {
    throw Errors.conflict(`Execution is already in terminal state '${execution.status}'.`);
  }
  execution.status = 'CANCELLED';
  execution.pendingToolCall = undefined;
  execution.completedAt = new Date().toISOString();
  execution.updatedAt = execution.completedAt;
  execution.errorMessage = 'Execution cancelled by operator.';
  addEvent(execution, 'CANCELLED', 'Execution cancelled by user', { actorUserId });
  return execution;
}
