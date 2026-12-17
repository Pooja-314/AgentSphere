import { Prisma, PrismaClient } from '@prisma/client';
import { env } from '../config/env';
import { Errors } from '../lib/errors';
import { logger } from '../lib/logger';
import { getPrisma, withTenantTransaction } from '../lib/prisma';
import {
  AgentRecord,
  AgentVersionRecord,
  ApiKeyRecord,
  ApprovalEventRecord,
  ApprovalRequestRecord,
  AuditLogRecord,
  BillingRecord,
  DocumentChunkRecord,
  DocumentRecord,
  EncryptedSecretRecord,
  ExecutionEventRecord,
  ExecutionRecord,
  ExecutionStepRecord,
  IngestionJobRecord,
  InvitationRecord,
  KnowledgeSourceRecord,
  OrganizationMemberRecord,
  OrganizationRecord,
  PromptRecord,
  PromptVersionRecord,
  ProviderConfigRecord,
  RefreshTokenRecord,
  ReleaseRecord,
  Role,
  SubscriptionRecord,
  TokenUsageRecord,
  ToolRecord,
  UsageQuotaRecord,
  UserRecord,
  WorkflowDefinitionRecord,
  WorkflowVersionRecord,
} from './types';

function isPgEnabled(): boolean {
  return env.dataBackend === 'prisma' && Boolean(env.databaseUrl);
}

/**
 * PostgreSQL Prisma persistence repository covering all 33 models.
 * Every tenant-owned operation executes inside `withTenantTransaction` (setting SET LOCAL app.current_tenant_id).
 */
export const pgRepo = {
  isEnabled: isPgEnabled,

  async upsertUser(u: UserRecord) {
    if (!isPgEnabled()) return;
    const prisma = getPrisma();
    await prisma.user.upsert({
      where: { id: u.id },
      update: {
        fullName: u.fullName,
        isPlatformAdmin: u.isPlatformAdmin,
        isActive: u.isActive,
        lastLoginAt: u.lastLoginAt ? new Date(u.lastLoginAt) : null,
      },
      create: {
        id: u.id,
        email: u.email,
        passwordHash: u.passwordHash,
        fullName: u.fullName,
        isPlatformAdmin: u.isPlatformAdmin,
        isActive: u.isActive,
        lastLoginAt: u.lastLoginAt ? new Date(u.lastLoginAt) : null,
      },
    });
  },

  async upsertOrganization(o: OrganizationRecord) {
    if (!isPgEnabled()) return;
    const prisma = getPrisma();
    await prisma.organization.upsert({
      where: { id: o.id },
      update: { name: o.name, description: o.description, isActive: o.isActive },
      create: {
        id: o.id,
        name: o.name,
        slug: o.slug,
        description: o.description,
        isActive: o.isActive,
      },
    });
  },

  async upsertMember(m: OrganizationMemberRecord) {
    if (!isPgEnabled()) return;
    const prisma = getPrisma();
    await prisma.organizationMember.upsert({
      where: { organizationId_userId: { organizationId: m.organizationId, userId: m.userId } },
      update: { role: m.role },
      create: {
        id: m.id,
        organizationId: m.organizationId,
        userId: m.userId,
        role: m.role,
      },
    });
  },

  async upsertInvitation(inv: InvitationRecord) {
    if (!isPgEnabled()) return;
    const prisma = getPrisma();
    await prisma.invitation.upsert({
      where: { id: inv.id },
      update: {
        status: inv.status,
        acceptedAt: inv.acceptedAt ? new Date(inv.acceptedAt) : null,
      },
      create: {
        id: inv.id,
        organizationId: inv.organizationId,
        email: inv.email,
        role: inv.role,
        tokenHash: inv.tokenHash,
        status: inv.status,
        invitedById: inv.invitedById,
        expiresAt: new Date(inv.expiresAt),
      },
    });
  },

  async upsertRefreshToken(rt: RefreshTokenRecord) {
    if (!isPgEnabled()) return;
    const prisma = getPrisma();
    await prisma.refreshToken.upsert({
      where: { id: rt.id },
      update: {
        revokedAt: rt.revokedAt ? new Date(rt.revokedAt) : null,
        replacedById: rt.replacedById ?? null,
      },
      create: {
        id: rt.id,
        userId: rt.userId,
        tokenHash: rt.tokenHash,
        familyId: rt.familyId,
        userAgent: rt.userAgent ?? null,
        ipAddress: rt.ipAddress ?? null,
        expiresAt: new Date(rt.expiresAt),
        revokedAt: rt.revokedAt ? new Date(rt.revokedAt) : null,
        replacedById: rt.replacedById ?? null,
      },
    });
  },

  async upsertAgent(a: AgentRecord) {
    if (!isPgEnabled()) return;
    await withTenantTransaction(a.organizationId, async (tx) => {
      await tx.agent.upsert({
        where: { id: a.id },
        update: {
          name: a.name,
          description: a.description,
          systemInstructions: a.systemInstructions,
          modelProvider: a.modelProvider,
          modelIdentifier: a.modelIdentifier,
          temperature: a.temperature,
          maxOutputTokens: a.maxOutputTokens,
          maxSteps: a.maxSteps,
          maxExecutionMs: a.maxExecutionMs,
          maxTokensPerRun: a.maxTokensPerRun,
          requiresApproval: a.requiresApproval,
          knowledgeSourceIds: a.knowledgeSourceIds,
          authorizedToolIds: a.authorizedToolIds,
          activePromptId: a.activePromptId ?? null,
          activePromptVersion: a.activePromptVersion ?? null,
          currentVersion: a.currentVersion,
          status: a.status,
          deletedAt: a.deletedAt ? new Date(a.deletedAt) : null,
        },
        create: {
          id: a.id,
          organizationId: a.organizationId,
          name: a.name,
          description: a.description,
          systemInstructions: a.systemInstructions,
          modelProvider: a.modelProvider,
          modelIdentifier: a.modelIdentifier,
          temperature: a.temperature,
          maxOutputTokens: a.maxOutputTokens,
          maxSteps: a.maxSteps,
          maxExecutionMs: a.maxExecutionMs,
          maxTokensPerRun: a.maxTokensPerRun,
          requiresApproval: a.requiresApproval,
          knowledgeSourceIds: a.knowledgeSourceIds,
          authorizedToolIds: a.authorizedToolIds,
          activePromptId: a.activePromptId ?? null,
          activePromptVersion: a.activePromptVersion ?? null,
          currentVersion: a.currentVersion,
          status: a.status,
        },
      });
    });
  },

  async createAgentVersion(v: AgentVersionRecord) {
    if (!isPgEnabled()) return;
    await withTenantTransaction(v.organizationId, async (tx) => {
      await tx.agentVersion.upsert({
        where: { agentId_versionNumber: { agentId: v.agentId, versionNumber: v.versionNumber } },
        update: {},
        create: {
          id: v.id,
          organizationId: v.organizationId,
          agentId: v.agentId,
          versionNumber: v.versionNumber,
          snapshot: v.snapshot as Prisma.InputJsonValue,
          changeNote: v.changeNote,
          releaseTag: v.releaseTag ?? null,
        },
      });
    });
  },

  async upsertPrompt(p: PromptRecord) {
    if (!isPgEnabled()) return;
    await withTenantTransaction(p.organizationId, async (tx) => {
      await tx.prompt.upsert({
        where: { id: p.id },
        update: {
          name: p.name,
          description: p.description,
          publishedVersionId: p.publishedVersionId ?? null,
          deletedAt: p.deletedAt ? new Date(p.deletedAt) : null,
        },
        create: {
          id: p.id,
          organizationId: p.organizationId,
          name: p.name,
          description: p.description,
          publishedVersionId: p.publishedVersionId ?? null,
        },
      });
    });
  },

  async upsertPromptVersion(v: PromptVersionRecord) {
    if (!isPgEnabled()) return;
    await withTenantTransaction(v.organizationId, async (tx) => {
      await tx.promptVersion.upsert({
        where: { id: v.id },
        update: {
          status: v.status,
          releaseId: v.releaseId ?? null,
          approvedById: v.approvedById ?? null,
          publishedAt: v.publishedAt ? new Date(v.publishedAt) : null,
        },
        create: {
          id: v.id,
          organizationId: v.organizationId,
          promptId: v.promptId,
          versionNumber: v.versionNumber,
          content: v.content,
          variables: v.variables as Prisma.InputJsonValue,
          changeDescription: v.changeDescription,
          status: v.status,
          releaseId: v.releaseId ?? null,
          authorId: v.authorId,
          approvedById: v.approvedById ?? null,
          publishedAt: v.publishedAt ? new Date(v.publishedAt) : null,
        },
      });
    });
  },

  async upsertTool(t: ToolRecord) {
    if (!isPgEnabled()) return;
    await withTenantTransaction(t.organizationId, async (tx) => {
      await tx.toolRegistry.upsert({
        where: { id: t.id },
        update: {
          isEnabled: t.isEnabled,
          requiresApproval: t.requiresApproval,
          timeoutMs: t.timeoutMs,
          maxCallsPerRun: t.maxCallsPerRun,
          allowedDomains: t.allowedDomains,
        },
        create: {
          id: t.id,
          organizationId: t.organizationId,
          name: t.name,
          slug: t.slug,
          description: t.description,
          category: t.category,
          version: t.version,
          inputSchema: t.inputSchema as Prisma.InputJsonValue,
          outputSchema: t.outputSchema as Prisma.InputJsonValue,
          requiredRoles: t.requiredRoles,
          timeoutMs: t.timeoutMs,
          maxCallsPerRun: t.maxCallsPerRun,
          requiresApproval: t.requiresApproval,
          riskLevel: t.riskLevel,
          isIdempotent: t.isIdempotent,
          isEnabled: t.isEnabled,
          allowedDomains: t.allowedDomains,
        },
      });
    });
  },

  async upsertEncryptedSecret(s: EncryptedSecretRecord) {
    if (!isPgEnabled()) return;
    await withTenantTransaction(s.organizationId, async (tx) => {
      await tx.encryptedSecret.upsert({
        where: { organizationId_name: { organizationId: s.organizationId, name: s.name } },
        update: {
          ciphertext: s.ciphertext,
          iv: s.iv,
          authTag: s.authTag,
          keyVersion: s.keyVersion,
        },
        create: {
          id: s.id,
          organizationId: s.organizationId,
          name: s.name,
          ciphertext: s.ciphertext,
          iv: s.iv,
          authTag: s.authTag,
          keyVersion: s.keyVersion,
        },
      });
    });
  },

  async upsertKnowledgeSource(ks: KnowledgeSourceRecord) {
    if (!isPgEnabled()) return;
    await withTenantTransaction(ks.organizationId, async (tx) => {
      await tx.knowledgeSource.upsert({
        where: { id: ks.id },
        update: {
          name: ks.name,
          description: ks.description,
          chunkSize: ks.chunkSize,
          chunkOverlap: ks.chunkOverlap,
          deletedAt: ks.deletedAt ? new Date(ks.deletedAt) : null,
        },
        create: {
          id: ks.id,
          organizationId: ks.organizationId,
          name: ks.name,
          description: ks.description,
          chunkSize: ks.chunkSize,
          chunkOverlap: ks.chunkOverlap,
        },
      });
    });
  },

  async upsertDocument(d: DocumentRecord) {
    if (!isPgEnabled()) return;
    await withTenantTransaction(d.organizationId, async (tx) => {
      await tx.document.upsert({
        where: { id: d.id },
        update: {
          ingestionStatus: d.ingestionStatus,
          chunkCount: d.chunkCount,
          errorMessage: d.errorMessage ?? null,
          deletedAt: d.deletedAt ? new Date(d.deletedAt) : null,
        },
        create: {
          id: d.id,
          organizationId: d.organizationId,
          knowledgeSourceId: d.knowledgeSourceId,
          filename: d.filename,
          mimeType: d.mimeType,
          sizeBytes: d.sizeBytes,
          contentHash: d.contentHash,
          rawContent: d.rawContent,
          ingestionStatus: d.ingestionStatus,
          chunkCount: d.chunkCount,
          metadata: d.metadata as Prisma.InputJsonValue,
        },
      });
    });
  },

  async replaceDocumentChunks(
    organizationId: string,
    documentId: string,
    chunks: DocumentChunkRecord[]
  ) {
    if (!isPgEnabled()) return;
    await withTenantTransaction(organizationId, async (tx) => {
      await tx.documentChunk.deleteMany({ where: { organizationId, documentId } });
      if (chunks.length > 0) {
        await tx.documentChunk.createMany({
          data: chunks.map((c) => ({
            id: c.id,
            organizationId: c.organizationId,
            documentId: c.documentId,
            chunkIndex: c.chunkIndex,
            content: c.content,
            tokenEstimate: c.tokenEstimate,
            vectorId: c.vectorId ?? null,
            metadata: c.metadata as Prisma.InputJsonValue,
          })),
        });
      }
    });
  },

  async upsertIngestionJob(job: IngestionJobRecord) {
    if (!isPgEnabled()) return;
    await withTenantTransaction(job.organizationId, async (tx) => {
      await tx.ingestionJob.upsert({
        where: { id: job.id },
        update: {
          status: job.status,
          attempts: job.attempts,
          lastError: job.lastError ?? null,
          completedAt: job.completedAt ? new Date(job.completedAt) : null,
        },
        create: {
          id: job.id,
          organizationId: job.organizationId,
          documentId: job.documentId,
          idempotencyKey: job.idempotencyKey,
          status: job.status,
          attempts: job.attempts,
          maxAttempts: job.maxAttempts,
          startedAt: job.startedAt ? new Date(job.startedAt) : null,
          completedAt: job.completedAt ? new Date(job.completedAt) : null,
        },
      });
    });
  },

  async upsertWorkflow(wf: WorkflowDefinitionRecord) {
    if (!isPgEnabled()) return;
    await withTenantTransaction(wf.organizationId, async (tx) => {
      await tx.workflowDefinition.upsert({
        where: { id: wf.id },
        update: {
          name: wf.name,
          description: wf.description,
          currentVersion: wf.currentVersion,
          isActive: wf.isActive,
          deletedAt: wf.deletedAt ? new Date(wf.deletedAt) : null,
        },
        create: {
          id: wf.id,
          organizationId: wf.organizationId,
          name: wf.name,
          description: wf.description,
          currentVersion: wf.currentVersion,
          isActive: wf.isActive,
        },
      });
      await tx.workflowStep.deleteMany({
        where: { organizationId: wf.organizationId, workflowId: wf.id },
      });
      if (wf.steps.length > 0) {
        await tx.workflowStep.createMany({
          data: wf.steps.map((s) => ({
            id: s.id,
            organizationId: wf.organizationId,
            workflowId: wf.id,
            stepKey: s.stepKey,
            stepType: s.stepType,
            name: s.name,
            config: s.config as Prisma.InputJsonValue,
            dependsOn: s.dependsOn,
            conditionExpr: s.conditionExpr ?? null,
            orderIndex: s.orderIndex,
          })),
        });
      }
    });
  },

  async createWorkflowVersion(v: WorkflowVersionRecord) {
    if (!isPgEnabled()) return;
    await withTenantTransaction(v.organizationId, async (tx) => {
      await tx.workflowVersion.upsert({
        where: {
          workflowId_versionNumber: { workflowId: v.workflowId, versionNumber: v.versionNumber },
        },
        update: {},
        create: {
          id: v.id,
          organizationId: v.organizationId,
          workflowId: v.workflowId,
          versionNumber: v.versionNumber,
          definition: v.definition as Prisma.InputJsonValue,
          changeNote: v.changeNote,
        },
      });
    });
  },

  async upsertExecution(ex: ExecutionRecord) {
    if (!isPgEnabled()) return;
    await withTenantTransaction(ex.organizationId, async (tx) => {
      await tx.execution.upsert({
        where: { id: ex.id },
        update: {
          status: ex.status,
          outputPayload: (ex.outputPayload ?? Prisma.JsonNull) as Prisma.InputJsonValue,
          modelProvider: ex.modelProvider,
          modelIdentifier: ex.modelIdentifier,
          stepCount: ex.stepCount,
          inputTokens: ex.inputTokens,
          outputTokens: ex.outputTokens,
          totalTokens: ex.totalTokens,
          estimatedCost: ex.estimatedCost,
          errorMessage: ex.errorMessage ?? null,
          completedAt: ex.completedAt ? new Date(ex.completedAt) : null,
        },
        create: {
          id: ex.id,
          organizationId: ex.organizationId,
          agentId: ex.agentId,
          userId: ex.userId,
          agentVersion: ex.agentVersion,
          promptVersionId: ex.promptVersionId ?? null,
          idempotencyKey: ex.idempotencyKey,
          correlationId: ex.correlationId,
          status: ex.status,
          inputPayload: ex.inputPayload as Prisma.InputJsonValue,
          outputPayload: (ex.outputPayload ?? Prisma.JsonNull) as Prisma.InputJsonValue,
          modelProvider: ex.modelProvider,
          modelIdentifier: ex.modelIdentifier,
          stepCount: ex.stepCount,
          maxSteps: ex.maxSteps,
          inputTokens: ex.inputTokens,
          outputTokens: ex.outputTokens,
          totalTokens: ex.totalTokens,
          estimatedCost: ex.estimatedCost,
          errorMessage: ex.errorMessage ?? null,
          startedAt: ex.startedAt ? new Date(ex.startedAt) : null,
          completedAt: ex.completedAt ? new Date(ex.completedAt) : null,
        },
      });
    });
  },

  async createExecutionStep(s: ExecutionStepRecord) {
    if (!isPgEnabled()) return;
    await withTenantTransaction(s.organizationId, async (tx) => {
      await tx.executionStep.upsert({
        where: { executionId_stepIndex: { executionId: s.executionId, stepIndex: s.stepIndex } },
        update: { status: s.status },
        create: {
          id: s.id,
          organizationId: s.organizationId,
          executionId: s.executionId,
          stepIndex: s.stepIndex,
          stepType: s.stepType,
          status: s.status,
          toolName: s.toolName ?? null,
          inputData: (s.inputData ?? Prisma.JsonNull) as Prisma.InputJsonValue,
          outputData: (s.outputData ?? Prisma.JsonNull) as Prisma.InputJsonValue,
          latencyMs: s.latencyMs,
          tokensUsed: s.tokensUsed,
          errorMessage: s.errorMessage ?? null,
        },
      });
    });
  },

  async createExecutionEvent(e: ExecutionEventRecord) {
    if (!isPgEnabled()) return;
    await withTenantTransaction(e.organizationId, async (tx) => {
      await tx.executionEvent.create({
        data: {
          id: e.id,
          organizationId: e.organizationId,
          executionId: e.executionId,
          eventType: e.eventType,
          message: e.message,
          payload: e.payload as Prisma.InputJsonValue,
        },
      });
    });
  },

  async upsertApprovalRequest(a: ApprovalRequestRecord) {
    if (!isPgEnabled()) return;
    await withTenantTransaction(a.organizationId, async (tx) => {
      await tx.approvalRequest.upsert({
        where: { id: a.id },
        update: {
          status: a.status,
          resolvedAt: a.resolvedAt ? new Date(a.resolvedAt) : null,
        },
        create: {
          id: a.id,
          organizationId: a.organizationId,
          executionId: a.executionId,
          stepIndex: a.stepIndex,
          toolName: a.toolName,
          actionSummary: a.actionSummary,
          inputSummary: a.inputSummary as Prisma.InputJsonValue,
          riskLevel: a.riskLevel,
          status: a.status,
          expiresAt: new Date(a.expiresAt),
          resolvedAt: a.resolvedAt ? new Date(a.resolvedAt) : null,
        },
      });
    });
  },

  async createApprovalEvent(ev: ApprovalEventRecord) {
    if (!isPgEnabled()) return;
    await withTenantTransaction(ev.organizationId, async (tx) => {
      await tx.approvalEvent.create({
        data: {
          id: ev.id,
          organizationId: ev.organizationId,
          approvalRequestId: ev.approvalRequestId,
          actorUserId: ev.actorUserId ?? null,
          action: ev.action,
          comment: ev.comment ?? null,
        },
      });
    });
  },

  async upsertProviderConfig(cfg: ProviderConfigRecord) {
    if (!isPgEnabled()) return;
    const prisma = getPrisma();
    const provider = await prisma.modelProvider.findUnique({ where: { code: cfg.providerCode } });
    if (!provider) return;
    await withTenantTransaction(cfg.organizationId, async (tx) => {
      await tx.providerConfiguration.upsert({
        where: {
          organizationId_providerId: {
            organizationId: cfg.organizationId,
            providerId: provider.id,
          },
        },
        update: {
          isDefault: cfg.isDefault,
          fallbackProvider: cfg.fallbackProvider ?? null,
          defaultModel: cfg.defaultModel,
          timeoutMs: cfg.timeoutMs,
          maxRetries: cfg.maxRetries,
          secretName: cfg.secretName ?? null,
          isEnabled: cfg.isEnabled,
        },
        create: {
          id: cfg.id,
          organizationId: cfg.organizationId,
          providerId: provider.id,
          isDefault: cfg.isDefault,
          fallbackProvider: cfg.fallbackProvider ?? null,
          defaultModel: cfg.defaultModel,
          timeoutMs: cfg.timeoutMs,
          maxRetries: cfg.maxRetries,
          secretName: cfg.secretName ?? null,
          isEnabled: cfg.isEnabled,
        },
      });
    });
  },

  async createTokenUsage(u: TokenUsageRecord) {
    if (!isPgEnabled()) return;
    await withTenantTransaction(u.organizationId, async (tx) => {
      await tx.tokenUsage.create({
        data: {
          id: u.id,
          organizationId: u.organizationId,
          executionId: u.executionId ?? null,
          provider: u.provider,
          model: u.model,
          inputTokens: u.inputTokens,
          outputTokens: u.outputTokens,
          totalTokens: u.totalTokens,
          estimatedCost: u.estimatedCost,
          isEstimated: u.isEstimated,
        },
      });
    });
  },

  async upsertUsageQuota(q: UsageQuotaRecord) {
    if (!isPgEnabled()) return;
    await withTenantTransaction(q.organizationId, async (tx) => {
      await tx.usageQuota.upsert({
        where: { organizationId: q.organizationId },
        update: {
          dailyExecutionLimit: q.dailyExecutionLimit,
          monthlyTokenLimit: q.monthlyTokenLimit,
          monthlySpendLimitUsd: q.monthlySpendLimitUsd,
          storageLimitMb: q.storageLimitMb,
          usedExecutionsToday: q.usedExecutionsToday,
          usedTokensMonth: q.usedTokensMonth,
          usedSpendMonthUsd: q.usedSpendMonthUsd,
          usedStorageMb: q.usedStorageMb,
          warningThresholdPct: q.warningThresholdPct,
        },
        create: {
          organizationId: q.organizationId,
          dailyExecutionLimit: q.dailyExecutionLimit,
          monthlyTokenLimit: q.monthlyTokenLimit,
          monthlySpendLimitUsd: q.monthlySpendLimitUsd,
          storageLimitMb: q.storageLimitMb,
          usedExecutionsToday: q.usedExecutionsToday,
          usedTokensMonth: q.usedTokensMonth,
          usedSpendMonthUsd: q.usedSpendMonthUsd,
          usedStorageMb: q.usedStorageMb,
          warningThresholdPct: q.warningThresholdPct,
        },
      });
    });
  },

  /**
   * Row-locked transactional quota reservation in PostgreSQL (`SELECT ... FOR UPDATE`).
   * Guarantees concurrent requests across multiple API instances cannot bypass quotas.
   */
  async reserveQuotaRowLocked(organizationId: string, estimatedTokens: number): Promise<UsageQuotaRecord> {
    return withTenantTransaction(organizationId, async (tx) => {
      const rows = await tx.$queryRaw<
        Array<{
          organization_id: string;
          daily_execution_limit: number;
          monthly_token_limit: number;
          monthly_spend_limit_usd: number;
          storage_limit_mb: number;
          used_executions_today: number;
          used_tokens_month: number;
          used_spend_month_usd: number;
          used_storage_mb: number;
          warning_threshold_pct: number;
          updated_at: Date;
        }>
      >`SELECT * FROM usage_quotas WHERE organization_id = ${organizationId}::uuid FOR UPDATE`;

      const row = rows[0];
      if (!row) throw Errors.notFound('Organization usage quota');

      if (row.used_executions_today + 1 > row.daily_execution_limit) {
        throw Errors.quotaExceeded(
          `Daily execution limit (${row.daily_execution_limit}) exceeded for this organization.`
        );
      }
      if (row.used_tokens_month + estimatedTokens > row.monthly_token_limit) {
        throw Errors.quotaExceeded(
          `Monthly token limit (${row.monthly_token_limit}) exceeded for this organization.`
        );
      }
      if (row.used_spend_month_usd >= row.monthly_spend_limit_usd) {
        throw Errors.quotaExceeded(
          `Monthly spend limit ($${row.monthly_spend_limit_usd.toFixed(2)}) reached for this organization.`
        );
      }

      const updated = await tx.usageQuota.update({
        where: { organizationId },
        data: { usedExecutionsToday: { increment: 1 } },
      });

      return {
        organizationId: updated.organizationId,
        dailyExecutionLimit: updated.dailyExecutionLimit,
        monthlyTokenLimit: updated.monthlyTokenLimit,
        monthlySpendLimitUsd: updated.monthlySpendLimitUsd,
        storageLimitMb: updated.storageLimitMb,
        usedExecutionsToday: updated.usedExecutionsToday,
        usedTokensMonth: updated.usedTokensMonth,
        usedSpendMonthUsd: updated.usedSpendMonthUsd,
        usedStorageMb: updated.usedStorageMb,
        warningThresholdPct: updated.warningThresholdPct,
        updatedAt: updated.updatedAt.toISOString(),
      };
    });
  },

  async upsertSubscription(s: SubscriptionRecord) {
    if (!isPgEnabled()) return;
    await withTenantTransaction(s.organizationId, async (tx) => {
      await tx.subscription.upsert({
        where: { organizationId: s.organizationId },
        update: {
          plan: s.plan,
          status: s.status,
          monthlyPriceUsd: s.monthlyPriceUsd,
          currentPeriodEnd: new Date(s.currentPeriodEnd),
        },
        create: {
          organizationId: s.organizationId,
          plan: s.plan,
          status: s.status,
          monthlyPriceUsd: s.monthlyPriceUsd,
          currentPeriodStart: new Date(s.currentPeriodStart),
          currentPeriodEnd: new Date(s.currentPeriodEnd),
          isSimulated: true,
        },
      });
    });
  },

  async createBillingRecord(b: BillingRecord) {
    if (!isPgEnabled()) return;
    await withTenantTransaction(b.organizationId, async (tx) => {
      await tx.billingRecord.upsert({
        where: { invoiceNumber: b.invoiceNumber },
        update: {},
        create: {
          id: b.id,
          organizationId: b.organizationId,
          invoiceNumber: b.invoiceNumber,
          periodLabel: b.periodLabel,
          amountUsd: b.amountUsd,
          tokenCount: b.tokenCount,
          executionCount: b.executionCount,
          status: b.status,
          isSimulated: true,
        },
      });
    });
  },

  async upsertApiKey(k: ApiKeyRecord) {
    if (!isPgEnabled()) return;
    await withTenantTransaction(k.organizationId, async (tx) => {
      await tx.apiKey.upsert({
        where: { id: k.id },
        update: {
          lastUsedAt: k.lastUsedAt ? new Date(k.lastUsedAt) : null,
          revokedAt: k.revokedAt ? new Date(k.revokedAt) : null,
        },
        create: {
          id: k.id,
          organizationId: k.organizationId,
          createdById: k.createdById,
          name: k.name,
          keyPrefix: k.keyPrefix,
          keyHash: k.keyHash,
          scopes: k.scopes,
          expiresAt: k.expiresAt ? new Date(k.expiresAt) : null,
        },
      });
    });
  },

  async createAuditLog(log: AuditLogRecord) {
    if (!isPgEnabled()) return;
    const prisma = getPrisma();
    try {
      await prisma.auditLog.create({
        data: {
          id: log.id,
          organizationId: log.organizationId ?? null,
          actorUserId: log.actorUserId ?? null,
          action: log.action,
          resourceType: log.resourceType,
          resourceId: log.resourceId ?? null,
          outcome: log.outcome,
          ipAddress: log.ipAddress ?? null,
          correlationId: log.correlationId ?? null,
          metadata: log.metadata as Prisma.InputJsonValue,
        },
      });
    } catch (err) {
      logger.warn({ err, action: log.action }, 'Audit log PostgreSQL write skipped');
    }
  },

  async createReleaseRecord(r: ReleaseRecord) {
    if (!isPgEnabled()) return;
    await withTenantTransaction(r.organizationId, async (tx) => {
      await tx.releaseRecord.upsert({
        where: {
          organizationId_releaseTag: { organizationId: r.organizationId, releaseTag: r.releaseTag },
        },
        update: {},
        create: {
          id: r.id,
          organizationId: r.organizationId,
          releaseTag: r.releaseTag,
          entityType: r.entityType,
          entityId: r.entityId,
          versionNumber: r.versionNumber,
          gitCommitSha: r.gitCommitSha ?? null,
          notes: r.notes,
          createdById: r.createdById,
        },
      });
    });
  },

  /**
   * Synchronizes all baseline seeded records into PostgreSQL (idempotent) or loads existing
   * PostgreSQL state into the store on process startup so all persisted records survive restarts.
   */
  async syncOrHydrateStore(storeRef: {
    users: Map<string, UserRecord>;
    organizations: Map<string, OrganizationRecord>;
    members: Map<string, OrganizationMemberRecord>;
    invitations: Map<string, InvitationRecord>;
    refreshTokens: Map<string, RefreshTokenRecord>;
    agents: Map<string, AgentRecord>;
    agentVersions: Map<string, AgentVersionRecord>;
    prompts: Map<string, PromptRecord>;
    promptVersions: Map<string, PromptVersionRecord>;
    tools: Map<string, ToolRecord>;
    secrets: Map<string, EncryptedSecretRecord>;
    knowledgeSources: Map<string, KnowledgeSourceRecord>;
    documents: Map<string, DocumentRecord>;
    documentChunks: Map<string, DocumentChunkRecord>;
    workflows: Map<string, WorkflowDefinitionRecord>;
    executions: Map<string, ExecutionRecord>;
    executionSteps: Map<string, ExecutionStepRecord>;
    executionEvents: Map<string, ExecutionEventRecord>;
    approvalRequests: Map<string, ApprovalRequestRecord>;
    approvalEvents: Map<string, ApprovalEventRecord>;
    providerConfigs: Map<string, ProviderConfigRecord>;
    tokenUsage: Map<string, TokenUsageRecord>;
    usageQuotas: Map<string, UsageQuotaRecord>;
    subscriptions: Map<string, SubscriptionRecord>;
    billingRecords: Map<string, BillingRecord>;
    apiKeys: Map<string, ApiKeyRecord>;
    auditLogs: AuditLogRecord[];
    releaseRecords: Map<string, ReleaseRecord>;
  }, clientOverride?: PrismaClient): Promise<void> {
    if (!isPgEnabled() && !clientOverride) return;
    const prisma = clientOverride ?? getPrisma();

    // Ensure model providers exist
    await prisma.modelProvider.upsert({
      where: { code: 'mock' },
      update: {},
      create: {
        code: 'mock',
        name: 'AgentSphere Deterministic Offline Mock',
        isOfflineCapable: true,
        requiresApiKey: false,
        supportedModels: ['agentsphere-mock-v1', 'agentsphere-mock-fast'],
        costPer1kInput: 0.0005,
        costPer1kOutput: 0.0015,
      },
    });
    await prisma.modelProvider.upsert({
      where: { code: 'gemini' },
      update: {},
      create: {
        code: 'gemini',
        name: 'Google Gemini API (Optional)',
        isOfflineCapable: false,
        requiresApiKey: true,
        supportedModels: ['gemini-2.0-flash', 'gemini-1.5-pro'],
        costPer1kInput: 0.0001,
        costPer1kOutput: 0.0004,
      },
    });

    const existingOrgCount = await prisma.organization.count();
    if (existingOrgCount === 0) {
      // First boot on empty PostgreSQL DB: persist synthetic demo seed records into PostgreSQL
      for (const u of storeRef.users.values()) await this.upsertUser(u);
      for (const o of storeRef.organizations.values()) await this.upsertOrganization(o);
      for (const m of storeRef.members.values()) await this.upsertMember(m);
      for (const t of storeRef.tools.values()) await this.upsertTool(t);
      for (const p of storeRef.prompts.values()) await this.upsertPrompt(p);
      for (const pv of storeRef.promptVersions.values()) await this.upsertPromptVersion(pv);
      for (const ks of storeRef.knowledgeSources.values()) await this.upsertKnowledgeSource(ks);
      for (const d of storeRef.documents.values()) {
        await this.upsertDocument(d);
        const docChunks = Array.from(storeRef.documentChunks.values()).filter(
          (c) => c.documentId === d.id
        );
        await this.replaceDocumentChunks(d.organizationId, d.id, docChunks);
      }
      for (const a of storeRef.agents.values()) await this.upsertAgent(a);
      for (const wf of storeRef.workflows.values()) await this.upsertWorkflow(wf);
      for (const cfg of storeRef.providerConfigs.values()) await this.upsertProviderConfig(cfg);
      for (const q of storeRef.usageQuotas.values()) await this.upsertUsageQuota(q);
      for (const s of storeRef.subscriptions.values()) await this.upsertSubscription(s);
      for (const b of storeRef.billingRecords.values()) await this.createBillingRecord(b);
      for (const tu of storeRef.tokenUsage.values()) await this.createTokenUsage(tu);
      for (const rel of storeRef.releaseRecords.values()) await this.createReleaseRecord(rel);
      logger.info('Seeded PostgreSQL with initial synthetic demo organizations and records.');
      return;
    }

    // Hydrate from PostgreSQL (restart recovery!)
    storeRef.users.clear();
    storeRef.organizations.clear();
    storeRef.members.clear();
    storeRef.invitations.clear();
    storeRef.refreshTokens.clear();
    storeRef.agents.clear();
    storeRef.agentVersions.clear();
    storeRef.prompts.clear();
    storeRef.promptVersions.clear();
    storeRef.tools.clear();
    storeRef.secrets.clear();
    storeRef.knowledgeSources.clear();
    storeRef.documents.clear();
    storeRef.documentChunks.clear();
    storeRef.workflows.clear();
    storeRef.executions.clear();
    storeRef.executionSteps.clear();
    storeRef.executionEvents.clear();
    storeRef.approvalRequests.clear();
    storeRef.approvalEvents.clear();
    storeRef.providerConfigs.clear();
    storeRef.tokenUsage.clear();
    storeRef.usageQuotas.clear();
    storeRef.subscriptions.clear();
    storeRef.billingRecords.clear();
    storeRef.apiKeys.clear();
    storeRef.auditLogs = [];
    storeRef.releaseRecords.clear();

    // 1. Read non-RLS global/identity tables
    const [users, orgs, members, refreshTokens, audits] = await Promise.all([
      prisma.user.findMany(),
      prisma.organization.findMany(),
      prisma.organizationMember.findMany(),
      prisma.refreshToken.findMany(),
      prisma.auditLog.findMany({ orderBy: { createdAt: 'desc' }, take: 500 }),
    ]);

    // 2. Hydrate every tenant-scoped table STRICTLY inside withTenantTransaction(org.id)
    //    so SET LOCAL app.current_tenant_id is enforced for agentsphere_app under FORCE RLS.
    const agents: Awaited<ReturnType<typeof prisma.agent.findMany>> = [];
    const agentVersions: Awaited<ReturnType<typeof prisma.agentVersion.findMany>> = [];
    const prompts: Awaited<ReturnType<typeof prisma.prompt.findMany>> = [];
    const promptVersions: Awaited<ReturnType<typeof prisma.promptVersion.findMany>> = [];
    const tools: Awaited<ReturnType<typeof prisma.toolRegistry.findMany>> = [];
    const ksList: Awaited<ReturnType<typeof prisma.knowledgeSource.findMany>> = [];
    const docs: Awaited<ReturnType<typeof prisma.document.findMany>> = [];
    const chunks: Awaited<ReturnType<typeof prisma.documentChunk.findMany>> = [];
    const workflows: Awaited<ReturnType<typeof prisma.workflowDefinition.findMany>> = [];
    const wfSteps: Awaited<ReturnType<typeof prisma.workflowStep.findMany>> = [];
    const executions: Awaited<ReturnType<typeof prisma.execution.findMany>> = [];
    const execSteps: Awaited<ReturnType<typeof prisma.executionStep.findMany>> = [];
    const execEvents: Awaited<ReturnType<typeof prisma.executionEvent.findMany>> = [];
    const approvals: Awaited<ReturnType<typeof prisma.approvalRequest.findMany>> = [];
    const approvalEvents: Awaited<ReturnType<typeof prisma.approvalEvent.findMany>> = [];
    const quotas: Awaited<ReturnType<typeof prisma.usageQuota.findMany>> = [];
    const subs: Awaited<ReturnType<typeof prisma.subscription.findMany>> = [];
    const bills: Awaited<ReturnType<typeof prisma.billingRecord.findMany>> = [];
    const usages: Awaited<ReturnType<typeof prisma.tokenUsage.findMany>> = [];
    const apiKeys: Awaited<ReturnType<typeof prisma.apiKey.findMany>> = [];
    const releases: Awaited<ReturnType<typeof prisma.releaseRecord.findMany>> = [];

    for (const org of orgs) {
      await withTenantTransaction(
        org.id,
        async (tx) => {
          const [
            orgAgents,
            orgAgentVersions,
            orgPrompts,
            orgPromptVersions,
            orgTools,
            orgKs,
            orgDocs,
            orgChunks,
            orgWorkflows,
            orgWfSteps,
            orgExecutions,
            orgExecSteps,
            orgExecEvents,
            orgApprovals,
            orgApprovalEvents,
            orgQuotas,
            orgSubs,
            orgBills,
            orgUsages,
            orgApiKeys,
            orgReleases,
          ] = await Promise.all([
            tx.agent.findMany(),
            tx.agentVersion.findMany(),
            tx.prompt.findMany(),
            tx.promptVersion.findMany(),
            tx.toolRegistry.findMany(),
            tx.knowledgeSource.findMany(),
            tx.document.findMany(),
            tx.documentChunk.findMany(),
            tx.workflowDefinition.findMany(),
            tx.workflowStep.findMany(),
            tx.execution.findMany(),
            tx.executionStep.findMany(),
            tx.executionEvent.findMany(),
            tx.approvalRequest.findMany(),
            tx.approvalEvent.findMany(),
            tx.usageQuota.findMany(),
            tx.subscription.findMany(),
            tx.billingRecord.findMany(),
            tx.tokenUsage.findMany(),
            tx.apiKey.findMany(),
            tx.releaseRecord.findMany(),
          ]);

          agents.push(...orgAgents);
          agentVersions.push(...orgAgentVersions);
          prompts.push(...orgPrompts);
          promptVersions.push(...orgPromptVersions);
          tools.push(...orgTools);
          ksList.push(...orgKs);
          docs.push(...orgDocs);
          chunks.push(...orgChunks);
          workflows.push(...orgWorkflows);
          wfSteps.push(...orgWfSteps);
          executions.push(...orgExecutions);
          execSteps.push(...orgExecSteps);
          execEvents.push(...orgExecEvents);
          approvals.push(...orgApprovals);
          approvalEvents.push(...orgApprovalEvents);
          quotas.push(...orgQuotas);
          subs.push(...orgSubs);
          bills.push(...orgBills);
          usages.push(...orgUsages);
          apiKeys.push(...orgApiKeys);
          releases.push(...orgReleases);
        },
        prisma
      );
    }

    for (const u of users) {
      storeRef.users.set(u.id, {
        id: u.id,
        email: u.email,
        passwordHash: u.passwordHash,
        fullName: u.fullName,
        isPlatformAdmin: u.isPlatformAdmin,
        isActive: u.isActive,
        lastLoginAt: u.lastLoginAt?.toISOString(),
        createdAt: u.createdAt.toISOString(),
        updatedAt: u.updatedAt.toISOString(),
      });
    }
    for (const o of orgs) {
      storeRef.organizations.set(o.id, {
        id: o.id,
        name: o.name,
        slug: o.slug,
        description: o.description || '',
        isActive: o.isActive,
        createdAt: o.createdAt.toISOString(),
        updatedAt: o.updatedAt.toISOString(),
      });
    }
    for (const m of members) {
      storeRef.members.set(m.id, {
        id: m.id,
        organizationId: m.organizationId,
        userId: m.userId,
        role: m.role as Role,
        createdAt: m.createdAt.toISOString(),
        updatedAt: m.updatedAt.toISOString(),
      });
    }
    for (const rt of refreshTokens) {
      storeRef.refreshTokens.set(rt.id, {
        id: rt.id,
        userId: rt.userId,
        tokenHash: rt.tokenHash,
        familyId: rt.familyId,
        userAgent: rt.userAgent ?? undefined,
        ipAddress: rt.ipAddress ?? undefined,
        expiresAt: rt.expiresAt.toISOString(),
        revokedAt: rt.revokedAt?.toISOString(),
        replacedById: rt.replacedById ?? undefined,
        createdAt: rt.createdAt.toISOString(),
      });
    }
    for (const a of agents) {
      storeRef.agents.set(a.id, {
        id: a.id,
        organizationId: a.organizationId,
        name: a.name,
        description: a.description,
        systemInstructions: a.systemInstructions,
        modelProvider: a.modelProvider,
        modelIdentifier: a.modelIdentifier,
        temperature: a.temperature,
        maxOutputTokens: a.maxOutputTokens,
        maxSteps: a.maxSteps,
        maxExecutionMs: a.maxExecutionMs,
        maxTokensPerRun: a.maxTokensPerRun,
        requiresApproval: a.requiresApproval,
        knowledgeSourceIds: a.knowledgeSourceIds,
        authorizedToolIds: a.authorizedToolIds,
        activePromptId: a.activePromptId ?? undefined,
        activePromptVersion: a.activePromptVersion ?? undefined,
        currentVersion: a.currentVersion,
        status: a.status,
        createdAt: a.createdAt.toISOString(),
        updatedAt: a.updatedAt.toISOString(),
        deletedAt: a.deletedAt?.toISOString(),
      });
    }
    for (const v of agentVersions) {
      storeRef.agentVersions.set(v.id, {
        id: v.id,
        organizationId: v.organizationId,
        agentId: v.agentId,
        versionNumber: v.versionNumber,
        snapshot: (v.snapshot || {}) as Record<string, unknown>,
        changeNote: v.changeNote,
        releaseTag: v.releaseTag ?? undefined,
        createdAt: v.createdAt.toISOString(),
      });
    }
    for (const p of prompts) {
      storeRef.prompts.set(p.id, {
        id: p.id,
        organizationId: p.organizationId,
        name: p.name,
        description: p.description,
        publishedVersionId: p.publishedVersionId ?? undefined,
        createdAt: p.createdAt.toISOString(),
        updatedAt: p.updatedAt.toISOString(),
        deletedAt: p.deletedAt?.toISOString(),
      });
    }
    for (const pv of promptVersions) {
      storeRef.promptVersions.set(pv.id, {
        id: pv.id,
        organizationId: pv.organizationId,
        promptId: pv.promptId,
        versionNumber: pv.versionNumber,
        content: pv.content,
        variables: Array.isArray(pv.variables) ? (pv.variables as string[]) : [],
        changeDescription: pv.changeDescription,
        status: pv.status,
        releaseId: pv.releaseId ?? undefined,
        authorId: pv.authorId,
        approvedById: pv.approvedById ?? undefined,
        publishedAt: pv.publishedAt?.toISOString(),
        createdAt: pv.createdAt.toISOString(),
      });
    }
    for (const t of tools) {
      storeRef.tools.set(t.id, {
        id: t.id,
        organizationId: t.organizationId,
        name: t.name,
        slug: t.slug,
        description: t.description,
        category: t.category,
        version: t.version,
        inputSchema: (t.inputSchema || {}) as Record<string, unknown>,
        outputSchema: (t.outputSchema || {}) as Record<string, unknown>,
        requiredRoles: t.requiredRoles as Role[],
        timeoutMs: t.timeoutMs,
        maxCallsPerRun: t.maxCallsPerRun,
        requiresApproval: t.requiresApproval,
        riskLevel: t.riskLevel,
        isIdempotent: t.isIdempotent,
        isEnabled: t.isEnabled,
        allowedDomains: t.allowedDomains,
        createdAt: t.createdAt.toISOString(),
        updatedAt: t.updatedAt.toISOString(),
      });
    }
    for (const ks of ksList) {
      storeRef.knowledgeSources.set(ks.id, {
        id: ks.id,
        organizationId: ks.organizationId,
        name: ks.name,
        description: ks.description,
        chunkSize: ks.chunkSize,
        chunkOverlap: ks.chunkOverlap,
        createdAt: ks.createdAt.toISOString(),
        updatedAt: ks.updatedAt.toISOString(),
        deletedAt: ks.deletedAt?.toISOString(),
      });
    }
    const docMap = new Map(docs.map((d) => [d.id, d]));
    for (const d of docs) {
      storeRef.documents.set(d.id, {
        id: d.id,
        organizationId: d.organizationId,
        knowledgeSourceId: d.knowledgeSourceId,
        filename: d.filename,
        mimeType: d.mimeType,
        sizeBytes: d.sizeBytes,
        contentHash: d.contentHash,
        rawContent: d.rawContent || '',
        ingestionStatus: d.ingestionStatus,
        chunkCount: d.chunkCount,
        errorMessage: d.errorMessage ?? undefined,
        metadata: (d.metadata || {}) as Record<string, unknown>,
        createdAt: d.createdAt.toISOString(),
        updatedAt: d.updatedAt.toISOString(),
        deletedAt: d.deletedAt?.toISOString(),
      });
    }
    for (const c of chunks) {
      const parentDoc = docMap.get(c.documentId);
      storeRef.documentChunks.set(c.id, {
        id: c.id,
        organizationId: c.organizationId,
        documentId: c.documentId,
        knowledgeSourceId: parentDoc?.knowledgeSourceId || '',
        filename: parentDoc?.filename || 'document',
        chunkIndex: c.chunkIndex,
        content: c.content,
        tokenEstimate: c.tokenEstimate,
        vectorId: c.vectorId ?? undefined,
        metadata: (c.metadata || {}) as Record<string, unknown>,
        createdAt: c.createdAt.toISOString(),
      });
    }
    for (const wf of workflows) {
      const steps = wfSteps
        .filter((s) => s.workflowId === wf.id)
        .sort((a, b) => a.orderIndex - b.orderIndex)
        .map((s) => ({
          id: s.id,
          stepKey: s.stepKey,
          stepType: s.stepType as WorkflowDefinitionRecord['steps'][number]['stepType'],
          name: s.name,
          config: (s.config || {}) as Record<string, unknown>,
          dependsOn: s.dependsOn,
          conditionExpr: s.conditionExpr ?? undefined,
          orderIndex: s.orderIndex,
        }));
      storeRef.workflows.set(wf.id, {
        id: wf.id,
        organizationId: wf.organizationId,
        name: wf.name,
        description: wf.description,
        currentVersion: wf.currentVersion,
        isActive: wf.isActive,
        steps,
        createdAt: wf.createdAt.toISOString(),
        updatedAt: wf.updatedAt.toISOString(),
        deletedAt: wf.deletedAt?.toISOString(),
      });
    }
    for (const ex of executions) {
      storeRef.executions.set(ex.id, {
        id: ex.id,
        organizationId: ex.organizationId,
        agentId: ex.agentId,
        userId: ex.userId,
        agentVersion: ex.agentVersion,
        promptVersionId: ex.promptVersionId ?? undefined,
        idempotencyKey: ex.idempotencyKey,
        correlationId: ex.correlationId,
        status: ex.status,
        inputPayload: (ex.inputPayload || {}) as Record<string, unknown>,
        outputPayload: (ex.outputPayload || undefined) as Record<string, unknown> | undefined,
        modelProvider: ex.modelProvider,
        modelIdentifier: ex.modelIdentifier,
        stepCount: ex.stepCount,
        maxSteps: ex.maxSteps,
        inputTokens: ex.inputTokens,
        outputTokens: ex.outputTokens,
        totalTokens: ex.totalTokens,
        estimatedCost: ex.estimatedCost,
        errorMessage: ex.errorMessage ?? undefined,
        startedAt: ex.startedAt?.toISOString(),
        completedAt: ex.completedAt?.toISOString(),
        createdAt: ex.createdAt.toISOString(),
        updatedAt: ex.updatedAt.toISOString(),
        executedToolKeys: [],
      });
    }
    for (const s of execSteps) {
      storeRef.executionSteps.set(s.id, {
        id: s.id,
        organizationId: s.organizationId,
        executionId: s.executionId,
        stepIndex: s.stepIndex,
        stepType: s.stepType,
        status: s.status,
        toolName: s.toolName ?? undefined,
        inputData: s.inputData,
        outputData: s.outputData,
        latencyMs: s.latencyMs,
        tokensUsed: s.tokensUsed,
        errorMessage: s.errorMessage ?? undefined,
        createdAt: s.createdAt.toISOString(),
      });
    }
    for (const ev of execEvents) {
      storeRef.executionEvents.set(ev.id, {
        id: ev.id,
        organizationId: ev.organizationId,
        executionId: ev.executionId,
        eventType: ev.eventType,
        message: ev.message,
        payload: (ev.payload || {}) as Record<string, unknown>,
        createdAt: ev.createdAt.toISOString(),
      });
    }
    for (const ap of approvals) {
      const parentExec = storeRef.executions.get(ap.executionId);
      const parentAgent = parentExec ? storeRef.agents.get(parentExec.agentId) : undefined;
      storeRef.approvalRequests.set(ap.id, {
        id: ap.id,
        organizationId: ap.organizationId,
        executionId: ap.executionId,
        agentId: parentExec?.agentId || '',
        agentName: parentAgent?.name || 'Agent',
        stepIndex: ap.stepIndex,
        toolName: ap.toolName,
        actionSummary: ap.actionSummary,
        inputSummary: (ap.inputSummary || {}) as Record<string, unknown>,
        riskLevel: ap.riskLevel,
        status: ap.status,
        expiresAt: ap.expiresAt.toISOString(),
        resolvedAt: ap.resolvedAt?.toISOString(),
        createdAt: ap.createdAt.toISOString(),
        updatedAt: ap.updatedAt.toISOString(),
      });
    }
    for (const ev of approvalEvents) {
      storeRef.approvalEvents.set(ev.id, {
        id: ev.id,
        organizationId: ev.organizationId,
        approvalRequestId: ev.approvalRequestId,
        actorUserId: ev.actorUserId ?? undefined,
        action: ev.action as ApprovalEventRecord['action'],
        comment: ev.comment ?? undefined,
        createdAt: ev.createdAt.toISOString(),
      });
    }
    for (const q of quotas) {
      storeRef.usageQuotas.set(q.organizationId, {
        organizationId: q.organizationId,
        dailyExecutionLimit: q.dailyExecutionLimit,
        monthlyTokenLimit: q.monthlyTokenLimit,
        monthlySpendLimitUsd: q.monthlySpendLimitUsd,
        storageLimitMb: q.storageLimitMb,
        usedExecutionsToday: q.usedExecutionsToday,
        usedTokensMonth: q.usedTokensMonth,
        usedSpendMonthUsd: q.usedSpendMonthUsd,
        usedStorageMb: q.usedStorageMb,
        warningThresholdPct: q.warningThresholdPct,
        updatedAt: q.updatedAt.toISOString(),
      });
    }
    for (const s of subs) {
      storeRef.subscriptions.set(s.organizationId, {
        organizationId: s.organizationId,
        plan: s.plan,
        status: s.status as 'ACTIVE' | 'PAUSED',
        monthlyPriceUsd: s.monthlyPriceUsd,
        currentPeriodStart: s.currentPeriodStart.toISOString(),
        currentPeriodEnd: s.currentPeriodEnd.toISOString(),
        isSimulated: true,
        updatedAt: s.updatedAt.toISOString(),
      });
    }
    for (const b of bills) {
      storeRef.billingRecords.set(b.id, {
        id: b.id,
        organizationId: b.organizationId,
        invoiceNumber: b.invoiceNumber,
        periodLabel: b.periodLabel,
        amountUsd: b.amountUsd,
        tokenCount: b.tokenCount,
        executionCount: b.executionCount,
        status: b.status as 'SIMULATED_PAID' | 'SIMULATED_OPEN',
        isSimulated: true,
        createdAt: b.createdAt.toISOString(),
      });
    }
    for (const u of usages) {
      storeRef.tokenUsage.set(u.id, {
        id: u.id,
        organizationId: u.organizationId,
        executionId: u.executionId ?? undefined,
        provider: u.provider,
        model: u.model,
        inputTokens: u.inputTokens,
        outputTokens: u.outputTokens,
        totalTokens: u.totalTokens,
        estimatedCost: u.estimatedCost,
        isEstimated: u.isEstimated,
        createdAt: u.createdAt.toISOString(),
      });
    }
    for (const k of apiKeys) {
      storeRef.apiKeys.set(k.id, {
        id: k.id,
        organizationId: k.organizationId,
        createdById: k.createdById,
        name: k.name,
        keyPrefix: k.keyPrefix,
        keyHash: k.keyHash,
        scopes: k.scopes,
        lastUsedAt: k.lastUsedAt?.toISOString(),
        expiresAt: k.expiresAt?.toISOString(),
        revokedAt: k.revokedAt?.toISOString(),
        createdAt: k.createdAt.toISOString(),
      });
    }
    storeRef.auditLogs = audits.map((l) => ({
      id: l.id,
      organizationId: l.organizationId ?? undefined,
      actorUserId: l.actorUserId ?? undefined,
      action: l.action,
      resourceType: l.resourceType,
      resourceId: l.resourceId ?? undefined,
      outcome: l.outcome as AuditLogRecord['outcome'],
      ipAddress: l.ipAddress ?? undefined,
      correlationId: l.correlationId ?? undefined,
      metadata: (l.metadata || {}) as Record<string, unknown>,
      createdAt: l.createdAt.toISOString(),
    }));
    for (const r of releases) {
      storeRef.releaseRecords.set(r.id, {
        id: r.id,
        organizationId: r.organizationId,
        releaseTag: r.releaseTag,
        entityType: r.entityType as ReleaseRecord['entityType'],
        entityId: r.entityId,
        versionNumber: r.versionNumber,
        gitCommitSha: r.gitCommitSha ?? undefined,
        notes: r.notes,
        createdById: r.createdById,
        createdAt: r.createdAt.toISOString(),
      });
    }

    logger.info(
      { orgs: orgs.length, agents: agents.length, executions: executions.length },
      'Hydrated Core API state from PostgreSQL.'
    );
  },
};
